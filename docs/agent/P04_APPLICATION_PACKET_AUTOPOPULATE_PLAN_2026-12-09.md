# P04 — Application packet auto-population and tracker reconciliation

Parent: #69. Implementation owner: #260. Status: planning contract; no runtime implementation implied. This continuation extends docs/APPLICATION_ASSIST_AUTOPILOT_PLAN.md and harness/workflows/APPLICATION_STAPLES.md rather than replacing them.

## Operator outcome and trigger

A supplied job URL plus explicit intent to apply is an execution trigger, not a search request. EscapeHatch should automatically recover the exact opportunity, check whether a matching packet exists, prepare any missing or stale artifacts, update the existing application ledger, and advance into the managed form review experience. A report that the documents cannot be found is not a satisfactory terminal state if source access and preparation are available. Distinguish an informational vacancy lookup from application intent. Never infer final-submit permission from preparation intent.

## Sprint boundary

Repository: EscapeHatch; dedicated plan/application-packet-autopopulate-2026-12-09 branch, based on main. Lane: design and regression acceptance for the packet preparation and tracker integration. Owned scope: this additive plan and issue #260. Forbidden: applicant identities, private career language, source identifiers/links, private packet bytes, production settings, browser sessions, submission and independently owned work. Expected artifact: committed plan and exact-head provider readback. Validation for this documentation sprint: check parent/owner links and contract references, read back exact committed text. Native implementation validators and host tests remain implementation acceptance, not claims of this sprint.

## Phase 1 — Resolve opportunity and recover reviewed sources

- Normalize supported employer/ATS URL into provider + employer + stable posting/requisition ID; record source URL, title, dated posting observation, evidence digest, required/optional/unknown application fields and deadline only if published. Do not conflate a job detail page with a working form.
- Reconcile against the canonical application ledger, employer receipts and active session before writing. Existing submitted or ambiguous receipt states prohibit automatic reapplication. Reuse current approved exact-role packet if source revisions, employer identity and artifact hashes match.
- Obtain the approved private career fact bank, language variants, writing contract, source register, master résumé, accolades and LanguageEngine recipient/role profile from the configured private source bridge; no hard-coded private URLs, identity values, or personal content in public code/logs. Record versioned evidence IDs in private receipt only.
- Extract substantive job requirements and map each to source-grounded evidence; differentiate direct, adjacent and missing evidence. Preserve metrics, employer/period, source provenance, claim ceiling and user-attested versus corroborated evidence. Do not invent scores, framework experience, tenure, deployment/adoption or impact.

## Phase 2 — Generate a human-authored-quality packet

- Select the most relevant accomplishments, recent role evidence and independent projects. Put the strongest role-relevant evidence first. Preserve accepted distinctive phrases and natural contractions where appropriate; do not recast the author into a generic persona.
- Use approved LanguageEngine profile and Career Narrative positioning as inputs to drafting and semantic review. Reject stock adjectives, keyword stuffing, templated antitheses, invented familiarity and generic closing paragraphs. Require concrete initiative, technical decisions, context and observed outcomes. Do not claim the language estimator proves semantic truth.
- Prepare résumé, employer-specific cover letter, and observed form answer map. Clearly label anticipated interview questions separately. For an evaluator-oriented software role, use evidence of actual agent failure, inspection, correction and regression safeguards; do not embellish the example.
- Apply contracts/career-claim-fidelity.v1.json and contracts/resume-presentation.v1.json, preserving approved originals. Create employer-specific native files in the configured private destination; produce selectable-text PDF and DOCX, verify exact-source revision, extracted text, page fit, no orphan headings, no clipping, contact consistency and export hashes. Preserve versioned source IDs in private metadata.
- Mark new content DRAFT until automated claim, LanguageEngine voice, layout, PDF/DOCX and provider-readback checks qualify the packet. Do not require operator approval of each draft merely to continue safe preparation or fill sourced non-sensitive fields. The operator need not re-enter existing approved values. Present one final review surface at the actual employer submission boundary.

## Phase 3 — Idempotent canonical tracker upsert

Use existing source/ledger integration, not a new tracker. Resolve exact original workbook and Applications tab from private settings. Read headers, formula columns, validation options and all relevant opportunity identities; use existing stable ATS key if available, otherwise canonicalize URL and persist an explicit key in the existing supported metadata. Handle same-employer different requisitions independently.

