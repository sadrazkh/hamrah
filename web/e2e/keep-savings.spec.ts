import {expect, test, type Page} from '@playwright/test'

// Synthetic account and records only. Every reply comes from the route below.
type Row = {kind: string; id: string; version: string; action: 'upsert'; value: Record<string, unknown>}
const row = (kind: string, id: string, value: Record<string, unknown>, version = '1'): Row =>
  ({kind, id, value, version, action: 'upsert'})
const goal = (progress: string, version: string) => row('saving_goal', 'g',
  {goalId: 'g', accountId: 'bank', target: '10000', progress}, version)
const income = (id: string, amount: string) => [row('entry', 'entry-' + id, {kind: 'income', businessDate: '2027-01-02', description: id}),
  row('posting', id, {accountId: 'bank', amount, entryId: 'entry-' + id, side: 'debit', lineNo: 1})]

async function open(page: Page, bound = true) {
  const workspaceId = crypto.randomUUID(), epoch = crypto.randomUUID()
  const base = {workspaceId, epoch, schemaVersion: 1}
  const records = [row('goal', 'g', {title: 'Trip', source: 'finance', unit: 'IRR', target: '10000'}),
    row('ledger_account', 'bank', {kind: 'bank', name: 'Card'}), row('ledger_account', 'cash', {kind: 'cash', name: 'Purse'}),
    ...income('salary', '1000'), ...income('gift', '2000'), ...(bound ? [goal('0', '1')] : [])]
  const batches: {revision: string; operationId: string; changes: Row[]}[] = []
  const server = {pushes: [] as Record<string, unknown>[], change(...changes: Row[]) {
    batches.push({revision: String(batches.length + 1), operationId: crypto.randomUUID(), changes})
  }}
  const actor = {workspaceIds: [workspaceId], userId: crypto.randomUUID(), deviceId: crypto.randomUUID(),
    sessionId: crypto.randomUUID(), expiresAt: new Date(Date.now() + 3_600_000).toISOString()}
  await page.route('**/v1/**', route => {
    const url = new URL(route.request().url()), path = url.pathname.slice(4)
    const json = (body: unknown) => route.fulfill({json: body})
    if (path === 'auth/session') return json(actor)
    if (path === 'auth/csrf') return json({token: 'synthetic'})
    if (path === 'capabilities') return json({supportedSchemas: [1], supportedCommands: ['BindSavingGoal', 'AllocateSaving', 'CreateAccount']})
    if (path === 'sync/snapshot') return json({...base, records, asOfRevision: '0', finalCursor: '0'})
    if (path === 'sync/changes') return json({...base, batches: batches.slice(Number(url.searchParams.get('cursor'))),
      hasMore: false, nextCursor: String(batches.length)})
    if (path === 'sync/ack') return route.fulfill({status: 204})
    if (path === 'sync/push') {
      const [cmd] = route.request().postDataJSON().commands
      server.pushes.push(cmd)
      if (cmd.type === 'CreateAccount') {
        server.change(row('ledger_account', cmd.entityId, {kind: 'cash', name: 'Extra'}))
        return json({results: [{operationId: cmd.operationId, revision: String(batches.length), epoch, status: 'accepted',
          entityId: cmd.entityId, entityVersion: '1', resultIds: [cmd.entityId]}]})
      }
      const version = String(Number(cmd.baseVersion) + 1), id = 'allocation-' + version
      server.change(goal(String(BigInt(cmd.payload.amount) + (version === '3' ? 300n : 0n)), version),
        row('saving_allocation', id, {savingId: 'g', postingId: cmd.payload.postingId, amount: cmd.payload.amount}))
      return json({results: [{operationId: cmd.operationId, revision: String(batches.length), epoch, status: 'accepted',
        entityId: 'g', entityVersion: version, resultIds: ['g', id]}]})
    }
    return route.fulfill({status: 404})
  })
  await page.goto('/')
  await page.getByTestId('lang').click()
  await page.getByTestId('cloud-open').click()
  const panel = page.getByTestId('savings')
  await panel.locator('summary').click()
  return {server, panel, amount: panel.locator('input[name=amount]'), choice: panel.locator('select[name=choice]'),
    review: panel.getByRole('button', {name: 'Review', exact: true}),
    async sync(name: string) {
      server.change(row('task', name, {title: name, state: 'open'}))
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(page.getByTestId('cloud-task').filter({hasText: name})).toBeVisible()
    }}
}

test('a half-typed saving stays while other records arrive, and empties only after its own save', async ({page}) => {
  const {server, amount, choice, review, sync, panel} = await open(page)
  await choice.selectOption('salary')
  await panel.locator('select[name=unit]').selectOption('rial')
  await amount.click()
  await page.keyboard.type('50')
  await sync('From another device')
  await expect(amount).toBeFocused()
  await page.keyboard.type('0')
  await expect(amount).toHaveValue('500')
  await expect(choice).toHaveValue('salary')
  await expect(panel.locator('select[name=unit]')).toHaveValue('rial')

  // Saving another financial record in between does not empty this form.
  await page.getByTestId('finance-new').click()
  await page.getByTestId('finance-name').fill('Extra')
  await page.getByTestId('finance-review').click()
  await page.getByTestId('finance-confirm').click()
  await expect(page.getByText('Saved to the cloud ledger.')).toBeVisible()
  await expect(amount).toHaveValue('500')

  await review.click()
  await page.getByTestId('finance-confirm').click()
  await expect(panel).toContainText('Progress · 50 tomans')
  await expect(amount).toHaveValue('')
  await expect(choice).toHaveValue('')
  await expect(panel.getByTestId('record-changed')).toHaveCount(0)
  expect(server.pushes).toMatchObject([{type: 'CreateAccount'},
    {type: 'AllocateSaving', baseVersion: '1', payload: {postingId: 'salary', amount: '500'}}])
})

test('a saving typed on an older version waits for a decision and is sent on the current one', async ({page}) => {
  const {server, amount, choice, review, sync, panel} = await open(page)
  await choice.selectOption('gift')
  await amount.fill('70')
  server.change(goal('300', '2'), row('saving_allocation', 'elsewhere', {savingId: 'g', postingId: 'salary', amount: '300'}))
  await sync('With the allocation')
  await expect(panel.getByTestId('record-changed')).toContainText('Remaining · 970 tomans')
  await expect(amount).toHaveValue('70')
  await expect(review).toBeDisabled()
  await panel.getByRole('button', {name: 'Continue with the current version'}).click()
  await expect(amount).toHaveValue('70')
  await review.click()
  await page.getByTestId('finance-confirm').click()
  await expect(panel).toContainText('Progress · 100 tomans')
  expect(server.pushes).toMatchObject([{baseVersion: '2', payload: {postingId: 'gift', amount: '700'}}])
})

test('a posting that was used elsewhere asks for another choice and keeps the amount', async ({page}) => {
  const {amount, choice, review, sync, panel, server} = await open(page)
  await choice.selectOption('salary')
  await amount.fill('70')
  server.change(row('entry', 'undo', {kind: 'reversal', businessDate: '2027-01-02', reversesId: 'entry-salary'}))
  await sync('With the reversal')
  await expect(panel).toContainText('The earlier choice is no longer available.')
  await expect(amount).toHaveValue('70')
  await expect(choice).toHaveValue('')
  await review.click()
  expect(server.pushes).toEqual([])
  await choice.selectOption('gift')
  await expect(panel).not.toContainText('The earlier choice is no longer available.')
})
