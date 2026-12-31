BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path TO public, extensions;
SELECT no_plan();
INSERT INTO auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at)
SELECT ('93a00000-0000-4000-8000-00000000000'||i)::uuid,'00000000-0000-0000-0000-000000000000','authenticated','authenticated','payroll-permissions-fixture-'||i||'@example.invalid','x',now(),now(),now()
FROM generate_series(1,4) i;
INSERT INTO public.profiles(id,name)
SELECT ('93a00000-0000-4000-8000-00000000000'||i)::uuid,'Fixture '||i FROM generate_series(1,4) i
ON CONFLICT(id) DO UPDATE SET name=excluded.name;
INSERT INTO public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
SELECT 'payroll-permission-hash-'||i,'payroll-permission-session-'||i,('93a00000-0000-4000-8000-00000000000'||i)::uuid,now(),now()+interval '1 hour' FROM generate_series(1,4) i;
INSERT INTO public.organizations(id,name) VALUES
  ('93b00000-0000-4000-8000-000000000001','Fixture A'),('93b00000-0000-4000-8000-000000000002','Fixture B');
INSERT INTO public.organization_members(id,organization_id,user_id,role) VALUES
 ('93c00000-0000-4000-8000-000000000001','93b00000-0000-4000-8000-000000000001','93a00000-0000-4000-8000-000000000001','owner'),
 ('93c00000-0000-4000-8000-000000000002','93b00000-0000-4000-8000-000000000001','93a00000-0000-4000-8000-000000000002','member'),
 ('93c00000-0000-4000-8000-000000000003','93b00000-0000-4000-8000-000000000002','93a00000-0000-4000-8000-000000000003','owner'),
 ('93c00000-0000-4000-8000-000000000004','93b00000-0000-4000-8000-000000000001','93a00000-0000-4000-8000-000000000004','member');
INSERT INTO public.organization_roles(id,organization_id,name,permissions) VALUES
 ('93d00000-0000-4000-8000-000000000002','93b00000-0000-4000-8000-000000000001','Existing manager',
 '{"management":{"roles":true,"accounts":true,"reports":true}}');
INSERT INTO public.organization_member_roles(organization_id,user_id,role_id) VALUES
 ('93b00000-0000-4000-8000-000000000001','93a00000-0000-4000-8000-000000000002','93d00000-0000-4000-8000-000000000002');