Upsert a single row: employer, title, work arrangement, compensation where observed, source/date, qualitative fit or grounded weighted coverage, exact application link, current résumé source and PDF, cover letter source and PDF, source receipt, next action, priority, application phase and evidence status. Preserve formulas, native validations, previous rows, prior receipts and unrelated user edits. A verified prepared packet may set Resume Ready without a separate human prose-approval gate; Ready to Apply requires deterministic source/output/form-readiness checks rather than a subjective stylistic signoff; Applied and Submitted require actual approved submission evidence. Deadline unknown stays unknown. Date found, date applied, posting freshness and artifact generation date are separate fields.

Transactional recovery: journal a private run keyed by opportunity and source revision; stages SOURCE_RESOLVED, PACKET_WRITTEN, EXPORTS_VERIFIED, TRACKER_VERIFIED, FORM_REVIEW_REQUIRED. If a write succeeds and readback times out, re-resolve exact IDs rather than duplicate. Resume at first unproved gate. Use revision/row checks or compare-and-set semantics for concurrent edits. Persist hashes and provider readbacks, not tokens or personal data in Git. A failed export must not erase a reviewed prior version. Update the ledger only with evidence-supported statuses, and reconcile artifacts if the ledger fails after generation.

## Phase 4 — Managed application auto-fill

Use existing managed browser, career-state, form taxonomy, answer cache and navigation authority. Hydrate the exact qualified opportunity packet and reusable approved profile; map actual field labels and types, fill only authorized non-sensitive facts and attach matching files. Do not invent answers to unknown questions. Preserve user edits, handle page transitions and duplicate Submit labels safely, checkpoint recoverable state, and stop at final review. Credentials, CAPTCHA, legal or sensitive attestations and final submit remain operator-controlled under current policy. Confirm successful employer receipt before marking Submitted. Do not use prohibited contact/mail integrations.

## Acceptance and regression matrix

1. Intent + exact URL + absent packet: creates a private role-specific packet, verifies artifacts, upserts one tracker row, opens exact form review; no discovery-only terminal response.
2. Same job URL with query variants or repeat request: no duplicate row or file; reuse valid packet or refresh only stale derivatives. Same employer different requisition: separate row.
3. Previously submitted or receipt ambiguous: preserve historical evidence and prohibit duplicate submission.
4. Missing source or unsupported claim: surface exact material gap; no fabricated language or data. Source revision change invalidates affected projections only.
5. LanguageEngine/claim gate: synthetic cases for generic prose, invented metric, scope reduction, unsupported skills, loss of distinctive approved language; factual fidelity outranks surface-style scores.
6. Layout and output: synthetic one-page and two-page fixtures; exact source text parity, extractable PDF, no clipping/orphan content; corrupt or stale export blocks review readiness.
7. Tracker: exact header/validation/formula preservation, correct Date Found vs Date Applied, unknown deadline, safe status transition, idempotent readback; interrupted write recovery and concurrent edit rejection.
8. Browser: live authorized Gem form review plus distinct ATS archetype; exact attachments, mapped required fields, safe stop before final action, session recovery; never infer submitted from a click.
9. Privacy: synthetic fixtures only; redact receipts, logs, URLs with applicant identifiers and credentials; no private payloads in public Git.
10. Cross-artifact reconciliation: status independently tracks source, draft, reviewed, exported, tracker, form and receipt; no “complete” while a required gate is unproved.

## Implementation sequence and validation

Read current #69, #260, AGENTS.md, docs/APPLICATION_ASSIST_AUTOPILOT_PLAN.md, harness/workflows/APPLICATION_STAPLES.md, contracts/career-claim-fidelity.v1.json, contracts/resume-presentation.v1.json and harness/contracts/career-artifact-propagation.v1.json. Recover current canonical source/ledger bridges and managed browser owners from actual main; do not assume a filename or API. Implement one coordinator with testable adapters for sources, packet generation, export verification, ledger upsert and form handoff. Integrate rather than create parallel queues. Add deterministic synthetic fixtures and fault injection before authorized live certification.

Run python scripts/validate_application_autofill_parent.py, python scripts/validate_application_journey.py, python scripts/validate_career_claim_fidelity.py and affected implementation tests. Execute a native host dry run against an authorized live opportunity through final review, then a second ATS archetype, and prove tracker readback and interruption recovery. Record actual results by platform and gate. Parent #69 stays open until its nine conjunctive gates are established. This committed document is not implementation, host execution, or live auto-fill.

NEXT: Implement the intake coordinator and private source/ledger adapter contract under #260; run absence/staleness and idempotent upsert fixtures before managed Gem review.

## Sixth Gear continuation — eradicate redundant judgment gates (2026-12-09)

