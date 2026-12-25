# Workday (BetMGM) traversal reconciliation — before state to Review

**Status:** observed live through the Review step on the installed Windows host (2026-12-24 to 2026-12-25); sanitized. **Issue:** #267 · **Parents:** #69, #264, #266 · **Philosophy:** `docs/STRANGLER_PATTERN.md`

This document is the before-state model. Non-deterministic reasoning explored the real Workday pages once. The deterministic code in `artifacts/escape-hatch/workday-traversal.ts` freezes the repeatable parts of that understanding.

No applicant values, answers, emails, phone numbers, file paths or passwords appear in this document.

## Route map and exact scope

| Item | Value |
| --- | --- |
| Host | `https://betmgminc.wd5.myworkdayjobs.com` |
| Saved apply URL path | `/en-US/BetMGM/job/Remote-New-Jersey/Project-Manager_JR100818/apply` |
| Observed step container | `/en-US/BetMGM/job/Remote-New-Jersey/Project-Manager_JR100818/apply/applyManually` |
| Expected confirmation path (not observed) | `/en-US/BetMGM/jobTasks/completed/application` |
| Scope rule | Exact origin, exact job path, or a descendant under that job path. Everything else is out of scope and holds. |

Workday keeps the multi-step form in a single-page container under `/apply/applyManually`. Step identity therefore comes from page headings and host-owned control anchors, not from the URL path alone.

## Step-by-step before state

