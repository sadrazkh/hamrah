import { schedule, type ArchivedDue } from '../finance/dues'
import { backupDues } from '../storage/backup'
import { openDB, type DBSchema } from 'idb'
import { uuid7 } from '../ids'
import { effective, type Category, type Wallet } from '../finance/money'
import { localDay, noon } from '../planning/calendar'
import { read } from '../storage/local'
import {
  approveTransfer, nextChunk, prepareTransfer,
  type Context, type Plan, type Source, type Status,
} from './guest-transfer'

export type Session = { expiresAt?: string; userId: string; workspaceIds: string[]; deviceId: string; sessionId: string }
export type Guest = Awaited<ReturnType<typeof read>>
export type Access = { actor: Session; workspaceId: string }
type Change = {
  id: string; kind: string; version: string; action: 'upsert' | 'delete'
  value?: Record<string, unknown>
}
type Snapshot = {
  workspaceId: string; schemaVersion: number; epoch: string; asOfRevision: string
  records: Change[]; nextPageToken?: string; finalCursor?: string
}
type Delta = {
  workspaceId: string; schemaVersion: number; epoch: string; nextCursor: string; hasMore: boolean
  batches: Array<{ revision: string; operationId: string; changes: Change[] }>
}
export type CloudData = {
  deviceId: string; workspaceId: string; epoch: string; revision: string; cursor: string
  rows: Map<string, Change>
}
type WalletMap = Record<Wallet | Category, string> & { income?: string; openings?: Partial<Record<Wallet, string>> }
type Selection = { planSlots?: Record<string, {id:string;paymentId?:string}[]>; ids: string[]; keys: WalletMap; operations: Record<string, string> }
type Approved = Awaited<ReturnType<typeof approveTransfer>>
export type Job = {
  selection: Selection; plan: Plan; prepared: Approved['prepared']; approved?: Approved
  balanceReview?: string
}
export type Warning = { warning: { accountId: string; code: string }; sourceId: string; reviewToken: string }
interface Cache extends DBSchema {
  cloud: { key: string; value: CloudData }
  jobs: { key: string; value: Job }
  keys: { key: string; value: WalletMap }
}

let cache: ReturnType<typeof openCache> | undefined
const openCache = () => openDB<Cache>('hamrah-connected', 1, {
  upgrade(db) {
    db.createObjectStore('cloud')
    db.createObjectStore('jobs')
    db.createObjectStore('keys')
  },
})
const connection = () => cache ??= openCache()
const scope = ({ actor, workspaceId }: Access) => actor.userId + '/' + workspaceId
const jobKey = (access: Access, source: string) => scope(access) + '/' + source
export const queued = async (access: Access, source: string) =>
  (await connection()).get('jobs', jobKey(access, source))

/** Unfinished transfers of one guest space, for every account. Their rows hold copies of guest records. */
export async function guestTransfers(source: string) {
  const db = await connection()
  return (await db.getAllKeys('jobs')).filter(key => key.endsWith('/' + source))
}
export async function dropGuestTransfers(source: string) {
  const db = await connection()
  for (const key of await guestTransfers(source)) await db.delete('jobs', key)
}

export class Problem extends Error {
  constructor(public status: number, code: string, public details?: Warning) { super(code) }
}

// Never store an application cookie or antiforgery token in IndexedDB or a URL.
export class Api {
  private csrf?: string
  async call<T>(path: string, body?: unknown): Promise<T> {
    const post = body !== undefined
    if (post && !this.csrf) this.csrf = (await this.call<{token: string}>('auth/csrf')).token
    const response = await fetch('/v1/' + path, {
      method: post ? 'POST' : 'GET', mode: 'same-origin', credentials: 'same-origin',
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(30000),
      ...(post && {
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': this.csrf! },
        body: JSON.stringify(body),
      }),
    })
    if (!response.ok) {
      const problem = await response.json().catch(() => ({}))
      if (response.status === 403) this.csrf = undefined
      throw new Problem(response.status, problem?.code ?? 'cloud.error', problem)
    }
    if ((path === 'auth/close' && response.status !== 202) ||
        (path === 'auth/cancel-closure' && response.status !== 204)) throw Error('closure.unknown')
    if (response.status === 204 || response.status === 202) return undefined as T
    return response.json()
  }
  async verify(access: Access) {
    const current = await this.call<Session>('auth/session')
    if (current.userId !== access.actor.userId || current.sessionId !== access.actor.sessionId || current.deviceId !== access.actor.deviceId ||
      !current.workspaceIds.includes(access.workspaceId)) throw new Problem(401, 'session.changed')
  }
}

