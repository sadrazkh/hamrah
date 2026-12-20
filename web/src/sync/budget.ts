import { rial } from './cloud-finance'
import type { CloudData } from './cloud'
import type { report } from './finance-report'

// A limit is a local preference. Never put it in a sync intent or guest import.
export function budgetScope(ownerId: string, workspaceId: string) {
  if (!ownerId || !workspaceId) throw Error('budget.scope')
  return 'hamrah-budget-v1:' + JSON.stringify([ownerId,workspaceId]) + ':'
}

export function saveBudget(storage: Storage, scope: string, id: string, limit?: string) {
  if (!id || !scope) throw Error('budget.scope')
  if (limit === undefined) storage.removeItem(scope + id)
  else {
    if (rial(limit,false) !== limit) throw Error('budget.amount')
    storage.setItem(scope + id,limit)
  }
}

export function budgetProgress(spent: bigint, cap: bigint) {
  if (cap <= 0n) throw Error('budget.amount')
  const percent = spent > 0n ? spent * 100n / cap : 0n
  const state = spent > cap ? 'over' : spent === cap ? 'reached' : percent >= 80n ? 'near' : 'ok'
  return {state, percent, remaining:cap - spent}
}

export function expenseCategories(cloud: CloudData, groups: ReturnType<typeof report>['groups']) {
  const amounts = new Map(groups)
  return [...cloud.rows.values()].flatMap(({id,kind,value}) => {
    if (kind !== 'category' || !value) return []
    const account = String(value.accountId)
    if (cloud.rows.get('ledger_account/'+account)?.value?.accountClass !== 'expense') return []
    return [{id,name:String(value.title),spent:amounts.get(account)?.amount ?? 0n}]
  })
}
