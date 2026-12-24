import { savingCommands, savingProof, savingSaved } from './savings'
import { obligationCommands, obligationProof, obligationSaved, obligationWarning } from './obligations'
import { openDB, type DBSchema } from 'idb'
import { uuid7 } from '../ids'
import { dueSaved } from './cloud-dues'
import { localDay, noon } from '../planning/calendar'
import { cachedReplica, Problem, pushOne, queued, refresh, type Access, type Api, type CloudData, type Outcome } from './cloud'

export type Entry = {
  id: string; root: string; version: string; kind: string; amount: string
  title: string; accounts: string; date: string
}
export type MoneyCommand = {
  operationId: string; entityId: string; type: string; baseVersion: string | null
  payload: Record<string, string>; warnings?: NonNullable<Outcome['warning']>[]
}

export function ledger(data: CloudData) {
  const values = Array.from(data.rows.values())
  const rows = (kind: string) => values.filter(row => row.kind === kind && row.value)
  const account = (id: string) => data.rows.get('ledger_account/' + id)?.value
  const lines = new Map<string, Map<number, { account: string; amount: string }>>()
  const totals = new Map<string, bigint>()
  for (const { value } of rows('posting')) {
    const id = String(value!.entryId)
    const account = String(value!.accountId)
    const amount = String(value!.amount)
    if (!lines.has(id)) lines.set(id, new Map())
    lines.get(id)!.set(Number(value!.lineNo), { account, amount })
    totals.set(account, (totals.get(account) ?? 0n) + (value!.side === 'debit' ? BigInt(amount) : -BigInt(amount)))
  }
  const policies = new Map(rows('balance_policy').map(r => [String(r.value!.accountId), r]))
  const wallets = rows('ledger_account').filter(r => ['cash', 'bank'].includes(String(r.value!.kind))).map(r => ({
    id: r.id, name: String(r.value!.name), net: String(totals.get(r.id) ?? 0n),
    known: ['zero', 'posted'].includes(String(policies.get(r.id)?.value?.openingState)),
  }))
  const categories = rows('category').map(r => ({
    id: r.id, name: String(r.value!.title), kind: String(account(String(r.value!.accountId))?.accountClass),
  }))
  const documents = rows('entry')
  const reversed = new Set(documents.map(r => r.value!.reversesId))
  const entries: Entry[] = []
  for (const { id, value } of documents) {
    const first = lines.get(id)?.get(1)
    const second = lines.get(id)?.get(2)
    if (!first || !second || reversed.has(id) || value!.reversesId) continue
    entries.push({
      id, root: String(value!.rootEntryId ?? id), version: String(value!.chainVersion ?? '1'),
      kind: String(value!.kind), title: String(value!.description ?? ''),
      amount: first.amount, date: String(value!.businessDate),
      accounts: [second, first].map(line => account(line.account)?.name).filter(Boolean).join(' → '),
    })
  }
  entries.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
  return { wallets, categories, entries }
}

export function rial(input: string, toman: boolean, zero = false) {
  const text = input.trim().replace(/[۰-۹٠-٩]/g, c => String(c.charCodeAt(0) & 15))
  if (!/^[0-9]{1,19}$/.test(text)) return undefined
  const value = BigInt(text) * (toman ? 10n : 1n)
  return value <= 9223372036854775807n && (zero || value > 0n) ? String(value) : undefined
}

/** The server derives the business date from the instant. An earlier `day` has no known hour, so use noon of that day. */
export function command(type: string, fields: Record<string, string>, entry?: Entry, now = new Date(), day?: string): MoneyCommand {
  const payload = { ...fields }
  if (type !== 'CancelEntry') payload.currency = 'IRR'
  if (type === 'CreateAccount' && payload.openingAmount !== undefined)
    payload.openingDate = localDay(now, 'Asia/Tehran')
  if (['RecordExpense', 'RecordIncome', 'Transfer'].includes(type)) {
    payload.occurredAt = day && day !== localDay(now, 'Asia/Tehran') ? noon(day, 'Asia/Tehran') : now.toISOString()
    payload.timeZone = 'Asia/Tehran'
  }
  if (entry) payload.effectiveEntryId = entry.id
  return { operationId: uuid7(), entityId: entry?.root ?? uuid7(), baseVersion: entry?.version ?? null, type, payload }
}

// A never-sent payment retains the reviewed body. Claim it atomically before dispatch and retain only correlation metadata.
export type LocalPayment = { draft: MoneyCommand; summary: string; revision: string }
export type Recovery = 'confirmed' | 'unresolved' | 'conflict'
export type FinanceReview = { operationId:string; entityId:string; state:Recovery; epoch:string; revision:string }
type Intent = { savingProof?: string; obligationProof?: string; baseRevision?: string; recovery?: FinanceReview; operationId: string; epoch: string; entityId: string; kind: string; local?: LocalPayment; version?: string; due?: string; reviewed?: string }
interface Pending extends DBSchema { writes: { key: string; value: Intent } }
const open = () => openDB<Pending>('hamrah-ledger-operations', 1, {
  upgrade(db) { db.createObjectStore('writes') },
})
let store: ReturnType<typeof open> | undefined
const db = () => store ??= open()
const scope = (a: Access) => a.actor.userId + '/' + a.workspaceId
export const pendingFinance = async (access: Access) => (await db()).get('writes', scope(access))

