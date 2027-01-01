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

insert into public.staffs(id,organization_id,name,user_id) values
 ('93e00000-0000-4000-8000-000000000001','93b00000-0000-4000-8000-000000000001','同姓同名','93a00000-0000-4000-8000-000000000001'),
 ('93e00000-0000-4000-8000-000000000002','93b00000-0000-4000-8000-000000000001','同姓同名','93a00000-0000-4000-8000-000000000002'),
 ('93e00000-0000-4000-8000-000000000003','93b00000-0000-4000-8000-000000000002','別事業所','93a00000-0000-4000-8000-000000000003'),
 ('93e00000-0000-4000-8000-000000000004','93b00000-0000-4000-8000-000000000001','未紐付け',null);
create function pg_temp.actor(i int) returns void language sql as $$
  select set_config('request.jwt.claims',json_build_object('sub','93a00000-0000-4000-8000-00000000000'||i,
    'role','authenticated','session_id','payroll-permission-session-'||i)::text,true)
$$;
create function pg_temp.org() returns uuid language sql as $$select '93b00000-0000-4000-8000-000000000001'::uuid$$;
create function pg_temp.staff(i int) returns uuid language sql as $$select ('93e00000-0000-4000-8000-00000000000'||i)::uuid$$;
create function pg_temp.member(i int) returns uuid language sql as $$select ('93c00000-0000-4000-8000-00000000000'||i)::uuid$$;
create function pg_temp.who(i int) returns uuid language sql as $$select ('93a00000-0000-4000-8000-00000000000'||i)::uuid$$;
create function pg_temp.today() returns date language sql as $$select (now() at time zone 'Asia/Tokyo')::date$$;

grant execute on function pg_temp.actor(integer),pg_temp.org(),pg_temp.staff(integer),pg_temp.member(integer),
  pg_temp.who(integer),pg_temp.today() to authenticated;

select ok(not has_function_privilege('anon','public.read_attendance_settings(uuid)','EXECUTE'),'no anonymous personnel reader');
select ok(not has_function_privilege('authenticated','private.attendance_payee(uuid,uuid,date,date)','EXECUTE'),'recipient resolver is private');
select ok(not has_table_privilege('authenticated','private.attendance_account_access','SELECT'),'grants not exposed');
select ok(not has_table_privilege('service_role','private.attendance_office_settings','UPDATE'),'no service role setting override');
select is(private.attendance_staff_scope(pg_temp.org(),pg_temp.staff(4),current_date)->>'eligible','true','unlinked staff included');
select is(private.attendance_staff_scope(pg_temp.org(),pg_temp.staff(4),current_date)->>'employerId',null,'no inferred employer');

set local role authenticated;
select pg_temp.actor(2);
select is(public.read_attendance_access(pg_temp.org())->>'payroll_read','false','accounts / roles do not imply payroll');
select is(public.read_attendance_access(pg_temp.org(),pg_temp.staff(1))->>'own','false','same name does not imply self');
select is(public.read_attendance_access(pg_temp.org(),pg_temp.staff(2))->>'own','true','linked active staff self');
select throws_ok($$select public.read_attendance_settings(pg_temp.org())$$,'42501','attendance_denied','no role-manager permission administration');
select throws_ok($$select public.set_attendance_permissions(pg_temp.org(),pg_temp.member(2),0,'[]')$$,'42501','attendance_denied','no self grants');
select pg_temp.actor(3);
select throws_ok($$select public.read_attendance_access(pg_temp.org())$$,'42501','attendance_denied','different office');
select pg_temp.actor(1);
select is(public.read_attendance_access(pg_temp.org(),pg_temp.staff(1))->>'payroll_manage','true','owner manages self');
select is(public.read_attendance_access(pg_temp.org(),pg_temp.staff(3))->>'payroll_manage','false','owner cannot manage cross-office');
select is(jsonb_array_length(public.read_attendance_settings(pg_temp.org())->'staff'),3,'scoped roster');
select throws_ok($$select public.set_attendance_permissions(pg_temp.org(),pg_temp.member(3),0,'[]')$$,'42501','attendance_denied','no cross-office grantee');
select throws_ok($$select public.set_attendance_permissions(pg_temp.org(),pg_temp.member(2),0,
  '[{"permission":"payroll_manage","scope":"staff","targetId":"93e00000-0000-4000-8000-000000000003"}]')$$,
  '22023','invalid_scope','no cross-office scope');
