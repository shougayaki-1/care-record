-- Rollback-only synthetic observation seam. Tests real source/master
-- sequencing, NOT true identities, a native visit approval or a real claim.
begin;
set search_path=public,extensions,pg_temp;
select plan(10);
create temp table allocation_test_observation(mode text not null,step integer not null,trace text[] not null);
insert into allocation_test_observation values('same',0,array[]::text[]);

create or replace function private.attendance_v2_allocation_claim_visit_evidence(o private.attendance_v2_allocation_claim_offers,p_at timestamptz)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare state text;observed integer;baseline jsonb;
begin
 update pg_temp.allocation_test_observation
  set step=step+1,trace=array_append(trace,'visit') returning mode,step into state,observed;
 baseline:='{"scope":{"revision":1},"actual":{"sourcePin":"original"},"meta":{"fingerprint":"unchanged","refs":[]},"reportRef":{"sourceRevisionId":"original"}}'::jsonb;
 if observed=1 or state='same' then return baseline;end if;
 if observed<>3 then raise exception 'unexpected observation sequence';end if;
 if state='scope' then return jsonb_set(baseline,'{scope,revision}','2'::jsonb);
 elsif state='actual' then return jsonb_set(baseline,'{actual,sourcePin}','"changed"'::jsonb);
 elsif state='meta' then return jsonb_set(baseline,'{meta,fingerprint}','"changed"'::jsonb);
 elsif state='ref' then return jsonb_set(baseline,'{reportRef,sourceRevisionId}','"changed"'::jsonb);
 elsif state='held' then return null;end if;
 return baseline;
end$$;

create or replace function private.resolve_attendance_v2_payroll_item_master(
 p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_binding bigint,p_payroll bigint,p_contract uuid,
 p_from date,p_until date,p_expected_master uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare observed integer;
begin
 update pg_temp.allocation_test_observation
  set step=step+1,trace=array_append(trace,'master') returning step into observed;
 if observed<>2 then raise exception 'master must follow first visit observation';end if;
 return '{"masterVersion":"synthetic","items":[{"kind":"allowance","valuationUnit":"visit","economicKey":"45000000-0000-4000-8000-000000000001","itemId":"45000000-0000-4000-8000-000000000002","label":"synthetic"}]}'::jsonb;
end$$;

create function pg_temp.allocation_test_offer() returns private.attendance_v2_allocation_claim_offers language sql as $$
 select jsonb_populate_record(null::private.attendance_v2_allocation_claim_offers,
  '{"item_id":"45000000-0000-4000-8000-000000000002","economic_key":"45000000-0000-4000-8000-000000000001","item_kind":"allowance","valuation_unit":"visit","item_label":"synthetic"}'::jsonb)
$$;
select is(private.attendance_v2_allocation_claim_source_and_master(pg_temp.allocation_test_offer(),clock_timestamp())->>'actualPin','original','same exact observations allow protected basis');
select is((select trace from allocation_test_observation),array['visit','master','visit']::text[],'reobserve all visit evidence after master resolution');
update allocation_test_observation set mode='scope',step=0,trace=array[]::text[];
select is(private.attendance_v2_allocation_claim_source_and_master(pg_temp.allocation_test_offer(),clock_timestamp()),null::jsonb,'scope changed during master resolution is held');
select is((select trace from allocation_test_observation),array['visit','master','visit']::text[],'scope change observed last');
update allocation_test_observation set mode='actual',step=0,trace=array[]::text[];
select is(private.attendance_v2_allocation_claim_source_and_master(pg_temp.allocation_test_offer(),clock_timestamp()),null::jsonb,'actual approval pin changed during master resolution is held');
update allocation_test_observation set mode='meta',step=0,trace=array[]::text[];
select is(private.attendance_v2_allocation_claim_source_and_master(pg_temp.allocation_test_offer(),clock_timestamp()),null::jsonb,'source metadata changed during master resolution is held');
select is((select trace from allocation_test_observation),array['visit','master','visit']::text[],'metadata change observed last');
update allocation_test_observation set mode='ref',step=0,trace=array[]::text[];
select is(private.attendance_v2_allocation_claim_source_and_master(pg_temp.allocation_test_offer(),clock_timestamp()),null::jsonb,'specific report revision changed during master resolution is held');
update allocation_test_observation set mode='held',step=0,trace=array[]::text[];
select is(private.attendance_v2_allocation_claim_source_and_master(pg_temp.allocation_test_offer(),clock_timestamp()),null::jsonb,'late source unavailable never releases old basis');
select is((select trace from allocation_test_observation),array['visit','master','visit']::text[],'no fallback after last observation');
select * from finish();
rollback;
