#!/usr/bin/env python3
"""Compile the locked Staging cutover from privately reviewed metadata. Offline only."""
import argparse
from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import re
import sys
import uuid

MANUAL = Path(__file__).resolve().parents[2] / "supabase/manual-migrations/20261025000001_audit_v2_cutover.sql"
MANUAL_SHA = "4b15a0c743987f640ff258b22a91d84de229119b66d185eb3e8f69805166c093"
CAPTURE_SHA = "52328b88e8ef3d14ed2569d3bb10dd8083c8be1c29d1e5763a50aa91c68f1ff6"
STAGING_TARGET = "db0bc9a10510849fc7dd0023ae6cb3236fb2dc58c4954b49edc35630dec198f7"
LOCK = b"LOCK TABLE public.audit_events IN ACCESS EXCLUSIVE MODE;\n"
GATES = {
    "a_deployed", "b_deployed", "old_jobs_drained", "writer_verifier_control_readback",
    "staging_target_verified", "owner_exact_cutover_approved", "production_full_backup_gate_unchanged",
}


def require(condition):
    if not condition:
        raise ValueError("invalid_staging_cutover_input")


def sha(data):
    return hashlib.sha256(data).hexdigest()


def digest(value):
    return isinstance(value, str) and re.fullmatch(r"[0-9a-f]{64}", value)


