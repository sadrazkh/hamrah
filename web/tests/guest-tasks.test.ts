import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test, { afterEach } from 'node:test'
import { deleteDB } from 'idb'
import { uuid7 } from '../src/ids'
import { validateBackup, type Backup } from '../src/storage/backup'
import { connect, execute, read, restoreGuest, type Command } from '../src/storage/local'
import type { Task } from '../src/planning/calendar'
import { sources } from '../src/sync/cloud'

const databases = new Set<Awaited<ReturnType<typeof connect>>>()
async function open() {
  const db = await connect()
  databases.add(db)
  return db
}
afterEach(async () => {
  for (const db of databases) db.close()
  databases.clear()
  await deleteDB('hamrah-local')
})
const account = { opening: null, unknown: 'warn', negative: 'warn' } as const
const task = (title: string, patch: Partial<Task> = {}): Task =>
  ({ id: uuid7(), title, dueDate: '2026-12-18', dueTime: '09:00', done: false, ...patch })
function fixture(...tasks: Task[]): Backup {
  return { id: uuid7(), savedAt: '2026-12-21T11:30:00Z', accounts: { wallet: account, bank: account }, entries: [], tasks,
    projects: [{ id: uuid7(), title: 'خانه', archived: false, start: null, deadline: null, goals: [],
      taskIds: tasks.map(t => t.id) }] }
}
async function setup(...tasks: Task[]) {
  const db = await open()
  await restoreGuest(db, fixture(...tasks), (await read(db)).space)
  return db
}
const run = async (db: Awaited<ReturnType<typeof connect>>, command: Command) => execute(db, (await read(db)).space, command)

test('a saved task takes a new title, day and time and keeps its identity', async () => {
  const before = task('تماس با سارا', { done: true })
  const db = await setup(before)
  await run(db, { kind: 'editTask', before, title: '  تماس با سمیرا ', dueDate: '2026-12-26', dueTime: '' })
  const { tasks, space } = await read(db)
  assert.deepEqual(tasks, [{ ...before, title: 'تماس با سمیرا', dueDate: '2026-12-26', dueTime: '' }])
  assert.deepEqual(space.projects?.[0].taskIds, [before.id])
  assert.equal(await db.count('occurrences'), 1)
})

test('an edit made on an older version of the task is refused', async () => {
  const before = task('Call Sara')
  const db = await setup(before)
  await run(db, { kind: 'toggle', id: before.id })
  const edit = { kind: 'editTask', before, title: 'Call Sam', dueDate: before.dueDate, dueTime: '' } as const
  await assert.rejects(run(db, edit), /stale/)
  await assert.rejects(run(db, { kind: 'deleteTask', before }), /stale/)
  await assert.rejects(execute(db, { ...(await read(db)).space, version: 1 }, { ...edit, before: { ...before, done: true } }), /stale/)
  assert.deepEqual((await read(db)).tasks, [{ ...before, done: true }])
})

test('an unusable title, day or time changes nothing', async () => {
  const before = task('Call Sara')
  const db = await setup(before)
  const edit = { kind: 'editTask', before, title: 'Call', dueDate: '2026-12-26', dueTime: '09:30' } as const
  for (const patch of [{ title: ' ' }, { title: 'a'.repeat(241) }, { dueDate: '' }, { dueDate: '2026-02-30' },
    { dueDate: '2201-01-01' }, { dueTime: '9:30' }, { dueTime: '24:00' }])
    await assert.rejects(run(db, { ...edit, ...patch }), /task/, JSON.stringify(patch))
  assert.deepEqual((await read(db)).tasks, [before])
})

test('a longer title from before the limit may stay while the day changes', async () => {
  const before = task('a'.repeat(400))
  const db = await setup(before)
  await run(db, { kind: 'editTask', before, title: before.title, dueDate: '2026-12-26', dueTime: '' })
  assert.equal((await read(db)).tasks[0].dueDate, '2026-12-26')
})

test('deleting a task removes its slot and its project link, so the next backup stays valid', async () => {
  const kept = task('Pay rent'), gone = task('Call Sara')
  const db = await setup(kept, gone)
  await run(db, { kind: 'deleteTask', before: gone })
  const { tasks, space, entries } = await read(db)
  assert.deepEqual(tasks, [kept])
  assert.deepEqual((await db.getAll('occurrences')).map(o => o.taskId), [kept.id])
  assert.deepEqual(space.projects?.[0].taskIds, [kept.id])
  validateBackup({ id: space.id, savedAt: '2026-12-21T11:30:00Z', accounts: space.accounts, tasks, entries, projects: space.projects })
  await assert.rejects(run(db, { kind: 'deleteTask', before: gone }), /stale/)
})

test('an edited task is offered to the cloud with its new values', async () => {
  const before = task('تماس با سارا')
  const db = await setup(before)
  await run(db, { kind: 'editTask', before, title: 'تماس با سمیرا', dueDate: '2026-12-26', dueTime: '10:15' })
  const guest = await read(db)
  const keys = { wallet: uuid7(), bank: uuid7(), food: uuid7(), transport: uuid7(), other: uuid7(), income: uuid7() }
  const [row] = sources(guest, { ids: [before.id], keys, operations: { [before.id]: uuid7() } })
  assert.equal(row.command.entityId, before.id)
  assert.deepEqual(row.command.payload, { title: 'تماس با سمیرا', dueDate: '2026-12-26', dueTime: '10:15', timeZone: 'Asia/Tehran' })
})
