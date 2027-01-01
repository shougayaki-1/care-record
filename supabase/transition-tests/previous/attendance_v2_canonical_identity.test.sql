-- #509 isolated synthetic acceptance slice; no user or organization data.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select plan(82);
create function pg_temp.i509(i integer) returns uuid language sql immutable
as $$ select ('15100000-0000-4000-8000-' || pg_catalog.lpad(i::text,12,'0'))::uuid $$;
create function pg_temp.today509() returns date language sql stable
as $$ select (pg_catalog.statement_timestamp() at time zone 'Asia/Tokyo')::date $$;

-- A shared global sequence may have reserved IDs never used by a revision.
do $$ begin perform pg_catalog.nextval('private.attendance_v2_identity_version'::regclass); end $$;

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
create function pg_temp.read509(o integer, e integer, s integer, a integer, c integer, p integer, u integer, d date)
returns jsonb language sql stable as $$
  select private.resolve_attendance_v2_identity(pg_temp.i509(o),pg_temp.i509(e),pg_temp.i509(s),
    pg_temp.i509(a),pg_temp.i509(c),pg_temp.i509(p),pg_temp.i509(u),d)
$$;
select is(pg_temp.read509(1,31,51,81,61,71,21,pg_temp.today509())->'scope'->>'staffId',pg_temp.i509(51)::text,
  'canonical staff ID is independent from workplace staff row');
select is(pg_temp.read509(2,31,51,82,61,71,21,pg_temp.today509())->'scope'->>'staffId',pg_temp.i509(51)::text,
  'A12 same employer second workplace retains canonical staff identity');
select ok(pg_temp.read509(1,31,51,82,61,71,21,pg_temp.today509()) is null,
  'office selector does not widen correct same employer assignment');
select ok(pg_temp.read509(3,31,51,83,61,71,21,pg_temp.today509()) is null,
  'A32 shared account cannot move a canonical employer scope');
select is(pg_temp.read509(3,32,52,83,62,72,21,pg_temp.today509())->'scope'->>'staffId',pg_temp.i509(52)::text,
  'separately attested employer scope is distinct despite common actor and workplace name');
select ok(pg_temp.read509(1,31,51,81,61,72,21,pg_temp.today509()) is null,
  'payroll contract must belong to exact employment');
select ok(pg_temp.read509(1,31,51,81,61,71,22,pg_temp.today509()) is null,
  'unbound account with safe scope cannot read');
select ok(pg_temp.read509(1,31,51,81,61,71,21,pg_temp.today509()+30) is null,
  'exclusive date is not effective');
select ok(pg_temp.read509(1,31,51,81,61,71,21,pg_temp.today509()-300) is not null,
  'A33 effective date can precede registration, recorded and approved evidence remain explicit');
select cmp_ok(
  (pg_temp.read509(1,31,51,81,61,71,21,pg_temp.today509())->'assignment'->>'registeredAt')::timestamptz,
  '<',
  (pg_temp.read509(1,31,51,81,61,71,21,pg_temp.today509())->'assignment'->>'approvedAt')::timestamptz,
  'registration and approval refer to separate immutable instants');

select ok(private.resolve_attendance_v2_identity_person_at(
  pg_temp.i509(31),pg_temp.i509(51),pg_temp.i509(21),now()-interval '89 days 1 microsecond') is null
  and private.resolve_attendance_v2_identity_person_at(
  pg_temp.i509(31),pg_temp.i509(51),pg_temp.i509(21),now()-interval '89 days') is not null,
  'one explicit cutoff filters all signed history at microsecond approval boundary');
select ok(private.resolve_attendance_v2_identity_person_at(
  pg_temp.i509(31),pg_temp.i509(51),pg_temp.i509(21),'infinity'::timestamptz) is null,
  'non-finite private authorization cutoff yields no proof');
select throws_ok($$insert into private.attendance_v2_identity_people
 values (pg_temp.i509(174),now(),now()+interval '1 day',pg_temp.i509(23),pg_temp.i509(176))$$,
 '23514','identity approval is not yet attested','future approval cannot be used to establish a canonical root');
select throws_ok($$insert into private.attendance_v2_identity_incidents (
 incident_id,employer_id,staff_id,impact_from,state,registered_at,approved_at,approved_by,approval_basis_id)
 values (pg_temp.i509(177),pg_temp.i509(31),pg_temp.i509(51),pg_temp.today509(),'blocked',now(),
   now()+interval '1 day',pg_temp.i509(23),pg_temp.i509(178))$$,
 '23514','identity approval is not yet attested','future approval cannot silently activate an incident mid-transaction');

