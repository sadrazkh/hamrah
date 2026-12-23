import { dueLabel, type Plan } from '../finance/dues'

type Props = {days: string[]; calendar: Plan['calendar']; t: (fa:string, en:string) => string}

/** Generated dates before saving. Shows one year in full, then the last date of a longer plan. */
export function DueDates({days, calendar, t}: Props) {
  const fa = t('fa','en') === 'fa'
  const shown = days.length > 13 ? [...days.slice(0,12), days.at(-1)!] : days
  return <small data-testid="due-dates" style={{display:'block'}}>{t('سررسیدها','Dates')}: {shown.map((day,i) =>
    <span key={day}>{i > 0 && (i === 12 && days.length > 13 ? ' … ' : ' · ')}<bdi>{dueLabel(day,calendar,fa)}</bdi></span>)}</small>
}
