# Workday (BetMGM) operator-evidence submission reconciliation decision model

**Status:** implemented and live-verified on 2026-12-25; sanitized. **Issue:** #267 · **Parent:** #69 · **Philosophy:** `docs/STRANGLER_PATTERN.md`

This decision model represents what happens when a Workday submission is real but the listener did not capture a same-session receipt. In the observed case, the session expired during Submit: Workday redirected to sign-in, the listener went `BLOCKED`, and no receipt was written. After sign-in, Workday showed `Application Submitted — Thank you for applying!` and the signed-in Candidate Home / My Applications page showed the exact saved job as submitted.

The fix is an **operator-evidence reconcile step** in EscapeHatch. It records the employer-account confirmation as a distinct receipt source and lets the existing tracker outbox update the tracker row. It never resubmits the application, never edits the employer page, never writes to the employer, and never deletes old receipts or old outbox conflicts.

No applicant name, email, phone, address, password, cookies, file paths or private account values appear in this document, its code or its tests.

## Observed live evidence (2026-12-25)

- Sign-in redirect after the operator pressed Submit: `/en-US/BetMGM/login?redirect=%2Fen-US%2FBetMGM%2FjobTasks%2Fcompleted%2Fapplication`.
- After sign-in, same tab: completion page `/en-US/BetMGM/jobTasks/completed/application` showed `Application Submitted` and `Thank you for applying!`; no Submit control was present.
- Candidate Home / My Applications showed `Active (1)` for `Project Manager`, `JR100818`, status `Under Review`, Date Submitted `December 25, 2026`.
- Listener state: `BLOCKED`, reason `Application identity or path changed; review before re-arming.`, receipt `null`.
- Durable receipt store before reconciliation: 6 receipts, 0 for this opportunity. Outbox: 1 old `CONFLICT` (Cognizant `taleo-20261031T043130Z`) and 5 `SYNCED` (Broadcastwell). The old conflict stays.

## Inputs

| Input | Meaning |
| --- | --- |
| `operatorConfirmed` | The operator explicitly confirms the live employer-account evidence |
| `saved` | Saved workspace opportunity id, exact apply URL, role, current status, any reconciliation conflict |
| `liveUrl` | URL of the bound live managed tab |
| `pageEvidence` | Table rows read from the exact bound employer account page, limited to the saved job/requisition |
| `existingReceipts` | Durable receipts for this opportunity, to prevent duplicate or conflicting evidence |
| `now` | Observation time in ISO format |

## Deterministic rules

The decision model lives in `artifacts/escape-hatch/workday-operator-evidence.ts`. The receipt schema lives in `artifacts/escape-hatch/src/lib/submission-reconciliation.ts`.

1. **Operator confirmation is required.** A missing or false confirmation returns `OPERATOR_CONFIRMATION_REQUIRED`.
2. **Exact saved opportunity only.** The saved apply URL must be the exact BetMGM Workday job apply path `/en-US/BetMGM/job/.../apply` with a `JR` requisition suffix. A local reconciliation conflict returns `APPLICATION_RECONCILIATION_CONFLICT`.
3. **Exact signed-in employer account page only.** The live tab must be on the same Workday origin at `/en-US/BetMGM/userHome`. The apply form, login page and completion page alone do not supply the durable row needed here. Mismatches return `EMPLOYER_ACCOUNT_PAGE_REQUIRED` or `EMPLOYER_ACCOUNT_EVIDENCE_REQUIRED`.
4. **Exact My Applications row only.** The page evidence must contain exactly one row whose posting path is `/en-US/BetMGM/job/<saved job slug>`, whose title matches the saved role, and which contains the exact requisition. Zero or multiple matches return `ACCOUNT_APPLICATION_NOT_FOUND` or `ACCOUNT_APPLICATION_AMBIGUOUS`.
5. **Submitted status only.** Exactly one row cell must be `Under Review` or `Submitted`. Other or missing statuses return `APPLICATION_STATUS_NOT_SUBMITTED` or `ACCOUNT_STATUS_AMBIGUOUS`.
6. **One valid submitted date.** Exactly one row cell must parse as a real calendar date (`December 25, 2026` or ISO). Missing, invalid, ambiguous or future dates return `ACCOUNT_SUBMITTED_DATE_REQUIRED`, `ACCOUNT_SUBMITTED_DATE_AMBIGUOUS` or `SUBMITTED_DATE_IN_FUTURE`.
7. **No duplicate evidence.** A different receipt for the same opportunity, or a listener receipt with the same attempt id, returns `SUBMISSION_ALREADY_RECORDED`. An identical operator-evidence receipt is idempotent and is not appended twice.
8. **Receipt identity.** `sessionId = operator-evidence-workday`; `attemptId = operator-workday-<requisition>-<submittedDate>`; `source = operator_confirmed_account_evidence`; `evidenceCode = OPERATOR_CONFIRMED_SUBMITTED_IN_ACCOUNT`. The receipt stores only `operatorEvidence = { kind, pagePath, jobTitle, requisition, applicationStatus, submittedDate }`. It uses the saved apply path as `applicationPath`, so existing workspace reconciliation and tracker binding work unchanged.
9. **Append-only durable write.** `appendSubmissionReceiptFile` uses the existing receipt-store lock and atomic rename, preserves every old receipt object (including extra legacy provenance fields), appends the new receipt, and is idempotent for the same attempt id. A conflicting attempt id returns `RECEIPT_CONFLICT`.
10. **Existing tracker sync.** The receipt is passed to `enqueueSubmissionSync`. The existing outbox writes `Status = Submitted`, checks `Applied?`, writes the employer-account `Date Submitted` as the Date Applied, and writes `Submission Proof = Employer Confirmed`. Google Sheets post-write readback remains mandatory. Other outbox entries, including the old Cognizant `CONFLICT`, are left untouched.
11. **Local projection.** On verified sync, `reconcileSubmissionReceipts` marks the workspace application `applied` with the operator-evidence receipt as `submissionEvidence`.
12. **No employer mutation.** The reconcile route only reads the bound page, the local workspace, the receipt store and the outbox. It has no click, submit, navigation, credential or employer-write action.
13. **Hot-reload receipt-schema safety.** `ManagedListeners.implementationVersion` is `10`. A hot-reloaded runtime replaces an older cached listener so its receipt reader accepts the new operator-evidence source. The replacement does not close, navigate or alter the employer tab.

