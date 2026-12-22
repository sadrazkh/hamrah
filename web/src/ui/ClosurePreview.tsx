export type ClosureState =
  | { status: 'active'; creationEnabled: boolean; proofSaved: boolean; proofMatch: boolean; confirmed: boolean }
  | { status: 'suspended'; cancellationOpen: boolean }
  | { status: 'request-pending' | 'cancel-pending' | 'response-unknown' | 'fresh-login' }

type Event =
  | { type: 'proof'; field: 'proofSaved' | 'proofMatch' | 'confirmed'; value: boolean }
  | { type: 'request' | 'cancel' | 'request-accepted' | 'cancel-completed' | 'response-lost' }

export function canRequestClosure(state: ClosureState): boolean {
  return state.status === 'active' && state.creationEnabled && state.proofSaved && state.proofMatch && state.confirmed
}

export function canCancelClosure(state: ClosureState): boolean {
  return state.status === 'suspended' && state.cancellationOpen
}

/** Presentation-only reducer. Replies are synthetic observations supplied by the caller. */
export function closurePreview(state: ClosureState, event: Event): ClosureState {
  switch (event.type) {
    case 'proof':
      if (state.status !== 'active' || !state.creationEnabled) return state
      if (event.field === 'confirmed') {
        return { ...state, confirmed: event.value && state.proofSaved && state.proofMatch }
      }
      return { ...state, [event.field]: event.value, confirmed: false }
    case 'request':
      return canRequestClosure(state) ? { status: 'request-pending' } : state
    case 'cancel':
      return canCancelClosure(state) ? { status: 'cancel-pending' } : state
    case 'request-accepted':
      return state.status === 'request-pending' ? { status: 'suspended', cancellationOpen: true } : state
    case 'cancel-completed':
      return state.status === 'cancel-pending' ? { status: 'fresh-login' } : state
    case 'response-lost':
      return state.status === 'request-pending' || state.status === 'cancel-pending' ? { status: 'response-unknown' } : state
  }
}

const text = {
  en: {
    title: 'Cloud account closure',
    guest: 'Deleting guest data only affects this device. Closing the cloud account keeps that local data.',
    deadline: 'Cancel the cloud closure within 30 days using your password and saved recovery code.',
    saved: 'I saved the recovery code',
    match: 'I checked that the saved code matches',
    confirmation: 'I confirm closure of my cloud account',
    request: 'Request cloud closure',
    unavailable: 'New requests are disabled.',
    cancel: 'Cancel cloud closure',
    closedWindow: 'The cancellation window is closed.',
    suspended: 'Connected actions stopped.',
    pending: 'Waiting for the result.',
    unknown: 'The result is unknown. Check the current account status.',
    inspect: 'Check account status',
    fresh: 'Sign in again to use the cloud account.',
    login: 'Sign in again',
  },
  fa: {
    title: 'بستن حساب ابری',
    guest: 'حذف داده‌های مهمان فقط بر همین دستگاه اثر دارد. با بستن حساب ابری، این داده‌های محلی باقی می‌مانند.',
    deadline: 'با رمز عبور و کد بازیابی ذخیره‌شده می‌توانید تا ۳۰ روز بستن حساب ابری را لغو کنید.',
    saved: 'کد بازیابی را ذخیره کردم',
    match: 'مطابقت کد ذخیره‌شده را بررسی کردم',
    confirmation: 'بستن حساب ابری خود را تأیید می‌کنم',
    request: 'درخواست بستن حساب ابری',
    unavailable: 'درخواست جدید غیرفعال است.',
    cancel: 'لغو بستن حساب ابری',
    closedWindow: 'مهلت لغو پایان یافته است.',
    suspended: 'فعالیت‌های متصل متوقف شدند.',
    pending: 'در انتظار نتیجه.',
    unknown: 'نتیجه مشخص نیست. وضعیت فعلی حساب را بررسی کنید.',
    inspect: 'بررسی وضعیت حساب',
    fresh: 'برای استفاده از حساب ابری دوباره وارد شوید.',
    login: 'ورود دوباره',
  },
} as const

type Props = {
  state: ClosureState
  locale: 'en' | 'fa'
  onEvent: (event: Event) => void
  verified?: boolean
  onInspect?: () => void
  onSignIn?: () => void
}

export function ClosurePreview({ state, locale, onEvent, onInspect, onSignIn, verified }: Props) {
  const copy = text[locale]
  return <section lang={locale} dir={locale === 'fa' ? 'rtl' : 'ltr'}>
    <h2>{copy.title}</h2>
    <p>{copy.guest}</p>
    <p>{copy.deadline}</p>
    {state.status === 'active' && <>
      {!state.creationEnabled && <p role="status">{copy.unavailable}</p>}
      <fieldset disabled={!state.creationEnabled}>
        {([['proofSaved', copy.saved], ['proofMatch', copy.match], ['confirmed', copy.confirmation]] as const)
          .map(([field, label]) => <label key={field}>
            <input type="checkbox" checked={state[field]}
              disabled={(field === 'proofMatch' && verified !== undefined) || (field === 'confirmed' && (!state.proofSaved || !state.proofMatch || verified === false))}
              onChange={event => onEvent({ type: 'proof', field, value: event.target.checked })} />
            {label}
          </label>)}
      </fieldset>
      <button type="button" data-action="closure" disabled={!canRequestClosure(state) || verified === false}
        onClick={() => onEvent({ type: 'request' })}>{copy.request}</button>
    </>}
    {state.status === 'suspended' && <>
      <p role="status">{copy.suspended}</p>
      {!state.cancellationOpen && <p>{copy.closedWindow}</p>}
      <button type="button" data-action="cancel" disabled={!canCancelClosure(state) || verified === false}
        onClick={() => onEvent({ type: 'cancel' })}>{copy.cancel}</button>
    </>}
    {(state.status === 'request-pending' || state.status === 'cancel-pending') && <p role="status">{copy.pending}</p>}
    {state.status === 'response-unknown' && <>
      <p role="status">{copy.unknown}</p>
      <button type="button" data-action="inspect" onClick={onInspect}>{copy.inspect}</button>
    </>}
    {state.status === 'fresh-login' && <>
      <p role="status">{copy.fresh}</p>
      <button type="button" data-action="sign-in" onClick={onSignIn}>{copy.login}</button>
    </>}
  </section>
}
