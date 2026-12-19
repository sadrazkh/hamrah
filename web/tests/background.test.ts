import 'fake-indexeddb/auto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { Api, type Access } from '../src/sync/cloud'
import { backgroundSync, scheduleSync, syncTag } from '../src/sync/background'
import { grant, permission, setBackground, revoke, enqueue, pending } from '../src/sync/outbox'
import { options } from '../src/storage/schedule'

const id = () => crypto.randomUUID()
async function scenario() {
  const workspaceId = id(), source = id(), epoch = id(), task = id(), occurrence = id()
  const actor = {userId:id(),sessionId:id(),deviceId:id(),workspaceIds:[workspaceId],
    expiresAt:new Date(Date.now() + 60 * 60_000).toISOString()}
  const access: Access = {workspaceId, actor}
  const commands = ['SetOccurrenceState']
  const until = await grant(access,source,commands)
  await setBackground(access,source,true)
  const calls: string[] = []
  const rows = [
    {id:task,kind:'task',version:'1',action:'upsert' as const,value:{title:'Plan'}},
    {id:occurrence,kind:'occurrence',version:'1',action:'upsert' as const,value:{taskId:task,state:'open'}},
  ]
  const cloud = {workspaceId,epoch,revision:'1',cursor:'1',deviceId:actor.deviceId,
    rows:new Map(rows.map(row=>[row.kind+'/'+row.id,row]))}
  const api = new class extends Api {
    current = actor
    override async call<T>(path:string, body?:unknown) {
      calls.push(path)
      if (path === 'auth/session') return this.current as T
      if (path === 'capabilities') return {supportedSchemas:[1],supportedCommands:commands} as T
      const common = {workspaceId,epoch,schemaVersion:1}
      if (path.startsWith('sync/snapshot?')) return {...common,records:rows,asOfRevision:'1',finalCursor:'1'} as T
      if (path.startsWith('sync/changes?')) {
        const batches = calls.includes('sync/push') ?
          [{revision:'2',changes:[{...rows[1],version:'2',value:{state:'done',taskId:task}}]}] : []
        return {...common,batches,hasMore:false,nextCursor:'x'} as T
      }
      if (path === 'sync/ack') return undefined as T
      if (path === 'sync/push') {
        const command = (body as {commands:{operationId:string; type:string}[]}).commands[0]
        assert.equal(command.type,'SetOccurrenceState')
        return {results:[{operationId:command.operationId,status:'accepted',epoch,entityId:occurrence,
          revision:'2',entityVersion:'2'}]} as T
      }
      assert.fail(path)
    }
  }()
  return {source,access,commands,api,until,calls,stage:()=>enqueue(access,cloud,source,occurrence),
    run:()=>backgroundSync(api,async()=>source)}
}

test('worker requires opt-in, a matching guest space, an unlocked app and current grant', async () => {
  const s = await scenario()
  await backgroundSync(s.api, async () => id())
  await backgroundSync(s.api, async () => s.source, async () => true)
  await setBackground(s.access,s.source,false)
  await s.run()
  await revoke()
  await s.run()
  assert.deepEqual(s.calls,[])
})

test('worker rechecks session before pulling, revokes on changed device and keeps draft', async () => {
  const s = await scenario()
  await s.stage()
  s.api.current = {...s.access.actor,deviceId:id()} as typeof s.api.current
  assert.equal(await s.run(),'revoked')
  assert.deepEqual(s.calls,['auth/session'])
  assert.equal(await permission(),undefined)
  assert.equal((await pending(s.access))[0].status,'queued')
})

test('worker pulls and reconciles authorized task without extending the local grant', async () => {
  const s = await scenario()
  await s.stage()
  assert.equal(await s.run(),'updated')
  assert.equal((await permission())?.until,s.until)
  assert.deepEqual(await pending(s.access),[])
  assert.equal(s.calls.filter(p => p==='sync/push').length,1)
  assert.ok(s.calls.indexOf('sync/ack') < s.calls.indexOf('sync/push'))
  await grant(s.access,s.source,s.commands)
  assert.equal((await permission())?.background,true)
  await grant(s.access,id(),s.commands)
  assert.equal((await permission())?.background,false)
})

test('worker pauses if app lock activates during account verification', async () => {
  const s = await scenario()
  await backgroundSync(s.api,async()=>s.source,async()=>s.calls.length>0)
  assert.deepEqual(s.calls,['auth/session'])
})

test('scheduler tolerates denied periodic sync and falls back when both unavailable', async () => {
  const calls: string[] = []
  const worker = {active:true,sync:{async register(tag:string){calls.push(tag)}},
    periodicSync:{async register(){throw Error('denied')},async unregister(){}}}
  assert.equal(await scheduleSync(worker),true)
  assert.deepEqual(calls,[syncTag])
  assert.equal(await scheduleSync({active:true}),false)
})

test('worker hooks both event types, ignores unrelated tags and skips locked accounts',async () => {
  type Handler = (event:{tag:string;waitUntil(task:Promise<void>):void}) => void
  const hooks = new Map<string,Handler>()
  Object.defineProperty(globalThis,'self',{configurable:true,value:{
    addEventListener:(key:string, handler:Handler)=>hooks.set(key,handler),
  }})
  const db = await options()
  try {
    await db.put('options',true,'lockedApp')
    await import('../src/sync/worker')
    const jobs: Promise<void>[] = []
    for (const kind of ['periodicsync','sync']) {
      const receive = hooks.get(kind)!
      for (const tag of ['other',syncTag,'hamrah-backup-v1']) receive({tag,waitUntil:task=>jobs.push(task)})
    }
    assert.equal(jobs.length,4)
    await Promise.all(jobs)
  } finally {
    await db.delete('options','lockedApp')
    db.close()
    Reflect.deleteProperty(globalThis,'self')
  }
})
