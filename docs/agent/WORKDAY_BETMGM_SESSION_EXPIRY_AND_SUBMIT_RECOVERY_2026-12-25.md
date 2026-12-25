# Workday (BetMGM) session expiry and Submit recovery decision model

**Status:** observed live on 2026-12-25; sanitized. **Issue:** #267 · **Parent:** #69 · **Philosophy:** `docs/STRANGLER_PATTERN.md`

This decision model represents what happened when the operator pressed Submit on the Review page after the employer session expired. It freezes the deterministic handoff and the safe recovery order. It adds no automatic Sign In, automatic Submit, tracker write or receipt.

No applicant values, resumes, emails, phone numbers, passwords, file paths or cookies appear in this document or its tests.

## Observed event

- The bound managed tab was on the Workday Review step. The listener was `ARMED`.
- The operator pressed Submit.
- The browser went to the exact bound employer sign-in route:
  `/en-US/BetMGM/login?redirect=%2Fen-US%2FBetMGM%2FjobTasks%2Fcompleted%2Fapplication`.
- The listener changed to `BLOCKED` with reason `Application identity or path changed; review before re-arming.`
- No new confirmation receipt was written. The receipt store and tracker outbox did not change for this opportunity.
- The tracker row kept its prior state: `Ready to Review`, Applied unchecked, Date Applied blank, Submission Proof blank. The local workspace application kept `preparing` with no submission evidence.
- The old Cognizant `CONFLICT` receipt and outbox entry remained untouched.

A login redirect is **not** submission proof. The redirect target is the expected confirmation path, but the employer did not show confirmation content. The application may be a saved draft or a submitted application. The signed-in account state decides which.

## Inputs

| Input | Meaning |
| --- | --- |
| `pageUrl` | Live page URL after the trusted operator Submit attempt |
| `applicationUrl` | Saved exact BetMGM Workday apply URL for the bound opportunity |
| `loginHandoff` | Pure classification of the sign-in route and its redirect target |
| `pageKind` | `LOGIN`, `APPLICATION`, `CONFIRMATION` or `OTHER` |
| `accountSubmission` | Signed-in account evidence: `SUBMITTED_VERIFIED`, `DRAFT` or `UNKNOWN` |

## Deterministic sign-in handoff classification

The classifier accepts only:

- the exact bound origin `https://betmgminc.wd5.myworkdayjobs.com`;
- the exact locale/site sign-in path derived from the saved application path, here `/en-US/BetMGM/login`;
- one `redirect` parameter that resolves to the same origin, without credentials, query or hash;
- a redirect path equal to the saved job apply path, a declared descendant step under it, or the exact confirmation path `/en-US/BetMGM/jobTasks/completed/application`.

Everything else is `HOLD` with `LOGIN_REDIRECT_OUT_OF_SCOPE`.

## Recovery order

1. **Login page, bound handoff** → `OPERATOR_SIGN_IN` (`WORKDAY_SIGN_IN_REQUIRED`).
   The listener stays `BLOCKED`; no receipt; no tracker write. The existing account-gate decision model may fill the empty sign-in email and password fields from the encrypted operator vault on this exact route. The operator completes Sign In. MFA and CAPTCHA stay operator-owned.
2. **After sign-in, signed-in application form or draft** → `AUTO_POPULATE_AND_ARM` (`REPOPULATE_DRAFT_AND_ARM`).
   The deterministic profile adapter populates the draft again, the listener is re-bound and `ARMED` only on an in-scope application page with one enabled final Submit control, and the operator presses Submit inside the fresh session window.
3. **Signed-in account already proves submission** → `RECONCILE_EXISTING_SUBMISSION` (`DO_NOT_RESUBMIT`).
   Never populate or submit again. Record the verified employer-account evidence through the operator-evidence reconcile step (`WORKDAY_OPERATOR_EVIDENCE_RECONCILIATION_DECISION_MODEL_2026-12-25.md`), which appends a distinct receipt and lets the existing tracker sync update the row without deleting old receipts.
4. **Confirmation page after sign-in without same-session attempt evidence** → `VERIFY_ACCOUNT_STATE` (`CONFIRMATION_UNVERIFIED_AFTER_LOGIN`).
   A post-login confirmation alone is not a same-session receipt. Verify the account/job state first.
5. **Unknown page or unsafe redirect** → `HOLD`.

Automated resubmission is never allowed. `operatorSubmitReady` means only that the operator may submit after deterministic population and listener arming.

## Session-window rule

Workday's guest/draft session can expire before the operator presses Submit. The operator should press Submit inside the fresh session window. A login redirect during Submit requires a fresh sign-in and a state check; it never becomes a confirmation receipt by itself.

## Determinism married to code architecture

- Pure decision model and code: `artifacts/escape-hatch/workday-submission-session.ts` — `classifyWorkdayLoginHandoff`, `decideWorkdaySubmissionRecovery`.
- Account-gate credential fill owner: `artifacts/escape-hatch/credential-vault.ts` and the existing `POST /__escapehatch/managed-assist/credentials/ensure` route in `artifacts/escape-hatch/browser-assist-control.ts`. The route accepts the exact bound sign-in handoff only for credential fill; it does not click Sign In or Submit.
- Regression proof: `artifacts/escape-hatch/workday-submission-session.test.ts`.
- Submission listener protection: `artifacts/escape-hatch/managed-submission-observer.ts` marks any out-of-scope navigation during a bound attempt as `BLOCKED`, never `CONFIRMED`.
- Profile population on the recovered draft: `docs/agent/WORKDAY_BETMGM_PROFILE_POPULATION_DECISION_MODEL_2026-12-25.md` and `artifacts/escape-hatch/workday-profile-population-adapter.ts`.

## Proof ceiling and open gates

- **Observed live (2026-12-25):** exact login redirect after operator Submit on an expired session; listener `BLOCKED`; no new receipt; tracker row unchanged; old conflicts preserved.
- **CODED/TESTED:** login handoff classification, recovery order, no-resubmit and no-false-confirmation rules, and sign-in credential fill on a synthetic login page. Synthetic tests do not prove the live sign-in, the post-login page, or the account submission state.
- **Unproven:** whether Workday holds the application as a draft or received the Submit; live sign-in; live application state after sign-in; live repopulation of the draft; the next Submit; confirmation receipt; tracker sync for this opportunity.
- **Open gate:** operator Sign In on the exact bound login page, then account-state verification before any repopulation.
