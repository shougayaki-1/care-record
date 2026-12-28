-- #455: private durable dependency evidence and candidate-check CAS.
-- No public endpoint, worker role, formal adoption, backfill or V1 trigger.
create table private.attendance_v2_dependency_receipts (
  source_kind text not null check (source_kind in (
    'actual','external-declaration','external-review','schedule','calendar','office-source',
    'rule','rule-withdrawal','payroll-rate','payroll-source','payroll-source-withdrawal',
    'payroll-master','payroll-master-withdrawal','payroll-value','payroll-value-withdrawal',
    'identity-assignment','identity-employment','identity-payroll','mode')),
  source_key text not null check (length(source_key) between 1 and 180),
  organization_id uuid not null,
  employer_id uuid,
  office_id uuid,
  worker_id uuid,
  effective_from date not null,
  effective_until date not null check (effective_until>effective_from),
  effect text not null check (effect in ('time','payroll','mode')),
  captured_at timestamptz not null default pg_catalog.clock_timestamp(),
  primary key(source_kind,source_key),
  check ((effect='mode' and employer_id is null and office_id is null and worker_id is null)
    or (effect<>'mode' and employer_id is not null and (worker_id is not null
      or (source_kind='office-source' and office_id is not null)))),
  check (source_kind<>'office-source' or (worker_id is null and office_id is not null)),
  check (effect=case when source_kind='mode' then 'mode'
    when source_kind in ('payroll-rate','payroll-source','payroll-source-withdrawal',
      'payroll-master','payroll-master-withdrawal','payroll-value','payroll-value-withdrawal','identity-payroll') then 'payroll'
    else 'time' end)
);
create index attendance_v2_dependency_receipts_scope
 on private.attendance_v2_dependency_receipts(organization_id,employer_id,worker_id,office_id,effect,effective_from,effective_until);
alter table private.attendance_v2_dependency_receipts enable row level security;
alter table private.attendance_v2_dependency_receipts force row level security;
revoke all on private.attendance_v2_dependency_receipts from public,anon,authenticated,service_role,mcp_import;
create trigger attendance_v2_dependency_receipts_immutable before update or delete or truncate
 on private.attendance_v2_dependency_receipts for each statement execute function private.attendance_v2_privilege_immutable();

-- Short shared V2-only transaction lock: no expensive recalculation under it.
-- All receipt inserts and candidate CAS use the same org lock. Allocation
-- order/timestamp is not a committed watermark; snapshots use exact key sets.
create function private.attendance_v2_dependency_lock(p_org uuid)
returns void language sql volatile security invoker set search_path='' as $$
 select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('attendance-v2-dependency:'||p_org::text,455))
$$;

create function private.attendance_v2_capture_dependency_change(
 p_kind text,p_key text,p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,
 p_from date,p_until date,p_effect text
) returns void language plpgsql volatile security invoker set search_path='' as $$
begin
 if p_org is null then raise exception using errcode='23514',message='dependency scope missing';end if;
 perform private.attendance_v2_dependency_lock(p_org);
 insert into private.attendance_v2_dependency_receipts
 (source_kind,source_key,organization_id,employer_id,office_id,worker_id,effective_from,effective_until,effect)
 values(p_kind,p_key,p_org,p_employer,p_office,p_worker,p_from,p_until,p_effect)
 on conflict(source_kind,source_key) do nothing;
 if not found and not exists(select 1 from private.attendance_v2_dependency_receipts r
   where (r.source_kind,r.source_key)=(p_kind,p_key)
   and (r.organization_id,r.employer_id,r.office_id,r.worker_id,r.effective_from,r.effective_until,r.effect)
   is not distinct from (p_org,p_employer,p_office,p_worker,p_from,p_until,p_effect))
 then raise exception using errcode='23514',message='dependency receipt mismatch';end if;
end$$;

-- Reuse #480 from the genuine source insert path; no duplicate delivery
-- hooks on those seven source tables.
create function private.attendance_v2_capture_dependency_actual()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
begin
 perform private.attendance_v2_capture_dependency_change('actual',new.source_kind||':'||new.source_key,
 new.organization_id,new.employer_id,new.office_id,new.worker_id,new.work_date,new.work_date+1,'time');
 return new;
end$$;
create trigger attendance_v2_capture_dependency after insert
 on private.attendance_v2_actual_change_receipts for each row execute function private.attendance_v2_capture_dependency_actual();

create function private.attendance_v2_capture_dependency_external()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare d private.attendance_v2_external_work_declarations%rowtype; k text; v text; entry jsonb:=pg_catalog.to_jsonb(new);
begin
 select * into strict d from private.attendance_v2_external_work_declarations where declaration_id=(entry->>'declaration_id')::uuid;
 if tg_table_name='attendance_v2_external_work_declarations' then
  k:='external-declaration';v:=d.declaration_id::text;
  if d.previous_id is not null and not exists(select 1 from private.attendance_v2_external_work_declarations p
   where p.declaration_id=d.previous_id and (p.organization_id,p.employer_id,p.office_id,p.worker_id,p.work_date)
   =(d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date))
  then raise exception using errcode='23514',message='external predecessor scope mismatch';end if;
 elsif tg_table_name='attendance_v2_external_work_reviews' then
  if d.organization_id<>(entry->>'organization_id')::uuid then raise exception using errcode='23514',message='external review scope mismatch';end if;
  k:='external-review';v:=entry->>'review_id';
 else raise exception using errcode='23514',message='unexpected external dependency source';end if;
 perform private.attendance_v2_capture_dependency_change(k,v,d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date,d.work_date+1,'time');
 return new;
end$$;
create trigger attendance_v2_capture_dependency after insert on private.attendance_v2_external_work_declarations
 for each row execute function private.attendance_v2_capture_dependency_external();
create trigger attendance_v2_capture_dependency after insert on private.attendance_v2_external_work_reviews
 for each row execute function private.attendance_v2_capture_dependency_external();

create function private.attendance_v2_capture_dependency_schedule()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare p private.attendance_v2_schedule_proposals%rowtype;
begin
 select * into strict p from private.attendance_v2_schedule_proposals where proposal_id=new.proposal_id;
 perform private.attendance_v2_capture_dependency_change('schedule',new.version::text,p.organization_id,p.employer_id,p.office_id,p.worker_id,p.work_date,p.work_date+1,'time');
 return new;
end$$;
create trigger attendance_v2_capture_dependency after insert on private.attendance_v2_schedule_versions
 for each row execute function private.attendance_v2_capture_dependency_schedule();

create function private.attendance_v2_capture_dependency_calendar()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare p private.attendance_v2_holiday_calendar_proposals%rowtype;
begin
 select * into strict p from private.attendance_v2_holiday_calendar_proposals where proposal_id=new.proposal_id;
 perform private.attendance_v2_capture_dependency_change('calendar',new.version::text,p.organization_id,p.employer_id,p.office_id,p.worker_id,p.period_from,p.period_until,'time');
 return new;
end$$;
create trigger attendance_v2_capture_dependency after insert on private.attendance_v2_holiday_calendar_versions
 for each row execute function private.attendance_v2_capture_dependency_calendar();

-- Office source selection is the one genuinely office-wide input. Its
-- scope remains the exact employer/office (not every worker in the tenant).
create function private.attendance_v2_capture_dependency_office_source()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare p private.attendance_v2_office_source_revisions%rowtype;
begin
 perform private.attendance_v2_capture_dependency_change('office-source',new.revision::text,
  new.organization_id,new.employer_id,new.office_id,null,new.effective_from,new.effective_until,'time');
 if new.supersedes_revision is not null then
  select * into strict p from private.attendance_v2_office_source_revisions where revision=new.supersedes_revision;
  perform private.attendance_v2_capture_dependency_change('office-source',new.revision::text||':prior',
   p.organization_id,p.employer_id,p.office_id,null,p.effective_from,p.effective_until,'time');
 end if;
 return new;
end$$;
create trigger attendance_v2_capture_dependency after insert on private.attendance_v2_office_source_revisions
 for each row execute function private.attendance_v2_capture_dependency_office_source();

create function private.attendance_v2_capture_dependency_rule()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare p private.attendance_v2_ordinary_rule_offers%rowtype; prior private.attendance_v2_ordinary_rule_offers%rowtype; entry jsonb:=pg_catalog.to_jsonb(new);
begin
 select * into strict p from private.attendance_v2_ordinary_rule_offers where offer_id=new.offer_id;
 if tg_table_name='attendance_v2_ordinary_rule_revisions' then
  perform private.attendance_v2_capture_dependency_change('rule',(entry->>'version'),p.organization_id,p.employer_id,p.office_id,p.worker_id,p.effective_from,p.effective_until,'time');
  if (entry->>'previous_version') is not null then
   select o.* into strict prior from private.attendance_v2_ordinary_rule_revisions r join private.attendance_v2_ordinary_rule_offers o using(offer_id) where r.version=(entry->>'previous_version')::bigint;
   perform private.attendance_v2_capture_dependency_change('rule',(entry->>'version')||':prior',prior.organization_id,prior.employer_id,prior.office_id,prior.worker_id,prior.effective_from,prior.effective_until,'time');
  end if;
 elsif tg_table_name='attendance_v2_ordinary_rule_withdrawals' then
  -- A withdrawn proposal that never became a current source is not a change.
  if exists(select 1 from private.attendance_v2_ordinary_rule_revisions r where r.offer_id=new.offer_id) then
   perform private.attendance_v2_capture_dependency_change('rule-withdrawal',new.offer_id::text,p.organization_id,p.employer_id,p.office_id,p.worker_id,p.effective_from,p.effective_until,'time');
  end if;
 else raise exception using errcode='23514',message='unexpected rule source';end if;
 return new;
