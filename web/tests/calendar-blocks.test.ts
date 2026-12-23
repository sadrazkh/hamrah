import test from 'node:test'
import assert from 'node:assert/strict'
import { applyMove,candidates,createBlock,movable,moveCards,moved,moveReceipt,proposeMove } from '../src/sync/moves'
import type { CloudData } from '../src/sync/cloud'

const at=(hour:number)=>'2026-12-17T'+String(hour).padStart(2,'0')+':00:00+03:30'
const base={title:'Review',locked:false,status:'active',startAt:at(9),endAt:at(10),timeZone:'Asia/Tehran'}
function replica() {
  const data:CloudData={epoch:'e',workspaceId:'s',deviceId:'d',cursor:'c',revision:'8',rows:new Map()}
  function add(kind:string,id:string,value:Record<string,unknown>,version='1'){
    data.rows.set(kind+'/'+id,{kind,id,version,value,action:'upsert'})
  }
  add('block','a',{...base,occurrenceId:'o'})
  add('occurrence','o',{plannedDate:'2026-12-17',plannedTime:'13:00',state:'open',timeZone:'Asia/Tehran'})
  add('calendar_state','c',{scheduleVersion:'5'},'5')
  add('proposal','p',{calendarVersion:'5'})
  add('proposed_move','m',{blockId:'a',expectedVersion:'1',proposalId:'p',proposedStart:at(10),proposedEnd:at(11)})
  add('block','b',{...base,locked:true,startAt:at(11),endAt:at(12)})
  return {data,add}
}

test('civil creation in Tehran and resolved suggestions preserve occupied minutes and linked deadlines',()=>{
  const {data}=replica()
  assert.deepEqual(createBlock(' Review ','2026-12-17','09:00','10:00').payload,
    {title:'Review',startAt:'2026-12-17T05:30:00.000Z',endAt:'2026-12-17T06:30:00.000Z',timeZone:'Asia/Tehran'})
  assert.throws(()=>createBlock('Review','2026-02-29','09:00','10:00'))
  assert.throws(()=>createBlock('Review','2026-12-17','10:00','09:00'))
  const [{key}]=movable(data)
  const options=candidates(data,key,'08:00','18:00')!
  assert.deepEqual(options.map(x=>x.label),['08:00–09:00','10:00–11:00','12:00–13:00'])
  assert.deepEqual(candidates(data,key,'09:00','10:00'),[])
  assert.deepEqual(candidates(data,key,'12:30','16:00'),[])
  assert.equal(candidates(data,key,'10:00','09:00'),null)
  assert.deepEqual(proposeMove(data,key,'08:00','18:00',options[1].startAt).payload,
    {calendarVersion:'5',moves:[{blockId:'a',version:'1',startAt:options[1].startAt,endAt:options[1].endAt}]})
  assert.throws(()=>proposeMove(data,key,'08:00','18:00',at(11)))
  data.rows.get('block/a')!.value!.timeZone='America/New_York'
  Object.assign(data.rows.get('block/a')!.value!,{startAt:'2026-03-08T08:00:00Z',endAt:'2026-03-08T09:00:00Z'})
  assert.deepEqual(movable(data),[])
})

test('old review keys cannot confirm after calendar or block change, new conflict, deadline, lock, completion or a second target',()=>{
  for(const change of ['calendar','version','conflict','deadline','lock','completed','second','epoch']){
    const {data,add}=replica()
    const [{key}]=moveCards(data,'fa-IR')
    switch(change){
      case 'calendar':add('calendar_state','c',{scheduleVersion:'6'},'6');break
      case 'version':add('block','a',base,'2');break
      case 'conflict':add('block','b',{...base,startAt:at(10),endAt:at(11)});break
      case 'deadline':data.rows.get('occurrence/o')!.value!.plannedTime='10:30';break
      case 'lock':add('block','a',{...base,locked:true});break
      case 'completed':data.rows.get('occurrence/o')!.value!.state='done';break
      case 'second':add('proposed_move','second',{proposalId:'p'});break
      case 'epoch':data.epoch='new';break
    }
    assert.throws(()=>applyMove(data,key),/stale/,change)
  }
})

test('only a selected block is targeted and an incomplete reconciliation cannot count as success',()=>{
  const {data,add}=replica()
  const cmd=applyMove(data,moveCards(data,'en')[0].key)
  assert.deepEqual(cmd.payload,{calendarVersion:'5',targets:[{kind:'block',id:'a',version:'1'}]})
  const receipt=moveReceipt(cmd)!
  const outcome={operationId:cmd.operationId,entityId:'p',entityVersion:'2',resultIds:['p','a','c'],status:'accepted'}
  add('proposal','p',{calendarVersion:'5',confirmedAt:at(8)},'2')
  add('block','a',{...base,startAt:at(10),endAt:at(11)},'2')
  assert.ok(!moved(outcome,data,receipt))
  add('calendar_state','c',{scheduleVersion:'6'},'6')
  assert.ok(!moved({...outcome,resultIds:['p']},data,receipt))
  assert.ok(moved(outcome,data,receipt))
  add('block','a',base,'2')
  assert.ok(!moved(outcome,data,receipt))
})
