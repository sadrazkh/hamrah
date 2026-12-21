import { localDay, validDay } from '../planning/calendar'

export type Habit = { id: string; title: string; anchorDate: string; hidden: boolean; days: string[] }
export type Focus = { state: 'running' | 'paused' | 'stopped'; lastAt: number; activeMs: number }
export type Routines = { habits: Habit[]; focus: Focus | null }
export type FocusAction = 'start' | 'pause' | 'resume' | 'stop'
export const emptyRoutines: Routines = { habits: [], focus: null }
export const habitLimit = 100
export const checkInLimit = 3660
const id = /^[a-f0-9]{8}-[a-f0-9]{4}-[47][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/

export function tehranDay(now: number) {
  return localDay(new Date(now), 'Asia/Tehran')
}

export function elapsed(focus: Focus, now: number) {
  return focus.activeMs + (focus.state === 'running' ? Math.max(0, now - focus.lastAt) : 0)
}

export function transition(focus: Focus | null, action: FocusAction, now: number): Focus {
  if (!Number.isSafeInteger(now) || now < 0) throw Error('focus.clock')
  if (action === 'start' && (!focus || focus.state === 'stopped')) {
    return { state: 'running', lastAt: Math.max(focus?.lastAt ?? 0, now), activeMs: 0 }
  }
  if (!focus || focus.state === 'stopped' ||
      action === 'start' || action === 'pause' && focus.state !== 'running' ||
      action === 'resume' && focus.state !== 'paused') throw Error('focus.transition')
  return {
    state: action === 'pause' ? 'paused' : action === 'resume' ? 'running' : 'stopped',
    lastAt: Math.max(focus.lastAt, now),
    activeMs: elapsed(focus, now),
  }
}

export function checkIn(habit: Habit, day: string) {
  if (habit.hidden || !validDay(day) || day < habit.anchorDate) throw Error('habit.day')
  if (habit.days.includes(day)) return habit
  if (habit.days.length >= checkInLimit) throw Error('habit.limit')
  return { ...habit, days: [...habit.days, day].sort() }
}

export function missed(habit: Habit, today: string) {
  const days = (Date.parse(today) - Date.parse(habit.anchorDate)) / 86_400_000
  const done = habit.days.filter(day => day < today).length
  return Math.max(0, days - done)
}

export function validateRoutines(value: unknown, ids = new Set<string>()): Routines {
  if (!value || typeof value !== 'object') throw Error('routines.invalid')
  const row = value as Routines
  if (!Array.isArray(row.habits) || row.habits.length > habitLimit) throw Error('routines.invalid')
  const habits = row.habits.map(h => {
    if (!h || typeof h.id !== 'string' || !id.test(h.id) || ids.has(h.id) ||
        typeof h.title !== 'string' || !h.title.trim() || h.title.length > 120 || !validDay(h.anchorDate) ||
        typeof h.hidden !== 'boolean' || !Array.isArray(h.days) || h.days.length > checkInLimit ||
        !h.days.every((d: string, i: number) => validDay(d) && d >= h.anchorDate && (!i || h.days[i - 1] < d)))
      throw Error('routines.invalid')
    ids.add(h.id)
    return { id: h.id, title: h.title, anchorDate: h.anchorDate, hidden: h.hidden, days: [...h.days] }
  })
  const focus = row.focus
  if (focus === null) return { habits, focus }
  if (!focus || !['running', 'paused', 'stopped'].includes(focus.state) ||
      !Number.isSafeInteger(focus.lastAt) || focus.lastAt < 0 ||
      !Number.isSafeInteger(focus.activeMs) || focus.activeMs < 0 || focus.activeMs > focus.lastAt)
    throw Error('routines.invalid')
  return { habits, focus: { state: focus.state, lastAt: focus.lastAt, activeMs: focus.activeMs } }
}

export function checkpoint(rows: Routines, now: number): Routines {
  const focus = rows.focus?.state === 'running' ? transition(rows.focus, 'pause', now) : rows.focus
  return { habits: rows.habits, focus }
}
