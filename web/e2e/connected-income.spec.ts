import { expect, test, type Page } from '@playwright/test'

// Synthetic account and records only. Every reply comes from the routes below.
type Row = { kind: string; id: string; version: string; action: 'upsert'; value: Record<string, unknown> }
type Command = { operationId: string; entityId: string; type: string; payload: Record<string, string> }
const row = (kind: string, id: string, value: Record<string, unknown>): Row => ({ kind, id, value, version: '1', action: 'upsert' })
const wallet = crypto.randomUUID(), salary = crypto.randomUUID(), backing = crypto.randomUUID()
const account = [row('ledger_account', wallet, { kind: 'bank', name: 'کارت' })]
const category = [row('ledger_account', backing, { kind: 'category', name: 'حقوق', accountClass: 'income' }),
  row('category', salary, { title: 'حقوق', accountId: backing })]
// Thursday 14:00 in Tehran.
const now = new Date('2026-12-24T10:30:00Z')
const clear = 'علی ۵۰۰ هزار تومن بهم داد'

async function connect(page: Page, records = [...account, ...category]) {
  const workspaceId = crypto.randomUUID(), epoch = crypto.randomUUID()
  const base = { workspaceId, epoch, schemaVersion: 1 }
  const batches: { revision: string; operationId: string; changes: Row[] }[] = []
  const server = {
    pushes: [] as Command[], network: true, clips: 0,
    /** lost: the write arrives, then the connection breaks. dropped: the write never arrives. */
    answer: 'ok' as 'ok' | 'lost' | 'dropped',
    commands: ['CaptureText', 'RecordExpense', 'RecordIncome', 'CreateAccount'],
    of: (type: string) => server.pushes.filter(p => p.type === type).map(p => p.payload),
  }
  const receipts = new Map<string, object>()
  function apply({ operationId, entityId, type, payload }: Command): object {
    const changes: Row[] = []
    if (type === 'RecordIncome') {
      changes.push(row('entry', entityId, { operationId, kind: 'income', description: payload.description,
        businessDate: payload.occurredAt.slice(0, 10) }), ...[wallet, backing].map((accountId, i) => row('posting', crypto.randomUUID(),
        { entryId: entityId, lineNo: i + 1, side: i ? 'credit' : 'debit', amount: payload.amount, accountId })))
    } else if (type === 'CreateAccount' && payload.kind === 'income') {
      const own = crypto.randomUUID()
      changes.push(row('ledger_account', own, { kind: 'category', name: payload.name, accountClass: 'income' }),
        row('ledger_account', entityId, { kind: 'category', name: payload.name }), row('category', crypto.randomUUID(), { title: payload.name, accountId: own }))
    } else if (type === 'CreateAccount') changes.push(row('ledger_account', entityId, { kind: payload.kind, name: payload.name }))
    else if (payload.text.includes('ورزش')) changes.push(row('draft_item', crypto.randomUUID(), { state: 'ready', intent: 'CreateTask',
      captureId: entityId, payload: { title: 'ورزش', dueDate: '2026-12-25' }, missing: [] }), row('capture', entityId, {}))
    else return { operationId, entityId, status: 'rejected', code: 'draft.rephrase' }
    batches.push({ revision: String(batches.length + 1), operationId, changes })
    return { operationId, entityId, status: 'accepted', entityVersion: '1', epoch, revision: String(batches.length) }
  }
  await page.route('**/v1/**', route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname.slice(4)
    const json = (body: unknown) => route.fulfill({ json: body })
    if (!server.network) return route.abort('internetdisconnected')
    if (path === 'auth/session') return json({ workspaceIds: [workspaceId], userId: workspaceId, deviceId: epoch,
      sessionId: epoch, expiresAt: new Date(now.getTime() + 3_600_000).toISOString() })
    if (path === 'auth/csrf') return json({ token: 'synthetic' })
    if (path === 'capabilities') return json({ supportedSchemas: [1], supportedCommands: server.commands })
    if (path === 'sync/snapshot') return json({ ...base, records, asOfRevision: '0', finalCursor: '0' })
    if (path === 'sync/changes') return json({ ...base, batches: batches.slice(Number(url.searchParams.get('cursor'))),
      hasMore: false, nextCursor: String(batches.length) })
    if (path === 'sync/ack') return route.fulfill({ status: 204 })
    if (path === 'assistant/transcribe') {
      if (request.method() === 'POST') server.clips++
      return json(request.method() === 'POST' ? { text: clear } : { provider: 'speech.example.invalid' })
    }
    if (path === 'sync/push') {
      const [cmd] = request.postDataJSON().commands as Command[]
      server.pushes.push(cmd)
      if (server.answer === 'dropped') return route.abort('connectionreset')
      const receipt = apply(cmd)
      receipts.set(cmd.operationId, receipt)
      return server.answer === 'lost' ? route.abort('connectionreset') : json({ results: [receipt] })
    }
    if (server.answer === 'lost') return route.abort('connectionreset')
    const receipt = path.startsWith('sync/receipts/') && receipts.get(path.split('/').at(-1)!)
    return receipt ? json(receipt) : route.fulfill({ status: 404, json: { code: 'receipt.missing' } })
  })
  return server
}

