import {expect, test, type Locator, type Page} from '@playwright/test'

// Synthetic account and records only. Every reply comes from the routes below.
type Row = {kind: string; id: string; version: string; action: 'upsert' | 'delete'; value?: Record<string, unknown>}
const row = (kind: string, id: string, value: Record<string, unknown>, version = '1'): Row =>
  ({kind, id, value, version, action: 'upsert'})
const wallet = crypto.randomUUID(), loan = crypto.randomUUID(), noteId = crypto.randomUUID()
const task = crypto.randomUUID(), slot = crypto.randomUUID()
const writing = ['create', 'edit', 'resolve', 'check', 'trash', 'restore', 'purge'].map(c => 'writing.' + c)
const commands = [...writing, 'CaptureText', 'CreateTask', 'CreateProject', 'RecordExpense', 'CreateAccount',
  'OpenObligation', 'SettleObligation', 'ReverseObligation', 'SetOccurrenceState', 'MoveOccurrence']
const debt = (outstanding: string, version = '1') => row('obligation', loan,
  {kind: 'receivable', title: 'Synthetic loan', currency: 'IRR', state: outstanding === '0' ? 'settled' : 'open', outstanding}, version)
const other = (name: string) => row('task', crypto.randomUUID(), {title: name, state: 'open'})

function gate() {
  let release!: () => void
  const ready = new Promise<void>(resolve => {release = resolve})
  return {ready, release}
}

async function connect(page: Page) {
  const workspaceId = crypto.randomUUID(), epoch = crypto.randomUUID()
  const base = {workspaceId, epoch, schemaVersion: 1}
  const records = [row('ledger_account', wallet, {kind: 'bank', name: 'Card'}), debt('5000'),
    row('task', task, {title: 'Synthetic task', state: 'open'}),
    row('occurrence', slot, {taskId: task, state: 'open', plannedDate: '2031-01-02', plannedTime: '09:00', timeZone: 'Asia/Tehran'})]
  const batches: {revision: string; operationId: string; changes: Row[]}[] = []
  const server = {
    epoch, records, commands: [...commands], policyId: crypto.randomUUID(),
    revision: () => String(batches.length),
    actor: {workspaceIds: [workspaceId], userId: crypto.randomUUID(), deviceId: crypto.randomUUID(),
      sessionId: crypto.randomUUID(), expiresAt: new Date(Date.now() + 3_600_000).toISOString()},
    note: {id: noteId, version: '1', state: 'active', deletedAt: null, items: [], heads: [
      {title: 'Synthetic note', body: 'First body', day: null, tags: [], hidden: false}]},
    pushes: [] as {operationId: string; type: string; entityId: string; baseVersion: string | null; payload: Record<string, unknown>}[],
    outcome: undefined as undefined | ((cmd: {operationId: string; entityId: string}) => object | Promise<object>),
    session: 200, sessions: 0, acks: 0, pages: 0,
    receipt: undefined as undefined | string,
    held: false,
    /** Hold the next requests for this path until released. */
    hold: undefined as undefined | {path: string; ready: Promise<void>; reached: () => void},
    network: 'up' as 'up' | 'down' | 'silent',
    change(...changes: Row[]) {
      batches.push({revision: String(batches.length + 1), operationId: crypto.randomUUID(), changes})
    },
    pause(path: string) {
      const {ready, release} = gate(), arrived = gate()
      server.hold = {path, ready, reached: arrived.release}
      return {reached: arrived.ready, release: () => {server.hold = undefined; release()}}
    },
  }
  await page.route('**/v1/**', async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname.slice(4)
    const json = (body: unknown) => route.fulfill({json: body})
    if (server.network === 'down') return route.abort('internetdisconnected')
    if (server.network === 'silent') return
    if (server.hold?.path === path) {
      server.held = true
      server.hold.reached()
      await server.hold.ready
      server.held = false
    }
    if (path === 'auth/session') {
      server.sessions++
      return server.session === 200 ? json(server.actor) : route.fulfill({status: server.session, json: {code: 'denied'}})
    }
    if (path === 'auth/csrf') return json({token: 'synthetic'})
    if (path === 'auth/login') return json(server.actor)
    if (path === 'auth/logout') return route.fulfill({status: 204})
    if (path === 'capabilities') return json({supportedSchemas: [1], supportedCommands: server.commands, writingVersion: 1})
    if (path === 'sync/snapshot') return json({...base, workspaceId: url.searchParams.get('workspaceId'), records,
      asOfRevision: '0', finalCursor: '0'})
    if (path === 'sync/changes') {
      const seen = Number(url.searchParams.get('cursor'))
      return json({...base, workspaceId: url.searchParams.get('workspaceId'), batches: batches.slice(seen),
        hasMore: false, nextCursor: String(batches.length)})
    }
    if (path === 'sync/ack') {
      server.acks++
      return route.fulfill({status: 204})
    }
    if (path === 'sync/writing') {
      server.pages++
      return json({epoch, revision: String(batches.length), items: [server.note], nextAfter: null})
    }
    if (path === 'sync/push') {
      const [cmd] = request.postDataJSON().commands
      server.pushes.push(cmd)
      return json({results: [await server.outcome?.(cmd) ?? {operationId: cmd.operationId, entityId: cmd.entityId, status: 'conflict'}]})
    }
    if (path.startsWith('sync/receipts/') && server.receipt)
      return json({operationId: path.split('/').at(-1), entityId: server.pushes.at(-1)?.entityId, status: server.receipt})
    return route.fulfill({status: 404, json: {code: 'receipt.missing'}})
  })
  // A real timeout signal, shortened on demand so an unanswered request fails within the test.
  await page.addInitScript(() => {
    const original = AbortSignal.timeout.bind(AbortSignal)
    AbortSignal.timeout = (ms: number) => original(Number(document.documentElement.dataset.timeout ?? ms))
  })
  return server
}
type Server = Awaited<ReturnType<typeof connect>>

