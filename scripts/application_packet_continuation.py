#!/usr/bin/env python3
"""Deterministic, non-authorizing application packet continuation selector.

Input is a sanitized *observation*, not an approval token. The selector never
fetches private data, fills forms, or submits applications. Every action is a
continuation for an admitted worker to execute and verify independently.
"""
from __future__ import annotations
import argparse
import json
from pathlib import Path
from typing import Any

SCHEMA = "escapehatch.application-packet-continuation/v1"
STATUS = {"NOT_FOUND", "RESEARCH", "RESUME_READY", "IN_PROGRESS", "SUBMITTED", "RECEIPT_UNCERTAIN"}
POSTING = {"VERIFIED_OPEN", "UNKNOWN", "CLOSED"}
PACKET = {"MISSING", "STALE", "VERIFIED"}
RECEIPT = {"UNKNOWN", "VERIFIED", "NOT_SUBMITTED"}
FORM = {"NOT_OPENED", "AVAILABLE", "UNAVAILABLE", "FINAL_REVIEW", "MANUAL_CHALLENGE"}
REQUIRED = {"schema_version", "opportunity_key", "apply_intent", "application_status", "posting_status", "source_status", "packet_status", "tracker_status", "form_status", "submission_receipt"}
SOURCE = {"AVAILABLE", "UNAVAILABLE"}
TRACKER = {"VERIFIED", "STALE", "MISSING"}

class ContinuationError(ValueError):
    pass


def _enum(doc: dict, key: str, allowed: set[str]) -> None:
    if doc[key] not in allowed:
        raise ContinuationError(f"INVALID_{key.upper()}")


def decide(doc: Any) -> dict:
    """Return ordered next actions, never subjective approval or executed proof."""
    if not isinstance(doc, dict) or set(doc) != REQUIRED:
        raise ContinuationError("INVALID_INPUT_SHAPE")
    if doc["schema_version"] != SCHEMA:
        raise ContinuationError("WRONG_SCHEMA")
    if not isinstance(doc["opportunity_key"], str) or not 3 <= len(doc["opportunity_key"]) <= 180 or "\n" in doc["opportunity_key"]:
        raise ContinuationError("INVALID_OPPORTUNITY_KEY")
    if type(doc["apply_intent"]) is not bool:
        raise ContinuationError("INVALID_APPLY_INTENT")
    for key, allowed in (("application_status", STATUS), ("posting_status", POSTING),
                         ("source_status", SOURCE), ("packet_status", PACKET),
                         ("tracker_status", TRACKER), ("form_status", FORM),
                         ("submission_receipt", RECEIPT)):
        _enum(doc, key, allowed)
    base = {"schema_version": SCHEMA, "opportunity_key": doc["opportunity_key"],
            "execution_observed": False, "mutations_authorized_by_selector": False,
            "operator_final_submit_required": True, "actions": [], "state": "CONTINUE"}
    def action(code: str, detail: str) -> None:
        base["actions"].append({"code": code, "instruction": detail})

    if not doc["apply_intent"]:
        return {**base, "state": "NO_APPLY_INTENT"}
    if doc["application_status"] == "SUBMITTED" or doc["submission_receipt"] == "VERIFIED":
        return {**base, "state": "PRESERVE_SUBMISSION", "actions": [{"code": "RECONCILE_EXISTING_RECEIPT", "instruction": "Read the existing employer receipt and tracker; do not submit again."}]}
    if doc["application_status"] == "RECEIPT_UNCERTAIN" or doc["submission_receipt"] == "UNKNOWN":
        return {**base, "state": "VERIFY_EXISTING_SUBMISSION", "actions": [{"code": "RECOVER_RECEIPT", "instruction": "Inspect employer receipt and prior application history; do not click Submit while effect uncertain."}]}
    if doc["posting_status"] == "CLOSED":
        return {**base, "state": "POSTING_CLOSED", "actions": [{"code": "RECORD_CLOSED_POSTING", "instruction": "Record verified closure and preserve any existing packet without reapplication."}]}
    if doc["posting_status"] == "UNKNOWN":
        action("VERIFY_POSTING", "Inspect the exact ATS posting and dated availability; unknown is not closed.")
    if doc["source_status"] == "UNAVAILABLE":
        action("RECOVER_PRIVATE_SOURCE", "Reuse the existing authorized private source bridge and approved material; continue independent work without asking for another upload.")
        if doc["packet_status"] != "VERIFIED":
            base["state"] = "SOURCE_RECOVERY_PENDING"
            return base  # No unsourced generation, tracker rewrite, or form advance.
    if doc["packet_status"] != "VERIFIED":
        action("GENERATE_AND_VERIFY_PACKET", "Select sourced accomplishments and LanguageEngine voice, create/refresh role-specific documents, audit claims, export PDF/DOCX and verify provider readback. No preliminary human prose-approval gate.")
    if doc["tracker_status"] != "VERIFIED" or doc["packet_status"] != "VERIFIED":
        action("UPSERT_CANONICAL_TRACKER", "Idempotently update the existing Applications row using ATS identity, preserving formulas, status, and prior evidence; read back exact row.")
    if doc["form_status"] == "UNAVAILABLE":
        action("RECOVER_MANAGED_BROWSER", "Use admitted local browser mechanism; preserve packet and tracker without pushing browser operation to operator.")
    elif doc["form_status"] == "NOT_OPENED":
        action("LAUNCH_MANAGED_FORM", "Open exact job form in an admitted browser and inspect required fields; proceed to deterministic safe filling.")
    elif doc["form_status"] == "AVAILABLE":
        action("PREFILL_SAFE_FIELDS", "Fill sourced non-sensitive fields, attach exact PDFs and verify DOM/upload acceptance; stop before terminal submission.")
    elif doc["form_status"] == "MANUAL_CHALLENGE":
        base["state"] = "OPERATOR_ONLY_EFFECT"
        action("PAUSE_AT_AUTH_CHALLENGE", "Stop only at actual login/MFA/CAPTCHA/legal attestation; preserve independent ready tasks and session state.")
    elif doc["form_status"] == "FINAL_REVIEW":
        base["state"] = "FINAL_SUBMIT_OPERATOR_ONLY"
        action("PRESENT_FINAL_REVIEW", "Expose completed form and exact attachments; do not perform terminal Submit without applicant approval.")
    if not base["actions"]:
        action("VERIFY_REVIEW_STATE", "Read back exact employer application and receipt state; never infer submission from packet status.")
    return base


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True, help="Private sanitized observation JSON")
    args = parser.parse_args()
    try:
        result = decide(json.loads(Path(args.input).read_text(encoding="utf-8")))
    except (OSError, json.JSONDecodeError, ContinuationError) as exc:
        parser.error(str(exc))
    print(json.dumps(result, indent=2))
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