create temp table basis509 as
with b as (
  insert into private.attendance_v2_identity_sealed_basis (
    organization_id, employer_id, staff_id, record_id, result_version, period_from, period_until,
    assignment_version, recorded_actor_id, finalized_actor_id, finalized_at, input_version, setting_version,
    calendar_version, rule_version, rounding_version, approval_version, template_version)
  select pg_temp.i509(1),pg_temp.i509(31),pg_temp.i509(51),pg_temp.i509(101),12,
    pg_temp.today509()-20,pg_temp.today509()-10,version,pg_temp.i509(21),pg_temp.i509(23), now()-interval '9 days',
    pg_temp.i509(111),pg_temp.i509(112),pg_temp.i509(113),pg_temp.i509(114),pg_temp.i509(115),pg_temp.i509(116),pg_temp.i509(117)
    from private.attendance_v2_identity_revisions where kind='assignment' and entity_id=pg_temp.i509(81)
  returning version
) select version from b;
create temp table old_pin509 as
select pg_temp.read509(1,31,51,81,61,71,21,pg_temp.today509()) as receipt;

-- #292: the plans can be reused, the evidence must not be. Exercise
-- the same 35-day path on both sides of a stop and an account change.
create function pg_temp.source490(actor integer, day_offset integer, at_time timestamptz)
returns jsonb language sql stable as $$
  select s.version_pins from private.attendance_v2_actual_source_person_day(
    pg_temp.i509(1),pg_temp.i509(11),pg_temp.i509(actor),pg_temp.today509()-day_offset,at_time) s
  where s.employer_id=pg_temp.i509(31) and s.worker_id=pg_temp.i509(51)
$$;
select ok((select bool_and(pg_temp.source490(21,i,now()) is not distinct from jsonb_build_object(
    'employer',receipt->'employer'->'version','staff',receipt->'staff'->'version',
    'employment',receipt->'employment'->'version','assignment',receipt->'assignment'->'version',
    'account',receipt->'account'->'version','authority',receipt->'actorAuthorityVersion',
    'authorizationDate',receipt->'authorizationDate','incident',null,'dayIncident',null))
  from old_pin509 cross join generate_series(1,35) i),
  'each day retains all independent worker, office, authority and incident versions');
select ok(pg_temp.source490(22,1,now()) is null and pg_temp.source490(21,-1,now()) is null,
  'a warm plan cannot authorize a different account or a future work date');
select ok(not exists(select from private.attendance_v2_actual_source_person_day(
  pg_temp.i509(2),pg_temp.i509(11),pg_temp.i509(21),pg_temp.today509()-1,now())),
  'a second workplace of the same person does not admit the first workplace staff mapping');
select ok((select private.attendance_v2_privilege_actor_is_current(
  pg_temp.i509(31),pg_temp.i509(51),pg_temp.i509(21),pg_temp.i509(41),
  (receipt->'account'->>'version')::bigint,(receipt->>'actorAuthorityVersion')::bigint,null,now())
  from old_pin509), 'current account and generation satisfy a single actor comparison');

insert into private.attendance_v2_identity_incidents (
 incident_id,employer_id,staff_id,impact_from,impact_until,state,registered_at,approved_at,approved_by,approval_basis_id)
values (pg_temp.i509(121),pg_temp.i509(31),pg_temp.i509(51),pg_temp.today509()-30,pg_temp.today509()+1,
  'blocked',now()-interval '8 days',now()-interval '8 days',pg_temp.i509(23),pg_temp.i509(145));
select ok(pg_temp.read509(1,31,51,81,61,71,21,pg_temp.today509()) is null,
  'A35 exact incident scope is suspended');
select ok(pg_temp.source490(21,14,now()-interval '8 days 1 microsecond') is not null
      and pg_temp.source490(21,14,now()-interval '8 days') is null,
  'the day source re-resolves the stop at its exact cutoff, even with the same cached plan');
select ok((select not private.attendance_v2_privilege_actor_is_current(
  pg_temp.i509(31),pg_temp.i509(51),pg_temp.i509(21),pg_temp.i509(41),
  (receipt->'account'->>'version')::bigint,(receipt->>'actorAuthorityVersion')::bigint,null,now())
  from old_pin509), 'a new incident invalidates the same actor comparison in the next statement');
