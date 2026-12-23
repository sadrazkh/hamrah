import { validDay } from '../planning/calendar'
// Pure W09 planning. The caller retains guest data and supplies a fresh snapshot at each step.
type Policy = 'allow' | 'warn' | 'block'
type Command = { operationId: string; entityId: string; baseVersion: null } & (
  | { type: 'CreateTask'; payload: {
      title: string; dueDate?: string; dueTime?: string; timeZone?: string; reminderMinutes?: number
    } }
  | { type: 'CreateAccount'; payload: {
      name: string; kind: 'cash' | 'bank' | 'income' | 'expense'; currency: 'IRR'
      openingAmount?: string; openingDate?: string; unknownPolicy?: Policy; negativePolicy?: Policy
    } }
  | { type: 'ImportDuePlan'; payload: {
      kind: 'installment' | 'check' | 'rent'; title: string; amount: string; currency:'IRR'; slots:string; calendar?:'persian'
    } }
  | { type: 'RecordExpense' | 'RecordIncome'; payload: {
      amount: string; accountId: string; categoryId: string; currency: 'IRR'
      occurredAt: string; timeZone: string; description?: string
    } }
)

export type Source = { command: Command; version: string }
export type Context = {
  ownerId: string; workspaceId: string; epoch: string; revision: string; sourceSpaceId: string
}
type Mapping = {
  sourceId: string; targetId: string; targetVersion: string
  classification: 'new' | 'possibleDuplicate' | 'blocked' | 'conflict' | 'changedInterpretation'
}
export type Plan = {
  importId: string; reviewDigest: string; expiresAt: string; revision: string; items: Mapping[]
}
export type Status = {
  importId: string; nextPart: string; mappings: Mapping[]
  state: 'preview' | 'approved' | 'staged' | 'completed' | 'reviewRequired' | 'expired' | 'cancelled'
}
type Action = 'create' | 'skip' | 'link'
type Mode = 'transfer' | 'merge'

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('guest.review_required')
}

const uuid = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[47][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)

// The guest DTO subset uses ordinal UTF-16 keys, string money/counters and int32 settings.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>
    return '{' + Object.keys(obj).sort().map(k => canonical(k) + ':' + canonical(obj[k])).join(',') + '}'
  }
  check(value === null || typeof value === 'boolean' ||
    (typeof value === 'string' && !/[\ud800-\udfff]/u.test(value)) ||
    (typeof value === 'number' && (value | 0) === value))
  return JSON.stringify(value)
}

export async function digest(value: unknown) {
  const bytes = new TextEncoder().encode(canonical(value))
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('')
}

function kind(command: Command) {
  // Never forward unrelated local metadata attached to an otherwise typed command.
  check(Object.keys(command).every(k => ['operationId', 'entityId', 'type', 'baseVersion', 'payload'].includes(k)))
  function only(...names: string[]) {
    check(Object.entries(command.payload).every(([k, v]) =>
      names.includes(k) && (k === 'reminderMinutes' ? Number.isInteger(v) : typeof v === 'string')))
  }
  switch (command.type) {
    case 'CreateTask':
      only('title', 'dueDate', 'dueTime', 'timeZone', 'reminderMinutes')
      return 'task'
    case 'CreateAccount':
      only('name', 'kind', 'currency', 'openingAmount', 'openingDate', 'unknownPolicy', 'negativePolicy')
      if (['cash', 'bank'].includes(command.payload.kind)) return 'ledger_account'
      check(['expense', 'income'].includes(command.payload.kind))
      return 'category'
    case 'ImportDuePlan': {
      only('kind','title','amount','currency','slots','calendar')
      // Gregorian stays implicit, so released plans keep their digests.
      check(!('calendar' in command.payload) || command.payload.calendar==='persian')
      const slots=command.payload.slots.split(',')
      check(slots.length<=120 && slots.every(line=>{
        const [id,day,state,payment,...rest]=line.split(':')
        return uuid(id) && validDay(day) && !rest.length &&
          (state==='paid' ? uuid(payment) : (state==='open'||state==='cancelled') && payment===undefined)
      }))
      return 'due_plan'
    }
    case 'RecordIncome':
    case 'RecordExpense':
      only('amount', 'accountId', 'categoryId', 'currency', 'occurredAt', 'timeZone', 'description')
      return 'entry'
    default: throw new Error('guest.review_required')
  }
}

