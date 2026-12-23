import 'fake-indexeddb/auto'
import { deleteDB } from 'idb'
import { readFileSync } from 'node:fs'
import { strict as assert } from 'node:assert'
import { test, afterEach } from 'node:test'
import { parse } from '../src/assistant/parse'
import { question } from '../src/confirmation/decision'
import { assess, effective, money, paid } from '../src/finance/money'
import { uuid7 } from '../src/ids'
import { connect, execute, read } from '../src/storage/local'

const guest = JSON.parse(readFileSync('../tests/fixtures/guest.json', 'utf8'))
const confirmation = JSON.parse(readFileSync('../docs/39-confirmation-cases.json', 'utf8'))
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

test('localized amount vectors including signed 64-bit boundaries', () => {
  for (const c of confirmation.localInput) {
    const result = money(c.text, c.unit)
    assert.equal('irr' in result ? result.irr : result.error, c.irr ?? c.expect)
  }
})
test('unrecognized messages can be assigned manually without data loss', () => {
  const d = parse('my text', true, new Date(), guest.timeZone)
  assert.ok(!d.task && !d.purchase)
  assert.equal(parse('my text', true, new Date(), guest.timeZone, 'task').task?.title, 'my text')
  assert.equal(
    parse('I paid 250,000 tomans for lunch', true, new Date(), guest.timeZone).purchase?.irr,
    '2500000',
  )
  assert.equal(parse('خرید ۲۵۰ هزار تومان', false, new Date(), guest.timeZone).purchase?.irr, '2500000')
})

async function setup(c = guest.cases[0]) {
  const db = await open()
  const draft = parse(c.text, c.locale === 'en', new Date(guest.capturedAt), guest.timeZone)
  assert.equal(draft.task!.title, c.taskTitle)
  assert.equal(draft.purchase!.irr, null)
  assert.equal(draft.purchase!.suggestion, '250')
  const parsed = money(guest.amountText, guest.unit)
  assert.ok('irr' in parsed)
  draft.purchase!.irr = parsed.irr
  await execute(db, (await read(db)).space, { kind: 'draft', draft })
  const { space } = await read(db)
  return {
    db,
    space,
    command: { kind: 'confirm', selection: 'both', approve: true, operationId: uuid7() } as const,
  }
}

test('an expense without a valid day cannot be confirmed', async () => {
  const { db, space, command } = await setup(guest.cases[0])
  for (const businessDate of ['', '2026-02-30']) {
    const draft = { ...space.draft!, purchase: { ...space.draft!.purchase!, businessDate } }
    await execute(db, (await read(db)).space, { kind: 'draft', draft })
    const { space: open } = await read(db)
    assert.throws(() => question(open, [], 'purchase'), /date/)
    await assert.rejects(execute(db, open, { ...command, selection: 'purchase' }), /date/)
  }
  assert.equal((await read(db)).entries.length, 0)
  db.close()
})

for (const c of guest.cases)
  test(c.id + ' — warn, save, reopen, replay', async () => {
    const { db, space, command } = await setup(c)
    const warning = question(space, [], 'both')
    assert.equal(warning?.code, guest.expected.warning)
    await assert.rejects(execute(db, space, { ...command, approve: false }), /warning/)
    await execute(db, space, command)
    db.close()
    const again = await open()
    await execute(again, space, command)
    await assert.rejects(execute(again, space, { ...command, selection: 'task' }), /conflict/)
    const { entries, tasks, space: now } = await read(again)
    assert.equal(now.id, space.id)
    assert.equal(now.draft, undefined)
    const rows = await again.getAll('postings')
    const actual = {
      initialAmount: 'ambiguous',
      warning: warning?.code,
      amountIrr: entries[0].irr,
      businessDate: entries[0].businessDate,
      dueDate: tasks[0].dueDate,
      dueTime: tasks[0].dueTime,
      debitIrr: rows.find((r) => r.side === 'debit')?.irr,
      creditIrr: rows.find((r) => r.side === 'credit')?.irr,
      entries: entries.length,
      postings: rows.length,
      tasks: tasks.length,
      occurrences: await again.count('occurrences'),
      consumedItems: await again.count('consumed'),
      pendingUploads: 0,
    }
    assert.deepEqual(actual, guest.expected)
    assert.ok(rows.every((r) => r.entryId === entries[0].id))
    assert.equal((await again.getAll('occurrences'))[0].taskId, tasks[0].id)
  })

