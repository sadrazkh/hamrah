import { expect, test, type Page } from '@playwright/test'

test.use({ trace: 'off', screenshot: 'off', video: 'off', serviceWorkers: 'block' })

const origin = 'https://mini-interruption.invalid'
const prefix = '/v1/telegram/mini/drafts/'
const id = (number: number) => '00000000-0000-4000-8000-' + String(number).padStart(12, '0')
const launch = (owner: string) => 'start_param=hamrah_drafts&subject=' + owner
const expiresAt = () => new Date(Date.now() + 120_000).toISOString()

const alpha = { name: 'alpha', workspaceId: id(1), card: id(2), operationId: id(3), title: 'Synthetic old draft' }
const beta = { name: 'beta', workspaceId: id(4), card: id(5), operationId: id(6), title: 'Synthetic new draft' }
type Owner = typeof alpha

function holdResponse() {
  let intercept!: () => void
  let release!: () => void
  let finish!: () => void
  const received = new Promise<void>(resolve => { intercept = resolve })
  const released = new Promise<void>(resolve => { release = resolve })
  const finished = new Promise<void>(resolve => { finish = resolve })
  return { intercept, release, finish, received, released, finished }
}

async function emit(page: Page, event: string) {
  await page.evaluate(name => window.dispatchEvent(new Event(name)), event)
}

async function installFixture(page: Page) {
  const review = holdResponse()
  const confirmation = holdResponse()
  const actions: string[] = []
  const rejected: string[] = []
  let currentOwner: Owner | undefined
  await page.addInitScript(initial => {
    const host = {
      initData: initial,
      ready() {},
      close() { document.body.dataset.hostClosed = 'yes' },
      onEvent: (name: string, handler: () => void) => window.addEventListener(name, handler),
      offEvent: (name: string, handler: () => void) => window.removeEventListener(name, handler),
    }
    window.addEventListener('open-beta', () => {
      host.initData = 'start_param=hamrah_drafts&subject=beta'
      window.dispatchEvent(new Event('activated'))
    })
    Object.assign(window, { Telegram: { WebApp: host } })
  }, launch(alpha.name))
  await page.route('**/*', async route => {
    const req = route.request()
    const url = new URL(req.url())
    const path = url.pathname
    function reject() {
      rejected.push(path)
      return route.fulfill({ status: 403 })
    }
    if (url.origin !== origin || url.search) return reject()
    if (path === '/mini') return route.fulfill({ path: 'dist/index.html' })
    if (path.startsWith('/assets/') || ['/mark.svg', '/app.webmanifest', '/favicon.ico'].includes(path))
      return route.fulfill({ path: 'dist' + path })
    if (!path.startsWith(prefix) || req.method() !== 'POST') return reject()

    const action = path.slice(prefix.length)
    const body = req.postDataJSON()
    const headers = await req.allHeaders()
    if (headers.cookie || headers.referer) return reject()
    if (action === 'exchange') {
      const next = currentOwner == null ? alpha : currentOwner === alpha ? beta : undefined
      if (!next || headers.authorization || body.initData !== launch(next.name)) return reject()
      currentOwner = next
      actions.push(next.name + '/exchange')
      return route.fulfill({ json: {
        workspaceId: next.workspaceId, accessToken: 'test-' + next.name, expiresAt: expiresAt(),
      } })
    }

    const owner = currentOwner
    if (!owner || body.workspaceId !== owner.workspaceId || headers.authorization !== 'MiniDraft test-' + owner.name)
      return reject()
    actions.push(owner.name + '/' + action)
    if (action === 'current') {
      return route.fulfill({ json: {
        items: [{ card: owner.card, version: '1', intent: 'CreateTask', state: 'ready',
          canConfirm: true, expires: expiresAt(), missing: [],
          payload: { title: owner.title, dueDate: '2030-01-03', timeZone: 'Asia/Tehran' } }],
        options: [],
        operations: [],
      } })
    }
    if (action === 'review' && body.card === owner.card && body.version === '1') {
      if (owner === alpha) {
        review.intercept()
        await review.released
      }
      try {
        await route.fulfill({ json: { card: owner.card, version: '1', operationId: owner.operationId } })
      } finally {
        if (owner === alpha) review.finish()
      }
      return
    }
    if (action === 'confirm' && owner === beta && body.operationId === owner.operationId &&
        body.confirm === true && body.acknowledge === false) {
      confirmation.intercept()
      await confirmation.released
      try {
        await route.fulfill({ json: { operationId: owner.operationId, status: 'accepted' } })
      } finally {
        confirmation.finish()
      }
      return
    }
    return reject()
  })
  return { actions, rejected, review, confirmation }
}

for (const locale of ['fa-IR', 'en'] as const) {
  test('Mini draft review and confirmation do not survive interruption · ' + locale, async ({ page }) => {
    const { actions, rejected, review, confirmation } = await installFixture(page)
    const field = page.getByTestId('mini-task-title')
    const selectReview = page.getByTestId('mini-review')
    const confirm = page.getByTestId('mini-confirm')
    const activateLanguage = async () => {
      if (locale === 'en') await page.getByRole('button', { name: 'English', exact: true }).click()
      await expect(page.getByRole('main')).toHaveAttribute('lang', locale)
    }
    const abort = (action: string) => page.waitForEvent('requestfailed', {
      predicate: request => request.url() === origin + prefix + action,
    })

    try {
      await page.goto(origin + '/mini')
      await activateLanguage()
      await expect(field).toHaveValue(alpha.title)
      await field.fill('Old unsaved text')
      await selectReview.click()
      await review.received

      const oldReviewAborted = abort('review')
      await emit(page, 'deactivated')
      await oldReviewAborted
      await expect(field).toHaveCount(0)
      await expect(confirm).toHaveCount(0)

      await emit(page, 'open-beta')
      await activateLanguage()
      await expect(field).toHaveValue(beta.title)
      review.release()
      await review.finished
      await expect(field).toHaveValue(beta.title)
      await expect(confirm).toHaveCount(0)
      expect(actions).toEqual(['alpha/exchange', 'alpha/current', 'alpha/review', 'beta/exchange', 'beta/current'])

      await selectReview.click()
      await expect(confirm).toBeVisible()
      await confirm.click()
      await confirmation.received
      const confirmationAborted = abort('confirm')
      await emit(page, 'backButtonClicked')
      await confirmationAborted
      await expect(page.locator('body')).toHaveAttribute('data-host-closed', 'yes')
      confirmation.release()
      await confirmation.finished
      await emit(page, 'activated')
      await expect(page.getByRole('status')).toHaveText(/Closed/)
      await expect(field).toHaveCount(0)
      await expect(confirm).toHaveCount(0)
      await expect(page.getByTestId('mini-receipt')).toHaveCount(0)
      expect(actions).toEqual([
        'alpha/exchange', 'alpha/current', 'alpha/review', 'beta/exchange', 'beta/current',
        'beta/review', 'beta/confirm',
      ])
      expect(rejected).toEqual([])
      expect(await page.evaluate(async () => [
        (await indexedDB.databases()).length, localStorage.length, sessionStorage.length,
      ])).toEqual([0, 0, 0])
    } finally {
      review.release()
      confirmation.release()
    }
  })
}
