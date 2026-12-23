import { test } from 'node:test'
import assert from 'node:assert/strict'
import { draftRequest, exchangeDrafts } from '../src/sync/miniDrafts'

const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const session={workspaceId:id(1),token:'synthetic',until:Date.now()+300000}
const selection={card:id(2),version:'1'}
const operationId=id(3)
const {signal}=new AbortController()

test('Draft exchange requires a specific launch and never inherits browser authorization',async t=>{
  Object.defineProperty(globalThis,'location',{configurable:true,value:{protocol:'https:'}})
  t.after(()=>{Reflect.deleteProperty(globalThis,'location')})
  const request=t.mock.method(globalThis,'fetch',async(path:string,init:RequestInit)=>{
    assert.equal(path,'/v1/telegram/mini/drafts/exchange')
    assert.equal(init.credentials,'omit')
    assert.equal(init.cache,'no-store')
    assert.equal(init.redirect,'error')
    assert.equal(init.referrerPolicy,'no-referrer')
    assert.equal(new Headers(init.headers).get('Authorization'),null)
    return Response.json({workspaceId:session.workspaceId,accessToken:session.token,
      expiresAt:new Date(session.until).toISOString()})
  })
  await assert.rejects(exchangeDrafts('start_param=other',signal),/mini.launch/)
  assert.deepEqual(await exchangeDrafts('start_param=hamrah_drafts',signal),session)
  assert.equal(request.mock.callCount(),1)
})

test('Review binds the exact card, version and workspace and rejects an unrelated operation',async t=>{
  let reply:unknown={...selection,operationId}
  t.mock.method(globalThis,'fetch',async(path:string,init:RequestInit)=>{
    assert.equal(new Headers(init.headers).get('Authorization'),'MiniDraft '+session.token)
    if(path.endsWith('/review'))
      assert.deepEqual(JSON.parse(String(init.body)),{...selection,workspaceId:session.workspaceId})
    return Response.json(reply)
  })
  const card={...selection,workspaceId:id(4),payload:{title:'not sent'}}
  assert.equal((await draftRequest(session,'review',card,signal)).operationId,operationId)
  reply={...selection,operationId,version:'2'}
  await assert.rejects(draftRequest(session,'review',card,signal),/mini.invalid/)
  reply={operationId:id(4),status:'accepted'}
  await assert.rejects(draftRequest(session,'receipt',{operationId},signal),/mini.invalid/)
  await assert.rejects(draftRequest(session,'confirm',{operationId,confirm:true,acknowledge:false},signal),/mini.invalid/)
})

test('Missing receipt is unresolved and never triggers a confirmation',async t=>{
  const request=t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:404}))
  await assert.rejects(draftRequest(session,'receipt',{operationId},signal),/mini.missing/)
  assert.equal(request.mock.callCount(),1)
  await assert.rejects(draftRequest(session,'current',{},signal),/mini.unavailable/)
  await assert.rejects(draftRequest({...session,until:0},'current',{},signal),/mini.expired/)
  assert.equal(request.mock.callCount(),2)
})

test('Malformed, stale, duplicate and interrupted draft responses stay hidden',async t=>{
  const controller=new AbortController()
  const item={...selection,expires:new Date(session.until).toISOString(),state:'ready',intent:'CreateTask',
    payload:{title:'Call',dueDate:'2030-01-03',timeZone:'Asia/Tehran'},missing:[],canConfirm:true}
  let items=[item]
  let interrupt=false
  t.mock.method(globalThis,'fetch',async()=>{
    if(interrupt) controller.abort()
    return Response.json({items,options:[],operations:[]})
  })
  const load=()=>draftRequest(session,'current',{},controller.signal)
  assert.deepEqual((await load()).items,[item])
  for(const rows of [[item,item],[{...item,version:'0'}],[{...item,expires:'2000-01-01T00:00:00Z'}]]) {
    items=rows
    await assert.rejects(load(),/mini.invalid/)
  }
  items=[item]
  interrupt=true
  await assert.rejects(load(),/mini.expired/)
})