function ensure(ok: unknown): asserts ok {
  if (!ok) throw Error('guest.review_required')
}

function apply(rows: Map<string, Change>, changes: Change[]) {
  for (const change of changes) {
    const key = change.kind + '/' + change.id
    if (change.action === 'delete') rows.delete(key)
    else {
      ensure(change.action === 'upsert' && change.value)
      rows.set(key, change)
    }
  }
}

async function snapshot(api: Api, access: Access): Promise<CloudData> {
  const { workspaceId, actor } = access
  const rows = new Map<string, Change>()
  let token: string | undefined
  let anchor: Snapshot | undefined
  const seen = new Set<string>()
  for (;;) {
    const params = new URLSearchParams({ workspaceId })
    if (token) params.set('pageToken', token)
    const page = await api.call<Snapshot>('sync/snapshot?' + params)
    anchor ??= page
    ensure(page.schemaVersion === 1 && page.workspaceId === workspaceId &&
      page.epoch === anchor.epoch && page.asOfRevision === anchor.asOfRevision)
    ensure(page.epoch && /^\d+$/.test(page.asOfRevision) && !(page.nextPageToken && page.finalCursor))
    for (const record of page.records) {
      ensure(record.action === 'upsert' && !rows.has(record.kind + '/' + record.id))
      apply(rows, [record])
    }
    if (page.finalCursor) return {
      rows, workspaceId, epoch: page.epoch, revision: page.asOfRevision,
      cursor: page.finalCursor, deviceId: actor.deviceId,
    }
    token = page.nextPageToken
    ensure(token && !seen.has(token))
    seen.add(token)
  }
}

export async function refresh(api: Api, access: Access): Promise<CloudData> {
  const db = await connection()
  const key = scope(access)
  const { workspaceId, actor } = access
  const cached = await db.get('cloud', key)
  const previous = cached && {epoch:cached.epoch, cursor:cached.cursor, deviceId:cached.deviceId}
  let data = cached?.deviceId === actor.deviceId ? cached : undefined
  for (let attempt = 0; ; attempt++) {
    try {
      data ??= await snapshot(api, access)
      for (;;) {
        const params = new URLSearchParams({ workspaceId, cursor: data.cursor })
        const delta = await api.call<Delta>('sync/changes?' + params)
        ensure(delta.schemaVersion === 1 && delta.workspaceId === workspaceId && delta.epoch === data.epoch)
        for (const batch of delta.batches) {
          ensure(BigInt(batch.revision) === BigInt(data.revision) + 1n && batch.changes.length)
          apply(data.rows, batch.changes)
          data.revision = batch.revision
        }
        ensure(delta.nextCursor && (!delta.hasMore || delta.batches.length))
        data.cursor = delta.nextCursor
        // Never expose partial catch-up, including the first delta after a reset.
        if (delta.hasMore) continue
        if (attempt || previous && previous.epoch !== data.epoch) await api.verify(access)
        const tx = db.transaction('cloud', 'readwrite')
        const before = await tx.store.get(key)
        ensure(before?.epoch === previous?.epoch && before?.cursor === previous?.cursor &&
          before?.deviceId === previous?.deviceId)
        await tx.store.put(data, key)
        await tx.done
        await api.call('sync/ack', { workspaceId, epoch: data.epoch, cursor: data.cursor })
        return data
      }
    } catch (e) {
      if (attempt || !(e instanceof Problem) || !['sync.snapshot_required', 'sync.epoch_changed'].includes(e.message))
        throw e
      data = undefined
    }
  }
}

