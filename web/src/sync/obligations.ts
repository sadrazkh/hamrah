import { uuid7 } from '../ids'
import type { CloudData, Outcome } from './cloud'
import type { MoneyCommand } from './cloud-finance'

export const obligationCommands=['OpenObligation','SettleObligation','ReverseObligation']
export function obligations(data:CloudData) {
  const rows=[...data.rows.values()]
  return rows.flatMap(({kind,id,version,value:v})=>{
    if(kind!=='obligation'||v?.currency!=='IRR'||!['open','settled'].includes(String(v.state))) return []
    const history=rows.flatMap(r=>r.kind==='obligation_allocation' && r.value?.obligationId===id?[r.value]:[])
    const undone=new Set(history.map(x=>x.reversesId))
    const active=history.filter(x=>x.action!=='reversal'&&!undone.has(x.entryId))
    return [{id,version,title:String(v.title),borrowing:v.kind==='borrowing',outstanding:String(v.outstanding),
      reversible:active.filter(x=>active.length===1||x.action==='repay'||x.action==='collect')}]
  })
}
type Debt=ReturnType<typeof obligations>[number]
export function obligationDraft(fields:Record<string,string>,row?:Debt,now=new Date()):MoneyCommand {
  const base={operationId:uuid7(),entityId:row?.id??uuid7(),baseVersion:row?.version??null}
  if(fields.entryId && row?.reversible.some(x=>x.entryId===fields.entryId))
    return {...base,type:'ReverseObligation',payload:{entryId:fields.entryId}}
  const positive=(s:string)=>/^[1-9][0-9]{0,18}$/.test(s)
  const {accountId,amount,method}=fields
  if(fields.entryId||!accountId||!positive(amount)) throw Error('obligation.invalid')
  const payload:Record<string,string>={accountId,amount,currency:'IRR',occurredAt:now.toISOString(),timeZone:'Asia/Tehran'}
  if(row) {
    if(BigInt(amount)>BigInt(row.outstanding)||!['cash','clearedCheck'].includes(method)) throw Error('obligation.invalid')
    payload.method=method
  } else {
    if(!fields.title?.trim()||fields.title.length>120||!['receivable','borrowing'].includes(fields.kind)) throw Error('obligation.invalid')
    payload.kind=fields.kind
    payload.title=fields.title.trim()
  }
  let total=BigInt(amount)
  for(const key of ['fee','interest']) {
    const category=key+'CategoryId'
    if(!fields[key]&&!fields[category]) continue
    if(!row?.borrowing||!positive(fields[key])||!fields[category]||fields.feeCategoryId===fields.interestCategoryId)
      throw Error('obligation.invalid')
    payload[key]=fields[key]
    payload[category]=fields[category]
    total+=BigInt(fields[key])
  }
  if(total>9223372036854775807n) throw Error('obligation.invalid')
  return {...base,type:row?'SettleObligation':'OpenObligation',payload}
}

export function obligationSaved(data:CloudData,id:string,operation:string,version:string|undefined,outcome:Outcome){
  const row=data.rows.get('obligation/'+id)
  if(!version||!row||!outcome.resultIds?.includes(id)||outcome.entityVersion!==version||BigInt(row.version)<BigInt(version)) return false
  return [...data.rows.values()].some(r=>r.kind==='obligation_allocation'&&r.value?.obligationId===id&&
    r.value.obligationVersion===version&&outcome.resultIds?.includes(r.id)&&
    outcome.resultIds.includes(String(r.value.entryId))&&
    data.rows.get('entry/'+String(r.value.entryId))?.value?.operationId===operation&&
    data.rows.get('entry/'+String(r.value.entryId))?.value?.kind===r.value.action)
}

export function obligationWarning(data:CloudData,draft:MoneyCommand,accountId:string){
  const p=draft.payload
  if(draft.type==='OpenObligation') return p.kind==='receivable' && p.accountId===accountId
  const row=obligations(data).find(x=>x.id===draft.entityId&&x.version===draft.baseVersion)
  if(draft.type==='SettleObligation') return row?.borrowing && p.accountId===accountId
  return row?.reversible.some(x=>x.entryId===p.entryId && x.accountId===accountId &&
    (x.action==='collect'||x.action==='borrow'))
}
