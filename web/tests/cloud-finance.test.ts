import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { Api, Problem, refresh, type Access, type CloudData, type Outcome } from '../src/sync/cloud'
import { command, ledger, pendingFinance, postFinance, recoverFinance, rial, type MoneyCommand } from '../src/sync/cloud-finance'

const uuid = () => crypto.randomUUID()
const instant = new Date('2026-12-19T21:40:00Z')
const wallet = uuid(), category = uuid(), backing = uuid(), policy = uuid()
const row = (kind: string, id: string, value: Record<string, unknown>, version = '1') =>
  ({ kind, id, action: 'upsert' as const, value, version })
const accounts = [
  row('ledger_account', wallet, { name: 'Cash', kind: 'cash', accountClass: 'asset' }),
  row('ledger_account', backing, { name: 'Food', kind: 'category', accountClass: 'expense' }),
  row('category', category, { title: 'Food', accountId: backing }),
  row('balance_policy', policy, { accountId: wallet, openingState: 'unknown' }, '4'),
]
function purchase(id: string, amount: string, extra = {}) {
  const reverse = 'reversesId' in extra
  return [
    row('entry', id, { kind: reverse ? 'reversal' : 'expense', businessDate: '2026-12-19',
      rootEntryId: id, chainVersion: '1', ...extra }),
    row('posting', uuid(), { entryId:id, lineNo:1, side:reverse ? 'credit' : 'debit', amount, accountId: backing }),
    row('posting', uuid(), { entryId:id, lineNo:2, side:reverse ? 'debit' : 'credit', amount, accountId: wallet }),
  ]
}
test('wallet balances include reversals while history shows only the latest document and exact chain proof', () => {
  const original = uuid(), replacement = uuid()
  const records = [...accounts, ...purchase(original, '101'), ...purchase(uuid(), '101', {reversesId: original}),
    ...purchase(replacement, '9007199254740993', {rootEntryId:original, chainVersion:'2', replacesId:original})]
  const cloud: CloudData = { epoch:uuid(), revision:'40', cursor:'cursor', deviceId:uuid(), workspaceId:uuid(),
    rows:new Map(records.map(r => [r.kind + '/' + r.id, r])) }
  const {entries, wallets, categories} = ledger(cloud)
  assert.equal(wallets[0].net, '-9007199254740993')
  assert.equal(wallets[0].known, false)
  assert.equal(categories[0].id, category)
  assert.equal(categories[0].kind, 'expense')
  assert.equal(entries.length, 1)
  const correction = command('CorrectEntry', { amount:'20' }, entries[0])
  assert.equal(correction.entityId, original)
  assert.equal(correction.baseVersion, '2')
  assert.deepEqual(correction.payload, { amount:'20', currency:'IRR', effectiveEntryId:replacement })
  assert.deepEqual(command('CancelEntry', {}, entries[0]).payload, {effectiveEntryId:replacement})
})
test('converts whole rials and tomans without floating point and anchors openings to Tehran', () => {
  assert.equal(rial('۰۱۲٣', true), '1230')
  assert.equal(rial('0', false, true), '0')
  for (const text of ['1.5', '-2', '1,2', '0', '922337203685477581']) assert.equal(rial(text, true), undefined)
  assert.equal(command('CreateAccount', {openingAmount:'0'}, undefined, instant).payload.openingDate, '2026-12-20')
  assert.equal(command('CreateAccount', {}, undefined, instant).payload.openingDate, undefined)
  const transfer = command('Transfer', {amount:'20'}, undefined, instant)
  assert.equal(transfer.payload.occurredAt, instant.toISOString())
  assert.equal(transfer.payload.timeZone, 'Asia/Tehran')
})
function scenario() {
  const workspaceId = uuid(), epoch = uuid(), source = uuid()
  const access: Access = { workspaceId, actor: {
    userId:uuid(), workspaceIds:[workspaceId], deviceId:uuid(), sessionId:uuid(),
  } }
  const base = { schemaVersion:1, workspaceId, epoch }
  const draft = command('RecordExpense', { amount:'2590', categoryId:category, accountId:wallet })
  const server = {
    mode:'warning', pushes:[] as MoneyCommand[], receipt:undefined as Outcome | undefined, changes:[] as unknown[],
    read(path:string, body:unknown) {
      if (path.startsWith('sync/snapshot?'))
        return {...base, records:accounts, asOfRevision:'5', finalCursor:'first'}
      if (path.startsWith('sync/changes?'))
        return {...base, batches:this.changes.splice(0), nextCursor:'next', hasMore:false}
      if (path === 'sync/ack') return
      if (path === 'sync/push') {
        const [cmd] = (body as {commands:MoneyCommand[]}).commands
        this.pushes.push(cmd)
        const {operationId, entityId} = cmd
        if (this.mode === 'warning' || this.mode === 'stale') {
          return { results:[{ operationId, status:'needsConfirmation', warning:{accountId:wallet, code:'balance.unknown',
            policyVersion:this.mode === 'warning' ? '4' : '3', observedRevision:'5'} }] }
        }
        if (this.mode === 'blocked') return {results:[{operationId, status:'rejected', code:'balance.unknown.blocked'}]}
        this.receipt = { operationId, entityId, epoch, status:'accepted', revision:'6' }
        this.changes.push({operationId, revision:'6', changes:purchase(entityId, '2590')})
        if (this.mode === 'lost') throw Error('offline')
        return { results:[this.receipt] }
      }
      if (path.startsWith('sync/receipts/')) {
        assert.equal(path, 'sync/receipts/' + this.receipt?.operationId + '?workspaceId=' + workspaceId)
        if (this.mode === 'lost') throw new Problem(503,'offline')
        return this.receipt
      }
      assert.fail(path)
    },
  }
  class Mock extends Api {
    override async call<T>(path:string, body?:unknown) { return server.read(path, body) as T }
  }
  return {api:new Mock(), server, draft, source, access}
}
test('an explicit warning approval keeps the command frozen and changes only the operation ID and proof', async () => {
  const {api, access, source, draft, server} = scenario()
  const warned = await postFinance(api, access, await refresh(api, access), source, draft)
  assert.ok(warned.review)
  assert.equal(server.pushes.length, 1)
  assert.equal(ledger(warned.replica).entries.length, 0)
  assert.notEqual(warned.review.operationId, draft.operationId)
  assert.equal(warned.review.entityId, draft.entityId)
  assert.deepEqual(warned.review.payload, draft.payload)
  assert.equal(warned.review.warnings?.[0].accountId, wallet)
  server.mode = 'saved'
  const saved = await postFinance(api, access, warned.replica, source, warned.review)
  assert.equal(saved.result, 'saved')
  assert.equal(ledger(saved.replica).wallets[0].net, '-2590')
  assert.equal(await pendingFinance(access), undefined)
})
test('a stale warning or blocked policy does not offer a bypass', async () => {
  for (const mode of ['blocked','stale']) {
    const {api, access, source, draft, server} = scenario()
    server.mode = mode
    const response = await postFinance(api, access, await refresh(api, access), source, draft)
    assert.equal(response.review, undefined)
    assert.equal(response.result, mode === 'blocked' ? 'blocked' : 'conflict')
    assert.equal(server.pushes.length, 1)
  }
})
test('lost payment locks further submissions until the receipt and replica have been checked', async () => {
  const {api, access, source, draft, server} = scenario()
  const data = await refresh(api, access)
  server.mode = 'lost'
  await assert.rejects(postFinance(api, access, data, source, draft))
  assert.equal((await pendingFinance(access))?.operationId, draft.operationId)
  assert.equal(await pendingFinance({...access, actor:{ ...access.actor, userId:uuid() }}), undefined)
  await assert.rejects(postFinance(api, access, data, source, draft))
  server.mode = 'saved'
  const saved = await recoverFinance(api, access)
  assert.equal(saved.result, 'saved')
  assert.equal(server.pushes.length, 1)
  assert.equal(ledger(saved.replica).entries.length, 1)
  assert.equal(await pendingFinance(access), undefined)
})
