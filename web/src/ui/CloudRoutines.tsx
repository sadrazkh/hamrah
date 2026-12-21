import { useEffect, useMemo, useState } from 'react'
import { checkCloudHabit, cloudRoutines, createCloudHabit, focusCommand } from '../sync/routines'
import type { CloudData } from '../sync/cloud'
import type { PlanCommand } from '../sync/planning'
import type { Send } from './CloudPlanning'

type Props = {
  cloud: CloudData; t: (fa: string, en: string) => string; commands: readonly string[]
  disabled?: boolean; send?: Send
}

export function CloudRoutines({cloud, t, commands, disabled, send}: Props) {
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [now, setNow] = useState(Date.now)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!open) return
    const tick = () => setNow(Date.now())
    tick()
    const timer = window.setInterval(tick, 1000)
    window.addEventListener('focus', tick)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', tick) }
  }, [open])
  const minute = Math.floor(now / 60_000) * 60_000
  const {habits, focus} = useMemo(() => cloudRoutines(cloud, minute), [cloud, minute])
  const state = focus?.state
  const ms = (focus?.activeMs ?? 0) + (focus?.state === 'running' ? Math.max(0, now - focus.lastAt) : 0)
  const seconds = Math.floor(ms / 1000)
  const elapsed = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(part => String(part).padStart(2, '0')).join(':')
  const enabled = (type: string) => !!send && !disabled && commands.includes(type)
  function submit(make: () => PlanCommand, success: () => void = () => {}) {
    setFailed(false)
    try { send?.(make(), success) }
    catch { setFailed(true) }
  }
  const focusButtons = [
    {show: !state || state === 'stopped', name: 'start', type: 'StartFocus', label: t('شروع تمرکز', 'Start focus')},
    {show: state === 'running', name: 'pause', type: 'PauseFocus', label: t('مکث تمرکز', 'Pause focus')},
    {show: state === 'paused', name: 'resume', type: 'ResumeFocus', label: t('ادامهٔ تمرکز', 'Resume focus')},
    {show: state === 'running' || state === 'paused', name: 'stop', type: 'StopFocus', label: t('پایان تمرکز', 'Stop focus')},
  ]
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary data-testid="cloud-routines">{t('عادت‌ها و تمرکز ابری', 'Cloud habits and focus')}</summary>
    {!send && <p>{t('آخرین وضعیت ذخیره‌شدهٔ حساب. برای تغییرات به اینترنت وصل شوید.',
      'Last saved account state. Reconnect to make changes.')}</p>}
    {send && commands.includes('CreateHabit') && <form className="fields" onSubmit={event => {
      event.preventDefault()
      if (enabled('CreateHabit') && title.trim()) submit(() => createCloudHabit(title, Date.now()), () => setTitle(''))
    }}>
      <label>{t('عنوان عادت روزانهٔ ابری', 'Daily cloud habit title')}
        <input data-testid="cloud-habit-title" value={title} onChange={event => setTitle(event.target.value)} maxLength={120}/>
      </label>
      <button data-testid="cloud-habit-create" disabled={!enabled('CreateHabit') || !title.trim()}>
        {t('افزودن عادت ابری', 'Add cloud habit')}
      </button>
    </form>}
    {habits.map(habit => <div data-testid="cloud-habit-row" key={habit.id}>
      <bdi>{habit.title}</bdi>
      {habit.missed !== undefined && <p>{t('روزهای جاافتاده', 'Missed days')} · {habit.missed}</p>}
      {habit.simpleDaily && <button type="button" data-testid="cloud-habit-checkin"
        disabled={!enabled('CheckInHabit') || habit.done || habit.today < habit.anchor || habit.today > habit.ends}
        onClick={() => submit(() => checkCloudHabit(habit, Date.now()))}>
        {habit.done ? t('امروز ثبت شد', 'Checked in today') : t('ثبت امروز', 'Check in today')}
      </button>}
    </div>)}
    <h3>{t('زمان تمرکز ابری', 'Cloud focus time')}</h3>
    <p>{state === 'running' ? t('در حال اجرا', 'Running') : state === 'paused' ? t('در مکث', 'Paused')
      : state === 'stopped' ? t('پایان‌یافته', 'Stopped') : t('هنوز شروع نشده', 'Idle')}</p>
    <output dir="ltr" data-testid="cloud-focus-state" data-state={state ?? 'idle'}>{elapsed}</output>
    {focusButtons.filter(button => button.show && commands.includes(button.type)).map(button =>
      <button type="button" key={button.name} data-testid={'cloud-focus-' + button.name}
        disabled={!enabled(button.type)} onClick={() => submit(() => focusCommand(button.type, focus, Date.now()))}>
        {button.label}
      </button>)}
    {failed && <p role="alert">{t('اطلاعات تغییر کرد. تازه‌سازی و دوباره بررسی کنید.',
      'Details changed. Refresh and review the current state.')}</p>}
  </details>
}
