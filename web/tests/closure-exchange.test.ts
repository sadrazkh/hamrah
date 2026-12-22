import test from 'node:test'
import assert from 'node:assert/strict'
import {Api, type Access} from '../src/sync/cloud'
import {exchangeClosure, RecoveryProof, testOrigin, validCode} from '../src/sync/closure'

const origin='https://127.0.0.1:5182'
const access:Access={workspaceId:'a',actor:{userId:'actor',sessionId:'session',deviceId:'device',workspaceIds:['a']}}
const password='synthetic-recovery-password'
class TestHost extends Api {
  count=0
  enabled=true
  revoked=false
  lost=false
  stale=false
  override async verify(){
    if(this.stale)throw Error('expired')
  }
  override async call<T>(path:string,body?:unknown){
    if(path==='capabilities')return {experimentalAccountSuspension:this.enabled} as T
    assert.ok(this.revoked)
    this.count++
    assert.deepEqual(Object.keys(body as object).sort(),path==='auth/close'?['code','confirm','password']:['code','password','username'])
    if(this.lost)throw Error('timeout')
    return undefined as T
  }
}
test('isolated proof is verified and consumed once even on a lost response',async()=>{
  const api=new TestHost()
  const proof=new RecoveryProof()
  const code=proof.code
  assert.ok(validCode(code))
  assert.equal(JSON.stringify(proof),'{}')
  const attempt={kind:'close' as const,password,access,code,proof,confirmed:true}
  const submit=()=>exchangeClosure(origin,api,attempt,async()=>{api.revoked=true})
  api.enabled=false
  await assert.rejects(submit())
  api.enabled=true
  api.stale=true
  await assert.rejects(submit())
  api.stale=false
  await assert.rejects(exchangeClosure(origin,api,{...attempt,code:new RecoveryProof().code},async()=>assert.fail()))
  await assert.rejects(exchangeClosure(origin,api,{...attempt,confirmed:false},async()=>assert.fail()))
  assert.equal(api.count,0)
  api.lost=true
  await assert.rejects(submit())
  await assert.rejects(submit())
  assert.equal(api.count,1)
  assert.ok(api.revoked)
  api.enabled=false
  api.lost=false
  await exchangeClosure(origin,api,{kind:'cancel',password,code,identifier:'owner'},async()=>assert.fail())
  assert.equal(api.count,2)
})
test('real origins and invalid proof encodings are blocked',()=>{
  assert.equal(testOrigin('https://127.0.0.1.example.org'),false)
  assert.equal(testOrigin('http://127.0.0.1'),false)
  assert.equal(validCode('a'.repeat(43)),false)
  assert.equal(validCode('0'.repeat(42)),false)
})