// Send only preview to /guest/preview. Owner ID, revision and retry keys stay local.
export async function prepareTransfer(context: Context, sources: readonly Source[]) {
  const { ownerId, workspaceId, epoch, revision, sourceSpaceId } = context
  check([ownerId, workspaceId, epoch, sourceSpaceId].every(uuid) && sourceSpaceId !== workspaceId)
  check(/^(0|[1-9]\d{0,18})$/.test(revision) && BigInt(revision) <= 9223372036854775807n)
  check(sources.length > 0 && sources.length <= 250)
  const operationIds = sources.map(s => s.command.operationId)
  check(operationIds.every(uuid) && new Set(operationIds).size === sources.length)
  const items = await Promise.all(sources.map(async ({ command, version }) => {
    const { type, entityId: sourceId, baseVersion, payload } = command
    check(uuid(sourceId) && baseVersion === null)
    check(/^[1-9]\d{0,18}$/.test(version) && BigInt(version) <= 9223372036854775807n)
    return { sourceId, kind: kind(command), version, digest: await digest({ type, baseVersion, payload }) }
  }))
  check(new Set(items.map(i => i.sourceId)).size === items.length)
  const source = { sourceSpaceId, items, includePrivate: false }
  const preview = { workspaceId, epoch, ...source, sourceDigest: await digest(source) }
  return { ownerId, revision, operationIds, preview }
}

type Prepared = Awaited<ReturnType<typeof prepareTransfer>>

// Explicit actions keyed by source ID. A changed mapping or missing decision requires review.
export async function approveTransfer(prepared: Prepared, plan: Plan, mode: Mode,
  actions: ReadonlyMap<string, Action>, context: Context, sources: readonly Source[], now = Date.now()) {
  const snapshot = structuredClone({ prepared, plan, sources })
  const { importId, reviewDigest, expiresAt, revision, items } = snapshot.plan
  const { preview } = snapshot.prepared
  const choices = new Map(actions)
  check(canonical(await prepareTransfer(context, snapshot.sources)) === canonical(snapshot.prepared))
  check(uuid(importId) && /^[a-f0-9]{64}$/.test(reviewDigest) && Date.parse(expiresAt) > now)
  check(revision === snapshot.prepared.revision && (mode === 'merge' || mode === 'transfer' && revision === '0'))
  check(items.length === preview.items.length && choices.size === items.length)
  const available = new Map<string, string>()
  const decisions = items.map(({ sourceId, targetId, classification, targetVersion }, i) => {
    const action = choices.get(sourceId)
    check(sourceId === preview.items[i].sourceId && uuid(targetId) && action)
    check(action === 'create' && classification === 'new' ||
      mode === 'merge' && (action === 'skip' || action === 'link' && classification === 'possibleDuplicate'))
    // S07 preserves selected source identifiers, including account and category references.
    if (action !== 'skip') {
      check(targetId === sourceId && targetVersion === (action === 'create' ? '0' : '1'))
      const { command } = snapshot.sources[i]
      if (action === 'create' && (command.type === 'RecordExpense' || command.type === 'RecordIncome')) {
        check(available.get(command.payload.accountId) === 'ledger_account')
        check(available.get(command.payload.categoryId) === 'category')
      }
      if (command.type==='ImportDuePlan') {
        for(const slot of command.payload.slots.split(',')){
          const payment=slot.split(':')[3]
          if(payment) check(available.get(payment)==='RecordExpense')
        }
      }
      available.set(sourceId, command.type==='RecordExpense' ? command.type : preview.items[i].kind)
    }
    return { sourceId, targetId, action }
  })
  const approval = { importId, reviewDigest, sourceDigest: preview.sourceDigest, mode, decisions }
  return { prepared: snapshot.prepared, plan: snapshot.plan, approval }
}

type Approved = Awaited<ReturnType<typeof approveTransfer>>

// After interruption, supply authoritative GET status. No local counter can advance the upload.
export async function nextChunk(session: Approved, status: Status, context: Context,
  sources: readonly Source[], now = Date.now()) {
  const { prepared, plan, approval } = structuredClone(session)
  const { state, nextPart, importId, mappings } = status
  check(importId === plan.importId && canonical(mappings) === canonical(plan.items))
  check(context.ownerId === prepared.ownerId && context.workspaceId === prepared.preview.workspaceId &&
    context.epoch === prepared.preview.epoch && context.sourceSpaceId === prepared.preview.sourceSpaceId)
  if (state === 'completed') return null
  const part = Number(nextPart)
  check(Number.isInteger(part) && String(part) === nextPart &&
    (state === 'approved' && part === 0 || state === 'staged' && part > 0))
  const current = structuredClone(sources)
  const actions = new Map(approval.decisions.map(d => [d.sourceId, d.action]))
  const verified = await approveTransfer(prepared, plan, approval.mode, actions, context, current, now)
  check(canonical(verified.approval) === canonical(approval))
  const selected = current.filter(s => actions.get(s.command.entityId) === 'create')
  const size=prepared.preview.items.some(i=>i.kind==='due_plan')?10:25
  const items = selected.slice(part * size, (part + 1) * size)
    .map(({ command }) => ({ sourceId: command.entityId, command }))
  check(items.length > 0)
  return { importId, reviewDigest: plan.reviewDigest, part: nextPart, final: (part + 1) * size >= selected.length, items }
}
