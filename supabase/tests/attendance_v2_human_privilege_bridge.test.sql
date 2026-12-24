-- #510 only in private disposable pgTAP environments; no real identities.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public,extensions;
select plan(26);

create function pg_temp.ov(i integer) returns uuid language sql immutable
as $$select ('20600000-7800-4000-8000-'||pg_catalog.lpad(i::text,12,'0'))::uuid$$;
create function pg_temp.od() returns date language sql stable
as $$select (pg_catalog.statement_timestamp() at time zone 'Asia/Tokyo')::date$$;
create function pg_temp.oactor(i integer, oauth boolean default false, alternate text default null) returns text language sql volatile
as $$select pg_catalog.set_config('request.jwt.claims',
  (pg_catalog.jsonb_build_object('sub',pg_temp.ov(i),'role','authenticated','session_id',coalesce(alternate,'fixture-206-'||i))
    || case when oauth then pg_catalog.jsonb_build_object('client_id',pg_temp.ov(90)) else '{}'::jsonb end)::text,true)$$;
create function pg_temp.omode() returns bigint language sql stable
as $$select state_version from private.attendance_v2_office_controls where organization_id=pg_temp.ov(1)$$;
create function pg_temp.obind() returns bigint language sql stable
as $$select version from private.attendance_v2_privilege_bindings where binding_id=pg_temp.ov(101)$$;
create function pg_temp.oevent(i integer) returns bigint language sql stable
as $$select pg_catalog.max(version) from private.attendance_v2_privilege_events where record_id=pg_temp.ov(i)$$;

insert into auth.users(id,aud,role,created_at,updated_at,encrypted_password)
select pg_temp.ov(i),'authenticated','authenticated',now(),now(),'fixture-marker-not-a-password'
from pg_catalog.generate_series(11,15) i;
insert into public.organizations(id,name) values (pg_temp.ov(1),'Synthetic 206 workspace'),(pg_temp.ov(2),'Synthetic alternate');
insert into public.organization_members(id,organization_id,user_id,role)
select pg_temp.ov(i+110),pg_temp.ov(1),pg_temp.ov(i),case when i=15 then 'owner' else 'member' end
from pg_catalog.generate_series(11,15) i;
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
select pg_temp.ov(i)::text,'fixture-206-'||i,pg_temp.ov(i),now(),now()+interval '1 hour'
from pg_catalog.generate_series(11,15) i;
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
values(pg_temp.ov(91)::text,'fixture-206-alt',pg_temp.ov(11),now(),now()+interval '1 hour');
insert into private.attendance_v2_office_controls(organization_id,mode) values(pg_temp.ov(1),'formal');
insert into private.attendance_v2_identity_people(person_id,registered_at,approved_at,approved_by,approval_basis_id)
select pg_temp.ov(i+10),now()-interval '12 hours',now()-interval '10 hours',pg_temp.ov(11),pg_temp.ov(80)
from pg_catalog.generate_series(11,15) i;
insert into private.attendance_v2_identity_employers(employer_id,registered_at,approved_at,approved_by,approval_basis_id)
values(pg_temp.ov(5),now()-interval '12 hours',now()-interval '10 hours',pg_temp.ov(11),pg_temp.ov(81));
insert into private.attendance_v2_identity_staff(staff_id,employer_id,person_id,registered_at,approved_at,approved_by,approval_basis_id)
select pg_temp.ov(i+40),pg_temp.ov(5),pg_temp.ov(i+10),now()-interval '12 hours',now()-interval '10 hours',pg_temp.ov(11),pg_temp.ov(82)
from pg_catalog.generate_series(11,15) i;
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,actor_id,state,effective_from,effective_until,
  registered_at,approved_at,approved_by,approval_basis_id)
select k,pg_temp.ov(j),pg_temp.ov(5),pg_temp.ov(i+40),pg_temp.ov(a),'approved',pg_temp.od()-1,pg_temp.od()+8,
  now()-interval '10 hours',now()-interval '9 hours',pg_temp.ov(11),pg_temp.ov(83)
