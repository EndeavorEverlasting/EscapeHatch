# Strangler Pattern — philosophy, provenance and governance (EscapeHatch)

**Owner:** `EndeavorEverlasting/EscapeHatch` · **Parent:** issue #69 · **First coded example:** #266

## Philosophy

Agent and operator reasoning is non-deterministic. It is good at handling a new page once. It is not a reliable runtime.

The Strangler Pattern turns repeated, safe, already-understood steps into deterministic code:

1. **Reason once.** Operator or agent reasoning explores the messy real page and writes down a **decision model**: inputs, holds, transitions, exceptions and proof.
2. **Freeze the model.** The model becomes a reviewed document and issue. Changing it requires changing the document and its tests.
3. **Code the model.** Deterministic code executes the same lifecycle the same way every time. Browser selectors and host permissions stay in capability-checked adapters. Pure decisions stay pure.
4. **Keep the old path alive.** The manual or operator path remains available as fallback until the new path shows parity on real evidence.
5. **Strangle gradually.** Observe, compare in shadow, certify the real provider effect, then cut over. Unknown effect is a HOLD, never a blind replay.

Short form: **non-determinism designs the decision model; determinism runs the lifecycle.**

## Provenance

- The name comes from Martin Fowler's StranglerFigApplication pattern: new code grows around an old path until the old path is no longer needed.
- The cross-project owner is MoonWake: `docs/agent/WORKFLOW-STRANGLER-GOVERNANCE.md`, `harness/contracts/workflow-strangler.v1.json`, the private observation ledger (`workflow_strangler.py`, `.moonwake/strangler/events.jsonl`) and Strangler graduation issues #877 / #1099. MoonWake Twelfth Gear (#1404) records the harness ingress pattern `STRANGLER_DETERMINISTIC_STEPS_REPLACE_AGENT_PROCEDURE`.
- EscapeHatch applies the same pattern inside its own repository. It does **not** create a second MoonWake ledger, scheduler or prompt-group runner. EscapeHatch evidence stays in EscapeHatch issues, docs, tests and the operator's private profile.

## Governance

- **Evidence before code.** The decision model names observed inputs, holds and proof before code lands.
- **Graduation stages** follow the MoonWake vocabulary: `OBSERVED → CODED → TESTED → SHADOW_PARITY → HOST_CERTIFIED → CUTOVER_APPROVED`. A local test proves `CODED`/`TESTED` only. It never proves `HOST_CERTIFIED` or a live provider effect.
- **Fallback stays.** The operator/manual path remains until independent live readback and the operator accept cutover. A held step is reported, not retried around the hold.
- **No secrets in public.** Passwords, session cookies, private emails and private profile paths never enter Git, issues, comments, receipts or chat. Only the operator's private profile holds secrets, encrypted at rest.
- **Operator boundary.** Final application Submit, legal attestations, MFA, CAPTCHA and account recovery stay with the operator. The only exception is an explicit, current operator instruction for a named gate; it is scoped to that gate and never reused by inference.
- **Exact scope.** Every automated lifecycle step runs only on the exact bound origin and opportunity. Origin mismatch, path drift or unknown state holds the effect.
- **One writer, one owner.** Reuse the existing EscapeHatch owner modules (`browser-assist-control.ts`, `managed-listeners.ts`, `credential-vault.ts`, `employer-account-lifecycle.ts`). Do not add a parallel runner.
- **Model-code parity.** A decision-model change and its code/test change land together in one issue. A drift between the document and code is a defect.

## Worked example: employer account gate

- Decision model: [`docs/agent/EMPLOYER_ACCOUNT_CREDENTIAL_DECISION_MODEL.md`](agent/EMPLOYER_ACCOUNT_CREDENTIAL_DECISION_MODEL.md)
- Pure decision code: `artifacts/escape-hatch/employer-account-lifecycle.ts`
- Capability adapter: `artifacts/escape-hatch/credential-vault.ts` and the `POST /__escapehatch/managed-assist/credentials/ensure` route in `artifacts/escape-hatch/browser-assist-control.ts`
- Regression test: `artifacts/escape-hatch/credential-vault.test.ts`

## No-PR mainline operating model for every EscapeHatch sprint

