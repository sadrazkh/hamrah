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
  assert.equal(file.subarray(0, 5).toString('ascii'), 'HMRB3')
  const snapshot = await unseal(file, password)
  assert.equal(snapshot.tasks[0].done, true)
  assert.equal(snapshot.entries.length, 3)
  assert.equal(effective(snapshot.entries)[0].irr, '2500001')
  assert.equal(snapshot.accounts.bank.negative, 'block')
  assert.deepEqual(snapshot.routines, routines)
  console.log('Android backup read in web client')
} else {
  const root = crypto.randomUUID()
  const file: Backup = {
    savedAt: new Date().toISOString(), id: crypto.randomUUID(),
    routines,
    accounts: {wallet:{opening:null, negative:'warn', unknown:'warn'},bank:{opening:'0',negative:'block',unknown:'warn'}},
    tasks: [{id:crypto.randomUUID(), title:'Call', dueDate:'2027-01-30', dueTime:'10:15', done:true}],
    entries: [{id:root, root, kind:'purchase', title:'Coffee', businessDate:'2026-12-17',
      createdAt:'2026-12-17T10:35:10.000Z', capturedAt:'2026-12-17T10:35:00.000Z',
      version:1, wallet:'wallet', category:'food', irr:'2500000', suggestion:null}],
  }
  await writeFile(join(dir, 'web.hmrb'), await seal(file, password))
}
