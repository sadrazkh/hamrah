type Locale = 'en' | 'fa-IR'
type SyntheticClip = {
  readonly ref: string
  readonly availability: 'ready' | 'oversize' | 'unsupported'
}
export type VoicePreviewState = {
  readonly provider: string
  readonly clip: SyntheticClip | null
  readonly generation: number
  readonly phase: 'review' | 'waiting' | 'preview' | 'editing'
  readonly transcript: string | null
  readonly editableText: string | null
}
type VoiceEvent =
  | { type: 'choose'; clip: SyntheticClip }
  | { type: 'consent' | 'cancel' | 'insert'; ref: string; generation: number }
  | { type: 'transcript'; ref: string; generation: number; text: string }
  | { type: 'edit'; ref: string; generation: number; text: string }

export function initialVoicePreview(provider: string): VoicePreviewState {
  return { provider, clip: null, generation: 0, phase: 'review', transcript: null, editableText: null }
}

export function reduceVoicePreview(state: VoicePreviewState, event: VoiceEvent): VoicePreviewState {
  if (event.type === 'choose') {
    return { ...initialVoicePreview(state.provider), generation: state.generation + 1, clip: event.clip }
  }
  if (state.clip?.ref !== event.ref || state.generation !== event.generation) return state
  switch (event.type) {
    case 'cancel':
      return { ...initialVoicePreview(state.provider), generation: state.generation }
    case 'consent':
      return state.phase === 'review' && state.clip.availability === 'ready'
        ? { ...state, phase: 'waiting' } : state
    case 'transcript':
      return state.phase === 'waiting' && event.text.trim()
        ? { ...state, phase: 'preview', transcript: event.text } : state
    case 'insert':
      return state.phase === 'preview' && state.transcript !== null
        ? { ...state, phase: 'editing', editableText: state.transcript } : state
    case 'edit':
      return state.phase === 'editing' ? { ...state, editableText: event.text } : state
  }
}

const COPY = {
  en: {
    title: 'Private voice clip', retention: 'Telegram may retain the clip.',
    disclosure: 'Approving sends this clip to the transcription provider',
    consent: 'Approve this clip', cancel: 'Cancel', waiting: 'Waiting for transcript.',
    insert: 'Insert for editing', editor: 'Transcript text', empty: 'Choose a clip to review.',
    oversize: 'The clip is too large.', unsupported: 'This clip format is unsupported.',
  },
  'fa-IR': {
    title: 'ضبط صوتی خصوصی', retention: 'ممکن است تلگرام ضبط را نگه دارد.',
    disclosure: 'با تأیید شما، این ضبط به سرویس تبدیل گفتار ارسال می‌شود',
    consent: 'تأیید همین ضبط', cancel: 'لغو', waiting: 'در انتظار متن گفتار.',
    insert: 'درج برای ویرایش', editor: 'متن گفتار', empty: 'یک ضبط را برای بررسی انتخاب کنید.',
    oversize: 'حجم ضبط بیش از حد است.', unsupported: 'قالب این ضبط پشتیبانی نمی‌شود.',
  },
}

type VoicePreviewProps = {
  readonly locale: Locale
  readonly state: VoicePreviewState
  readonly onEvent?: (event: VoiceEvent) => void
}

export function TelegramVoicePreview({ locale, state, onEvent }: VoicePreviewProps) {
  const copy = COPY[locale]
  const clip = state.clip
  return (
    <section lang={locale} dir={locale === 'fa-IR' ? 'rtl' : 'ltr'}>
      <h2>{copy.title}</h2>
      {!clip ? <p role="status">{copy.empty}</p> : (
        <>
          <p>{copy.retention}</p>
          {clip.availability !== 'ready' ? <p role="status">{copy[clip.availability]}</p> : (
            <>
              <p>{copy.disclosure} <bdi>{state.provider}</bdi></p>
              {state.phase === 'review' && (
                <button type="button" data-action="consent" onClick={() => onEvent?.({ type: 'consent', ref: clip.ref, generation: state.generation })}>
                  {copy.consent}
                </button>
              )}
              {state.phase === 'waiting' && <p role="status">{copy.waiting}</p>}
              {state.phase === 'preview' && (
                <>
                  <p>{state.transcript}</p>
                  <button type="button" data-action="insert" onClick={() => onEvent?.({ type: 'insert', ref: clip.ref, generation: state.generation })}>
                    {copy.insert}
                  </button>
                </>
              )}
              {state.phase === 'editing' && (
                <label>
                  {copy.editor}
                  <textarea value={state.editableText ?? ''} readOnly={!onEvent}
                    onChange={event => onEvent?.({ type: 'edit', ref: clip.ref, generation: state.generation, text: event.currentTarget.value })} />
                </label>
              )}
            </>
          )}
          <button type="button" onClick={() => onEvent?.({ type: 'cancel', ref: clip.ref, generation: state.generation })}>{copy.cancel}</button>
        </>
      )}
    </section>
  )
}