const id = (page: Page, key: string) => page.getByTestId(key)
/** What the foreground timer, a returning tab or a restored connection triggers. */
const automaticSync = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')))
const state = (field: Locator) => field.evaluate((e: HTMLInputElement) =>
  ({focused: document.activeElement === e, enabled: !e.matches(':disabled'), value: e.value, caret: e.selectionStart}))

async function open(page: Page) {
  await page.goto('/')
  await id(page, 'lang').click()
  await id(page, 'cloud-open').click()
  await expect(id(page, 'cloud-task').first()).toBeVisible()
  await expect(id(page, 'cloud-refresh')).toBeEnabled()
}

const loans = (page: Page) => page.locator('details').filter({has: page.locator('summary', {hasText: 'Receivables and loans'})})
const fields: Record<string, (page: Page) => Promise<Locator>> = {
  'a note': async page => {
    const panel = id(page, 'private-writing')
    await panel.getByRole('button', {name: 'Cloud private writing'}).click()
    await panel.locator('summary', {hasText: 'Synthetic note'}).click()
    await expect(id(page, 'cloud-refresh')).toBeEnabled()
    return panel.locator('textarea')
  },
  'an assistant message': async page => {
    await id(page, 'assistant-open').click()
    return id(page, 'assistant-text')
  },
  'a new plan': async page => {
    await id(page, 'plan-new').click()
    return id(page, 'plan-title')
  },
  'a loan': async page => {
    await loans(page).locator('summary').click()
    await loans(page).locator('select[name=kind]').selectOption('borrowing')
    await loans(page).locator('input[name=amount]').fill('125')
    return loans(page).locator('input[name=title]')
  },
}

/** Type a phrase and leave the caret inside it, so a lost caret is visible in what is typed next. */
async function half(page: Page, field: Locator) {
  await field.click()
  await field.fill('')
  await page.keyboard.type('half here')
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft')
  expect(await state(field)).toEqual({focused: true, enabled: true, value: 'half here', caret: 4})
}

