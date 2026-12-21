export type Writing = {
  id: string
  title: string
  body: string
  day: string | null
  tags: string[]
  checklist: { text: string; done: boolean }[]
  hidden: boolean
  trashedAt: string | null
}

export const writingLimit = 200
const retention = 30 * 24 * 60 * 60 * 1000
const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[47][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/

function text(value: unknown, limit: number, required = false): string {
  if (typeof value !== 'string' || value.length > limit || (required && !value.trim())) {
    throw Error('writing.invalid')
  }
  return value
}

function day(value: unknown): string | null {
  if (value === null) return null
  const date = text(value, 10)
  const parsed = Date.parse(date + 'T00:00:00Z')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed) ||
      new Date(parsed).toISOString().slice(0, 10) !== date) throw Error('writing.invalid')
  return date
}

export function validateWriting(value: unknown): Writing {
  if (!value || typeof value !== 'object') throw Error('writing.invalid')
  const row = value as Writing
  if (!idPattern.test(text(row.id, 36)) || !Array.isArray(row.tags) || row.tags.length > 10 ||
      !Array.isArray(row.checklist) || row.checklist.length > 20 || typeof row.hidden !== 'boolean') {
    throw Error('writing.invalid')
  }
  const trashedAt = row.trashedAt
  if (trashedAt !== null && (typeof trashedAt !== 'string' ||
      !Number.isFinite(Date.parse(trashedAt)) || new Date(trashedAt).toISOString() !== trashedAt)) {
    throw Error('writing.invalid')
  }
  return {
    id: row.id, title: text(row.title, 120, true), body: text(row.body, 4000), day: day(row.day),
    tags: row.tags.map(tag => text(tag, 30, true)),
    checklist: row.checklist.map(item => {
      if (!item || typeof item.done !== 'boolean') throw Error('writing.invalid')
      return {text: text(item.text, 200, true), done: item.done}
    }),
    hidden: row.hidden, trashedAt,
  }
}

export function retainedWriting(rows: Writing[], now = Date.now()) {
  return rows.filter(row => row.trashedAt === null || Date.parse(row.trashedAt) + retention > now)
}

export function validateWritingList(value: unknown, ids = new Set<string>()) {
  if (!Array.isArray(value) || value.length > writingLimit) throw Error('writing.invalid')
  return value.map(value => {
    const row = validateWriting(value)
    if (ids.has(row.id)) throw Error('writing.invalid')
    ids.add(row.id)
    return row
  })
}
