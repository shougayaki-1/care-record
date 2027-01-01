-- #306. The Web scenario shares this synthetic #509 employment and grant.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select plan(19);
create function pg_temp.i509(i integer) returns uuid language sql immutable
as $$ select ('15100000-0000-4000-8000-' || pg_catalog.lpad(i::text,12,'0'))::uuid $$;
-- Named periods and artifact are reused by both browser and pgTAP.
create function pg_temp.today509() returns date language sql stable
as $$ select (pg_catalog.statement_timestamp() at time zone 'Asia/Tokyo')::date $$;
create function pg_temp.until306() returns date language sql stable
 as $$select date_trunc('month',(pg_temp.today509()-10)::timestamp)::date$$;
create function pg_temp.from306() returns date language sql stable
 as $$select (pg_temp.until306()-interval '1 month')::date$$;
create temp table synthetic_serial as select 8100000000000000+nextval('private.attendance_v2_identity_version') as v;
create function pg_temp.seal306() returns bigint language sql stable as $$select v from synthetic_serial$$;
insert into auth.users (id, aud, role, created_at, updated_at)
select pg_temp.i509(i), 'authenticated', 'authenticated', now(), now() from (values (21),(22),(23)) v(i);
insert into public.organizations (id, name) values
  (pg_temp.i509(1),'fixture-office-one'), (pg_temp.i509(2),'fixture-office-two'), (pg_temp.i509(3),'fixture-office-three');
insert into public.staffs(id,organization_id,name) values
  (pg_temp.i509(11),pg_temp.i509(1),'Synthetic Same Name'),
  (pg_temp.i509(12),pg_temp.i509(2),'Synthetic Same Name'),
  (pg_temp.i509(13),pg_temp.i509(3),'Synthetic Same Name');
insert into private.attendance_v2_identity_people
values (pg_temp.i509(41),now()-interval '120 days',now()-interval '100 days',pg_temp.i509(23),pg_temp.i509(141));
insert into private.attendance_v2_identity_employers
select pg_temp.i509(i),now()-interval '120 days',now()-interval '100 days',pg_temp.i509(23),pg_temp.i509(142)
from (values (31),(32)) x(i);
insert into private.attendance_v2_identity_staff
select pg_temp.i509(s),pg_temp.i509(e),pg_temp.i509(41),now()-interval '120 days',now()-interval '100 days',pg_temp.i509(23),pg_temp.i509(143)
from (values (51,31),(52,32)) x(s,e);

insert into private.attendance_v2_identity_revisions (
 kind, entity_id, employer_id, staff_id, organization_id, legacy_staff_id, actor_id,
 employment_contract_id, state, effective_from, effective_until, registered_at, approved_at, approved_by, approval_basis_id
)
select kind, pg_temp.i509(i), pg_temp.i509(e), pg_temp.i509(s), pg_temp.i509(o), pg_temp.i509(l),
 pg_temp.i509(a), pg_temp.i509(c), 'approved', pg_temp.today509()-365, pg_temp.today509()+30,
 now()-interval '90 days',now()-interval '89 days',pg_temp.i509(23),pg_temp.i509(144)
