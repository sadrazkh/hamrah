# P01 · Android guest dictation

Status · Optional V2 input path for the Today guest composer. V1 device benchmarking is outstanding. No cloud speech provider is selected. Keep server voice capability disabled. No database or protocol changes.

## Flow and safety

1. Open Voice input. The [dialog](../android/app/src/main/kotlin/hamrah/ui/VoiceInput.kt) checks for an [Android on-device recognizer](https://developer.android.com/reference/android/speech/SpeechRecognizer#createOnDeviceSpeechRecognizer(android.content.Context)) on API 31 or newer. An installed service does not guarantee Persian support. On older phones, missing service or missing language pack, use the normal text field. The microphone is optional for installation.
2. Record requests microphone permission when needed. After granting permission, tap Record again. Only the explicit foreground action starts a session. The requested language follows the app language, fa-IR or en-US. No automatic network fallback, third-party model call, language pack download or bundled speech model. The device service processes audio. Hamrah never writes audio or partial results to disk or uploads them.
3. Use only a final result from the live session. Discard callbacks after cancellation, interruption or timeout. Pausing discards the temporary preview. The listening window ends within 30 seconds under normal foreground scheduling. Denial, failure, cancellation, invalid text or length overflow leave the composer unchanged.
4. Preview the combined text, then insert it into the editable field. Existing text is preserved. Reject combined text longer than 2,000 UTF-16 units without truncation. No automatic review, proposal, posting, schedule, transfer or sync occurs. After insertion the text follows the same [guest flow](40-local.md) as typing. Check numbers, dates and units carefully. Manual confirmation remains required.

## Verification and rollback

Run the Android unit suite including [VoiceInputTest](../android/app/src/test/kotlin/hamrah/VoiceInputTest.kt) for request flags, language mapping and insertion boundaries. These tests do not establish device accuracy or model availability.

For V1, record device, Android version, installed language support and network state. Try Persian and English task, expense, mixed and ambiguous synthetic examples in airplane mode. Compare final text, missed units, wrong digits, wrong dates, correction count and elapsed time. Repeat with microphone denied, missing language pack, cancellation, silent timeout, app lock and rotation. Verify unchanged existing text and no automatic purchase. Test the target Redmi Note 9 on its actual OS before claiming support. Never collect personal recordings or production transcripts for these checks.

Rollback by removing the composer action and its permission, optional microphone feature and service visibility declaration. Existing typed and reviewed records are unaffected.