for (const [name, reach] of Object.entries(fields)) {
  test('typing ' + name + ' continues while an automatic sync brings a new revision', async ({page}) => {
    const server = await connect(page)
    await open(page)
    const field = await reach(page)
    await half(page, field)
    server.change(other('From another device'))
    const pause = server.pause('auth/session')
    await automaticSync(page)
    await pause.reached
    await page.keyboard.type(' dur')
    expect(await state(field)).toEqual({focused: true, enabled: true, value: 'half dur here', caret: 8})
    pause.release()
    await expect(id(page, 'cloud-task').filter({hasText: 'From another device'})).toBeVisible()
    await expect(id(page, 'cloud-refresh')).toBeEnabled()
    await page.keyboard.type('ing')
    expect(await state(field)).toEqual({focused: true, enabled: true, value: 'half during here', caret: 11})
    if (name === 'a loan') {
      await expect(loans(page).locator('input[name=amount]')).toHaveValue('125')
      await expect(loans(page).locator('select[name=kind]')).toHaveValue('borrowing')
    }
    expect(server.pushes).toEqual([])
  })

  for (const access of ['without', 'with']) {
    test('typing ' + name + ' survives a timeout and reconnect ' + access + ' offline access', async ({page}) => {
      const server = await connect(page)
      await open(page)
      if (access === 'with') {
        await id(page, 'cloud-offline-enable').click()
        await expect(id(page, 'cloud-offline-enable')).toBeChecked()
      }
      const field = await reach(page)
      await half(page, field)
      server.network = 'silent'
      await page.evaluate(() => {document.documentElement.dataset.timeout = '200'})
      await automaticSync(page)
      await expect(id(page, 'cloud-delayed')).toBeVisible()
      await expect(id(page, 'cloud-logout')).toBeDisabled()
      await page.keyboard.type(' lost')
      expect(await state(field)).toEqual({focused: true, enabled: true, value: 'half lost here', caret: 9})
      server.network = 'up'
      server.change(other('After reconnect'))
      await page.evaluate(() => {delete document.documentElement.dataset.timeout})
      await expect(async () => {
        await automaticSync(page)
        await expect(id(page, 'cloud-task').filter({hasText: 'After reconnect'})).toBeVisible({timeout: 1500})
      }).toPass({timeout: 20_000})
      await expect(id(page, 'cloud-logout')).toBeEnabled()
      await page.keyboard.type(' and back')
      expect(await state(field)).toEqual({focused: true, enabled: true, value: 'half lost and back here', caret: 18})
      expect(server.pushes).toEqual([])
    })
  }
}

test('a manual refresh keeps the cloud data on screen and a half-written expense in place', async ({page}) => {
  const server = await connect(page)
  await open(page)
  await id(page, 'finance-new').click()
  await id(page, 'finance-amount').fill('1250')
  await id(page, 'finance-name').fill('Half an expense')
  const pause = server.pause('capabilities')
  await id(page, 'cloud-refresh').click()
  await pause.reached
  await expect(id(page, 'cloud-task').first()).toBeVisible()
  await expect(id(page, 'finance-amount')).toHaveValue('1250')
  pause.release()
  await expect(id(page, 'cloud-refresh')).toBeEnabled()
  await expect(id(page, 'finance-amount')).toHaveValue('1250')
  await expect(id(page, 'finance-name')).toHaveValue('Half an expense')
})

test('the dialog closes during an automatic sync', async ({page}) => {
  const server = await connect(page)
  await open(page)
  const pause = server.pause('sync/changes')
  await automaticSync(page)
  await pause.reached
  const close = page.getByRole('button', {name: 'Close', exact: true})
  await expect(close).toBeEnabled({timeout: 2000})
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(id(page, 'cloud-open')).toBeFocused()
  pause.release()
  await id(page, 'cloud-open').click()
  await expect(id(page, 'cloud-task').first()).toBeVisible()
  expect(server.pushes).toEqual([])
})

test('the 45 second timer does not interrupt typing', async ({page}) => {
  await page.clock.install()
  const server = await connect(page)
  await open(page)
  const field = await fields['an assistant message'](page)
  await half(page, field)
  const before = server.sessions
  server.change(other('From the timer'))
  const pause = server.pause('sync/changes')
  await page.clock.runFor(45_500)
  await pause.reached
  expect(server.sessions).toBe(before + 1)
  await page.keyboard.type(' timed')
  expect(await state(field)).toEqual({focused: true, enabled: true, value: 'half timed here', caret: 10})
  pause.release()
  await expect(id(page, 'cloud-task').filter({hasText: 'From the timer'})).toBeVisible()
  expect(await state(field)).toEqual({focused: true, enabled: true, value: 'half timed here', caret: 10})
})

