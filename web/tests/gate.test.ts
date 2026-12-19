import 'fake-indexeddb/auto'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { enroll, verify } from '../src/storage/gate'
import { appLockEnabled, options, dueBackup } from '../src/storage/schedule'
import { backupKey, seal, unseal } from '../src/storage/backup'

test('lock requires proof to disable, rejects replacement and throttles persistent failures', async () => {
  assert.equal(await appLockEnabled(),false)
  await enroll('Synthetic-demo-one')
  await assert.rejects(enroll('Synthetic-demo-two'))
  assert.equal(await verify('Synthetic-demo-two',true),false)
  assert.equal(await appLockEnabled(),true)
  await dueBackup()
  assert.equal(await verify('Synthetic-demo-one'),true)
  for(let i=0;i<5;i++) assert.equal(await verify('Synthetic-demo-two'),false)
  assert.equal(await verify('Synthetic-demo-one',true),false)
  const db = await options()
  const gate = await db.get('options','lockedApp')
  assert.ok(gate.next > Date.now())
  await db.put('options',{...gate,next:0},'lockedApp')
  db.close()
  assert.equal(await verify('Synthetic-demo-one',true),true)
  assert.equal(await appLockEnabled(),false)
})

test('a stored nonexportable file key still produces portable archives',async () => {
  const password = 'Synthetic-file-password'
  const key = await backupKey(password)
  assert.equal(key.extractable,false)
  const account = {opening:null, negative:'warn',unknown:'warn'} as const
  const snapshot = {id:crypto.randomUUID(), accounts:{wallet:account,bank:account},
    savedAt:new Date().toISOString(), entries:[],tasks:[]}
  const data = await seal(snapshot, structuredClone(key))
  assert.deepEqual(await unseal(data,password),snapshot)
})
