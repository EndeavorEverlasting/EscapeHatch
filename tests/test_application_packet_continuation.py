import copy
import sys
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from application_packet_continuation import decide, ContinuationError

BASE = dict(schema_version="escapehatch.application-packet-continuation/v1",
            opportunity_key="gem:employer:posting-123", apply_intent=True,
            application_status="RESEARCH", posting_status="VERIFIED_OPEN",
            source_status="AVAILABLE", packet_status="MISSING", tracker_status="MISSING",
            form_status="NOT_OPENED", submission_receipt="NOT_SUBMITTED")

class ContinuationTests(unittest.TestCase):
    def test_missing_packet_executes_without_prior_approval(self):
        v = decide(BASE)
        self.assertEqual([a['code'] for a in v['actions']],
                         ['GENERATE_AND_VERIFY_PACKET', 'UPSERT_CANONICAL_TRACKER', 'LAUNCH_MANAGED_FORM'])
        self.assertFalse(v['mutations_authorized_by_selector'])

    def test_stale_packet_regenerates(self):
        d = dict(BASE, packet_status="STALE", tracker_status="VERIFIED", form_status="AVAILABLE")
        self.assertEqual([a['code'] for a in decide(d)['actions']],
                         ['GENERATE_AND_VERIFY_PACKET', 'UPSERT_CANONICAL_TRACKER', 'PREFILL_SAFE_FIELDS'])

    def test_repeat_verified_packet_does_not_duplicate(self):
        d = dict(BASE, packet_status="VERIFIED", tracker_status="VERIFIED", form_status="AVAILABLE")
        self.assertEqual([a['code'] for a in decide(d)['actions']], ['PREFILL_SAFE_FIELDS'])

    def test_unknown_posting_does_not_block_packet(self):
        d = dict(BASE, posting_status="UNKNOWN")
        codes = [a['code'] for a in decide(d)['actions']]
        self.assertEqual(codes[0], "VERIFY_POSTING")
        self.assertIn("GENERATE_AND_VERIFY_PACKET", codes)

    def test_private_source_unavailable_does_not_become_upload_demand(self):
        d = dict(BASE, source_status="UNAVAILABLE")
        self.assertEqual(decide(d)['actions'][0]['code'], "RECOVER_PRIVATE_SOURCE")
        self.assertEqual(decide(d)['state'], "SOURCE_RECOVERY_PENDING")
        self.assertNotIn("GENERATE_AND_VERIFY_PACKET", [a['code'] for a in decide(d)['actions']])
        self.assertNotIn("LAUNCH_MANAGED_FORM", [a['code'] for a in decide(d)['actions']])

    def test_verified_packet_can_continue_without_source_redundancy(self):
        d = dict(BASE, source_status="UNAVAILABLE", packet_status="VERIFIED", tracker_status="VERIFIED", form_status="AVAILABLE")
        self.assertEqual([a['code'] for a in decide(d)['actions']], ["RECOVER_PRIVATE_SOURCE", "PREFILL_SAFE_FIELDS"])

    def test_submitted_no_duplicate(self):
        d = dict(BASE, application_status="SUBMITTED")
        self.assertEqual(decide(d)['state'], "PRESERVE_SUBMISSION")
        self.assertNotIn("PREFILL_SAFE_FIELDS", [a['code'] for a in decide(d)['actions']])

    def test_uncertain_effect_freezes_resubmit(self):
        d = dict(BASE, application_status="RECEIPT_UNCERTAIN")
        self.assertEqual(decide(d)['state'], "VERIFY_EXISTING_SUBMISSION")
        self.assertEqual(len(decide(d)['actions']), 1)

    def test_closed_does_not_generate(self):
        d = dict(BASE, posting_status="CLOSED")
        self.assertEqual(decide(d)['state'], "POSTING_CLOSED")

    def test_final_submit_operator_only(self):
        d = dict(BASE, packet_status="VERIFIED", tracker_status="VERIFIED", form_status="FINAL_REVIEW")
        self.assertTrue(decide(d)['operator_final_submit_required'])
        self.assertEqual(decide(d)['state'], "FINAL_SUBMIT_OPERATOR_ONLY")

    def test_mfa_operator_only_not_early_approval(self):
        d = dict(BASE, packet_status="VERIFIED", tracker_status="VERIFIED", form_status="MANUAL_CHALLENGE")
        self.assertEqual(decide(d)['state'], "OPERATOR_ONLY_EFFECT")

    def test_observation_is_not_permission(self):
        self.assertFalse(decide(BASE)['execution_observed'])
        self.assertFalse(decide(BASE)['mutations_authorized_by_selector'])
        self.assertRaises(ContinuationError, decide, {**BASE, 'authorization': True})

    def test_invalid_observations_fail_closed(self):
        for name, val in [('apply_intent', 'yes'), ('packet_status', 'GUESSED'), ('opportunity_key', '')]:
            with self.subTest(name=name):
                d = copy.deepcopy(BASE);d[name] = val
                self.assertRaises(ContinuationError, decide, d)

if __name__ == '__main__':
    unittest.main()
