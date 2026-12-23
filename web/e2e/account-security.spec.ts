import { expect, test, type Page } from '@playwright/test'

// Synthetic values only. Traces and pictures would still keep typed passwords and codes, so they stay off.
test.use({ trace: 'off', screenshot: 'off', video: 'off' })

const old = 'Synthetic-Pass-012345', fresh = 'Synthetic-Pass-678901', last = 'Synthetic-Pass-234567'
const f = (page: Page, name: string) => page.getByTestId('cloud-' + name)

class Server {
  password = old
  code = ''
  createdAt: string | null = null
  older = false
  signedIn = false
  session = 0
  phone = true
  refusal?: { status: number; code: string }
  lose = false
  calls: string[] = []
  private made = 0

  async attach(page: Page) {
    await page.route('**/v1/**', async route => {
      const request = route.request()
      const path = new URL(request.url()).pathname.slice(4)
      const body = request.method() === 'POST' ? request.postDataJSON() : undefined
      this.calls.push(request.method() + ' ' + path)
      const fail = (status: number, code: string) => route.fulfill({ status, json: { code } })
      const actor = { userId: 'owner', sessionId: 'session-' + this.session, deviceId: 'browser',
        workspaceIds: ['space'], channel: 'web', expiresAt: '2099-01-01T00:00:00Z' }
      if (path === 'auth/csrf') return route.fulfill({ json: { token: 'test-token' } })
      if (request.method() === 'POST') expect(request.headers()['x-csrf-token']).toBe('test-token')
      if (this.older && ['auth/password', 'auth/recovery-code', 'auth/recover'].includes(path)) return route.fulfill({ status: 404 })
      if (path === 'auth/register') { this.password = body.password; return route.fulfill({ status: 204 }) }
      if (path === 'auth/login') {
        if (body.password !== this.password) return fail(401, 'access.denied')
        this.signedIn = true
        this.session++
        return route.fulfill({ json: { ...actor, sessionId: 'session-' + this.session } })
      }
      if (path === 'auth/recover') {
        expect(Object.keys(body).sort()).toEqual(['code', 'newPassword', 'username'])
        if (!this.code || body.code.toUpperCase() !== this.code) return fail(401, 'access.denied')
        this.password = body.newPassword
        this.code = ''
        this.createdAt = null
        return route.fulfill({ status: 204 })
      }
      if (!this.signedIn) return fail(401, 'access.denied')
      if (path === 'auth/session') return route.fulfill({ json: actor })
      if (path === 'auth/logout') { this.signedIn = false; return route.fulfill({ status: 204 }) }
      if (path === 'auth/password' || path === 'auth/recovery-code' && body) {
        if (this.refusal) return fail(this.refusal.status, this.refusal.code)
        if ((body.currentPassword ?? body.password) !== this.password) return fail(422, 'password.incorrect')
        if (body.newPassword) { this.password = body.newPassword; this.phone = false }
        else {
          this.code = 'ABCD-EFGH-JKMN-PQRS-TVWX-2345-678' + 'YZ9'[this.made++]
          this.createdAt = '2027-01-02T09:00:00Z'
        }
        if (this.lose) return route.abort()
        return body.newPassword ? route.fulfill({ status: 204 }) : route.fulfill({ json: { code: this.code, createdAt: this.createdAt } })
      }
      if (path === 'auth/recovery-code') return route.fulfill({ json: { supported: true, createdAt: this.createdAt } })
      if (path === 'auth/devices') return route.fulfill({ json: { devices: [
        { deviceId: 'browser', channel: 'web', createdAt: '2027-01-01T09:00:00Z', current: true, lastUsedAt: '2027-01-03T10:30:00Z' },
        ...(this.phone ? [{ deviceId: 'phone', channel: 'android', createdAt: '2027-01-01T09:00:00Z', current: false }] : []),
      ] } })
      if (path === 'auth/revoke') { expect(body).toEqual({ deviceId: 'phone' }); this.phone = false; return route.fulfill({ status: 204 }) }
      if (path === 'capabilities') return route.fulfill({ json: { supportedSchemas: [1], supportedCommands: [] } })
      if (path === 'sync/snapshot') return route.fulfill({ json: { workspaceId: 'space', epoch: 'epoch', schemaVersion: 1,
        asOfRevision: '0', records: [], finalCursor: 'first' } })
      if (path === 'sync/changes') return route.fulfill({ json: { workspaceId: 'space', epoch: 'epoch', schemaVersion: 1,
        batches: [], nextCursor: 'first', hasMore: false } })
      return route.fulfill({ status: 204 })
    })
  }
}