The correct parent is the applicant's explicit job URL + apply intent, under #69/#260. A handoff is an executable continuation, not a plan for the operator to execute. This scoped strengthening recognizes the difference between **automatable uncertainty** (resolve through provider read, deterministic test, bounded retry, documented fallback) and **authority-bound effects** (real external account/legal/irreversible decision). No rhetorical "human judgment" requirement may substitute for a concrete effect classification.

### Identified gates and deterministic replacements

| Former discretionary checkpoint | Concrete replacement | Operator role |
| --- | --- | --- |
| "Cannot find resume or cover letter; what next?" | Resolve private source, auto-generate missing packet and verify destination/readback | None for preparation |
| "Which of multiple promising follow-ons?" | Select first dependency-ready action in canonical sequence for the exact opportunity; preserve remaining work | None |
| "Is this prose good enough to draft/export?" | Apply sourced fact/voice/format contracts; regenerate or flag unsupported claim with a typed reason | No per-draft approval |
| "Should the agent use existing profile/answers?" | Apply already approved, opportunity-scoped non-sensitive fields; verify field semantics and DOM readback | Only genuinely new attestations |
| "Do we have to ask to sync the tracker?" | Reconcile exact existing row using stable ATS ID; preserve validations/formulas; verify provider row | None for authorized bookkeeping |
| "Do we need another environment to run tests?" | Run available native tests and record exact runtime; route only unavailable host-exclusive effects | None for admitted tests |
| "No browser here; send instructions to user" | Publish pinned agent handoff into established MoonWake transport; host recovers admission and attempts safe browser actions | Actual login/MFA if encountered |
| "Ready to Apply requires a taste-based review" | Qualification = source+claim+layout+export+form checks; human review only at terminal submission | Final Submit stays operator-only |
| "A green CI status / written plan closes the mission" | Independent proof dimensions and parent nine-gate reconciliation | None until material external action |

**Still protected:** new credential/account permission, payment, legal/EEO/eligibility or medical attestations, CAPTCHA/MFA, uncertain prior submission effects, final terminal Submit, host opt-out/protected desktop, sensitive external actions and privileged policy changes. These are not removable "judgment gates"; they are actual user/security/authority boundaries. Unknown posting status triggers verification, not an invented closed status or arbitrary standstill.

### Executable policy owner

- Versioned classifier: `harness/contracts/application-packet-continuation.v1.json`.
- Pure Python native runtime: `scripts/application_packet_continuation.py`, with a sanitized observation from the existing private source/ledger bridge.
- Adversarial regression: `python -m unittest discover -s tests -p test_application_packet_continuation.py -v`.
- Actual command: `python scripts/application_packet_continuation.py --input PRIVATE_SANITIZED_OBSERVATION.json`.
- **Selector result is a next-step recommendation, not permission or side-effect proof.** The admitted local agent consumes the action sequence and performs real source reads, document generation, tracker synchronization and managed browser actions, then requalifies provider-observed state. Never pass applicant data, signed URLs, provider tokens, real source IDs or employer session content in tracked fixtures.
- Acceptance is not the number of gates passed on paper; it is at least one genuine application packet-to-browser-review round-trip with provider readbacks, then the second ATS archetype for generalization. The canonical parent #69 stays open until all nine applicable proofs hold.

### Provenance / authority / dependency separation

- **Source truth:** Private Google Drive career bank and approved artifacts, exact file revisions and provider readback; the public repository stores contract schemas and synthetic regressions only.
- **Opportunity truth:** Exact employer-owned ATS key, dated URL observation and application field inventory, refreshed at consumption.
- **Source implementation truth:** Current EscapeHatch branch and commit, plus exact content SHA; branch presence is not merge.
- **Runtime truth:** The current conversation's Python test execution qualifies its scoped selector behavior, not automatic host execution. Local agent must verify actual Windows/WSL/browser admission and run version-pinned checks.
- **Authority:** Explicit user intent authorizes preparation and authorized ledger writes; this classifier or handoff grants no worker permission, credentials, merge right or external Submit permission.
- **Provider effects:** Drive write/readback, tracker row readback, browser upload/field observation and ATS submission receipt are separate statuses.

### Successor first instruction

Recover current #260 and #69, exact branch/head, source bridge, previous unsubmitted application row and private job packet by stable opportunity identity. Run selector and native tests; for each emitted safe action execute it, capture durable proof, update the private ledger, then re-run the selector. Continue across available safe lanes even if the browser host is unavailable. Stop only at a typed operator-only effect or genuine unavailable provider permission. Publish exact-head changes through the repo's normal one-writer/PR path; do not equate publication with the approved browser session actually consuming the handoff.

**Current proof ceiling for this amendment:** provider-committed contract and code, native sandbox tests for the selector, no claimed host dispatch, full product integration or ATS submission.
