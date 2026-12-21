type Status = 'paid' | 'expired' | 'revoked' | 'unknown'
type Locale = 'en' | 'fa-IR'

export type GrantOutcome = Readonly<{ owner: string; status: Status }>

type Props = Readonly<{
  outcome: GrantOutcome | null
  owner: string | null
  online: boolean
  locale: Locale
}>

const COPY = {
  en: {
    paid: 'Paid plan', expired: 'Plan expired', revoked: 'Access revoked',
    unknown: 'Plan status unavailable',
    guest: 'Continue as guest', records: 'Existing records', export: 'Export records',
  },
  'fa-IR': {
    paid: 'طرح پولی', expired: 'طرح منقضی شده', revoked: 'دسترسی لغو شده',
    unknown: 'وضعیت طرح در دسترس نیست',
    guest: 'ادامه به‌عنوان مهمان', records: 'داده‌های موجود', export: 'خروجی داده‌ها',
  },
} as const

/** Presents an evaluated fixture outcome and keeps the ordinary actions visible. */
export function GrantPreview({ outcome, owner, online, locale }: Props) {
  const copy = COPY[locale]
  const status = online && owner && outcome?.owner === owner ? outcome.status : 'unknown'
  return (
    <section lang={locale} dir={locale === 'fa-IR' ? 'rtl' : 'ltr'}>
      <p role="status">{copy[status]}</p>
      {/* The detached preview has no action handlers. */}
      <ul>
        <li><button type="button" disabled>{copy.guest}</button></li>
        <li><button type="button" disabled>{copy.records}</button></li>
        <li><button type="button" disabled>{copy.export}</button></li>
      </ul>
    </section>
  )
}
