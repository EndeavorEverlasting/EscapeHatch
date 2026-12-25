# Workday (BetMGM) profile population decision model — My Experience to Review

**Status:** observed live through the Review step on the installed Windows host (2026-12-25); sanitized. **Issue:** #267 · **Parents:** #69, #266 · **Philosophy:** `docs/STRANGLER_PATTERN.md`

This decision model represents the live exploration of the BetMGM Workday application after the traversal model reached Review. It freezes safe profile population into deterministic code: `artifacts/escape-hatch/workday-profile-population.ts`. The operator/manual path remains available as fallback.

No applicant values, resumes, emails, phone numbers, file paths or passwords appear in this document or its tests.

## Purpose

Workday profile fields repeat across applications. Agents should not re-decide them from scratch each run. The model decides:

- which facts to copy from the approved private profile;
- which fields must stay blank because the fact is missing or contradictory;
- which Workday skill search terms map to exact displayed pills;
- which gates stay operator-owned.

## Inputs and trust boundary

- **Reviewed résumé:** an approved, reviewed résumé file must exist before an upload action. The model emits a file name only from caller input; the file itself stays in the private profile.
- **Experience:** employer, title, optional location, current flag, month-year dates, optional description. Dates use `MM/YYYY`. A current role must not have an end month. A past role must have an end month.
- **Education:** school, degree, optional field of study, optional GPA, optional four-digit start/end years. Missing optional values are omitted, never invented.
- **Skills:** approved skill labels. The cold map translates an approved label to the exact Workday search query and displayed pill. Unknown labels hold.
- **Links:** websites and LinkedIn must be `https` URLs without credentials; LinkedIn must be on `linkedin.com`.
- **Application questions:** approved answers keyed by a stable question identity. Required questions without an approved answer hold. Optional unanswered questions are left blank.
- **Voluntary disclosures:** listed fields are left blank. They stay operator-owned.
- **Legal attestation:** the terms checkbox action is planned only when the caller supplies explicit current operator authorization. Otherwise the model holds.

## Per-step plan

### MY_EXPERIENCE

1. Upload the reviewed résumé.
2. Fill each experience entry in order; select current and fill `MM/YYYY` dates.
3. Fill each education entry in order; omit absent optional fields.
4. For each approved skill, emit `ADD_SKILL` with the cold query/pill pair.
5. Fill valid website and LinkedIn links.
6. Hold on missing required facts, invalid dates, current role with an end month, unsupported skill, or unsafe link.

Observed host behavior frozen into the model:

- Skills search input is `id=skills--skills` (`Type to Add Skills`).
- Typing alone is not enough; press Enter, then wait for remote results.
- A selected skill renders as a pill with text `<Workday pill>, press delete to clear value.`
- Never use `ctrl+a` inside the open skills dropdown: it selects all result checkboxes.
- Clicking a pill selects it; pressing Delete removes only that selected pill.
- Search query and pill label differ. Example: `Python` -> `Python (Programming Language)`; `SQL` -> `Structured Query Language (SQL)`; `Technical Documentation` -> `Technical Documents`.

### APPLICATION_QUESTIONS

- Emit one `ANSWER_REQUIRED_QUESTION` per approved non-empty answer.
- Hold `MISSING_REQUIRED_ANSWER` when a required question has no approved answer.
- Leave optional blank answers alone.
- Preferred pronouns and salary expectations are not inferred.

### VOLUNTARY_DISCLOSURES

- Emit `LEAVE_VOLUNTARY_BLANK` for veteran status, gender, Hispanic or Latino, and race fields.
- Record `VOLUNTARY_DISCLOSURES` as an operator gate.
- Plan `CHECK_TERMS_ATTESTATION` only after explicit current operator authorization; otherwise hold `ATTESTATION_NOT_AUTHORIZED`.
- Never auto-fill EEO answers from a guess.

### REVIEW

- Emit only `OPERATOR_SUBMIT`.
- Record `FINAL_SUBMIT` as an operator gate.
- Never plan a field fill or an automated Submit from Review.

## Holds