export async function savePayment(access: Access, data: CloudData, draft: MoneyCommand, summary: string) {
  if (!access.actor.workspaceIds.includes(access.workspaceId) || access.workspaceId !== data.workspaceId ||
    access.actor.deviceId !== data.deviceId || draft.warnings || draft.baseVersion !== null ||
    !['RecordExpense','RecordIncome','Transfer'].includes(draft.type)) throw Error('finance.invalid')
  await (await db()).add('writes', {operationId:draft.operationId, entityId:draft.entityId, kind:'entry',
    epoch:data.epoch, baseRevision:data.revision, local:{draft,summary,revision:data.revision}}, scope(access))
}
export async function discardPayment(access: Access, operationId: string) {
  const tx = (await db()).transaction('writes', 'readwrite')
  const current = await tx.store.get(scope(access))
  if (current?.local && current.operationId === operationId) await tx.store.delete(scope(access))
  await tx.done
}
export async function sendPayment(api: Api, access: Access, data: CloudData, source: string, operationId: string) {
  if (!access.actor.workspaceIds.includes(access.workspaceId) || access.workspaceId !== data.workspaceId ||
    access.actor.deviceId !== data.deviceId || await queued(access,source)) throw Error('finance.stale')
  const tx = (await db()).transaction('writes','readwrite')
  const key = scope(access)
  const current = await tx.store.get(key)
  if (!current?.local || current.operationId !== operationId || current.epoch !== data.epoch ||
    current.local.revision !== data.revision || current.local.draft.operationId !== operationId ||
    current.local.draft.warnings) throw Error('finance.stale')
  const {local, ...intent} = current
  await tx.store.put(intent, key)
  await tx.done
  const {replica,outcome} = await pushOne(api, access, data, source, local.draft)
  return reconcile(access,intent,replica,outcome,local.draft)
}

export async function postFinance(api: Api, access: Access, data: CloudData, source: string, draft: MoneyCommand) {
  const saving = savingCommands.includes(draft.type)
  const obligation = obligationCommands.includes(draft.type)
  const due = ['ScheduleDues','SettleDue','CancelDue','DeferDue','CancelFutureDues'].includes(draft.type) ? draft.type : undefined
  const intent: Intent = { baseRevision:data.revision, operationId: draft.operationId, entityId: draft.entityId,
    savingProof: saving ? await savingProof(draft) : undefined,
    obligationProof: obligation ? await obligationProof(data,draft) : undefined,
    due, kind: saving ? 'saving_goal' : obligation ? 'obligation' : due ? 'due_slot' : draft.type === 'CreateAccount' ? 'ledger_account' : draft.type === 'SetBalancePolicy' ? 'balance_policy' : 'entry',
    reviewed: due === 'CancelFutureDues' ? draft.payload.reviewed : undefined,
    version: saving || obligation ? String(BigInt(draft.baseVersion??'0')+1n) : (due || draft.type === 'SetBalancePolicy') && draft.baseVersion ? String(BigInt(draft.baseVersion) + 1n) : undefined, epoch: data.epoch }
  // add() is an atomic per-workspace claim even across tabs.
  await (await db()).add('writes', intent, scope(access))
  const { replica, outcome } = await pushOne(api, access, data, source, draft)
  return reconcile(access, intent, replica, outcome, draft)
}

export async function recoverFinance(api: Api, access: Access) {
  const intent = await pendingFinance(access)
  if (!intent || intent.local) throw Error('finance.missing')
  const outcome = await api.call<Outcome>('sync/receipts/' + intent.operationId + '?workspaceId=' + access.workspaceId)
    .catch(e => {
      if (e instanceof Problem && e.status === 404 && e.message === 'receipt.missing')
        return { operationId: intent.operationId, status: 'missing' }
      throw e
    })
  return reconcile(access, intent, await refresh(api, access), outcome)
}

export async function resolveFinance(api:Api, access:Access, shown:FinanceReview) {
  await api.verify(access)
  const data = await cachedReplica(access)
  if (data?.epoch !== shown.epoch || data.revision !== shown.revision) throw Error('finance.stale')
  const tx = (await db()).transaction('writes','readwrite')
  const pending = await tx.store.get(scope(access))
  if (!pending?.recovery || pending.operationId !== shown.operationId || pending.recovery.state !== shown.state ||
    pending.recovery.epoch !== shown.epoch || pending.recovery.revision !== shown.revision ||
    pending.entityId !== shown.entityId || pending.local) throw Error('finance.stale')
  await tx.store.delete(scope(access))
  await tx.done
}