select ok(private.resolve_attendance_v2_identity_person_at(
  pg_temp.i509(31),pg_temp.i509(51),pg_temp.i509(21),now()-interval '8 days 1 microsecond') is not null
  and private.resolve_attendance_v2_identity_person_at(
  pg_temp.i509(31),pg_temp.i509(51),pg_temp.i509(21),now()-interval '8 days') is null,
  'identical explicit cutoff controls incident eligibility at its exact approval instant');
select ok(pg_temp.read509(3,32,52,83,62,72,21,pg_temp.today509()) is not null,
  'A35 existing independent employer proof is not disabled by another incident');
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
 pg_temp.i509(23),pg_temp.i509(148),version from private.attendance_v2_identity_incidents where state='blocked';

select ok(pg_temp.read509(1,31,51,81,61,71,21,pg_temp.today509()) is null, 'A11 old actor loses former link even after incident clears');
select ok(pg_temp.read509(1,31,51,81,61,71,22,pg_temp.today509()) is not null, 'A11 verified replacement scoped account is distinct');
select isnt(pg_temp.read509(1,31,51,81,61,71,22,pg_temp.today509())->'account'->>'version',
  (select receipt->'account'->>'version' from old_pin509), 'A11 new link cannot reuse old identity version');
select ok((pg_temp.read509(1,31,51,81,61,71,22,pg_temp.today509())->>'incidentVersion')::bigint > 0,
  'cleared incident still changes stale receipt pin');
select ok((select bool_and(pg_temp.source490(21,i,now()) is null) from generate_series(1,35) i),
  'all dates reject the original account after revocation despite earlier successful reads');
select ok((select bool_and(p is not null and (p->>'incident')::bigint=i.version
    and (p->>'dayIncident')::bigint is not distinct from (case when d<=30 then i.version end))
  from generate_series(1,35) d
  cross join lateral (select pg_temp.source490(22,d,now()) p) s
  cross join private.attendance_v2_identity_incidents i
  where i.incident_id=pg_temp.i509(121) and i.state='cleared'),
  'the replacement preserves the current clearance and the separate incident range by work date');
select ok(private.resolve_attendance_v2_identity_person(pg_temp.i509(31),pg_temp.i509(51),pg_temp.i509(21)) is null,
  'private anti-self proof cannot consume a revoked actor');
select is(
  private.resolve_attendance_v2_identity_person(pg_temp.i509(31),pg_temp.i509(51),pg_temp.i509(22))->>'personId',
  private.resolve_attendance_v2_identity_person(pg_temp.i509(32),pg_temp.i509(52),pg_temp.i509(21))->>'personId',
  'independently attested employer-specific accounts retain the private same-person proof');
select is((select recorded_actor_id::text from private.attendance_v2_identity_sealed_basis),pg_temp.i509(21)::text,
  'A14 old actor preserved after rebinding');
select is((select calendar_version||':'||rule_version||':'||rounding_version from private.attendance_v2_identity_sealed_basis),
  pg_temp.i509(113)||':'||pg_temp.i509(114)||':'||pg_temp.i509(115), 'A34 sealed settings calendar rule rounding pins survive');
select throws_ok($$update private.attendance_v2_identity_sealed_basis set recorded_actor_id=pg_temp.i509(22)$$,
  '23514', 'attendance identity evidence is append-only', 'historical sealed results cannot be rewritten');
select throws_ok($$truncate private.attendance_v2_identity_sealed_basis cascade$$,
  '23514', 'attendance identity evidence is append-only', 'historical basis cannot be physically truncated');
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
select ok((select g.actor_authority_version = 1 and not exists (
  select 1 from private.attendance_v2_identity_revisions r where r.version = g.actor_authority_version)
  from private.attendance_v2_identity_former_grants g where g.grant_id = pg_temp.i509(130)),
  'cumulative generation can be issued when no identity row has that concrete version');
create function pg_temp.former509(o integer, e integer, s integer, a integer) returns jsonb language sql stable
as $$ select private.read_attendance_v2_former_entitlement(pg_temp.i509(o),pg_temp.i509(e),pg_temp.i509(s),pg_temp.i509(a),pg_temp.i509(131),12) $$;
select ok(pg_temp.former509(1,31,51,22) is null,'A13 former scope never exposes an unpublished result');
insert into private.attendance_v2_identity_releases (
 release_id,sealed_basis_version,kind,released_at,released_by,release_basis_id,incident_version)