const id = (page: Page, key: string) => page.getByTestId(key)
const text = (page: Page) => id(page, 'assistant-text')
async function open(page: Page) {
  await page.setViewportSize({ width: 360, height: 760 })
  await page.clock.setFixedTime(now)
  await page.goto('/')
  await id(page, 'cloud-open').click()
  await expect(id(page, 'cloud-refresh')).toBeEnabled()
  await id(page, 'assistant-open').click()
}
async function say(page: Page, message: string) {
  await text(page).fill(message)
  await id(page, 'assistant-capture').click()
}
const automaticSync = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')))

test('a clear income is reviewed in the ledger form and recorded once without sending the message', async ({ page }) => {
  const server = await connect(page)
  await open(page)
  await say(page, 'دیروز ' + clear)
  await expect(id(page, 'income-heading')).toBeFocused()
  await expect(id(page, 'income-heading')).toBeInViewport()
  await expect(id(page, 'finance-name')).toHaveValue(clear)
  await expect(id(page, 'finance-amount')).toHaveValue('500000')
  await expect(id(page, 'finance-day')).toHaveValue('2026-12-23')
  // The only account and the only income category are suggested.
  await expect(id(page, 'finance-source')).toHaveValue(wallet)
  await expect(id(page, 'finance-target')).toHaveValue(salary)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  await id(page, 'finance-review').click()
  await expect(page.locator('.finance-panel')).toContainText('۵۰۰٬۰۰۰ تومان')
  await expect(page.locator('.finance-panel')).toContainText('۲ دی ۱۴۰۵')
  await expect(text(page)).toHaveValue('دیروز ' + clear)
  expect(server.pushes).toEqual([])
  await id(page, 'finance-confirm').click()
  await expect(id(page, 'cloud-income')).toContainText('۵۰۰٬۰۰۰ تومان')
  await expect(text(page)).toHaveValue('')
  await expect(id(page, 'assistant-notice')).toHaveText('درآمد ثبت شد')
  await expect(page.locator('section:focus')).toContainText('درآمد ثبت شد')
  expect(server.pushes.map(p => p.type)).toEqual(['RecordIncome'])
  expect(server.of('RecordIncome')).toEqual([{ amount: '5000000', accountId: wallet, categoryId: salary, description: clear,
    currency: 'IRR', occurredAt: '2026-12-23T08:30:00.000Z', timeZone: 'Asia/Tehran' }])
})

