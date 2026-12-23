import { miniSession } from './mini'

type Session = ReturnType<typeof miniSession>
type Selection = {card:string; version:string}
type Operation = {operationId:string; acknowledgeOperationId?:string|null}
export type Card = Selection & {
  intent:'CreateTask'|'RecordExpense'
  expires:string
  state:'ready'|'incomplete'
  canConfirm:boolean
  missing:string[]
  payload:Record<string,string>
}
export type Current = {
  items:Card[]
  options:{field:'accountId'|'categoryId';value:string;label:string}[]
  operations:Operation[]
}
export type Receipt = Operation & {
  status:'accepted'|'alreadyApplied'|'needsConfirmation'|'conflict'|'rejected'
  code?:string|null
}
type Inputs = {
  current: Record<string,never>
  capture:{text:string}
  revise:Selection & {field:string;value:string}
  dismiss:Selection
  review:Selection
  confirm:{operationId:string;confirm:true;acknowledge:boolean}
  receipt:{operationId:string}
}
type Outputs = {
  current:Current
  capture:{count:number}
  revise:Selection
  dismiss:{dismissed:true}
  review:Selection & {operationId:string}
  confirm:Receipt
  receipt:Receipt
}
type Action = keyof Inputs
const prefix = '/v1/telegram/mini/drafts/'
const fields = ['title','dueDate','dueTime','amount','categoryId','accountId']
const payloadFields = [...fields,'currency','occurredAt','timeZone']
const id = (v:unknown) => typeof v==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v)
const version = (v:unknown) => typeof v==='string' && /^[1-9][0-9]{0,18}$/.test(v) && BigInt(v)<=9223372036854775807n
function check(value:unknown): asserts value {
  if(!value) throw Error('mini.invalid')
}
function operation(op:Operation) {
  check(id(op.operationId) && (op.acknowledgeOperationId==null ||
    (id(op.acknowledgeOperationId) && op.operationId!==op.acknowledgeOperationId)))
}
function current(data:Current) {
  check(Array.isArray(data.items) && data.items.length<=2 && Array.isArray(data.options) &&
    Array.isArray(data.operations) && data.operations.length<=2)
  const cards = new Set<string>()
  for(const item of data.items) {
    check(id(item.card) && !cards.has(item.card) && version(item.version) && typeof item.expires==='string' &&
      Date.parse(item.expires)>Date.now() && typeof item.canConfirm==='boolean' &&
      ['CreateTask','RecordExpense'].includes(item.intent) && ['ready','incomplete'].includes(item.state) &&
      Array.isArray(item.missing) && item.missing.every(k=>fields.includes(k)) &&
      (item.state==='ready')===(item.missing.length===0))
    cards.add(item.card)
    const p=item.payload
    check(p && typeof p==='object' && !Array.isArray(p) &&
      Object.entries(p).every(([k,v])=>payloadFields.includes(k) && typeof v==='string'))
    if(item.intent==='RecordExpense') {
      check(p.currency==='IRR' && Number.isFinite(Date.parse(p.occurredAt)) &&
        (item.missing.includes('amount') || version(p.amount)) &&
        (item.missing.includes('accountId') || id(p.accountId)) &&
        (item.missing.includes('categoryId') || id(p.categoryId)))
    } else check(p.title?.trim() && p.dueDate && p.timeZone)
  }
  for(const option of data.options)
    check(['accountId','categoryId'].includes(option.field) && id(option.value) && typeof option.label==='string')
  data.operations.forEach(operation)
}

async function post(action:Action|'exchange',body:unknown,signal:AbortSignal,session?:Session) {
  const live=()=>!signal.aborted && (!session || session.until>Date.now())
  if(!live()) throw Error('mini.expired')
  const response=await fetch(prefix+action,{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',
    referrerPolicy:'no-referrer',signal,headers:{'Content-Type':'application/json',
      ...(session?{Authorization:'MiniDraft '+session.token}:{})},body:JSON.stringify(body)})
  if(!live()) throw Error('mini.expired')
  if(!response.ok) {
    if(action==='receipt' && response.status===404) throw Error('mini.missing')
    if(response.status===400) throw Error('mini.invalid')
    if(response.status===409) throw Error('mini.changed')
    throw Error('mini.unavailable')
  }
  const result=await response.json()
  if(!live()) throw Error('mini.expired')
  check(result && typeof result==='object' && !Array.isArray(result))
  return result
}

export async function exchangeDrafts(initData:string,signal:AbortSignal) {
  if(location.protocol!=='https:' || typeof initData!=='string' || initData.length>8192 ||
    new URLSearchParams(initData).get('start_param')!=='hamrah_drafts') throw Error('mini.launch')
  return miniSession(await post('exchange',{initData},signal))
}

// Construct each wire object explicitly. A UI card must never override the authorized workspace.
export async function draftRequest<K extends Action>(session:Session,action:K,body:Inputs[K],
    signal:AbortSignal):Promise<Outputs[K]> {
  const input:Inputs[Action]=body
  const wire:Record<string,unknown>={workspaceId:session.workspaceId}
  switch(action) {
    case 'current': break
    case 'capture':
      check('text' in input && typeof input.text==='string' && input.text.trim() && input.text.length<=2000)
      wire.text=input.text
      break
    case 'review': case 'dismiss': case 'revise':
      check('card' in input && id(input.card) && version(input.version))
      Object.assign(wire,{card:input.card,version:input.version})
      if(action==='revise') {
        check('field' in input && fields.includes(input.field) && typeof input.value==='string' && input.value.trim())
        Object.assign(wire,{field:input.field,value:input.value})
      }
      break
    case 'confirm': case 'receipt':
      check('operationId' in input && id(input.operationId))
      wire.operationId=input.operationId
      if(action==='confirm') {
        check('confirm' in input && input.confirm===true && typeof input.acknowledge==='boolean')
        Object.assign(wire,{confirm:true,acknowledge:input.acknowledge})
      }
      break
    default: throw Error('mini.invalid')
  }
  const result=await post(action,wire,signal,session)
  switch(action) {
    case 'current': current(result); break
    case 'capture': check(result.count===1 || result.count===2); break
    case 'dismiss': check(result.dismissed===true); break
    case 'revise':
      check(id(result.card) && result.card!==wire.card && version(result.version) &&
        BigInt(result.version)===BigInt(String(wire.version))+1n)
      break
    case 'review':
      check(result.card===wire.card && result.version===wire.version && id(result.operationId))
      break
    case 'confirm': case 'receipt':
      operation(result)
      check(result.operationId===wire.operationId &&
        ['accepted','alreadyApplied','needsConfirmation','conflict','rejected'].includes(result.status) &&
        (result.code==null || typeof result.code==='string'))
      break
  }
  return result
}