end$$;
create trigger attendance_v2_capture_dependency after insert on private.attendance_v2_ordinary_rule_revisions
 for each row execute function private.attendance_v2_capture_dependency_rule();
create trigger attendance_v2_capture_dependency after insert on private.attendance_v2_ordinary_rule_withdrawals
 for each row execute function private.attendance_v2_capture_dependency_rule();

create function private.attendance_v2_capture_dependency_rate()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare p private.attendance_v2_ordinary_payroll_rates%rowtype;
begin
 perform private.attendance_v2_capture_dependency_change('payroll-rate',new.version::text,new.organization_id,new.employer_id,new.office_id,new.staff_id,new.effective_from,new.effective_until,'payroll');
 if new.replaces_version is not null then
  select * into strict p from private.attendance_v2_ordinary_payroll_rates where version=new.replaces_version;
  perform private.attendance_v2_capture_dependency_change('payroll-rate',new.version::text||':prior',p.organization_id,p.employer_id,p.office_id,p.staff_id,p.effective_from,p.effective_until,'payroll');
 end if;
 return new;
end$$;
create trigger attendance_v2_capture_dependency after insert on private.attendance_v2_ordinary_payroll_rates
 for each row execute function private.attendance_v2_capture_dependency_rate();

create function private.attendance_v2_capture_dependency_payroll_source()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare p private.attendance_v2_payroll_source_offers%rowtype; prior private.attendance_v2_payroll_source_offers%rowtype; entry jsonb:=pg_catalog.to_jsonb(new);
begin
 if tg_table_name='attendance_v2_payroll_source_selections' then
  select * into strict p from private.attendance_v2_payroll_source_offers where offer_id=(entry->>'selection_id')::uuid;
  perform private.attendance_v2_capture_dependency_change('payroll-source',(entry->>'selection_id'),p.organization_id,p.employer_id,p.office_id,p.staff_id,p.effective_from,p.effective_until,'payroll');
  if (entry->>'replaces_selection_id') is not null then
   select * into strict prior from private.attendance_v2_payroll_source_offers where offer_id=(entry->>'replaces_selection_id')::uuid;
   perform private.attendance_v2_capture_dependency_change('payroll-source',(entry->>'selection_id')||':prior',prior.organization_id,prior.employer_id,prior.office_id,prior.staff_id,prior.effective_from,prior.effective_until,'payroll');
  end if;
 elsif tg_table_name='attendance_v2_payroll_source_withdrawals' then
  if exists(select 1 from private.attendance_v2_payroll_source_selections where selection_id=(entry->>'offer_id')::uuid) then
   select * into strict p from private.attendance_v2_payroll_source_offers where offer_id=(entry->>'offer_id')::uuid;
   perform private.attendance_v2_capture_dependency_change('payroll-source-withdrawal',(entry->>'offer_id'),p.organization_id,p.employer_id,p.office_id,p.staff_id,p.effective_from,p.effective_until,'payroll');
  end if;
 else raise exception using errcode='23514',message='unexpected payroll source';end if;
 return new;
end$$;
create trigger attendance_v2_capture_dependency after insert on private.attendance_v2_payroll_source_selections
 for each row execute function private.attendance_v2_capture_dependency_payroll_source();
create trigger attendance_v2_capture_dependency after insert on private.attendance_v2_payroll_source_withdrawals
 for each row execute function private.attendance_v2_capture_dependency_payroll_source();

create function private.attendance_v2_capture_dependency_payroll_item_master()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare p private.attendance_v2_payroll_item_master_offers%rowtype; prior private.attendance_v2_payroll_item_master_offers%rowtype; entry jsonb:=pg_catalog.to_jsonb(new);
begin
 if tg_table_name='attendance_v2_payroll_item_master_selections' then
  select * into strict p from private.attendance_v2_payroll_item_master_offers where offer_id=(entry->>'selection_id')::uuid;
  perform private.attendance_v2_capture_dependency_change('payroll-master',(entry->>'selection_id'),p.organization_id,p.employer_id,p.office_id,p.staff_id,p.effective_from,p.effective_until,'payroll');
  if (entry->>'replaces_selection_id') is not null then
   select * into strict prior from private.attendance_v2_payroll_item_master_offers where offer_id=(entry->>'replaces_selection_id')::uuid;
   perform private.attendance_v2_capture_dependency_change('payroll-master',(entry->>'selection_id')||':prior',prior.organization_id,prior.employer_id,prior.office_id,prior.staff_id,prior.effective_from,prior.effective_until,'payroll');
  end if;
 elsif tg_table_name='attendance_v2_payroll_item_master_withdrawals' then
  if exists(select 1 from private.attendance_v2_payroll_item_master_selections where selection_id=(entry->>'offer_id')::uuid) then
   select * into strict p from private.attendance_v2_payroll_item_master_offers where offer_id=(entry->>'offer_id')::uuid;
   perform private.attendance_v2_capture_dependency_change('payroll-master-withdrawal',(entry->>'offer_id'),p.organization_id,p.employer_id,p.office_id,p.staff_id,p.effective_from,p.effective_until,'payroll');
  end if;
 else raise exception using errcode='23514',message='unexpected payroll source';end if;
 return new;
end$$;
create trigger attendance_v2_capture_dependency after insert on private.attendance_v2_payroll_item_master_selections
 for each row execute function private.attendance_v2_capture_dependency_payroll_item_master();
create trigger attendance_v2_capture_dependency after insert on private.attendance_v2_payroll_item_master_withdrawals
 for each row execute function private.attendance_v2_capture_dependency_payroll_item_master();

create function private.attendance_v2_capture_dependency_payroll_ordinary_value()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare p private.attendance_v2_payroll_ordinary_value_offers%rowtype; prior private.attendance_v2_payroll_ordinary_value_offers%rowtype; entry jsonb:=pg_catalog.to_jsonb(new);
begin
 if tg_table_name='attendance_v2_payroll_ordinary_value_selections' then
  select * into strict p from private.attendance_v2_payroll_ordinary_value_offers where offer_id=(entry->>'selection_id')::uuid;
  perform private.attendance_v2_capture_dependency_change('payroll-value',(entry->>'selection_id'),p.organization_id,p.employer_id,p.office_id,p.staff_id,p.effective_from,p.effective_until,'payroll');
  if (entry->>'replaces_selection_id') is not null then
   select * into strict prior from private.attendance_v2_payroll_ordinary_value_offers where offer_id=(entry->>'replaces_selection_id')::uuid;
   perform private.attendance_v2_capture_dependency_change('payroll-value',(entry->>'selection_id')||':prior',prior.organization_id,prior.employer_id,prior.office_id,prior.staff_id,prior.effective_from,prior.effective_until,'payroll');
  end if;
 elsif tg_table_name='attendance_v2_payroll_ordinary_value_withdrawals' then
  if exists(select 1 from private.attendance_v2_payroll_ordinary_value_selections where selection_id=(entry->>'offer_id')::uuid) then
   select * into strict p from private.attendance_v2_payroll_ordinary_value_offers where offer_id=(entry->>'offer_id')::uuid;
   perform private.attendance_v2_capture_dependency_change('payroll-value-withdrawal',(entry->>'offer_id'),p.organization_id,p.employer_id,p.office_id,p.staff_id,p.effective_from,p.effective_until,'payroll');
  end if;
 else raise exception using errcode='23514',message='unexpected payroll source';end if;
 return new;
end$$;
create trigger attendance_v2_capture_dependency after insert on private.attendance_v2_payroll_ordinary_value_selections
 for each row execute function private.attendance_v2_capture_dependency_payroll_ordinary_value();
create trigger attendance_v2_capture_dependency after insert on private.attendance_v2_payroll_ordinary_value_withdrawals
 for each row execute function private.attendance_v2_capture_dependency_payroll_ordinary_value();

-- Assignment revisions directly carry their tenant. An employment or payroll
-- revision has no tenant by design; use the intersecting actual assignment
-- scopes for that exact employer/worker, not a tenant-wide guess. Old/new
-- ranges are both captured. Office is unknown at this source, so only this
-- canonical worker across its matching offices is conservatively invalidated.
create function private.attendance_v2_capture_identity_scope(
 p_revision private.attendance_v2_identity_revisions,p_key text
) returns void language plpgsql volatile security invoker set search_path='' as $$
declare a record; effect_name text;
begin
 if p_revision.kind='assignment' then
  perform private.attendance_v2_capture_dependency_change('identity-assignment',p_key,
   p_revision.organization_id,p_revision.employer_id,null,p_revision.staff_id,
   p_revision.effective_from,coalesce(p_revision.effective_until,'infinity'::date),'time');
 elsif p_revision.kind in ('employment','payroll') then
  effect_name:=case when p_revision.kind='payroll' then 'payroll' else 'time' end;
  for a in select distinct x.organization_id,
     greatest(x.effective_from,p_revision.effective_from) as lo,
     least(coalesce(x.effective_until,'infinity'::date),coalesce(p_revision.effective_until,'infinity'::date)) as hi
    from private.attendance_v2_identity_revisions x
    where x.kind='assignment' and x.employer_id=p_revision.employer_id and x.staff_id=p_revision.staff_id
      and x.effective_from<coalesce(p_revision.effective_until,'infinity'::date)
      and p_revision.effective_from<coalesce(x.effective_until,'infinity'::date)
    order by 1,2,3
  loop
   perform private.attendance_v2_capture_dependency_change('identity-'||p_revision.kind,
    p_key||':'||private.attendance_v2_month_close_hash(jsonb_build_array(a.organization_id,a.lo,a.hi)),
    a.organization_id,p_revision.employer_id,null,p_revision.staff_id,a.lo,a.hi,effect_name);
  end loop;
 end if;