test('an unclear amount is asked about and never guessed', async ({ page }) => {
  const server = await connect(page)
  await open(page)
  await say(page, '۸۰ تومن از علی گرفتم')
  await expect(id(page, 'finance-amount')).toHaveValue('')
  await expect(id(page, 'finance-review')).toBeDisabled()
  await expect(id(page, 'income-amount')).toHaveText(['۸۰٬۰۰۰ تومان', '۸۰ تومان'])
  await id(page, 'income-amount').first().click()
  await expect(id(page, 'finance-amount')).toHaveValue('80000')
  // A tomorrow cannot be the day on which money arrived.
  await id(page, 'finance-day').fill('2026-12-25')
  await expect(id(page, 'finance-review')).toBeDisabled()
  await id(page, 'finance-day').fill('2026-12-24')
  await id(page, 'finance-review').click()
  await id(page, 'finance-confirm').click()
  await expect(id(page, 'cloud-income')).toBeVisible()
  expect(server.of('RecordIncome').map(p => [p.amount, p.occurredAt])).toEqual([['800000', now.toISOString()]])

  await say(page, 'دوچرخه رو فروختم ۳ میلیون')
  await expect(id(page, 'income-amount')).toHaveText(['۳٬۰۰۰٬۰۰۰ تومان'])
  await expect(id(page, 'finance-review')).toBeDisabled()
})

test('the person can say that it is not income and gets the normal suggestion', async ({ page }) => {
  const server = await connect(page)
  await open(page)
  const message = 'علی ۵۰۰ هزار تومن برای ورزش بهم داد'
  await say(page, message)
  await id(page, 'income-decline').click()
  await expect(id(page, 'assistant-item')).toContainText('ورزش')
  await expect(id(page, 'income-heading')).toHaveCount(0)
  await expect(text(page)).toHaveValue('')
  expect(server.pushes.map(p => [p.type, p.payload.text])).toEqual([['CaptureText', message]])

  // A refused message stays in the box, and the same answer is not asked for again.
  await say(page, clear)
  await id(page, 'income-decline').click()
  await expect(page.getByText('جمله را کوتاه‌تر و روشن‌تر بنویس.')).toBeVisible()
  await expect(text(page)).toHaveValue(clear)
  await id(page, 'assistant-capture').click()
  await expect.poll(() => server.of('CaptureText').length).toBe(3)
  await expect(id(page, 'income-heading')).toHaveCount(0)
})

test('the other parts of a message stay in the box until they are reviewed too', async ({ page }) => {
  const server = await connect(page)
  await open(page)
  const rest = 'فردا ساعت ۹ ورزش یادآوری کن'
  await say(page, clear + '، ' + rest)
  await expect(id(page, 'income-rest')).toContainText(rest)
  await id(page, 'finance-review').click()
  await id(page, 'finance-confirm').click()
  await expect(text(page)).toHaveValue(rest)
  await expect(id(page, 'assistant-notice')).toContainText('بقیهٔ پیام هنوز در کادر است.')
  await id(page, 'assistant-capture').click()
  await expect(id(page, 'assistant-item')).toContainText('ورزش')
  expect(server.pushes.map(p => p.type)).toEqual(['RecordIncome', 'CaptureText'])
  expect(server.of('CaptureText')[0].text).toBe(rest)
})

test('a space without an account or an income category leads to both and returns to the income', async ({ page }) => {
  const server = await connect(page, [])
  await open(page)
  await say(page, clear)
  await expect(id(page, 'finance-review')).toBeDisabled()
  await expect(page.getByText('هنوز دستهٔ درآمد نداری.')).toBeVisible()
  await id(page, 'income-wallet').click()
  await id(page, 'finance-name').fill('کیف پول')
  await id(page, 'finance-review').click()
  await id(page, 'finance-confirm').click()
  await expect(id(page, 'income-wallet')).toHaveCount(0)
  await expect(id(page, 'finance-amount')).toHaveValue('500000')
  await id(page, 'income-category').click()
  await expect(id(page, 'finance-kind')).toHaveValue('income')
  await page.locator('.finance-panel form').getByRole('button', { name: 'لغو', exact: true }).click()
  await expect(id(page, 'income-heading')).toBeFocused()
  await id(page, 'income-category').click()
  await id(page, 'finance-name').fill('هدیه')
  await id(page, 'finance-review').click()
  await id(page, 'finance-confirm').click()
  await expect(id(page, 'income-category')).toHaveCount(0)
  await expect(id(page, 'finance-name')).toHaveValue(clear)
  await id(page, 'finance-review').click()
  await id(page, 'finance-confirm').click()
  await expect(text(page)).toHaveValue('')
  // Nothing was created without its own review.
  expect(server.pushes.map(p => [p.type, p.payload.name])).toEqual([['CreateAccount', 'کیف پول'], ['CreateAccount', 'هدیه'], ['RecordIncome', undefined]])
})