select pg_temp.i509(131),basis509.version,'payroll-statement',now()-interval '1 day',pg_temp.i509(23),pg_temp.i509(151),
 (select max(i.version) from private.attendance_v2_identity_incidents i where i.state = 'cleared')
from basis509;
select ok(pg_temp.former509(1,31,51,22) is null,'A36 delayed release itself does not extend viewing');
create function pg_temp.submit509(p_staff integer, p_actor integer, p_request integer) returns bigint language sql volatile as $$
  insert into private.attendance_v2_identity_correction_requests (
    request_id,organization_id,employer_id,staff_id,actor_id,grant_version,target_from,target_until,request_basis_id)
  select pg_temp.i509(p_request),pg_temp.i509(1),pg_temp.i509(31),pg_temp.i509(p_staff),pg_temp.i509(p_actor),
    max(version),pg_temp.today509()-20,pg_temp.today509()-10,pg_temp.i509(156)
    from private.attendance_v2_identity_former_grants where grant_id=pg_temp.i509(130) returning version
$$;
select throws_ok($$select pg_temp.submit509(51,22,158)$$,'23514',
  'former worker correction request not eligible','view/retention never imply a correction admission window');
insert into private.attendance_v2_identity_former_grants (
 grant_id,organization_id,employer_id,staff_id,actor_id,account_version,ended_employment_version,
 first_former_date,viewer_days,business_revoked_at,granted_at,approved_by,approval_basis_id,
 correction_from,correction_until,correction_basis_id,replaces_version)
select grant_id,organization_id,employer_id,staff_id,actor_id,account_version,ended_employment_version,
 first_former_date,viewer_days,business_revoked_at,now()-interval '2 days',pg_temp.i509(23),pg_temp.i509(152),
 pg_temp.today509()-2,pg_temp.today509()+2,pg_temp.i509(155),version
from private.attendance_v2_identity_former_grants where grant_id=pg_temp.i509(130);
select ok(pg_temp.submit509(51,22,158) > 0 and pg_temp.former509(1,31,51,22) is null,
  'independent correction window can retain a request without viewing access');
select throws_ok($$select pg_temp.submit509(51,21,159)$$,'23514',
  'former worker correction request not eligible','old actor cannot request a correction after rebind');
select is((select result_version from private.attendance_v2_identity_sealed_basis),12::bigint,
  'correction request leaves sealed result unchanged');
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
select is(pg_temp.former509(1,31,51,22)->>'untilExclusive',(pg_temp.today509()+3)::text,
  'A36 independent explicit extension admits exact previously released result while in window');
select ok(pg_temp.former509(3,32,52,21) is null and pg_temp.former509(1,31,51,21) is null,
  'former grant cannot cross business employer or allow the old actor');
insert into private.attendance_v2_identity_incidents (
 incident_id,employer_id,staff_id,impact_from,impact_until,state,registered_at,approved_at,approved_by,approval_basis_id)
values (pg_temp.i509(122),pg_temp.i509(31),pg_temp.i509(51),pg_temp.today509()-20,pg_temp.today509()-10,'blocked',
  now()-interval '8 hours',now()-interval '8 hours',pg_temp.i509(23),pg_temp.i509(160));
select ok(pg_temp.former509(1,31,51,22) is null, 'a new incident stops a previously available exact release');
insert into private.attendance_v2_identity_incidents (
 incident_id,employer_id,staff_id,impact_from,impact_until,state,registered_at,approved_at,approved_by,approval_basis_id,replaces_version)
select incident_id,employer_id,staff_id,impact_from,impact_until,'cleared',now()-interval '4 hours',now()-interval '4 hours',
 pg_temp.i509(23),pg_temp.i509(161),version from private.attendance_v2_identity_incidents where incident_id=pg_temp.i509(122);
select ok(pg_temp.former509(1,31,51,22) is null, 'A35 incident clearance alone cannot replay a pre-incident publication');
insert into private.attendance_v2_identity_releases (
 release_id,sealed_basis_version,kind,released_at,released_by,release_basis_id,incident_version,replaces_version)
select release_id,sealed_basis_version,kind,now()-interval '1 hour',pg_temp.i509(23),pg_temp.i509(162),
 (select max(i.version) from private.attendance_v2_identity_incidents i where i.state = 'cleared'),version
from private.attendance_v2_identity_releases where release_id=pg_temp.i509(131);
select is(pg_temp.former509(1,31,51,22)->>'untilExclusive',(pg_temp.today509()+3)::text,
  'reviewed publication pins new incident version; past evidence stays unchanged');
