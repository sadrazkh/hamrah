import { test } from 'node:test'
import assert from 'node:assert/strict'
import { miniItems, miniRequest, miniSession } from '../src/sync/mini'

const ws='00000000-0000-4000-8000-000000000001'
const date='2026-12-31'
test('Mini sessions expire without renewal and reads stay within registered operations',()=>{
  const launch={workspaceId:ws,accessToken:'fake',expiresAt:'2026-12-31T12:05:00Z'}
  const now=Date.parse('2026-12-31T12:00:00Z')
  assert.equal(miniSession(launch,now).until,now+300000)
  assert.throws(()=>miniSession(launch,now+300000))
  assert.throws(()=>miniSession({...launch,workspaceId:''},now))
  assert.deepEqual(miniRequest(ws,'calendar',date),{operationName:'Today',variables:{ws,day:date,zone:'Asia/Tehran',money:false}})
  assert.deepEqual(miniRequest(ws,'report',date,'page'),{operationName:'ReviewMoney',variables:{ws,from:date,until:'2027-01-01',after:'page'}})
  assert.throws(()=>miniRequest(ws,'today','invalid'))
})
test('Mini rejects another workspace, preserves unknown balance and formats precise IRR',()=>{
  const account={id:'a',name:'Wallet',balanceKnown:false,balance:'0'}
  const data={finances:{snapshot:{workspaceId:ws},accounts:[account]}}
  assert.throws(()=>miniItems(data,'other','account',false))
  assert.match(miniItems(data,ws,'account',false).items[0].title,/Unknown/)
  account.balanceKnown=true
  account.balance='9007199254740993'
  assert.match(miniItems(data,ws,'account',false).items[0].title,/9,007,199,254,740,993 rials/)
})
