import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { seal, unseal, type Backup } from '../src/storage/backup'
import { effective } from '../src/finance/money'

const dir = process.env.HAMRAH_BACKUP_TEST!
const password = 'رمز ساختگی آزمون ۱۲۳'
const routines = {
  habits: [{
    id: '00000000-0000-4000-8000-000000000209', title: 'تمرین', anchorDate: '2027-01-15',
    hidden: true, days: ['2027-01-15', '2027-01-17'],
  }],
  focus: {state: 'paused' as const, lastAt: 1800000000000, activeMs: 120000},
}
if (process.argv.includes('--read')) {
  const file = await readFile(join(dir, 'android.hmrb'))
  assert.equal(file.subarray(0, 5).toString('ascii'), 'HMRB4')
  const snapshot = await unseal(file, password)
  assert.equal(snapshot.tasks[0].done, true)
  assert.equal(snapshot.entries.length, 5)
  assert.equal(effective(snapshot.entries)[0].irr, '2500001')
  assert.equal(snapshot.accounts.bank.negative, 'block')
  assert.deepEqual(snapshot.routines, routines)
  const root = snapshot.entries.find(e => e.kind === 'purchase')!
  assert.deepEqual(snapshot.dues?.map(d => [d.number, d.state, d.paymentId]).sort(), [
    [1,'paid',root.id], [2,'cancelled',undefined], [3,'open',undefined],
  ])
  console.log('Android backup read in web client')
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
    routines,
    accounts: {wallet:{opening:null, negative:'warn', unknown:'warn'},bank:{opening:'0',negative:'block',unknown:'warn'}},
    tasks: [{id:crypto.randomUUID(), title:'Call', dueDate:'2027-01-30', dueTime:'10:15', done:true}],
    entries: [{id:root, root, kind:'purchase', title:'Rent', businessDate:'2026-12-17',
      createdAt:'2026-12-17T10:35:10.000Z', capturedAt:'2026-12-17T10:35:00.000Z',
      version:1, wallet:'wallet', category:'other', irr:'2499999', suggestion:null}],
  }
  const correction = {...file.entries[0], previous:root, version:2}
  file.entries.push({...correction,id:crypto.randomUUID(),kind:'reversal'},
    {...correction,id:crypto.randomUUID(),kind:'replacement',irr:'2500000'})
  await writeFile(join(dir, 'web.hmrb'), await seal(file, password))
}