async function start(page: Page, english = false) {
  const server = new Server()
  await server.attach(page)
  if (english) await page.addInitScript(() => localStorage.setItem('hamrah-lang', 'en'))
  await page.goto('/')
  await f(page, 'open').click()
  // The dialog first asks for an existing session. Its status line moves the form.
  await expect.poll(() => server.calls).toContain('GET auth/session')
  await expect(page.getByRole('status')).toHaveCount(0)
  await expect(f(page, 'login')).toBeEnabled()
  return server
}

async function signIn(page: Page, password: string) {
  await f(page, 'username').fill('Alpha_01')
  await f(page, 'password').fill(password)
  await f(page, 'login').click()
  await expect(f(page, 'offline-enable')).toBeVisible()
}

async function seeCode(page: Page, server: Server) {
  await expect(f(page, 'code')).toHaveText(/^[A-Z0-9-]{34}$/)
  expect(await f(page, 'code').innerText()).toBe(server.code)
}

async function fillChange(page: Page, current: string, next: string) {
  const fields = f(page, 'password-form').locator('input')
  await fields.nth(0).fill(current)
  await fields.nth(1).fill(next)
  await fields.nth(2).fill(next)
  await f(page, 'password-form').locator('button.primary').click()
}

for (const english of [false, true]) {
  test(`create, replace, change and recover in ${english ? 'English' : 'Persian'}`, async ({ page }) => {
    const say = (fa: string, en: string) => english ? en : fa
    const server = await start(page, english)
    await f(page, 'register').click()
    await f(page, 'username').fill('Alpha_01')
    await f(page, 'password').fill(old)
    await f(page, 'complete').click()

    // The offer stays out of the way and leads to the form.
    await expect(f(page, 'code-offer')).toBeVisible()
    await expect(f(page, 'offline-enable')).toBeEnabled()
    await f(page, 'code-offer').locator('button.primary').click()
    await f(page, 'code-form').locator('input').fill(old)
    await f(page, 'code-form').locator('button.primary').click()
    await seeCode(page, server)
    await expect(f(page, 'code')).toHaveCSS('direction', 'ltr')

    // An accidental Escape must not lose the only copy.
    await page.keyboard.press('Escape')
    await expect(f(page, 'code')).toBeVisible()
    const stored = await page.evaluate(async () => {
      const found: string[] = [JSON.stringify(localStorage), JSON.stringify(sessionStorage), location.href, JSON.stringify(history.state)]
      for (const { name } of await indexedDB.databases()) await new Promise<void>(done => {
        const open = indexedDB.open(name!)
        open.onsuccess = () => {
          const db = open.result, stores = [...db.objectStoreNames]
          if (!stores.length) { db.close(); done(); return }
          const tx = db.transaction(stores)
          for (const store of stores) tx.objectStore(store).getAll().onsuccess = event =>
            found.push(JSON.stringify((event.target as IDBRequest).result, (_, value) => typeof value === 'bigint' ? String(value) : value))
          tx.oncomplete = () => { db.close(); done() }
        }
      })
      return found.join('\n')
    })
    expect(stored).not.toContain(server.code)
    expect(stored).not.toContain(old)
    await f(page, 'code-saved').click()
    await expect(f(page, 'code')).toHaveCount(0)
    await expect(f(page, 'code-offer')).toHaveCount(0)
    await expect(f(page, 'code-status')).toContainText(say('۱۲ دی ۱۴۰۵', 'January 2, 2027'))

    // Replacing retires the first code.
    const first = server.code
    await f(page, 'code-open').click()
    await f(page, 'code-form').locator('input').fill(old)
    await f(page, 'code-form').locator('button.primary').click()
    await seeCode(page, server)
    expect(server.code).not.toBe(first)
    const code = server.code
    await f(page, 'code-saved').click()

    await f(page, 'password-open').click()
    await fillChange(page, old, fresh)
    await expect(f(page, 'security')).toContainText(say('بقیهٔ دستگاه‌ها از حساب خارج شدند', 'Other devices were signed out'))
    await expect(f(page, 'security')).toContainText(say('هنوز کار می‌کند', 'still works'))
    expect(server.password).toBe(fresh)
    await expect(f(page, 'ready')).toBeVisible()

    // Recover without a session.
    await f(page, 'logout').click()
    await expect(f(page, 'security')).toHaveCount(0)
    await f(page, 'recover').locator('summary').click()
    const fields = f(page, 'recover').locator('input')
    await fields.nth(0).fill('Alpha_01')
    await fields.nth(1).fill(first)
    await fields.nth(2).fill(last)
    await fields.nth(3).fill(last)
    await f(page, 'recover').locator('button.primary').click()
    await expect(f(page, 'recover').getByRole('alert')).toContainText(say('پذیرفته نشد', 'not accepted'))
    await fields.nth(1).fill(code.toLowerCase())
    await f(page, 'recover').locator('button.primary').click()
    await expect(page.getByRole('status')).toContainText(say('با رمز تازه وارد شو', 'Sign in with the new password'))
    await expect(f(page, 'username')).toHaveValue('Alpha_01')
    await f(page, 'password').fill(last)
    await f(page, 'login').click()
    await expect(f(page, 'code-offer')).toBeVisible()
    await f(page, 'code-offer').locator('button.subtle').click()
    await page.reload()
    await f(page, 'open').click()
    await expect(f(page, 'offline-enable')).toBeVisible()
    await expect(f(page, 'security')).toBeVisible()
    await expect(f(page, 'code-offer')).toHaveCount(0)
  })
}

