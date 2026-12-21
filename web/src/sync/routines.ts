import { uuid7 } from '../ids'
import { validDay, localDay } from '../planning/calendar'
import type { CloudData } from './cloud'
import type { PlanCommand } from './planning'

const dayMs = 86_400_000
export const routineZone = 'Asia/Tehran'
export const routineCommands = ['CreateHabit', 'CheckInHabit', 'StartFocus', 'PauseFocus', 'ResumeFocus', 'StopFocus']

type CloudHabit = {
  id: string; title: string; zone: string; anchor: string; ends: string; today: string;
  simpleDaily: boolean; done: boolean; missed?: number
}
type CloudFocus = {
  id: string; version: string; state: 'running' | 'paused' | 'stopped'; lastAt: number; activeMs: number
}

export function cloudRoutines(cloud: CloudData, now: number) {
  const rows = [...cloud.rows.values()]
  const days = new Map<string, Set<string>>()
  for (const {kind, action, value: v} of rows) {
    if (kind !== 'habit_log' || action !== 'upsert' || typeof v?.habitId !== 'string' ||
        typeof v.localDate !== 'string' || !validDay(v.localDate)) continue
    const checked = days.get(v.habitId) ?? new Set<string>()
    checked.add(v.localDate)
    days.set(v.habitId, checked)
  }
  const habits = rows.flatMap(({id, kind, action, value: v}): CloudHabit[] => {
    if (kind !== 'habit' || action !== 'upsert' || typeof v?.title !== 'string' ||
        typeof v.timeZone !== 'string' || typeof v.ruleId !== 'string') return []
    const rule = cloud.rows.get('recurrence/' + v.ruleId)
    const anchor = rule?.value?.anchorDate
    const ends = rule?.value?.endsOn
    if (rule?.action !== 'upsert' || typeof anchor !== 'string' || typeof ends !== 'string' ||
        !validDay(anchor) || !validDay(ends) || anchor > ends) return []
    let today: string
    try { today = localDay(new Date(now), v.timeZone) } catch { return [] }
    const checked = days.get(id) ?? new Set<string>()
    const simpleDaily = v.mode === 'daily' && rule.value?.frequency === 'daily' && rule.value.interval === 1
    const last = today <= ends ? Date.parse(today) - dayMs : Date.parse(ends)
    const total = Math.max(0, (last - Date.parse(anchor)) / dayMs + 1)
    const complete = [...checked].filter(day => day >= anchor && day <= ends && day < today).length
    return [{id, title: v.title, zone: v.timeZone, anchor, ends, today, simpleDaily,
      done: checked.has(today), missed: simpleDaily ? Math.max(0, total - complete) : undefined}]
  }).sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id))
  const focus = rows.flatMap(({id, version, kind, action, value: v}): CloudFocus[] => {
    if (kind !== 'focus_session' || action !== 'upsert' || !v ||
        v.state !== 'running' && v.state !== 'paused' && v.state !== 'stopped' ||
        !/^[1-9]\d*$/.test(version) || typeof v.lastAt !== 'string' ||
        typeof v.activeMilliseconds !== 'string' || !/^\d+$/.test(v.activeMilliseconds)) return []
    const lastAt = Date.parse(v.lastAt)
    const activeMs = Number(v.activeMilliseconds)
    return Number.isFinite(lastAt) && Number.isSafeInteger(activeMs) ?
      [{id, version, state: v.state, lastAt, activeMs}] : []
  }).sort((a, b) => b.lastAt - a.lastAt || a.id.localeCompare(b.id))
  return {habits, focus: focus.find(row => row.state !== 'stopped') ?? focus[0]}
}

export function createCloudHabit(title: string, now: number): PlanCommand {
  const anchorDate = localDay(new Date(now), routineZone)
  const endsOn = new Date(Date.parse(anchorDate) + 365 * dayMs).toISOString().slice(0, 10)
  if (!title.trim() || title.trim().length > 120 || !validDay(endsOn)) throw Error('habit.input')
  return {operationId: uuid7(), entityId: uuid7(), baseVersion: null, type: 'CreateHabit',
    payload: {title: title.trim(), mode: 'daily', timeZone: routineZone, anchorDate, endsOn,
      frequency: 'daily', interval: 1, calendar: 'persian', monthPolicy: 'clamp'}}
}

export function checkCloudHabit(habit: CloudHabit, now: number): PlanCommand {
  const localDate = localDay(new Date(now), habit.zone)
  if (!habit.simpleDaily || habit.done || localDate !== habit.today ||
      localDate < habit.anchor || localDate > habit.ends) throw Error('habit.slot')
  return {operationId: uuid7(), entityId: uuid7(), baseVersion: null, type: 'CheckInHabit',
    payload: {habitId: habit.id, localDate, occurredAt: new Date(now).toISOString()}}
}

export function focusCommand(type: string, focus: CloudFocus | undefined, now: number): PlanCommand {
  const start = type === 'StartFocus'
  if (start ? !!focus && focus.state !== 'stopped'
    : !focus || focus.state === 'stopped' ||
      !(type === 'StopFocus' || type === 'PauseFocus' && focus.state === 'running' ||
        type === 'ResumeFocus' && focus.state === 'paused')) throw Error('focus.transition')
  return {operationId: uuid7(), entityId: start ? uuid7() : focus!.id, type,
    baseVersion: start ? null : focus!.version, payload: {at: new Date(Math.max(now, focus?.lastAt ?? 0)).toISOString()}}
}
