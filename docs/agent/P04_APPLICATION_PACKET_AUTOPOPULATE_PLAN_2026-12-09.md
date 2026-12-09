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
- Mark artifacts DRAFT/REVIEW_REQUIRED until review and exact form requirements are satisfied. The operator need not re-enter existing approved source values. Use a single review surface with both documents and the exact opportunity, rather than many prompts.

## Phase 3 — Idempotent canonical tracker upsert

Use existing source/ledger integration, not a new tracker. Resolve exact original workbook and Applications tab from private settings. Read headers, formula columns, validation options and all relevant opportunity identities; use existing stable ATS key if available, otherwise canonicalize URL and persist an explicit key in the existing supported metadata. Handle same-employer different requisitions independently.

Upsert a single row: employer, title, work arrangement, compensation where observed, source/date, qualitative fit or grounded weighted coverage, exact application link, current résumé source and PDF, cover letter source and PDF, source receipt, next action, priority, application phase and evidence status. Preserve formulas, native validations, previous rows, prior receipts and unrelated user edits. A verified prepared packet may set Resume Ready; Ready to Apply requires reviewed/approved packet; Applied and Submitted require actual approved submission evidence. Deadline unknown stays unknown. Date found, date applied, posting freshness and artifact generation date are separate fields.

Transactional recovery: journal a private run keyed by opportunity and source revision; stages SOURCE_RESOLVED, PACKET_WRITTEN, EXPORTS_VERIFIED, TRACKER_VERIFIED, FORM_REVIEW_REQUIRED. If a write succeeds and readback times out, re-resolve exact IDs rather than duplicate. Resume at first unproved gate. Use revision/row checks or compare-and-set semantics for concurrent edits. Persist hashes and provider readbacks, not tokens or personal data in Git. A failed export must not erase a reviewed prior version. Update the ledger only with evidence-supported statuses, and reconcile artifacts if the ledger fails after generation.

## Phase 4 — Managed application auto-fill

Use existing managed browser, career-state, form taxonomy, answer cache and navigation authority. Hydrate the exact reviewed opportunity packet and reusable approved profile; map actual field labels and types, fill only authorized non-sensitive facts and attach matching files. Do not invent answers to unknown questions. Preserve user edits, handle page transitions and duplicate Submit labels safely, checkpoint recoverable state, and stop at final review. Credentials, CAPTCHA, legal or sensitive attestations and final submit remain operator-controlled under current policy. Confirm successful employer receipt before marking Submitted. Do not use prohibited contact/mail integrations.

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