// Submitting: one operation at a time, never on data the user has not seen, never twice.

const accepted = (server: Server, kind: string, value: Record<string, unknown>) => (cmd: {operationId: string; entityId: string}) => {
  server.change(row(kind, cmd.entityId, value))
  return {operationId: cmd.operationId, entityId: cmd.entityId, status: 'accepted', entityVersion: '1',
    epoch: server.epoch, revision: server.revision()}
}

async function plan(page: Page, title: string) {
  await id(page, 'plan-new').click()
  await id(page, 'plan-title').fill(title)
  await id(page, 'plan-review').click()
}

test('confirming during an automatic sync waits for it and sends once', async ({page}) => {
  const server = await connect(page)
  await open(page)
  await plan(page, 'Planned once')
  server.outcome = accepted(server, 'task', {title: 'Planned once', state: 'open'})
  const pause = server.pause('sync/changes')
  await automaticSync(page)
  await pause.reached
  await id(page, 'plan-confirm').click()
  await expect(id(page, 'plan-confirm')).toBeDisabled()
  await expect(page.getByRole('button', {name: 'Close', exact: true})).toBeEnabled()
  expect(server.pushes).toEqual([])
  pause.release()
  await expect(id(page, 'cloud-task').filter({hasText: 'Planned once'})).toBeVisible()
  await expect(id(page, 'cloud-refresh')).toBeEnabled()
  expect(server.pushes.map(p => p.type)).toEqual(['CreateTask'])
})

test('a confirmation tapped before new data arrives is not sent until it is reviewed again', async ({page}) => {
  const server = await connect(page)
  await open(page)
  await loans(page).locator('summary').click()
  await loans(page).getByLabel('Obligation').selectOption(loan)
  await loans(page).locator('select[name=accountId]').selectOption(wallet)
  await loans(page).locator('input[name=amount]').fill('200')
  await loans(page).locator('select[name=method]').selectOption('cash')
  await loans(page).getByRole('button', {name: 'Review', exact: true}).click()
  server.change(debt('3000', '2'))
  const pause = server.pause('sync/changes')
  await automaticSync(page)
  await pause.reached
  await id(page, 'finance-confirm').click()
  pause.release()
  await expect(page.getByText('Data changed. Review again.')).toBeVisible()
  await expect(id(page, 'finance-confirm')).toBeDisabled()
  expect(server.pushes).toEqual([])

  // Back in the form the amount is still there, bound to the balance that was on screen when it was typed.
  await page.locator('.finance-panel').getByRole('button', {name: 'Cancel', exact: true}).click()
  await expect(loans(page).locator('input[name=amount]')).toHaveValue('200')
  await expect(loans(page).getByTestId('record-changed')).toContainText('Outstanding')
  await expect(loans(page).getByRole('button', {name: 'Review', exact: true})).toBeDisabled()
  await loans(page).getByRole('button', {name: 'Continue with the current version'}).click()
  await expect(loans(page).locator('input[name=amount]')).toHaveValue('200')
  await loans(page).getByRole('button', {name: 'Review', exact: true}).click()
  await id(page, 'finance-confirm').click()
  await expect.poll(() => server.pushes.map(p => [p.type, p.entityId, p.baseVersion])).toEqual([['SettleObligation', loan, '2']])
})

