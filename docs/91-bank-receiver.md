# P02 · Optional Android bank message collection

D-011. Synthetic validation only. The ordinary Android app continues to support [manual intake](85-sms.md) with no SMS permission. This experiment targets guest expenses in a separate debug app. It requires no server, SMS upload, account, model, email or shared user data.

## Build and permission boundary

- From android use `./gradlew -PbankSms=true :app:testDebugUnitTest :app:assembleDebug :app:lintDebug` on an isolated test machine. This selects src/bankSms and the .sms application ID suffix for debug only. Release always uses src/manual. The output path is shared with the regular debug build, so keep the two builds in separate directories and inspect the packaged application ID and manifest before distributing anything. Never publish this build through the ordinary release workflow.
- Only the opt-in debug manifest requests [RECEIVE_SMS](https://developer.android.com/reference/android/Manifest.permission#RECEIVE_SMS). This permission is restricted and installation or runtime grant may be unavailable. Do not bypass Android restrictions. Check installer, distribution and user consent requirements separately before a wider rollout. No READ_SMS, default handler role, historical scan or message sending.
- Open guest expenses and Review bank SMS. Request system permission only after disclosure. Grant alone leaves collection off. Enter one exact sender string in Latin letters or digits and enable. Stop and clear removes the sender and all suggestions. Revoke system permission in Android settings separately. On receipt the permission must still be granted. A visible receiver panel clears preferences when opened or resumed without permission.

## Data flow and failure modes

1. The manifest receiver requires BROADCAST_SMS from the caller and checks the [SMS_RECEIVED action](https://developer.android.com/reference/android/provider/Telephony.Sms.Intents#SMS_RECEIVED_ACTION). Android grants access to incoming messages generally. Only an exact sender match for all segments can reach the parser. Sender strings are spoofable. Never treat them as payment proof.
2. Reject over 16 segments, messages over 1024 UTF-16 units, ambiguous amounts, transfers, OTPs, credits and unsupported lines. Shared synthetic Persian formats include internet and card purchases, withdrawals, balance labels, masked account metadata and optional date lines. Date lines are never used to infer a business date. No bank-specific certification.
3. Keep the chosen sender in private app preferences. Store only whole IRR and the SMS timestamp for a supported notice dated today in Tehran, allowing five minutes of positive clock skew. No body, card number, OTP, clipboard content, logs or notification. The private queue is outside the ledger and portable backup. It has no additional encryption. Keep at most 64 markers for one day. Older markers are hidden and removed on the next accepted new-day debit or explicit clearing. There is no guaranteed timed erasure.
4. Only the guest review panel shows suggestions. Opening one removes it from the visible list before review. A consumed marker still suppresses exact retries by timestamp and amount. Two identical transactions in the same millisecond can collide. An amount equal to an existing draft or purchase triggers the existing duplicate review. Dismissal, interruption or leaving review cannot post. A missed or dismissed notice may be entered manually. Confirmed purchases retain ordinary ledger, backup and voluntary transfer behavior.

## Validation and rollback

The android-sms CI job checks the receiver test report and the SMS permission in a separate build. The standard job rejects that permission. The optional APK is never uploaded by these jobs.

Run BankMessageTest in both builds and ReceiverTest in the experimental package. Verify sender mismatch, denial, disabled intake, replay after dismissal, OTP, old timestamp and valid debit. Device checks still required for real grant availability, protected broadcasts, multipart delivery, background process limits, lock screen and revocation. Use only synthetic notices. Disable and clear in the panel, revoke the permission and retain the standard app for rollback. Guest data is separate between packages.