from (values
 ('employer',31,31,null,null,null,null,null), ('employer',32,32,null,null,null,null,null),
 ('staff',51,31,51,null,null,null,null), ('staff',52,32,52,null,null,null,null),
 ('employment',61,31,51,null,null,null,null), ('employment',62,32,52,null,null,null,null),
 ('payroll',71,31,51,null,null,null,61), ('payroll',72,32,52,null,null,null,62),
 ('assignment',81,31,51,1,11,null,61), ('assignment',82,31,51,2,12,null,61),
 ('assignment',83,32,52,3,13,null,62), ('account',91,31,51,null,null,21,null),
 ('account',92,32,52,null,null,21,null)
) x(kind,i,e,s,o,l,a,c);
create temp table basis509 as
with b as (
  insert into private.attendance_v2_identity_sealed_basis (
    organization_id, employer_id, staff_id, record_id, result_version, period_from, period_until,
    assignment_version, recorded_actor_id, finalized_actor_id, finalized_at, input_version, setting_version,
    calendar_version, rule_version, rounding_version, approval_version, template_version)
  select pg_temp.i509(1),pg_temp.i509(31),pg_temp.i509(51),pg_temp.i509(101),pg_temp.seal306(),
    pg_temp.from306(),pg_temp.until306(),version,pg_temp.i509(21),pg_temp.i509(23), now()-interval '9 days',
    pg_temp.i509(111),pg_temp.i509(112),pg_temp.i509(113),pg_temp.i509(114),pg_temp.i509(115),pg_temp.i509(116),pg_temp.i509(117)
    from private.attendance_v2_identity_revisions where kind='assignment' and entity_id=pg_temp.i509(81)
  returning version
) select version from b;
insert into private.attendance_v2_identity_incidents (
 incident_id,employer_id,staff_id,impact_from,impact_until,state,registered_at,approved_at,approved_by,approval_basis_id)
values (pg_temp.i509(121),pg_temp.i509(31),pg_temp.i509(51),pg_temp.from306(),pg_temp.today509()+1,
  'blocked',now()-interval '8 days',now()-interval '8 days',pg_temp.i509(23),pg_temp.i509(145));
insert into private.attendance_v2_identity_revisions (
 kind,entity_id,employer_id,staff_id,actor_id,state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id,replaces_version
)
select kind,entity_id,employer_id,staff_id,actor_id,'revoked',effective_from,effective_until,
  now()-interval '7 days',now()-interval '7 days',pg_temp.i509(23),pg_temp.i509(146),version
from private.attendance_v2_identity_revisions where kind='account' and entity_id=pg_temp.i509(91);
insert into private.attendance_v2_identity_revisions (
 kind,entity_id,employer_id,staff_id,actor_id,state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id
) values (
 'account',pg_temp.i509(93),pg_temp.i509(31),pg_temp.i509(51),pg_temp.i509(22),'approved',
 pg_temp.today509()-7,pg_temp.today509()+30,now()-interval '7 days',now()-interval '7 days',pg_temp.i509(23),pg_temp.i509(147)
);
insert into private.attendance_v2_identity_incidents (
 incident_id,employer_id,staff_id,impact_from,impact_until,state,registered_at,approved_at,approved_by,approval_basis_id,replaces_version)
select incident_id,employer_id,staff_id,impact_from,impact_until,'cleared',now()-interval '6 days',now()-interval '6 days',
 pg_temp.i509(23),pg_temp.i509(148),version from private.attendance_v2_identity_incidents where incident_id=pg_temp.i509(121) and state='blocked';
insert into private.attendance_v2_identity_revisions (
 kind,entity_id,employer_id,staff_id,state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id,replaces_version
)
select kind,entity_id,employer_id,staff_id,'approved',effective_from,pg_temp.today509()-5,
 now()-interval '5 days',now()-interval '5 days',pg_temp.i509(23),pg_temp.i509(149),version
from private.attendance_v2_identity_revisions where kind='employment' and entity_id=pg_temp.i509(61);
insert into private.attendance_v2_identity_former_grants (
 grant_id,organization_id,employer_id,staff_id,actor_id,account_version,ended_employment_version,
 first_former_date,viewer_days,business_revoked_at,granted_at,approved_by,approval_basis_id
)
select pg_temp.i509(130),pg_temp.i509(1),pg_temp.i509(31),pg_temp.i509(51),pg_temp.i509(22),
 a.version,e.version,pg_temp.today509()-5,2,now()-interval '5 days',now()-interval '4 days',pg_temp.i509(23),pg_temp.i509(150)
from private.attendance_v2_identity_revisions a, private.attendance_v2_identity_revisions e
where a.kind='account' and a.entity_id=pg_temp.i509(93) and e.kind='employment'
  and e.entity_id=pg_temp.i509(61) and e.replaces_version is not null;
