# T1 · Link an existing account to a private Telegram user

AC-102. First-party account linking only. Implemented in Access, ASP.NET Core MVC and the signed-in web account panel. This does not grant Telegram a web session or access to the ledger. No Telegram-only registration, Mini App sign-in, notifications or financial commands yet. No bot token in this repository.

## Deployment

1. Apply Access migration TelegramPairing using the migration role. Grant the runtime role SELECT, INSERT, UPDATE and DELETE on access.telegram_pair. Keep database and application logs free of credentials, link URLs, codes and webhook bodies.
2. Keep Telegram__Enabled false until there is an operator-controlled HTTPS endpoint. Set Telegram__Username to the bot username without @ and Telegram__WebhookSecret to a unique random 32–256 character token using letters, digits, underscore and hyphen. Store it separately from the Telegram bot token.
3. Have the bot owner register [setWebhook](https://core.telegram.org/bots/api#setwebhook) with the matching secret_token, the deployment origin plus /v1/telegram/webhook and message updates. Preserve X-Telegram-Bot-Api-Secret-Token through the proxy. This integration uses a sendMessage response in the webhook reply. No background delivery retry. If the reply is lost, initiate a new pairing.
4. Verify with two synthetic accounts and a private chat before public enablement. Disable and restart to stop starts, confirmations and webhook processing. Remove the webhook on Telegram separately. Authenticated status and disconnect remain available. Retain the table on rollback.

## Protocol

- Use GET /v1/telegram/link for current state. An authenticated POST /v1/telegram/start replaces the pending challenge, returning a bot username and a random 256-bit base64url nonce for a [start link](https://core.telegram.org/bots/features#deep-linking). Never share this link. Only the initiating session can inspect and confirm pending state. Expiry is five minutes. Expired pending records are pruned on subsequent starts.
- Webhook handling requires HTTPS and the bot-specific secret. Only accept private non-bot messages where sender ID matches chat ID. Ignore forwarded commands, unrelated messages, expired links and replays. A valid start binds one numeric subject under a row lock and issues an eight-digit code in private chat. Only digests are retained for nonce and code. Telegram itself may retain the message and the browser may retain the link in history.
- Return to the same web session, check status, compare the numeric Telegram ID, enter the code and current Hamrah password on Hamrah only. POST /v1/telegram/confirm requires the expected subject, session, password, code and live challenge. Five code attempts per challenge. Normal account rate limits, password lockout and cookie antiforgery apply. Access locks the principal, session and pair, then serializes claims on the numeric subject. The unique partial index excludes competing confirmed links. A successful claim clears proof material.
- POST /v1/telegram/disconnect requires the linked subject and current password. Disconnect removes the link without affecting data or recalling messages. Future bot features must check active account state and link ownership immediately before each read or send. Never use a Telegram username as identity.

## Tests

[HTTP tests](../server/tests/Hamrah.Integration.Tests/TelegramTests.cs) use a synthetic webhook and PostgreSQL. Cover missing secrets, nonprivate chats, replacement, replay, invalid proof, expired challenge, occupied subject and disconnect while disabled. No request goes to Telegram. Verify real delivery and translated user flows separately.
