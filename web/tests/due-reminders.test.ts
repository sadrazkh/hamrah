import 'fake-indexeddb/auto'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import type {Access, CloudData} from '../src/sync/cloud'
import {claim,due,eligible,reminders,reminderWindow} from '../src/planning/reminders'

const access: Access = {workspaceId:'space',actor:{userId:'owner',deviceId:'phone',sessionId:'session',
  workspaceIds:['space']}}

function fixture() {
  const series = JSON.parse(readFileSync(new URL('../../tests/fixtures/cloud/planner.json',import.meta.url),'utf8')).series
  const cloud: CloudData = {deviceId:'phone',workspaceId:'space',epoch:crypto.randomUUID(),
    revision:'4',cursor:'4',rows:new Map()}
  for (const row of series.changes) cloud.rows.set(row.kind+'/'+row.id,row)
  return {cloud,changes:series.changes}
}

test('scheduled reminders use the server instant, show once due, and expire after the catch-up window',()=>{
  const {cloud}=fixture()
  const list=reminders(access,cloud)
  assert.equal(list.length,2)
  const [first,second]=list
  assert.equal(first.at,Date.parse('2026-12-17T05:20:00Z'))
  assert.equal(first.time,'09:00')
  assert.equal(first.zone,'Asia/Tehran')
  assert.equal(first.title,'Call')
  assert.equal(due(first,first.at-1),false)
  assert.equal(due(first,first.at),true)
  assert.equal(due(first,first.at+reminderWindow),false)
  assert.equal(due(second,first.at),false)
})

test('cancelled, completed, deleted, unrelated and offset-free records cannot display reminders',()=>{
  const {cloud,changes}=fixture()
  changes[3].value.state='cancelled'
  changes[4].value.state='done'
  assert.deepEqual(reminders(access,cloud),[])
  changes[3].value.state='scheduled'
  changes[3].value.triggerAt='2026-12-17T05:20:00'
  changes[4].value.state='open'
  changes[5].value.channel='other'
  assert.deepEqual(reminders(access,cloud),[])
  changes[5].value.channel='inApp'
  cloud.rows.delete('task/'+changes[0].id)
  assert.deepEqual(reminders(access,cloud),[])
})

test('device and workspace must match, both account and cached-view expiry gate delivery',()=>{
  const {cloud}=fixture()
  const now=Date.now()
  assert.equal(eligible(access,cloud,now),true)
  assert.equal(eligible(access,cloud,now,0),false)
  assert.equal(eligible(access,cloud,now,now),false)
  assert.equal(eligible({...access,actor:{...access.actor,expiresAt:new Date(now).toISOString()}},cloud,now),false)
  assert.equal(eligible(access,{...cloud,deviceId:'different'},now),false)
  assert.equal(eligible(access,{...cloud,workspaceId:'other'},now),false)
})

test('two tabs racing share one claim, lock skips delivery, rescheduling creates a new claim',async()=>{
  const {cloud,changes}=fixture()
  changes[3].value.triggerAt=new Date(Date.now()-1000).toISOString()
  const current=()=>reminders(access,cloud).find(item=>due(item,Date.now()))!
  const first=current()
  assert.equal(await claim(first,()=>false),false)
  const claimed=await Promise.all([claim(first,()=>true),claim(first,()=>true)])
  assert.equal(claimed.filter(Boolean).length,1)
  assert.equal(await claim(first,()=>true),false)
  changes[3].version='2'
  assert.equal(await claim(current(),()=>true),true)
  cloud.epoch=crypto.randomUUID()
  assert.equal(await claim(current(),()=>true),true)
})