insert into private.attendance_v2_identity_releases (
 release_id,sealed_basis_version,kind,released_at,released_by,release_basis_id,incident_version)
select pg_temp.i509(131),basis509.version,'payroll-statement',now()-interval '1 day',pg_temp.i509(23),pg_temp.i509(151),
 (select max(i.version) from private.attendance_v2_identity_incidents i where i.incident_id=pg_temp.i509(121) and i.state = 'cleared')
from basis509;
insert into private.attendance_v2_identity_former_grants (
 grant_id,organization_id,employer_id,staff_id,actor_id,account_version,ended_employment_version,
 first_former_date,viewer_days,business_revoked_at,granted_at,approved_by,approval_basis_id,
 correction_from,correction_until,correction_basis_id,replaces_version)
select grant_id,organization_id,employer_id,staff_id,actor_id,account_version,ended_employment_version,
 first_former_date,viewer_days,business_revoked_at,now()-interval '2 days',pg_temp.i509(23),pg_temp.i509(152),
 pg_temp.today509()-2,pg_temp.today509()+2,pg_temp.i509(155),version
from private.attendance_v2_identity_former_grants where grant_id=pg_temp.i509(130);
-- #306 former desk: exact, independently issued statement on the original sealed record.
insert into private.attendance_v2_office_controls(organization_id,mode) values(pg_temp.i509(1),'formal');
insert into private.attendance_v2_month_close_cases(case_id,organization_id,employer_id,office_id,worker_id,
 period_start,binding_version,read_grant,finalize_grant,operator_id,mode_version,office_label,recorded_at,expires_at,recorded_by_role)
select pg_temp.i509(320),b.organization_id,b.employer_id,pg_temp.i509(301),b.staff_id,b.period_from,b.assignment_version,1,2,
 pg_temp.i509(23),m.state_version,'合成事業所',now()-interval '10 days',now()-interval '10 days'+interval '20 minutes',current_role
from private.attendance_v2_identity_sealed_basis b
join private.attendance_v2_office_controls m using(organization_id) where b.record_id=pg_temp.i509(101);
insert into private.attendance_v2_month_close_artifacts
select b.result_version,c.case_id,c.organization_id,c.employer_id,c.office_id,c.worker_id,b.period_from,b.period_until,c.mode_version,1,
 (select jsonb_agg(jsonb_build_object('day',b.period_from+n)) from generate_series(0,b.period_until-b.period_from-1) n),
 now()-interval '10 days' from private.attendance_v2_month_close_cases c
join private.attendance_v2_identity_sealed_basis b using(organization_id)
where c.case_id=pg_temp.i509(320) and b.record_id=pg_temp.i509(101);
insert into private.attendance_v2_ordinary_payroll_rates(
 version,organization_id,employer_id,office_id,staff_id,assignment_version,employment_version,payroll_version,
 effective_from,effective_until,hourly_yen,source_id,recorded_at)
select b.version,b.organization_id,b.employer_id,pg_temp.i509(301),b.staff_id,b.assignment_version,
 (select version from private.attendance_v2_identity_revisions where entity_id=pg_temp.i509(61) and replaces_version is null),
 (select version from private.attendance_v2_identity_revisions where entity_id=pg_temp.i509(71)),
 b.period_from,b.period_until,1600,pg_temp.i509(302),now()-interval '20 days'
from private.attendance_v2_identity_sealed_basis b where b.record_id=pg_temp.i509(101);
insert into private.attendance_v2_ordinary_payroll_cases(
 case_id,organization_id,employer_id,office_id,staff_id,binding_version,payroll_version,period_start,period_end,
 mode_version,close_result_version,rate_version,closure,classification,nonwork_pay,other_pay,source_id,source_fingerprint,
 review_actor,final_actor,release_actor,review_person,final_person,release_person,recorded_at,expires_at)