select set_config('test.group_id',public.create_attendance_group(pg_temp.org(),'訪問班')::text,true);
select set_config('test.staff_v',public.set_attendance_staff(pg_temp.org(),pg_temp.staff(1),0,0,null,null,
  current_setting('test.group_id')::uuid,false,false,false,false)::text,true);
select set_config('test.access_v',public.set_attendance_permissions(pg_temp.org(),pg_temp.member(2),0,
 jsonb_build_array(
 jsonb_build_object('permission','attendance','scope','group','targetId',current_setting('test.group_id')),
 jsonb_build_object('permission','payroll_read','scope','staff','targetId',pg_temp.staff(2)),
 jsonb_build_object('permission','payroll_manage','scope','staff','targetId',pg_temp.staff(1))))::text,true);
select throws_ok($$select public.set_attendance_permissions(pg_temp.org(),pg_temp.member(2),0,'[]')$$,
 '40001','attendance_changed','old permission version rejected');
select pg_temp.actor(2);
select is(public.read_attendance_access(pg_temp.org(),pg_temp.staff(1))->>'attendance','true','group scope allowed');
select is(public.read_attendance_access(pg_temp.org(),pg_temp.staff(1))->>'internal_approve','false','internal approval is distinct');
select is(public.read_attendance_access(pg_temp.org(),pg_temp.staff(1))->>'payroll_read','true','manage includes read');
select is(public.read_attendance_access(pg_temp.org(),pg_temp.staff(2))->>'payroll_manage','false','cannot combine A management and B read');
select is(public.read_attendance_access(pg_temp.org(),pg_temp.staff(2))->>'attendance','false','self does not imply management');
select is(public.read_attendance_access(pg_temp.org(),pg_temp.staff(2))->>'payroll_read','true','self read grant');
select is(public.read_attendance_access(pg_temp.org())->>'payroll_settings','false','scoped grants are not office settings');
select is(public.read_attendance_access(pg_temp.org())->>'any_payroll_manage','true','scoped menu accessible');
select pg_temp.actor(1);
select set_config('test.office_v',public.set_attendance_office(pg_temp.org(),0,false,false,true)::text,true);
select is(public.read_attendance_access(pg_temp.org())->>'enabled','false','office stop visible');
select throws_ok($$select public.set_attendance_office(pg_temp.org(),0,true,true,false)$$,
 '40001','attendance_changed','concurrent office change rejected');
select public.set_attendance_office(pg_temp.org(),current_setting('test.office_v')::bigint,true,false,true);
select is(public.read_attendance_access(pg_temp.org())->>'manualApproval','false','manual approval separate');
select public.set_attendance_permissions(pg_temp.org(),pg_temp.member(2),current_setting('test.access_v')::bigint,'[]');
select pg_temp.actor(2);
select is(public.read_attendance_access(pg_temp.org(),pg_temp.staff(1))->>'payroll_read','false','revoked immediately');
select pg_temp.actor(1);
select public.set_attendance_permissions(pg_temp.org(),pg_temp.member(4),0,
  '[{"permission":"internal_approve","scope":"all","targetId":null}]');
select pg_temp.actor(4);
select is(public.read_attendance_access(pg_temp.org(),pg_temp.staff(2))->>'internal_approve','true','narrow internal approval');
select is(public.read_attendance_access(pg_temp.org(),pg_temp.staff(2))->>'attendance','false','internal approval does not imply general approval');
reset role;
select is((select count(*) from public.audit_events where organization_id=pg_temp.org() and action_type='attendance.access.changed'),3::bigint,'successful grant changes only');
select is(private.attendance_staff_scope(pg_temp.org(),pg_temp.staff(4),current_date)->>'employerId',pg_temp.org()::text,'confirmed local employer');
update public.organization_members set role='owner' where id=pg_temp.member(4);
update public.organization_members set role='member' where id=pg_temp.member(4);
select is(private.attendance_can(pg_temp.org(),pg_temp.staff(2),'internal_approve'),false,'owner demotion never restores a former grant');
select pg_temp.actor(1);
savepoint corrected_end;
-- Synthetic initial owner-verified link during the previous week.
insert into private.attendance_account_bindings(organization_id,staff_id,user_id,initial_assignment,recorded_by,recorded_at)
 values(pg_temp.org(),pg_temp.staff(2),pg_temp.who(2),true,pg_temp.who(1),now()-interval '7 days');
