import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { approveTransfer, nextChunk, prepareTransfer,
  type Context, type Plan, type Source, type Status } from '../src/sync/guest-transfer'

const fixture = JSON.parse(readFileSync('../tests/fixtures/cloud/guest-digests.json', 'utf8'))
const { workspaceId, epoch, sourceSpaceId } = fixture.preview
const context: Context = { ownerId: crypto.randomUUID(), workspaceId, epoch, sourceSpaceId, revision: '0' }
const sources: Source[] = fixture.commands.map((command: Source['command']) => ({ command, version: '1' }))

async function review(rows = sources) {
  const prepared = await prepareTransfer(context, rows)
  const plan: Plan = {
    importId: crypto.randomUUID(), reviewDigest: 'a'.repeat(64), revision: '0',
    expiresAt: '2099-12-01T10:00:00Z',
    items: rows.map(({ command: { entityId } }) => ({
      sourceId: entityId, targetId: entityId, classification: 'new', targetVersion: '0'
    })),
  }
  const status: Status = { importId: plan.importId, mappings: plan.items, state: 'approved', nextPart: '0' }
  const choices = new Map(rows.map(({ command }) => [command.entityId, 'create'] as const))
  const session = await approveTransfer(prepared, plan, 'transfer', choices, context, rows)
  return { prepared, plan, choices, session, status }
}

test('S07 exact bilingual digests, explicit decisions and ordered source commands', async () => {
  const { prepared, session, status } = await review()
  assert.deepEqual(prepared.preview, fixture.preview)
  assert.equal(session.approval.sourceDigest, fixture.preview.sourceDigest)
  const chunk = await nextChunk(session, status, context, sources)
  assert.ok(chunk?.final)
  assert.equal(chunk.part, '0')
  assert.deepEqual(chunk.items.map(i => i.command), fixture.commands)
  await assert.rejects(prepareTransfer(context, [sources[0], sources[0]]))
  const privateRow = structuredClone(sources[0])
  Object.assign(privateRow.command.payload, { journal: 'local only' })
  await assert.rejects(prepareTransfer(context, [privateRow]))
})

test('stop before approval and upload on changed account, workspace, epoch, revision or source', async () => {
  const { prepared, plan, choices, session, status } = await review()
  async function refused(active: Context, rows: Source[]) {
    await assert.rejects(approveTransfer(prepared, plan, 'transfer', choices, active, rows))
    await assert.rejects(nextChunk(session, status, active, rows))
  }
  for (const key of ['ownerId', 'workspaceId', 'epoch', 'sourceSpaceId'])
    await refused({ ...context, [key]: crypto.randomUUID() }, sources)
  await refused({ ...context, revision: '1' }, sources)
  const changed = structuredClone(sources)
  changed[0].version = '2'
  await refused(context, changed)
  changed[0].version = '1'
  changed[0].command.operationId = crypto.randomUUID()
  await refused(context, changed)
  const edited = structuredClone(sources)
  if (edited[0].command.type === 'CreateTask') edited[0].command.payload.title = 'New title'
  await refused(context, edited)
  await refused(context, [...sources].reverse())
  await assert.rejects(approveTransfer(prepared, plan, 'transfer', new Map(), context, sources))
})

test('server decides resume index, prevents replay after completion, rejects stale or mismatched plans', async () => {
  const rows = Array.from({ length: 26 }, () => ({
    command: { ...sources[0].command, entityId: crypto.randomUUID(), operationId: crypto.randomUUID() }, version: '1',
  }))
  const { session, status } = await review(rows)
  const first = await nextChunk(session, status, context, rows)
  assert.equal(first?.items.length, 25)
  assert.equal(first?.final, false)
  assert.deepEqual(await nextChunk(session, status, context, rows), first)
  const staged = { ...status, state: 'staged', nextPart: '1' } as const
  const last = await nextChunk(session, staged, context, rows)
  assert.ok(last?.final)
  assert.equal(last.part, '1')
  assert.deepEqual(last.items, [{ sourceId: rows[25].command.entityId, command: rows[25].command }])
  const done = { ...status, state: 'completed', nextPart: '2' } as const
  assert.equal(await nextChunk(session, done, { ...context, revision: '26' }, rows), null)
  for (const state of ['expired', 'cancelled', 'reviewRequired', 'preview'] as const)
    await assert.rejects(nextChunk(session, { ...status, state }, context, rows))
  await assert.rejects(nextChunk(session, { ...staged, nextPart: '2' }, context, rows))
  await assert.rejects(nextChunk(session, { ...status, mappings: [] }, context, rows))
  await assert.rejects(nextChunk(session, { ...status, importId: crypto.randomUUID() }, context, rows))
  await assert.rejects(nextChunk(session, status, context, rows, Date.parse(session.plan.expiresAt)))
})

test('merge skips or links only reviewed sources and retains required entry dependencies', async () => {
  const { plan, prepared, status } = await review()
  const [task, wallet, category, entry] = plan.items.map(i => i.sourceId)
  plan.items[1].classification = 'possibleDuplicate'
  plan.items[1].targetVersion = '1'
  const choices = new Map([[task, 'skip'], [wallet, 'link'], [category, 'create'], [entry, 'create']] as const)
  const session = await approveTransfer(prepared, plan, 'merge', choices, context, sources)
  const chunk = await nextChunk(session, status, context, sources)
  assert.deepEqual(chunk?.items.map(i => i.sourceId), [category, entry])
  choices.set(wallet, 'skip')
  await assert.rejects(approveTransfer(prepared, plan, 'merge', choices, context, sources))
})
