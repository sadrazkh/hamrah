import { validateProjects, type GuestProject } from './guest-projects'
import type { Space } from '../confirmation/decision'
import { effective, money, type Entry, type Account } from '../finance/money'
import { validTask, type Task } from '../planning/calendar'
import { retainedWriting, validateWritingList, type Writing } from './writing'
import { checkpoint, validateRoutines, type Routines } from './routines'

import type { ArchivedDue } from '../finance/dues'

export function backupDues(space: Space): ArchivedDue[] | undefined {
  const rows = [...(space.dues ?? []).map(d => ({...d, state:'open' as const})), ...(space.closedDues ?? [])]
  return rows.length ? rows : undefined
}

export type Backup = {
  projects?: GuestProject[]
  dues?: ArchivedDue[]
  id: string
  savedAt: string
  accounts: Space['accounts']
  tasks: Task[]
  entries: Entry[]
  writings?: Writing[]
  routines?: Routines
}

export const fileLimit = 8 * 1024 * 1024
const encoder = new TextEncoder()
// Each version needs a newer reader than the one before it. An older app refuses an unknown header.
const formats = ['HMRB1', 'HMRB2', 'HMRB3', 'HMRB4', 'HMRB5', 'HMRB6', 'HMRB7']

function expect(condition: unknown): asserts condition {
  if (!condition) throw Error('backup.invalid')
}
function string(v: unknown): v is string { return typeof v === 'string' }
function timestamp(v: unknown) {
  return string(v) && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,9})?Z$/.test(v) &&
    Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0,19) === v.slice(0,19)
}
function account(a: Account): Account {
  const policies = ['warn', 'allow', 'block']
  expect((a.opening === null || a.opening === '0') && policies.includes(a.unknown) && policies.includes(a.negative))
  return { opening: a.opening, unknown: a.unknown, negative: a.negative }
}

const differs = (e: Entry, p: Entry) =>
  e.title !== p.title || e.businessDate !== p.businessDate || e.category !== p.category || e.wallet !== p.wallet
/** A replacement that changes more than the amount, or a deleted record. Earlier readers refuse both. */
function hasRevisedRecord({entries}: Backup) {
  const byId = new Map(entries.map(e => [e.id, e]))
  return entries.some(e => e.kind === 'replacement' && differs(e, byId.get(e.previous!)!)) ||
    effective(entries).length < entries.filter(e => e.kind === 'purchase').length
}

// Project fields explicitly. Never serialize browser credentials, sessions, pending work or raw drafts.
export function validateBackup(input: Backup): Backup {
  const ids = new Set<string>()
  const checkId = (id: string) => {
    expect(string(id) && /^[a-f0-9]{8}-[a-f0-9]{4}-[47][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id) && !ids.has(id))
    ids.add(id)
  }
  checkId(input.id)
  expect(timestamp(input.savedAt) && Array.isArray(input.tasks) && Array.isArray(input.entries))
  expect(input.tasks.length + input.entries.length <= 10000)
  const accounts = { wallet: account(input.accounts.wallet), bank: account(input.accounts.bank) }
  const tasks = input.tasks.map(({id, title, dueDate, dueTime, done}) => {
    checkId(id)
    const task = { id, title, dueDate, dueTime, done }
    expect(string(title) && title.length <= 4000 && string(dueDate) && string(dueTime) && typeof done === 'boolean' && validTask(task))
    return task
  })
  const byId = new Map<string, Entry>(), pairs = new Map<string, Set<string>>()
  const entries = input.entries.map(e => {
    checkId(e.id)
    const {id, title, wallet, category, irr, businessDate, kind, previous, createdAt, capturedAt, root, version, income} = e
    expect(string(title) && title.trim() && title.length <= 4000 && ['wallet','bank'].includes(wallet) &&
      ['food','transport','other'].includes(category) && string(businessDate) &&
      validTask({id, title, dueDate: businessDate, dueTime: '', done:false}))
    expect(timestamp(createdAt) && (capturedAt == null || timestamp(capturedAt)) &&
      Number.isSafeInteger(version) && version > 0 && version <= 10000)
    expect(string(irr) && /^[1-9]\d{0,18}$/.test(irr) && 'irr' in money(irr, 'rial'))
    expect(income === undefined || income === true && category === 'other')
    if (kind === 'purchase') expect(previous == null && root === id && version === 1)
    else {
      expect((kind === 'reversal' || kind === 'replacement') && string(previous) && previous.length > 0)
      const siblings = pairs.get(previous) ?? new Set<string>()
      expect(!siblings.has(kind))
      siblings.add(kind)
      pairs.set(previous, siblings)
    }
    const row: Entry = {id, title, wallet, category, irr, businessDate, kind, previous: previous ?? undefined,
      createdAt, capturedAt: capturedAt ?? undefined, root, version, suggestion: null,
      ...(income && {income})}
    byId.set(id, row)
    return row
  })
  for (const e of entries) if (e.previous) {
    const p = byId.get(e.previous)
    // A correction adds a reversal and a replacement. Deleting adds the reversal alone and ends the chain.
    expect(p && p.kind !== 'reversal' && pairs.get(p.id)?.has('reversal') &&
      e.version === p.version + 1 && e.root === p.root && e.income === p.income && e.capturedAt === p.capturedAt &&
      (e.kind !== 'reversal' || p.irr === e.irr && !differs(e, p)))
  }
  const writings = input.writings === undefined ? undefined : retainedWriting(validateWritingList(input.writings, ids))
  const routines = input.routines === undefined ? undefined : validateRoutines(input.routines, ids)
  const live = new Set(effective(entries).map(e => e.root))
  const plans = new Map<string, ArchivedDue[]>()
  const payments = new Set<string>()
  if (input.dues !== undefined) expect(Array.isArray(input.dues) && input.dues.length > 0 && input.dues.length <= 10000)
  const dues = input.dues?.map((row): ArchivedDue => {
    const {id,planId,type,title,day,count,number,irr,state,paymentId} = row
    checkId(id)
    if (!plans.has(planId)) { checkId(planId); plans.set(planId, []) }
    const group = plans.get(planId)!
    expect(['installment','check','rent'].includes(type) && string(title) && title.trim() && title.length <= 100 &&
      string(irr) && /^[1-9]\d{0,18}$/.test(irr) && 'irr' in money(irr, 'rial') &&
      string(day) && day >= '1900-01-01' && day <= '2200-12-31' && timestamp(day + 'T00:00:00Z') &&
      Number.isInteger(count) && count >= 1 && count <= 120 && (type !== 'check' || count === 1) &&
      Number.isInteger(number) && number >= 1 && number <= count)
    expect(group.every(d => d.type === type && d.title === title && d.irr === irr && d.count === count &&
      (d.number < number ? d.day < day : d.number > number && d.day > day)))
    group.push(row)
    const slot = {id,planId,type,title,day,count,number,irr}
    if (state === 'paid') {
      const purchase = byId.get(paymentId)
      expect(purchase?.kind === 'purchase' && !purchase.income && purchase.category === 'other' && purchase.title === title &&
        purchase.irr === irr && live.has(paymentId) && !payments.has(paymentId))
      payments.add(paymentId)
      return {...slot,state,paymentId}
    }
    expect((state === 'open' || state === 'cancelled') && !('paymentId' in row))
    return {...slot,state}
  })
  const projects = input.projects === undefined ? undefined :
    validateProjects(input.projects, new Set(tasks.map(task => task.id)), checkId)
  return {...(projects ? {projects} : {}), ...(dues ? {dues} : {}), id: input.id, savedAt: input.savedAt, accounts, tasks, entries, ...(writings?.length ? {writings} : {}),
    ...(routines && (routines.habits.length || routines.focus) ? {routines} : {})}
}

