# Username-first registration and sign-in

Status · Temporary first-party default for web and Android. Supersedes email enrollment for this release. D-005, D-041, D-042 and D-044 still govern optional connectivity and longer-term sign-in methods. No change to session lifetimes, database schema, guest data, or the sync protocol.

## Contract

1. POST `/v1/auth/register` with username and password. Accept 3–32 ASCII letters, digits or underscores and 15–128 password characters. Validate on the server. Identity normalizes the username without regard to case. Serialize concurrent attempts for the same normalized name. A duplicate returns 409 with `username.unavailable`. This intentionally discloses availability. Do not return an owner ID or account details.
2. One transaction creates the owner, personal workspace, membership and sync head. Email remains null and unconfirmed. A 204 response issues no session. If the reply is lost, attempt sign-in with the original credentials before registering again.
3. POST `/v1/auth/login` with exactly one identifier, either username or an existing verified email, plus password and channel. Use the existing web anti-forgery flow or the Android token flow. A generated internal username cannot authenticate an email principal. Preserve failed-login limits and session revocation. Verify username-only eligibility when reading or refreshing a session.
4. Sign-in never approves import. Do not persist passwords or log credentials. A username alone cannot recover a lost password. Warn before registration. Do not send invented addresses or simulate email verification. Email enrollment and recovery endpoints remain for compatible older clients. Treat any later address attachment as a separate verified workflow.

## Acceptance and rollout

See [OpenAPI](20-openapi.json), [policy](27-access-policy.json), [server tests](../server/tests/Hamrah.Integration.Tests/UsernameTests.cs) and [connected acceptance](53-live.md). Check mixed-case lookup, concurrent registration, rejected mixed identifiers, Android refresh, cookie protection and legacy login. The web and Android test accounts must complete the cross-client sequence without mailbox access.

Deploy server first. Keep username-aware server and client access available for existing username-only owners during rollback. No SMTP settings are required for new accounts. Retain the previous email provider settings if legacy recovery is needed. There is no automatic account linking or reset via an unverified identifier.
