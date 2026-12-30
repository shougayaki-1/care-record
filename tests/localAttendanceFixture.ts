import { execFileSync } from 'node:child_process';

export function localAttendanceFixture(org: string, sql: string, args: string[] = []) {
  const project = process.env.E2E_LOCAL_PROJECT ?? '';
  if (process.env.APP_ENV !== 'test' || process.env.E2E_TEST_ENV !== 'true'
    || !/^care-record-e2e-[0-9a-f]{10}$/.test(project) || !/^Org [a-f0-9]{8}$/.test(org)
    || new URL(process.env.E2E_SUPABASE_TARGET_URL!).hostname !== '127.0.0.1') throw new Error('Local fixture only');
  return execFileSync('docker', ['exec', '-i', 'supabase_db_' + project, 'psql', '-U', 'postgres',
    '-d', 'postgres', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-v', 'org=' + org, ...args], {
    input: `begin;
      select o.id as office,m.user_id as operator from public.organizations o
      join public.organization_members m on m.organization_id=o.id and m.role='owner'
      join public.profiles p on p.id=m.user_id and p.last_organization_id=o.id
      where o.name=:'org' \\gset
      ${sql}
      commit;`,
    encoding: 'utf8', timeout: 20000, stdio: ['pipe', 'pipe', 'pipe'],
  }).trim().split('\n').at(-1);
}
