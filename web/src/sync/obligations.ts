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

// Compare the immutable facts of the reviewed operation, even after losing its response.
// Include the operation ID so identical amounts in separate reviews have different fingerprints.
async function fingerprint(operation:string,id:string,version:string,fields:unknown[]) {
  const bytes=new TextEncoder().encode(JSON.stringify(['obligation-v1',operation,id,version,...fields]))
  const digest=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('')
}

export function obligationProof(data:CloudData,draft:MoneyCommand){
  const {entityId:id,operationId,type,payload:p}=draft
  const version=String(BigInt(draft.baseVersion??'0')+1n)
  const open=type==='OpenObligation'
  const debt=obligations(data).find(x=>x.id===id&&x.version===draft.baseVersion)
  if(!open&&!debt) throw Error('finance.stale')
  const reverse=type==='ReverseObligation'
  const original=debt?.reversible.find(x=>x.entryId===p.entryId)
  if(reverse&&!original) throw Error('finance.stale')
  const action=open?(p.kind==='borrowing'?'borrow':'lend'):reverse?'reversal':debt?.borrowing?'repay':'collect'
  const source=reverse?original!:p
  function category(key:string){
    if(!p[key]) return null
    const account=data.rows.get('category/'+p[key+'CategoryId'])?.value?.accountId
    if(!account) throw Error('finance.stale')
    return account
  }
  return fingerprint(operationId,id,version,[action,source.accountId,source.amount,source.method??'cash',
    source.fee??'0',source.interest??'0',p.entryId,open?p.title:null,category('fee'),category('interest')])
}

export async function obligationSaved(data:CloudData,id:string,operation:string,version:string|undefined,
    outcome:Outcome,proof?:string){
  const row=data.rows.get('obligation/'+id)
  const ids=outcome.resultIds
  if(!proof||!version||!row?.value||row.value.currency!=='IRR'||!ids?.includes(id)||
    outcome.entityVersion!==version||BigInt(row.version)<BigInt(version)) return false
  const rows=[...data.rows.values()]
  const matches=rows.filter(r=>r.kind==='obligation_allocation'&&r.value?.obligationId===id&&
    r.value.obligationVersion===version)
  if(matches.length!==1||!ids.includes(matches[0].id)) return false
  const x=matches[0].value!
  const entry=data.rows.get('entry/'+String(x.entryId))?.value
  if(typeof x.entryId!=='string'||!ids.includes(x.entryId)||entry?.operationId!==operation||
    entry.kind!==x.action||(entry.reversesId??null)!==(x.reversesId??null)) return false
  const open=x.action==='borrow'||x.action==='lend'
  if(open&&(row.value.kind!==(x.action==='borrow'?'borrowing':'receivable')||
    row.value.amount!==x.amount||!ids.includes(String(row.value.principalAccountId)))) return false
  // Repayment charges are ordered fee then interest, after the principal line.
  let lineNo=1
  function category(amount:unknown){
    if(x.action!=='repay'||amount==='0') return null
    lineNo++
    const lines=rows.filter(r=>r.kind==='posting'&&r.value?.entryId===x.entryId&&r.value?.lineNo===lineNo)
    const line=lines[0]
    if(lines.length!==1||!ids!.includes(line.id)||line.value?.side!=='debit'||line.value.amount!==amount)
      return false
    return line.value.accountId
  }
  return proof===await fingerprint(operation,id,version,[x.action,x.accountId,x.amount,x.method,
    x.fee,x.interest,x.reversesId,open?row.value.title:null,category(x.fee),category(x.interest)])
}

export function obligationWarning(data:CloudData,draft:MoneyCommand,accountId:string){
  const p=draft.payload
  if(draft.type==='OpenObligation') return p.kind==='receivable' && p.accountId===accountId
  const row=obligations(data).find(x=>x.id===draft.entityId&&x.version===draft.baseVersion)
  if(draft.type==='SettleObligation') return row?.borrowing && p.accountId===accountId
  return row?.reversible.some(x=>x.entryId===p.entryId && x.accountId===accountId &&
    (x.action==='collect'||x.action==='borrow'))
}
