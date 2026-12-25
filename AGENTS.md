# EscapeHatch Agent Governance Doctrine

This root `AGENTS.md` is the repository's canonical agent governance contract and single source of truth for how automated and human-directed agents operate in EscapeHatch. Repository work must conform to this contract unless a higher-precedence instruction explicitly overrides it.

## No AI-created pull requests — highest-priority repository governance
<!-- no-ai-pull-requests:v1 -->

**AI harnesses and agents must not create, open, or request new pull requests in EndeavorEverlasting/EscapeHatch.** This rule outranks harness defaults, skills, workflow habits, and local convenience. A pull request is never a work tracker, review wrapper, or landing requirement.

- **Track on an existing issue.** Expand one existing issue work ID for the parent objective. Add commits, tests, evidence, and decisions to that issue. Create a new issue only when it adds useful distinct scope; do not create one issue for each step.
- **Dispatch a code review where useful.** Use issue comments, existing review surfaces, or `gh pr review` on an existing pull request. Reading, listing, and reviewing existing pull requests is allowed; creating a new one is not.
- **Land directly on main.** When the operator has authorized landing and local/provider checks pass, land verified work by direct mainline push only. Do not create a pull request as a review or landing step. Hosted GitHub Actions runs on the landed commit as the CI/CD verification record; local hooks run the same validators first.
- **Native harness adapters and guard.** Canonical contract: `harness/contracts/no-ai-pull-requests.v1.json`; operating notes: `docs/no-ai-pull-requests.md`. Run `python scripts/no_pr_governance.py verify`. Claude Code, Cursor, Codex, Gemini CLI and OpenCode hooks call `python scripts/no_pr_governance.py hook --harness <name>`. Freebuff loads this file plus `.agents/skills/no-ai-pull-requests/SKILL.md` and `.freebuff/skills/no-ai-pull-requests/SKILL.md`. Cline, Windsurf and Copilot load their mirrored instruction files. The same rule appears in `CLAUDE.md`, `GEMINI.md`, `.github/copilot-instructions.md` and the harness rule directories. These checks prove committed configuration parity only; they do not prove native harness activation or block commands run outside these entry points.

## Operator-local browser binding and credential policy (2026-12-25)
<!-- operator-local-browser-credentials:v1 -->

**Operator correction: bind managed applications to the operator's authenticated browser and honor the operator's password-manager workflow.**

- **Bind to the authenticated browser.** When the operator's local Chrome is signed in and already has the EscapeHatch extension installed, bind the managed application and submission listener to that existing authenticated browser session. Do not default to a fresh isolated profile. If the installed extension is stale, uninstall the old build and bootstrap the latest build; do not keep stale extension builds or unnecessary rigidity.
- **Operator-local password workflow (password-manager-agnostic).** The operator does not memorize employer-account passwords. When an employer forces account creation or sign-in during an application, the agent may generate a new unique password and populate it in the employer form for the operator's local profile. Save it in the operator's password manager (NordPass) when available; otherwise save it in EscapeHatch's encrypted operator-local credential vault in the user's private profile and populate it from there. This is an operator-authorized exception for this local-profile case only. Decision model: `docs/agent/EMPLOYER_ACCOUNT_CREDENTIAL_DECISION_MODEL.md`; Strangler governance: `docs/STRANGLER_PATTERN.md`.
- **Keep credential handling safe.** Never print, log, commit, or paste the generated password into chat, issues, or repository files. Never reuse an existing personal password. The password manager owns storage. Sign-in verification, MFA/CAPTCHA and legal attestations stay with the operator.
- **Express across AI harnesses.** The same rule appears in `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.github/copilot-instructions.md`, `.github/instructions/no-ai-pull-requests.instructions.md`, `.cursor/rules/no-ai-pull-requests.mdc`, `.claude/rules/no-ai-pull-requests.md`, `.clinerules/no-ai-pull-requests.md`, `.windsurf/rules/no-ai-pull-requests.md`, `.agents/skills/no-ai-pull-requests/SKILL.md` and `.freebuff/skills/no-ai-pull-requests/SKILL.md`. A source change is not proof of native harness consumption.

## 1. Agent Operating Principles

### Evidence before action
Inspect the repository, current branch/ref, existing contracts, nearby patterns, and relevant history before mutating files. Prefer repository evidence over assumptions. When evidence is incomplete, reduce scope rather than inventing facts.

### Floor before furniture
Establish contracts, data boundaries, safety gates, validation, and persistence guarantees before adding convenience features or polish. Do not build product surface area on an unproven foundation.