for (const locks of ['with', 'without']) {
  test('closing during a sent write neither cancels nor repeats it ' + locks + ' Web Locks', async ({page}) => {
    if (locks === 'without') await page.addInitScript(() => Object.defineProperty(navigator, 'locks', {value: undefined}))
    const server = await connect(page)
    await open(page)
    await id(page, 'cloud-offline-enable').click()
    await expect(id(page, 'cloud-offline-enable')).toBeChecked()
    await page.context().setOffline(true)
    await expect(id(page, 'cloud-offline')).toBeVisible()
    await id(page, 'cloud-task-toggle').first().click()
    await expect(id(page, 'cloud-outbox')).toBeVisible()
    server.outcome = cmd => {
      server.change(row('occurrence', slot, {taskId: task, state: 'done', plannedDate: '2031-01-02', plannedTime: '09:00',
        timeZone: 'Asia/Tehran'}, '2'))
      return {operationId: cmd.operationId, entityId: cmd.entityId, status: 'accepted', entityVersion: '2',
        epoch: server.epoch, revision: server.revision()}
    }
    const pause = server.pause('sync/push')
    await page.context().setOffline(false)
    await pause.reached
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await id(page, 'cloud-open').click()
    await expect(page.getByRole('dialog')).toBeVisible()
    pause.release()
    await expect(id(page, 'cloud-task-toggle').first()).toHaveAttribute('aria-pressed', 'true')
    await expect(id(page, 'cloud-refresh')).toBeEnabled()
    await expect(id(page, 'cloud-outbox')).toHaveCount(0)
    expect(server.pushes.map(p => p.type)).toEqual(['SetOccurrenceState'])
  })
}

test('an uncertain plan keeps an unrelated half-written message and is sent once', async ({page}) => {
  const server = await connect(page)
  await open(page)
  const message = await fields['an assistant message'](page)
  await message.fill('Half a message')
  await plan(page, 'Uncertain plan')
  const pause = server.pause('sync/push')
  await page.evaluate(() => {document.documentElement.dataset.timeout = '300'})
  await id(page, 'plan-confirm').click()
  await pause.reached
  await expect(id(page, 'plan-receipt')).toBeVisible()
  await expect(message).toBeHidden()
  await page.evaluate(() => {delete document.documentElement.dataset.timeout})
  pause.release()
  server.receipt = 'conflict'
  await expect(async () => {
    await id(page, 'plan-receipt').click()
    await expect(id(page, 'plan-receipt')).toHaveCount(0, {timeout: 1500})
  }).toPass({timeout: 20_000})
  await expect(message).toHaveValue('Half a message')
})

test('an uncertain task change hides the list until the next sync and keeps a half-written message', async ({page}) => {
  const server = await connect(page)
  await open(page)
  const message = await fields['an assistant message'](page)
  await message.fill('Half a message')
  const pause = server.pause('sync/push')
  await page.evaluate(() => {document.documentElement.dataset.timeout = '300'})
  await id(page, 'cloud-task-toggle').first().click()
  await pause.reached
  await expect(page.getByText('Outcome unknown.')).toBeVisible()
  await expect(id(page, 'cloud-task').first()).toBeHidden()
  await expect(message).toBeHidden()
  await page.evaluate(() => {delete document.documentElement.dataset.timeout})
  pause.release()
  await automaticSync(page)
  await expect(id(page, 'cloud-task').first()).toBeVisible()
  await expect(message).toHaveValue('Half a message')
  expect(server.pushes).toHaveLength(1)
})

// A record that really changed keeps the text, says so, and binds the next submission to the version shown.

test('a note changed on another device keeps the typed text and shows the current one', async ({page}) => {
  const server = await connect(page)
  await open(page)
  const field = await fields['a note'](page)
  await half(page, field)
  server.note = {...server.note, version: '2', heads: [{...server.note.heads[0], body: 'Body from elsewhere'}]}
  server.change(other('Marker'))
  await automaticSync(page)
  const panel = id(page, 'private-writing')
  await expect(panel.getByTestId('record-changed')).toContainText('Body from elsewhere')
  expect(await state(field)).toEqual({focused: true, enabled: true, value: 'half here', caret: 4})
  await expect(panel.getByRole('button', {name: 'Save draft'})).toBeDisabled()
  await panel.getByRole('button', {name: 'Continue with the current version'}).click()
  await expect(field).toHaveValue('half here')
  await panel.getByRole('button', {name: 'Save draft'}).click()
  await expect(panel.getByText('Based on version 2')).toBeVisible()
  expect(server.pushes).toEqual([])
})

