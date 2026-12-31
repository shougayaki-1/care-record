import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { generateUser, setupNewOrg } from './helpers';

// Load the approved provision before the separate, attested billing quantities.
export function nativeVisit(minutes: 60 | 90) {
  return '\\set visit_minutes ' + minutes + '\n' + readFileSync('scripts/testing/visit-origin-290.psql', 'utf8');
}

export function fixture(org: string, sql: string, args: string[] = [], timeout = 20000) {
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
    encoding: 'utf8', timeout, stdio: ['pipe', 'pipe', 'pipe'],
  }).trim().split('\n').at(-1);
}

export async function verifyPublication(page: Page, issue: number, purpose: string, title: string, expected: string,
  inspect?: () => Promise<void>) {
  const user = generateUser();
  await setupNewOrg(page, user);
  const measures: unknown = JSON.parse(execFileSync(process.execPath,
    ['--conditions=react-server', '--import', 'tsx', 'scripts/testing/comparison-' + issue + '.ts'], { encoding: 'utf8' }));
  if (!Array.isArray(measures) || !measures.length || !measures.every(v => Number.isSafeInteger(v) && v >= 0))
    throw new Error('Invalid comparison');
  const ticket = fixture(user.orgName, readFileSync('scripts/testing/attendance-v2-own-publication.psql', 'utf8')
    + (issue === 290 ? nativeVisit(90) : '')
    + readFileSync('scripts/testing/ledger-' + issue + '.psql', 'utf8'),
    ['-v', 'use_ledger=true', '-v', 'purpose=' + purpose, '-v', 'measures={' + measures.join(',') + '}']);
  expect(ticket).toMatch(/^[a-f0-9-]{36}$/);
  await page.goto('/app/attendance-v2');
  const link = page.getByRole('link', { name: title });
  await expect(link).toHaveAttribute('href', '/app/attendance-v2/me/' + purpose.replaceAll('_', '-') + '/' + ticket);
  await link.click();
  const heading = page.getByRole('heading', { name: title });
  await expect(heading).toBeVisible();
  await expect(page.getByText(expected, { exact: true })).toBeVisible();
  await inspect?.();
  const audit = fixture(user.orgName, `insert into private.attendance_v2_comparison_cancellations(source_version,cancellation_basis)
    select source_version,gen_random_uuid() from private.attendance_v2_comparison_intakes where organization_id=:'office';
    select count(*) from public.audit_events where organization_id=:'office'
      and action_type='attendance_v2.comparison.publish';`);
  expect(audit).toBe('1');
  await page.reload();
  await expect(heading).toHaveCount(0);
  await expect(page.getByText(expected, { exact: true })).toHaveCount(0);
}