select set_config('test.past_version',public.set_attendance_staff(pg_temp.org(),pg_temp.staff(2),0,
  (select max(version) from private.attendance_account_bindings where staff_id=pg_temp.staff(2)),
  pg_temp.today()-30,pg_temp.today()-7,null,false,false,false,false)::text,true);
select is((select recipient_id from private.attendance_employments(pg_temp.org(),pg_temp.staff(2))),null::uuid,
  'an initially backdated employment cannot attach a later link');
select public.set_attendance_staff(pg_temp.org(),pg_temp.staff(2),current_setting('test.past_version')::bigint,
  (select max(version) from private.attendance_account_bindings where staff_id=pg_temp.staff(2)),
  pg_temp.today()-30,pg_temp.today()-6,null,false,false,false,false);
select is((select recipient_id from private.attendance_employments(pg_temp.org(),pg_temp.staff(2))),pg_temp.who(2),
  'correcting the final day restores the verified first assignment inside that employment');
select pg_temp.actor(2);
select ok(private.attendance_former(pg_temp.org(),pg_temp.staff(2),pg_temp.who(2)),
  'the corrected recipient can use the ordinary former window');
rollback to corrected_end;
savepoint late_assignment;
select set_config('test.known_period',public.set_attendance_staff(pg_temp.org(),pg_temp.staff(4),0,0,pg_temp.today()-60,null,
  null,false,false,false,false)::text,true);
update public.staffs set user_id=pg_temp.who(4) where id=pg_temp.staff(4);
savepoint before_retirement;
select public.set_attendance_staff(pg_temp.org(),pg_temp.staff(4),current_setting('test.known_period')::bigint,
  (select max(version) from private.attendance_account_bindings where staff_id=pg_temp.staff(4)),
  pg_temp.today()-60,pg_temp.today(),null,false,false,false,false);
select is((select recipient_id from private.attendance_employments(pg_temp.org(),pg_temp.staff(4))),null::uuid,
  'the exclusive end must follow the first link, even for a previously open spell');
select is(private.attendance_payee(pg_temp.org(),pg_temp.staff(4),pg_temp.today()-60,pg_temp.today()),null::uuid,
  'a first link on the day after retirement cannot receive historical pay');
select pg_temp.actor(4);
select is(private.attendance_former(pg_temp.org(),pg_temp.staff(4),pg_temp.who(4)),false,'no former access by late assignment');
rollback to before_retirement;
select set_config('test.known_period',public.set_attendance_staff(pg_temp.org(),pg_temp.staff(4),current_setting('test.known_period')::bigint,
  (select max(version) from private.attendance_account_bindings where staff_id=pg_temp.staff(4)),
  pg_temp.today()-60,pg_temp.today()+1,null,false,false,false,false)::text,true);
select is((select recipient_id from private.attendance_employments(pg_temp.org(),pg_temp.staff(4))),pg_temp.who(4),
  'first verified link on the last day of work is preserved');
select is(private.attendance_payee(pg_temp.org(),pg_temp.staff(4),pg_temp.today(),pg_temp.today()+1),pg_temp.who(4),
  'the last day of employment is inclusive');
select public.set_attendance_staff(pg_temp.org(),pg_temp.staff(4),current_setting('test.known_period')::bigint,
  (select max(version) from private.attendance_account_bindings where staff_id=pg_temp.staff(4)),
  pg_temp.today()-60,pg_temp.today(),null,false,false,false,false);
select is((select recipient_id from private.attendance_employments(pg_temp.org(),pg_temp.staff(4))),null::uuid,
  'retroactive shortening cannot retain an ineligible first link');
rollback to late_assignment;
update public.staffs set user_id=pg_temp.who(4) where id=pg_temp.staff(4);
select pg_temp.actor(4);
select ok(private.attendance_can(pg_temp.org(),pg_temp.staff(4),'own'),'owner first assignment uses ordinary roster');
select pg_temp.actor(1);
update public.staffs set user_id=null where id=pg_temp.staff(4);
update public.staffs set user_id=pg_temp.who(4) where id=pg_temp.staff(4);
select pg_temp.actor(4);
select ok(not private.attendance_can(pg_temp.org(),pg_temp.staff(4),'own'),'unlink then re-link must be checked');
select pg_temp.actor(1);
select throws_ok($$select public.set_attendance_staff(pg_temp.org(),pg_temp.staff(4),0,0,null,null,
 null,false,false,true,false)$$,'40001','attendance_changed','old binding cannot confirm current account');