from pg_catalog.generate_series(11,15) i cross join lateral(values('staff',i+40,null),('account',i+60,i)) f(k,j,a)
union all select 'employer',pg_temp.ov(5),pg_temp.ov(5),null,null,'approved',pg_temp.od()-1,pg_temp.od()+8,
  now()-interval '10 hours',now()-interval '9 hours',pg_temp.ov(11),pg_temp.ov(83);
insert into private.attendance_v2_privilege_bindings(binding_id,organization_id,employer_id,office_id,binding_kind,
  scope_basis_id,valid_from,valid_until,active)
values(pg_temp.ov(101),pg_temp.ov(1),pg_temp.ov(5),pg_temp.ov(6),'office-settings',pg_temp.ov(84),pg_temp.od()-1,pg_temp.od()+8,true);

create function pg_temp.oseal(i integer, record_id integer, actor_i integer, holder_i integer, a text,
  basis bigint default null, prior bigint default null)
returns void language plpgsql as $$
declare
  ap jsonb := private.resolve_attendance_v2_identity_person(pg_temp.ov(5),pg_temp.ov(actor_i+40),pg_temp.ov(actor_i));
  hp jsonb := private.resolve_attendance_v2_identity_person(pg_temp.ov(5),pg_temp.ov(holder_i+40),pg_temp.ov(holder_i));
  admin boolean := a in ('initial','replace','recover','end-responsible');
begin
  insert into private.attendance_v2_privilege_decisions(decision_id,organization_id,employer_id,action,actor_id,actor_staff_id,
    actor_person_id,actor_account_version,actor_authority_version,actor_incident_version,binding_version,target_record_id,target_actor_id,
    target_staff_id,target_person_id,target_account_version,target_authority_version,target_incident_version,operation,relation,
    independent_source_id,authorization_date,recorded_at,available_at,expires_at,reason)
  values(pg_temp.ov(i),pg_temp.ov(1),pg_temp.ov(5),a,pg_temp.ov(actor_i),pg_temp.ov(actor_i+40),pg_temp.ov(actor_i+10),
    (ap->>'accountVersion')::bigint,(ap->>'actorAuthorityVersion')::bigint,null,pg_temp.obind(),pg_temp.ov(record_id),pg_temp.ov(holder_i),
    pg_temp.ov(holder_i+40),pg_temp.ov(holder_i+10),(hp->>'accountVersion')::bigint,(hp->>'actorAuthorityVersion')::bigint,null,
    case when not admin then 'read-office-settings' end,case when not admin then 'office' end,
    pg_temp.ov(85),pg_temp.od(),now()-interval '30 seconds',now()-interval '20 seconds',now()+interval '5 minutes','synthetic approved decision');
  insert into private.attendance_v2_privilege_office_reviews(review_id,decision_id,mode_version,basis_version,replaces_version,
    scope_from,scope_until,valid_from,valid_until,employer_label,office_label,recipient_label,expires_at)
  values(pg_temp.ov(i+100),pg_temp.ov(i),pg_temp.omode(),basis,prior,pg_temp.od(),pg_temp.od()+4,pg_temp.od(),pg_temp.od()+4,
    'Synthetic employer','Synthetic office','Synthetic recipient',now()+interval '4 minutes');
end $$;

create function pg_temp.otoken(n integer) returns text language sql immutable
as $$select pg_catalog.lpad(n::text,43,'q')$$;
create function pg_temp.oproof(i integer, actor_i integer, n integer, target_i integer default null,
  purpose text default 'attendance_v2_privilege_decision', expire boolean default false)
returns void language sql as $$
  insert into public.reauth_grants(user_id,auth_session_id,purpose,token_hash,created_at,expires_at,
    attendance_v2_organization_id,attendance_v2_decision_id,attendance_v2_mode_version,attendance_v2_review_id)
  values(pg_temp.ov(actor_i),'fixture-206-'||actor_i,purpose,pg_catalog.encode(extensions.digest(pg_temp.otoken(n),'sha256'),'hex'),
    now()-interval '2 minutes',now()+case when expire then interval '-1 minute' else interval '2 minutes' end,
    pg_temp.ov(1),pg_temp.ov(i),case when purpose='attendance_v2_identity_setup_decision' then pg_temp.omode() end,
    case when purpose='attendance_v2_privilege_decision' then pg_temp.ov(coalesce(target_i,i)+100) end);