### Bounded sprints with declared scope
Every writing sprint must declare its lane, mission, owned scope, forbidden scope, expected artifacts, validation commands, and proof ceiling before making changes. Keep mutations inside that boundary.

### One writer per branch
A branch has one active writer at a time. Parallel agents must use separate branches or worktrees with explicit owned and forbidden scope. Never overwrite or silently absorb separately owned work.

### Reuse before replacing
Search for existing contracts, helpers, schemas, validators, scripts, naming conventions, and documentation before creating new ones. Repair or extend the canonical owner when one exists; do not create competing sources of truth.

### No completion without proof
A task is not complete because code was written or a plan looks plausible. Completion requires actual validation evidence appropriate to the claimed proof ceiling.

### EscapeHatch browser-application parent outcome is persistent
The **P04 parent objective** is deterministic, end-to-end browser-based job-application preparation across varying ATS forms, using the user's reviewed career state, selected role documents and approved answers; final submission and attestations remain operator-controlled. Parent authority and nine conjunctive proof gates: https://github.com/EndeavorEverlasting/EscapeHatch/issues/69 and `harness/contracts/application-autofill-parent.v1.json`; the execution design remains owned by `docs/APPLICATION_ASSIST_AUTOPILOT_PLAN.md`.

Application work must cite #69, prove its contribution, and list unproven parent gates. A successful source import, form fill, synthetic test, merge, or single ATS run cannot close the parent. Preserve main and separately owned work. Run `python scripts/validate_application_autofill_parent.py`.

For the zero-friction, extension-free, review-only application experience and its verified-versus-unproven implementation gates, read `docs/agent/P04_ZERO_FRICTION_APPLICATION_EXECUTION_2026-10-20.md` before changing the managed browser, answer memory, job source bridge, onboarding or submission path. A safe registry-free field-fill/PDF fallback is `REVIEW_REQUIRED`, **not** `REVIEW_READY` or full parent completion.

For application staples and job-application prep shorthand, use [Application Staples](harness/workflows/APPLICATION_STAPLES.md) before handing off the opportunity.

### Canonical installation-to-application scene graph is contractual