end$$;
create function private.attendance_v2_capture_dependency_identity()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare old_revision private.attendance_v2_identity_revisions%rowtype;
begin
 if new.kind not in ('assignment','employment','payroll') then return new;end if;
 perform private.attendance_v2_capture_identity_scope(new,new.version::text);
 if new.replaces_version is not null then
  select * into strict old_revision from private.attendance_v2_identity_revisions where version=new.replaces_version;
  perform private.attendance_v2_capture_identity_scope(old_revision,new.version::text||':prior');
 end if;
 return new;
end$$;
create trigger attendance_v2_capture_dependency after insert on private.attendance_v2_identity_revisions
 for each row execute function private.attendance_v2_capture_dependency_identity();

create function private.attendance_v2_capture_dependency_mode()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
begin
 if tg_op='UPDATE' and (old.mode,old.state_version) is not distinct from (new.mode,new.state_version) then return new;end if;
 perform private.attendance_v2_capture_dependency_change('mode',new.organization_id::text||':'||new.state_version::text,
  new.organization_id,null,null,null,'-infinity'::date,'infinity'::date,'mode');
 return new;
end$$;
create trigger attendance_v2_capture_dependency after insert or update on private.attendance_v2_office_controls
 for each row execute function private.attendance_v2_capture_dependency_mode();