test('a stale review cannot be confirmed and returns to the typed expense', async ({page}) => {
  const server = await connect(page)
  await open(page)
  await id(page, 'finance-new').click()
  await id(page, 'finance-mode').selectOption('wallet')
  await id(page, 'finance-name').fill('Half a wallet')
  await id(page, 'finance-review').click()
  server.change(other('Marker'))
  await automaticSync(page)
  await expect(id(page, 'cloud-task').filter({hasText: 'Marker'})).toBeVisible()
  await expect(id(page, 'finance-confirm')).toBeDisabled()
  await page.locator('.finance-panel').getByRole('button', {name: 'Cancel', exact: true}).click()
  await expect(id(page, 'finance-name')).toHaveValue('Half a wallet')
  expect(server.pushes).toEqual([])
})

test('an occurrence moved elsewhere keeps the typed date and is never confirmed on the old version', async ({page}) => {
  const server = await connect(page)
  await open(page)
  await id(page, 'cloud-task-move').click()
  await id(page, 'cloud-move-date').fill('2031-03-04')
  server.change(row('occurrence', slot, {taskId: task, state: 'open', plannedDate: '2031-02-02', plannedTime: '10:00',
    timeZone: 'Asia/Tehran'}, '2'))
  await automaticSync(page)
  await expect(id(page, 'record-changed')).toContainText('2031-02-02 10:00')
  await expect(id(page, 'cloud-move-date')).toHaveValue('2031-03-04')
  await expect(id(page, 'cloud-edit-confirm')).toBeDisabled()
  await page.getByRole('button', {name: 'Continue with the current version'}).click()
  await id(page, 'cloud-edit-confirm').click()
  await expect.poll(() => server.pushes.map(p => [p.type, p.baseVersion])).toEqual([['MoveOccurrence', '2']])
})

// Security limits. Typed text lives in memory only and goes away with the session.

const secret = 'Synthetic private phrase'
async function secrets(page: Page) {
  await (await fields['a note'](page)).fill(secret + ' note')
  await (await fields['an assistant message'](page)).fill(secret + ' message')
  await (await fields['a new plan'](page)).fill(secret + ' plan')
  await (await fields['a loan'](page)).fill(secret + ' loan')
}
/** Everything a person could still read: rendered text and the value of every field, shown or hidden. */
const readable = (page: Page) => page.evaluate(() => document.body.textContent + [...document.querySelectorAll<HTMLInputElement>(
  'input, textarea, select')].map(e => e.value).join('\n'))
async function cleared(page: Page) {
  await expect(id(page, 'cloud-login')).toBeVisible()
  const text = await readable(page)
  for (const trace of [secret, 'Synthetic note', 'Synthetic task', 'Synthetic loan']) expect(text).not.toContain(trace)
}
/** Sign in again, as someone else, and open the same forms. */
async function another(page: Page, server: Server) {
  server.session = 200
  server.actor = {...server.actor, userId: crypto.randomUUID(), sessionId: crypto.randomUUID(), workspaceIds: [crypto.randomUUID()],
    expiresAt: new Date(Date.now() + 3_600_000).toISOString()}
  await id(page, 'cloud-username').fill('other_user')
  await id(page, 'cloud-password').fill('synthetic-passphrase')
  await id(page, 'cloud-login').click()
  await expect(id(page, 'cloud-task').first()).toBeVisible()
  await expect(id(page, 'cloud-refresh')).toBeEnabled()
  for (const reach of Object.values(fields)) await expect(await reach(page)).not.toHaveValue(new RegExp(secret))
  expect(await readable(page)).not.toContain(secret)
}

test('typed text is not written to browser storage', async ({page}) => {
  await connect(page)
  await open(page)
  await id(page, 'cloud-offline-enable').click()
  await expect(id(page, 'cloud-offline-enable')).toBeChecked()
  await secrets(page)
  await automaticSync(page)
  await expect(id(page, 'cloud-refresh')).toBeEnabled()
  const stored = await page.evaluate(async () => {
    const found = [JSON.stringify({...localStorage}), JSON.stringify({...sessionStorage})]
    for (const {name} of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((done, fail) => {
        const request = indexedDB.open(name!)
        request.onsuccess = () => done(request.result)
        request.onerror = () => fail(request.error)
      })
      for (const store of db.objectStoreNames) found.push(await new Promise<string>((done, fail) => {
        const request = db.transaction(store).objectStore(store).getAll()
        request.onsuccess = () => done(JSON.stringify(request.result, (_, v) => v instanceof Map ? [...v] : v))
        request.onerror = () => fail(request.error)
      }))
      db.close()
    }
    return found.join('\n')
  })
  expect(stored).toContain('Synthetic task')
  expect(stored).not.toContain(secret)
})

