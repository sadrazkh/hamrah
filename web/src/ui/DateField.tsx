import { useId, useState } from 'react'
import { dueLabel } from '../finance/dues'
import { persianText, typedDay } from '../finance/persian'

type Props = {
  t: (fa: string, en: string) => string
  label: string
  /** ISO day, or '' while the text names no day. */
  value: string
  onChange: (day: string) => void
  min?: string
  max?: string
  required?: boolean
  disabled?: boolean
  autoFocus?: boolean
  testId?: string
}

const weekday = (day: string) =>
  new Date(day + 'T12:00:00Z').toLocaleDateString('fa-IR', { weekday: 'long', timeZone: 'UTC' })

/**
 * A day that is stored as ISO. The Persian interface accepts and shows `۱۴۰۵/۱۰/۰۵`. English keeps the browser
 * control. Unreadable text stays in the field with an explanation and reaches the form as an empty day.
 */
export function DateField({ t, label, value, onChange, min = '1900-01-01', max = '2200-12-31', required, disabled,
  autoFocus, testId }: Props) {
  const hint = useId()
  const [text, type] = useState(() => persianText(value))
  const [seen, see] = useState(value)
  // Replace the text only when the day changed outside this field, never while the person types.
  if (seen !== value) {
    see(value)
    if ((typedDay(text) ?? '') !== value) type(persianText(value))
  }
  const input = { required, disabled, autoFocus, 'data-testid': testId }
  if (t('fa', 'en') === 'en') return <label>{label}
    <input {...input} type="date" min={min} max={max} value={value} onChange={e => onChange(e.target.value)}/></label>
  const early = !!value && value < min, late = !!value && value > max
  const bad = early || late || !value && !!text.trim()
  const problem = early ? 'تاریخ پیش از بازهٔ مجاز است.' : late ? 'تاریخ پس از بازهٔ مجاز است.'
    : bad ? 'تاریخ را مثل ۱۴۰۵/۱۰/۰۵ بنویس.' : ''
  return <div className="date-field">
    <label>{label}
      <input {...input} type="text" dir="ltr" autoComplete="off" maxLength={20} placeholder="۱۴۰۵/۱۰/۰۵" value={text}
        aria-invalid={bad} aria-describedby={hint}
        // An optional field must not submit unreadable text as "no day".
        ref={input => input?.setCustomValidity(problem)}
        onChange={e => { type(e.target.value); onChange(typedDay(e.target.value) ?? '') }}
        onBlur={() => { if (value) type(persianText(value)) }}/></label>
    <small id={hint} className={bad ? 'invalid' : undefined}>
      {problem || (value ? weekday(value) + ' ' + dueLabel(value, 'persian', true) : 'سال/ماه/روز شمسی')}</small>
  </div>
}