## Flow

| Step | Action |
| --- | --- |
| 1 | Operator signs in and opens the employer account page that shows the saved job as submitted |
| 2 | Operator presses **Record verified submission from employer account** (or calls `POST /__escapehatch/managed-assist/submissions/record-verified` with `confirmed: true`, saved `opportunityId` and exact saved `url`) |
| 3 | Server reads only the matching My Applications row, runs the decision model and returns `operator_evidence_hold` with a code on any mismatch |
| 4 | On pass, the server appends one operator-evidence receipt, enqueues the existing tracker sync, and returns the receipt and scoped sync status |
| 5 | The outbox updates the tracker row and the workspace projection; Google Sheets readback reports `SYNCED` or a named conflict |

## Determinism married to code architecture

- Pure decision model and code: `artifacts/escape-hatch/workday-operator-evidence.ts` — `decideWorkdayOperatorEvidence`, `buildWorkdayOperatorEvidenceReceipt`, `inspectWorkdayAccountEvidence`, `parseWorkdayDisplayDate`, `parseWorkdayJobIdentity`.
- Receipt schema and parser: `artifacts/escape-hatch/src/lib/submission-reconciliation.ts`.
- Append-only receipt writer: `artifacts/escape-hatch/managed-listeners.ts` — `appendSubmissionReceiptFile`.
- Tracker date selection: `artifacts/escape-hatch/tracker-writeback.ts` — operator evidence uses the employer-account submitted date; listener receipts keep observation-time semantics.
- Loopback route and UI control: `artifacts/escape-hatch/browser-assist-control.ts` (`/submissions/record-verified`), `artifacts/escape-hatch/src/components/managed-browser-assist.tsx`.
- Regression proof: `artifacts/escape-hatch/workday-operator-evidence.test.ts`.
- Related models: `docs/agent/WORKDAY_BETMGM_SESSION_EXPIRY_AND_SUBMIT_RECOVERY_2026-12-25.md`.

## Proof ceiling and open gates

- **Observed live:** employer completion dialog and My Applications row for the exact saved job; listener `BLOCKED` with no receipt; old Cognizant conflict present.
- **CODED/TESTED (synthetic):** evidence matching, every hold code, receipt parsing, append-only preservation and idempotency, operator-evidence tracker plan, synthetic DOM extraction.
- **Live-verified effects:** operator-evidence receipt persisted; new outbox entry synced; Google Sheets row updated with Status `Submitted`, Applied checked, Date Applied `2026-12-25`, Submission Proof `Employer Confirmed`; workspace application `applied` with operator-evidence receipt; old receipts and old Cognizant conflict preserved. Live results are recorded in the operator report, not in this static document.
- **Not claimed:** no resubmission, no employer write, no native MoonWake Twelfth Gear host-adapter certification, no tracker conflict repair for the unrelated old Cognizant entry.
