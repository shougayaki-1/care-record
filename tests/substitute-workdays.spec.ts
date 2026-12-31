import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { generateUser, setupNewOrg } from './helpers';
import { leaveSettings } from './leaveRequest';
import { fixture } from './ownPublication';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用の勤怠試験のみ');
test('振替元の時間外を警告し、休暇承認で振替先の休日労働だけが残る', async ({ page }) => {
  const owner = generateUser();
  await setupNewOrg(page, owner);
  const plans = leaveSettings().replace("time '17:00'", "time '18:00'");
  const sql = plans + '\n' + readFileSync('scripts/testing/verify-substitute-workdays.psql', 'utf8');
  expect(fixture(owner.orgName, sql)).toBe('checked');
});