for (const point of ['posting', 'task'])
  test('rollback at ' + point, async () => {
    const { db, space, command } = await setup()
    await assert.rejects(
      execute(db, space, command, (x) => {
        if (x === point) throw Error('injected')
      }),
      /injected/,
    )
    for (const key of [
      'tasks',
      'entries',
      'postings',
      'consumed',
      'receipts',
      'occurrences',
    ] as const) {
      assert.equal(await db.count(key), 0)
    }
    assert.deepEqual((await read(db)).space, space)
    await execute(db, space, command)
    assert.equal(await db.count('entries'), 1)
  })

test('parallel tabs cannot consume the same draft twice', async () => {
  const { db, space, command } = await setup()
  const other = await open()
  const results = await Promise.allSettled([
    execute(db, space, command),
    execute(other, space, { ...command, operationId: uuid7() }),
  ])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(await db.count('entries'), 1)
  assert.equal(await db.count('tasks'), 1)
})

test('task saved first leaves purchase available', async () => {
  const { db, space, command } = await setup()
  await execute(db, space, { ...command, selection: 'task', approve: false })
  const updated = (await read(db)).space
  assert.ok(!updated.draft?.task && updated.draft?.purchase)
  assert.equal(await db.count('postings'), 0)
  await execute(db, updated, { ...command, selection: 'purchase', operationId: uuid7() })
  assert.equal(await db.count('postings'), 2)
})

test('correction appends reversal + replacement with original business date', async () => {
  const { db, space, command } = await setup()
  await execute(db, space, command)
  const before = await read(db)
  const correction = {
    kind: 'correct',
    id: before.entries[0].id,
    irr: '2800000',
    operationId: uuid7(),
    approve: true,
  } as const
  await assert.rejects(execute(db, before.space, { ...correction, approve: false }), /warning/)
  await execute(db, before.space, correction)
  await execute(db, before.space, correction)
  const after = await read(db)
  assert.equal(after.entries.length, 3)
  assert.equal(await db.count('postings'), 6)
  assert.equal(paid(after.entries), 2800000n)
  assert.equal(effective(after.entries).length, 1)
  assert.ok(after.entries.every((e) => e.businessDate === before.entries[0].businessDate))
})

test('ambiguous and malformed expenses never prefill a misleading amount', () => {
  for (const text of [
    'Spent -250 tomans',
    'Spent 12.5 tomans',
    '۱۲٫۵ تومان دادم',
    'برای ۲ قهوه ۳۰۰ تومان دادم',
  ]) {
    assert.equal(parse(text, false, new Date(), guest.timeZone).purchase?.irr, null)
  }
})

test('balance policies are scoped to wallet and enforced during commit', async () => {
  const { db, space, command } = await setup()
  const accounts = space.accounts
  accounts.wallet.unknown = 'block'
  assert.equal(assess(accounts.bank, 0n, '250').policy, 'warn')
  assert.equal(
    assess({ ...accounts.wallet, opening: '0', negative: 'allow' }, 0n, '250').policy,
    'allow',
  )
  await execute(db, space, { kind: 'accounts', accounts })
  await assert.rejects(execute(db, (await read(db)).space, command), /warning/)
  assert.equal(await db.count('entries'), 0)
})

test('known zero can warn or block, including a correction on a previously accepted account', async () => {
  const { db, space, command } = await setup()
  const accounts = structuredClone(space.accounts)
  accounts.wallet.opening = '0'
  await execute(db, space, { kind: 'accounts', accounts })
  const { space: known } = await read(db)
  assert.deepEqual(question(known, [], 'purchase'), { code: 'balance.negative', policy: 'warn' })
  await execute(db, known, command)
  const after = await read(db)
  accounts.wallet.negative = 'block'
  await execute(db, after.space, { kind: 'accounts', accounts })
  const { space: blocked } = await read(db)
  await assert.rejects(
    execute(db, blocked, {
      kind: 'correct',
      id: after.entries[0].id,
      irr: '2800000',
      operationId: uuid7(),
      approve: true,
    }),
    /warning/,
  )
  assert.equal(await db.count('postings'), 2)
})

test('clock cases agree with Android and malformed times remain editable', () => {
  for (const example of guest.taskCases) {
    const draft = parse(example.text, true, new Date(guest.capturedAt), guest.timeZone)
    assert.equal(draft.task?.dueTime, example.dueTime)
    assert.equal(draft.task?.dueDate, guest.expected.dueDate)
    assert.equal(draft.task?.title, example.title)
  }
})
