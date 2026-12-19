import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { Api, Problem, refresh, type Access } from '../src/sync/cloud'
import { calendarVersion, editTask, listTrash, type TaskEdit } from '../src/sync/cloud-tasks'

const uuid = () => crypto.randomUUID()
function fixture() {
  const workspaceId = uuid(), epoch = uuid(), source = uuid(), task = uuid(), occurrence = uuid(), calendar = uuid()
  const access: Access = { workspaceId, actor: {
    userId: uuid(), sessionId: uuid(), deviceId: uuid(), workspaceIds: [workspaceId],
  } }
  const taskRow = { kind: 'task', id: task, version: '6', action: 'upsert', value: { title: 'Run' } }
  const slot = { kind: 'occurrence', id: occurrence, version: '7', action: 'upsert',
    value: { taskId: task, state: 'open', plannedDate: '2030-01-21', plannedTime: '15:00', timeZone: 'Asia/Tehran' } }
  const schedule = { kind: 'calendar_state', id: calendar, version: '9', action: 'upsert', value: { scheduleVersion: '9' } }
  const start = { schemaVersion: 1, workspaceId, epoch }
  const move: TaskEdit = { type: 'MoveOccurrence', id: occurrence, title: 'Run', baseVersion: '7', epoch,
    date: '2030-01-22', time: '10:30', zone: 'Asia/Tehran' }
  const trash: TaskEdit = { type: 'TrashTask', id: task, title: 'Run', baseVersion: '6', epoch, calendarVersion: '9' }
  const pushes: { operationId: string; type: string; baseVersion: string; entityId: string; payload: object }[] = []
  let revision = 12
  let batches: unknown[] = []
  const server = {
    fail: '', reads: 0,
    respond(path: string, body: unknown) {
      if (path.startsWith('sync/snapshot?'))
        return { ...start, asOfRevision: '12', records: [taskRow, slot, schedule], finalCursor: 'first' }
      if (path.startsWith('sync/changes?'))
        return { ...start, batches: batches.splice(0), nextCursor: 'next', hasMore: false }
      if (path === 'sync/ack') return
      if (path.startsWith('sync/trash?')) {
        assert.ok(path.startsWith('sync/trash?workspaceId=' + workspaceId))
        if (path.endsWith('&after=' + task)) return { items: [] }
        return { items: [{ taskId: task, version: '7', title: 'Run' }], nextAfter: task }
      }
      if (path === 'sync/push') {
        const [cmd] = (body as { commands: typeof pushes }).commands
        pushes.push(cmd)
        const { type, operationId } = cmd
        if (this.fail === 'epoch') throw new Problem(409, 'sync.epoch_changed')
        if (this.fail === 'conflict') return { results: [{ operationId, status: 'conflict', code: 'calendar.changed' }] }
        const changes = type === 'TrashTask'
          ? [{ ...taskRow, action: 'delete', version: '7' }, { ...slot, action: 'delete', version: '8' }]
          : type === 'RestoreTask' ? [{ ...taskRow, version: '8' }, { ...slot, version: '9' }]
            : [{ ...slot, version: '8', value: { taskId: task, state: 'open', ...cmd.payload } }]
        batches.push({ revision: String(++revision), operationId, changes })
        if (this.fail === 'lost') throw Error('reply lost')
        return { results: [this.outcome()] }
      }
      if (path === 'sync/receipts/' + pushes.at(-1)?.operationId + '?workspaceId=' + workspaceId) {
        this.reads++
        return this.outcome()
      }
      assert.fail(path)
    },
    outcome() {
      const { operationId, entityId, baseVersion } = pushes.at(-1)!
      return { operationId, entityId, entityVersion: String(BigInt(baseVersion) + 1n),
        status: 'accepted', revision: String(revision), epoch }
    },
  }
  class Mock extends Api {
    override async call<T>(path: string, body?: unknown) { return server.respond(path, body) as T }
  }
  return { access, source, move, trash, api: new Mock(), pushes, server }
}

test('a move replaces only the selected schedule, omitting a cleared time and resolving a lost response by receipt', async () => {
  for (const time of ['10:30', '']) {
    const { api, access, source, move, pushes, server } = fixture()
    const cloud = await refresh(api, access)
    server.fail = 'lost'
    const result = await editTask(api, access, cloud, source, { ...move, time })
    assert.ok(result.confirmed)
    assert.equal(server.reads, 1)
    assert.equal(pushes.length, 1)
    assert.equal(pushes[0].entityId, move.id)
    assert.equal(pushes[0].baseVersion, '7')
    assert.deepEqual(pushes[0].payload, {
      plannedDate: '2030-01-22', timeZone: 'Asia/Tehran', ...(time && { plannedTime: time }),
    })
  }
})

test('trash uses the reviewed calendar and task version, restore uses the paged archive version', async () => {
  const { api, access, source, trash, pushes } = fixture()
  const cloud = await refresh(api, access)
  assert.equal(calendarVersion(cloud), '9')
  const deleted = await editTask(api, access, cloud, source, trash)
  assert.ok(deleted.confirmed)
  assert.equal(deleted.replica.rows.has('task/' + trash.id), false)
  assert.deepEqual(pushes[0].payload, { calendarVersion: '9' })
  const page = await listTrash(api, access)
  assert.equal((await listTrash(api, access, page.nextAfter!)).items.length, 0)
  const item = page.items[0]
  const restored = await editTask(api, access, deleted.replica, source,
    { type: 'RestoreTask', title: item.title, id: item.taskId, epoch: cloud.epoch, baseVersion: item.version })
  assert.ok(restored.confirmed)
  assert.equal(restored.replica.rows.get('task/' + trash.id)?.version, '8')
  assert.equal(pushes[1].baseVersion, '7')
  assert.deepEqual(pushes[1].payload, {})
})

test('changed reviews, invalid civil schedules and stale server versions do not replay', async () => {
  const { api, access, source, move, trash, pushes, server } = fixture()
  const cloud = await refresh(api, access)
  const confirm = (edit: TaskEdit) => editTask(api, access, cloud, source, edit)
  await assert.rejects(confirm({ ...move, date: '2030-02-31' }), /task.schedule/)
  assert.equal((await confirm({ ...move, baseVersion: '6' })).confirmed, false)
  assert.equal((await confirm({ ...trash, calendarVersion: '8' })).confirmed, false)
  assert.equal(pushes.length, 0)
  server.fail = 'conflict'
  assert.equal((await confirm(trash)).code, 'calendar.changed')
  server.fail = 'epoch'
  assert.equal((await confirm(move)).confirmed, false)
  assert.equal(pushes.length, 2)
})
