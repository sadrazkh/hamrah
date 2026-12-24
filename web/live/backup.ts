import 'fake-indexeddb/auto'
import { connect, read, restoreGuest } from '../src/storage/local'
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { seal, unseal, type Backup } from '../src/storage/backup'
import { effective, paid, type Entry } from '../src/finance/money'

const dir = process.env.HAMRAH_BACKUP_TEST!
const password = 'رمز ساختگی آزمون ۱۲۳'
const taskId = '00000000-0000-7000-8000-000000000301'
const projects = [{
  id:'00000000-0000-7000-8000-000000000302', title:'مطالعه', archived:true,
  start:'2027-01-15', deadline:'2028-02-29', taskIds:[taskId],
  goals:[{id:'00000000-0000-4000-8000-000000000303', title:'Read', unit:'pages', source:'manual' as const,
    target:'9007199254740993', due:'2027-03-20', history:[
      {id:'00000000-0000-7000-8000-000000000304', day:'2027-01-20', amount:'8', sequence:1},
      {id:'00000000-0000-7000-8000-000000000305', day:'2027-01-18', amount:'3', sequence:2},
    ]}],
}]
const routines = {
  habits: [{
    id: '00000000-0000-4000-8000-000000000209', title: 'تمرین', anchorDate: '2027-01-15',
    hidden: true, days: ['2027-01-15', '2027-01-17'],
  }],
  focus: {state: 'paused' as const, lastAt: 1800000000000, activeMs: 120000},
}
if (process.argv.includes('--read')) {
  const file = await readFile(join(dir, 'android.hmrb'))
  assert.equal(file.subarray(0, 5).toString('ascii'), 'HMRB7')
  const snapshot = await unseal(file, password)
  assert.equal(snapshot.tasks[0].done, true)
  // Android corrected both amounts, then paid slot 3 again and deleted that payment.
  assert.equal(snapshot.entries.length, 14)
  const amounts = (income: boolean) => effective(snapshot.entries).filter(e => !!e.income === income).map(e => e.irr)
  assert.deepEqual(amounts(false), ['2500001'])
  assert.deepEqual(amounts(true), ['7000000'])
  const rent = effective(snapshot.entries).find(e => !e.income)!
  assert.deepEqual([rent.title, rent.businessDate, rent.wallet, rent.version], ['اجارهٔ آذر', '2026-12-18', 'wallet', 3])
  assert.equal(paid(snapshot.entries), 2500001n - 7000000n)
  assert.equal(snapshot.accounts.bank.negative, 'block')
  assert.deepEqual(snapshot.projects, projects)
  assert.deepEqual(snapshot.routines, routines)
  assert.deepEqual(snapshot.dues?.map(d => [d.number, d.state, d.paymentId]).sort(), [
    [1,'paid',rent.root], [2,'cancelled',undefined], [3,'open',undefined],
  ])
  const db = await connect()
  try {
    await restoreGuest(db, snapshot, (await read(db)).space)
    const installed = await read(db)
    assert.equal(installed.space.id, snapshot.id)
    assert.deepEqual(installed.space.projects, projects)
    assert.equal(installed.tasks[0].id, projects[0].taskIds[0])
    assert.equal(await db.count('postings'), 28)
    assert.deepEqual(installed.space.dues?.map(d => d.number), [3])
  } finally { db.close() }
  console.log('Android backup restored in web client')
} else {
  const root = crypto.randomUUID()
  const planId = crypto.randomUUID()
  const slot = {type:'rent' as const, title:'Rent', count:3, irr:'2499999', planId}
  const file: Backup = {
    dues: [
      {...slot,id:crypto.randomUUID(),day:'2026-12-17',number:1,state:'paid',paymentId:root},
      {...slot,id:crypto.randomUUID(),day:'2027-01-17',number:2,state:'cancelled'},
      {...slot,id:crypto.randomUUID(),day:'2027-02-17',number:3,state:'open'},
    ],
    savedAt: new Date().toISOString(), id: crypto.randomUUID(),
    projects, routines,
    accounts: {wallet:{opening:null, negative:'warn', unknown:'warn'},bank:{opening:'0',negative:'block',unknown:'warn'}},
    tasks: [{id:taskId, title:'Call', dueDate:'2027-01-30', dueTime:'10:15', done:true}],
    entries: [{id:root, root, kind:'purchase', title:'Rent', businessDate:'2026-12-17',
      createdAt:'2026-12-17T10:35:10.000Z', capturedAt:'2026-12-17T10:35:00.000Z',
      version:1, wallet:'bank', category:'other', irr:'2499999', suggestion:null}],
  }
  const first = file.entries[0]
  const reverse = (entry: Entry): Entry => ({...entry, id:crypto.randomUUID(), kind:'reversal', previous:entry.id, version:2})
  // A corrected payment keeps its due. Its title, day, wallet and amount changed.
  file.entries.push(reverse(first), {...reverse(first), kind:'replacement', title:'اجارهٔ آذر', businessDate:'2026-12-18',
    wallet:'wallet', irr:'2500000'})
  const received = crypto.randomUUID()
  file.entries.push({...first, id:received, root:received, title:'حقوق', irr:'6000000', income:true})
  // Two deleted records. The second one had paid slot 3, which is open again.
  const mistakes = [{title:'اشتباه', irr:'1000000', category:'food' as const}, {businessDate:'2026-12-18'}]
  for (const change of mistakes) {
    const id = crypto.randomUUID()
    const entry: Entry = {...first, wallet:'wallet', ...change, id, root:id}
    file.entries.push(entry, reverse(entry))
  }
  assert.equal(file.entries.length, 8)
  await writeFile(join(dir, 'web.hmrb'), await seal(file, password))
}
