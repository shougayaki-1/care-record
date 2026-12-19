"""Run against a new, network-isolated PG17 container with no mounts or credentials."""
from datetime import datetime, timedelta, timezone
import importlib.util
from pathlib import Path
import subprocess
import sys
import time
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("guard", Path(__file__).with_name("prepare-staging-cutover.py"))
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)

DOCKER = ["/Applications/Docker.app/Contents/Resources/bin/docker", "--host", "unix:///var/run/docker.sock"]
IMAGE = "public.ecr.aws/supabase/postgres:17.6.1.063"
CAPTURE = b"""WITH selected AS MATERIALIZED (
  SELECT to_jsonb(e) AS row, id FROM public.audit_events AS e ORDER BY id LIMIT 2049
), allow AS (
  SELECT count(*)::integer AS n, count(*) <= 2048 AND
    current_user='supabase_read_only_user' AND NOT pg_catalog.row_security_active('public.audit_events'::regclass) AS allowed
  FROM selected
), aggregate AS (
  SELECT convert_to(coalesce(jsonb_agg(row ORDER BY id), '[]')::text, 'UTF8') AS payload FROM selected
)
SELECT 'care_staging_audit_seal_v1'::text AS probe_version, payload AS payload_base64 FROM aggregate;
"""
SETUP = """
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA private;
CREATE TABLE public.audit_events(id int primary key, detail text, integrity_version int default 1);
INSERT INTO public.audit_events VALUES (1,'a'), (2,'b');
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
        canonical = self.sql("""
          SELECT jsonb_agg(to_jsonb(e) ORDER BY id)::text FROM public.audit_events e;
        """).stdout.rstrip(b"\n")
        now = datetime.now(timezone.utc)
        target = guard.sha(b"synthetic-target")
        fmt = lambda dt: dt.isoformat(timespec="microseconds")
        binding = dict(schema="care-staging-audit-cutover-capture-binding:1",
                       scope="staging_audit_only_not_full_backup", provider_target_sha256=target,
                       source_query_sha256=guard.sha(CAPTURE), capture_receipt_sha256=guard.sha(b"synthetic-receipt"),
                       source_time_utc=fmt(now-timedelta(minutes=5)), expires_utc=fmt(now+timedelta(hours=14, minutes=-5)),
                       row_count=2, canonical_bytes=len(canonical), canonical_sha256=guard.sha(canonical),
                       offline_restore_match=True)
        release = dict(schema="care-staging-audit-cutover-approved-release:1",
                       scope="isolated_staging_audit_exception_only", provider_target_sha256=target,
                       capture_receipt_sha256=binding["capture_receipt_sha256"], source_cutover_sql_sha256=guard.MANUAL_SHA,
                       cutover_uuid="4a53c371-a1a3-4df2-bf26-e781fff2708f", database="postgres", operator_role="postgres",
                       release_open_utc=fmt(now-timedelta(minutes=2)), release_close_utc=fmt(now+timedelta(minutes=2)),
                       evidence={key:guard.sha(key.encode()) for key in guard.GATES})

        def compile_sql(overrides=None, at=now):
            with patch.object(guard, "STAGING_TARGET", target), patch.object(guard, "CAPTURE_SHA", guard.sha(CAPTURE)):
                sql, release_sha = guard.compile_guard(binding, release | (overrides or {}),
                                                        guard.MANUAL.read_bytes(), CAPTURE, at)
            settings = {
                "verified_staging_host": target, "staging_recovery_receipt": binding["capture_receipt_sha256"],
                "id": release["cutover_uuid"], "evidence": release_sha,
            }
            return "".join(f"SET care_record.audit_cutover_{key} = '{value}';\n" for key, value in settings.items()) + sql.decode()

        original = compile_sql()
        cases = [
            ("wrong database with all GUCs set", compile_sql({"database":"wrong"}), "", "", "binding_missing"),
            ("expired release", compile_sql({"release_close_utc":fmt(now-timedelta(seconds=1))},
                                            now-timedelta(seconds=2)), "", "", "window_closed"),
            ("legal append", original, "INSERT INTO audit_events VALUES (3,'c');",
             "TRUNCATE audit_events; INSERT INTO audit_events VALUES (1,'a'),(2,'b');", "snapshot_drift"),
            ("same count and bytes", original, "UPDATE audit_events SET detail='z' WHERE id=1;",
             "UPDATE audit_events SET detail='a' WHERE id=1;", "snapshot_drift"),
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
        self.assertEqual(self.sql("""
          INSERT INTO audit_events(id,detail) VALUES (3,'c') RETURNING integrity_version;
          SELECT v1_count FROM private.audit_cutover_state;
        """).stdout, b"2\n2\n")


if __name__ == "__main__":
    unittest.main(verbosity=2)