export async function backupKey(secret: string) {
  expect(secret.trim().length >= 12 && secret.length <= 256 && !/[\uD800-\uDFFF]/u.test(secret))
  return crypto.subtle.importKey('raw', encoder.encode(secret), 'PBKDF2', false, ['deriveKey'])
}
async function derive(secret: string | CryptoKey, header: Uint8Array<ArrayBuffer>) {
  const material = typeof secret === 'string' ? await backupKey(secret) : secret
  return crypto.subtle.deriveKey({name:'PBKDF2', salt:header.slice(5,21), iterations:600000, hash:'SHA-256'},
    material, {name:'AES-GCM', length:256}, false, ['encrypt','decrypt'])
}
const hasIncome = (input: Backup) => input.entries.some(e => e.income)
export async function seal(input: Backup, secret: string | CryptoKey) {
  const clean = validateBackup(input)
  if (clean.routines) clean.routines = checkpoint(clean.routines, Date.parse(clean.savedAt))
  const plain = encoder.encode(JSON.stringify(clean))
  expect(plain.length + 49 <= fileLimit)
  const header = crypto.getRandomValues(new Uint8Array(33))
  const format = hasRevisedRecord(clean) ? 7 : hasIncome(clean) ? 6 : clean.projects ? 5 : clean.dues ? 4 :
    clean.routines ? 3 : clean.writings?.length ? 2 : 1
  header.set(encoder.encode(formats[format - 1]))
  const key = await derive(secret, header)
  const data = await crypto.subtle.encrypt({name:'AES-GCM', iv:header.slice(21), additionalData:header}, key, plain)
  const file = new Uint8Array(header.length + data.byteLength)
  file.set(header)
  file.set(new Uint8Array(data), header.length)
  return file
}
export async function unseal(file: Uint8Array, secret: string) {
  const format = formats.indexOf(new TextDecoder().decode(file.subarray(0,5))) + 1
  expect(file.length > 49 && file.length <= fileLimit && format > 0)
  const header = new Uint8Array(file.subarray(0,33))
  const key = await derive(secret, header)
  const data = await crypto.subtle.decrypt({name:'AES-GCM', iv:header.slice(21), additionalData:header},
    key, new Uint8Array(file.subarray(33)))
  const payload = JSON.parse(new TextDecoder('utf-8', { fatal:true }).decode(data)) as Backup
  if (format < 6) {
    expect((format === 5) === (payload.projects !== undefined))
    expect(format > 4 || (format === 4) === (payload.dues !== undefined))
    expect(format > 3 || (format === 3) === (payload.routines !== undefined))
    expect(format > 2 || (format === 2 ? Array.isArray(payload.writings) && payload.writings.length > 0 : payload.writings === undefined))
  }
  const clean = validateBackup(payload)
  expect((format === 7) === hasRevisedRecord(clean))
  expect(format === 7 || (format === 6) === hasIncome(clean))
  expect(format !== 3 || !!clean.routines)
  expect(clean.routines?.focus?.state !== 'running')
  return clean
}
