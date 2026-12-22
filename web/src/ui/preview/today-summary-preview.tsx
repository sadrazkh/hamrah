import type { Unit } from '../../finance/money'

export type TodaySummarySnapshot = Readonly<{
  day: string
  due: number
  overdue: number
  slots: number
  readyDrafts: number
  incompleteDrafts: number
  outstandingIrr: string | null
  todayNetIrr: string | null
  periodNetIrr: string | null
  partial: boolean
  offline: boolean
}>

type Props = Readonly<{
  summary: TodaySummarySnapshot | null
  locale: 'en' | 'fa'
  unit: Unit
  visible: boolean
}>

const copy = {
  en: {
    title: 'Today summary', day: 'Workspace day', due: 'Due tasks', overdue: 'Overdue tasks',
    slots: 'Open payment slots', ready: 'Ready drafts', incomplete: 'Incomplete drafts',
    outstanding: 'Outstanding amount', today: 'Net expenses today', period: 'Net expenses for the period',
    partial: 'Partial summary', offline: 'Offline summary', unavailable: 'Unavailable',
    rial: 'rials', toman: 'tomans',
  },
  fa: {
    title: 'خلاصهٔ امروز', day: 'روز فضای کاری', due: 'کارهای سررسید امروز', overdue: 'کارهای عقب‌افتاده',
    slots: 'سررسیدهای باز', ready: 'پیش‌نویس‌های آماده', incomplete: 'پیش‌نویس‌های ناقص',
    outstanding: 'مبلغ سررسیدهای باز', today: 'خالص هزینه‌های امروز', period: 'خالص هزینه‌های دوره',
    partial: 'خلاصهٔ ناقص', offline: 'خلاصهٔ آفلاین', unavailable: 'در دسترس نیست',
    rial: 'ریال', toman: 'تومان',
  },
} as const

/** Present a supplied summary without projecting records or resolving scope. */
export function TodaySummaryPreview({ summary, locale, unit, visible }: Props) {
  if (!visible || !summary) return null

  const text = copy[locale]
  const numbers = new Intl.NumberFormat(locale)
  function amount(value: string | null) {
    if (value === null) return text.unavailable
    const irr = BigInt(value)
    const toman = unit === 'toman' && irr % 10n === 0n
    return `${numbers.format(toman ? irr / 10n : irr)} ${toman ? text.toman : text.rial}`
  }

  return (
    <section lang={locale} dir={locale === 'fa' ? 'rtl' : 'ltr'}>
      <h2>{text.title}</h2>
      {summary.partial && <p role="status">{text.partial}</p>}
      {summary.offline && <p role="status">{text.offline}</p>}
      <dl>
        <dt>{text.day}</dt><dd><time dateTime={summary.day} dir="ltr">{summary.day}</time></dd>
        <dt>{text.due}</dt><dd>{numbers.format(summary.due)}</dd>
        <dt>{text.overdue}</dt><dd>{numbers.format(summary.overdue)}</dd>
        <dt>{text.slots}</dt><dd>{numbers.format(summary.slots)}</dd>
        <dt>{text.ready}</dt><dd>{numbers.format(summary.readyDrafts)}</dd>
        <dt>{text.incomplete}</dt><dd>{numbers.format(summary.incompleteDrafts)}</dd>
        <dt>{text.outstanding}</dt><dd>{amount(summary.outstandingIrr)}</dd>
        <dt>{text.today}</dt><dd>{amount(summary.todayNetIrr)}</dd>
        <dt>{text.period}</dt><dd>{amount(summary.periodNetIrr)}</dd>
      </dl>
    </section>
  )
}