-- Candidate dependency fingerprint, not an input-completeness or authorization
-- proof. The caller must supply the actual dependent window (including
-- adjacent weeks/months) from its native frame; no invented payroll period.
-- Every receipt is immutable and keyed. No max(sequence)/timestamp cursor.
create function private.attendance_v2_dependency_snapshot(
 p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_from date,p_until date,p_effect text
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare m record; n bigint; keys jsonb; pin text;
begin
 if p_org is null or p_employer is null or p_office is null or p_worker is null
  or p_effect not in ('time','payroll') or p_effect is null or p_from is null or p_until is null
  or p_from not between date '1000-01-01' and date '9999-12-31'
  or p_until not between date '1000-01-01' and date '9999-12-31'
 then return '{"status":"held","reason":"scope"}'::jsonb;end if;
 if p_until-p_from not between 1 and 366 then return '{"status":"held","reason":"scope"}'::jsonb;end if;
 select mode,state_version into m from private.attendance_v2_office_controls where organization_id=p_org;
 if not found then return '{"status":"held","reason":"mode-unavailable"}'::jsonb;end if;
 if m.mode not in ('comparison','formal') then return '{"status":"held","reason":"stopped"}'::jsonb;end if;
 select count(*),coalesce(jsonb_agg(jsonb_build_array(q.source_kind,q.source_key) order by q.source_kind,q.source_key),'[]'::jsonb)
 into n,keys from (
  select r.source_kind,r.source_key from private.attendance_v2_dependency_receipts r
   where r.organization_id=p_org and r.effective_from<p_until and p_from<r.effective_until
     and (r.effect='mode' or (r.employer_id=p_employer and (r.worker_id is null or r.worker_id=p_worker) and (r.office_id is null or r.office_id=p_office)))
     and (r.effect in ('mode','time') or p_effect='payroll')
   order by r.source_kind,r.source_key limit 10001
 ) q;
 if n>10000 then return '{"status":"held","reason":"receipt-cap"}'::jsonb;end if;
 pin:=private.attendance_v2_month_close_hash(jsonb_build_array('dependency-v1',p_org,p_employer,p_office,p_worker,p_from,p_until,p_effect,m.mode,m.state_version,keys));
 return jsonb_build_object('status','observed','pin',pin,'receiptCount',n,'modeVersion',m.state_version,'formalRecalculation','not-attested');
end$$;

-- A durable checkpoint for the trusted consumer to compare a candidate
-- against the receipt set. It cannot finalize/approve, supply calculation
-- values, suppress future events, or prove the input set was complete.
create table private.attendance_v2_dependency_observations (
 request_id uuid primary key,organization_id uuid not null,employer_id uuid not null,
 office_id uuid not null,worker_id uuid not null,effective_from date not null,effective_until date not null,
 effect text not null check(effect in ('time','payroll')),
 expected_pin text not null check(expected_pin~'^[a-f0-9]{64}$'),
 requested_failure boolean not null,
 observed_pin text check(observed_pin~'^[a-f0-9]{64}$'),
 outcome text not null check(outcome in ('observed','stale','held','failed')),
 recorded_at timestamptz not null default pg_catalog.clock_timestamp(),
 check(effective_until>effective_from)
);
alter table private.attendance_v2_dependency_observations enable row level security;
alter table private.attendance_v2_dependency_observations force row level security;
revoke all on private.attendance_v2_dependency_observations from public,anon,authenticated,service_role,mcp_import;
create trigger attendance_v2_dependency_observations_immutable before update or delete or truncate
 on private.attendance_v2_dependency_observations for each statement execute function private.attendance_v2_privilege_immutable();

create function private.attendance_v2_dependency_checkpoint(
 p_request uuid,p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_from date,p_until date,p_effect text,
 p_expected_pin text,p_failed boolean default false
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare s jsonb; e private.attendance_v2_dependency_observations%rowtype; decision text;
begin
 if p_request is null or p_org is null or p_employer is null or p_office is null or p_worker is null
  or p_effect not in ('time','payroll') or p_effect is null or p_from is null or p_until is null
  or p_from not between date '1000-01-01' and date '9999-12-31'
  or p_until not between date '1000-01-01' and date '9999-12-31'
  or p_expected_pin is null or p_expected_pin !~ '^[a-f0-9]{64}$' or p_failed is null
  or pg_catalog.current_setting('transaction_isolation')<>'read committed'
 then return '{"status":"held","reason":"scope"}'::jsonb;end if;
 if p_until-p_from not between 1 and 366 then return '{"status":"held","reason":"scope"}'::jsonb;end if;
 perform private.attendance_v2_dependency_lock(p_org);
 s:=private.attendance_v2_dependency_snapshot(p_org,p_employer,p_office,p_worker,p_from,p_until,p_effect);
 decision:=case when s->>'status'<>'observed' then 'held' when s->>'pin' is distinct from p_expected_pin then 'stale'
   when p_failed then 'failed' else 'observed' end;
 insert into private.attendance_v2_dependency_observations
 (request_id,organization_id,employer_id,office_id,worker_id,effective_from,effective_until,effect,expected_pin,requested_failure,observed_pin,outcome)
 values(p_request,p_org,p_employer,p_office,p_worker,p_from,p_until,p_effect,p_expected_pin,p_failed,s->>'pin',decision)
 on conflict(request_id) do nothing;
 if not found then
  select * into strict e from private.attendance_v2_dependency_observations where request_id=p_request;
  if (e.organization_id,e.employer_id,e.office_id,e.worker_id,e.effective_from,e.effective_until,e.effect,e.expected_pin,e.requested_failure)
   is distinct from (p_org,p_employer,p_office,p_worker,p_from,p_until,p_effect,p_expected_pin,p_failed)
  then return '{"status":"held","reason":"request-conflict"}'::jsonb;end if;
  -- Never return old success as a fresh checkpoint. New request required.
  return jsonb_build_object('status','replayed','currentStatus',decision,'formalRecalculation','not-attested');
 end if;
 return jsonb_build_object('status',decision,'formalRecalculation','not-attested');
end$$;

-- Optional adapter for the existing native authorized time candidate.
-- It derives the worker and exact JST dependency window from #413, not
-- client parameters. It never returns amounts, raw frame, or formal state.
-- Existing consumers need not make an extra call on their hot path.
create function private.attendance_v2_dependency_native_time(
 p_org uuid,p_case uuid,p_expected_frame text default null,p_expected_dependency text default null,
 p_request uuid default null
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare a private.attendance_v2_month_close_artifacts%rowtype; f jsonb; w jsonb; s jsonb;
 lo date; hi date; start_second bigint; end_second bigint; frame_pin text;
begin
 if (p_request is null) is distinct from (p_expected_frame is null and p_expected_dependency is null)
  or (p_request is not null and (p_expected_frame is null or p_expected_dependency is null))
 then return '{"status":"held","reason":"scope"}'::jsonb;end if;
 a:=private.attendance_v2_ordinary_calculation_sealed_case(p_org,p_case);
 if a.case_id is null then return '{"status":"denied"}'::jsonb;end if;
 f:=private.attendance_v2_ordinary_calculation_frame(p_org,p_case);
 if f is null then return '{"status":"denied"}'::jsonb;end if;
 if f->>'status'<>'ready' then return '{"status":"held","reason":"native-frame"}'::jsonb;end if;
 if private.attendance_v2_ordinary_calculation_sealed_case(p_org,p_case) is distinct from a
  or f#>>'{frame,caseId}' is distinct from a.case_id::text
  or f#>>'{frame,sealVersion}' is distinct from a.result_version::text
 then return '{"status":"held","reason":"native-frame"}'::jsonb;end if;
 frame_pin:=f#>>'{frame,framePin}';w:=f#>'{frame,window}';
 if frame_pin is null or frame_pin !~ '^[a-f0-9]{64}$'
  or w->>'startSecond' is null or w->>'endSecond' is null
 then return '{"status":"held","reason":"native-frame"}'::jsonb;end if;
 start_second:=(w->>'startSecond')::bigint;end_second:=(w->>'endSecond')::bigint;
 lo:=(pg_catalog.to_timestamp(start_second) at time zone 'Asia/Tokyo')::date;
 hi:=(pg_catalog.to_timestamp(end_second) at time zone 'Asia/Tokyo')::date;
 if lo>a.period_start or hi<a.period_end_exclusive or hi-lo not between 1 and 80
  or extract(epoch from lo::timestamp at time zone 'Asia/Tokyo')::bigint<>start_second
  or extract(epoch from hi::timestamp at time zone 'Asia/Tokyo')::bigint<>end_second
 then return '{"status":"held","reason":"native-window"}'::jsonb;end if;
 s:=private.attendance_v2_dependency_snapshot(p_org,a.employer_id,a.office_id,a.worker_id,lo,hi,'time');
 if s->>'status'<>'observed' or s->>'modeVersion' is distinct from a.mode_version::text then
  return '{"status":"held","reason":"dependency"}'::jsonb;end if;
 if p_request is null then
  return s||jsonb_build_object('framePin',frame_pin,'windowFrom',lo,'windowUntil',hi);
 end if;
 if frame_pin is distinct from p_expected_frame then return '{"status":"stale","reason":"native-frame"}'::jsonb;end if;
 return private.attendance_v2_dependency_checkpoint(p_request,p_org,a.employer_id,a.office_id,a.worker_id,lo,hi,'time',p_expected_dependency,false);
exception when data_exception then return '{"status":"held","reason":"native-frame"}'::jsonb;
end$$;

revoke all on function private.attendance_v2_dependency_lock(uuid),
 private.attendance_v2_capture_dependency_change(text,text,uuid,uuid,uuid,uuid,date,date,text),
 private.attendance_v2_capture_dependency_actual(),private.attendance_v2_capture_dependency_external(),
 private.attendance_v2_capture_dependency_schedule(),private.attendance_v2_capture_dependency_calendar(),
 private.attendance_v2_capture_dependency_rule(),private.attendance_v2_capture_dependency_rate(),
 private.attendance_v2_capture_dependency_office_source(),
 private.attendance_v2_capture_dependency_payroll_source(),private.attendance_v2_capture_dependency_payroll_item_master(),
 private.attendance_v2_capture_dependency_payroll_ordinary_value(),
 private.attendance_v2_capture_identity_scope(private.attendance_v2_identity_revisions,text),
 private.attendance_v2_capture_dependency_identity(),private.attendance_v2_capture_dependency_mode(),
 private.attendance_v2_dependency_snapshot(uuid,uuid,uuid,uuid,date,date,text),
 private.attendance_v2_dependency_checkpoint(uuid,uuid,uuid,uuid,uuid,date,date,text,text,boolean),
 private.attendance_v2_dependency_native_time(uuid,uuid,text,text,uuid)
 from public,anon,authenticated,service_role,mcp_import;

-- Forward replacement of the current #413 time frame only; original
-- authorization and native input collection remain unchanged.
create or replace function private.attendance_v2_ordinary_calculation_frame(p_org uuid,p_case uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare a private.attendance_v2_month_close_artifacts%rowtype; base_pin jsonb; full_pin jsonb; ext_pin jsonb;
 dependency_before jsonb; dependency_after jsonb;
 sealed jsonb; rules jsonb; wide_rules jsonb; calendar jsonb; schedule jsonb;
 cur date; p_from date; p_until date; first_day date; last_day date; week_start integer; month_start integer;
 assignment bigint; employment bigint; rule_version bigint; d jsonb; external jsonb; sealed_day jsonb;
 selected jsonb; visit_day jsonb; frame_kind text; visit_scope jsonb; sampled_at timestamptz;
 visit_samples jsonb:='[]'::jsonb; visit_sample jsonb; fresh_actual jsonb;
 actuals jsonb:='[]'::jsonb; external_days jsonb:='[]'::jsonb; cal_days jsonb; adjustments jsonb:='[]'::jsonb;
 duty jsonb; duty_rows jsonb; evidence_rows jsonb; c jsonb; oa jsonb; ob jsonb; cal_scope jsonb; raw jsonb; out_frame jsonb;
 decided numeric; ended numeric; hold_reason text; expires timestamptz; shift_count bigint; shift_pins jsonb;
begin
 a:=private.attendance_v2_ordinary_calculation_sealed_case(p_org,p_case);
 if a.case_id is null then return null;end if;
 base_pin:=private.attendance_v2_ordinary_calculation_grant(a,'attendance-ordinary-calculation-read',a.period_start,a.period_end_exclusive);
 if base_pin is null then return null;end if;
 assignment:=(base_pin->>'assignmentVersion')::bigint;employment:=(base_pin->>'employmentVersion')::bigint;
 expires:=(base_pin->>'expiresAt')::timestamptz;
 <<collect>>
 begin
  sealed:=private.read_attendance_v2_confirmed_month_artifact(p_org,a.employer_id,a.office_id,a.worker_id,a.period_start,a.result_version);
  if sealed is null then hold_reason:='versions';exit collect;end if;
  rules:=private.resolve_attendance_v2_ordinary_rule_version(p_org,a.employer_id,a.office_id,a.worker_id,
   assignment,employment,a.period_start,a.period_end_exclusive,a.mode_version,null);
  if rules->>'status' is distinct from 'resolved' or rules->>'regime' is distinct from 'ordinary' then hold_reason:='rule';exit collect;end if;
  week_start:=(rules->>'weekStartsOn')::integer;month_start:=(rules->'monthlyOvertimePeriod'->>'startDay')::integer;
  rule_version:=(rules->>'ruleVersion')::bigint;
  if week_start is null or week_start not between 0 and 6 or month_start is null or month_start not between 1 and 28
   or rule_version is null then hold_reason:='rule';exit collect;end if;
  first_day:=case when month_start=1 then a.period_start else (a.period_start-interval '1 month')::date+month_start-1 end;
  last_day:=a.period_end_exclusive+month_start-1;
  p_from:=first_day-((extract(dow from first_day)::integer-week_start+7)%7);
  p_until:=last_day+((week_start-extract(dow from last_day)::integer+7)%7);
  if p_until-p_from not between 1 and 80 or p_until>(pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date
   then hold_reason:='period';exit collect;end if;
  full_pin:=private.attendance_v2_ordinary_calculation_grant(a,'attendance-ordinary-calculation-read',p_from,p_until);
  if full_pin is null or full_pin is distinct from base_pin then hold_reason:='coverage';full_pin:=null;exit collect;end if;
  wide_rules:=private.resolve_attendance_v2_ordinary_rule_version(p_org,a.employer_id,a.office_id,a.worker_id,
   assignment,employment,p_from,p_until,a.mode_version,rule_version);
  if wide_rules is distinct from rules then hold_reason:='rule';exit collect;end if;
  calendar:=private.resolve_attendance_v2_holiday_calendar(p_org,a.employer_id,a.office_id,a.worker_id,
   assignment,employment,p_from,p_until,a.mode_version,null);
  if calendar->>'status' is distinct from 'approved' or calendar->'ruleVersion' is distinct from rules->'ruleVersion'
   then hold_reason:='calendar';exit collect;end if;
  schedule:=private.resolve_attendance_v2_confirmed_schedule_range(p_org,a.employer_id,a.office_id,a.worker_id,
   assignment,employment,p_from,p_until,a.mode_version,null);
  if schedule->>'status' is distinct from 'complete' or coalesce(schedule->>'scheduleRevision','') !~ '^[a-f0-9]{64}$'
   then hold_reason:='schedule';exit collect;end if;
  -- Third-wave 396 exposes only actually confirmed approval-time roster
  -- pins for shift-designated dates. Independently compare the exact subset
  -- of the current 383 range. No missing/extra/duplicate day or old
  -- documentary evidence may substitute, and no current pin is backfilled.
  select count(*) into shift_count from pg_catalog.jsonb_array_elements(calendar->'days') x(v) where x.v->>'basis'='shift_designation';
  select coalesce(pg_catalog.jsonb_agg(x.v order by x.v->>'day'),'[]'::jsonb) into shift_pins
   from pg_catalog.jsonb_array_elements(schedule->'versionPins') x(v)
   where exists(select 1 from pg_catalog.jsonb_array_elements(calendar->'days') y(v)
     where y.v->>'basis'='shift_designation' and y.v->'day'=x.v->'day');
  if jsonb_typeof(calendar->'scheduleApprovalPins') is distinct from 'array'
    or pg_catalog.jsonb_array_length(shift_pins)<>shift_count
    or (select count(distinct x.v->>'day') from pg_catalog.jsonb_array_elements(shift_pins) x(v))<>shift_count
    or calendar->'scheduleApprovalPins' is distinct from shift_pins
   then hold_reason:='schedule';exit collect;end if;
  ext_pin:=private.attendance_v2_ordinary_calculation_grant(a,'attendance-external-work-view-confirmed',p_from,p_until);
  if ext_pin is null then hold_reason:='external';exit collect;end if;
  expires:=least(expires,(ext_pin->>'expiresAt')::timestamptz);
  dependency_before:=private.attendance_v2_dependency_snapshot(p_org,a.employer_id,a.office_id,a.worker_id,p_from,p_until,'time');
  if dependency_before->>'status' is distinct from 'observed'
   or dependency_before->>'modeVersion' is distinct from a.mode_version::text then hold_reason:='versions';exit collect;end if;
  for cur in select p_from+u.i from pg_catalog.generate_series(0,p_until-p_from-1) u(i) loop
   selected:=private.resolve_attendance_v2_office_source_selection(p_org,a.employer_id,a.office_id,cur,cur+1,a.mode_version);
   d:=private.read_attendance_v2_approved_actual_day(p_org,a.employer_id,a.office_id,a.worker_id,assignment,employment,cur,a.mode_version);
   if d->>'status' is distinct from 'confirmed' or d->>'employerCoverage' is distinct from 'verified-single-office'
    or d->'workDate' is distinct from to_jsonb(cur) or d->'assignmentVersion' is distinct from to_jsonb(assignment)
    or d->'employmentVersion' is distinct from to_jsonb(employment) then hold_reason:='actual';exit collect;end if;
   visit_day:=null;
   if selected->>'status' is distinct from 'configured'
    or selected is distinct from private.resolve_attendance_v2_office_source_selection(p_org,a.employer_id,a.office_id,cur,cur+1,a.mode_version)
    then hold_reason:='actual';exit collect;end if;
   if selected->>'sourceSelection'='care_records' then
    -- The general provider's confirmed-nonwork tag is shared with manual
    -- #220. Prove this exact reply came from the selected visit-specific
    -- scope, not a new source choice combined with an older general reply.
    sampled_at:=pg_catalog.clock_timestamp();
    visit_scope:=private.attendance_v2_approved_actual_day_scope(p_org,a.employer_id,a.office_id,a.worker_id,assignment,employment,cur,a.mode_version,sampled_at);
    if visit_scope is null or visit_scope->'selection' is distinct from selected
     or d is distinct from private.attendance_v2_visit_duty_approved_snapshot(p_org,a.employer_id,a.office_id,a.worker_id,
      assignment,employment,cur,a.mode_version,sampled_at,visit_scope)
     then hold_reason:='actual';exit collect;end if;
    visit_day:=private.attendance_v2_visit_month_day_projection(cur,d,selected,assignment,employment);
    if visit_day is null then hold_reason:='actual';exit collect;end if;
    frame_kind:=case when d->'explicitNonwork'='true'::jsonb then 'visit-duty-nonwork' else 'visit-duty' end;
    visit_samples:=visit_samples||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'day',cur,'scope',visit_scope,'actual',d));
   elsif selected->>'sourceSelection'='manual' and d->>'sourceKind' in ('manual','confirmed-nonwork') then
    frame_kind:=d->>'sourceKind';
   else hold_reason:='actual';exit collect;end if;
   if cur>=a.period_start and cur<a.period_end_exclusive then
    select x.v into strict sealed_day from pg_catalog.jsonb_array_elements(sealed->'days') x(v) where x.v->'day'=to_jsonb(cur);
    -- Source-kind and the entire native visit day seal (including exact
    -- source and setting pins) must match; latest duty may not be substituted
    -- after a V1 edit. Existing manual seal representation is unchanged.
    if visit_day is not null then
     if sealed_day is distinct from visit_day then hold_reason:='versions';exit collect;end if;
    elsif sealed_day ? 'sourceKind'
     or sealed_day->'approvedRevision' is distinct from d->'approvalRevision'
     or sealed_day->'confirmedWorkedSeconds' is distinct from d->'workedSeconds'
     or (d->>'sourceKind'='manual' and (sealed_day->>'state' is distinct from 'work'
        or sealed_day->'sourceRevision' is distinct from d->'sourceRevision'))
     or (d->>'sourceKind'='confirmed-nonwork' and sealed_day->>'state' is distinct from 'confirmed-nonwork')
    then hold_reason:='versions';exit collect;end if;
   end if;
   duty_rows:='[]'::jsonb;
   for duty in select v from pg_catalog.jsonb_array_elements(d->'duties') x(v) loop
    select pg_catalog.jsonb_agg((x.v-'reference')||pg_catalog.jsonb_build_object('reference',
      private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(d->'sourcePin',x.v->'reference'))) order by x.i)
     into evidence_rows from pg_catalog.jsonb_array_elements(duty->'evidence') with ordinality x(v,i);
    duty_rows:=duty_rows||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'dutyId',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(duty->'dutyId',d->'sourcePin')),
     'dutyVersion',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(duty->'dutyVersion',d->'sourcePin')),
     'span',duty->'span','evidence',evidence_rows));
   end loop;
   -- The native exact approval/source revisions were verified above, and
   -- retained in the opaque source pin. No raw source or identity IDs cross.
   actuals:=actuals||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'workDate',d->'workDate','sourcePin',d->'sourcePin','sourceKind',frame_kind,'workedSeconds',d->'workedSeconds',
    'explicitNonwork',d->'explicitNonwork','duties',duty_rows));
   external:=private.read_attendance_v2_external_work_confirmed_day(p_org,cur,(ext_pin->>'grantVersion')::bigint,(ext_pin->>'bindingVersion')::bigint);
   if external->>'status' is distinct from 'confirmed-evidence' or external->'workDate' is distinct from to_jsonb(cur)
    or external->>'kind' is distinct from 'no-external-work' or external->'intervals' is distinct from '[]'::jsonb
    then hold_reason:='external';exit collect;end if;
   external_days:=external_days||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'workDate',external->'workDate','kind','no-external-work','sourcePin',private.attendance_v2_month_close_hash(external)));
  end loop;
  cal_scope:=pg_catalog.jsonb_build_object(
    'employerId',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(a.employer_id)),
    'workerId',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(a.employer_id,a.worker_id)),
    'calendarRevision',calendar->'calendarVersionPin','ruleRevision',rules->>'ruleVersion',
    'scheduleRevision',schedule->'scheduleRevision');
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('dateJst',x.v->'day','basis',x.v->'basis',
    'evidenceRef',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(calendar->'calendarVersionPin',x.v->'day',x.v->'evidenceRef')),
    'statutoryHoliday',x.v->'statutoryHoliday','scheduledHoliday',x.v->'scheduledHoliday','publicHoliday',x.v->'publicHoliday',
    'officeHoliday',x.v->'officeHoliday','specialPremiumDay',x.v->'specialPremiumDay') order by x.i)
   into cal_days from pg_catalog.jsonb_array_elements(calendar->'days') with ordinality x(v,i);
  for c in select v from pg_catalog.jsonb_array_elements(calendar->'adjustments') x(v) loop
   select x.v into strict oa from pg_catalog.jsonb_array_elements(cal_days) x(v) where x.v->'dateJst'=c->'originalDay';
   select x.v into strict ob from pg_catalog.jsonb_array_elements(cal_days) x(v) where x.v->'dateJst'=c->'replacementDay';
   decided:=extract(epoch from (c->>'decidedAt')::timestamptz)*1000000;
   ended:=case when c->>'kind'='retroactive_rest' then extract(epoch from (c->>'originalDutyEndedAt')::timestamptz)*1000000 end;
   -- PostgreSQL timestamp epoch extract is numeric and retains microseconds.
   -- Require exact integers; serialize decimal strings (not JS floating time)
   -- for the backwards-compatible #296 kernel. Never round chronology.
   if decided is null or decided<>trunc(decided) or (c->>'kind'='retroactive_rest' and (ended is null or ended<>trunc(ended)))
    then hold_reason:='calendar';exit collect;end if;
   adjustments:=adjustments||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'verification','trusted_adapter_verified','scope',cal_scope,
    'kind',c->'kind','evidenceRef',private.attendance_v2_month_close_hash(c),
    'originalDateJst',c->'originalDay','replacementDateJst',c->'replacementDay',
    'originalDayRef',oa->'evidenceRef','replacementDayRef',ob->'evidenceRef','decidedAtEpochMicroseconds',decided::bigint::text)
    ||case when c->>'kind'='retroactive_rest' then pg_catalog.jsonb_build_object('originalDutyEndedAtEpochMicroseconds',ended::bigint::text) else '{}'::jsonb end);
  end loop;
  raw:=pg_catalog.jsonb_build_object('caseId',a.case_id,'sealVersion',a.result_version,'periodStart',a.period_start,
   'periodEndExclusive',a.period_end_exclusive,'sealedWorkedSeconds',sealed->'confirmedWorkedSeconds',
   'window',pg_catalog.jsonb_build_object('startSecond',extract(epoch from p_from::timestamp at time zone 'Asia/Tokyo')::bigint,
    'endSecond',extract(epoch from p_until::timestamp at time zone 'Asia/Tokyo')::bigint),
   'rule',pg_catalog.jsonb_build_object('regime',rules->'regime','ruleVersion',rules->'ruleVersion','contextVersion',rules->'contextVersion',
    'weekStartsOn',rules->'weekStartsOn','dailyLimitSeconds',rules->'dailyLimitSeconds','weeklyLimitSeconds',rules->'weeklyLimitSeconds',
    'nightWindow',rules->'nightWindow','monthlyOvertimePeriod',rules->'monthlyOvertimePeriod',
    'crossWeekAllocation',rules->'crossWeekAllocation','payrollBoundaryAllocation',rules->'payrollBoundaryAllocation'),
   'calendar',pg_catalog.jsonb_build_object('scope',cal_scope,'state','approved','days',cal_days,'adjustments',adjustments,
    'scheduleApprovalPins',calendar->'scheduleApprovalPins','scheduleVersionPins',shift_pins),
   'actualDays',actuals,'externalDays',external_days);
  out_frame:=raw||pg_catalog.jsonb_build_object('framePin',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(
    base_pin,full_pin,ext_pin,sealed,rules,calendar,schedule,raw)));
 end collect;
 -- Both successful and held reads must remain in the same actual authorized
 -- case. V2 source writers serialize on the shared employer row; V1 visit
 -- writers need the separate final full-window resampling below.
 if private.attendance_v2_ordinary_calculation_sealed_case(p_org,p_case) is distinct from a
  or private.attendance_v2_ordinary_calculation_grant(a,'attendance-ordinary-calculation-read',a.period_start,a.period_end_exclusive)
    is distinct from base_pin
  or (full_pin is not null and private.attendance_v2_ordinary_calculation_grant(a,'attendance-ordinary-calculation-read',p_from,p_until)
    is distinct from full_pin)
  or (ext_pin is not null and private.attendance_v2_ordinary_calculation_grant(a,'attendance-external-work-view-confirmed',p_from,p_until)
    is distinct from ext_pin) or pg_catalog.clock_timestamp()>=expires then return null;end if;
 if hold_reason is not null then return pg_catalog.jsonb_build_object('status','held','caseId',a.case_id,'periodStart',a.period_start,
  'periodEndExclusive',a.period_end_exclusive,'reason',hold_reason,'expiresAt',expires,
  'framePin',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(base_pin,full_pin,ext_pin,a.case_id,a.result_version,hold_reason)));end if;
 if out_frame is null or private.read_attendance_v2_confirmed_month_artifact(p_org,a.employer_id,a.office_id,a.worker_id,a.period_start,a.result_version)
   is distinct from sealed
  or private.resolve_attendance_v2_ordinary_rule_version(p_org,a.employer_id,a.office_id,a.worker_id,assignment,employment,p_from,p_until,a.mode_version,rule_version)
   is distinct from rules
  or private.resolve_attendance_v2_holiday_calendar(p_org,a.employer_id,a.office_id,a.worker_id,assignment,employment,p_from,p_until,a.mode_version,calendar->'versionPins')
   is distinct from calendar
  or private.resolve_attendance_v2_confirmed_schedule_range(p_org,a.employer_id,a.office_id,a.worker_id,assignment,employment,p_from,p_until,a.mode_version,schedule->'versionPins')
   is distinct from schedule then return null;end if;
 -- Final exact reread of every sampled visit day, not merely the closed
 -- month. A newly approved/edited/deleted legacy report in a boundary week
 -- (or monthly premium window) invalidates the older calculation frame.
 -- The native snapshot includes the complete current V1 fingerprint and
 -- independent declaration/review versions; no elapsed-time or sum fallback.
 for visit_sample in select x.v from pg_catalog.jsonb_array_elements(visit_samples) x(v) loop
  cur:=(visit_sample->>'day')::date;
  sampled_at:=pg_catalog.clock_timestamp();
  visit_scope:=private.attendance_v2_approved_actual_day_scope(p_org,a.employer_id,a.office_id,a.worker_id,
    assignment,employment,cur,a.mode_version,sampled_at);
  if visit_scope is distinct from visit_sample->'scope' then hold_reason:='actual';exit;end if;
  fresh_actual:=private.attendance_v2_visit_duty_approved_snapshot(p_org,a.employer_id,a.office_id,a.worker_id,
    assignment,employment,cur,a.mode_version,sampled_at,visit_scope);
  if not private.attendance_v2_visit_calculation_sample_matches(visit_sample->'scope',visit_sample->'actual',
    visit_scope,fresh_actual) then hold_reason:='actual';exit;end if;
 end loop;
 -- No result, including a held response, survives changed authority or
 -- expiry after the final V1 observations. Raw samples never cross output.
 if private.attendance_v2_ordinary_calculation_sealed_case(p_org,p_case) is distinct from a
  or private.attendance_v2_ordinary_calculation_grant(a,'attendance-ordinary-calculation-read',a.period_start,a.period_end_exclusive)
    is distinct from base_pin
  or private.attendance_v2_ordinary_calculation_grant(a,'attendance-ordinary-calculation-read',p_from,p_until) is distinct from full_pin
  or private.attendance_v2_ordinary_calculation_grant(a,'attendance-external-work-view-confirmed',p_from,p_until) is distinct from ext_pin
   or pg_catalog.clock_timestamp()>=expires then return null;end if;
 if hold_reason is not null then return pg_catalog.jsonb_build_object('status','held','caseId',a.case_id,'periodStart',a.period_start,
  'periodEndExclusive',a.period_end_exclusive,'reason',hold_reason,'expiresAt',expires,
  'framePin',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(base_pin,full_pin,ext_pin,a.case_id,a.result_version,hold_reason)));end if;
 -- Native frame availability depends on the exact committed V2 receipt
 -- set across the real calculation window. Retain legacy base pin when the
 -- post-migration receipt set is empty; never rewrite historical approvals.
 dependency_after:=private.attendance_v2_dependency_snapshot(p_org,a.employer_id,a.office_id,a.worker_id,p_from,p_until,'time');
 if dependency_after is distinct from dependency_before then
  return pg_catalog.jsonb_build_object('status','held','caseId',a.case_id,'periodStart',a.period_start,
   'periodEndExclusive',a.period_end_exclusive,'reason','versions','expiresAt',expires,
   'framePin',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(base_pin,full_pin,ext_pin,a.case_id,a.result_version,'versions')));
 end if;
 if (dependency_after->>'receiptCount')::bigint>0 then
  out_frame:=out_frame||pg_catalog.jsonb_build_object('framePin',private.attendance_v2_month_close_hash(
    pg_catalog.jsonb_build_array(out_frame->'framePin',dependency_after->'pin')));
 end if;
 return pg_catalog.jsonb_build_object('status','ready','expiresAt',expires,'frame',out_frame);