async function reconcile(access: Access, intent: Intent, replica: CloudData, outcome: Outcome, draft?: MoneyCommand) {
  if (replica.workspaceId !== access.workspaceId || replica.deviceId !== access.actor.deviceId)
    throw Error('finance.pending')
  if (replica.epoch !== intent.epoch || outcome.status === 'missing' ||
      (intent.kind==='obligation' && !intent.obligationProof)) {
    const row = replica.rows.get(intent.kind + '/' + intent.entityId)
    const matches = outcome.status === 'accepted' && outcome.operationId === intent.operationId &&
      outcome.entityId === intent.entityId && outcome.epoch === intent.epoch && !!outcome.revision &&
      /^[1-9]\d*$/.test(outcome.revision) && BigInt(outcome.revision) > BigInt(intent.baseRevision ?? 0)
    const durable = intent.kind==='saving_goal' ? await savingSaved(replica,intent.entityId,intent.version,outcome,intent.savingProof) :
      intent.kind==='obligation' ? await obligationSaved(replica,intent.entityId,intent.operationId,intent.version,outcome,intent.obligationProof) :
      intent.due ? dueSaved(intent.due, intent.entityId, outcome, replica, intent.version, intent.reviewed) :
      intent.kind === 'entry' ? row?.value?.operationId === intent.operationId :
      intent.kind === 'ledger_account' && !!row && row.version === outcome.entityVersion
    const state: Recovery = matches && durable ? 'confirmed' :
      outcome.status === 'missing' && !row ? 'unresolved' : 'conflict'
    const recovery = {state, operationId:intent.operationId, entityId:intent.entityId,
      epoch:replica.epoch, revision:replica.revision}
    const tx = (await db()).transaction('writes', 'readwrite')
    if ((await tx.store.get(scope(access)))?.operationId !== intent.operationId) throw Error('finance.pending')
    await tx.store.put({...intent,recovery},scope(access))
    await tx.done
    return {replica, result:'review' as const, review:undefined}
  }
  if (intent.operationId !== outcome.operationId) throw Error('finance.pending')
  let result: 'saved' | 'conflict' | 'blocked' | 'rejected' | 'warning' = 'conflict'
  let review: MoneyCommand | undefined
  if (replica.epoch === intent.epoch) {
    const warning = outcome.warning
    if (outcome.status === 'accepted') {
      const currentVersion=replica.rows.get('due_slot/'+intent.entityId)?.version
      const superseded=intent.due==='DeferDue' && !!intent.version && outcome.entityVersion===intent.version &&
        !!currentVersion && BigInt(currentVersion)>BigInt(intent.version)
      if (outcome.entityId !== intent.entityId || outcome.epoch !== intent.epoch ||
          (intent.kind==='saving_goal' && (!await savingSaved(replica,intent.entityId,intent.version,outcome,intent.savingProof) ||
            !outcome.revision || BigInt(outcome.revision)<=BigInt(intent.baseRevision??0))) ||
          (intent.kind==='obligation' && !await obligationSaved(replica,intent.entityId,intent.operationId,intent.version,outcome,intent.obligationProof)) ||
          (intent.due && !superseded && !dueSaved(intent.due,intent.entityId,outcome,replica,intent.version,intent.reviewed)) ||
          !outcome.revision || BigInt(outcome.revision) < 1n || BigInt(outcome.revision) > BigInt(replica.revision) ||
          !replica.rows.has(intent.kind + '/' + intent.entityId)) throw Error('finance.pending')
      if (superseded) result = 'conflict'
      else result = intent.kind !== 'balance_policy' || (intent.version && outcome.entityVersion === intent.version &&
        replica.rows.get('balance_policy/' + intent.entityId)?.version === intent.version) ? 'saved' : 'conflict'
    } else if (outcome.status === 'needsConfirmation' && warning && draft && intent.kind!=='saving_goal' &&
        (intent.kind!=='obligation' || obligationWarning(replica,draft,warning.accountId)) &&
        (!intent.due || (intent.due==='SettleDue' && warning.accountId===draft.payload.accountId &&
          replica.rows.get('due_slot/'+intent.entityId)?.value?.state==='open')) &&
        ['balance.unknown', 'balance.negative'].includes(warning.code) && warning.observedRevision === replica.revision &&
        Array.from(replica.rows.values()).some(r => r.kind === 'balance_policy' &&
          r.value?.accountId === warning.accountId && r.version === warning.policyVersion)) {
      result = 'warning'
      review = { ...draft, operationId: uuid7(), warnings: [warning] }
    } else if (outcome.status === 'rejected' && outcome.code !== 'warning.stale') {
      result = outcome.code?.endsWith('.blocked') ? 'blocked' : 'rejected'
    } else if (!['conflict', 'needsConfirmation', 'rejected'].includes(outcome.status)) throw Error('finance.pending')
  }
  const tx = (await db()).transaction('writes', 'readwrite')
  if ((await tx.store.get(scope(access)))?.operationId === intent.operationId)
    await tx.store.delete(scope(access))
  await tx.done
  return { replica, result, review }
}