export async function cachedReplica(access: Access) {
  const saved = await (await connection()).get('cloud', scope(access))
  if (saved?.deviceId === access.actor.deviceId && saved.workspaceId === access.workspaceId) return saved
}

export async function forget(actor: Session) {
  const db = await connection()
  await Promise.all(actor.workspaceIds.map(workspaceId => db.delete('cloud', scope({ actor, workspaceId }))))
}

export type Outcome = {
  operationId: string; status: string; entityId?: string; entityVersion?: string; epoch?: string; revision?: string
  code?: string; resultIds?: string[]; current?: { kind: string; id: string; version: string }[]
  warning?: { accountId: string; policyVersion: string; observedRevision: string; code: string }
}

// Online only. A lost response permits a receipt read, never another push.
export async function pushOne(api: Api, access: Access, cloud: CloudData, source: string, command: {
  operationId: string; entityId: string; type: string; baseVersion: string | null; payload: object; warnings?: object[]
}) {
  const { workspaceId, actor } = access
  if (!actor.workspaceIds.includes(workspaceId) ||
    cloud.workspaceId !== workspaceId || cloud.deviceId !== actor.deviceId) throw Error('task.unavailable')
  if (await queued(access, source)) throw Error('task.review')
  const { operationId } = command
  let outcome: Outcome
  try {
    const response = await api.call<{results: Outcome[]}>('sync/push', {
      schemaVersion: 1, workspaceId, epoch: cloud.epoch, commands: [command],
    })
    if (response.results.length !== 1) throw Error('task.uncertain')
    outcome = response.results[0]
  } catch (e) {
    if (e instanceof Problem && e.status === 409) {
      outcome = { operationId, status: 'conflict', code: e.message }
      return { replica: await refresh(api, access), outcome }
    }
    if (e instanceof Problem && e.status < 500) throw e
    outcome = await api.call<Outcome>('sync/receipts/' + operationId + '?workspaceId=' + workspaceId)
  }
  if (outcome.operationId !== operationId) throw Error('task.uncertain')
  const replica = await refresh(api, access)
  return { replica, outcome }
}

export async function toggleOccurrence(api: Api, access: Access, cloud: CloudData, source: string, id: string) {
  const key = 'occurrence/' + id
  const slot = cloud.rows.get(key)
  const state = slot?.value?.state
  if (!slot || !['open', 'done'].includes(String(state))) throw Error('task.unavailable')
  const payload = { state: state === 'done' ? 'open' : 'done', changedAt: new Date().toISOString() }
  const { replica, outcome } = await pushOne(api, access, cloud, source, {
    operationId: uuid7(), entityId: id, type: 'SetOccurrenceState', baseVersion: slot.version, payload,
  })
  const current = replica.rows.get(key)
  const confirmed = outcome.status === 'accepted' && outcome.entityId === id &&
    outcome.epoch === cloud.epoch && replica.epoch === cloud.epoch &&
    outcome.entityVersion === String(BigInt(slot.version) + 1n) && current?.version === outcome.entityVersion &&
    current.value?.state === payload.state && typeof outcome.revision === 'string' &&
    BigInt(outcome.revision) > BigInt(cloud.revision) && BigInt(outcome.revision) <= BigInt(replica.revision)
  return { replica, confirmed }
}

const zone = 'Asia/Tehran'
const names = { wallet: 'Wallet', bank: 'Bank card', food: 'Food', transport: 'Transport', other: 'Other', income: 'Income' }
// The server derives the business date from this instant. A purchase dated in the review has no known hour, so use
// noon of its own day, like the connected draft. A legacy row without a capture time stays local if the days differ.
function occurredAt(e: Guest['entries'][number]) {
  const at = e.capturedAt ?? e.createdAt
  if (localDay(new Date(at), zone) === e.businessDate) return at
  return e.capturedAt && noon(e.businessDate, zone)
}
/** Expenses here include income rows. sources() chooses the command for each. */
export function eligible(guest: Guest) {
  const tasks = guest.tasks.filter(t => !t.done && t.title.length <= 240)
  const expenses = effective(guest.entries).filter(e => e.kind === 'purchase' && e.title.length <= 500 && occurredAt(e))
  return { tasks, expenses }
}