select pg_temp.i509(303),r.organization_id,r.employer_id,r.office_id,r.staff_id,r.assignment_version,r.payroll_version,
 r.effective_from,r.effective_until,m.state_version,pg_temp.seal306(),r.version,'{}','ordinary-only','none-confirmed','none-confirmed',
 pg_temp.i509(304),repeat(md5(pg_temp.i509(304)::text),2),pg_temp.i509(305),pg_temp.i509(23),pg_temp.i509(306),
 pg_temp.i509(307),pg_temp.i509(308),pg_temp.i509(309),now()-interval '9 days',now()+interval '1 day'
from private.attendance_v2_ordinary_payroll_rates r
join private.attendance_v2_office_controls m using(organization_id) where r.source_id=pg_temp.i509(302);
insert into private.attendance_v2_ordinary_payroll_reviews
select case_id,review_actor,review_person,review_id,1,2,now()-interval '9 days'
from private.attendance_v2_ordinary_payroll_cases where case_id=pg_temp.i509(303);
insert into private.attendance_v2_ordinary_payroll_results
select case_id,pg_temp.i509(101),final_actor,final_person,final_id,3,4,pg_temp.seal306(),rate_version,28800,1600,12800,now()-interval '9 days'
from private.attendance_v2_ordinary_payroll_cases where case_id=pg_temp.i509(303);
insert into private.attendance_v2_ordinary_payroll_releases
select case_id,release_actor,release_person,release_id,5,6,'ordinary-payroll-seconds-v1',now()-interval '3 days'
from private.attendance_v2_ordinary_payroll_cases where case_id=pg_temp.i509(303);
insert into private.attendance_v2_ordinary_payroll_issuances
values (pg_temp.i509(310),pg_temp.i509(303),pg_temp.i509(311),pg_temp.i509(312),pg_temp.i509(313),7,
 'ordinary-payroll-seconds-v1',now()-interval '2 days');
insert into private.attendance_v2_former_desks
select pg_temp.i509(314),max(version),true,pg_temp.i509(23),pg_temp.i509(315),now(),now()+interval '1 day'
from private.attendance_v2_identity_former_grants where grant_id=pg_temp.i509(130);
-- End of #306 ledger seed.
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
select pg_temp.i509(i)::text,'fixture-306-'||i,pg_temp.i509(i),now(),now()+interval '1 hour' from generate_series(21,22) i;
create function pg_temp.login306(i int,oauth boolean default false) returns void language sql as $$
 select set_config('request.jwt.claims',jsonb_strip_nulls(jsonb_build_object('sub',pg_temp.i509(i),'role','authenticated',
  'session_id','fixture-306-'||i,'client_id',case when oauth then 'connector' end))::text,true)
$$;
create function pg_temp.act306(i int,p text default 'view',d date default null) returns jsonb language sql as $$
 select public.payroll_former_desk(pg_temp.i509(i),p,d,case when p not in ('list','view') then gen_random_uuid() end)
$$;
select pg_temp.login306(22);
select is(pg_temp.act306(314)-'office','{"statements":[],"correctionOpen":true}'::jsonb,
 'A36 delayed statement does not disclose existence or amount beyond the viewing cutoff');
select is(pg_temp.act306(314,'disclosure')->>'receipt',pg_temp.act306(314,'disclosure')->>'receipt',
 'duplicate requests return the original desk receipt');
select ok(pg_temp.act306(314,'inquiry')?'receipt','a secure correction inquiry is independent of the view');
select ok(pg_temp.act306(314,'correction',pg_temp.today509()-11)?'receipt',
 'the dedicated correction window is independent of the expired viewing window');
select ok(pg_temp.act306(314,'correction',pg_temp.today509()) is null,'no correction outside employment');
select is((select count(*) from private.attendance_v2_former_contacts),3::bigint,
 'three distinct requests persisted without rewriting the issued record');