test('signing out while typing clears everything, even during an automatic sync', async ({page}) => {
  const server = await connect(page)
  await open(page)
  await secrets(page)
  const pause = server.pause('sync/changes')
  await automaticSync(page)
  await pause.reached
  await id(page, 'cloud-logout').click()
  pause.release()
  await cleared(page)
  await another(page, server)
})

test('signing out in another tab clears typed text and a late sync cannot bring it back', async ({page}) => {
  const server = await connect(page)
  await open(page)
  await secrets(page)
  const pause = server.pause('sync/changes')
  await automaticSync(page)
  await pause.reached
  await page.evaluate(() => new BroadcastChannel('hamrah-account').postMessage('logout'))
  await cleared(page)
  const acks = server.acks
  pause.release()
  await expect.poll(() => server.acks).toBeGreaterThan(acks)
  await cleared(page)
  await another(page, server)
})

for (const status of [401, 403]) {
  test('an automatic sync refused with ' + status + ' clears typed text', async ({page}) => {
    const server = await connect(page)
    await open(page)
    await secrets(page)
    server.session = status
    await automaticSync(page)
    await cleared(page)
    await another(page, server)
  })
}

test('the end of the session clears typed text while the connection is lost', async ({page}) => {
  const server = await connect(page)
  server.actor.expiresAt = new Date(Date.now() + 9000).toISOString()
  await open(page)
  await secrets(page)
  server.network = 'down'
  await automaticSync(page)
  await expect(id(page, 'cloud-delayed')).toBeVisible()
  await expect(id(page, 'plan-title')).toHaveValue(secret + ' plan')
  await expect(id(page, 'cloud-login')).toBeVisible({timeout: 12_000})
  await cleared(page)
})

test('the app lock clears typed text', async ({page}) => {
  const password = 'Synthetic-demo-123'
  await connect(page)
  await page.goto('/')
  await id(page, 'history').click()
  await id(page, 'privacy').click()
  await id(page, 'privacy-secret').fill(password)
  await id(page, 'privacy-again').fill(password)
  await id(page, 'privacy-submit').click()
  await id(page, 'gate-password').fill(password)
  await id(page, 'gate-unlock').click()
  await id(page, 'lang').click()
  await id(page, 'cloud-open').click()
  await expect(id(page, 'cloud-task').first()).toBeVisible()
  await expect(id(page, 'cloud-refresh')).toBeEnabled()
  await secrets(page)
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', {persisted: true})))
  await expect(id(page, 'gate-unlock')).toBeVisible()
  expect(await readable(page)).not.toContain('Synthetic')
  await id(page, 'gate-password').fill(password)
  await id(page, 'gate-unlock').click()
  await id(page, 'cloud-open').click()
  await expect(id(page, 'cloud-task').first()).toBeVisible()
  await expect(id(page, 'cloud-refresh')).toBeEnabled()
  for (const reach of Object.values(fields)) await expect(await reach(page)).not.toHaveValue(new RegExp(secret))
})

test('a session check that answers late does not replace a sign-in form in use', async ({page}) => {
  const server = await connect(page)
  server.network = 'down'
  await page.goto('/')
  await id(page, 'lang').click()
  await id(page, 'cloud-open').click()
  await expect(id(page, 'cloud-delayed')).toBeVisible()
  server.network = 'up'
  const pause = server.pause('auth/session')
  await expect(async () => {
    await automaticSync(page)
    await expect.poll(() => server.held, {timeout: 1500}).toBe(true)
  }).toPass({timeout: 20_000})
  await id(page, 'cloud-username').pressSequentially('synthetic_user')
  pause.release()
  await expect.poll(() => server.sessions).toBe(1)
  await page.waitForTimeout(300)
  expect(await state(id(page, 'cloud-username'))).toEqual({focused: true, enabled: true, value: 'synthetic_user', caret: 14})
})

