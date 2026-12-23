# No AI-created pull requests — EscapeHatch repository governance

**Owner:** `EndeavorEverlasting/EscapeHatch` · **Contract:** `no-ai-pull-requests/v1`

## Rule

**AI harnesses and agents must not create, open, or request new pull requests in `EndeavorEverlasting/EscapeHatch`.** This is highest-priority repository governance. It outranks harness defaults, skills, workflow habits, and local convenience. A pull request is never a work tracker, review wrapper, or landing requirement.

EscapeHatch is a public repository with a public user base. Open pull requests that predate this rule are stale review surfaces. Do not open new ones. Triage old ones into issues and land verified work directly on `main`.

## Work routing

- **Track on an existing issue.** Expand one existing issue work ID for the parent objective. Add commits, tests, evidence, and decisions to that issue. P04 work still cites parent issue #69 and its proof gates.
- **Create a new issue only when it adds useful distinct scope.** Do not create one issue for each small step.
- **Dispatch a code review where useful.** Use issue comments, existing review surfaces, or `gh pr review` on an existing pull request. Reading, listing, and reviewing existing pull requests is allowed. Creating a new one is not.
- **Land directly on main.** When the operator has authorized landing and the checks below pass, land verified work by direct mainline push only. Do not create a pull request as a review or landing step.
- **Keep existing safety, privacy, release and P04 gates separate.** This rule is not application submission authority, credential access, or permission to bypass existing validators.

## CI/CD gates

The repository keeps its CI/CD checks and uses them with direct mainline landing:

- Local pre-commit (`.githooks/pre-commit`): feature ontology, governance doctrine, no-PR governance, product version, repository promotion and harness validators.
- Local pre-push (`.githooks/pre-push`): the same validators plus `git diff --check` against the exact pushed commit.
- Hosted GitHub Actions (`.github/workflows/harness.yml`, `.github/workflows/promotion.yml` and the application workflows): triggered by the push to `main`. Hosted checks are a separate fact from the local run.
- `python scripts/no_pr_governance.py verify` must pass before landing.

Use a feature branch or worktree for isolation if needed, then land by fast-forward or compare-and-swap push to `main`. Do not use a pull request as the merge mechanism.

## Canonical source and native harness adapters

The machine-readable contract is [`harness/contracts/no-ai-pull-requests.v1.json`](../harness/contracts/no-ai-pull-requests.v1.json). The same rule is written into the files each harness loads first:

| Runtime | Entry point | Execution guard |
| --- | --- | --- |
| Universal / Freebuff | `AGENTS.md` | Native skill `.agents/skills/no-ai-pull-requests/SKILL.md` and `.freebuff/skills/no-ai-pull-requests/SKILL.md`; instruction-only, no shell hook claimed |
| Claude Code | `CLAUDE.md`, `.claude/rules/no-ai-pull-requests.md` | `.claude/settings.json` `PreToolUse` on `Bash` |
| Cursor | `.cursor/rules/no-ai-pull-requests.mdc` | `.cursor/hooks.json` `preToolUse` on `Shell` |
| Codex | `.codex/hooks.json` + `AGENTS.md` | `.codex/hooks.json` `PreToolUse` on `Bash` |
| Gemini CLI | `GEMINI.md` | `.gemini/settings.json` `BeforeTool` on `run_shell_command` |
| OpenCode | `AGENTS.md` | `.opencode/plugins/no-pr-governance.js` `tool.execute.before` on `bash` |
| GitHub Copilot | `.github/copilot-instructions.md`, `.github/instructions/no-ai-pull-requests.instructions.md` | Instruction-only |
| Cline | `.clinerules/no-ai-pull-requests.md` | Instruction-only |
| Windsurf | `.windsurf/rules/no-ai-pull-requests.md` | Instruction-only |

The hook adapters call the same guard, `python scripts/no_pr_governance.py hook --harness <name>`. They block PR-creation commands while allowing issue changes, existing-PR reads and reviews, tests, commits and direct mainline pushes. They also block GitHub API writes to the collection `/pulls` endpoint and GraphQL `createPullRequest`.

Checks:

```sh
python scripts/no_pr_governance.py verify
python scripts/no_pr_governance.py check-command --command "gh pr create --title test"
python scripts/no_pr_governance.py check-command --command "gh issue comment 69 --body evidence"
python -m unittest discover -s tests -p 'test_no_pr_governance.py' -v
```

## Limits and proof ceiling

- A harness loads repository hooks only when it supports them, the project is trusted where required, and the operator or harness does not bypass hooks. This repository does not change account settings or install user-level hooks.
- Instruction files require the receiving harness to load its own entry point. A file is not proof of native session consumption.
- `check-command` and the harness guards inspect shell command text. They are guardrails, not a network sandbox; an agent that ignores governance and runs outside these entry points is not technically stopped by this repository alone.
- The local checks prove that committed entry points and hook configs exist and agree. They do not prove native activation, provider-side prevention, hosted CI results, or account-level enforcement.