test('a refused password keeps the session and says why', async ({ page }) => {
  const server = await start(page, true)
  await signIn(page, old)
  await f(page, 'security').locator('summary').click()
  await f(page, 'password-open').click()
  await fillChange(page, 'wrong password', fresh)
  const alert = f(page, 'security').getByRole('alert')
  await expect(alert).toContainText('not correct')
  for (const [status, code, text] of [[429, 'password.locked', 'Wait 15 minutes'], [429, 'access.rate_limited', 'Try again later'],
    [400, 'input.invalid', 'Check the entered information'], [409, 'recovery.unsupported', 'email']] as const) {
    server.refusal = { status, code }
    await f(page, 'password-form').locator('input').first().fill(old)
    await f(page, 'password-form').locator('button.primary').click()
    await expect(alert).toContainText(text)
  }
  await expect(f(page, 'ready')).toBeVisible()
  expect(server.signedIn).toBe(true)
  expect(server.password).toBe(old)
  // Checks made in the browser never reach the server.
  const sent = server.calls.filter(call => call === 'POST auth/password').length
  const fields = f(page, 'password-form').locator('input')
  await fields.nth(0).fill(fresh)
  await expect(f(page, 'password-form')).toContainText('differs from the current one')
  await expect(f(page, 'password-form').locator('button.primary')).toBeDisabled()
  expect(server.calls.filter(call => call === 'POST auth/password').length).toBe(sent)
})

test('a lost answer says the password may have changed', async ({ page }) => {
  const server = await start(page, true)
  await signIn(page, old)
  server.lose = true
  await f(page, 'security').locator('summary').click()
  await f(page, 'password-open').click()
  await fillChange(page, old, fresh)
  await expect(f(page, 'security').getByRole('alert')).toContainText('may have changed')
  await expect(f(page, 'ready')).toBeVisible()
})

test('devices show their last use and another one can be signed out', async ({ page }) => {
  await start(page, true)
  await signIn(page, old)
  await f(page, 'security').locator('summary').click()
  await f(page, 'devices-open').click()
  const list = f(page, 'devices')
  await expect(list).toContainText('This device')
  await expect(list).toContainText('Last used Jan 3, 2027')
  await expect(list).toContainText('Signed in Jan 1, 2027')
  await list.getByRole('button').click()
  await expect(list).toContainText('Android phone')
  await list.getByRole('button').click()
  await expect(list).not.toContainText('Android phone')
  await expect(f(page, 'ready')).toBeVisible()
})

test('an older server hides password and code actions', async ({ page }) => {
  const server = await start(page, true)
  server.older = true
  await f(page, 'recover').locator('summary').click()
  const fields = f(page, 'recover').locator('input')
  await fields.nth(0).fill('Alpha_01')
  await fields.nth(1).fill('ABCD EFGH JKMN PQRS TVWX 2345 6789')
  await fields.nth(2).fill(fresh)
  await fields.nth(3).fill(fresh)
  await f(page, 'recover').locator('button.primary').click()
  await expect(page.getByText('This server does not support this yet.')).toBeVisible()
  await expect(f(page, 'recover')).toHaveCount(0)
  await signIn(page, old)
  await f(page, 'security').locator('summary').click()
  await expect(f(page, 'devices-open')).toBeVisible()
  await expect(f(page, 'password-open')).toHaveCount(0)
  await expect(f(page, 'code-open')).toHaveCount(0)
  await expect(f(page, 'code-offer')).toHaveCount(0)
})