test('smaller forms keep typed values across an unrelated revision and stop when their own record changes', async ({page}) => {
  const server = await connect(page)
  const project = crypto.randomUUID(), goal = crypto.randomUUID(), draft = crypto.randomUUID(), captureId = crypto.randomUUID()
  const target = (version: string, manualTotal: string) => row('goal', goal, {projectId: project, title: 'Synthetic goal',
    target: '20', unit: 'pages', source: 'manual', manualTotal}, version)
  const item = (version: string, title: string) => row('draft_item', draft, {state: 'incomplete', intent: 'CreateTask',
    captureId, payload: {title}, missing: ['dueDate']}, version)
  const policy = (version: string, negativePolicy: string) => row('balance_policy', server.policyId, {accountId: wallet,
    unknownPolicy: 'warn', negativePolicy, openingState: 'unknown'}, version)
  server.records.push(row('project', project, {title: 'Synthetic project', state: 'active'}), target('1', '3'),
    item('1', 'Synthetic draft'), policy('1', 'warn'))
  server.commands.push('CreateGoal', 'LogGoalProgress', 'ReviseDraftItem', 'SetReminder', 'SetBalancePolicy')
  await open(page)

  await id(page, 'projects').locator('summary').first().click()
  await id(page, 'project-picker').selectOption(project)
  const progress = id(page, 'projects').getByLabel('Add progress')
  await progress.fill('4')
  await id(page, 'projects').locator('summary', {hasText: 'New goal'}).click()
  await id(page, 'goal-title').fill('Half a goal')
  await id(page, 'assistant-open').click()
  await id(page, 'assistant-value').fill('2031-05-06')
  await id(page, 'plan-reminders').click()
  await id(page, 'plan-slot').selectOption({index: 1})
  await id(page, 'plan-reminder').fill('45')
  await id(page, 'finance-policy').click()
  await id(page, 'finance-opening').fill('7000')
  const kept = async () => {
    await expect(progress).toHaveValue('4')
    await expect(id(page, 'goal-title')).toHaveValue('Half a goal')
    await expect(id(page, 'assistant-value')).toHaveValue('2031-05-06')
    await expect(id(page, 'plan-reminder')).toHaveValue('45')
    await expect(id(page, 'finance-opening')).toHaveValue('7000')
  }
  server.change(other('Unrelated'))
  await automaticSync(page)
  await expect(id(page, 'cloud-task').filter({hasText: 'Unrelated'})).toBeVisible()
  await kept()
  await expect(id(page, 'record-changed')).toHaveCount(0)

  server.change(target('2', '9'), item('2', 'Renamed draft'), policy('2', 'block'), row('project', project,
    {title: 'Synthetic project', state: 'active', dueOn: '2031-12-01'}, '2'), row('occurrence', slot,
    {taskId: task, state: 'open', plannedDate: '2031-01-03', plannedTime: '09:00', timeZone: 'Asia/Tehran'}, '2'))
  await automaticSync(page)
  await expect(page.getByText('Renamed draft')).toBeVisible()
  await kept()
  await expect(id(page, 'record-changed')).toHaveCount(4)
  await expect(page.getByText('Schedule changed. Select again.')).toBeVisible()
  for (const name of ['Log progress', 'Save goal', 'Update suggestion'])
    await expect(page.getByRole('button', {name, exact: true})).toBeDisabled()
  await expect(id(page, 'plan-set-reminder')).toBeDisabled()
  await expect(id(page, 'finance-policy-review')).toBeDisabled()

  await id(page, 'plan-slot').selectOption({index: 1})
  await expect(id(page, 'plan-reminder')).toHaveValue('45')
  await progress.locator('..').locator('..').getByRole('button', {name: 'Continue with the current version'}).click()
  await id(page, 'projects').getByLabel('Milestone day').fill('2031-01-01')
  await page.getByRole('button', {name: 'Log progress', exact: true}).click()
  await expect.poll(() => server.pushes.map(p => [p.type, p.baseVersion, p.payload.delta])).toEqual([['LogGoalProgress', '2', '4']])
})
