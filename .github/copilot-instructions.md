# Repository governance — GitHub Copilot entry point

<!-- no-ai-pull-requests:v1 -->

**Highest-priority repository governance: AI harnesses and agents must not create, open, or request new pull requests in EndeavorEverlasting/EscapeHatch.** A pull request is never a work tracker, review wrapper, or landing requirement.

- Track the work on an existing issue. Expand one existing issue work ID for the parent objective. Create a new issue only when it adds useful distinct scope.
- Dispatch a code review where useful through issue comments, existing review surfaces, or `gh pr review` on an existing pull request. Do not create a pull request as a review wrapper.
- Land verified work by direct mainline push only after operator authorization and local/provider checks pass. Run `python scripts/no_pr_governance.py verify` before landing. Hosted GitHub Actions runs on the pushed commit as the CI/CD gate; create no pull request.
- This is the instruction-only adapter for GitHub Copilot; no shell hook is claimed. See `.github/instructions/no-ai-pull-requests.instructions.md`.
- Canonical contract: `harness/contracts/no-ai-pull-requests.v1.json`; docs: `docs/no-ai-pull-requests.md`.
