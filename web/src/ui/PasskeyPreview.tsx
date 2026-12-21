type State = 'ready' | 'pending' | 'unavailable' | 'cancelled' | 'expired' | 'completion-unknown'

export type PasskeyPreviewProps = {
  locale: 'en' | 'fa'
  mode: 'sign-in' | 'manage'
  capability: boolean
  state: State
  username: () => void
  local: () => void
  onPrompt: () => void
  onInspect: () => void
  removal?: { allowed: boolean; onRemove: () => void }
}

const strings = {
  en: {
    signIn: 'Sign in', manage: 'Sign-in methods', prompt: 'Sign in with a passkey', add: 'Add a passkey',
    username: 'Sign in with username and password', local: 'Use locally', inspect: 'Check current status',
    remove: 'Remove passkey', final: 'Keep a usable sign-in method before removing this one.',
    status: {
      ready: null,
      pending: 'Waiting for the passkey prompt.',
      unavailable: 'Passkeys are unavailable on this device.',
      cancelled: 'Passkey prompt cancelled.',
      expired: 'The passkey request expired.',
      'completion-unknown': 'Check the current status before trying again.',
    },
  },
  fa: {
    signIn: 'ورود', manage: 'روش‌های ورود', prompt: 'ورود با کلید عبور', add: 'افزودن کلید عبور',
    username: 'ورود با نام کاربری و رمز عبور', local: 'استفادهٔ محلی', inspect: 'بررسی وضعیت فعلی',
    remove: 'حذف کلید عبور', final: 'پیش از حذف این روش، یک روش ورود قابل‌استفاده نگه دارید.',
    status: {
      ready: null,
      pending: 'در انتظار پنجرهٔ کلید عبور.',
      unavailable: 'کلید عبور در این دستگاه در دسترس نیست.',
      cancelled: 'درخواست کلید عبور لغو شد.',
      expired: 'مهلت درخواست کلید عبور تمام شد.',
      'completion-unknown': 'پیش از تلاش دوباره، وضعیت فعلی را بررسی کنید.',
    },
  },
} as const

/** Presents caller-supplied states. Only button clicks invoke the injected callbacks. */
export function PasskeyPreview(props: PasskeyPreviewProps) {
  const { locale, mode, capability, state, removal } = props
  const text = strings[locale]
  const managing = mode === 'manage'
  const prompt = capability && (state === 'ready' || state === 'cancelled' || state === 'expired')
  const removable = capability && managing && removal
  const loading = state === 'pending' || state === 'completion-unknown'
  return <section lang={locale} dir={locale === 'fa' ? 'rtl' : 'ltr'}>
    <h2>{managing ? text.manage : text.signIn}</h2>
    {capability && text.status[state] && <p role="status">{text.status[state]}</p>}
    {prompt && <button type="button" data-action="prompt" onClick={props.onPrompt}>
      {managing ? text.add : text.prompt}
    </button>}
    {capability && state === 'completion-unknown' &&
      <button type="button" data-action="inspect" onClick={props.onInspect}>{text.inspect}</button>}
    {removable && <>
      {!removal.allowed && <p>{text.final}</p>}
      <button type="button" data-action="remove" disabled={!removal.allowed || loading} onClick={removal.onRemove}>
        {text.remove}
      </button>
    </>}
    <button type="button" data-action="username" onClick={props.username}>{text.username}</button>
    <button type="button" data-action="local" onClick={props.local}>{text.local}</button>
  </section>
}
