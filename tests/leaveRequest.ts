import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { generateUser, setupNewOrg } from './helpers';
import { fixture } from './ownPublication';

export function leaveSettings() {
  // Reuse only the identity and grant helpers. Never prepare a workflow case.
  const identity = readFileSync('scripts/testing/attendance-v2-request.psql', 'utf8').split('select gen_random_uuid() as source_id');
  const grants = readFileSync('scripts/testing/attendance-v2-multi-office.psql', 'utf8');
  const signIn = grants.match(/create function pg_temp\.sign_in\([^]*?\n\$\$;/u);
  const issue = grants.match(/create function pg_temp\.issue\([^]*?\nend \$\$;/u);
  if (identity.length !== 2 || !signIn || !issue) throw new Error('Synthetic identity helper changed');
  return [identity[0], signIn[0], issue[0], readFileSync('scripts/testing/leave-settings-299.psql', 'utf8')].join('\n');
}

export async function submitOwnLeave(page: Page, other: Page) {
  const owner = generateUser();
  const reviewer = generateUser();
  await setupNewOrg(page, owner);
  await setupNewOrg(other, reviewer);
  const day = fixture(owner.orgName, leaveSettings(), ['-v', 'reviewer_org=' + reviewer.orgName]);
  expect(day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  await page.goto('/app/attendance-v2/me');
  await page.getByRole('link', { name: '休暇の申請・残数' }).click();
  await expect(page.getByLabel('休暇日')).toHaveValue(day!);
  await expect(page.getByText('残り 5日', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '休暇を申請' }).click();
  await expect(page.getByText('審査待ち', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '承認して反映' })).toHaveCount(0);
  const ticket = new URL(page.url()).pathname.split('/').at(-1)!;
  expect(ticket).toMatch(/^[a-f0-9-]{36}$/);
  return { owner, reviewer, day: day!, ticket };
}