This rule covers all domains, lifecycles, goal sets, operators, hosts and platforms. It extends the highest-priority rule in `AGENTS.md` and `harness/contracts/no-ai-pull-requests.v1.json`.

- **Issues are the work record.** Expand an existing issue work ID. Add commits, tests, evidence and decisions to it. Create a new issue only for distinct useful scope. Review and converge through issue comments and existing review surfaces.
- **Land verified work by direct mainline push.** After explicit operator authorization and passing local checks, push to `main` and read back the landed commit through the provider. Never create, open or request a pull request. Never stop at an open pull request.
- **Keep proof layers separate.** Report verified, implemented, committed, pushed, provider-read-back, hosted-check and live-observed states independently. A local test or a push is not host installation, provider effect or hosted CI proof.
- **Closers and future sprints.** The Closers stages (verify, repository evidence, scout, integrate, dispatch) execute against the issue work record and mainline. A blocked native walker or missing adapter is reported as a gap and walked manually with real evidence. No fabricated stage receipts.

## Deterministic code architecture and non-deterministic decision models

| Layer | Nature | What belongs here |
| --- | --- | --- |
| Decision model | Non-deterministic reasoning, frozen as a reviewed document | Operator intent, observed page inputs, answer assumptions, holds, exceptions, consent boundaries, proof ceiling |
| Deterministic lifecycle code | Pure functions and capability adapters | URL scope, step classification, ordered transitions, selector anchors, vault crypto, state machines, redaction |
| Host adapter | Capability-checked platform glue | Browser attachment, file dialogs, extension bootstrap, provider readback |
| Operator surface | Human authority | Final Submit, attestations, MFA, CAPTCHA, account recovery, EEO choices, review of flagged assumptions |

Non-determinism designs the decision model. Determinism runs the lifecycle. A runtime loop must not make policy choices, and a decision model must not carry hidden code drift. Model and code changes land together with parity tests.

## Operator browser binding and auth provenance

- **Preferred browser first.** Bind every lifecycle and job application to the operator's chosen browser and its existing authenticated session. Do not silently use a fresh isolated profile or a different browser.
- **Flag missing auth or configuration.** Emit explicit provenance flags and an operator prompt when sign-in is missing, unknown, on another browser or not attachable, or when the preferred browser or extension is missing or stale.
- **Stale extensions are replaced.** Bootstrap the latest extension build; do not keep old builds.
- **Decision model:** [`docs/agent/OPERATOR_BROWSER_BINDING_DECISION_MODEL.md`](agent/OPERATOR_BROWSER_BINDING_DECISION_MODEL.md) and `artifacts/escape-hatch/operator-browser-binding-lifecycle.ts` (#268).
- **Credentials stay password-manager-agnostic.** NordPass or another operator password manager when available; otherwise the encrypted operator-local vault (#266).

## Platform-agnostic convergence

- **One model, many adapters.** The pure decision modules take observed inputs and a platform label. Platform-specific browser discovery, file dialogs, extension install and provider calls stay in capability adapters. A new host or platform consumes the same model instead of forking the lifecycle.
- **Existing execution entry points only.** Reuse the managed browser control route, the operator vault, the submission observer, issue workflows and CI. Do not create a parallel ledger, scheduler or runner.
- **Provider-grounded terminal gates.** Push to `main`, then read back the exact HEAD and file blob through the GitHub API (for example MoonWake `scripts/provider_grounded_mainline.py::inspect_mainline` or `gh api`). Hosted GitHub Actions runs on the landed commit are the CI record; local checks are not hosted proof.
- **Worked example: Workday traversal.** Before-state reconciliation in [`docs/agent/WORKDAY_BETMGM_TRAVERSAL_RECONCILIATION_2026-12-25.md`](agent/WORKDAY_BETMGM_TRAVERSAL_RECONCILIATION_2026-12-25.md); deterministic step model in `artifacts/escape-hatch/workday-traversal.ts` (#267).
- **Worked example: Workday profile population.** Decision model in [`docs/agent/WORKDAY_BETMGM_PROFILE_POPULATION_DECISION_MODEL_2026-12-25.md`](agent/WORKDAY_BETMGM_PROFILE_POPULATION_DECISION_MODEL_2026-12-25.md); pure planner in `artifacts/escape-hatch/workday-profile-population.ts` with regression test `workday-profile-population.test.ts` (#267).
