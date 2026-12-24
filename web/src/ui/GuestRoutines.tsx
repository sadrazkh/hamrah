import { useEffect, useRef, useState } from 'react'
import type { Space } from '../confirmation/decision'
import { uuid7 } from '../ids'
import { checkIn, checkInLimit, elapsed, emptyRoutines, habitLimit, missed, tehranDay, transition,
  type FocusAction, type Routines } from '../storage/routines'

type Props = {
  space: Space
  t: (fa: string, en: string) => string
  save: (next: Routines) => Promise<void>
}

export function GuestRoutines({ space, t, save }: Props) {
  const { habits, focus } = space.routines ?? emptyRoutines
  const [title, setTitle] = useState('')
  const [hidden, setHidden] = useState(false)
  const [now, clock] = useState(Date.now)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(false)
  const pending = useRef(false)
  useEffect(() => {
    if (!open) return
    const update = () => clock(Date.now())
    update()
    const timer = window.setInterval(update, 1000)
    window.addEventListener('focus', update)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', update) }
  }, [open])
  async function change(next: () => Routines, done = () => {}) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setFailed(false)
    try { await save(next()); clock(Date.now()); done() }
    catch { setFailed(true) }
    finally { pending.current = false; setBusy(false) }
  }
  const day = tehranDay(now)
  const duration = Math.floor((focus ? elapsed(focus, now) : 0) / 1000)
  const timer = [Math.floor(duration / 3600), Math.floor(duration / 60) % 60, duration % 60]
    .map(part => String(part).padStart(2, '0')).join(':')
  const action = (event: FocusAction) => void change(() => ({ habits, focus: transition(focus, event, Date.now()) }))
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t('عادت‌ها و تمرکز', 'Habits and focus')}</summary>
    <section className="fields">
      <p>{t('در همین فضای مهمان ذخیره می‌شود. روز عادت به وقت تهران است.',
        'Saved in this guest space. Habit days use Tehran time.')}</p>
      <form className="fields" onSubmit={event => {
        event.preventDefault()
        if (!title.trim() || habits.length >= habitLimit) return
        void change(() => ({ focus, habits: [...habits, {
          id: uuid7(), title: title.trim(), anchorDate: tehranDay(Date.now()), hidden: false, days: [],
        }] }), () => setTitle(''))
      }}>
        <label>{t('عنوان عادت روزانه', 'Daily habit title')}
          <input value={title} onChange={event => setTitle(event.target.value)} maxLength={120} />
        </label>
        <button disabled={busy || !title.trim() || habits.length >= habitLimit}>
          {t('افزودن عادت', 'Add habit')}
        </button>
      </form>
      <button type="button" aria-pressed={hidden} onClick={() => setHidden(!hidden)}>
        {hidden ? t('عادت‌های فعال', 'Active habits') : t('عادت‌های پنهان', 'Hidden habits')}
      </button>
      {habits.filter(h => h.hidden === hidden).map(habit => <div key={habit.id} role="group" aria-label={habit.title}>
        <bdi>{habit.title}</bdi>
        <p>{t('روزهای جاافتاده', 'Missed days')} · {missed(habit, day)}</p>
        {!habit.hidden && <button type="button" aria-label={(habit.days.includes(day) ? t('امروز ثبت شد', 'Checked in today')
          : t('ثبت امروز', 'Check in today')) + ' · ' + habit.title} disabled={busy || habit.days.includes(day) ||
          habit.days.length >= checkInLimit || day < habit.anchorDate}
          onClick={() => void change(() => ({ focus,
            habits: habits.map(h => h.id === habit.id ? checkIn(h, tehranDay(Date.now())) : h),
          }))}>{habit.days.includes(day) ? t('امروز ثبت شد', 'Checked in today') : t('ثبت امروز', 'Check in today')}</button>}
        {!habit.hidden && habit.days.length >= checkInLimit && <p>
          {t('این عادت به سقف ثبت روزانه رسیده است.', 'This habit has reached its check-in limit.')}
        </p>}
        <button type="button" disabled={busy} aria-label={(habit.hidden ? t('نمایش دوباره', 'Show again')
          : t('پنهان کردن', 'Hide')) + ' · ' + habit.title} onClick={() => void change(() => ({ focus,
          habits: habits.map(h => h.id === habit.id ? { ...h, hidden: !h.hidden } : h),
        }))}>{habit.hidden ? t('نمایش دوباره', 'Show again') : t('پنهان کردن', 'Hide')}</button>
      </div>)}
      <h3>{t('زمان تمرکز', 'Focus time')}</h3>
      <output dir="ltr" data-testid="focus-elapsed">{timer}</output>
      {!focus || focus.state === 'stopped' ? <button type="button" disabled={busy} onClick={() => action('start')}>
        {t('شروع تمرکز', 'Start focus')}
      </button> : <>
        <button type="button" disabled={busy} onClick={() => action(focus.state === 'paused' ? 'resume' : 'pause')}>
          {focus.state === 'paused' ? t('ادامهٔ تمرکز', 'Resume focus') : t('مکث تمرکز', 'Pause focus')}</button>
        <button type="button" disabled={busy} onClick={() => action('stop')}>
          {t('پایان تمرکز', 'Stop focus')}</button>
      </>}
      {failed && <p role="alert">{t('ثبت نشد. صفحه را تازه کن و دوباره بررسی کن.',
        'Could not save. Refresh and check your routines again.')}</p>}
    </section>
  </details>
}
