import importlib.util
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]


def load_guard():
    spec = importlib.util.spec_from_file_location("no_pr_governance", ROOT / "scripts" / "no_pr_governance.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class NoPullRequestGovernanceTests(unittest.TestCase):
    def setUp(self):
        self.guard = load_guard()

    def test_committed_entry_points_and_hooks_agree(self):
        result = self.guard.verify()
        self.assertEqual(result["errors"], [])
        self.assertEqual(result["entry_points"], 11)
        self.assertEqual(result["hooks"], 5)

    def test_blocked_pr_creation_commands(self):
        blocked = [
            "gh pr create --title demo --body text",
            "gh pr new --title demo",
            "hub pull-request -m demo",
            "glab mr create --title demo",
            "gh api repos/EndeavorEverlasting/EscapeHatch/pulls -f title=change",
            "gh api --method POST repos/EndeavorEverlasting/EscapeHatch/pulls",
            "gh api graphql -f query='mutation { createPullRequest(input:{}) { pullRequest { number } } }'",
            "curl -X POST https://api.github.com/repos/EndeavorEverlasting/EscapeHatch/pulls -d '{}'",
        ]
        for command in blocked:
            with self.subTest(command=command):
                self.assertIsNotNone(self.guard.blocked_reason(command))

    def test_allowed_issue_review_and_mainline_commands(self):
        allowed = [
            "gh issue view 69",
            "gh issue comment 69 --body evidence",
            "gh issue create --title scope --body detail",
            "gh pr view 261",
            "gh pr list",
            "gh pr review 261 --comment --body review",
            "gh api repos/EndeavorEverlasting/EscapeHatch/pulls/261/reviews -X POST -f body=review",
            "git push origin HEAD:main",
            "python scripts/no_pr_governance.py verify",
        ]
        for command in allowed:
            with self.subTest(command=command):
                self.assertIsNone(self.guard.blocked_reason(command))

    def test_hook_responses_by_harness(self):
        payload = {"tool_input": {"command": "gh pr create --title demo"}}
        command = self.guard.command_from_payload(payload)
        cursor_out, cursor_code, _ = self.guard.hook_response("cursor", command)
        self.assertEqual(cursor_code, 0)
        self.assertEqual(cursor_out["permission"], "deny")
        claude_out, claude_code, _ = self.guard.hook_response("claude", command)
        self.assertEqual(claude_code, 0)
        self.assertEqual(claude_out["hookSpecificOutput"]["permissionDecision"], "deny")
        generic_out, generic_code, generic_err = self.guard.hook_response("generic", command)
        self.assertIsNone(generic_out)
        self.assertEqual(generic_code, 2)
        self.assertIn("BLOCKED", generic_err)


if __name__ == "__main__":
    unittest.main()