$$;

select is((select count(*) from private.attendance_v2_privilege_office_reviews),0::bigint,'no seeded issuer approval');
select ok(not pg_catalog.has_table_privilege('authenticated','private.attendance_v2_privilege_office_reviews','INSERT')
  and not pg_catalog.has_table_privilege('service_role','private.attendance_v2_privilege_office_reviews','INSERT')
  and not pg_catalog.has_table_privilege('mcp_import','private.attendance_v2_privilege_office_reviews','INSERT'),'no runtime review writers');
select ok(pg_catalog.has_function_privilege('authenticated','public.apply_attendance_v2_privilege_office_decision(uuid,uuid,uuid,text)','EXECUTE')
  and not pg_catalog.has_function_privilege('mcp_import','public.apply_attendance_v2_privilege_office_decision(uuid,uuid,uuid,text)','EXECUTE')
  and not pg_catalog.has_function_privilege('service_role','public.apply_attendance_v2_privilege_office_decision(uuid,uuid,uuid,text)','EXECUTE'),'only app authenticated role can use wrapper');
select pg_temp.oseal(110,301,11,12,'initial');
select pg_temp.oactor(15);
select is(public.review_attendance_v2_privilege_office_decision(pg_temp.ov(1),pg_temp.ov(110))->>'status','denied','V1 owner cannot read or bootstrap the other human decision');
select pg_temp.oactor(11,true);
select is(public.review_attendance_v2_privilege_office_decision(pg_temp.ov(1),pg_temp.ov(110))->>'status','denied','OAuth claim cannot read browser human decision');
select pg_temp.oactor(11);
select is(public.review_attendance_v2_privilege_office_decision(pg_temp.ov(2),pg_temp.ov(110))->>'status','denied','wrong tenant cannot discover decision');
select is(public.review_attendance_v2_privilege_office_decision(pg_temp.ov(1),pg_temp.ov(110))->'review'->>'reviewId',pg_temp.ov(210)::text,'the independently approved human can view exact review');
select pg_temp.oproof(110,11,1,null,'attendance_v2_identity_setup_decision');
select is(public.apply_attendance_v2_privilege_office_decision(pg_temp.ov(1),pg_temp.ov(110),pg_temp.ov(210),pg_temp.otoken(1))->>'status','held','an identity-purpose proof cannot grant privilege');
select pg_temp.oproof(110,11,2,111);
select is(public.apply_attendance_v2_privilege_office_decision(pg_temp.ov(1),pg_temp.ov(110),pg_temp.ov(210),pg_temp.otoken(2))->>'status','held','an unrelated review proof cannot be used');
select pg_temp.oproof(110,11,3,null,'attendance_v2_privilege_decision',true);
select is(public.apply_attendance_v2_privilege_office_decision(pg_temp.ov(1),pg_temp.ov(110),pg_temp.ov(210),pg_temp.otoken(3))->>'status','held','expired proof not used');
select pg_temp.oproof(110,11,4);
select pg_temp.oactor(11,false,'fixture-206-alt');
select is(public.apply_attendance_v2_privilege_office_decision(pg_temp.ov(1),pg_temp.ov(110),pg_temp.ov(210),pg_temp.otoken(4))->>'status','held','other current session cannot consume proof');
select pg_temp.oactor(11);
select is(public.apply_attendance_v2_privilege_office_decision(pg_temp.ov(1),pg_temp.ov(110),pg_temp.ov(210),pg_temp.otoken(4))->>'status','applied','approved human designates responsibility with one bound proof');
select is(public.apply_attendance_v2_privilege_office_decision(pg_temp.ov(1),pg_temp.ov(110),pg_temp.ov(210),pg_temp.otoken(4))->>'status','held','review and proof cannot append twice');
select is((select count(*) from public.audit_events where request_id=pg_temp.ov(110)::text),1::bigint,'exact successful designation appended one existing audit event');
select pg_temp.oseal(111,302,12,13,'delegate',pg_temp.oevent(301));
select pg_temp.oproof(111,12,5);
select pg_temp.oactor(12);
select is(public.apply_attendance_v2_privilege_office_decision(pg_temp.ov(1),pg_temp.ov(111),pg_temp.ov(211),pg_temp.otoken(5))->>'status','applied','responsibility explicitly delegates this office read permission only');
select ok(not public.check_attendance_v2_office_settings_privilege(pg_temp.ov(1)),'grant management never gives the holder settings access');
select pg_temp.oseal(112,303,13,14,'issue',pg_temp.oevent(302));
select pg_temp.oproof(112,13,6);
select pg_temp.oactor(13);
select is(public.apply_attendance_v2_privilege_office_decision(pg_temp.ov(1),pg_temp.ov(112),pg_temp.ov(212),pg_temp.otoken(6))->>'status','applied','scope-limited delegate issues a distinct read grant');
select pg_temp.oactor(14);
select ok(public.check_attendance_v2_office_settings_privilege(pg_temp.ov(1)),'exact Web grantee admitted internally');
select pg_temp.oactor(14,true);
select ok(not public.check_attendance_v2_office_settings_privilege(pg_temp.ov(1)),'the same person in OAuth is not this Web authority');
select pg_temp.oseal(113,302,12,13,'revoke-delegation',pg_temp.oevent(301),pg_temp.oevent(302));
select pg_temp.oproof(113,12,7);
select pg_temp.oactor(12);
select is(public.apply_attendance_v2_privilege_office_decision(pg_temp.ov(1),pg_temp.ov(113),pg_temp.ov(213),pg_temp.otoken(7))->>'status','applied','revoke appends exact same grant basis and holder');
select pg_temp.oactor(14);
select ok(not public.check_attendance_v2_office_settings_privilege(pg_temp.ov(1)),'dependent grant does not survive delegated authority revocation');
select pg_temp.oseal(115,305,12,14,'issue',pg_temp.oevent(301));
select pg_temp.oproof(115,12,9);
create function pg_temp.fail_510_audit() returns trigger language plpgsql
as $$begin raise exception using errcode='23514',message='synthetic audit validation failure'; end$$;
create trigger synthetic_audit_reject before insert on public.audit_events for each row execute function pg_temp.fail_510_audit();
select pg_temp.oactor(12);
select is(public.apply_attendance_v2_privilege_office_decision(pg_temp.ov(1),pg_temp.ov(115),pg_temp.ov(215),pg_temp.otoken(9))->>'status','held','audit rejection returns fixed rollback status');
select ok(exists(select 1 from public.reauth_grants where token_hash=pg_catalog.encode(extensions.digest(pg_temp.otoken(9),'sha256'),'hex') and used_at is null)
  and not exists(select 1 from private.attendance_v2_privilege_events where decision_id=pg_temp.ov(115)),
  'audit rejection rolls back the proof and privilege in the same transaction');
drop trigger synthetic_audit_reject on public.audit_events;
select ok(not pg_catalog.has_function_privilege('authenticated',
  'private.consume_attendance_v2_bound_reauth(text,uuid,uuid,bigint,uuid,text)','EXECUTE'),'proof consumption is never a callable runtime endpoint');
select pg_temp.oseal(114,304,12,14,'issue',pg_temp.oevent(301));
select pg_temp.oproof(114,12,8);
update private.attendance_v2_office_controls set mode='emergency-stop' where organization_id=pg_temp.ov(1);
select pg_temp.oactor(12);
select is(public.apply_attendance_v2_privilege_office_decision(pg_temp.ov(1),pg_temp.ov(114),pg_temp.ov(214),pg_temp.otoken(8))->>'status','held','mode changes defeat a reviewed and reauthenticated issuance');
select ok(exists(select 1 from public.reauth_grants where token_hash=pg_catalog.encode(extensions.digest(pg_temp.otoken(8),'sha256'),'hex') and used_at is null)
  and not exists(select 1 from private.attendance_v2_privilege_events where decision_id=pg_temp.ov(114)),
  'refusal consumed no proof and appended no privilege');
select * from finish();
rollback;
