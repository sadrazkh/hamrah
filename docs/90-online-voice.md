# P01 · Short online dictation for cloud review

## Scope and consent

Online dictation is independent of [local Android recognition](84-voice.md) and [external intent classification](83-model.md). Only signed-in users can use the hosted endpoint. No background listening, upload queue, automatic dispatch, learning or saved consent. No external API key on clients.

- In the cloud assistant, request provider discovery. A blank value means disabled. The user must see the provider, grant microphone access, record and separately choose to send that recording. Declining, closing before upload or hiding the recording surface discards the clip. Closing after authorizing a request can discard the result but cannot retract data already sent.
- [Android](../android/app/src/main/kotlin/hamrah/ui/account/OnlineVoice.kt) records five seconds of mono PCM16 at 16 kHz with a WAV header, including devices below API 31 that support this input. Permission prompting can pause the activity and require reopening the option. [Web](../web/src/ui/OnlineVoice.tsx) requires a secure context, microphone and MediaRecorder supporting audio/webm or audio/mp4. Stop manually or wait up to ten seconds. Browser bitrates vary. Oversized clips are discarded.
- Show a transcript preview. Only Insert appends it to the current editable message. Reject a combined message over 4000 UTF-16 units. Existing capture, correction, missing fields, warning and confirmation steps remain mandatory. Never interpret returned text as a command without separate user submission.

## Service

- Authenticated GET /v1/assistant/transcribe returns one opaque display value in provider. It is the endpoint authority or, when the operator sets Speech__ProviderName, the named processor followed by the authority, for example `ElevenLabs (openrouter.ai)`. A router address alone would hide who hears the clip. Clients show the value unchanged before consent and send it back unchanged. The released web and Android builds already do both, so they name the processor without an update. A clip approved for an earlier value is refused with 409.
- Authenticated POST to the same route accepts a JSON body containing provider, allowExternalProcessing true, locale fa-IR or en, format wav, webm, mp4 or ogg, and audio encoded as base64. Cookie requests require the normal CSRF header. Account rate limits and the 262144-byte body cap apply.
- The [gateway](../server/src/Hamrah.Host/SpeechGateway.cs) checks consent, provider identity, locale, a 12–180000 byte clip and format signature. Header checks cannot prove duration or validate codecs. It sends the multipart request described below. No account data or workspace history is forwarded by the application. Clip handling is in memory. The [controller](../server/src/Hamrah.Host/Controllers/TranscriptionController.cs) clears the decoded buffer after processing and creates no disk files, jobs, receipts or persistent transcript. Framework and transport copies are garbage collected. No guarantee of immediate physical erasure.
- Line breaks and tabs in the answer become single spaces. Then a nonempty text of at most 2000 UTF-16 units without other control characters is allowed. For fa-IR, [certain spoken numbers](../server/src/Modules/Hamrah.Assistant/SpokenNumbers.cs) become digits by the rules shared with Android and fixed in [one fixture](../tests/fixtures/spoken-numbers.json). An unclear amount stays in words. Typed text never passes through this step. No content in error messages or logs. A provider failure logs only its status number or error kind. Disabled or changed provider returns 409. Invalid requests return 400 or 403, unusable text 422 and provider failures 503.
- Configure the section below on the server only. The gateway uses bearer credentials, a 15-second timeout and a 32 KiB response bound. Redirects and cookies are disabled. Disable proxy buffering to disk and request body logging. Verify provider retention, cost limits and infrastructure behavior before enabling. The provider may retain the clip. Disable with Speech__Enabled=false and restart. No database changes. This synchronous route is distinct from any future voice job API.

## Provider settings

| Setting | Meaning |
|---|---|
| `Speech__Enabled` | `true` or `false`. Off by default. |
| `Speech__Endpoint` | Full HTTPS address of an OpenAI-style multipart transcription route. No user, query or fragment. |
| `Speech__Model`, `Speech__Key` | Model name and bearer key. |
| `Speech__LanguageField` | Form field that carries `fa` or `en`. Default `language`. Some models use `languages[]` or `language_code`. Lowercase letters, digits and underscores with an optional trailing `[]`. |
| `Speech__ProviderName` | Optional name of the company that processes the audio, shown before the address. Up to 60 letters, digits, spaces and `.` `&` `-`. |
| `Speech__Prompt` | Optional single line of bias text, up to 600 characters, sent as `prompt` with every clip. Operator setting only. Never put user data in it. |