// Validate whole plans independently. A damaged or partial plan must not block unrelated tasks.
export function guestPlans(guest:Guest){
  const purchases=new Map(eligible(guest).expenses.filter(e=>!e.income).map(e=>[e.root,e]))
  const groups=new Map<string,ArchivedDue[]>()
  const payments=new Set<string>(), repeated=new Set<string>(), seen=new Set<string>()
  const rows=backupDues(guest.space)??[]
  for(const slot of rows){
    if(seen.has(slot.id)) repeated.add(slot.id)
    seen.add(slot.id)
    if(slot.paymentId){
      if(payments.has(slot.paymentId)) repeated.add(slot.paymentId)
      payments.add(slot.paymentId)
    }
    if(!groups.has(slot.planId))groups.set(slot.planId,[])
    groups.get(slot.planId)!.push(slot)
  }
  return [...groups.values()].flatMap(slots=>{
    slots.sort((a,b)=>a.number-b.number)
    const first=slots[0]
    if(slots.length!==first.count || slots.some((s,i)=>
      s.number!==i+1 || s.count!==first.count || s.type!==first.type || s.irr!==first.irr ||
      s.title!==first.title || repeated.has(s.id) || groups.has(s.id) ||
      (s.state==='paid' && (repeated.has(s.paymentId) || purchases.get(s.paymentId)?.irr!==s.irr ||
        purchases.get(s.paymentId)?.title!==s.title || purchases.get(s.paymentId)?.category!=='other')))) return []
    // Slots carry dates, not a calendar. Prefer Gregorian so released plans keep the same command and digest.
    const calendar=(['gregorian','persian'] as const).find(calendar=>(['last','skip'] as const).some(missing=>{
      try{return schedule({...first,first:first.day,missing,calendar}).every((day,i)=>day===slots[i].day)}
      catch{return false}
    }))
    return calendar?[{...first,slots,calendar}]:[]
  }).sort((a,b)=>a.planId.localeCompare(b.planId))
}

export function sources(guest: Guest, selection: Selection): Source[] {
  const { ids, keys, operations } = selection
  const base = (entityId: string) => ({ entityId, operationId: operations[entityId], baseVersion: null })
  const { tasks, expenses } = eligible(guest)
  const items = expenses.filter(e => ids.includes(e.root)).reverse()
  const rows: Source[] = []
  for (const w of new Set(items.map(e => e.wallet))) {
    const a = guest.space.accounts[w]
    const openingDate = keys.openings?.[w]
    ensure(a.opening === null || openingDate)
    rows.push({ version: '1', command: { ...base(keys[w]), type: 'CreateAccount', payload: {
      name: names[w], currency: 'IRR', kind: w === 'wallet' ? 'cash' : 'bank',
      negativePolicy: a.negative, unknownPolicy: a.unknown,
      ...(a.opening !== null && { openingAmount: a.opening, openingDate }),
    } } })
  }
  const categoryOf = (e: Guest['entries'][number]) => e.income ? 'income' : e.category
  const categoryId = (category: Category | 'income') => {
    const id = keys[category]
    ensure(id)
    return id
  }
  for (const category of new Set(items.map(categoryOf))) {
    rows.push({ version: '1', command: { ...base(categoryId(category)), type: 'CreateAccount',
      payload: { name: names[category], kind: category === 'income' ? 'income' : 'expense', currency: 'IRR' } } })
  }
  for (const e of items) {
    rows.push({ version: String(e.version), command: { ...base(e.root), type: e.income ? 'RecordIncome' : 'RecordExpense', payload: {
      amount: e.irr, occurredAt: occurredAt(e)!, timeZone: zone, description: e.title,
      currency: 'IRR', accountId: keys[e.wallet], categoryId: categoryId(categoryOf(e)),
    } } })
  }
  for (const task of tasks.filter(t => ids.includes(t.id))) {
    rows.push({ version: '1', command: { ...base(task.id), type: 'CreateTask', payload: {
      title: task.title, dueDate: task.dueDate, timeZone: zone,
      ...(task.dueTime && { dueTime: task.dueTime }),
    } } })
  }
  for(const plan of guestPlans(guest).filter(p=>ids.includes(p.planId))){
    ensure(plan.slots.every(s=>!s.paymentId || items.some(e=>e.root===s.paymentId)))
    const slots=plan.slots.map(s=>[s.id,s.day,s.state,...(s.paymentId?[s.paymentId]:[])].join(':')).join(',')
    rows.push({version:'1',command:{...base(plan.planId),type:'ImportDuePlan',payload:{
      kind:plan.type,title:plan.title,amount:plan.irr,currency:'IRR',slots,
      ...(plan.calendar==='persian' && {calendar:'persian' as const}),
    }}})
  }
  ensure(rows.filter(r => r.command.type !== 'CreateAccount').length === ids.length)
  return rows
}