exception when no_data_found or too_many_rows or data_exception or serialization_failure or deadlock_detected then return null;
end $$;

-- Forward #650 payroll candidate: exact salary period dependency, not a
-- wider rate period inferred from the time calculation window.
create or replace function public.read_attendance_v2_ordinary_payroll_candidate_case(p_organization_id uuid,p_case_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare ctx jsonb; time_evidence jsonb; time_frame jsonb; src jsonb; master jsonb; evidence jsonb; money jsonb; rounding jsonb;
 dependency_before jsonb; dependency_after jsonb; value_pin text;
 source_kind text; rule_no bigint; expires timestamptz; hold text;
 binding_no bigint; payroll_no bigint; office uuid; employer uuid; worker uuid; contract uuid; d1 date; d2 date;
begin
 ctx:=private.attendance_v2_ordinary_payroll_candidate_context(p_organization_id,p_case_id);
 if ctx is null then return '{"status":"denied"}'::jsonb;end if;
 binding_no:=(ctx->>'bindingVersion')::bigint;payroll_no:=(ctx->>'payrollVersion')::bigint;
 employer:=(ctx->>'employerId')::uuid;office:=(ctx->>'officeId')::uuid;worker:=(ctx->>'staffId')::uuid;contract:=(ctx->>'contractId')::uuid;
 d1:=(ctx->>'periodStart')::date;d2:=(ctx->>'periodEndExclusive')::date;expires:=(ctx->>'expiresAt')::timestamptz;
 <<collect>>
 begin
  time_evidence:=private.attendance_v2_ordinary_calculation_frame(p_organization_id,p_case_id);
  if time_evidence is null then return '{"status":"denied"}'::jsonb;end if;
  expires:=least(expires,(time_evidence->>'expiresAt')::timestamptz);
  if time_evidence->>'status'='held' then
    hold:=case time_evidence->>'reason' when 'versions' then 'versions' when 'rule' then 'rule'
      when 'period' then 'boundary' when 'boundary' then 'boundary' else 'actual' end;
    exit collect;
  end if;
  time_frame:=time_evidence->'frame';
  if time_evidence->>'status' is distinct from 'ready' or time_frame->'caseId' is distinct from ctx->'caseId'
    or time_frame->'sealVersion' is distinct from ctx->'sealVersion' or time_frame->'periodStart' is distinct from ctx->'periodStart'
    or time_frame->'periodEndExclusive' is distinct from ctx->'periodEndExclusive'
  then hold:='versions';exit collect;end if;
  rule_no:=(time_frame->'rule'->>'ruleVersion')::bigint;
  -- Payroll-only effects cover only this salary period. The broader time
  -- window has already been checked by the native #413 frame.
  dependency_before:=private.attendance_v2_dependency_snapshot(p_organization_id,employer,office,worker,d1,d2,'payroll');
  if dependency_before->>'status' is distinct from 'observed' then hold:='versions';exit collect;end if;
  src:=private.resolve_attendance_v2_payroll_contract_source(p_organization_id,employer,office,worker,binding_no,payroll_no,contract,d1,d2,null);
  source_kind:=src->>'sourceKind';
  if not coalesce(source_kind in ('internal','external-confirmed'),false) then hold:='source';exit collect;end if;
  master:=private.resolve_attendance_v2_payroll_item_master(p_organization_id,employer,office,worker,binding_no,payroll_no,contract,d1,d2,null);
  if master is null then hold:='master';exit collect;end if;
  rounding:=private.attendance_v2_ordinary_rounding_projection(master,source_kind);
  if rounding is null then hold:='rounding';exit collect;end if;
  evidence:=private.resolve_attendance_v2_payroll_ordinary_value(p_organization_id,employer,office,worker,binding_no,payroll_no,contract,d1,d2,null);
  if evidence is null then hold:='value';exit collect;end if;
  if evidence->'closeCaseId' is distinct from ctx->'caseId' or evidence->'closeResultVersion' is distinct from ctx->'sealVersion'
   or evidence->'ruleVersion' is distinct from to_jsonb(rule_no)
   or evidence->'sourceSelectionId' is distinct from src->'selectionId' or evidence->'masterSelectionId' is distinct from master->'masterVersion'
   or evidence->'basis'->'source' is distinct from src or evidence->'basis'->'master' is distinct from master
   or private.attendance_v2_payroll_evidence_matches_time_frame(evidence->'basis'->'closed',time_frame,
      evidence->>'sourceFamily',evidence->>'visitSealPin') is distinct from true
  then hold:='versions';exit collect;end if;
  -- Only numeric text, the exact supported category, bounded labels, and
  -- opaque stacking groups leave the native read. No wage/rule documents,
  -- employment IDs, approval basis IDs, or an external result were opened.
  money:=rounding||pg_catalog.jsonb_build_object(
   'sourceKind',source_kind,'sourceFamily',evidence->'sourceFamily','hourlyYen',evidence->'basis'->>'hourlyYen',
   'statutory',(select jsonb_agg(pg_catalog.jsonb_build_object(
      'category',c.v->'category','requiredBps',c.v->'requiredBps',
      'proposedBps',case when c.v->'proposedItemId'='null'::jsonb then to_jsonb(0) else x.v->'proposedBps' end)
      order by array_position(array['ordinary-overtime','over60','holiday','night'],c.v->>'category'))
     from jsonb_array_elements(evidence->'packet'->'legalRates') c(v)
     left join jsonb_array_elements(evidence->'packet'->'values') x(v) on x.v->'itemId'=c.v->'proposedItemId'),
   'allowances',(select coalesce(jsonb_agg(pg_catalog.jsonb_build_object(
      'label',m.v->'label','amountYen',x.v->>'amountYen','creditCategory',x.v->'creditCategory','stackingMode',m.v->'stackingMode',
      'stackingGroup',case when m.v->'stackingGroup'<>'null'::jsonb then private.attendance_v2_month_close_hash(m.v->'stackingGroup') end)
      order by x.i),'[]'::jsonb)
     from jsonb_array_elements(evidence->'packet'->'values') with ordinality x(v,i)
     join jsonb_array_elements(master->'items') m(v) on m.v->'itemId'=x.v->'itemId' and m.v->>'kind'='allowance'),
   'expenses',(select coalesce(jsonb_agg(pg_catalog.jsonb_build_object('label',m.v->'label','amountYen',x.v->>'amountYen')
      order by x.i),'[]'::jsonb)
     from jsonb_array_elements(evidence->'packet'->'values') with ordinality x(v,i)
     join jsonb_array_elements(master->'items') m(v) on m.v->'itemId'=x.v->'itemId' and m.v->>'kind'='expense'));
 end collect;
 if expires is null or pg_catalog.clock_timestamp()>=expires
   or private.attendance_v2_ordinary_payroll_candidate_context(p_organization_id,p_case_id) is distinct from ctx then return '{"status":"denied"}'::jsonb;end if;
 if hold is not null then return pg_catalog.jsonb_build_object('status','held','caseId',p_case_id,'periodStart',d1,
   'periodEndExclusive',d2,'expiresAt',expires,'reason',hold,
   'valuePin',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(ctx,time_evidence,src,master,evidence,hold)));end if;
 if money is null or private.resolve_attendance_v2_payroll_ordinary_value(
    p_organization_id,employer,office,worker,binding_no,payroll_no,contract,d1,d2,(evidence->>'valueVersion')::uuid) is distinct from evidence
   or pg_catalog.clock_timestamp()>=expires then return '{"status":"denied"}'::jsonb;end if;
 -- Monetary evidence pins the closed month, not the wider calculation window.
 -- A V1 source outside that seal can change while money is resolved. Observe
 -- the complete authoritative frame again (including adjacent days), after
 -- the last monetary resolution, and deny if any evidence or authority changed.
 if private.attendance_v2_ordinary_calculation_frame(p_organization_id,p_case_id) is distinct from time_evidence
 then return '{"status":"denied"}'::jsonb;end if;
 if private.attendance_v2_ordinary_payroll_candidate_context(p_organization_id,p_case_id) is distinct from ctx
 then return '{"status":"denied"}'::jsonb;end if;
 if pg_catalog.clock_timestamp()>=expires then return '{"status":"denied"}'::jsonb;end if;
 dependency_after:=private.attendance_v2_dependency_snapshot(p_organization_id,employer,office,worker,d1,d2,'payroll');
 if dependency_after is distinct from dependency_before then
  return pg_catalog.jsonb_build_object('status','held','caseId',p_case_id,'periodStart',d1,
   'periodEndExclusive',d2,'expiresAt',expires,'reason','versions',
   'valuePin',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(ctx,time_evidence,'versions')));
 end if;
 value_pin:=private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(ctx,time_evidence,src,master,evidence,money));
 if (dependency_after->>'receiptCount')::bigint>0 then
  value_pin:=private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(value_pin,dependency_after->'pin'));
 end if;
 return pg_catalog.jsonb_build_object('status','ready','expiresAt',expires,'frame',time_frame,'money',money,'valuePin',value_pin);