An enabled section with a missing or unusable value keeps speech off, keeps `/health/ready` open and writes one startup error that names the setting without its value. Unlike `TrustedProxy` or `KeyRingPath`, a broken optional feature must not take the rest of the server out of rotation.

### Request shape

`POST` with `Authorization: Bearer <key>` and browser-style quoted part headers. Providers infer the container from the file name, so `clip.wav`, `clip.webm`, `clip.m4a` (`audio/mp4`) and `clip.ogg` (`audio/ogg`) are always paired with their type.

```text
Content-Disposition: form-data; name="file"; filename="clip.ogg"     Content-Type: audio/ogg
Content-Disposition: form-data; name="model"                         elevenlabs/scribe-v2
Content-Disposition: form-data; name="language"                      fa
Content-Disposition: form-data; name="prompt"                        (only with Speech__Prompt)
```

The reply must be JSON with a string `text`. Other members such as `usage` are ignored. [SpeechTests](../server/tests/Hamrah.Integration.Tests/SpeechTests.cs) fix this shape for each row below against a synthetic handler. No request was sent to any of these providers.

| Provider | Endpoint | Model | Language field | Documented on 2026-12-24 |
|---|---|---|---|---|
| ElevenLabs through OpenRouter | `https://openrouter.ai/api/v1/audio/transcriptions` | `elevenlabs/scribe-v2` | `language` | [Multipart upload up to 25 MB, format from the file name](https://openrouter.ai/docs/api/api-reference/stt/create-transcription.md). ElevenLabs is not among the providers listed as honoring `prompt`. Set `Speech__ProviderName=ElevenLabs`. |
| OpenAI | `https://api.openai.com/v1/audio/transcriptions` | `gpt-transcribe` | `languages[]` | [`languages` replaces `language` for this model and both must never be sent](https://developers.openai.com/api/docs/guides/speech-to-text). The key belongs to OpenAI, so no provider name is needed. |
| Groq | `https://api.groq.com/openai/v1/audio/transcriptions` | `whisper-large-v3` | `language` | [Prompt limited to 224 tokens, every request billed for at least 10 seconds](https://console.groq.com/docs/speech-to-text). |

### Eligibility

Check this before paying. [ElevenLabs terms](https://elevenlabs.io/terms-of-use) require users not to be located in a sanctioned territory and name Iran. OpenRouter passes [each model's own terms and country limits](https://openrouter.ai/terms) on to its customer and forbids avoiding them with a VPN or proxy, so the router does not remove that restriction. Iran is not on [OpenAI's supported-country list](https://developers.openai.com/api/docs/supported-countries), and access from elsewhere can lead to a blocked account. [Groq's agreement](https://console.groq.com/docs/legal/services-agreement) names no country but binds customers to US export and sanctions law. Hamrah's users are mostly in Iran. Whether the owner, the server location and those users are eligible is a decision for the owner with the provider, not something this software can establish.

## Telegram

[Private voice messages](92-telegram.md#t41--private-voice-messages) use the same provider, settings, transcript rules and number conversion with separate per-clip approval. That route accepts up to 512 KiB and waits up to 45 seconds because the webhook has already answered. This page's 15-second limit applies to the web and Android route.

## Verification

Run `npm run build` then `npm run test:e2e -- online-voice.spec.ts` from web. The [browser tests](../web/e2e/online-voice.spec.ts) exercise the production account and assistant UI with synthetic microphone tracks, delayed recorder events and intercepted local API responses. Verify provider disclosure before recording, no upload on stop, a single antiforgery-protected upload only after consent, an unchanged input until insertion, editable Persian text and no automatic proposal. Closing an active recorder must release tracks and discard delayed frames. Disabled provider discovery must leave microphone and typed text untouched. These tests do not validate device codecs, microphone quality or external transcription accuracy.

Run SpeechTests against the synthetic handler, OnlineVoiceTest for the WAV envelope, and normal web and Android builds. Verify on supported phones and browsers with synthetic clips before rollout. Exercise disabled service, microphone refusal, interrupted capture, backgrounding, provider mismatch, Persian and English, clip expiry, error and insertion without posting. Check network traces for no POST before explicit approval. Live speech accuracy, provider billing and proxy retention require operator testing.