SELECT ok(NOT has_function_privilege('anon','public.set_attendance_payroll_account_permission(uuid,uuid,text,text)','EXECUTE'),'anon cannot execute permission changes');
SELECT ok(NOT has_table_privilege('authenticated','private.attendance_payroll_account_permissions','SELECT'),'no direct authenticated table reads');
SELECT ok(NOT has_table_privilege('authenticated','private.attendance_payroll_account_permissions','INSERT'),'no direct authenticated table writes');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"93a00000-0000-4000-8000-000000000002","role":"authenticated","session_id":"payroll-permission-session-2"}',true);
SELECT is(public.read_attendance_payroll_account_permission('93b00000-0000-4000-8000-000000000001'),'none','legacy manager defaults to no payroll access');
SELECT throws_ok($$SELECT public.list_attendance_payroll_account_permissions('93b00000-0000-4000-8000-000000000001')$$,'42501','payroll_permission_denied','legacy account manager is not permission administrator');
SELECT throws_ok($$SELECT public.set_attendance_payroll_account_permission('93b00000-0000-4000-8000-000000000001','93c00000-0000-4000-8000-000000000002','none','manage')$$,'42501','payroll_permission_denied','member cannot self-assign');
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"93a00000-0000-4000-8000-000000000001","role":"authenticated","session_id":"payroll-permission-session-1"}',true);
SELECT is(public.read_attendance_payroll_account_permission('93b00000-0000-4000-8000-000000000001'),'manage','current owner has owner-derived payroll management');
SELECT is((SELECT count(*) FROM public.list_attendance_payroll_account_permissions('93b00000-0000-4000-8000-000000000001')),3::bigint,'only current organization membership returned');
SELECT throws_ok($$ SELECT public.set_attendance_payroll_account_permission('93b00000-0000-4000-8000-000000000001','93c00000-0000-4000-8000-000000000003','none','read') $$,'42501','payroll_permission_denied','cannot add out-of-organization membership');
SELECT throws_ok($$ SELECT public.list_attendance_payroll_account_permissions('93b00000-0000-4000-8000-000000000002') $$,'42501','payroll_permission_denied','cannot administer other organization');
SELECT throws_ok($$ SELECT public.set_attendance_payroll_account_permission('93b00000-0000-4000-8000-000000000001','93c00000-0000-4000-8000-000000000001','manage','none') $$,'42501','payroll_permission_denied','cannot modify implicit owner via explicit member settings');
SELECT is(public.set_attendance_payroll_account_permission('93b00000-0000-4000-8000-000000000001','93c00000-0000-4000-8000-000000000002','none','read'),'read','owner grants read');
SELECT is((SELECT access_level FROM public.list_attendance_payroll_account_permissions('93b00000-0000-4000-8000-000000000001') WHERE membership_id='93c00000-0000-4000-8000-000000000002'),'read','permission is re-readable');
SELECT throws_ok($$ SELECT public.set_attendance_payroll_account_permission('93b00000-0000-4000-8000-000000000001','93c00000-0000-4000-8000-000000000002','none','manage') $$,'40001','payroll_permission_changed','stale edit is not applied');
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"93a00000-0000-4000-8000-000000000002","role":"authenticated","session_id":"payroll-permission-session-2"}',true);
SELECT is(public.read_attendance_payroll_account_permission('93b00000-0000-4000-8000-000000000001'),'read','member sees own explicit read level');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"93a00000-0000-4000-8000-000000000001","role":"authenticated","session_id":"payroll-permission-session-1"}',true);
SELECT is(public.set_attendance_payroll_account_permission('93b00000-0000-4000-8000-000000000001','93c00000-0000-4000-8000-000000000002','read','manage'),'manage','owner changes to manage');
SELECT is(public.set_attendance_payroll_account_permission('93b00000-0000-4000-8000-000000000001','93c00000-0000-4000-8000-000000000002','manage','manage'),'manage','unchanged explicit level is a no-op');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"93a00000-0000-4000-8000-000000000002","role":"authenticated","session_id":"payroll-permission-session-2"}',true);
SELECT is(public.read_attendance_payroll_account_permission('93b00000-0000-4000-8000-000000000001'),'manage','member has explicit management metadata');
SELECT throws_ok($$SELECT public.set_attendance_payroll_account_permission('93b00000-0000-4000-8000-000000000001','93c00000-0000-4000-8000-000000000004','none','read')$$,'42501','payroll_permission_denied','payroll management cannot delegate');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"93a00000-0000-4000-8000-000000000001","role":"authenticated","session_id":"payroll-permission-session-1"}',true);
SELECT is(public.set_attendance_payroll_account_permission('93b00000-0000-4000-8000-000000000001','93c00000-0000-4000-8000-000000000002','manage','none'),'none','owner revokes grant');
RESET ROLE;
SELECT is((SELECT count(*) FROM public.audit_events WHERE organization_id='93b00000-0000-4000-8000-000000000001' AND action_type='attendance.payroll.permission_change' AND actor_id='93a00000-0000-4000-8000-000000000001' AND resource_id='93c00000-0000-4000-8000-000000000002'),3::bigint,'three committed changes are audited, no-op and rejected attempts make no success event');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"93a00000-0000-4000-8000-000000000002","role":"authenticated","session_id":"payroll-permission-session-2"}',true);
SELECT is(public.read_attendance_payroll_account_permission('93b00000-0000-4000-8000-000000000001'),'none','revocation is read immediately');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"93a00000-0000-4000-8000-000000000001","role":"authenticated","session_id":"payroll-permission-session-1"}',true);
SELECT is(public.set_attendance_payroll_account_permission('93b00000-0000-4000-8000-000000000001','93c00000-0000-4000-8000-000000000002','none','read'),'read','grant before fixture membership removal');
RESET ROLE;
DELETE FROM public.organization_members WHERE id='93c00000-0000-4000-8000-000000000002';
INSERT INTO public.organization_members(id,organization_id,user_id,role) VALUES
 ('93c00000-0000-4000-8000-000000000005','93b00000-0000-4000-8000-000000000001','93a00000-0000-4000-8000-000000000002','member');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"93a00000-0000-4000-8000-000000000002","role":"authenticated","session_id":"payroll-permission-session-2"}',true);
SELECT is(public.read_attendance_payroll_account_permission('93b00000-0000-4000-8000-000000000001'),'none','new membership does not regain old grant');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"93a00000-0000-4000-8000-000000000001","role":"authenticated","session_id":"payroll-permission-session-1"}',true);
SELECT is(public.set_attendance_payroll_account_permission('93b00000-0000-4000-8000-000000000001','93c00000-0000-4000-8000-000000000005','none','read'),'read','new explicit grant before ownership lifecycle change');
RESET ROLE;
-- Synthetic ownership lifecycle fixture; the existing ownership mutations
-- themselves are already covered by organization_owner_add.test.sql.
UPDATE public.organization_members SET role='owner' WHERE id='93c00000-0000-4000-8000-000000000005';
UPDATE public.organization_members SET role='member' WHERE id='93c00000-0000-4000-8000-000000000005';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"93a00000-0000-4000-8000-000000000002","role":"authenticated","session_id":"payroll-permission-session-2"}',true);
SELECT is(public.read_attendance_payroll_account_permission('93b00000-0000-4000-8000-000000000001'),'none','old explicit grant does not reappear after ownership lifecycle change');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"93a00000-0000-4000-8000-000000000001","role":"authenticated","session_id":"payroll-permission-session-1","client_id":"synthetic-connector"}',true);
SELECT throws_ok($$ SELECT public.list_attendance_payroll_account_permissions('93b00000-0000-4000-8000-000000000001') $$,'42501','payroll_permission_denied','connector authorization is not automatically granted by organization ownership');
RESET ROLE;
UPDATE public.user_session_activity SET revoked_at=now() WHERE user_id='93a00000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"93a00000-0000-4000-8000-000000000001","role":"authenticated","session_id":"payroll-permission-session-1"}',true);
SELECT throws_ok($$SELECT public.list_attendance_payroll_account_permissions('93b00000-0000-4000-8000-000000000001')$$,'42501','payroll_permission_denied','revoked owner session cannot list permissions');
SELECT throws_ok($$SELECT public.set_attendance_payroll_account_permission('93b00000-0000-4000-8000-000000000001','93c00000-0000-4000-8000-000000000005','none','read')$$,'42501','payroll_permission_denied','revoked owner session cannot change permissions');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