select ok(pg_temp.read509(3,32,52,83,62,72,21,pg_temp.today509()) is not null
 and pg_temp.read509(1,31,51,81,61,71,22,pg_temp.today509()) is null,
  'A12 retirement only revokes business eligibility in the ended employer');
-- Same actor in both employers has independent pins.
insert into private.attendance_v2_identity_revisions (
 kind,entity_id,employer_id,staff_id,actor_id,state,effective_from,registered_at,approved_at,approved_by,approval_basis_id)
values ('account',pg_temp.i509(96),pg_temp.i509(32),pg_temp.i509(52),pg_temp.i509(22),'approved',pg_temp.today509()-3,
 now()-interval '3 days',now()-interval '3 days',pg_temp.i509(23),pg_temp.i509(172));
-- An incorrect simultaneous actor link cannot be hidden by a staff selector.
create temp table prev_actor509 as select
 private.resolve_attendance_v2_identity_person(pg_temp.i509(31),pg_temp.i509(51),pg_temp.i509(22)) as proof,
 private.resolve_attendance_v2_identity_person(pg_temp.i509(32),pg_temp.i509(52),pg_temp.i509(22)) as independent;
insert into private.attendance_v2_identity_people
values (pg_temp.i509(42),now()-interval '120 days',now()-interval '100 days',pg_temp.i509(23),pg_temp.i509(163));
insert into private.attendance_v2_identity_staff
values (pg_temp.i509(53),pg_temp.i509(31),pg_temp.i509(42),now()-interval '120 days',now()-interval '100 days',pg_temp.i509(23),pg_temp.i509(164));
insert into private.attendance_v2_identity_revisions (
 kind,entity_id,employer_id,staff_id,actor_id,state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
values ('staff',pg_temp.i509(53),pg_temp.i509(31),pg_temp.i509(53),null,'approved',pg_temp.today509()-10,null,
 now()-interval '30 minutes',now()-interval '30 minutes',pg_temp.i509(23),pg_temp.i509(165)),
 ('account',pg_temp.i509(94),pg_temp.i509(31),pg_temp.i509(53),pg_temp.i509(22),'approved',pg_temp.today509()-10,null,
 now()-interval '30 minutes',now()-interval '30 minutes',pg_temp.i509(23),pg_temp.i509(166));
select ok(private.resolve_attendance_v2_identity_person(pg_temp.i509(31),pg_temp.i509(51),pg_temp.i509(22)) is null
  and private.resolve_attendance_v2_identity_person(pg_temp.i509(31),pg_temp.i509(53),pg_temp.i509(22)) is null,
  'same-employer simultaneous actor bindings deny both anti-self proofs');
select ok(pg_temp.read509(1,31,51,81,61,71,22,pg_temp.today509()-6) is null,
  'same-employer actor ambiguity rejects the full identity reader');
select ok(pg_temp.former509(1,31,51,22) is null, 'same-employer actor ambiguity rejects former viewing');
select throws_ok($$select pg_temp.submit509(51,22,167)$$, '23514',
  'former worker correction request not eligible', 'same-employer actor ambiguity rejects correction admission');
select ok(private.resolve_attendance_v2_identity_person(pg_temp.i509(32),pg_temp.i509(52),pg_temp.i509(22)) is not null,
  'guard does not scan or modify affiliation outside the selected employer');
insert into private.attendance_v2_identity_revisions (
 kind,entity_id,employer_id,staff_id,actor_id,state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id,replaces_version)
select kind,entity_id,employer_id,staff_id,actor_id,'revoked',effective_from,effective_until,now(),now(),pg_temp.i509(23),pg_temp.i509(168),version
from private.attendance_v2_identity_revisions where kind='account' and entity_id=pg_temp.i509(94);
select ok(
  private.resolve_attendance_v2_identity_person(pg_temp.i509(31),pg_temp.i509(51),pg_temp.i509(22))->>'accountVersion'
    = (select proof->>'accountVersion' from prev_actor509)
  and (private.resolve_attendance_v2_identity_person(pg_temp.i509(31),pg_temp.i509(51),pg_temp.i509(22))->>'actorAuthorityVersion')::bigint
    > (select (proof->>'actorAuthorityVersion')::bigint from prev_actor509),
  'ABA: original valid link restored but actor authority version is fresh');
select is(private.resolve_attendance_v2_identity_person(pg_temp.i509(31),pg_temp.i509(51),pg_temp.i509(22))->>'authorizationDate',
  pg_temp.today509()::text, 'private anti-self proof pins current database JST date');
select is(private.resolve_attendance_v2_identity_person(pg_temp.i509(32),pg_temp.i509(52),pg_temp.i509(22)),
  (select independent from prev_actor509), 'other employer shared account keeps its independent evidence');
select ok(pg_temp.former509(1,31,51,22) is null, 'earlier former grant does not revive after repairing ambiguous actor');
select throws_ok($$select pg_temp.submit509(51,22,169)$$,'23514',
 'former worker correction request not eligible','earlier correction grant does not revive after repairing ambiguous actor');
create temp table previous_former509 as
  select version,actor_authority_version from private.attendance_v2_identity_former_grants g
  where g.grant_id=pg_temp.i509(130) and not exists (
    select 1 from private.attendance_v2_identity_former_grants n where n.replaces_version=g.version);
insert into private.attendance_v2_identity_former_grants (
 grant_id,organization_id,employer_id,staff_id,actor_id,account_version,ended_employment_version,
 first_former_date,viewer_days,business_revoked_at,granted_at,approved_by,approval_basis_id,
 extension_until,extension_approved_at,extension_basis_id,correction_from,correction_until,correction_basis_id,replaces_version)
select g.grant_id,g.organization_id,g.employer_id,g.staff_id,g.actor_id,g.account_version,g.ended_employment_version,
 g.first_former_date,g.viewer_days,g.business_revoked_at,now(),pg_temp.i509(23),pg_temp.i509(174),
 g.extension_until,g.extension_approved_at,g.extension_basis_id,g.correction_from,g.correction_until,g.correction_basis_id,g.version
from private.attendance_v2_identity_former_grants g join previous_former509 prior on g.version=prior.version;
select ok(pg_temp.former509(1,31,51,22) is not null, 'explicit reissue with current identity admits same previously published result');
insert into private.attendance_v2_identity_former_grants (
 grant_id,organization_id,employer_id,staff_id,actor_id,account_version,ended_employment_version,first_former_date,
 viewer_days,business_revoked_at,granted_at,approved_by,approval_basis_id,
 extension_until,extension_approved_at,extension_basis_id,correction_from,correction_until,correction_basis_id,revoked_at,replaces_version)
select g.grant_id,g.organization_id,g.employer_id,g.staff_id,g.actor_id,g.account_version,g.ended_employment_version,g.first_former_date,
 g.viewer_days,g.business_revoked_at,now(),pg_temp.i509(23),pg_temp.i509(175),
 g.extension_until,g.extension_approved_at,g.extension_basis_id,g.correction_from,g.correction_until,g.correction_basis_id,now(),g.version
from private.attendance_v2_identity_former_grants g join previous_former509 prior on g.replaces_version=prior.version;
select ok(pg_temp.former509(1,31,51,22) is null and exists (
  select 1 from private.attendance_v2_identity_former_grants g
  join previous_former509 prior on (g.version,g.actor_authority_version)=(prior.version,prior.actor_authority_version)
  where g.revoked_at is null), 'revocation stops disclosure while preserving the earlier durable grant proof');
select throws_ok($$insert into private.attendance_v2_identity_revisions
 (kind,entity_id,employer_id,staff_id,actor_id,state,effective_from,registered_at,approved_at,approved_by,approval_basis_id)
 values ('account',pg_temp.i509(95),pg_temp.i509(31),pg_temp.i509(51),pg_temp.i509(23),'approved',pg_temp.today509()+1,
   now(),now()+interval '1 day',pg_temp.i509(22),pg_temp.i509(170))$$,
 '23514','identity approval is not yet attested','future approval cannot silently activate an unchanged high-water version');
insert into private.attendance_v2_identity_revisions
 (kind,entity_id,employer_id,staff_id,actor_id,state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
values ('account',pg_temp.i509(95),pg_temp.i509(31),pg_temp.i509(51),pg_temp.i509(23),'approved',pg_temp.today509()+1,
  pg_temp.today509()+2,now(),now(),pg_temp.i509(22),pg_temp.i509(171));
select ok(private.resolve_attendance_v2_identity_person(pg_temp.i509(31),pg_temp.i509(51),pg_temp.i509(23)) is null
  and exists (select 1 from private.attendance_v2_identity_actor_account(pg_temp.i509(31),pg_temp.i509(23),now(),pg_temp.today509()+1)),
  'approved future effective date is separately modeled; current JST receipt does not see it early');
-- Insert the current legit account after the already-approved reserved clash.
-- The concrete watermark of this later row is greater than the future row, so
-- a max over currently-effective versions would not change when the clash starts.
insert into private.attendance_v2_identity_revisions
 (kind,entity_id,employer_id,staff_id,actor_id,state,effective_from,registered_at,approved_at,approved_by,approval_basis_id)
values ('account',pg_temp.i509(97),pg_temp.i509(31),pg_temp.i509(53),pg_temp.i509(23),'approved',pg_temp.today509()-2,
  now(),now(),pg_temp.i509(22),pg_temp.i509(173));
create temp table scheduled_actor509 as
  select version link_version,
    private.attendance_v2_identity_actor_version(pg_temp.i509(31),pg_temp.i509(23),now(),pg_temp.today509()) actor_version
  from private.attendance_v2_identity_actor_account(pg_temp.i509(31),pg_temp.i509(23),now(),pg_temp.today509())
  where entity_id=pg_temp.i509(97);
select ok((select actor_version=1 and link_version > actor_version from scheduled_actor509),
  'future reservation does not count early; concrete account revision and actor generation are independent');
select ok((select private.attendance_v2_identity_grant_actor_valid(pg_temp.i509(31),pg_temp.i509(53),pg_temp.i509(23),
  link_version,actor_version,now(),pg_temp.today509()) from scheduled_actor509),
  'same admission predicate allows issuing a former grant before a preapproved future clash begins');
select ok((select not private.attendance_v2_identity_grant_actor_valid(pg_temp.i509(31),pg_temp.i509(53),pg_temp.i509(23),
  link_version,actor_version,now()+interval '1 day',pg_temp.today509()+1) from scheduled_actor509)
  and not exists (select 1 from private.attendance_v2_identity_actor_account(
    pg_temp.i509(31),pg_temp.i509(23),now()+interval '1 day',pg_temp.today509()+1)),
  'future link begins and ambiguity denies the old pin even without an append at activation');
select is((select version from private.attendance_v2_identity_actor_account(
  pg_temp.i509(31),pg_temp.i509(23),now()+interval '2 days',pg_temp.today509()+2)),
  (select link_version from scheduled_actor509), 'natural end restores the single concrete account row');
select ok((select
  private.attendance_v2_identity_actor_version(pg_temp.i509(31),pg_temp.i509(23),now()+interval '2 days',pg_temp.today509()+2) > actor_version
  and not private.attendance_v2_identity_grant_actor_valid(pg_temp.i509(31),pg_temp.i509(53),pg_temp.i509(23),
    link_version,actor_version,now()+interval '2 days',pg_temp.today509()+2) from scheduled_actor509),
  'old durable former or correction grant stays invalid after natural expiry, even with freshly read account');
select ok((select private.attendance_v2_identity_grant_actor_valid(pg_temp.i509(31),pg_temp.i509(53),pg_temp.i509(23),
  link_version,private.attendance_v2_identity_actor_version(pg_temp.i509(31),pg_temp.i509(23),
    now()+interval '2 days',pg_temp.today509()+2),now()+interval '2 days',pg_temp.today509()+2) from scheduled_actor509),
  'fresh post-repair actor generation is independently provable for an explicitly reissued grant');
select ok((select bool_and(c.relrowsecurity and c.relforcerowsecurity and
 not pg_catalog.has_table_privilege(r.oid,c.oid,'SELECT')) from pg_catalog.pg_class c
 join pg_catalog.pg_namespace n on c.relnamespace=n.oid cross join pg_catalog.pg_roles r
 where c.relkind='r' and n.nspname='private' and c.relname like 'attendance_v2_identity_%'
 and r.rolname in ('anon','authenticated','service_role','mcp_import')),
 'private evidence tables enforce RLS and have no runtime reads');
select ok((select bool_and(not pg_catalog.has_function_privilege(r.oid,p.oid,'EXECUTE'))
  from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on p.pronamespace=n.oid cross join pg_catalog.pg_roles r
  where n.nspname='private' and (p.proname like 'attendance_v2_identity_%'
    or p.proname in ('resolve_attendance_v2_identity','resolve_attendance_v2_identity_person',
      'resolve_attendance_v2_identity_person_at','read_attendance_v2_former_entitlement'))
    and r.rolname in ('anon','authenticated','service_role','mcp_import')),
  'private identity helpers cannot be called by application runtimes');
-- #509 A35. The sealed facts, decisions and disclosures are enumerated even
-- after an explicitly authorized republication. No audit row is rewritten.
create function pg_temp.effects509(o integer,i integer,s text)
returns table(kind text,stage text,who uuid,subject boolean,operator boolean)
language sql stable as $$
 select x.kind,x.stage,x.original_actor,x.as_subject,x.as_operator
 from private.attendance_v2_identity_incidents a
 cross join lateral private.attendance_v2_identity_impacts(pg_temp.i509(o),pg_temp.i509(315),a.version) x
 where a.incident_id=pg_temp.i509(i) and a.state=s
$$;
select is((select count(*) from pg_temp.effects509(1,122,'cleared') where kind='publication' and stage='release' and subject),
 2::bigint,'A35 original and reviewed releases are independently traceable');
select is((select who from pg_temp.effects509(1,122,'blocked') where kind='sealed' and stage='finalize' and subject),
 pg_temp.i509(23),'A35 finalization during the affected period retains its original operator');
select is((select count(*) from pg_temp.effects509(2,122,'cleared')),0::bigint,'A35 another office cannot substitute its assignment');
insert into private.attendance_v2_identity_incidents (
 incident_id,employer_id,staff_id,impact_from,impact_until,state,registered_at,approved_at,approved_by,approval_basis_id)
values (pg_temp.i509(316),pg_temp.i509(31),pg_temp.i509(51),pg_temp.today509()-10,null,'blocked',
 now(),now(),pg_temp.i509(23),pg_temp.i509(317));
select is((select count(*) from pg_temp.effects509(1,316,'blocked') where subject),0::bigint,
 'A35 a later open incident starting exactly at the exclusive end is unrelated');
select is(public.read_attendance_v2_identity_impact(pg_temp.i509(1),pg_temp.i509(122)),null::jsonb,
 'A35 incident ID alone confers no authority');
select is(public.confirm_attendance_v2_identity_impact(pg_temp.i509(1),pg_temp.i509(122),pg_temp.i509(123),repeat('a',64),null),
 'held','A35 review requires an active case and independent reauthentication');
select is((select count(*) from pg_class t join pg_namespace n on n.oid=t.relnamespace
 where n.nspname='private' and t.relname in ('attendance_v2_identity_impact_cases','attendance_v2_identity_impact_withdrawals',
 'attendance_v2_identity_impact_reviews') and t.relrowsecurity and t.relforcerowsecurity),3::bigint,'A35 mandatory RLS');
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 cross join pg_class t join pg_namespace n on t.relnamespace=n.oid
 where n.nspname='private' and t.relname in ('attendance_v2_identity_impact_cases','attendance_v2_identity_impact_reviews',
  'attendance_v2_identity_impact_withdrawals') and has_table_privilege(r,t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),
 'A35 no raw investigation access');
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 where has_function_privilege(r,'private.attendance_v2_identity_impacts(uuid,uuid,bigint)','execute')
    or has_function_privilege(r,'private.attendance_v2_identity_impact_state(uuid,uuid,boolean)','execute')
    or has_function_privilege(r,'private.admit_attendance_v2_identity_impact(uuid,uuid,uuid,bigint,bigint,bigint,uuid,text,timestamptz)','execute')
    or has_function_privilege(r,'public.read_attendance_v2_identity_impact(uuid,uuid)','execute') is distinct from (r='authenticated')
    or has_function_privilege(r,'public.confirm_attendance_v2_identity_impact(uuid,uuid,uuid,text,text)','execute') is distinct from (r='authenticated')),
 'A35 only authenticated, scoped impact operations are available');
select throws_ok('update private.attendance_v2_identity_impact_reviews set actor_id=gen_random_uuid() where false',
 '55000','attendance privilege evidence is append-only','A35 no changes to earlier opinions');
select is((select count(*) from private.attendance_v2_identity_comparison_history(pg_temp.i509(9999))),
 0::bigint,'A35 optional ledgers resolve in both isolated and combined installations without crossing scope');
select ok(not exists (
 select from unnest(array['anon','authenticated','service_role','mcp_import']) role_name
 where has_function_privilege(role_name,'private.attendance_v2_identity_comparison_history(uuid)','execute')
),'A35 the comparison history is not a user-facing read path');
select * from finish();
rollback;