select public.set_attendance_staff(pg_temp.org(),pg_temp.staff(4),0,
 (select max(version) from private.attendance_account_bindings where staff_id=pg_temp.staff(4)),
 null,null,null,false,false,true,false);
select pg_temp.actor(4);
select ok(private.attendance_can(pg_temp.org(),pg_temp.staff(4),'own'),'owner confirms the correct recipient');
select pg_temp.actor(1);
update public.staffs set user_id=null where id=pg_temp.staff(4);
savepoint lifecycle;
select public.set_attendance_permissions(pg_temp.org(),pg_temp.member(2),
  (select max(version) from private.attendance_account_access where membership_id=pg_temp.member(2)),
  '[{"permission":"attendance","scope":"all","targetId":null},
    {"permission":"payroll_read","scope":"staff","targetId":"93e00000-0000-4000-8000-000000000004"}]');
select set_config('test.first_spell',public.set_attendance_staff(pg_temp.org(),pg_temp.staff(2),0,0,
  pg_temp.today()-120,pg_temp.today()+5,current_setting('test.group_id')::uuid,false,false,false,false)::text,true);
select public.set_attendance_staff(pg_temp.org(),pg_temp.staff(2),current_setting('test.first_spell')::bigint,0,
  pg_temp.today()+9,null,null,false,false,false,true);
select pg_temp.actor(2);
select ok(private.attendance_can(pg_temp.org(),pg_temp.staff(2),'own'),'future rehire preserves current self');
select ok(private.attendance_can(pg_temp.org(),null,'attendance'),'future rehire preserves current job');
select is(private.attendance_staff_scope(pg_temp.org(),pg_temp.staff(2),pg_temp.today()+7)->>'eligible',
  'false','gap between employments is excluded');
select pg_temp.actor(1);
select is((select jsonb_array_length(x->'periods') from jsonb_array_elements(public.read_attendance_settings(pg_temp.org())->'staff') x
  where x->>'id'=pg_temp.staff(2)::text),2,'current and future employment are separately selectable');
select is((select x->>'version' from jsonb_array_elements(public.read_attendance_settings(pg_temp.org())->'staff') x
  where x->>'id'=pg_temp.staff(2)::text),current_setting('test.first_spell'),'current period is initially selected');
select public.set_attendance_staff(pg_temp.org(),pg_temp.staff(2),current_setting('test.first_spell')::bigint,0,
  pg_temp.today()-120,pg_temp.today()+5,null,false,false,false,false);
select is(private.attendance_staff_scope(pg_temp.org(),pg_temp.staff(2),pg_temp.today())->>'groupId',
  null::text,'change the current group after scheduling rehire');
select throws_ok($$select public.set_attendance_staff(pg_temp.org(),pg_temp.staff(2),current_setting('test.first_spell')::bigint,0,
  pg_temp.today()-120,pg_temp.today()+5,null,true,false,false,false)$$,'40001','attendance_changed','older employment version rejected');
select public.set_attendance_staff(pg_temp.org(),pg_temp.staff(2),
  (select version from private.attendance_employments(pg_temp.org(),pg_temp.staff(2)) where starts_on>pg_temp.today()),0,
  pg_temp.today()+9,null,current_setting('test.group_id')::uuid,false,false,false,false);
select is(private.attendance_staff_scope(pg_temp.org(),pg_temp.staff(2),pg_temp.today()+9)->>'groupId',
  current_setting('test.group_id'),'future edit is independent of the current period');
select is(private.attendance_staff_scope(pg_temp.org(),pg_temp.staff(2),pg_temp.today())->>'groupId',
  null::text,'no early reassignment');
update public.staffs set deleted_at=clock_timestamp() where id=pg_temp.staff(4);
select is((select jsonb_array_length(x->'permissions') from jsonb_array_elements(public.read_attendance_settings(pg_temp.org())->'members') x
  where x->>'id'=pg_temp.member(2)::text),1,'removed assignee does not block editing another job');
