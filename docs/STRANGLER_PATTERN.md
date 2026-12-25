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
