import { uuid7 } from '../ids'
import type { CloudData, Outcome } from './cloud'
import type { MoneyCommand } from './cloud-finance'

export const savingCommands=['BindSavingGoal','AllocateSaving']

export function savings(data:CloudData){
  const rows=[...data.rows.values()]
  const reversed=new Set(rows.filter(r=>r.kind==='entry').map(r=>r.value?.reversesId))
  const totals=new Map<string,bigint>()
  const used=new Map<string,bigint>(),allocated=new Set<string>()
  for(const {kind,value:v} of rows){
    if(kind!=='saving_allocation'||!v)continue
    const id=String(v.postingId)
    const amount=BigInt(String(v.amount))
    totals.set(String(v.savingId),(totals.get(String(v.savingId))??0n)+amount)
    used.set(id,(used.get(id)??0n)+(amount<0n?-amount:amount))
    allocated.add(v.savingId+'/'+id)
  }
  return rows.flatMap(({kind,id,version,value:v})=>{
    if(kind!=='goal'||v?.source!=='finance'||v.unit!=='IRR'||typeof v.target!=='string')return []
    const active=!v.projectId||data.rows.get('project/'+v.projectId)?.value?.state==='active'
    const binding=data.rows.get('saving_goal/'+id)
    const account=binding?.value?.accountId
    if(binding&&(binding.value?.goalId!==id||binding.value.target!==v.target||typeof account!=='string'))return []
    const consistent=binding?binding.value?.progress===String(totals.get(id)??0n):!totals.has(id)
    const lines=active&&consistent&&binding?rows.flatMap(({kind,id:postingId,value:p})=>{
      if(kind!=='posting'||!p||p.accountId!==account||allocated.has(id+'/'+postingId)||
        !['credit','debit'].includes(String(p.side))||typeof p.entryId!=='string'||reversed.has(p.entryId)) return []
      const entry=data.rows.get('entry/'+p.entryId)?.value
      if(!entry||!entry.kind||['opening','reversal'].includes(String(entry.kind))||entry.reversesId)return []
      const capacity=BigInt(String(p.amount))-(used.get(postingId)??0n)
      return capacity>0n?[{postingId,credit:p.side==='credit',capacity,date:String(entry.businessDate),
        label:typeof entry.description==='string'?entry.description:''}]:[]
    }):[]
    return [{id,active,consistent,title:String(v.title),target:v.target,version,binding,account,
      progress:binding&&consistent?String(binding.value?.progress):'0',lines}]
  })
}

export function savingDraft(data:CloudData,id:string,choice:string,amount?:string):MoneyCommand{
  const goal=savings(data).find(g=>g.id===id)
  if(!goal?.active||!goal.consistent)throw Error('saving.stale')
  const base={operationId:uuid7(),entityId:id}
  if(!goal.binding){
    const wallet=data.rows.get('ledger_account/'+choice)?.value
    if(amount!==undefined||!wallet||!['cash','bank'].includes(String(wallet.kind)))throw Error('saving.wallet')
    return {...base,type:'BindSavingGoal',baseVersion:null,payload:{accountId:choice,goalVersion:goal.version}}
  }
  const line=goal.lines.find(p=>p.postingId===choice)
  if(!line||!amount||!/^[1-9]\d{0,18}$/.test(amount)||BigInt(amount)>9223372036854775807n||BigInt(amount)>line.capacity)throw Error('saving.capacity')
  return {...base,type:'AllocateSaving',baseVersion:goal.binding.version,
    payload:{postingId:choice,amount:(line.credit?'-':'')+amount}}
}

async function digest(operation:string,id:string,values:unknown[]){
  const bytes=new TextEncoder().encode(JSON.stringify(['savings-v1',operation,id,...values]))
  const hash=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')
}
export function savingProof(draft:MoneyCommand){
  const p=draft.payload
  return digest(draft.operationId,draft.entityId,draft.type==='BindSavingGoal'?[p.accountId]:[p.postingId,p.amount])
}

export async function savingSaved(data:CloudData,id:string,version:string|undefined,outcome:Outcome,proof?:string){
  const row=data.rows.get('saving_goal/'+id)
  const ids=outcome.resultIds
  if(!proof||!version||!row||row.value?.goalId!==id||BigInt(row.version)<BigInt(version)||
    outcome.entityVersion!==version||!ids?.includes(id))return false
  if(!savings(data).some(g=>g.id===id&&g.binding&&g.consistent))return false
  if(version==='1')return ids.length===1&&proof===await digest(outcome.operationId,id,[row.value.accountId])
  const allocation=data.rows.get('saving_allocation/'+ids[1])?.value
  return ids.length===2&&ids[0]===id&&allocation?.savingId===id&&
    proof===await digest(outcome.operationId,id,[allocation.postingId,allocation.amount])
}
