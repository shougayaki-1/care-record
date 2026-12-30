import { expect, test } from '@playwright/test';
import { generateUser, setupNewOrg } from './helpers';
import { localAttendanceFixture } from './localAttendanceFixture';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用の勤怠V2試験のみ');
test('外部連携は対象資料ごとに本人の明示同意が必要で停止後は復活しない', async ({ page }) => {
  test.slow();
  const owner = generateUser();
  await setupNewOrg(page, owner);
  localAttendanceFixture(owner.orgName, `
    select gen_random_uuid() as client_id,gen_random_uuid() as auth_session \\gset
    insert into auth.oauth_clients(id,registration_type,redirect_uris,grant_types,client_type,token_endpoint_auth_method)
      values(:'client_id','dynamic','http://localhost/callback','authorization_code','public','none');
    insert into auth.oauth_consents(id,user_id,client_id,scopes)
      values(gen_random_uuid(),:'operator',:'client_id','openid') returning granted_at as consent_at \\gset
    insert into private.mcp_reauth_proofs(user_id,client_id,consent_granted_at,verified_at)
      values(:'operator',:'client_id',:'consent_at',clock_timestamp());
    insert into auth.sessions(id,user_id,oauth_client_id,created_at) values(:'auth_session',:'operator',:'client_id',now());
    insert into private.attendance_v2_office_controls(organization_id,mode) values(:'office','formal');
    insert into private.attendance_v2_mcp_permits(permit_id,organization_id,actor_id,membership_id,membership_role,
       client_id,session_id,consent_at,purpose,resource_id,mode_version,grant_version,
       actor_consent_id,authority_id,approved_by,expires_at)
    select gen_random_uuid(),m.organization_id,m.user_id,m.id,m.role::text,:'client_id',:'auth_session',:'consent_at',
       'own-payroll',gen_random_uuid(),v.state_version,1,gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),now()+interval '5 minutes'
      from public.organization_members m join private.attendance_v2_office_controls v using(organization_id)
      where m.organization_id=:'office' and m.user_id=:'operator';`);
  await page.goto('/app/attendance-v2/me/connector');
  await expect(page.getByText('本人に公開済みの控除前総額')).toBeVisible();
  await page.getByRole('button', { name: 'この資料の照会を許可する' }).click();
  await page.getByRole('button', { name: '照会を停止する' }).click();
  await expect(page.getByText(/現在、照会できる資料/)).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'この資料の照会を許可する' })).toHaveCount(0);
  expect(localAttendanceFixture(owner.orgName, `select count(*) from public.audit_events
   where actor_id=:'operator' and organization_id=:'office' and action_type in ('attendance_v2.connector.confirm','attendance_v2.connector.stop');`)).toBe('2');
});
