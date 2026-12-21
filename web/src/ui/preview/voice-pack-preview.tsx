type PackStatus = 'unavailable' | 'available' | 'downloading' | 'interrupted' | 'cancelled' | 'ready'

export type VoicePackState = {
  status: PackStatus
  locale: 'fa' | 'en'
  draft: string
  airplaneMode: boolean
  packMiB: number
  availableMiB: number
}

type Event =
  | { type: 'start' | 'interrupted' | 'cancel' | 'completed' }
  | { type: 'airplane-mode'; enabled: boolean }

function canOfferDownload(status: PackStatus) {
  return status === 'available' || status === 'interrupted' || status === 'cancelled'
}

function hasStorage(state: VoicePackState) {
  return Number.isFinite(state.packMiB) && state.packMiB > 0 &&
    Number.isFinite(state.availableMiB) && state.availableMiB >= state.packMiB
}

/** Reduce observations from a synthetic demo. There are no download or recognition effects. */
export function reduceVoicePack(state: VoicePackState, event: Event): VoicePackState {
  switch (event.type) {
    case 'airplane-mode':
      return {
        ...state,
        airplaneMode: event.enabled,
        status: event.enabled && state.status === 'downloading' ? 'interrupted' : state.status,
      }
    case 'start':
      return canOfferDownload(state.status) && !state.airplaneMode && hasStorage(state)
        ? { ...state, status: 'downloading' } : state
    case 'interrupted':
    case 'cancel':
    case 'completed':
      if (state.status !== 'downloading') return state
      return { ...state, status: event.type === 'cancel' ? 'cancelled' : event.type === 'completed' ? 'ready' : 'interrupted' }
  }
}

const strings = {
  en: {
    title: 'Offline speech preview',
    unavailable: 'English speech recognition is unavailable.',
    storage: 'Insufficient storage.',
    size: 'Example size',
    network: 'Turn off airplane mode to try the sample download.',
    download: 'Download sample',
    retry: 'Try sample download again',
    cancel: 'Cancel sample download',
    status: {
      available: 'An example pack is available.',
      downloading: 'Sample download in progress.',
      interrupted: 'Sample download interrupted.',
      cancelled: 'Sample download cancelled.',
      ready: 'Ready to use offline.',
    },
  },
  fa: {
    title: 'پیش‌نمایش گفتار آفلاین',
    unavailable: 'تشخیص گفتار فارسی در دسترس نیست.',
    storage: 'فضای ذخیره‌سازی کافی نیست.',
    size: 'حجم نمونه',
    network: 'برای امتحان دانلود نمونه، حالت هواپیما را خاموش کنید.',
    download: 'دانلود نمونه',
    retry: 'تلاش دوباره برای دانلود نمونه',
    cancel: 'لغو دانلود نمونه',
    status: {
      available: 'یک بستهٔ نمونه در دسترس است.',
      downloading: 'دانلود نمونه در حال انجام است.',
      interrupted: 'دانلود نمونه قطع شد.',
      cancelled: 'دانلود نمونه لغو شد.',
      ready: 'آمادهٔ استفادهٔ آفلاین.',
    },
  },
} as const

export function VoicePackPreview({ state, onEvent }: { state: VoicePackState; onEvent: (event: Event) => void }) {
  const copy = strings[state.locale]
  const offer = canOfferDownload(state.status)
  const storageOk = hasStorage(state)
  const startLabel = state.status === 'available' ? copy.download : copy.retry
  const status = state.status === 'unavailable' ? copy.unavailable : copy.status[state.status]
  return <section lang={state.locale} dir={state.locale === 'fa' ? 'rtl' : 'ltr'}>
    <h2>{copy.title}</h2>
    <p role="status">{status}</p>
    {offer && <>
      {Number.isFinite(state.packMiB) && state.packMiB > 0 && <p>{copy.size} {state.packMiB} MiB</p>}
      {!storageOk && <p>{copy.storage}</p>}
      {state.airplaneMode && <p>{copy.network}</p>}
      <button type="button" data-action="start" disabled={!storageOk || state.airplaneMode}
        onClick={() => onEvent({ type: 'start' })}>{startLabel}</button>
    </>}
    {state.status === 'downloading' &&
      <button type="button" data-action="cancel" aria-label={copy.cancel}
        onClick={() => onEvent({ type: 'cancel' })}>{copy.cancel}</button>}
  </section>
}
