import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { afterTransition, beforeTransition, readerFixtures } from './attendance-transition-fixture.mjs';

const [container, phase] = process.argv.slice(2);
if (!/^supabase_db_care-record-owner-add-test-[a-z0-9]+$/.test(container ?? '')
    || !['before', 'close', 'after'].includes(phase) || process.env.APP_ENV !== 'test') {
  throw new Error('Pass a dedicated disposable CI database, test environment and before, close or after stage.');
}
const project = readFileSync('supabase/config.toml', 'utf8').match(/^project_id\s*=\s*"([^"]+)"\s*$/m)?.[1];
if ('supabase_db_' + project !== container
    || ['project-ref', 'linked-project.json', 'pooler-url'].some(name => existsSync('supabase/.temp/' + name))) {
  throw new Error('Require the dedicated disposable CI database and an unlinked project.');
}

const retire = '20270101014463';
const files = readdirSync('supabase/migrations').filter(file => /^\d{14}_.*\.sql$/.test(file)).sort();
if (!files.includes(retire + '_retire_superseded_attendance_operations.sql')) {
  throw new Error('Missing attendance retirement migration.');
}
const versions = files.map(file => file.slice(0, 14)).filter(version =>
  phase === 'before' ? version <= '20261231062239' : phase === 'close' ? version < retire : true);
const stage = empty => [
  'do $$begin',
  'if (select array_agg(version::text order by version) from supabase_migrations.schema_migrations)',
  "  is distinct from array['" + versions.join("','") + "'] then raise exception 'Unexpected migration stage';end if;",
  empty
    ? 'if exists(select from auth.users) or exists(select from public.organizations)'
    : 'if (select count(*) from attendance_transition_test.expected)<>1'
      + ' or not exists(select from attendance_transition_test.expected where difference=400 and jsonb_array_length(statements)=2)',
  "then raise exception 'Unexpected synthetic history';end if;",
  'end$$;',
].join('\n');

// Reuse the real signer, original office decisions and immutable month-close
// setup. Materialize the normally stopped point before testing any reopen.
function stoppedClose() {
  const source = readFileSync('supabase/transition-tests/pre-retirement/attendance_v2_operational_resume.test.sql', 'utf8');
  const parts = source.split('create function pg_temp.reopen_history()');
  if (parts.length !== 2 || !parts[0].trimEnd().endsWith('reset role;')
      || !parts[0].includes("select is(pg_temp.inbox()->>'mode','normal-stop'")
      || /^(?:commit|rollback);/im.test(parts[0])) {
    throw new Error('Review the signed attendance fixture.');
  }
  return parts[0] + readFileSync('scripts/testing/attendance-stopped-close-311.psql', 'utf8');
}

function runFixture(sql, empty = false) {
  const input = stage(empty) + '\n' + sql;
  const result = spawnSync('docker', [
    'exec', '-i', container, 'psql', '-XqAt', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1',
  ], { input, timeout: 540_000, encoding: 'utf8' });
  // Keep all SQL, session context, IDs and statement contents out of CI logs.
  if (result.error || result.status !== 0) {
    const reason = result.error?.code ?? result.stderr?.match(/^ERROR: (?: )?([A-Za-z .]+)$/m)?.[1];
    const known = [
      'Incomplete previous payroll history',
      'Current recipient and manager must retain both editions and the difference',
      'Release modified existing evidence or reissued an output',
      'Stopped historical disclosure reopened', 'Recipient revocation must preserve authorized manager history',
      'The historical CSV must retain its original record and its digest',
      'Confirmed schedule must reopen for the same worker and authorized manager',
      'missing approved leave history', 'missing authorized multi-office history',
      'Unexpected migration stage', 'Unexpected synthetic history', 'Incomplete signed close',
      'ETIMEDOUT', 'ENOENT',
    ];
    throw new Error('Attendance transition ' + phase + ' failed. ' + (known.includes(reason) ? reason : 'Check the isolated fixture.'));
  }
}

if (phase === 'before') {
  runFixture(beforeTransition(), true);
  // Require the actual signed salary history and the full migration prefix
  // before either reader seed. A failed session stops the whole transition.
  for (const sql of readerFixtures()) runFixture(sql);
} else {
  runFixture(phase === 'close' ? stoppedClose() : afterTransition());
}
console.log('PASS attendance and payroll transition ' + phase);