select pg_temp.login306(21);
select ok(pg_temp.act306(314) is null,'previous actor cannot reach the independent desk');
select pg_temp.login306(22,true);
select ok(pg_temp.act306(314) is null,'no OAuth access to former Web desks');
select pg_temp.login306(22);
-- Extension appointment
insert into private.attendance_v2_identity_former_grants (
 grant_id,organization_id,employer_id,staff_id,actor_id,account_version,ended_employment_version,
 first_former_date,viewer_days,business_revoked_at,granted_at,approved_by,approval_basis_id,
 extension_until,extension_approved_at,extension_basis_id,
 correction_from,correction_until,correction_basis_id,replaces_version)
select grant_id,organization_id,employer_id,staff_id,actor_id,account_version,ended_employment_version,
 first_former_date,viewer_days,business_revoked_at,now()-interval '1 day',pg_temp.i509(23),pg_temp.i509(152),
 pg_temp.today509()+3,now()-interval '1 day',pg_temp.i509(153),
 correction_from,correction_until,correction_basis_id,version
from private.attendance_v2_identity_former_grants where grant_id=pg_temp.i509(130) and replaces_version is not null;
insert into private.attendance_v2_former_desks
select pg_temp.i509(316),max(version),true,pg_temp.i509(23),pg_temp.i509(317),now(),now()+interval '1 day'
from private.attendance_v2_identity_former_grants where grant_id=pg_temp.i509(130);
-- Verify receipt
select ok(pg_temp.act306(314) is null,'replaced desk cannot be reused');
select is(pg_temp.act306(316)->'statements'->0,
 jsonb_build_object('from',pg_temp.from306(),'through',pg_temp.until306()-1,'lastDay',pg_temp.today509()+2,
 'seconds',28800,'rate',1600,'gross',12800),'A36 previously approved extension releases exactly the issued statement');
select is(pg_temp.act306(null,'list'),jsonb_build_array(pg_temp.i509(316)),'opaque independent desk selection only');
select ok(not has_table_privilege('authenticated','private.attendance_v2_former_contacts','INSERT') and
 not has_function_privilege('mcp_import','public.payroll_former_desk(uuid,text,date,uuid)','EXECUTE') and
 not has_function_privilege('service_role','public.payroll_former_desk(uuid,text,date,uuid)','EXECUTE'),
 'no direct contacts or connector or runtime admin grants');
insert into private.attendance_v2_identity_incidents (
 incident_id,employer_id,staff_id,impact_from,impact_until,state,registered_at,approved_at,approved_by,approval_basis_id)
values (pg_temp.i509(122),pg_temp.i509(31),pg_temp.i509(51),pg_temp.from306(),pg_temp.until306(),'blocked',
  now()-interval '8 hours',now()-interval '8 hours',pg_temp.i509(23),pg_temp.i509(160));
select is(pg_temp.act306(316)->'statements','[]'::jsonb,'incident stops access without exposing counts');
update private.attendance_v2_office_controls set mode='normal-stop' where organization_id=pg_temp.i509(1);
select is(pg_temp.act306(316)->>'readOnly','true','stopped legacy desk stays read-only');
select is(pg_temp.act306(316)->>'correctionOpen','false','correction action is unavailable during a stop');
select ok(pg_temp.act306(316,'disclosure') is null and pg_temp.act306(316,'inquiry') is null,
  'legacy stop protects both kinds of new requests');
select ok(pg_temp.act306(316,'correction',pg_temp.today509()-12) is null,'stop blocks a new correction inside the allowed dates');
select is((select count(*) from private.attendance_v2_former_contacts),3::bigint,'no contacts added while stopped');
update private.attendance_v2_office_controls set mode='emergency-stop' where organization_id=pg_temp.i509(1);
select ok(pg_temp.act306(316) is null and pg_temp.act306(null,'list')='[]'::jsonb,'emergency stop also hides the desk');
select * from finish();
rollback;
