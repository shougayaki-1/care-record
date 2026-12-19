"""Run against a new, network-isolated PG17 container with no mounts or credentials."""
import base64
from datetime import datetime, timedelta, timezone
import importlib.util
import json
from pathlib import Path
import subprocess
import time
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("guard", Path(__file__).with_name("prepare-staging-cutover.py"))
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)

DOCKER = ["/Applications/Docker.app/Contents/Resources/bin/docker", "--host", "unix:///var/run/docker.sock"]
IMAGE = "public.ecr.aws/supabase/postgres:17.6.1.063"
CAPTURE = Path(__file__).with_name("fixtures").joinpath("staging-audit-seal-v1.sql").read_bytes()
SETUP = """
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE ROLE supabase_read_only_user;
CREATE SCHEMA private;
CREATE TABLE public.audit_events(
  id uuid PRIMARY KEY, event_id uuid NOT NULL, organization_id uuid, actor_id uuid,
  action_type text NOT NULL, resource_type text NOT NULL DEFAULT 'synthetic', resource_id text,
  outcome text NOT NULL DEFAULT 'success', request_id text,
  session_id text, reason text, created_at timestamptz NOT NULL DEFAULT now(),
  details jsonb NOT NULL DEFAULT '{}'::jsonb, ip_hash text, user_agent text,
  previous_hash text, event_hash text, integrity_version smallint NOT NULL DEFAULT 1,
  chain_scope text, chain_sequence bigint, chain_cutover_id uuid
);
GRANT SELECT ON public.audit_events TO supabase_read_only_user;
INSERT INTO public.audit_events(id,event_id,action_type,created_at,details)
VALUES ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011','a',
        '2026-12-19 09:00:00.123456+09','{"message":"合成","amount":9007199254740993}'),
       ('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000012','b',
        '2026-12-19 00:01:00.000001+00','{"nested":{"nil":null}}');
CREATE TABLE private.audit_chain_heads(id int);
CREATE TABLE private.audit_archive_items(id int);
CREATE FUNCTION public.begin_audit_archive(jsonb, boolean) RETURNS int LANGUAGE sql AS 'SELECT 1';
CREATE FUNCTION public.read_audit_archive(uuid, jsonb) RETURNS int LANGUAGE sql AS 'SELECT 1';
CREATE FUNCTION private.chain_audit_event() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END';
CREATE FUNCTION private.chain_audit_event_v2() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END';
CREATE FUNCTION public.prevent_audit_event_mutation() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''immutable''; END';
CREATE TRIGGER audit_events_chain_insert BEFORE INSERT ON public.audit_events
FOR EACH ROW EXECUTE FUNCTION private.chain_audit_event();
"""


def docker(*args, **kwargs):
    return subprocess.run([*DOCKER, *args], capture_output=True, **kwargs)


class GuardTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        result = docker("run", "-d", "--pull=never", "--network=none", "--user=postgres",
                        "--entrypoint=/bin/bash", IMAGE, "-ceu",
                        "p=$(mktemp -d); initdb --no-locale -A trust -D \"$p\" >/dev/null; "
                        "exec postgres -D \"$p\" -k /tmp -c listen_addresses=''")
        if result.returncode:
            raise RuntimeError(result.stderr.decode())
        cls.container = result.stdout.decode().strip()
        cls.addClassCleanup(docker, "rm", "-f", cls.container)
        for _ in range(100):
            if cls.sql("SELECT 1;", check=False).returncode == 0:
                break
            time.sleep(0.1)
        else:
            raise RuntimeError("synthetic PG17 did not start")
        assert cls.sql("SHOW server_version_num;").stdout.startswith(b"17")
        cls.sql(SETUP)

    @classmethod
    def sql(cls, sql, check=True):
        result = docker("exec", "-i", cls.container, "psql", "-XqAt", "-h", "/tmp", "-U", "postgres",
                        "-d", "postgres", "-v", "ON_ERROR_STOP=1", input=sql.encode())
        if check and result.returncode:
            raise AssertionError(result.stderr.decode())
        return result

    def test_locked_transaction(self):
        probe, status, source_time, count, size, checksum, payload = self.sql(
            "SET ROLE supabase_read_only_user;\n" + CAPTURE.decode()).stdout.decode().strip().split("|")
        canonical = base64.b64decode(payload, validate=True)
        self.assertEqual((probe, status, count), ("care_staging_audit_seal_v1", "ok", "2"))
        self.assertEqual(int(size), len(canonical))
        self.assertEqual(guard.sha(canonical), checksum)
        self.assertIn(b"9007199254740993", canonical)
        self.assertIn(b"00:00:00.123456Z", canonical)
        now = guard.utc(source_time) + timedelta(seconds=1)
        target = guard.sha(b"synthetic-target")
        fmt = lambda dt: dt.isoformat(timespec="microseconds")
        binding = dict(schema="care-staging-audit-cutover-capture-binding:1",
                       scope="staging_audit_only_not_full_backup", provider_target_sha256=target,
                       source_query_sha256=guard.sha(CAPTURE), capture_receipt_sha256=guard.sha(b"synthetic-receipt"),
                       source_time_utc=source_time, expires_utc=fmt(guard.utc(source_time)+timedelta(hours=14)),
                       row_count=int(count), canonical_bytes=int(size), canonical_sha256=checksum,
                       offline_restore_match=True)
        binding_raw = json.dumps(binding).encode()
        release = dict(capture_binding_sha256=guard.sha(binding_raw), schema="care-staging-audit-cutover-approved-release:1",
                       scope="isolated_staging_audit_exception_only", provider_target_sha256=target,
                       capture_receipt_sha256=binding["capture_receipt_sha256"], source_cutover_sql_sha256=guard.MANUAL_SHA,
                       cutover_uuid="4a53c371-a1a3-4df2-bf26-e781fff2708f", database="postgres", operator_role="postgres",
                       release_open_utc=source_time, release_close_utc=fmt(now+timedelta(minutes=2)),
                       evidence={key:guard.sha(key.encode()) for key in guard.GATES})

        def compile_sql(overrides=None, at=now, raw=binding_raw):
            release_raw = json.dumps(release | (overrides or {})).encode()
            with patch.object(guard, "STAGING_TARGET", target):
                sql, release_sha = guard.compile_guard(raw, release_raw, guard.MANUAL.read_bytes(), CAPTURE, at)
            approval = dict(schema="care-staging-audit-cutover-execution:1",
                            scope="isolated_staging_audit_exception_only", release_sha256=release_sha,
                            candidate_sql_sha256=guard.sha(sql))
            guard.check_execution_approval(json.dumps(approval).encode(), sql, release_sha)
            with self.assertRaises(ValueError):
                guard.check_execution_approval(json.dumps(approval).encode(), sql + b" ", release_sha)
            with self.assertRaises(ValueError):
                guard.check_execution_approval(json.dumps(approval).encode(), sql, guard.sha(release_raw + b"\n"))
            settings = {
                "verified_staging_host": target, "staging_recovery_receipt": binding["capture_receipt_sha256"],
                "id": release["cutover_uuid"], "evidence": release_sha,
            }
            return "".join(f"SET care_record.audit_cutover_{key} = '{value}';\n" for key, value in settings.items()) + sql.decode()

        original = compile_sql()
        for key, replacement in {
            "row_count": 1, "canonical_bytes": len(canonical) + 1, "canonical_sha256": guard.sha(b"changed"),
        }.items():
            with self.subTest(binding_field=key), self.assertRaises(ValueError):
                compile_sql(raw=json.dumps(binding | {key: replacement}).encode())
        shifted = json.dumps(binding | {
            "source_time_utc": fmt(guard.utc(source_time)-timedelta(seconds=1)),
            "expires_utc": fmt(guard.utc(binding["expires_utc"])-timedelta(seconds=1)),
        }).encode()
        # Both timestamps still form a valid 14-hour receipt and release
        # window. The unchanged release fails solely on the raw binding pin.
        compile_sql({"capture_binding_sha256": guard.sha(shifted)}, raw=shifted)
        with self.assertRaises(ValueError):
            compile_sql(raw=shifted)
        with self.assertRaises(ValueError):
            compile_sql(raw=binding_raw + b"\n")
        with self.assertRaises(ValueError):
            guard.strict_json(b'{"row_count":1,"row_count":2}')
        third = """INSERT INTO audit_events(id,event_id,action_type)
                   VALUES ('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000013','c')"""
        expiry_start = guard.utc(source_time)
        cases = [
            ("wrong database with all GUCs set", compile_sql({"database":"wrong"}), "", "", "binding_missing"),
            ("expired release", compile_sql({"release_close_utc":fmt(expiry_start+timedelta(microseconds=1))}, expiry_start), "", "", "window_closed"),
            ("legal append", original, third, "DELETE FROM audit_events WHERE action_type='c';", "snapshot_drift"),
            ("same count and bytes", original, "UPDATE audit_events SET action_type='z' WHERE action_type='a';",
             "UPDATE audit_events SET action_type='a' WHERE action_type='z';", "snapshot_drift"),
        ]
        for name, sql, mutate, reset, reason in cases:
            with self.subTest(name=name):
                self.sql(mutate)
                result = self.sql(sql, check=False)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(f"staging_audit_recovery_{reason}".encode(), result.stderr)
                self.assertEqual(self.sql("""
                  SELECT to_regclass('private.audit_cutover_state') IS NULL,
                    pg_get_expr(d.adbin,d.adrelid),
                    (SELECT tgfoid = 'private.chain_audit_event()'::regprocedure FROM pg_trigger
                     WHERE tgrelid='public.audit_events'::regclass AND tgname='audit_events_chain_insert')
                  FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid=d.adrelid AND a.attnum=d.adnum
                  WHERE a.attrelid='public.audit_events'::regclass AND a.attname='integrity_version';
                """).stdout, b"t|1|t\n")
                self.sql(reset)
        self.sql(original)
        self.assertEqual(self.sql(third + """ RETURNING integrity_version;
          SELECT v1_count FROM private.audit_cutover_state;
        """).stdout, b"2\n2\n")


if __name__ == "__main__":
    unittest.main(verbosity=2)