update public.staffs set deleted_at=clock_timestamp() where id=pg_temp.staff(2);
select ok(not private.attendance_active_member(pg_temp.org(),pg_temp.who(2)),'deleted roster alone cannot restore self');
insert into public.staffs(id,organization_id,name,user_id)
 values('93e00000-0000-4000-8000-000000000005',pg_temp.org(),'同姓同名',pg_temp.who(2));
select ok(private.attendance_active_member(pg_temp.org(),pg_temp.who(2)),'new active row wins over a deleted roster');
select pg_temp.actor(2);
select ok(not private.attendance_can(pg_temp.org(),null,'attendance'),'new row cannot inherit old grants');
rollback to lifecycle;
select set_config('test.quit_v',public.set_attendance_staff(pg_temp.org(),pg_temp.staff(2),0,0,pg_temp.today()-100,pg_temp.today()-89,
  null,false,false,false,false)::text,true);
select pg_temp.actor(2);
select ok(private.attendance_former(pg_temp.org(),pg_temp.staff(2),pg_temp.who(2)),'last authorized former day');
select ok(not private.attendance_can(pg_temp.org(),pg_temp.staff(2),'own'),'former no active work access');
savepoint archived;
select pg_temp.actor(1);
update public.staffs set user_id=null where id=pg_temp.staff(2);
select public.set_attendance_staff(pg_temp.org(),pg_temp.staff(2),current_setting('test.quit_v')::bigint,
  (select max(version) from private.attendance_account_bindings where staff_id=pg_temp.staff(2)),
  pg_temp.today()-100,pg_temp.today()-89,current_setting('test.group_id')::uuid,false,true,false,false);
select pg_temp.actor(2);
select ok(private.attendance_former(pg_temp.org(),pg_temp.staff(2),pg_temp.who(2)),
  'editing an exclusion after unlink keeps the verified former recipient');
rollback to archived;
savepoint reassigned;
select pg_temp.actor(1);
select public.set_attendance_staff(pg_temp.org(),pg_temp.staff(2),current_setting('test.quit_v')::bigint,0,
  pg_temp.today()-88,null,null,false,false,false,true);
update public.staffs set user_id=pg_temp.who(4) where id=pg_temp.staff(2);
select public.set_attendance_staff(pg_temp.org(),pg_temp.staff(2),current_setting('test.quit_v')::bigint,
  (select max(version) from private.attendance_account_bindings where staff_id=pg_temp.staff(2)),
  pg_temp.today()-100,pg_temp.today()-89,current_setting('test.group_id')::uuid,false,false,true,false);
select is((select recipient_id from private.attendance_employments(pg_temp.org(),pg_temp.staff(2))
  where ends_before=pg_temp.today()-89),pg_temp.who(2),'confirmation on a group edit cannot replace the past payee');
select is(private.attendance_payee(pg_temp.org(),pg_temp.staff(2),pg_temp.today()-100,pg_temp.today()-89),null,
 'new account never receives a former employment');
select is((select x->>'formerBinding' from jsonb_array_elements(public.read_attendance_settings(pg_temp.org())->'staff') s
  cross join lateral jsonb_array_elements(s->'periods') x where s->>'id'=pg_temp.staff(2)::text
  and x->>'endsBefore'=(pg_temp.today()-89)::text),'true','past binding is not an editable confirmation');
rollback to reassigned;
select pg_temp.actor(1);
select public.set_attendance_staff(pg_temp.org(),pg_temp.staff(2),current_setting('test.quit_v')::bigint,0,pg_temp.today()-100,
  pg_temp.today()-90,null,false,false,false,false);
select pg_temp.actor(2);
select ok(not private.attendance_former(pg_temp.org(),pg_temp.staff(2),pg_temp.who(2)),'day 91 outside window');
update public.staffs set user_id=pg_temp.who(4) where id=pg_temp.staff(2);
select is(private.attendance_payee(pg_temp.org(),pg_temp.staff(2),pg_temp.today()-100,pg_temp.today()-90),null,'re-link does not transfer recipient');
select pg_temp.actor(4);
select ok(not private.attendance_former(pg_temp.org(),pg_temp.staff(2),pg_temp.who(4)),'re-linked account does not inherit former access');
update public.user_session_activity set revoked_at=clock_timestamp() where user_id=pg_temp.who(4);
set local role authenticated;
select throws_ok($$select public.read_attendance_access(pg_temp.org())$$,'42501','attendance_denied','revoked Web session denied');
reset role;
select * from finish();
rollback;