| Step | What was observed | Selector and control anchors | Deterministic handling | Non-deterministic or operator boundary |
| --- | --- | --- | --- | --- |
| `ACCOUNT_GATE` | Employer forced account creation before the application steps. Create Account showed email, password, verify-password and an account-terms checkbox. Creating the account signed the operator in. No email verification appeared in this run. | `createAccountSubmitButton`, `signInSubmitButton`, `[data-automation-id="noCaptchaWrapper"]` (not a challenge), `[data-automation-id="beecatcher"]` (bot trap) | Classify the gate, detect a real challenge only, skip the bot trap, store and fill one generated credential per employer origin and account | Operator authorized this gate and the account-terms checkbox. Password source is password-manager first, encrypted operator vault otherwise (#266). CAPTCHA, MFA and recovery stay operator-only. |
| `MY_INFORMATION` | Profile fields, city and postal code, state and phone device type selects, a multi-level "How Did You Hear About Us?" dropdown, a prior-employment radio, and Save and Continue. Phone needed national 10-digit normalization. | `bottom-navigation-next-button`, `pageFooterNextButton`; custom dropdowns are buttons that expand to list items | Field fill, select and order handling; classify the step and require the next control | Answer content and assumptions come from the operator's private profile and session. Agent-chosen answers were flagged for operator review. |
| `MY_EXPERIENCE` | Resume upload opened the operating-system file chooser. The helper `/attach` endpoint returned `manual_required`. The reviewed resume PDF was uploaded with the native dialog; Workday showed "Successfully Uploaded!". Work Experience and Education sections stayed empty and Save and Continue still passed. | Resume file input; `pageFooterNextButton` | Recognize file-input work as an adapter capability, not a blind DOM write; keep the reviewed document selection in the private profile | Operator must review the attached resume and any added experience entries. Resume content and private paths never enter Git. |
| `APPLICATION_QUESTIONS` | Seven required custom dropdowns: work authorization, gaming license, sponsorship, involuntary BetMGM player-account closure, age 21 or older, prior BetMGM/MGM/Entain work, and a close or related relationship with an employee. Optional preferred pronouns and minimum base salary were left blank. | Expandable buttons with list-item options; Save and Continue next control | Stable question identity and ordered dropdown interaction; missing required control is a hold | Every answer is operator-private. Several were agent assumptions and are listed for review on the Review page. |
| `VOLUNTARY_DISCLOSURES` | Voluntary EEO fields (veteran, gender, Hispanic or Latino, race) were left blank because saved wording did not map unambiguously to Workday options. A required "I have read and understand the above statements." checkbox was checked under operator instruction to advance. The page includes a Use of AI notice. | Checkbox and Save and Continue next control | Required-control inventory; foreground click capability for Chromium checkboxes; do not auto-check attestations without explicit operator authorization | Attestations and EEO choices remain operator-owned and must be reviewed on the Review page. |
| `REVIEW` | Step 5 of 5. Review listed the uploaded resume. Back and Submit were visible. Submit was not clicked. The submission listener was bound to the existing tab and reported `ARMED`. | `pageFooterSubmitButton` with label "Submit" | Classify as `REVIEW`; `nextStep` is null; any automated advance returns `OPERATOR_SUBMIT_REQUIRED` | Final Submit is operator-only. No receipt exists until the operator submits. |
| `CONFIRMATION` | Not observed. Expected only on the completion path or with the thank-you selector. | `/en-US/BetMGM/jobTasks/completed/application`, `[data-automation-id="thankYouMessage"]` | Classify as `CONFIRMATION`; reconciliation only, no advance | Submission receipt reconciliation stays operator-evidence based. Drive and tracker sync after submit are not yet wired. |

## Observed failure log and fixes

| Symptom | Cause | Fix | Commit |
| --- | --- | --- | --- |
| Account gate reported a CAPTCHA challenge | `noCaptchaWrapper` was treated as a real challenge | Challenge locator now accepts only real reCAPTCHA, hCaptcha, Turnstile or verification-code controls (#266) | `5681717` |
| Earlier fill populated a hidden bot-trap field | `beecatcher` matched the generic field filter | Bot-trap fields are never fill targets (#266) | `6b6780e` |
| Workday steps reloaded with old listener selectors | Hot-reloaded runtime kept a cached listener with the old adapter | Bump listener implementation version so the cached handle is replaced without closing the tab (#264) | `d3a8583` |
| `/attach` could not upload the resume | Workday file input opens a native dialog and rejects scripted attachment | Native file chooser upload in the managed browser; reviewed PDF staged and checked in the private profile | live run, #264 |
| Dropdown values did not stick | Workday custom dropdowns are buttons, not native selects | Expand the button and click the exact list item | live run, #264 |
| Checkbox click did not register | Chromium needed a foreground click for the custom checkbox | Foreground click at the verified element position | live run, #266 |

## Determinism married to code architecture

- Exact URL scope, step classification, selector anchors, ordered transitions and holds: `artifacts/escape-hatch/workday-traversal.ts`.
- Profile population plan, skill query-to-pill mapping, missing-fact holds and operator gates: `artifacts/escape-hatch/workday-profile-population.ts` (#267), frozen from [`WORKDAY_BETMGM_PROFILE_POPULATION_DECISION_MODEL_2026-12-25.md`](WORKDAY_BETMGM_PROFILE_POPULATION_DECISION_MODEL_2026-12-25.md).
- Submission adapter selectors, continuation prefix and confirmation path: `submissionAdapter()` in `artifacts/escape-hatch/managed-listeners.ts`.
- Challenge locator and encrypted credential vault: `artifacts/escape-hatch/credential-vault.ts`.
- Field inspection, honeypot skip and required-control inventory: `artifacts/escape-hatch/managed-form.ts`.
- Receipt and attempt state machine: `artifacts/escape-hatch/managed-submission-observer.ts`.
- Parity tests: `artifacts/escape-hatch/workday-traversal.test.ts` checks the model against the adapter and this document; `artifacts/escape-hatch/workday-profile-population.test.ts` checks the population planner against its decision model.

## Non-determinism married to decision models

- Employer account gate: `docs/agent/EMPLOYER_ACCOUNT_CREDENTIAL_DECISION_MODEL.md` and `artifacts/escape-hatch/employer-account-lifecycle.ts`.
- Operator browser binding and auth provenance: `docs/agent/OPERATOR_BROWSER_BINDING_DECISION_MODEL.md` and `artifacts/escape-hatch/operator-browser-binding-lifecycle.ts`.
- Private answer content, assumptions flagged for review, account-terms consent, attestations and the final Submit remain human or decision-model choices, never hardcoded runtime behavior.

## Proof ceiling and open gates

- Observed live: scope, account gate, steps 1 through 5, resume upload acceptance, required question progression, terms checkbox, Review page state and listener arming.
- Not observed: final Submit, confirmation page, submission receipt, Google Drive artifact sync, tracker writeback, operator-browser binding adapter on a real host.
- Synthetic tests and typecheck prove `CODED` and `TESTED` only. Host certification and live cutover stay separate.