def utc(value):
    require(isinstance(value, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}(?:Z|\+00:00)", value))
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def capture_ctes(capture):
    before, anchor, after = capture.decode().partition("\nSELECT 'care_staging_audit_seal_v1'::text AS probe_version,")
    original = "current_user='supabase_read_only_user' AND NOT pg_catalog.row_security_active('public.audit_events'::regclass)"
    require(anchor and before.startswith("WITH selected AS MATERIALIZED (")
            and "payload_base64" in after and before.count(original) == 1)
    return before.replace(original, original.partition(" AND ")[2])


def compile_guard(binding, release, manual, capture, now):
    require(sha(manual) == MANUAL_SHA and sha(capture) == CAPTURE_SHA and manual.count(LOCK) == 1)
    require(manual.count(b"SET LOCAL lock_timeout = '5s';") == 1
            and manual.count(b"SET LOCAL statement_timeout = '30s';") == 1)
    require(set(binding) == {
        "schema", "scope", "provider_target_sha256", "source_query_sha256", "capture_receipt_sha256",
        "source_time_utc", "expires_utc", "row_count", "canonical_bytes", "canonical_sha256",
        "offline_restore_match",
    } and binding["schema"] == "care-staging-audit-cutover-capture-binding:1"
        and binding["scope"] == "staging_audit_only_not_full_backup"
        and binding["offline_restore_match"] is True
        and binding["provider_target_sha256"] == STAGING_TARGET and binding["source_query_sha256"] == CAPTURE_SHA
        and digest(binding["capture_receipt_sha256"]) and digest(binding["canonical_sha256"]))
    require(type(binding["row_count"]) is int and 1 <= binding["row_count"] <= 2048
            and type(binding["canonical_bytes"]) is int and 2 <= binding["canonical_bytes"] <= 1560000)
    source, expiry = utc(binding["source_time_utc"]), utc(binding["expires_utc"])
    require(expiry - source == timedelta(hours=14) and source <= now < expiry)
    require(set(release) == {
        "schema", "scope", "provider_target_sha256", "capture_receipt_sha256", "source_cutover_sql_sha256",
        "cutover_uuid", "release_open_utc", "release_close_utc", "evidence", "database", "operator_role",
    } and release["schema"] == "care-staging-audit-cutover-approved-release:1"
        and release["scope"] == "isolated_staging_audit_exception_only"
        and release["provider_target_sha256"] == STAGING_TARGET
        and release["capture_receipt_sha256"] == binding["capture_receipt_sha256"]
        and release["source_cutover_sql_sha256"] == MANUAL_SHA)
    for field in ("database", "operator_role"):
        require(re.fullmatch(r"[a-z_][a-z_0-9]{0,62}", release[field]))
    evidence = release["evidence"]
    require(isinstance(evidence, dict) and set(evidence) == GATES and all(map(digest, evidence.values()))
            and len(set(evidence.values())) == len(GATES))
    cutover = uuid.UUID(release["cutover_uuid"])
    require(cutover.version == 4 and str(cutover) == release["cutover_uuid"])
    start, end = utc(release["release_open_utc"]), utc(release["release_close_utc"])
    require(source <= start < end <= expiry and end - start <= timedelta(minutes=15) and now < end)
    release_sha = sha(json.dumps(release, sort_keys=True, separators=(",", ":")).encode() + b"\n")
    guard = f"""
-- The session settings bind reviewed evidence. Independently authenticate the
-- provider endpoint before connecting, including TLS hostname verification.
DO $staging_audit_recovery_guard$
DECLARE stats_count integer; allowed boolean; actual_bytes integer; actual_digest text;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed'
    OR current_database() <> '{release["database"]}'
    OR session_user <> '{release["operator_role"]}' OR current_user <> session_user
    OR pg_catalog.row_security_active('public.audit_events'::regclass)
    OR current_setting('care_record.audit_cutover_verified_staging_host', true) IS DISTINCT FROM '{STAGING_TARGET}'
    OR current_setting('care_record.audit_cutover_staging_recovery_receipt', true) IS DISTINCT FROM '{binding["capture_receipt_sha256"]}'
    OR current_setting('care_record.audit_cutover_id', true) IS DISTINCT FROM '{cutover}'
    OR current_setting('care_record.audit_cutover_evidence', true) IS DISTINCT FROM '{release_sha}'
  THEN RAISE EXCEPTION 'staging_audit_recovery_binding_missing'; END IF;
  IF clock_timestamp() < '{start.isoformat()}'::timestamptz
    OR clock_timestamp() >= '{end.isoformat()}'::timestamptz
  THEN RAISE EXCEPTION 'staging_audit_recovery_window_closed'; END IF;
  {capture_ctes(capture)}
  SELECT a.n, a.allowed, pg_catalog.octet_length(x.payload),
    pg_catalog.encode(pg_catalog.sha256(x.payload), 'hex')
    INTO stats_count, allowed, actual_bytes, actual_digest
  FROM allow AS a CROSS JOIN aggregate AS x;
  IF clock_timestamp() >= '{end.isoformat()}'::timestamptz
  THEN RAISE EXCEPTION 'staging_audit_recovery_window_closed'; END IF;
  IF allowed IS DISTINCT FROM true OR stats_count IS DISTINCT FROM {binding["row_count"]}
    OR actual_bytes IS DISTINCT FROM {binding["canonical_bytes"]}
    OR actual_digest IS DISTINCT FROM '{binding["canonical_sha256"]}'
  THEN RAISE EXCEPTION 'staging_audit_recovery_snapshot_drift'; END IF;
END;
$staging_audit_recovery_guard$;

""".encode()
    before, lock, after = manual.partition(LOCK)
    return before + lock + guard + after, release_sha


def read_bounded(path):
    with path.open("rb") as stream:
        contents = stream.read(32769)
    require(len(contents) <= 32768)
    return contents


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binding", type=Path)
    parser.add_argument("release", type=Path)
    parser.add_argument("capture_query", type=Path)
    args = parser.parse_args()
    sql, _ = compile_guard(json.loads(read_bounded(args.binding)), json.loads(read_bounded(args.release)),
                           MANUAL.read_bytes(), read_bounded(args.capture_query), datetime.now(timezone.utc))
    # Use a private output stream. No credential lookup, database or subprocess.
    sys.stdout.buffer.write(sql)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, TypeError, AttributeError, OSError, KeyError):
        sys.exit("staging_audit_recovery_compile_rejected")