`UNSUPPORTED_STEP`, `RESUME_NOT_REVIEWED`, `MISSING_EXPERIENCE_REQUIRED`, `INVALID_WORKDAY_MONTH`, `CURRENT_ROLE_HAS_END_MONTH`, `INVALID_EDUCATION_YEAR`, `UNSUPPORTED_SKILL`, `INVALID_LINK`, `MISSING_REQUIRED_ANSWER`, `ATTESTATION_NOT_AUTHORIZED`.

A hold is reported; the lifecycle does not retry around it or invent a value.

## Determinism married to code architecture

- Pure planner: `artifacts/escape-hatch/workday-profile-population.ts` — `planWorkdayProfilePopulation(step, input)`, `WORKDAY_SKILL_PILLS`.
- Live adapter: `artifacts/escape-hatch/workday-profile-population-adapter.ts` — maps reviewed profile records to planner input, classifies the bound BetMGM Workday page with `classifyWorkdayTraversal`, executes supported actions (skill pills, text inputs, current-role checkbox, links, work-experience month/year inputs, education year inputs, degree listbox selection, and field-of-study search selection), and returns an outcome for every planned action: `executed` or `unexecuted` with a reason. Degree matching enforces the degree level and reports `degree_option_ambiguous` instead of guessing between options. Existing values are never overwritten (`existing_value_conflict`). The `FINAL_SUBMIT` gate stays in `operatorGates` but does not block preparation readiness; final Submit remains operator-owned.
- Live preparation wiring: `browser-assist-control.ts` `/prepare` calls the adapter for BetMGM Workday, includes `workdayPopulation` with `executedActions` and `unexecutedActions` in the response, and adds holds/unresolved action outcomes/operator gates (except `FINAL_SUBMIT`) to `pendingManual`. Existing generic field filling and document staging still run.
- Regression proof: `artifacts/escape-hatch/workday-profile-population.test.ts` and `workday-profile-population-adapter.test.ts`.
- Traversal and ordered steps: `artifacts/escape-hatch/workday-traversal.ts` (#267).
- Submission listener and re-arm: `artifacts/escape-hatch/managed-listeners.ts`, `managed-submission-observer.ts`.
- Operator gates stay in the operator surface: final Submit, legal attestations, MFA, CAPTCHA, voluntary disclosures.

## Proof ceiling and open gates

- **Observed live (2026-12-25, private run):** three experience entries, one education entry, résumé PDF, eight skills with observed pill labels, two websites, LinkedIn URL, seven approved application answers, terms checkbox under operator authorization, Review page reached, Submit unclicked, listener re-armed to `ARMED`. All eight skill pills exist on My Experience; Review shows the first four plus a `MORE (3)` toggle, which hides Project Management, JavaScript, and Structured Query Language (SQL). No skill was lost.
- **Verified live (2026-12-25):** Google Sheets OAuth was reconnected; token refresh and tracker snapshot refresh succeeded (`capturedAtUtc` updated). The prior Cognizant outbox entry no longer reports `AUTH_REQUIRED`; it reports `CONFLICT` because its receipt origin/path does not match the tracked Cognizant row.
- **CODED/TESTED:** pure planner, adapter mapping/classification, per-action executed/unexecuted outcomes, safe field/skill/link/checkbox execution, work-experience month/year and education year execution, degree dropdown and field-of-study picker execution with ambiguity protection, `/prepare` blocker wiring without the `FINAL_SUBMIT` gate, and Google token refresh retry in the tracker reader and outbox writer. Synthetic tests do not prove every Workday field action executes live.
- **Live bound-tab check (2026-12-25, private run):** the bound tab was on the Review step, so no My Experience picker controls were present. The managed `/prepare` call on that tab reported only `OPERATOR_SUBMIT` as unexecuted and left Submit untouched; live picker execution on My Experience remains unobserved.
- **Not proven:** live browser execution of planner text, date, current-role, education, degree, link, and answer actions; final Submit; confirmation receipt; Drive sync on submit; and any provider effect after Submit.
- **Open gate:** the old Cognizant outbox conflict needs operator review; final Submit remains untouched.

## Next action

Extend the live adapter to the remaining planner actions after a live comparison on My Experience. Keep Submit operator-only and validate each action against the bound BetMGM Workday page.
