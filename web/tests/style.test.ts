import { test } from 'node:test'
import assert from 'node:assert/strict'
import { style, guidance } from '../src/ui/AssistantStyle'

test('style removes control characters and rejects malformed preferences',()=>{
  assert.equal(style({name:'  سام\u202e '}).name,'سام')
  assert.deepEqual(style({tone:'x',short:'yes',emoji:1,name:42}),style(null))
  assert.equal(style({name:'a'.repeat(30)}).name.length,24)
})
test('brief summaries keep outstanding counts and isolate cloud from local',()=>{
  const t=(_:string,en:string)=>en
  assert.deepEqual(guidance(style({short:true,tone:'formal'}),t,3,2),['Please enter your plan','Open today 3 · Overdue 2'])
  assert.match(guidance(style({emoji:true}),t,1,2,true)[1],/Ready 1 · Needs details 2/)
})