test('an income written offline waits in the queue and is sent once after a second approval', async ({ page }) => {
  const server = await connect(page)
  await open(page)
  await id(page, 'cloud-offline-enable').click()
  await expect(id(page, 'cloud-offline-enable')).toBeChecked()
  server.network = false
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await expect(id(page, 'cloud-offline')).toBeVisible()
  await say(page, clear)
  await id(page, 'finance-review').click()
  await id(page, 'finance-confirm').click()
  await expect(id(page, 'finance-outbox')).toContainText('۵۰۰٬۰۰۰ تومان')
  await expect(text(page)).toHaveValue('')
  await expect(id(page, 'assistant-notice')).toContainText('هنوز ارسال نشده است')

  // One unsent entry at a time, as in the ledger form.
  await say(page, clear)
  await expect(page.getByText('یک ثبت ارسال‌نشده در دفتر مالی مانده است.', { exact: false })).toBeVisible()
  await expect(id(page, 'income-heading')).toHaveCount(0)
  await expect(text(page)).toHaveValue(clear)
  expect(server.pushes).toEqual([])

  server.network = true
  await expect(async () => {
    await automaticSync(page)
    await expect(id(page, 'cloud-offline')).toHaveCount(0, { timeout: 1500 })
  }).toPass({ timeout: 20_000 })
  await id(page, 'finance-send').click()
  await expect(id(page, 'cloud-income')).toHaveCount(1)
  expect(server.pushes.map(p => p.type)).toEqual(['RecordIncome'])
})

test('without offline access a lost connection keeps the message and sends nothing', async ({ page }) => {
  const server = await connect(page)
  await open(page)
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await say(page, clear)
  await expect(page.getByText('ارتباط برقرار نیست.', { exact: false })).toBeVisible()
  await expect(text(page)).toHaveValue(clear)
  expect(server.pushes).toEqual([])
})

test('a lost answer is checked by its receipt and the income is not recorded twice', async ({ page }) => {
  const server = await connect(page)
  await open(page)
  await say(page, clear)
  await id(page, 'finance-review').click()
  server.answer = 'lost'
  await id(page, 'finance-confirm').click()
  await expect(id(page, 'finance-recover')).toBeVisible()
  await expect(text(page)).toHaveValue(clear)
  server.answer = 'ok'
  await id(page, 'assistant-capture').click()
  await expect(page.getByText('نتیجهٔ ثبت قبلی روشن نیست.', { exact: false })).toBeVisible()
  await expect(id(page, 'income-heading')).toHaveCount(0)
  await expect(async () => {
    await id(page, 'finance-recover').click()
    await expect(id(page, 'finance-recover')).toHaveCount(0, { timeout: 1500 })
  }).toPass({ timeout: 20_000 })
  await expect(id(page, 'cloud-income')).toHaveCount(1)
  // The receipt finished the message, so it cannot be recorded a second time by accident.
  await expect(text(page)).toHaveValue('')
  expect(server.pushes.map(p => p.type)).toEqual(['RecordIncome'])
})

test('a sync that brings the income after a lost answer finishes the message too', async ({ page }) => {
  const server = await connect(page)
  await open(page)
  await say(page, clear)
  await id(page, 'finance-review').click()
  server.answer = 'lost'
  await id(page, 'finance-confirm').click()
  await expect(id(page, 'finance-recover')).toBeVisible()
  server.answer = 'ok'
  await expect(async () => {
    await automaticSync(page)
    await expect(id(page, 'cloud-income')).toHaveCount(1, { timeout: 1500 })
  }).toPass({ timeout: 20_000 })
  await expect(text(page)).toHaveValue('')
  expect(server.pushes).toHaveLength(1)
})