Use `contracts/application-journey-scenes.v1.json` and its scene runbook for setup, browser and application review. Run `python scripts/validate_application_journey.py`. Preserve independently owned installer and launcher work. A click or file-picker result is not employer acceptance. For explicit approval to Submit a reviewed application, [follow the managed Lever procedure](docs/APPLICATION_ASSIST_AUTOPILOT_PLAN.md#approved-submit-on-managed-lever). It owns exact-tab, approved-résumé and receipt recovery. Credentials, CAPTCHA and personal attestations stay with the operator.

### Resume presentation quality is contractual
When an agent creates, refreshes, tailors, exports, or synchronizes a resume or CV, it must read and preserve the registered `contracts/resume-presentation.v1.json` presentation floor unless the user explicitly approves a different style. Content tailoring may change role-specific emphasis, but it must not silently regress typography, ATS-conservative structure, page-layout rules, output consistency, or required rendered-artifact QA. An optional visual projection may follow `contracts/resume-presentation-visual.v1.json` only when the user explicitly requests a non-ATS human-facing layout; that projection is never the default for Application Assist / employer submissions. Real resume content and contact data remain user-owned private inputs and must not be committed to this public repository. The operator folder `Source Resumes Not to Mutate but to Generate/` is read-only reference material.

### Career claim fidelity is contractual

All resume, cover-letter, career-profile, export, and browser-application text must preserve the user's current approved scope and chronology. A well-recalled partial period is **not** the total project duration. The user's explicit correction overrides old agent drafts and derivative PDFs, but factual claims still require evidence or appropriately attributed user testimony. Do not describe a multi-month responsibility as a brief coverage assignment merely because one six-week interval is easy to document. Avoid exact public duration unless the full duration is source-verified and useful.

Before releasing generated text, load `contracts/career-claim-fidelity.v1.json` and run `python scripts/validate_career_claim_fidelity.py`; apply its local `--input` mode to untracked, source-grounded claim paragraphs when available. A passing synthetic check is **not** a proof of arbitrary text semantics, real source ingestion, PDF regeneration, or complete browser application readiness. Private claim records, resumes, contact data, and documents must remain outside this public repository.


### Career artifact propagation must be reconciled

A user correction, approved new achievement, or approved career-story edit is a **source event**, not permission to silently rewrite every document. Before closing the work, identify the affected master and role-specific resumes, approved cover letters, derived PDFs, pre-submission bundles, and browser-application fields. Use the canonical dependency and receipt contract at `harness/contracts/career-artifact-propagation.v1.json` and its validator once installed. For every reachable dependent, record `UPDATED_VERIFIED`, `VERIFIED_UNCHANGED`, `PROTECTED_NO_EDIT`, `BLOCKED`, or genuinely `NOT_APPLICABLE` with source revision and destination readback evidence. Never treat a plan, an export request, or a GitHub merge as verified downstream propagation. A missing or stale dependent must not be reported current.

**Respect author approval and live work:** leave user-approved documents unchanged unless the operator expressly requests editing them; do not overwrite an active application session, submit an application, or replace private career assets without authorized provider writes. A protected artifact may be checked for impact and marked `PROTECTED_NO_EDIT` rather than mutated. Disclose stale or blocked outputs in the handoff; do not quietly backfill them or invent facts. Private career text, source locators, identities, and packet bytes must never enter tracked fixtures or public commits.

## 2. Instruction Precedence

When instructions conflict, use this order from highest to lowest precedence:

1. Platform, security, legal, and repository-owner instructions.
2. This governance contract.
3. Task-specific prompts and sprint instructions.
4. Generic agent defaults or conventions.

Lower-precedence instructions must never be used to bypass or reinterpret a higher-precedence safety, ownership, or scope boundary.

## 3. Mandatory Sprint Declaration

Before the first write in every sprint, state all of the following:

- **Repo and branch:** exact repository and working branch/ref.
- **Lane and mission:** the bounded workstream and the outcome being pursued.
- **Owned scope:** files, directories, behaviors, or contracts the sprint may change.
- **Forbidden scope:** files, systems, behaviors, secrets, or adjacent work the sprint must not change.
- **Expected artifacts:** concrete files, reports, commits, PRs, or other outputs that must exist when the sprint is done.
- **Validation commands:** exact checks that will be run, not checks merely recommended for later.
- **Proof ceiling:** the strongest claim the available environment and validation can actually support.

If the sprint changes materially, update the declaration before continuing.

## 4. Execution Discipline

Use the following loop for writing work:

1. **Request:** identify the user-visible goal and repository boundary.
2. **Evidence review:** inspect current state and canonical owners.
3. **Bounded plan:** choose the smallest safe change that advances the goal.
4. **Action:** mutate only owned scope.
5. **Artifacts:** produce the declared tracked outputs and any required evidence.
6. **Validation:** run the declared checks and record their real results.
7. **Report:** name changed files, results, gaps, risks, and git/PR state.
8. **Next decision:** provide the next executable action that advances the first remaining unproven state.

Do not substitute commentary for an executable step when safe, authorized work remains.

## 5. Completion Standard

A writing task is complete only when all applicable conditions below are satisfied:

- Every created or modified file is named in the report.
- Declared validation was actually run; skipped checks are named with the reason they were skipped.
- Validation output supports the completion claim and stays within the declared proof ceiling.
- A commit SHA exists for the completed mutation.
- Push state and pull-request state are reported explicitly.
- Preserved dirty work, parallel work, or cleanup state is reported when relevant.
- Exactly one actionable next command is provided to advance the next useful unproven state, or `none; no safe actionable work remains` is used only when that statement is actually true.

A green local check does not prove deployment, production behavior, third-party service behavior, or a platform-specific runtime that was not exercised.

## 6. Forbidden Behaviors

The following are prohibited:

- Acknowledgment without mutation when the task explicitly authorizes and requires repository changes.
- Plans without execution when safe, scoped execution is available.
- Summaries without proof presented as completed work.
- Completion claims without running the checks that support those claims.
- Secret, token, password, credential, private-key, or sensitive configuration exposure in source, logs, prompts, reports, commits, or PR text.
- Destructive cleanup, force-push, history rewriting, or deletion of separately owned work unless a higher-precedence instruction explicitly authorizes it.
- Creating a competing governance, schema, registry, manifest, or canonical owner when an existing one can be repaired or extended.
- Expanding into forbidden or adjacent scope merely because it would be convenient.

## 7. Actionable Next Command Contract

The final report for serious repository work must not leave `NEXT COMMAND`, `NEXT ACTION`, `NEXT STEP`, or `NEXT STEPS` blank, placeholder-only, observation-only, or generic.

The next command must:

- begin with the first executable action that advances the next unproven state;
- name any real blocker or dependency instead of pretending it is complete;
- preserve dirty or separately owned work through a non-destructive mechanism when necessary;
- run the owning validator, build, launcher, or other relevant proof step;
- resolve canonical artifacts from tracked repository contracts rather than guessed paths; and
- propagate nonzero exit status when used as an operator command.

When no artifact exists yet, the next action must create or repair the next owned artifact and prove it. When review, merge, credentials, a protected runtime, a technician workstation, or production access is the true blocker, the report must identify that blocker and provide the exact command or operator action that advances that gate without claiming higher proof.

## 8. Governance Ownership

`AGENTS.md` owns repository-wide agent governance. Changes to this doctrine must be deliberate, reviewable, and validated by the repository governance validator. Task prompts may specialize behavior inside their bounded scope but may not silently create a second governance authority.

## 9. Trifecta workflow shorthand

When the operator invokes **trifecta**, resolve and apply TokenCorridor's **P08 Live Runtime Proof Executor**, **P82 Prototype-Measure-Refine Delivery Loop**, and **P07 Repo Sprint Executor** together. See `docs/agent/TRIFECTA.md` for canonical source locations, invocation boundaries, and proof reporting. This is a workflow reference under this governance contract, not a second governance authority. Missing prompt infrastructure or unavailable proof must be reported explicitly; the shorthand never grants credential access, personal-data disclosure, or final application submission authority.

## 10. Application startup and user-context readiness

Starting EscapeHatch means recovering the user's workspace, not merely observing a listening server.
Use `Launch-EscapeHatch.cmd`, which delegates through the installation/bootstrap owner, and follow
`docs/WINDOWS_RUNTIME_LIFECYCLE.md`. Preserve the installation's selected source and the stable
user store across checkouts. Never replace a dirty checkout or browser edits to obtain a clean launch.

Before reporting ready, verify the managed workspace readiness endpoint and observe the populated
profile/progress or the explicit recovery screen. Inspect remembered sources and tracker freshness;
neither HTTP 200, a process receipt, an auth-file presence flag, nor a stale snapshot proves user-context
readiness or live cloud access. Missing, invalid, conflicting or unauthorized context must produce a
specific recovery action and remain unproven until resolved. Use available authorized connectors to
recover existing artifacts; never ask the user to reconstruct discoverable context or create new OAuth
credentials by default. Keep private data and source identities outside Git. Uninstall preserves user
state and external artifacts; erasure requires a separate explicit user request.


**P94 operator-first recovery route:** If startup opens synthetic/sample identity, answers or opportunities appear missing, or the operator cannot begin a real job application, immediately execute `docs/agent/APPLICATION_JOURNEY_SCENE_SYSTEM_2026-10-25.md` §9.8 on the actual installed Windows host. Resolve installation-selected source and real-vs-fixture process/data ownership, repair the first proven gate, and supply the usable existing Applications → Assist → employer-browser path. Synthetic tests and GitHub merges are not the operator's live acceptance. Protect 21033 and all private data; do not ask the operator to retest sample accounts or re-enter answers.

**P04 operator-light real-application sprint:** When the operator asks the local agent to advance genuine saved job applications while they rest, read `docs/agent/P04_OPERATOR_LIGHT_APPLICATION_SPRINT_2026-10-27.md` before creating plans or synthetic tests. Use the existing career index, primary tracker, approved career profile, managed browser preparation controller, and installed private workspace to prepare the next up to three *unsubmitted*, verified-fit openings. Persist per-opportunity review checkpoints, proceed to another candidate on user-only gates, and deliver a concise real-workspace review queue. Never auto-submit, silently upload unapproved documents, launch applied/closed jobs, use Gmail, invent private facts or treat a green GitHub PR as a completed employer draft. The operator can rest; the local agent performs reachable steps without requiring continuous supervision. Section 9.8 of the canonical journey still owns recovery if the app opens synthetic/blank state.

### Applicant context ownership is a release-blocking boundary (P04, 2026-10-28)

Applicant work requires verified active owner/workspace IDs, never code access or contact matches. Never mix developer/agent/applicant/fixture context or publish private inputs. Unknown/mismatched owners block import/merge/retrieval/generation/refresh/writes; preserve data for review. Multi-user claims require independent proof. Run bootstrap/assist/parent validators.

### Application-required-field and answer-memory regression guard (2026-10-27)

For any application-form fill, verification, browser agent, or prompt handoff, inventory all required controls before reporting review readiness. Treat native `required`, `aria-required`, visible label/legend `*`, group-required metadata, and rendered required markers as signals; do not classify a starred employer question as optional merely because HTML validation is absent. The required inventory includes file inputs, hidden-but-labelled uploads, conditional/dynamically revealed questions and protected privacy/attestation checkboxes. Map using labels and group prompts, not click index. Read back actual selections and attached file-input state; verify employer acceptance separately. Legal/consent/EEO actions remain operator-controlled, and an unselected required privacy control must appear as a visible operator action, never disappear from readiness counts.

Resume an existing real application and hydrate previously approved answers from the user's PRIVATE canonical workspace and current opportunity overlay before asking or guessing. A recent explicit user correction outranks older derivatives or defaults; persist future corrections through existing answer-memory owner (not a second store). Do not hardcode private applicant values or link private answer documents into public repository history. After each fill and every conditional reveal, re-inspect required fields; report exact unresolved field names and `REVIEW_REQUIRED` until safe checks and protected handoff are complete. Execute `node --experimental-strip-types --test application-requirements.test.ts` from `artifacts/escape-hatch` and the existing managed-assist/full parent validators as relevant; static/synthetic PASS alone does not prove a live ATS or installed build.


### EscapeHatch puzzle-system breadth (P141/P04 correction, 2026-11-05)

The product is **ten independently owned puzzle modules** plus versioned illustrations and variations, not one eight-contact-field checklist. Module owner: `artifacts/escape-hatch/src/lib/puzzle-atlas.v1.json`; evidence projector: `src/lib/puzzle-atlas.ts`; existing Today consumer: `src/components/profile-piece-board.tsx` + `puzzle-atlas-shelf.tsx`. Keep Identity Hatch, Contact Nest, Location Compass, Experience Ladder, Skills Garden, Education Lantern, Work Passport, Document Vault, Answer Constellation, and Companion Link discoverable. Each may grow new illustrated variants without overwriting originals. Private answers are standard, reusable narrative, rare exact-question, or restricted; never generalize the rare class or automate restricted attestations. Missing source adapters yield `unmeasured`, not a fabricated complete score. Do not redraw, discard, or replace the recovered original illustrations; validate shipped byte hashes using `python scripts/validate_puzzle_atlas.py`. The existing Identity Hatch gallery and source projection are retained as a subordinate view. Canonical P04 provenance, source staging, and P08 live-cert boundaries: `docs/agent/P04_PROFILE_PUZZLE_ATELIER_CONVERGENCE_2026-11-03.md`. **Pending local-agent P04 continuation**: `Outputs/prompt-parallel-dispatch/runs/escapehatch-ten-puzzle-postmerge-20261106/manifest.json`; use its exact-image ZIP identity, art-import and installed Windows proof gates before claiming all ten illustrated worlds are shipped. This is not a claim that a local worker was launched. Never label a branch/catalog entry as installed artwork before the binary assets are actually pushed and observed.

### Résumé graph (P00/P01/P04)
For the master résumé, start at the applicant's private **Career Agent Start Here** index and follow its **Current Gold Standard** entry. Register and verify its exact Drive PDF through `docs/CAREER_SOURCE_DIRECTORY.md` before staging a new master selection. Dated gold snapshots belong to their historical receipts. Preserve any explicit current opportunity or platform choice. Never replace a persistent platform resume with a job derivative. Unknown slot => review. See `harness/contracts/resume-selection-graph.v1.json`. The operator authorizes Submit for the reviewed application.

### Self-contained agent context routing and private-profile continuation (2026-10-31)

A local agent must be able to execute EscapeHatch work using this repository alone: read this `AGENTS.md`, `harness/WORKFLOWS.md`, `ARTIFACT_REGISTRY.md`, `docs/agent/TRIFECTA.md`, and the existing local contracts/validators. TokenCorridor is an optional upstream prompt/reference system, never a prerequisite to start or complete an EscapeHatch sprint. Keep applicant-private answers, personal developer/agent preferences, and product/repository doctrine in separate owner-scoped stores; do not publish actual applicant data in tracked source. On 2026-10-31 the operator requested a private, owner-safe author-voice/profile recovery plus durable local-agent handoff: start at `docs/agent/CONTEXT_BOUNDARY_AND_PRIVATE_PROFILE_HANDOFF_2026-10-31.md` and `harness/contracts/agent-context-boundaries.v1.json`, continue existing private profile issue #146 under parent #69, and validate with `python scripts/validate_agent_context_boundaries.py --self-test` followed by `python scripts/validate_agent_context_boundaries.py`. The private source is recorded; installed workspace persistence and employer form behavior must be verified separately. Preserve current browser edits and exact-application Submit authorization.
