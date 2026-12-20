# P01 · Short online dictation for cloud review

## Scope and consent

Online dictation is independent of [local Android recognition](84-voice.md) and [external intent classification](83-model.md). Only signed-in users can use the hosted endpoint. No background listening, upload queue, automatic dispatch, learning or saved consent. No external API key on clients.

- In the cloud assistant, request provider discovery. A blank authority means disabled. The user must see the provider, grant microphone access, record and separately choose to send that recording. Declining, closing before upload or hiding the recording surface discards the clip. Closing after authorizing a request can discard the result but cannot retract data already sent.
- [Android](../android/app/src/main/kotlin/hamrah/ui/account/OnlineVoice.kt) records five seconds of mono PCM16 at 16 kHz with a WAV header, including devices below API 31 that support this input. Permission prompting can pause the activity and require reopening the option. [Web](../web/src/ui/OnlineVoice.tsx) requires a secure context, microphone and MediaRecorder supporting audio/webm or audio/mp4. Stop manually or wait up to ten seconds. Browser bitrates vary. Oversized clips are discarded.
- Show a transcript preview. Only Insert appends it to the current editable message. Reject a combined message over 4000 UTF-16 units. Existing capture, correction, missing fields, warning and confirmation steps remain mandatory. Never interpret returned text as a command without separate user submission.

## Service

- Authenticated GET /v1/assistant/transcribe returns the authority in provider. Authenticated POST to the same route accepts a JSON body containing provider, allowExternalProcessing true, locale fa-IR or en, format wav, webm or mp4, and audio encoded as base64. Cookie requests require the normal CSRF header. Account rate limits and the 262144-byte body cap apply.
- [TranscriptionController](../server/src/Hamrah.Host/Controllers/TranscriptionController.cs) checks consent, provider identity, locale, a 12–180000 byte clip and format signature. Header checks cannot prove duration or validate codecs. The gateway sends a multipart request with model, language fa or en, and file. No account data or workspace history is forwarded by the application. Clip handling is in memory. The controller clears the decoded buffer after processing and creates no disk files, jobs, receipts or persistent transcript. Framework and transport copies are garbage collected. No guarantee of immediate physical erasure.
- A single-line nonempty text result of at most 2000 UTF-16 units is allowed. No content in error messages. Disabled or changed provider returns 409. Invalid requests return 400 or 403, unusable text 422 and provider failures 503.
- Set Speech__Enabled=true, Speech__Endpoint to a trusted full HTTPS multipart transcription endpoint, Speech__Model and Speech__Key via server configuration. The gateway uses bearer credentials, a 15-second timeout and a 32 KiB response bound. Redirects and cookies are disabled. Disable proxy buffering to disk and request body logging. Verify provider retention, cost limits and infrastructure behavior before enabling. The provider may retain the clip. Disable with Speech__Enabled=false and restart. No database changes. This synchronous route is distinct from any future voice job API.

## Verification

Run SpeechTests against the synthetic handler, OnlineVoiceTest for the WAV envelope, and normal web and Android builds. Verify on supported phones and browsers with synthetic clips before rollout. Exercise disabled service, microphone refusal, interrupted capture, backgrounding, provider mismatch, Persian and English, clip expiry, error and insertion without posting. Check network traces for no POST before explicit approval. Live speech accuracy, provider billing and proxy retention require operator testing.
