import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

function runCli(args, { workerAllowed = false, workerFailure } = {}) {
  // Stub only the operational import to cover startup failures without running the worker.
  const workerStub = workerFailure === undefined ? [] : [
    '--import', 'data:text/javascript,' + encodeURIComponent(`
      import { registerHooks } from 'node:module';
      const failure = ${JSON.stringify(workerFailure)};
      registerHooks({
        resolve(specifier, context, nextResolve) {
          if (specifier === '@/utils/auditVerification/scheduleWatchWorker') {
            if (failure === 'load') throw new Error('synthetic-private-bootstrap-detail');
            return {
              url: 'data:text/javascript,export async function runScheduleWatchCommand() { throw new Error("synthetic-private-bootstrap-detail"); }',
              shortCircuit: true,
            };
          }
          return nextResolve(specifier, context);
        },
      });
    `),
  ];
  // Without the react-server condition, any accidental worker import fails on
  // its existing server-only boundary. A fresh env excludes credentials.
  return spawnSync(process.execPath, [
    ...(workerAllowed ? ['--conditions=react-server'] : []),
    '--import', 'tsx', ...workerStub, 'scripts/audit/watch-schedule.ts', ...args,
  ], {
    cwd: new URL('../../', import.meta.url),
    encoding: 'utf8',
    env: { SystemRoot: process.env.SystemRoot ?? '', AUDIT_SCHEDULE_WATCH_ENABLED: workerAllowed ? 'false' : 'true' },
    timeout: 10_000,
  });
}

test('requests for help show usage locally without loading the worker', () => {
  for (const flag of ['--help', '-h']) {
    const result = runCli([flag]);
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^Usage: npm run audit:watch-schedule/m);
    assert.match(result.stdout, /not a verification result/);
    assert.equal(result.stderr, '');
  }
});

test('unsupported options and mixed help show a fixed usage error without loading the worker or echoing arguments', () => {
  for (const args of [['--dry-run'], ['--help', 'synthetic-private-value'], ['synthetic-private-value']]) {
    const result = runCli(args);
    assert.ifError(result.error);
    assert.equal(result.status, 2, result.stderr);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^audit_schedule_invalid_arguments\nUsage:/);
    assert.doesNotMatch(result.stderr, /synthetic-private-value/);
  }
});

test('the existing no-argument entry still reports non-success when explicitly disabled', () => {
  const result = runCli([], { workerAllowed: true });
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, 'audit_schedule_not_configured\n');
});


for (const workerFailure of ['load', 'invoke']) {
  test(`worker ${workerFailure} failure returns a fixed unavailable status without details`, () => {
    const result = runCli([], { workerFailure });
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stderr);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, 'audit_schedule_unavailable\n');
  });
}
