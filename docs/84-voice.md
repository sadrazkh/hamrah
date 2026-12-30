# P01 · Android guest dictation

Status · Optional V2 input path for the Today guest composer and the cloud text assistant. Persian runs on the phone with a model inside the app and needs no network or download. It is **experimental**: a CI emulator turns synthetic clips into records with the real engine and model, but nobody has reported a run on a physical phone yet. English uses the Android on-device recognizer. V1 device benchmarking is outstanding. No database, sync or protocol changes.

## Decisions

The owner decided on 2026-12-24 that speech becomes text on the user's own phone, that the Hamrah server runs no speech model, and that a [hosted service with a key](90-online-voice.md) stays the fallback for signed-in users. The following choices were made while the owner was away and can be changed.

| Topic | Choice | Reason |
|---|---|---|
| Engine | sherpa-onnx 2.0.4, Apache-2.0 | The Telegram TinyASR engine and Shenava Rizeh are GPL. This repository reserves its rights and must not include GPL code or weights. Release 2.x of sherpa-onnx no longer contains espeak-ng. The arm64 library was searched for it: only ignored option names remain. |
| Model | [Nava Nano v1 Q8](https://huggingface.co/Nimruz/Nava-Nano-v1), Apache-2.0 on its model card and in its LICENSE | Persian, streaming, 72.9 MB |
| Delivery | Inside the APK, which grows from about 23 to about 83 MB | Changed on 2026-12-30. The separate download came from a host that not everyone can reach, so speech did not work after an installation. The owner expects it to work offline at once. |
| Slow phone | The pack stays usable with an honest warning | Late text can still be better than typing. The user decides whether to delete it. |
| 30-second limit | Recording ends and the text heard so far is shown | The user reviews it anyway. Discarding a long sentence helps nobody. |

## Flow and safety

1. Open Voice input. The [dialog](../android/app/src/main/kotlin/hamrah/ui/VoiceInput.kt) uses the pack if the language is Persian and the pack passed its self-test. For English, and in Persian only on a phone that cannot run the pack, it checks for an [Android on-device recognizer](https://developer.android.com/reference/android/speech/SpeechRecognizer#createOnDeviceSpeechRecognizer(android.content.Context)) on API 31 or newer. An installed service rarely knows Persian and reports that only as an error after the recording. The dialog therefore never offers it while the pack can work. If neither exists, use the normal text field. The microphone is optional for installation.
2. Record requests microphone permission when needed. After granting permission, tap Record again. Only the explicit foreground action starts a session. The app never switches to a network service by itself. Hamrah never writes audio or partial results to disk or uploads them. With the pack, audio stays in the app process, is cleared after decoding and is limited to 30 seconds.
3. With the pack, live partial text appears while the user speaks. Done ends the recording. Use only the final result of the live session. Pausing the app or closing the dialog closes the microphone and discards the session and any preview. Denial, failure, cancellation, invalid text or length overflow leave the composer unchanged.
4. Preview the combined text, then insert it into the editable field. Existing text is preserved. Reject combined text longer than 2,000 UTF-16 units without truncation. No automatic review, proposal, posting, schedule, transfer or sync occurs. After insertion the text follows the same [guest flow](40-local.md) as typing. In an account the button stands above online dictation and works without a connection. The text then waits in the box until the server can be reached. Check numbers, dates and units carefully. Manual confirmation remains required.

## Speech pack

Every normal build copies the four files into the `speech` folder of the app assets. [build.gradle](../android/app/build.gradle) reads them from the fixed revision, and [verification-metadata.xml](../android/gradle/verification-metadata.xml) stops the build if a checksum differs. Git does not contain them. The engine reads the assets directly, so nothing is copied to the phone storage and nothing can be deleted by accident. The first opening of the dialog in each app version runs the self-test, which takes a few seconds. Files that an earlier version downloaded are removed at that moment.

`-PspeechModel=false` builds a small app without the model. Only such a build shows the download described below. The list and the checksums are the same.

[PackStore and PackSpec](../android/app/src/main/kotlin/hamrah/speech/SpeechPack.kt) hold the file list. The address contains a fixed revision.

| File | Bytes | SHA-256 |
|---|---|---|
| encoder.int8.onnx | 70489381 | bd3109e2884bc24ede4c106a85bdc092c3e9fd9b1283190de17d50f81d1cb356 |
| decoder.int8.onnx | 1333331 | 437b56fea3046342df20362a6dfb42cc0b252651c92615d203b03d67142168e8 |
| joiner.int8.onnx | 1058251 | f13b0cb908e8beddf161ec9f97279459a5856ca218c911e08c3b00e72f504705 |
| tokens.txt | 29118 | fb632348a1aea97e363b5d525b66edd6f712789fc232ab5b9c02b79514e48fb4 |

- The dialog shows host, size and license before the user starts. The [download](../android/app/src/main/kotlin/hamrah/speech/PackDownload.kt) sends plain GET requests without cookies, account data or app identifiers. The host still sees the IP address.
- Only an unmetered network is used unless the user ticks mobile data. The rule is checked before each request and again every 256 KB, because a phone can leave Wi-Fi during a transfer. The tick is not remembered.
- Received bytes survive an interruption, a closed dialog and a restart. The next attempt asks for the remaining range. Three failed attempts without progress end the run. There is no background job: the transfer continues while the process lives.
- Every file must match its size and SHA-256. The pack becomes visible through one directory rename after all four match. It needs its remaining size plus 50 MB of free space. It lives in the app's no-backup storage, and Delete removes it.
- The host is not reachable for everyone. Install from file accepts one zip with exactly the four files, at the top level or in a folder named q8, with the same checks. Archive names never form a path. An unknown, repeated or missing name, a wrong size or a wrong checksum rejects the whole archive.

## Engine and device limits

[SpeechEngine](../android/app/src/main/kotlin/hamrah/speech/SpeechEngine.kt) runs all native calls on one background worker. Configuration: OnlineRecognizer, transducer, 16 kHz mono, 80 features, 2 threads, modified_beam_search with 4 active paths, endpoint detection off. [Dictation](../android/app/src/main/kotlin/hamrah/speech/Dictation.kt) feeds 0.5 s of silence, then 5,120-sample blocks while recording, then 0.5 s of silence, then ends the input. The silence in front keeps the first word: in 48 synthetic clips it lowered the word errors from 54 to 46 of 320. The model loads at the first recording, stays loaded for the next one and is released when the app leaves the screen or memory runs low. A running session finishes first.

- The APK contains the native library for arm64-v8a only. It still contains the small Compose library for the other processors, so it can be installed on them. Do not replace the exclusions in [build.gradle](../android/app/build.gradle) with abiFilters: an APK with only arm64 libraries is refused by a 32-bit phone.
- The pack is offered only to a 64-bit ARM process with at least 2.5 GB of reported memory, which is what a 3 GB phone reports, and not on a low-RAM device. Others see one line with the reason.
- After installation a self-test decodes six seconds of generated noise. Noise and speech cost about the same: 0.143 and 0.151 of real time in one desktop run. Above 80 percent of real time the dialog says that the phone is slow and how long ten seconds of speech take.
- A native library that does not load, an invalid model or a lack of memory turns the pack off and leaves the Android recognizer and typing. The dialog shows the technical cause, so that a tester can report it. A mark written before the self-test survives a native crash. After two tests that never ended, the app does not try again by itself. A new app version does.

## Spoken numbers

The model writes numbers as words, and the parsers read digits. [spokenNumbers](../android/app/src/main/kotlin/hamrah/assistant/SpokenNumbers.kt) rewrites a phrase only where one reading is possible, and the user sees the result in the preview. The [server](../server/src/Modules/Hamrah.Assistant/SpokenNumbers.cs) and the [web client](../web/src/assistant/spokenNumbers.ts) hold the same rules. The [shared fixture](../tests/fixtures/spoken-numbers.json) has a case for every rule, and all three replay it.

A transcript is rewritten before the user sees it. The text parsers then read every clause in **typed mode**, for dictated and typed text alike. This mode never changes the visible message, but a proposed title can show the digits. It differs in four ways, which the `typed` list of the fixture covers:

- Digits can be a part of a number, as in “2 million and 300 thousand”, and an amount does not need its currency.
- Counts and dates stay as written. Hours and minutes from now are the exception.
- “A quarter to eight” and “half past seven in the morning” need no word for hour.
- The guest clients keep a small amount without a scale and [ask about it](46-assistant.md#days-clock-times-and-direction). The server leaves it in words.

| Phrase | Rewritten | Left as words |
|---|---|---|
| Amount with a currency | The scale word was spoken | A missing scale, which speakers usually drop. Hundreds after a single-digit number of thousands or after millions without thousands, because people also use these for thousands of thousands. Estimates, ranges, alternatives and corrections. An amount directly after the word for and. |
| Clock time after the word for hour | Whole, half, quarter, minutes past, minutes to | Ranges, a small minute without the word for minute, invalid times |
| Day before a month name | Cardinal or ordinal within the length of the month | Two days, and the word for nine alone, which also means no |
| Count with a counter word | Two or more | One, estimates, ranges, nine alone |

```text
دویست و پنجاه هزار تومان        -> ۲۵۰٬۰۰۰ تومان
ساعت نه و نیم                    -> ساعت ۹:۳۰
بیست و پنجم آذر                  -> ۲۵ آذر
پنج تومن                         unchanged, usually five thousand
دو میلیون و پانصد تومان          unchanged, usually two and a half million
دویست هزار تا سیصد هزار تومان    unchanged, a range
جویس و پنجاه هزار تومان          unchanged, a misheard 250,000
```

One unclear amount keeps every amount in the sentence as words, so a parser never records a part of what was said. All three parsers accept only one number in a purchase. A sentence with money therefore keeps its counts and dates as words. Relax this rule in the fixture when the parsers can choose the number next to the currency. The rule for the word and comes from the model run below: in half of the clips the model misheard the first word of 250,000, and the remaining words alone would have become 50,000. Other misheard numbers can still look valid, for example another hour. Only the preview and the review can catch them.

## Verification

Run the Android unit suite. [SpeechPackTest](../android/app/src/test/kotlin/hamrah/SpeechPackTest.kt) uses a loopback server with synthetic files for download, resume, checksum and archive cases. [SpeechEngineTest](../android/app/src/test/kotlin/hamrah/SpeechEngineTest.kt) covers sessions, limits, release, self-test and failed native loading. [VoiceDialogTest](../android/app/src/test/kotlin/hamrah/VoiceDialogTest.kt) renders the dialog with a simulated engine and microphone. [SpokenNumbersTest](../android/app/src/test/kotlin/hamrah/SpokenNumbersTest.kt) runs the fixture and the parser. [VoiceInputTest](../android/app/src/test/kotlin/hamrah/VoiceInputTest.kt) covers the Android recognizer request and insertion limits. These tests do not use the network or run the real model. `thisBuildContainsTheWholeModel` compares the files inside the app with the pinned checksums.

[SpeechPhoneTest](../android/app/src/androidTest/kotlin/hamrah/SpeechPhoneTest.kt) runs the real engine and model on the Android 8 and 10 emulators in CI, without a network. Two [synthetic clips](../tests/fixtures/speech-purchase.wav) must become an expense of 2,500,000 IRR and a task at 10:30. That build keeps the x86_64 library with `-PemulatorSpeech=true`. It proves the Android side, the assets and the model, but not the arm64 library, a microphone, speed or accuracy.

The real model was run on 2026-12-24 with the official Python wheel of the same version, the same files and the same settings, on a desktop with 16 logical processors and 2 decoding threads. The model repository contains no sample recordings, and no other recordings were used. The input was synthetic: an English Windows voice speaking Persian phonemes, 48 clips and 122 seconds. This proves that files, configuration and streaming work together. It says nothing about accuracy for real speakers. The [model card](https://huggingface.co/Nimruz/Nava-Nano-v1/blob/ec74c9f56dedba177ec3e685ac945868b60c88d6/README.md) reports 4,228 wrong words of 38,272 on held-out sets, which is 11.0 percent, and 14.5 percent on development sets. It also says that memory and speed on budget phones are unmeasured.

```text
Reference                       Exact    Typical wrong transcript
دویست و پنجاه هزار تومان        4 of 8   جویس و پنجاه هزار تومان
پانصد هزار تومان اجاره دادم     3 of 8   پانصد هزار تومان اجرا دارم
فردا ساعت ده و نیم جلسه دارم    0 of 8   فردا ساعت ده و نیم جاواصر دارم
بیست و دوم بهمن                 0 of 8   بیست و دوم برمن
سلام امروز هوا سرد است          0 of 8   سهام امروز هوا سرد است
سه کیلو سیب                     0 of 8   ساکی و سیو
```

Seven of 48 clips were exact, one of them with an added final point. Thirty seconds of silence and of noise gave no text. Wrong words often look like correct Persian, so the preview is essential.

On 2026-12-30 two Persian Piper voices, whose datasets are CC0, spoke 12 sentences each with the same files and settings. They sound closer to a person than the first voice. The amount was right in most purchases. The usual errors were a lost or changed last word, such as “bought” with another ending, and a colloquial form. These are still synthetic voices.

Decoding took between 0.09 and 0.15 of the length of the speech, depending on what else the computer was doing. The model added about 150 MB to the process. A phone will be slower.

## Outstanding device checks

For V1, record device, Android version, installed language support and network state. Try Persian and English task, expense, mixed and ambiguous synthetic examples in airplane mode. Compare final text, missed units, wrong digits, wrong dates, correction count and elapsed time. Repeat with microphone denied, missing language pack, cancellation, silent timeout, app lock and rotation. Verify unchanged existing text and no automatic purchase. Never collect personal recordings or production transcripts for these checks.

For the pack, also check on the target Redmi Note 9 and one other phone: native library loading, self-test result, loading time, memory and heat, microphone level, the first use in airplane mode directly after the installation, and the app after switching away during a recording. Install the APK on one 32-bit phone and confirm that the dialog only shows the reason. Do not remove the experimental label before these results exist.

## Licenses and rollback

The app ships the model under its Apache-2.0 license without changes, together with the [notices](../android/app/src/main/assets/licenses/speech.txt), which contain the NOTICE of the model and the license texts. The dialog shows them. The library statically links ONNX Runtime 1.28.2, whose complete [notice file](../android/app/src/main/assets/licenses/onnxruntime.txt) ships too. The versions come from the build files of the pinned sherpa-onnx release and from the strings in the arm64 library. [NoticeTest](../android/app/src/test/kotlin/hamrah/NoticeTest.kt) fails when the library version changes, so that both files are reviewed again. This is an engineering inventory, not legal advice.

The AAR is not on Maven Central. [settings.gradle](../android/settings.gradle) reads that module from the GitHub release and the model from its own address, and [verification-metadata.xml](../android/gradle/verification-metadata.xml) makes the build fail if a checksum differs. Update both together.

To return to the separate download, build with `-PspeechModel=false`. To remove the pack, remove the speech package, the setup panel, the dependency, the model task, both repositories, the packaging rules and the notices. To remove dictation completely, also remove the composer action, its permission, the optional microphone feature and the service visibility declaration. Existing typed and reviewed records are unaffected.
