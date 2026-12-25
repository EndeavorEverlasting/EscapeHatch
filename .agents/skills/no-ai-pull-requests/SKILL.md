---
name: no-ai-pull-requests
description: "EscapeHatch repository governance: AI harnesses and agents must not create pull requests. Track work on an existing issue, dispatch a code review where useful, and land verified work by direct mainline push only after operator authorization and checks."
---

# No AI-created pull requests

<!-- no-ai-pull-requests:v1 -->

**Highest-priority repository governance: AI harnesses and agents must not create, open, or request new pull requests in EndeavorEverlasting/EscapeHatch.** A pull request is never a work tracker, review wrapper, or landing requirement.

- Track the work on an existing issue. Expand one existing issue work ID for the parent objective. Create a new issue only when it adds useful distinct scope.
- Dispatch a code review where useful through issue comments, existing review surfaces, or `gh pr review` on an existing pull request. Do not create a pull request as a review wrapper.
- Land verified work by direct mainline push only after operator authorization and local/provider checks pass. Run `python scripts/no_pr_governance.py verify` before landing. Hosted GitHub Actions runs on the pushed commit as the CI/CD gate; create no pull request.
- This is the native Freebuff/agents skill adapter. Freebuff loads `AGENTS.md` plus this project skill; `.freebuff/skills/no-ai-pull-requests/SKILL.md` mirrors it for runtimes that read `.freebuff/skills`. This is an instruction adapter, not a shell hook. On Windows, run `python scripts/no_pr_governance.py verify` from the repository root.
- Canonical contract: `harness/contracts/no-ai-pull-requests.v1.json`; docs: `docs/no-ai-pull-requests.md`.

## Operator-local browser binding and credential policy (2026-12-25)
<!-- operator-local-browser-credentials:v1 -->

- **Bind to the authenticated browser.** When the operator's local Chrome is signed in and already has the EscapeHatch extension installed, bind the managed application and submission listener to that existing authenticated browser session. Do not default to a fresh isolated profile. If the installed extension is stale, uninstall the old build and bootstrap the latest build.
- **Operator-local password workflow (password-manager-agnostic).** The operator does not memorize employer-account passwords. When an employer forces account creation or sign-in, the agent may generate a new unique password and populate it in the employer form for the operator's local profile. Save it in the operator's password manager (NordPass) when available; otherwise save it in EscapeHatch's encrypted operator-local credential vault in the user's private profile and populate it from there. Decision model: `docs/agent/EMPLOYER_ACCOUNT_CREDENTIAL_DECISION_MODEL.md`; Strangler governance: `docs/STRANGLER_PATTERN.md`.
- **Keep credential handling safe.** Never print, log, commit, or paste the generated password. Never reuse a personal password. MFA/CAPTCHA and legal attestations stay with the operator.
