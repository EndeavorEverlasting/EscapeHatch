# Employer account credential decision model

**Status:** CODED and TESTED (synthetic). HOST_CERTIFIED and live provider effects are separate. **Issue:** #266 · **Parent:** #69 · **Philosophy/provenance:** `docs/STRANGLER_PATTERN.md`

## Objective

When an employer application form forces account creation or sign-in, get past that gate safely and repeatably, then continue the application up to the operator's final review. The credential source is password-manager-agnostic: use the operator's password manager (for example NordPass) when available; otherwise use EscapeHatch's encrypted operator-local vault.

## Observed inputs

| Input | Meaning |
| --- | --- |
| `operatorAuthorized` | Operator explicitly asked to pass this account gate in this run |
| `applicationBound` | Live page belongs to the selected saved opportunity |
| `boundOrigin` / `pageOrigin` | Exact saved application origin and live origin |
| `accountEmail` | Approved `identity.email` from the operator's private preferences |
| `createAccount` / `createAccountTermsVisible` | Employer account-creation terms control is visible |
| `operatorAuthorizedAccountTerms` | Operator explicitly authorized the account-creation terms checkbox in this run |
| `passwordManagerAvailable` / `passwordManagerProvider` | An operator password manager is available to fill |
| `vaultCredentialExists` | Encrypted vault already holds a password for this origin and account |
| `visiblePasswordInputs` / `emptyPasswordInputs` | Visible enabled password controls; empty ones are fill targets |
| `challengeVisible` | Visible CAPTCHA, MFA or verification-code challenge |

## Decision lifecycle (ordered, deterministic)

1. `operatorAuthorized` false → **HOLD** `OPERATOR_NOT_AUTHORIZED`.
2. `applicationBound` false → **HOLD** `APPLICATION_NOT_BOUND`.
3. origin mismatch → **HOLD** `ORIGIN_MISMATCH`.
4. `challengeVisible` true → **HOLD** `CHALLENGE_REQUIRES_OPERATOR`.
5. empty `accountEmail` → **HOLD** `ACCOUNT_EMAIL_MISSING`.
6. account terms visible and not operator-authorized → **HOLD** `CREATE_ACCOUNT_CONSENT_REQUIRED`.
7. no empty visible password field → **HOLD** `PASSWORD_FIELD_UNAVAILABLE`.
8. `passwordManagerAvailable` true →
   - `USE_PASSWORD_MANAGER(provider)`
   - `FILL_ACCOUNT_FORM(PASSWORD_MANAGER)` — the operator password manager fills; EscapeHatch does not intercept the vault secret.
9. Otherwise →
   - `ENSURE_VAULT_CREDENTIAL(createIfMissing = !vaultCredentialExists)`
   - `FILL_ACCOUNT_FORM(OPERATOR_VAULT)`

Every hold stops the lifecycle before a password is generated, stored or filled.

## Credential contract

- **Generation:** 20 characters, random, at least one lowercase, uppercase, digit and special character; satisfies the common Workday rule (upper, lower, digit, special, 8+). Never reuses a personal password.
- **One password per employer origin and account.** The same employer host reuses its stored password on return.
- **Encryption at rest:** AES-256-GCM per entry, per-entry key derived with HKDF from a random 32-byte vault key. On Windows the vault key is protected with the operator's DPAPI CurrentUser scope. A raw key file exists only for non-Windows hosts and synthetic tests.
- **Location:** the operator's private profile (`%LOCALAPPDATA%\EscapeHatch\credential-vault.v1.json` and `credential-vault.key.dpapi`). Never in Git or the public cockpit.
- **Metadata only:** API responses return `created`, `filled` labels, decision steps and `value: 'redacted'`. Passwords never enter responses, receipts, logs, chat or snapshots.
- **Fill rule:** only empty, visible, enabled email (`data-automation-id="email"`) and password fields on the exact bound origin. The bot trap (`beecatcher`) is never touched. Existing values are never overwritten.
- **Consent:** the account-creation terms checkbox is clicked only with an explicit operator-authorized flag for that run.

## Session-expiry sign-in handoff (Workday BetMGM, 2026-12-25)

After a Submit on an expired employer session, Workday can show the exact bound sign-in route with a redirect into the bound application or its confirmation path. The existing account gate may fill the empty email and password fields on that exact route from the operator vault. The operator completes Sign In. A login redirect is never submission proof: the listener stays `BLOCKED`, no receipt is written, and signed-in account state decides whether to repopulate a draft or reconcile an existing submission. See [`WORKDAY_BETMGM_SESSION_EXPIRY_AND_SUBMIT_RECOVERY_2026-12-25.md`](WORKDAY_BETMGM_SESSION_EXPIRY_AND_SUBMIT_RECOVERY_2026-12-25.md).

## After the gate

The lifecycle does not submit the job application. After the account gate, the normal application steps continue: fill approved profile fields, attach reviewed documents, advance through Workday steps, and stop at the final Review step for the operator. Final Submit stays operator-only.

## Proof ceiling

- Synthetic fixture tests prove password policy, encryption at rest, tamper failure, metadata redaction, decision holds and form fill.
- Source typecheck proves compile only.
- Real provider effects (account created, sign-in, resume parsed, step progression) require live observation in the managed browser and are recorded separately in issue #266.
