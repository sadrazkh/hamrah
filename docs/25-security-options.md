# Authentication and protection alternatives

**Status** — Architecture decision record for D-041–D-049. Reassess the open operational choices before enabling cloud access.

[Spec index](AGENTS.md) · [Decision register](01-product.md) · [Delivery evidence](41-server.md)

## Decision matrix

| Area | Options and trade-offs | Chosen direction |
|---|---|---|
| Sign-in | Passkeys bind to a relying party but require compatible authenticators and a stable origin. Passwords require abuse controls and recovery. Google availability varies. SMS adds delivery and carrier risk. Email links alone make mailbox access decisive. | Passkey first, verified email and password fallback, optional Google. Defer SMS sign-in. Preserve independent Telegram onboarding. |
| Guest transition | Creating anonymous server users introduces retention and connectivity requirements. Destructive import makes an incorrect link hard to undo. | Local-only first. Prove destination ownership, preview conflicts and ask before any transfer. |
| Identity platform | A complete OIDC service eases federation but brings protocol, maintenance and licensing trade-offs. Handwritten credential storage introduces avoidable risk. | ASP.NET Core Identity with first-party sessions. Revisit OIDC for federation or external clients. |
| Session lifecycle | Stateless access alone complicates prompt revocation. Central validation costs a lookup but can stop a device or channel. | Short-lived credentials with an authoritative session, rotating refresh grants and revocation checks. Device lock is independent. |
| Telegram | Implicit links by phone, email or username risk attaching the wrong owner. Verified Telegram launch data identifies the Telegram party only. | One-use, time-bound, two-sided proof with an explicit destination. |
| Encryption | OS isolation is lightweight. App-level database keys improve at-rest protection but complicate background work. Server-readable cloud storage supports bot, search and authorized inference. End-to-end encryption would require client processing or explicit controlled disclosure for these features. | Protect transport, cloud disks and backups, restrict server access and defer separate field encryption. No E2EE promise. |
| Recovery | Provider and device keys make daily access convenient. Independent backup secrets allow recovery after loss but cannot be reconstructed by support. | Separate operational, session, storage and export keys. Issue single-use recovery codes and offer a second login method. |
| AI and SMS | Local execution reduces disclosure. Cloud processing adds cost and independent retention. | Independent opt-ins, local SMS extraction, scoped provider requests, immediate deletion of temporary audio. |
| API boundary | Client hiding, opaque identifiers and registered queries alone cannot establish entitlement. | Check request, workspace, object, field and channel permissions including at commit and at deferred delivery. |

## Decisions still required

Select the production relying-party domain, package identity, signing custody, email provider, key management system, retention for temporary text and logs, notification preview policy and supported banks. Test user recovery and low-memory behavior before advertising protection. A user's cloud recovery, local database access and decryption of a portable backup are distinct capabilities.

## Related artifacts

- [26-security-design.md](26-security-design.md)
- [28-privacy.html](28-privacy.html)
- [03-ai.md](03-ai.md)

## Technical references

- [developer.android.com — passkeys](https://developer.android.com/identity/passkeys)
- [learn.microsoft.com — passkeys](https://learn.microsoft.com/en-us/aspnet/core/security/authentication/passkeys/?view=aspnetcore-11.0)
- [pages.nist.gov — sp800 63b](https://pages.nist.gov/800-63-4/sp800-63b.html)
- [developers.google.com — verify google id token](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token)
- [learn.microsoft.com — identity api authorization](https://learn.microsoft.com/en-us/aspnet/core/security/authentication/identity-api-authorization?view=aspnetcore-11.0)
- [core.telegram.org — telegram login](https://core.telegram.org/bots/telegram-login)
- [documentation.openiddict.com — introduction](https://documentation.openiddict.com/introduction)
- [documentation.openiddict.com — token storage](https://documentation.openiddict.com/configuration/token-storage)
- [www.keycloak.org — configuration production](https://www.keycloak.org/server/configuration-production)
- [learn.microsoft.com — overview customers ciam](https://learn.microsoft.com/en-us/entra/external-id/customers/overview-customers-ciam)
- [cheatsheetseries.owasp.org — Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)
- [telegram.org — privacy](https://telegram.org/privacy#6-3-bots)
- [core.telegram.org — webapps](https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app)
- [www.postgresql.org — encryption options](https://www.postgresql.org/docs/18/encryption-options.html)
- [github.com — sqlcipher android](https://github.com/sqlcipher/sqlcipher-android)
- [developer.android.com — keystore](https://developer.android.com/privacy-and-security/keystore)
- [cheatsheetseries.owasp.org — HTML5 Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/HTML5_Security_Cheat_Sheet.html)
- [developer.mozilla.org — extractable](https://developer.mozilla.org/en-US/docs/Web/API/CryptoKey/extractable)
- [www.rfc-editor.org — rfc9106](https://www.rfc-editor.org/rfc/rfc9106.html)
- [cheatsheetseries.owasp.org — Cryptographic Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html)
- [learn.microsoft.com — overview](https://learn.microsoft.com/en-us/aspnet/core/security/data-protection/configuration/overview?view=aspnetcore-11.0)
- [cheatsheetseries.owasp.org — Forgot Password Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html)
- [support.google.com — 10208820](https://support.google.com/googleplay/android-developer/answer/10208820?hl=en)
- [owasp.org — 0xa1 broken object level authorization](https://owasp.org/API-Security/editions/2023/en/0xa1-broken-object-level-authorization/)
- [graphql.org — security](https://graphql.org/learn/security/)
- [learn.microsoft.com — anti request forgery](https://learn.microsoft.com/en-us/aspnet/core/security/anti-request-forgery?view=aspnetcore-11.0)
- [learn.microsoft.com — security](https://learn.microsoft.com/en-us/aspnet/core/signalr/security?view=aspnetcore-11.0)
- [learn.microsoft.com — authn and authz](https://learn.microsoft.com/en-us/aspnet/core/signalr/authn-and-authz?view=aspnetcore-11.0)
