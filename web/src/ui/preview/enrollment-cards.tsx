type Locale = 'en' | 'fa-IR'
type State = 'offered' | 'separate' | 'occupied' | 'recovery-required' | 'suspended'
type EnrollmentAction = 'start-separate' | 'pair-existing' | 'keep-separate' | 'open-sign-in' | 'open-recovery'

type CardCopy = {
  title: string
  detail: string
  actions: readonly (readonly [EnrollmentAction, string])[]
}

const COPY: Record<Locale, Record<State, CardCopy>> = {
  en: {
    offered: {
      title: 'Start with Telegram',
      detail: 'Start a separate cloud account or sign in to pair an account you already use. Add another sign-in method to keep access if you lose Telegram.',
      actions: [['start-separate', 'Start a separate account'], ['pair-existing', 'Pair an account I use']],
    },
    separate: {
      title: 'Keep your accounts separate',
      detail: 'This account and its history stay here. You can sign in separately to an account you already use.',
      actions: [['keep-separate', 'Keep separate'], ['open-sign-in', 'Open sign-in']],
    },
    occupied: {
      title: 'Pairing could not be completed',
      detail: 'Your current account and its history are unchanged.',
      actions: [],
    },
    'recovery-required': {
      title: 'Add another sign-in method',
      detail: 'Verify another sign-in method in Hamrah before removing Telegram from this account.',
      actions: [['open-recovery', 'Open Hamrah sign-in settings']],
    },
    suspended: {
      title: 'Unavailable',
      detail: 'This action is unavailable.',
      actions: [],
    },
  },
  'fa-IR': {
    offered: {
      title: 'شروع با تلگرام',
      detail: 'یک حساب ابری جدا بسازید یا برای پیوند حسابی که استفاده می‌کنید وارد شوید. برای حفظ دسترسی در صورت از دست دادن تلگرام، روش ورود دیگری اضافه کنید.',
      actions: [['start-separate', 'ساخت حساب جدا'], ['pair-existing', 'پیوند حساب خودم']],
    },
    separate: {
      title: 'حساب‌ها را جدا نگه دارید',
      detail: 'این حساب و سابقهٔ آن همین‌جا می‌مانند. می‌توانید جداگانه وارد حساب دیگری شوید که از آن استفاده می‌کنید.',
      actions: [['keep-separate', 'جدا بمانند'], ['open-sign-in', 'باز کردن صفحهٔ ورود']],
    },
    occupied: {
      title: 'پیوند کامل نشد',
      detail: 'حساب فعلی و سابقهٔ آن بدون تغییر مانده‌اند.',
      actions: [],
    },
    'recovery-required': {
      title: 'روش ورود دیگری اضافه کنید',
      detail: 'پیش از قطع اتصال تلگرام، روش ورود دیگری را در همراه تأیید کنید.',
      actions: [['open-recovery', 'باز کردن تنظیمات ورود همراه']],
    },
    suspended: {
      title: 'در دسترس نیست',
      detail: 'این اقدام در دسترس نیست.',
      actions: [],
    },
  },
}

type EnrollmentCardProps = {
  readonly state: State
  readonly locale: Locale
  readonly onAction?: (action: EnrollmentAction) => void
}

export function EnrollmentCard({ state, locale, onAction }: EnrollmentCardProps) {
  const { title, detail, actions } = COPY[locale][state]
  return (
    <section lang={locale} dir={locale === 'fa-IR' ? 'rtl' : 'ltr'}>
      <h2>{title}</h2>
      <p>{detail}</p>
      {actions.map(([action, label]) => (
        <button key={action} data-action={action} type="button" onClick={() => onAction?.(action)}>
          {label}
        </button>
      ))}
    </section>
  )
}
