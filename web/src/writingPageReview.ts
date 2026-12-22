export type Head = { title: string; body: string; day: string | null; tags: string[]; hidden: boolean }
type ChecklistItem = { itemId: string; version: string; text: string; done: boolean }
export type WritingRecord = { id: string; version: string } & (
  | { state: 'active'; deletedAt: null; heads: Head[]; items: ChecklistItem[] }
  | { state: 'trashed' | 'purged'; deletedAt: string; heads: null; items: null }
)
type Reply = { status: 200; body: unknown } | { status: 409 }
type Reason = 'capability' | 'epoch' | 'revision' | 'cursor' | 'page'

type Review =
  | { status: 'pending'; after: string | null; revision: string | null; receive: (reply: Reply) => Review }
  | { status: 'ready'; epoch: string; revision: string; items: readonly WritingRecord[] }
  | { status: 'restart' }
  | { status: 'rejected'; reason: Reason }

const writingCommands = [
  'writing.create', 'writing.edit', 'writing.resolve', 'writing.check',
  'writing.trash', 'writing.restore', 'writing.purge',
]
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const datePattern = /^\d{4}-\d{2}-\d{2}$/
const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function fields(value: unknown, keys: string[]): value is Record<string, unknown> {
  return object(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
}

function identifier(value: unknown): string | undefined {
  return typeof value === 'string' && value.length === 36 && uuid.test(value) ? value.toLowerCase() : undefined
}

function counter(value: unknown): value is string {
  return typeof value === 'string' && /^(?:0|[1-9][0-9]{0,18})$(?![\s\S])/.test(value) &&
    BigInt(value) <= 9223372036854775807n
}

function civilDate(value: unknown): value is string {
  if (typeof value !== 'string' || value.length !== 10 || !datePattern.test(value) || value.startsWith('0000')) return false
  const date = new Date(value + 'T00:00:00Z')
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value
}

function validText(value: unknown, limit: number, allowEmpty = false): value is string {
  return typeof value === 'string' && value.length <= limit && !value.includes('\0') &&
    (allowEmpty || /\P{White_Space}/u.test(value))
}

function parseHead(value: unknown): Head | undefined {
  if (!fields(value, ['title', 'body', 'day', 'tags', 'hidden'])) return
  const { title, body, day, tags, hidden } = value
  if (!validText(title, 120) || !validText(body, 4000, true) || (day !== null && !civilDate(day)) ||
      !Array.isArray(tags) || tags.length > 10 || typeof hidden !== 'boolean') return
  const cleanTags: string[] = []
  for (const tag of tags) {
    if (!validText(tag, 30)) return
    cleanTags.push(tag)
  }
  return { title, body, day, tags: cleanTags, hidden }
}

function parseChecklist(items: unknown): ChecklistItem[] | undefined {
  if (!Array.isArray(items) || items.length > 20) return
  const ids = new Set<string>()
  const parsed: ChecklistItem[] = []
  for (const item of items) {
    if (!fields(item, ['itemId', 'version', 'text', 'done'])) return
    const itemId = identifier(item.itemId)
    const { version, text, done } = item
    if (!itemId || ids.has(itemId) || !counter(version) || version === '0' || !validText(text, 200) || typeof done !== 'boolean') return
    ids.add(itemId)
    parsed.push({ itemId, version, text, done })
  }
  return parsed
}

function parseRecord(value: unknown): WritingRecord | undefined {
  if (!fields(value, ['id', 'version', 'state', 'deletedAt', 'heads', 'items'])) return
  const id = identifier(value.id)
  const { version, state, deletedAt } = value
  if (!id || !counter(version) || version === '0') return
  if (state === 'active') {
    if (deletedAt !== null || !Array.isArray(value.heads) || value.heads.length < 1 || value.heads.length > 16) return
    const heads: Head[] = []
    for (const entry of value.heads) {
      const head = parseHead(entry)
      if (!head) return
      heads.push(head)
    }
    const items = parseChecklist(value.items)
    if (!items) return
    return { id, version, state, deletedAt, heads, items }
  }
  if ((state !== 'trashed' && state !== 'purged') || value.heads !== null || value.items !== null ||
      typeof deletedAt !== 'string' || !timestamp.test(deletedAt) || !civilDate(deletedAt.slice(0, 10)) ||
      !Number.isFinite(Date.parse(deletedAt))) return
  return { id, version, state, deletedAt, heads: null, items: null }
}

function reject(reason: Reason): Review {
  return { status: 'rejected', reason }
}

type StagedPage = { items: WritingRecord[]; previous: StagedPage | null }

function pending(epoch: string, previous: StagedPage | null, after: string | null, revision: string | null): Review {
  return { status: 'pending', after, revision, receive: reply => {
    if (reply.status === 409) return { status: 'restart' }
    const { body } = reply
    if (!fields(body, ['epoch', 'revision', 'items', 'nextAfter'])) return reject('page')
    if (identifier(body.epoch) !== epoch) return reject('epoch')
    if (!counter(body.revision) || (revision !== null && body.revision !== revision)) return reject('revision')
    if (!Array.isArray(body.items) || body.items.length > 10) return reject('page')
    if (after !== null && body.items.length === 0) return reject('cursor')

    // PostgreSQL serves ascending UUIDs after the cursor. Strict advancement rules out duplicate rows and loops.
    const records: WritingRecord[] = []
    let last = after
    for (const candidate of body.items) {
      const item = parseRecord(candidate)
      if (!item) return reject('page')
      if (last !== null && item.id <= last) return reject('cursor')
      records.push(item)
      last = item.id
    }
    if (body.nextAfter === null) {
      const pages = [records]
      for (let staged = previous; staged; staged = staged.previous) pages.push(staged.items)
      return { status: 'ready', epoch, revision: body.revision, items: pages.reverse().flat() }
    }
    const next = identifier(body.nextAfter)
    if (!next || records.length === 0 || next !== last) return reject('cursor')
    return pending(epoch, { items: records, previous }, next, body.revision)
  } }
}

/** Stage replies in closure-owned memory. A caller can only read records from a completed review. */
export function startWritingPageReview(capabilities: unknown, expectedEpoch: unknown): Review {
  if (!object(capabilities) || capabilities.writingVersion !== 1) return reject('capability')
  const commands = capabilities.supportedCommands
  if (!Array.isArray(commands) || !writingCommands.every(command => commands.includes(command))) return reject('capability')
  const epoch = identifier(expectedEpoch)
  if (!epoch) return reject('epoch')
  return pending(epoch, null, null, null)
}