test('an income that never arrived keeps its message for another try', async ({ page }) => {
  const server = await connect(page)
  await open(page)
  await say(page, clear)
  await id(page, 'finance-review').click()
  server.answer = 'dropped'
  await id(page, 'finance-confirm').click()
  await expect(id(page, 'finance-recover')).toBeVisible()
  server.answer = 'ok'
  await expect(async () => {
    await id(page, 'finance-recover').click()
    await expect(id(page, 'finance-resolve')).toBeVisible({ timeout: 1500 })
  }).toPass({ timeout: 20_000 })
  await id(page, 'finance-resolve').click()
  await expect(id(page, 'finance-resolve')).toHaveCount(0)
  await expect(text(page)).toHaveValue(clear)
  await id(page, 'assistant-capture').click()
  await id(page, 'finance-review').click()
  await id(page, 'finance-confirm').click()
  await expect(id(page, 'cloud-income')).toHaveCount(1)
  await expect(text(page)).toHaveValue('')
})

test('an open ledger form is not replaced and an older server still gets the message', async ({ page }) => {
  const server = await connect(page)
  await open(page)
  await id(page, 'finance-new').click()
  await id(page, 'finance-name').fill('نان')
  await say(page, clear)
  await expect(page.getByText('یک فرم نیمه‌کاره در دفتر مالی باز است.', { exact: false })).toBeVisible()
  await expect(id(page, 'finance-name')).toHaveValue('نان')
  await expect(text(page)).toHaveValue(clear)
  expect(server.pushes).toEqual([])

  server.commands = ['CaptureText', 'RecordExpense']
  await id(page, 'cloud-refresh').click()
  await expect(id(page, 'cloud-refresh')).toBeEnabled()
  await id(page, 'assistant-capture').click()
  await expect.poll(() => server.pushes.map(p => p.type)).toEqual(['CaptureText'])
})

test('asking again for the same message keeps what was corrected in its form', async ({ page }) => {
  await connect(page)
  await open(page)
  await say(page, clear)
  await id(page, 'finance-amount').fill('450000')
  await id(page, 'assistant-capture').click()
  await expect(id(page, 'income-heading')).toBeFocused()
  await expect(id(page, 'finance-amount')).toHaveValue('450000')
})

test('a transcribed message takes the same path after the person inserts it', async ({ page }) => {
  await page.addInitScript(() => {
    // Neither a real microphone nor a real audio provider participates.
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } })
    class Recorder {
      static isTypeSupported(type: string) { return type === 'audio/webm' }
      state = 'inactive'
      ondataavailable?: (event: { data: Blob }) => void
      onstop?: () => void
      start() { this.state = 'recording' }
      stop() {
        this.state = 'inactive'
        setTimeout(() => {
          this.ondataavailable?.({ data: new Blob(['Synthetic clip']) })
          this.onstop?.()
        }, 10)
      }
    }
    Object.defineProperty(window, 'MediaRecorder', { value: Recorder })
  })
  const server = await connect(page)
  await open(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  for (const name of ['گفتار آنلاین', 'شروع ضبط', 'پایان ضبط', 'ارسال همین ضبط برای تبدیل', 'درج برای ویرایش'])
    await button(name).click()
  await expect(text(page)).toHaveValue(clear)
  await expect(id(page, 'income-heading')).toHaveCount(0)
  await id(page, 'assistant-capture').click()
  await expect(id(page, 'finance-amount')).toHaveValue('500000')
  await id(page, 'finance-review').click()
  await id(page, 'finance-confirm').click()
  await expect(id(page, 'cloud-income')).toHaveCount(1)
  // One clip was sent, by the existing consent. The text itself was not sent anywhere.
  expect(server.clips).toBe(1)
  expect(server.pushes.map(p => p.type)).toEqual(['RecordIncome'])
})
