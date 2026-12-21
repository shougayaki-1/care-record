"""Offline CLI diagnostics only. Does not generate SQL or start a database."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ENTRY = Path(__file__).with_name("prepare-staging-cutover.py")
PRIVATE_MARKER = "synthetic-private-cutover-input"


class CutoverCliReportTest(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.cwd = Path(scratch.name)
        self.placeholder = self.cwd / "placeholder.json"
        self.placeholder.write_text("{}", encoding="utf-8")
        self.missing = self.cwd / PRIVATE_MARKER
        self.env = {"PATH": os.defpath, "HOME": str(self.cwd)}

    def cli(self, *args):
        return subprocess.run(
            [sys.executable, str(ENTRY), *map(str, args)],
            cwd=self.cwd, env=self.env, capture_output=True, check=False,
        )

    def assert_rejected(self, result, status, code=1):
        self.assertEqual(result.returncode, code)
        self.assertEqual(result.stdout, b"")
        self.assertEqual(result.stderr, (status + "\n").encode())

    def test_argument_errors_never_echo_user_supplied_values(self):
        self.assert_rejected(
            self.cli(self.placeholder, self.placeholder, self.placeholder, self.missing),
            "staging_audit_recovery_arguments_invalid",
            code=2,
        )
        self.assert_rejected(self.cli(), "staging_audit_recovery_arguments_invalid", code=2)

    def test_reports_the_role_of_unavailable_input_without_printing_path(self):
        for offset, role in enumerate(("binding", "release", "capture_query")):
            with self.subTest(role=role):
                args = [self.placeholder] * 3
                args[offset] = self.missing
                self.assert_rejected(self.cli(*args), f"staging_audit_recovery_{role}_input_unavailable")

    def test_reports_oversize_input_as_unavailable_and_keeps_stdout_empty(self):
        over_limit = self.cwd / "too-big.json"
        over_limit.write_text(PRIVATE_MARKER.ljust(32769, "x"), encoding="utf-8")
        self.assert_rejected(
            self.cli(over_limit, self.placeholder, self.placeholder),
            "staging_audit_recovery_binding_input_unavailable",
        )

    def test_keeps_content_rejection_generic_and_writes_no_sql(self):
        self.assert_rejected(
            self.cli(self.placeholder, self.placeholder, self.placeholder),
            "staging_audit_recovery_compile_rejected",
        )

    def test_help_explains_candidate_vs_approval_vs_execution(self):
        result = self.cli("--help")
        self.assertEqual(result.returncode, 0)
        help_text = b" ".join(result.stdout.split())
        for statement in (
            b"--execution-approval",
            b"isolated Staging only, not Production",
            b"Without an approval file, stdout is a review candidate only.",
            b"checks it against the exact release and candidate",
            b"does not authenticate the independent approver",
            b"never connects to a database or executes SQL",
        ):
            self.assertIn(statement, help_text)
        self.assertEqual(result.stderr, b"")


if __name__ == "__main__":
    unittest.main()