function context(access: Access, cloud: CloudData, guest: Guest): Context {
  ensure(access.actor.workspaceIds.includes(access.workspaceId) && access.workspaceId === cloud.workspaceId &&
    access.actor.deviceId === cloud.deviceId)
  return { ownerId: access.actor.userId, workspaceId: access.workspaceId, epoch: cloud.epoch,
    revision: cloud.revision, sourceSpaceId: guest.space.id }
}

export async function preview(api: Api, access: Access, cloud: CloudData, guest: Guest, ids: string[]) {
  const db = await connection()
  const key = jobKey(access, guest.space.id)
  ensure(ids.length > 0 && ids.length <= 245 && new Set(ids).size === ids.length && !await db.get('jobs', key))
  const { expenses } = eligible(guest)
  const tx = db.transaction('keys', 'readwrite')
  let keys = await tx.store.get(key)
  if (!keys) {
    keys = { wallet: uuid7(), bank: uuid7(), food: uuid7(), transport: uuid7(), other: uuid7() }
  }
  // A key set from before income was supported has no income category yet.
  keys.income ??= uuid7()
  keys.openings ??= {}
  for (const w of ['wallet', 'bank'] as const) {
    if (guest.space.accounts[w].opening === null) continue
    const dates = expenses.filter(e => e.wallet === w && ids.includes(e.root)).map(e => e.businessDate)
    if (dates.length) keys.openings[w] ??= dates.sort()[0]
  }
  await tx.store.put(keys, key)
  await tx.done
  const dependencies = [keys.wallet, keys.bank, keys.food, keys.transport, keys.other, keys.income]
  const selection = {
    planSlots:Object.fromEntries(guestPlans(guest).filter(p=>ids.includes(p.planId))
      .map(p=>[p.planId,p.slots.map(({id,paymentId})=>({id,paymentId}))])),
    ids, keys, operations: Object.fromEntries([...ids, ...dependencies].map(id => [id, uuid7()])),
  }
  const prepared = await prepareTransfer(context(access, cloud, guest), sources(guest, selection))
  const plan = await api.call<Plan>('guest/preview', prepared.preview)
  const job = { selection, prepared, plan }
  await db.add('jobs', job, key)
  return job
}

export async function cancel(api: Api, access: Access, source: string, job: Job) {
  const db = await connection()
  const key = jobKey(access, source)
  ensure((await db.get('jobs', key))?.plan.importId === job.plan.importId)
  const status = await api.call<Status>('guest/cancel', { importId: job.plan.importId })
  ensure(status.importId === job.plan.importId && ['cancelled', 'expired'].includes(status.state))
  await db.delete('jobs', key)
}