exception when no_data_found or too_many_rows or data_exception or serialization_failure or deadlock_detected then return '{"status":"denied"}'::jsonb;
end $$;

-- Forward #710 verification: keep actor-independent dependency proof
-- with the immutable approved snapshot, reject obsolete existing output.
create or replace function private.attendance_v2_payroll_verification_case(p_org uuid,p_case uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  f private.attendance_v2_payroll_verifications%rowtype;
  v private.attendance_v2_payroll_ordinary_value_offers%rowtype;
  c private.attendance_v2_ordinary_payroll_cases%rowtype;
  stages constant text[]:=array['review','finalize','release','issue','retrieve'];
  materials jsonb; position_no integer; next_no integer; stage_name text; progress text; actor_proof jsonb;
  reviewed jsonb; reviewed_pin text; issued uuid; finalized uuid; released uuid; activity uuid[];
  renewal private.attendance_v2_payroll_verification_renewals%rowtype;
  approval_expires timestamptz; output_record jsonb; export_summary jsonb;
  evidence jsonb; candidate jsonb; frame jsonb; amount jsonb; snapshot jsonb; evidence_pin text;
  dep_time jsonb; dep_payroll jsonb; dep_from date; dep_until date; dep_first date; dep_last date;
  dep_week integer; dep_month integer; dep_rule jsonb; dep_binding private.attendance_v2_privilege_bindings%rowtype;
  step_id uuid; deadline timestamptz; requires_proof boolean; action_pin text; t timestamptz;
begin
  if p_org is null or p_case is null or auth.uid() is null or auth.role() is distinct from 'authenticated'
    or auth.jwt()->>'client_id' is not null or current_setting('transaction_isolation')<>'read committed'
    or private.attendance_v2_privilege_session_at(clock_timestamp()) is distinct from true
    or not exists(select 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_org and p.deleted_at is null)
  then return null; end if;
  -- An arbitrary selector cannot lock an unrelated employer. The filter is
  -- followed by the live payroll and separate time/candidate authorization.
  t:=clock_timestamp();
  select x.* into strict f from private.attendance_v2_payroll_verifications x
    where (x.organization_id,x.close_case_id)=(p_org,p_case) and auth.uid()=any(x.actors)
      and (x.expires_at>t or exists(select 1 from private.attendance_v2_payroll_verification_events e
        where e.verification_id=x.verification_id and e.stage='release')
        or exists(select 1 from private.attendance_v2_payroll_verification_renewals r
          where r.verification_id=x.verification_id and r.expires_at>t))
      and not exists(select 1 from private.attendance_v2_payroll_verification_materials m
        where m.verification_id=x.verification_id and m.purpose='withdrawal');
  -- Keep the employer-wide serialization point. A competing transaction
  -- may be running two full #422 observations. Do not wait through both
  -- and then begin another one on an exhausted statement budget. Only
  -- an authorized participant can reach this case. No stale result or
  -- request receipt is returned on contention.
  if p_write then
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=f.employer_id for no key update nowait;
  else
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=f.employer_id for share nowait;
  end if;
  if not found then return null; end if;
  select o.* into strict v from private.attendance_v2_payroll_ordinary_value_offers o
    where (o.offer_id,o.organization_id,o.employer_id,o.office_id,o.staff_id,o.contract_id,o.close_case_id,o.effective_from,o.effective_until)=
      (f.value_version,p_org,f.employer_id,f.office_id,f.staff_id,f.contract_id,p_case,f.period_start,f.period_end);
  perform 1 from private.attendance_v2_office_controls o
    where (o.organization_id,o.state_version,o.mode)=(p_org,v.mode_version,'formal') for share;
  if not found or private.attendance_v2_privilege_lock_session() is distinct from true then return null; end if;
  perform 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_org and p.deleted_at is null for share;
  if not found then return null; end if;

  materials:=private.attendance_v2_verification_material_pins(f.verification_id,f.previous_id);
  if materials is null
    or private.attendance_v2_verification_reserved(f.employer_id,f.contract_id,f.period_start,f.period_end,
       clock_timestamp(),f.verification_id,f.previous_id)
    or (f.previous_id is not null and not exists(select 1 from private.attendance_v2_payroll_verifications p
       where p.verification_id=f.previous_id and (p.actors,p.participants)=(f.actors,f.participants)))
  then return null; end if;
  position_no:=array_position(f.actors,auth.uid());
  stage_name:=stages[position_no];
  actor_proof:=f.participants->(position_no-1);
  c:=private.attendance_v2_verification_payroll_scope(v);
  if c.organization_id is null or actor_proof->'grant'->>'personId' is null
    or private.attendance_v2_ordinary_payroll_use(c,actor_proof->>'operation') is distinct from actor_proof->'grant'
    or (position_no<=3 and private.attendance_v2_ordinary_payroll_use(c,'payroll-view-simulation') is distinct from actor_proof->'view')
    or private.attendance_v2_verification_parties(c,f.actors,clock_timestamp()) is distinct from f.participants
  then return null; end if;

  select e.snapshot,e.evidence_pin into reviewed,reviewed_pin from private.attendance_v2_payroll_verification_events e
    where e.verification_id=f.verification_id and e.stage='review';
  select array_agg(e.event_id order by array_position(stages,e.stage)) into activity
    from private.attendance_v2_payroll_verification_events e where e.verification_id=f.verification_id and e.stage<>'retrieve';
  finalized:=activity[2]; released:=activity[3]; issued:=activity[4];
  select r.* into renewal from private.attendance_v2_payroll_verification_renewals r
    where r.verification_id=f.verification_id order by r.expires_at desc limit 1;
  approval_expires:=coalesce(renewal.expires_at,f.expires_at);
  next_no:=coalesce(cardinality(activity),0)+1;
  progress:=case when next_no=position_no then 'pending' when next_no<position_no then 'waiting' else 'completed' end;
  if (p_write and progress<>'pending') or (released is null and clock_timestamp()>=approval_expires)
    or (renewal.renewal_id is not null and finalized is distinct from renewal.finalized_event_id)
    or exists(select 1 from private.attendance_v2_payroll_verification_events e
      cross join lateral (select array_position(stages,e.stage) as n) z
      where e.verification_id=f.verification_id and
        ((z.n<5 and z.n>=next_no) or (z.n=5 and issued is null)
          or (e.actor_id,e.person_id,e.grant_version,e.evidence_pin) is distinct from
            (f.actors[z.n],(f.participants->(z.n-1)->'grant'->>'personId')::uuid,
             (f.participants->(z.n-1)->'grant'->>'grantVersion')::bigint,reviewed_pin)))
  then return null; end if;
  evidence:=private.resolve_attendance_v2_payroll_ordinary_value(p_org,f.employer_id,f.office_id,f.staff_id,
    v.binding_version,v.payroll_version,f.contract_id,f.period_start,f.period_end,f.value_version);
  if evidence is null or private.attendance_v2_month_close_hash(evidence) is distinct from f.basis_pin
    or evidence->'basis'->'source'->>'sourceKind' is distinct from 'internal'
    or private.attendance_v2_verification_lineage(v,f.previous_id) is distinct from f.lineage then return null; end if;
  -- The exact approved basis fixes the #413 window before the native
  -- candidate read. Recheck against that returned frame below; a receipt
  -- committed during the calculation can never stamp an old raw frame
  -- with a fresh pin. No duplicate expensive native calculation.
  select * into strict dep_binding from private.attendance_v2_privilege_bindings
   where version=v.binding_version and (organization_id,employer_id,office_id,staff_id)=(p_org,f.employer_id,f.office_id,f.staff_id);
  dep_rule:=private.resolve_attendance_v2_ordinary_rule_version(p_org,f.employer_id,f.office_id,f.staff_id,
   dep_binding.assignment_version,dep_binding.employment_version,f.period_start,f.period_end,v.mode_version,(evidence->>'ruleVersion')::bigint);
  if dep_rule->>'status' is distinct from 'resolved' or dep_rule->>'regime' is distinct from 'ordinary' then return null;end if;
  dep_week:=(dep_rule->>'weekStartsOn')::integer;dep_month:=(dep_rule#>>'{monthlyOvertimePeriod,startDay}')::integer;
  if dep_week is null or dep_week not between 0 and 6 or dep_month is null or dep_month not between 1 and 28 then return null;end if;
  dep_first:=case when dep_month=1 then f.period_start else (f.period_start-interval '1 month')::date+dep_month-1 end;
  dep_last:=f.period_end+dep_month-1;
  dep_from:=dep_first-((extract(dow from dep_first)::integer-dep_week+7)%7);
  dep_until:=dep_last+((dep_week-extract(dow from dep_last)::integer+7)%7);
  if dep_until-dep_from not between 1 and 80 then return null;end if;
  dep_time:=private.attendance_v2_dependency_snapshot(p_org,f.employer_id,f.office_id,f.staff_id,dep_from,dep_until,'time');
  dep_payroll:=private.attendance_v2_dependency_snapshot(p_org,f.employer_id,f.office_id,f.staff_id,f.period_start,f.period_end,'payroll');
  if dep_time->>'status' is distinct from 'observed' or dep_payroll->>'status' is distinct from 'observed'
   or dep_time->>'modeVersion' is distinct from v.mode_version::text
   or dep_payroll->>'modeVersion' is distinct from v.mode_version::text then return null;end if;
  candidate:=public.read_attendance_v2_ordinary_payroll_candidate_case(p_org,p_case);
  frame:=candidate->'frame';
  if candidate->>'status' is distinct from 'ready' or candidate->>'valuePin' is null
    or (frame->>'caseId')::uuid is distinct from p_case or frame->'sealVersion' is distinct from evidence->'closeResultVersion'
    or frame->'rule'->'ruleVersion' is distinct from evidence->'ruleVersion'
    or (frame->'periodStart',frame->'periodEndExclusive') is distinct from (to_jsonb(f.period_start),to_jsonb(f.period_end))
    or candidate->'money'->>'hourlyYen' is distinct from evidence->'basis'->>'hourlyYen'
    or candidate->'money'->'sourceFamily' is distinct from evidence->'sourceFamily'
    or private.attendance_v2_payroll_evidence_matches_time_frame(evidence->'basis'->'closed',frame,
      evidence->>'sourceFamily',evidence->>'visitSealPin') is distinct from true
  then return null; end if;
  amount:=private.attendance_v2_verify_payroll_amount(frame,candidate->'money');
  if amount is null then return null; end if;
  -- framePin and valuePin also bind this reader's grants. Keep them in
  -- the action proof only. All native source pins inside the frame, the
  -- full approved money packet and the evidence remain actor independent.
  snapshot:=jsonb_build_object('frame',frame-'framePin','money',candidate->'money','value',evidence,
    'amount',amount,'lineage',f.lineage,'template',case
      when f.output_template is not null then f.output_template
      when f.lineage->>'kind'='adjustment'
      then 'ordinary-adjustment-nonpayment-v1' else 'ordinary-calculation-nonpayment-v1' end);
  -- Reader-specific frame/value pins remain excluded. Retain the
  -- actor-independent dependency pins in the private approval snapshot;
  -- old immutable reviewed/issued rows are not updated. A relevant
  -- post-migration event invalidates reuse even if numeric totals agree.
  if (frame#>>'{window,startSecond}')::bigint is distinct from extract(epoch from dep_from::timestamp at time zone 'Asia/Tokyo')::bigint
   or (frame#>>'{window,endSecond}')::bigint is distinct from extract(epoch from dep_until::timestamp at time zone 'Asia/Tokyo')::bigint
  then return null;end if;
  if (dep_time->>'receiptCount')::bigint>0 or (dep_payroll->>'receiptCount')::bigint>0 then
   snapshot:=snapshot||pg_catalog.jsonb_build_object('dependencyPin',private.attendance_v2_month_close_hash(
    pg_catalog.jsonb_build_array(dep_time->'pin',dep_payroll->'pin')));
  end if;
  if f.output_template is not null then
    export_summary:=private.attendance_v2_verification_export_summary(snapshot);
    if export_summary is null then return null; end if;
  end if;
  evidence_pin:=private.attendance_v2_month_close_hash(snapshot);
  if next_no>1 and (reviewed,reviewed_pin) is distinct from (snapshot,evidence_pin) then return null; end if;
  deadline:=(candidate->>'expiresAt')::timestamptz;
  if deadline is null then return null; end if;
  if released is null then deadline:=least(deadline,approval_expires); end if;
  requires_proof:=position_no<=3 and progress='pending';
  if requires_proof then
    step_id:=case position_no when 1 then f.review_id when 2 then f.final_id else coalesce(renewal.renewal_id,f.release_id) end;
  elsif position_no=5 and progress='pending' then
    output_record:=private.attendance_v2_verification_output(snapshot,finalized);
    if issued is null or output_record is null then return null; end if;
  end if;
  action_pin:=private.attendance_v2_month_close_hash(jsonb_build_array(f.verification_id,f.fingerprint,materials,
    auth.uid(),auth.jwt()->>'session_id',actor_proof,candidate->'valuePin',stage_name,activity,evidence_pin,step_id,output_record->'pin'));
  -- Formal verification already holds its native employer/mode/session
  -- authority. On the write path retain the receipt lock through commit.
  if p_write then perform private.attendance_v2_dependency_lock(p_org);end if;
  if private.attendance_v2_dependency_snapshot(p_org,f.employer_id,f.office_id,f.staff_id,dep_from,dep_until,'time') is distinct from dep_time
   or private.attendance_v2_dependency_snapshot(p_org,f.employer_id,f.office_id,f.staff_id,f.period_start,f.period_end,'payroll') is distinct from dep_payroll
  then return null;end if;
  if private.attendance_v2_verification_parties(c,f.actors,clock_timestamp()) is distinct from f.participants
    or private.attendance_v2_privilege_session_at(clock_timestamp()) is distinct from true or clock_timestamp()>=deadline
  then return null; end if;
  return jsonb_build_object('verificationId',f.verification_id,'grant',actor_proof->'grant','snapshot',snapshot,
    'evidencePin',evidence_pin,'document',output_record->'document',
    'view',jsonb_build_object('status','ready','stage',stage_name,'progress',progress,'kind',f.lineage->'kind',
      'candidate',candidate,'amount',amount,'deadline',deadline,'pin',action_pin,'outputPin',output_record->'pin',
      'previous',case when f.previous_id is not null and position_no<=3 then jsonb_build_object(
        'workedSeconds',f.lineage->'priorSeconds','grossYen',f.lineage->'priorGrossYen')
        ||case when f.lineage ? 'changedDays' then jsonb_build_object('changedDays',f.lineage->'changedDays')
          else jsonb_build_object('changedDay',f.lineage->'changedDay') end end,
      'proofActionId',case when requires_proof then f.verification_id end,'reviewId',step_id,
      'canReauthenticateWithPassword',requires_proof and public.current_user_has_password())
      ||case when export_summary is null then '{}'::jsonb else jsonb_build_object('outputSummary',export_summary) end);
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected or lock_not_available then return null;
end $$;