// Only abandon an obsolete local transfer after explicit review. Never cancel or upload remotely.
export async function retireTransfer(api: Api, access: Access, source: string, job: Job, cloud: CloudData) {
  await api.verify(access)
  const db = await connection()
  const key = jobKey(access, source)
  const tx = db.transaction(['cloud', 'jobs'], 'readwrite')
  const current = await tx.objectStore('jobs').get(key)
  const replica = await tx.objectStore('cloud').get(scope(access))
  ensure(current && current.plan.importId === job.plan.importId &&
    current.prepared.ownerId === access.actor.userId && current.prepared.preview.workspaceId === access.workspaceId &&
    current.prepared.preview.sourceSpaceId === source && current.prepared.preview.epoch !== cloud.epoch &&
    replica?.epoch === cloud.epoch && replica.cursor === cloud.cursor && replica.deviceId === access.actor.deviceId)
  await tx.objectStore('jobs').delete(key)
  await tx.done
}

export async function upload(api: Api, access: Access, cloud: CloudData, job: Job,
  fresh: () => Promise<Guest>, decisions?: Map<string, 'create' | 'skip' | 'link'>,
  mode: 'transfer' | 'merge' = 'merge', reviewToken?: string) {
  const db = await connection()
  const key = jobKey(access, job.prepared.preview.sourceSpaceId)
  const current = await db.get('jobs', key)
  ensure(current && current.plan.importId === job.plan.importId)
  const guest = await fresh()
  const ctx = context(access, cloud, guest)
  ensure(ctx.epoch === current.prepared.preview.epoch && ctx.sourceSpaceId === current.prepared.preview.sourceSpaceId)
  if (!current.approved) {
    ensure(decisions)
    current.approved = await approveTransfer(current.prepared, current.plan, mode, decisions, ctx,
      sources(guest, current.selection))
    await db.put('jobs', current, key)
  }
  const approved = current.approved
  let status = await api.call<Status>('guest/' + current.plan.importId)
  if (status.state === 'preview') {
    await approveTransfer(current.prepared, current.plan, approved.approval.mode,
      new Map(approved.approval.decisions.map(d => [d.sourceId, d.action])), ctx, sources(guest, current.selection))
    status = await api.call<Status>('guest/approve', approved.approval)
  }
  if (reviewToken) {
    current.balanceReview = reviewToken
    await db.put('jobs', current, key)
  }
  for (let count = 0; status.state !== 'completed'; count++) {
    ensure(count < 25)
    const live = await fresh()
    const part = await nextChunk(approved, status, context(access, cloud, live), sources(live, current.selection))
    ensure(part)
    if (part.final && current.balanceReview) Object.assign(part, { balanceReview: current.balanceReview })
    status = await api.call<Status>('guest/chunks', part)
  }
  ensure(status.importId === current.plan.importId)
  const replica = await refresh(api, access)
  ensure(replica.epoch === current.prepared.preview.epoch)
  for (const d of approved.approval.decisions) {
    if (d.action !== 'create') continue
    const id = current.selection.operations[d.sourceId]
    const receipt = await api.call<{ resultIds?:string[]; entityVersion?:string; status: string; operationId: string; entityId: string; epoch: string; revision: string }>(
      'sync/receipts/' + id + '?workspaceId=' + access.workspaceId)
    ensure(receipt.status === 'accepted' && receipt.operationId === id && receipt.entityId === d.targetId &&
      receipt.epoch === replica.epoch && BigInt(receipt.revision) <= BigInt(replica.revision))
    const slots=current.selection.planSlots?.[d.sourceId]
    if(slots){
      ensure(receipt.entityVersion==='1' && receipt.resultIds?.length===slots.length)
      for(const [index,slot] of slots.entries()){
        const row=replica.rows.get('due_slot/'+slot.id)?.value
        ensure(receipt.resultIds[index]===slot.id && row?.planId===d.targetId &&
          row.number===index+1 && row.total===slots.length)
        if(slot.paymentId) ensure(row.state==='paid' && row.paymentId===slot.paymentId &&
          replica.rows.get('entry/'+slot.paymentId)?.value?.kind==='expense')
      }
    }
  }
  await db.delete('jobs', key)
  return replica
}
