-- #281 / #301. Preserve the existing append-only terms, statements and events.
-- Already-issued documents retain all of their source, mandate and grant keys.
-- Web terms are authorized directly by a current organization membership.
alter table private.attendance_v2_statement_terms
  add column staff_id uuid,
  add column worker_id uuid,
  add column employer_id uuid,
  add column contract_id uuid,
  add column effective_from date,
  add column effective_until date,
  add column policy jsonb,
  add column change_reason text,
  add column actor_id uuid,
  add column membership_id uuid,
  add column request_id uuid,
  add column prior_policy uuid references private.attendance_v2_statement_terms,
  alter column source_id drop not null,
  alter column master_id drop not null,
  alter column setup_id drop not null,
  alter column actors drop not null,
  alter column policy_source drop not null,
  alter column independent_basis drop not null,
  alter column first_period_start drop not null,
  alter column first_period_end drop not null,
  alter column valid_until drop not null,
  alter column calculation drop not null,
  alter column leave_policy drop not null,
  add constraint payroll_terms_provenance check (
    case when staff_id is null then
      num_nonnulls(source_id, master_id, setup_id, actors, policy_source, independent_basis,
        first_period_start, first_period_end, valid_until, calculation, leave_policy) = 11
      and policy is null and contract_id is null and request_id is null
    else
      num_nonnulls(source_id, master_id, setup_id, actors, policy_source, independent_basis,
        first_period_start, first_period_end, valid_until, calculation, leave_policy,
        disclosure_basis, disclosure_actor, disclosure_grant, paid_leave_item, paid_leave_hourly_yen) = 0
      and num_nonnulls(worker_id, employer_id, contract_id, effective_from, policy, actor_id, membership_id, request_id) = 8
      and isfinite(effective_from) and (effective_until is null or (isfinite(effective_until) and effective_from < effective_until))
      and jsonb_typeof(policy) = 'object' and (prior_policy is null or length(btrim(coalesce(change_reason,''))) between 1 and 300)
      and (supersedes is null or supersedes=prior_policy)
    end
  );
create unique index payroll_terms_request on private.attendance_v2_statement_terms(actor_id, request_id) where staff_id is not null;
create index payroll_terms_lookup on private.attendance_v2_statement_terms(organization_id, staff_id, contract_id, effective_from desc)
  where staff_id is not null;
create unique index payroll_terms_first on private.attendance_v2_statement_terms(contract_id, effective_from)
  where staff_id is not null and supersedes is null;
-- Older inserts retain the original validations during the expansion release.
create or replace trigger check_first_period before insert on private.attendance_v2_statement_terms
  for each row when (new.staff_id is null) execute function private.attendance_v2_check_first_period();
create or replace trigger check_terms before insert on private.attendance_v2_statement_terms
  for each row when (new.staff_id is null) execute function private.attendance_v2_check_statement_terms();

-- Only facts the source cannot provide (e.g. verified kilometres, external result)
-- may be submitted here. They are bound to a specific term and attendance version.
create table private.payroll_period_inputs (
  input_id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations,
  staff_id uuid not null,
  contract_id uuid not null,
  period_start date not null,
  period_end date not null check (period_end - period_start between 1 and 31),
  basis_pin text not null check (basis_pin ~ '^[a-f0-9]{64}$'),
  facts jsonb not null check (jsonb_typeof(facts)='object'),
  prior_id uuid unique references private.payroll_period_inputs,
  actor_id uuid not null,
  membership_id uuid not null,
  request_id uuid not null,
  recorded_at timestamptz not null default clock_timestamp(),
  unique (actor_id,request_id)
);
create unique index payroll_inputs_root on private.payroll_period_inputs(contract_id,period_start) where prior_id is null;
create index payroll_inputs_scope on private.payroll_period_inputs(organization_id,staff_id,contract_id,period_start);

-- A refreshed candidate has no approval, statement ID, publication or export.
-- The input digest is unique even when a worker and an interactive request race.
create table private.payroll_candidates (
  candidate_id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations,
  staff_id uuid not null,
  employer_id uuid not null,
  worker_id uuid not null,
  contract_id uuid not null,
  period_start date not null,
  period_end date not null check (period_end - period_start between 1 and 31),
  mandate_id uuid not null references private.attendance_v2_statement_terms,
  close_id uuid not null references private.attendance_period_closes,
  input_id uuid references private.payroll_period_inputs,
  evidence_pin text not null check (evidence_pin ~ '^[a-f0-9]{64}$'),
  snapshot jsonb not null check (jsonb_typeof(snapshot)='object'),
  created_at timestamptz not null default clock_timestamp(),
  unique (employer_id,contract_id,period_start,evidence_pin)
);
create index payroll_candidates_scope on private.payroll_candidates (organization_id,staff_id,period_start);
alter table private.payroll_candidates enable row level security;
alter table private.payroll_candidates force row level security;
alter table private.payroll_period_inputs enable row level security;
alter table private.payroll_period_inputs force row level security;
revoke all on private.payroll_candidates, private.payroll_period_inputs from public,anon,authenticated,service_role,mcp_import;
create trigger payroll_candidates_immutable before update or delete or truncate on private.payroll_candidates
  for each statement execute function private.attendance_v2_privilege_immutable();
create trigger payroll_inputs_immutable before update or delete or truncate on private.payroll_period_inputs
  for each statement execute function private.attendance_v2_privilege_immutable();

alter table private.attendance_v2_statements
  alter column close_case_id drop not null,
  add column period_close_id uuid references private.attendance_period_closes,
  add column candidate_id uuid unique references private.payroll_candidates,
  add column staff_id uuid,
  add column recipient_id uuid,
  add column revision integer check (revision>0),
  add constraint payroll_statement_basis check (
    (close_case_id is not null and num_nonnulls(period_close_id,candidate_id,staff_id,recipient_id,revision)=0)
    or (close_case_id is null and num_nonnulls(period_close_id,candidate_id,staff_id,revision)=4)
  );
create unique index payroll_statement_version on private.attendance_v2_statements (employer_id,contract_id,period_start,revision)
  where revision is not null;
create index payroll_statement_payee on private.attendance_v2_statements (recipient_id,organization_id,period_start)
  where recipient_id is not null;
create index payroll_statement_staff on private.attendance_v2_statements (organization_id,staff_id,period_start)
  where staff_id is not null;

alter table private.attendance_v2_statement_events
  alter column person_id drop not null,
  alter column grant_version drop not null,
  alter column statement_id drop not null,
  add column candidate_id uuid references private.payroll_candidates,
  add column membership_id uuid,
  add column document jsonb,
  add constraint payroll_statement_event_source check (
    case when membership_id is null then
      statement_id is not null and person_id is not null and grant_version is not null
      and candidate_id is null and document is null
    else
      person_id is null and grant_version is null and (candidate_id is not null or stage='retrieve') and publication is null
      and stage<>'prepare' and ((stage='review')=(statement_id is null))
      and ((stage='issue')=(document is not null))
    end
  );
create unique index payroll_review_once on private.attendance_v2_statement_events (candidate_id)
  where stage='review' and candidate_id is not null;
create index payroll_csv_frequency on private.attendance_v2_statement_events (actor_id,recorded_at)
  where stage in ('issue','retrieve');

-- Calendar month containing the contractual cut-off. A 15th cut-off in
-- January therefore covers [December 16, January 16), never a forced +30.
create function private.payroll_cycle(p_month date,p_cutoff int,p_short text)
returns table(period_start date,period_end date,settled boolean)
language sql immutable strict security invoker set search_path='' as $$
  with anchor as (select date_trunc('month',p_month::timestamp)::date as m),
  bounds as (select (m-interval '1 month')::date as prev,m,(m+interval '1 month')::date as next from anchor)
  select case when p_cutoff=0 then m else least(prev+p_cutoff,m) end,
         case when p_cutoff=0 then next else least(m+p_cutoff,next) end,
         p_cutoff=0 or p_short='last' or (prev+p_cutoff<=m and m+p_cutoff<=next)
  from bounds where p_cutoff between 0 and 30 and p_short in ('last','hold') and isfinite(p_month)
$$;

-- The first instant of the exclusive end day in Tokyo opens payroll.
-- Web and worker callers provide the server statement time, never form data.
create function private.payroll_due(p_end date,p_at timestamptz)
returns boolean language sql immutable strict security invoker set search_path='' as $$
  select isfinite(p_end) and isfinite(p_at) and p_end <= (p_at at time zone 'Asia/Tokyo')::date
$$;

-- One active revision per effective date, and no fallback to a superseded rate.
-- A future rate change cannot make an unrelated prior period stale.
create function private.payroll_schedule(p_org uuid,p_staff uuid)
returns table(contract_id uuid, mandate_id uuid, employer_id uuid,worker_id uuid,
              starts date, ends date, policy jsonb, fingerprint text)
language sql stable security invoker set search_path='' as $$
  select t.contract_id,t.mandate_id,t.employer_id,t.worker_id,t.effective_from,
    least(t.effective_until,lead(t.effective_from) over (partition by t.contract_id order by t.effective_from)),
    t.policy,t.fingerprint
  from private.attendance_v2_statement_terms t
  where (t.organization_id,t.staff_id)=(p_org,p_staff)
    and not exists(select from private.attendance_v2_statement_terms newer where newer.supersedes=t.mandate_id)
$$;

create function private.payroll_month(p_org uuid,p_staff uuid,p_month date)
returns table(contract_id uuid,period_start date,period_end date,settled boolean,contract_start date,contract_end date)
language sql stable security invoker set search_path='' as $$
  with spans as (
    select s.contract_id,b.period_start,b.period_end,b.settled,
      greatest(s.starts,b.period_start) lo,least(s.ends,b.period_end) hi
    from private.payroll_schedule(p_org,p_staff) s
    cross join lateral private.payroll_cycle(p_month,(s.policy->>'closingDay')::int,s.policy->>'shortMonth') b
    where s.starts<b.period_end and coalesce(s.ends,'infinity')>b.period_start
  )
  select x.contract_id,min(x.period_start),max(x.period_end),
    bool_and(x.settled) and count(distinct (x.period_start,x.period_end))=1,
    case when sum(x.hi-x.lo)=max(x.hi)-min(x.lo) then min(x.lo) end,
    case when sum(x.hi-x.lo)=max(x.hi)-min(x.lo) then max(x.hi) end
  from spans x group by x.contract_id
$$;

create function private.payroll_bounds(p_org uuid,p_staff uuid,p_day date)
returns table(contract_id uuid,period_start date,period_end date)
language sql stable security invoker set search_path='' as $$
  select distinct b.contract_id,b.period_start,b.period_end
  from (values (date_trunc('month',p_day::timestamp)::date),
               ((date_trunc('month',p_day::timestamp)+interval '1 month')::date)) m(d)
  cross join lateral private.payroll_month(p_org,p_staff,m.d) b
  where b.period_start<=p_day and p_day<b.period_end
$$;

-- All Web entry points first verify a live, non-OAuth session. The selected
-- staff must pass the same exact action scope at admission and on adoption.
create function private.payroll_manager(p_org uuid,p_staff uuid)
returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare actor public.organization_members;
begin
  actor:=private.attendance_actor(p_org);
  if actor.id is null or p_staff is null or current_setting('transaction_isolation')<>'read committed'
    or private.attendance_can(p_org,p_staff,'payroll_manage') is not true
    or not exists(select from public.staffs where (organization_id,id)=(p_org,p_staff))
  then raise insufficient_privilege;end if;
  return actor.id;
end $$;

create function private.payroll_audit(p_org uuid,p_action text,p_id uuid,p_request uuid,p_details jsonb default '{}')
returns void language plpgsql volatile security invoker set search_path='' as $$
begin
  if private.is_session_active_at_write() is not true or auth.jwt()->>'client_id' is not null
  then raise insufficient_privilege;end if;
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
  values(p_org,auth.uid(),'payroll.'||p_action,'payroll',p_id::text,auth.jwt()->>'session_id',p_request::text,'success',p_details);
end $$;

-- The four premium rates are basis points, in the existing ordinary, >60 h,
-- statutory holiday, night order. Missing rules may be left unconfigured;
-- only a period actually using a missing component is held.
create function private.payroll_valid_policy(p jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare
  item jsonb;
  key text;
  floors constant int[]:=array[2500,5000,3500,2500];
  names text[]:='{}'::text[];
begin
  if (jsonb_typeof(p)='object' and octet_length(p::text)<=65536
    and p-array['source','closingDay','shortMonth','unit','baseYen','visitYen','internalYen','supplementYen',
      'premiumBasisYen','premiumBps','leave','leaveYen','partial','rounding','items']='{}'
    and p ?& array['source','closingDay','shortMonth','unit','baseYen','visitYen','internalYen','supplementYen',
      'premiumBasisYen','premiumBps','leave','leaveYen','partial','rounding','items']
    and p->>'source' in ('internal','external-confirmed')
    and jsonb_typeof(p->'closingDay')='number' and p->>'closingDay'~'^(0|[1-9]|[12][0-9]|30)$'
    and p->>'shortMonth' in ('last','hold')
    and p->>'unit' in ('hour','split','day','month')
    and p->>'leave' in ('hold','included-monthly','hour')
    and ((p->>'leave'='hour')=(p->>'leaveYen' is not null))
    and (p->>'leave'<>'included-monthly' or p->>'unit'='month')
    and p->>'partial' in ('hold','actual','full')
    and p->>'rounding' in ('none','confirmed-final-yen-ceiling')
    and jsonb_typeof(p->'premiumBps')='array' and jsonb_array_length(p->'premiumBps')=4
    and jsonb_typeof(p->'items')='array' and jsonb_array_length(p->'items')<=32
    and case when p->>'unit'='split'
      then p->>'baseYen' is null and num_nonnulls(p->>'visitYen',p->>'internalYen',p->>'supplementYen')>0
      else p->>'baseYen' is not null and num_nonnulls(p->>'visitYen',p->>'internalYen',p->>'supplementYen')=0 end
    ) is not true then return false;end if;
  foreach key in array array['baseYen','visitYen','internalYen','supplementYen','premiumBasisYen','leaveYen'] loop
    if p->>key is not null and (jsonb_typeof(p->key)='string' and private.attendance_v2_multirate_decimal(p->>key)>0
      and (p->>key)::numeric<=100000000) is not true then return false;end if;
  end loop;
  for i in 1..4 loop
    item:=p->'premiumBps'->(i-1);
    if item<>'null' and (jsonb_typeof(item)='number' and item::text~'^[1-9][0-9]{0,5}$'
      and item::int between floors[i] and 100000) is not true then return false;end if;
  end loop;
  for item in select value from jsonb_array_elements(p->'items') loop
    if (jsonb_typeof(item)='object' and item-array['label','kind','unit','rateYen']='{}'
      and item->>'kind' in ('allowance','expense')
      and item->>'unit' in ('fixed','day','visit','shift','km','hour','actual')
      and (item->>'unit'<>'actual' or (item->>'kind'='expense' and item->>'rateYen'='0'))
      and (item->>'unit'<>'km' or scale(trim_scale((item->>'rateYen')::numeric))<=15)
      and jsonb_typeof(item->'rateYen')='string' and private.attendance_v2_multirate_decimal(item->>'rateYen')>=0
      and (item->>'rateYen')::numeric<=100000000
      and jsonb_typeof(item->'label')='string' and item->>'label'=btrim(item->>'label')
      and length(item->>'label') between 1 and 80 and item->>'label'!~'[[:cntrl:]]'
      and item->>'label' !~ '[​-‏‪-‮⁠-⁯﻿]' and not (item->>'label'=any(names))) is not true then return false;end if;
    names:=array_append(names,item->>'label');
  end loop;
  return true;
exception when data_exception then return false;
end $$;
alter table private.attendance_v2_statement_terms add constraint payroll_policy_valid
  check (staff_id is null or private.payroll_valid_policy(policy));

create function public.save_payroll_terms(
  p_org uuid,p_staff uuid,p_contract uuid,p_previous uuid,p_from date,p_until date,
  p_policy jsonb,p_reason text,p_request uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  member_id uuid;
  scope jsonb;
  current_term private.attendance_v2_statement_terms;
  proposed uuid;
  term_id uuid;
  employer uuid;
  worker uuid;
  pin text;
  reason text:=nullif(btrim(p_reason),'');
begin
  member_id:=private.payroll_manager(p_org,p_staff);
  if private.attendance_enabled(p_org) is not true then return '{"status":"held","reason":"paused"}'::jsonb;end if;
  if p_request is null or p_from is null or p_from not between '1001-01-01' and '9998-12-31'
    or (p_until is not null and (p_until<=p_from or p_until>'9999-01-01'))
    or private.payroll_valid_policy(p_policy) is not true or length(reason)>300
    or (p_previous is not null and reason is null)
  then return '{"status":"held","reason":"invalid"}'::jsonb;end if;
  perform private.attendance_lock_period(p_org,p_staff);
  select * into current_term from private.attendance_v2_statement_terms
    where (actor_id,request_id)=(auth.uid(),p_request);
  if found then
    if (current_term.organization_id,current_term.staff_id,current_term.prior_policy,current_term.effective_from,
        current_term.effective_until,current_term.policy,current_term.change_reason)
      is distinct from (p_org,p_staff,p_previous,p_from,p_until,p_policy,reason)
      or (p_contract is not null and current_term.contract_id<>p_contract)
    then return '{"status":"held","reason":"stale"}'::jsonb;end if;
    return jsonb_build_object('status','unchanged','id',current_term.mandate_id);
  end if;
  scope:=private.attendance_staff_scope(p_org,p_staff,p_from);
  employer:=(scope->>'employerId')::uuid;
  worker:=(scope->>'workerId')::uuid;
  if employer is null or worker is null then return '{"status":"held","reason":"employer"}'::jsonb;end if;
  perform pg_advisory_xact_lock(hashtextextended('payroll:'||employer::text||':'||worker::text,0));
  if p_contract is not null then
    select * into current_term from private.attendance_v2_statement_terms x
    where (x.organization_id,x.staff_id,x.employer_id,x.worker_id,x.contract_id)=(p_org,p_staff,employer,worker,p_contract)
      and not exists(select from private.attendance_v2_statement_terms z where z.supersedes=x.mandate_id)
    -- Exact-date correction, a verified missing interval before the first
    -- rate, or an append after the latest rate. Never insert into the middle
    -- by silently splitting a different rate.
    order by (x.effective_from=p_from) desc,
      case when p_from<min(x.effective_from) over () then x.effective_from end,
      x.effective_from desc limit 1;
    if not found or p_previous is distinct from current_term.mandate_id then return '{"status":"held","reason":"stale"}'::jsonb;end if;
    if (p_from,p_until,p_policy) is not distinct from (current_term.effective_from,current_term.effective_until,current_term.policy)
    then return jsonb_build_object('status','unchanged','id',current_term.mandate_id);end if;
    if p_from<current_term.effective_from and (
      p_until is distinct from current_term.effective_from or exists(
        select from private.payroll_schedule(p_org,p_staff) s
        where s.contract_id=p_contract and s.starts<current_term.effective_from))
    then return '{"status":"held","reason":"gap"}'::jsonb;end if;
    if (p_policy->'closingDay',p_policy->'shortMonth',p_policy->'source')
        is distinct from (current_term.policy->'closingDay',current_term.policy->'shortMonth',current_term.policy->'source')
      and exists(select from private.attendance_v2_statements d where d.contract_id=p_contract
        and d.period_end>p_from and d.period_start<coalesce(p_until,'infinity'))
    then return '{"status":"held","reason":"fixed-period"}'::jsonb;end if;
  elsif p_previous is not null then return '{"status":"held","reason":"stale"}'::jsonb;
  end if;
  proposed:=coalesce(p_contract,gen_random_uuid());
  -- Do not assign another office's contract, or implicitly allocate the
  -- same employment to two payroll sources. Do not reveal the other office.
  if exists(select from private.attendance_v2_statement_terms x
    where (x.employer_id,x.worker_id)=(employer,worker)
      and x.contract_id<>proposed and x.effective_from<coalesce(p_until,'infinity')
      and coalesce(x.effective_until,'infinity')>p_from
      and not exists(select from private.attendance_v2_statement_terms z where z.supersedes=x.mandate_id)
      and not exists(select from private.attendance_v2_statement_terms z where z.contract_id=x.contract_id
        and z.effective_from>x.effective_from and z.effective_from<=p_from))
    or exists(select from private.attendance_v2_statements d where (d.employer_id,d.worker_id)=(employer,worker)
      and d.contract_id<>proposed and d.period_end>p_from and d.period_start<coalesce(p_until,'infinity')
      and coalesce((d.snapshot->>'actualEnd')::date,d.period_end)>p_from
      and coalesce((d.snapshot->>'actualStart')::date,d.period_start)<coalesce(p_until,'infinity'))
  then return '{"status":"held","reason":"allocation"}'::jsonb;end if;
  pin:=private.attendance_v2_month_close_hash(jsonb_build_array(p_org,p_staff,employer,worker,proposed,
    p_previous,p_from,p_until,p_policy));
  insert into private.attendance_v2_statement_terms (
    organization_id,staff_id,employer_id,worker_id,contract_id,effective_from,effective_until,
    policy,change_reason,actor_id,membership_id,request_id,prior_policy,supersedes,fingerprint)
  values(p_org,p_staff,employer,worker,proposed,p_from,p_until,p_policy,reason,auth.uid(),member_id,p_request,p_previous,
    case when p_from=current_term.effective_from then p_previous end,pin)
  returning mandate_id into term_id;
  perform private.payroll_audit(p_org,'terms',term_id,p_request);
  if private.payroll_manager(p_org,p_staff)<>member_id or private.attendance_enabled(p_org) is not true
  then raise insufficient_privilege;end if;
  return jsonb_build_object('status','recorded','id',term_id);
exception when unique_violation then return '{"status":"held","reason":"stale"}'::jsonb;
end $$;

-- Build the same 1/(3600 * 10^18) yen lines used by the existing exact
-- statement decoder. Keep decimal multiplication and rounding in Postgres.
create function private.payroll_line(label text,kind text,unit text,qty bigint,rate text,day date)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('label',label,'kind',kind,'unit',unit,'quantity',qty,'rate',rate,'day',day,
    'supplied',false,'units',trunc(private.attendance_v2_multirate_decimal(rate)*qty*
      case when unit='hour' then 1 else 3600 end)::text)
$$;

-- Calculate a segment using the policy in effect on its actual work days.
-- p_days comes exclusively from an immutable close, never from a form.
create function private.payroll_segment(p jsonb,p_days jsonb,p_from date,p_first boolean,
  p_partial boolean,p_quantities jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  times record;
  lines jsonb:='[]'::jsonb;
  requests jsonb:='[]'::jsonb;
  unit text:=p->>'unit';
  base text:=p->>'baseYen';
  premium text:=coalesce(p->>'premiumBasisYen',case when unit='hour' then base end);
  rates text[]:=array[p->>'visitYen',p->>'internalYen',p->>'supplementYen'];
  labels constant text[]:=array['訪問','内勤','補完'];
  premium_labels constant text[]:=array['時間外','月60時間超','法定休日','深夜'];
  actual bigint[];
  seconds bigint[];
  n bigint;
  extra int;
  price text;
  item jsonb;
  kind text;
  index_no int:=0;
  key text;
begin
  select sum((d->>'workedSeconds')::int) as worked,
    count(*) filter(where (d->>'workedSeconds')::int>0 and d->'dutyStartDay'='true'::jsonb) as work_days,
    bool_and((d->>'workedSeconds')::int=0 or (jsonb_typeof(d->'dutyStartDay')='boolean') is true) as starts_known,
    sum((d->>'overtimeSeconds')::int) as regular,
    sum((d->>'over60Seconds')::int) as over60,
    sum((d->>'holidaySeconds')::int) as holiday,
    sum((d->>'nightSeconds')::int) as night,
    sum((d->>'paidLeaveSeconds')::int) as leave_time,
    sum((d->>'visitCount')::int) as visits,
    sum((d->>'visitSeconds')::int) as visit_time,
    sum((d->>'internalSeconds')::int) as internal_time,
    sum((d->>'supplementSeconds')::int) as supplement_time
  into times from jsonb_array_elements(p_days) d;
  if times.worked is null then return '{"reason":"attendance"}'::jsonb;end if;
  -- #293. Calendar seconds and their premiums remain on the actual day.
  -- Daily wages and daily allowances count a continuing overnight duty
  -- only on its start day, even at a rate change or payroll cut-off.
  if not times.starts_known and (unit='day' or exists(
    select from jsonb_array_elements(p->'items') i where i->>'unit'='day'))
  then return '{"reason":"attendance"}'::jsonb;end if;
  if p_partial and (p->>'partial'='hold' or (p->>'partial'='actual' and
    (unit='month' or exists(select from jsonb_array_elements(p->'items') i where i->>'unit'='fixed'))))
  then return '{"reason":"partial"}'::jsonb;end if;

  if unit='split' then
    actual:=array[times.visit_time,times.internal_time,times.supplement_time];
    if times.worked=0 then
      lines:=lines||private.payroll_line('基本給','base-pay','hour',0,coalesce(rates[1],rates[2],rates[3]),p_from);
    end if;
    for i in 1..3 loop
      if actual[i]>0 then
        if rates[i] is null then return '{"reason":"rate"}'::jsonb;end if;
        lines:=lines||private.payroll_line(labels[i],'base-pay','hour',actual[i],rates[i],p_from);
      end if;
    end loop;
  elsif unit<>'month' or p_first then
    n:=case unit when 'hour' then times.worked when 'day' then times.work_days else 1 end;
    lines:=lines||private.payroll_line('基本給','base-pay',unit,n,base,p_from);
  end if;

  seconds:=array[times.regular,times.over60,times.holiday,times.night];
  for i in 1..4 loop
    if seconds[i]>0 then
      extra:=(p->'premiumBps'->>(i-1))::int;
      if extra is null or premium is null then return '{"reason":"premium"}'::jsonb;end if;
      -- In hourly pay, every worked second already has its base line.
      -- For daily/monthly pay include the extra hours' base once. A
      -- simultaneous night premium never adds a second base amount.
      if unit in ('month','day') and i<4 then extra:=10000+extra;end if;
      price:=trim_scale(premium::numeric*extra*0.0001)::text;
      if private.attendance_v2_multirate_decimal(price) is null then return '{"reason":"precision"}'::jsonb;end if;
      lines:=lines||private.payroll_line(premium_labels[i],'statutory-premium','hour',seconds[i],price,p_from);
    end if;
  end loop;
  if times.leave_time>0 then
    if p->>'leave'='hold' then return '{"reason":"leave"}'::jsonb;end if;
    if p->>'leave'='hour' then
      lines:=lines||private.payroll_line('有給休暇','allowance','hour',times.leave_time,p->>'leaveYen',p_from);
    end if;
  end if;
  for item in select value from jsonb_array_elements(p->'items') loop
    index_no:=index_no+1;
    kind:=item->>'unit';
    if kind='fixed' and not p_first then continue;end if;
    price:=item->>'rateYen';
    if kind in ('shift','km','actual') then
      key:=to_char(p_from,'YYYY-MM-DD')||'/'||index_no::text;
      requests:=requests||jsonb_build_object('key',key,'label',item->>'label','from',p_from,'unit',kind);
      if (jsonb_typeof(p_quantities->key)='number' and p_quantities->>key~'^(0|[1-9][0-9]{0,8})$') is not true
      then continue;end if;
      n:=(p_quantities->>key)::bigint;
      if kind='km' then
        -- A metre is represented by one integer unit. No floating point km.
        price:=trim_scale(price::numeric*0.001)::text;
        kind:='metre';
      elsif kind='actual' then
        lines:=lines||jsonb_build_object('label',item->>'label','kind','expense','day',p_from,'unit','fixed',
          'quantity',null,'rate',null,'supplied',true,'units',trunc(n*3600000000000000000000::numeric)::text);
        continue;
      end if;
    else
      n:=case kind when 'fixed' then 1 when 'hour' then times.worked when 'day' then times.work_days
        when 'visit' then times.visits end;
    end if;
    lines:=lines||private.payroll_line(item->>'label',item->>'kind',kind,n,price,p_from);
  end loop;
  return jsonb_build_object('lines',lines,'requests',requests);
end $$;

-- Build a period at full precision. The final rounding and external
-- reconciliation apply exactly once, after all policy segments.
create function private.payroll_calculation(p_start date,p_end date,p_seal bigint,
  p_segments jsonb,p_basis jsonb,p_facts jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  one_yen constant numeric:=3600000000000000000000;
  first_policy jsonb:=p_segments->0->'policy';
  partial boolean:=(p_segments->0->>'from')::date<>p_start or (p_segments->-1->>'until')::date<>p_end;
  from_day date:=(p_segments->0->>'from')::date;
  until_day date;
  initial boolean:=true;
  multirate boolean:=jsonb_array_length(p_segments)>1;
  days jsonb;
  result jsonb;
  part jsonb;
  p jsonb;
  totals record;
  requests jsonb:='[]'::jsonb;
  lines jsonb:='[]'::jsonb;
  external_result boolean:=first_policy->>'source'='external-confirmed';
  needs_input boolean;
  request_info jsonb;
  raw_total numeric;
  gross numeric;
begin
  if (p_end-p_start between 1 and 31 and from_day>=p_start and jsonb_array_length(p_segments)>0
     and p_basis->>'status'='ready' and p_seal between 1 and 9007199254740991) is not true
    then return '{"reason":"period"}'::jsonb;end if;
  -- A missing day (including an unconfirmed zero) must never turn into 0 yen.
  select min((d->>'workDate')::date) as lo,max((d->>'workDate')::date)+1 as hi,
    count(distinct d->>'workDate') as dates,count(*) as rows,
    sum((d->>'workedSeconds')::int) as worked,sum((d->>'paidLeaveSeconds')::int) as paid,
    sum((d->>'dailySeconds')::int) as daily,sum((d->>'additionalWeeklySeconds')::int) as weekly,
    sum((d->>'over60Seconds')::int) as over60,
    bool_and(((d->>'workedSeconds')::int+(d->>'paidLeaveSeconds')::int<=86400
      and (d->>'workedSeconds')::int=(d->>'visitSeconds')::int+(d->>'internalSeconds')::int+(d->>'supplementSeconds')::int
      and (d->>'overtimeSeconds')::int+(d->>'over60Seconds')::int=(d->>'dailySeconds')::int+(d->>'additionalWeeklySeconds')::int
      and (d->>'dailySeconds')::int+(d->>'additionalWeeklySeconds')::int+(d->>'holidaySeconds')::int<=(d->>'workedSeconds')::int
      and (d->>'nightSeconds')::int<=(d->>'workedSeconds')::int
      and not exists(select from unnest(array['workedSeconds','paidLeaveSeconds','visitSeconds','internalSeconds',
        'supplementSeconds','visitCount','overtimeSeconds','over60Seconds','dailySeconds','additionalWeeklySeconds',
        'holidaySeconds','nightSeconds']) k where (d->>k~'^(0|[1-9][0-9]{0,6})$') is not true)) is true) as sane
    into totals from jsonb_array_elements(p_basis->'days') d;
  if (totals.sane and totals.dates=totals.rows and totals.hi-totals.lo=totals.dates
     and totals.lo=from_day and totals.hi=(p_segments->-1->>'until')::date and totals.hi<=p_end
     and totals.worked=(p_basis->>'workedSeconds')::int and totals.paid=(p_basis->>'paidLeaveSeconds')::int
     and totals.daily=(p_basis->>'dailySeconds')::int and totals.weekly=(p_basis->>'additionalWeeklySeconds')::int
     and totals.over60=(p_basis->>'over60Seconds')::int) is not true
  then return '{"reason":"attendance"}'::jsonb;end if;
  for part in select value from jsonb_array_elements(p_segments) loop
    p:=part->'policy';
    until_day:=(part->>'until')::date;
    if (from_day=(part->>'from')::date and from_day<until_day and p->'source'=first_policy->'source'
      and p->'rounding'=first_policy->'rounding') is not true
    then return '{"reason":"gap"}'::jsonb;end if;
    -- A single period amount may span several rate changes but it can
    -- neither be paid twice nor arbitrarily prorated across those changes.
    if not initial and (
      ((p->>'unit'='month' or first_policy->>'unit'='month') and
        (p->'unit',p->'baseYen') is distinct from (first_policy->'unit',first_policy->'baseYen'))
      or jsonb_path_query_array(p,'$.items[*] ? (@.unit == "fixed")')
        <>jsonb_path_query_array(first_policy,'$.items[*] ? (@.unit == "fixed")'))
    then return '{"reason":"partial"}'::jsonb;end if;
    multirate:=multirate or p->>'unit'='split';
    select jsonb_agg(d order by d->>'workDate') into days from jsonb_array_elements(p_basis->'days') d
      where (d->>'workDate')::date>=from_day and (d->>'workDate')::date<until_day;
    result:=private.payroll_segment(p,days,from_day,initial,partial,p_facts->'quantities');
    if result ? 'reason' then return result;end if;
    -- A line for a segment covers its entire half-open interval. The
    -- recurring fixed amount is paid once across all rate segments.
    lines:=lines||coalesce((
      select jsonb_agg(x.line||jsonb_build_object('until',
        case when x.line->>'unit' in ('fixed','month') and x.line->'supplied'='false'::jsonb
          then (p_segments->-1->>'until')::date else until_day end) order by x.i)
      from jsonb_array_elements(result->'lines') with ordinality x(line,i)
    ),'[]'::jsonb);
    requests:=requests||(result->'requests');
    from_day:=until_day;
    initial:=false;
  end loop;
  needs_input:=external_result or jsonb_array_length(requests)>0;
  request_info:=jsonb_build_object('requests',requests,'external',external_result);
  if needs_input and (jsonb_typeof(p_facts)='object' and jsonb_typeof(p_facts->'quantities')='object'
    and p_facts ?& array['quantities','reference','grossYen','workedSeconds']
    and p_facts-array['quantities','reference','grossYen','workedSeconds']='{}'
    and jsonb_typeof(p_facts->'reference')='string' and length(btrim(p_facts->>'reference')) between 1 and 120
    and p_facts->>'reference'!~'[[:cntrl:]]' and octet_length(p_facts::text)<65536
    and (p_facts->'quantities')-array(select r->>'key' from jsonb_array_elements(requests) r)='{}'
    and not exists(select from jsonb_array_elements(requests) r where
      (jsonb_typeof(p_facts->'quantities'->(r->>'key'))='number'
      and p_facts->'quantities'->>(r->>'key')~'^(0|[1-9][0-9]{0,8})$') is not true)
    and case when external_result then jsonb_typeof(p_facts->'grossYen')='number'
      and jsonb_typeof(p_facts->'workedSeconds')='number'
      else p_facts->>'grossYen' is null and p_facts->>'workedSeconds' is null end
  ) is not true then return request_info||'{"reason":"materials"}';end if;
  if not needs_input and p_facts is not null then return '{"reason":"stale"}'::jsonb;end if;
  if jsonb_array_length(lines) not between 1 and 256 or exists(select from jsonb_array_elements(lines) x
    where x->>'units' is null or x->>'units'!~'^(0|[1-9][0-9]{0,60})$')
  then return '{"reason":"precision"}'::jsonb;end if;
  select sum((x->>'units')::numeric) into raw_total from jsonb_array_elements(lines) x where x->>'kind'<>'expense';
  gross:=div(raw_total,one_yen);
  if mod(raw_total,one_yen)<>0 then
    if first_policy->>'rounding'<>'confirmed-final-yen-ceiling' then return '{"reason":"rounding"}'::jsonb;end if;
    gross:=gross+1;
  end if;
  if gross is null or gross not between 0 and 9007199254740991 then return '{"reason":"precision"}'::jsonb;end if;
  if external_result and (p_facts->'workedSeconds'<>to_jsonb(totals.worked) or p_facts->'grossYen'<>to_jsonb(gross))
    then return request_info||'{"reason":"reconcile"}';end if;
  return request_info||jsonb_build_object('detail',jsonb_build_object(
    'start',p_start,'end',p_end,'seal',p_seal,'calculation',case when multirate then 'multirate' else 'ordinary' end,
    'rounding',first_policy->>'rounding','worked',totals.worked,'leave',totals.paid,'daily',totals.daily,
    'weekly',totals.weekly,'over60',totals.over60,'gross',gross,'lines',lines));
exception when data_exception then return '{"reason":"precision"}'::jsonb;
end $$;


-- Reduce a contract to a period and the contiguous employment/rate pieces
-- it actually covers. A termination date is exclusive. Dates beyond it do
-- not need attendance rows. Never infer a zero for an uncovered interior day.
create function private.payroll_plan(p_org uuid,p_staff uuid,p_contract uuid,p_start date,p_end date)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  d date;
  m date;
  row_policy record;
  scope jsonb;
  day_key text;
  retired boolean:=false;
  versions text[]:='{}'::text[];
  employer uuid;
  worker uuid;
  parts jsonb:='[]'::jsonb;
  starts date;
  ends date;
  clip_start date;
  clip_end date;
  first_id uuid;
  prev_end date;
  a date;
  b date;
begin
  if (isfinite(p_start) and isfinite(p_end) and p_end-p_start between 1 and 31) is not true
  then return '{"reason":"period"}'::jsonb;end if;
  m:=date_trunc('month',(p_end-1)::timestamp)::date;
  if not exists(select from private.payroll_month(p_org,p_staff,m) s
    where s.settled and (s.contract_id,s.period_start,s.period_end)=(p_contract,p_start,p_end))
  then return '{"reason":"period"}'::jsonb;end if;
  select s.period_end into prev_end from private.payroll_month(p_org,p_staff,m-1) s where s.contract_id=p_contract;
  if prev_end is not null and prev_end<>p_start then return '{"reason":"transition"}'::jsonb;end if;
  for row_policy in select * from private.payroll_schedule(p_org,p_staff) s
    where s.contract_id=p_contract and s.starts<p_end and coalesce(s.ends,'infinity')>p_start order by s.starts
  loop
    if worker is null then
      employer:=row_policy.employer_id;
      worker:=row_policy.worker_id;
    end if;
    if (employer,worker)<>(row_policy.employer_id,row_policy.worker_id) then return '{"reason":"employer"}'::jsonb;end if;
    a:=greatest(p_start,row_policy.starts);
    b:=least(p_end,row_policy.ends);
    clip_start:=null;
    clip_end:=null;
    d:=a;
    while d<b loop
      scope:=private.attendance_staff_scope(p_org,p_staff,d);
      if (scope->>'payrollEligible')::boolean is true then
        if (employer,worker) is distinct from ((scope->>'employerId')::uuid,(scope->>'workerId')::uuid)
        then return '{"reason":"employer"}'::jsonb;end if;
        if ends is not null and ends<>d then return '{"reason":"gap"}'::jsonb;end if;
        starts:=coalesce(starts,d);
        ends:=d+1;
        clip_start:=coalesce(clip_start,d);
        clip_end:=ends;
        -- Eligibility is checked for this exact day above. A group edit,
        -- including a first local roster setting, is an authorization change,
        -- not a correction of every historical wage. A verified assignment
        -- revision still belongs to the evidence for its effective days.
        day_key:=coalesce(scope->>'assignmentVersion','local');
        versions:=array_append(versions,day_key);
      elsif scope->>'employerId' is null then
        -- An empty day alone proves nothing. Only the last assigned day's
        -- approved employment can establish a terminal boundary. Rehires,
        -- incidents, a revoked link or an earlier assignment gap stay held.
        if not retired then
          if ends is distinct from d or day_key is null or day_key='local'
          then return '{"reason":"employer"}'::jsonb;end if;
          with live as materialized (
            select * from private.attendance_v2_identity_live_revisions(employer,worker,statement_timestamp())
          )
          select exists(select from live a1 join live e1 on e1.entity_id=a1.employment_contract_id
            where a1.kind='assignment' and a1.version=day_key::bigint
              and (a1.organization_id,a1.legacy_staff_id)=(p_org,p_staff)
              and e1.kind='employment' and e1.effective_until=d)
            and not exists(select from live e2 where e2.kind='employment' and e2.effective_from<p_end
              and coalesce(e2.effective_until,'infinity')>d)
            and not exists(select from private.attendance_v2_identity_revisions r
              where (r.kind,r.organization_id,r.legacy_staff_id)=('assignment',p_org,p_staff)
                and r.version<>day_key::bigint and r.effective_from<p_end and coalesce(r.effective_until,'infinity')>d
                and r.approved_at<=statement_timestamp() and not exists(select from private.attendance_v2_identity_revisions n
                  where n.replaces_version=r.version and n.approved_at<=statement_timestamp()))
            and not (select blocked from private.attendance_v2_identity_incident_state(employer,worker,d,p_end,statement_timestamp()))
          into retired;
          if retired is not true then return '{"reason":"employer"}'::jsonb;end if;
        end if;
      elsif (scope->>'from' is null or (scope->>'from')::date<=d)
        and (scope->>'until' is null or (scope->>'until')::date>d)
      then return '{"reason":"excluded"}'::jsonb;
      end if;
      d:=d+1;
    end loop;
    if clip_start is not null then
      first_id:=coalesce(first_id,row_policy.mandate_id);
      parts:=parts||jsonb_build_object('id',row_policy.mandate_id,'policy',row_policy.policy,
        'fingerprint',row_policy.fingerprint,'from',clip_start,'until',clip_end);
    end if;
  end loop;
  if first_id is null then return '{"reason":"outside"}'::jsonb;end if;
  -- A missing rate at either edge is not a hiring or termination event.
  -- A different, adjacent contract can legitimately cover those days.
  if (starts>p_start or ends<p_end) and exists (
    select from generate_series(0,p_end-p_start-1) x(i)
    where (p_start+i<starts or p_start+i>=ends)
      and (private.attendance_staff_scope(p_org,p_staff,p_start+i)->>'payrollEligible')::boolean
      and not exists(select from private.payroll_schedule(p_org,p_staff) t
        where t.contract_id<>p_contract and (t.employer_id,t.worker_id)=(employer,worker)
          and t.starts<=p_start+i and coalesce(t.ends,'infinity')>p_start+i))
  then return '{"reason":"gap"}'::jsonb;end if;
  if exists(select from private.attendance_v2_statements s where (s.employer_id,s.worker_id)=(employer,worker)
    and s.period_end>starts and s.period_start<ends
    and ((s.contract_id,s.period_start,s.period_end)<>(p_contract,p_start,p_end))
    and coalesce((s.snapshot->>'actualStart')::date,s.period_start)<ends
    and coalesce((s.snapshot->>'actualEnd')::date,s.period_end)>starts)
    or exists(select from private.attendance_v2_external_payroll_results r
      join private.attendance_v2_external_payroll_events e using(result_id)
      where (r.employer_id,r.staff_id,e.stage)=(employer,worker,'finalize')
        and r.period_start<ends and r.period_end>starts)
    or exists(select from private.attendance_v2_payroll_verifications r
      join private.attendance_v2_payroll_verification_events e using(verification_id)
      where (r.employer_id,r.staff_id,e.stage)=(employer,worker,'finalize')
        and r.period_start<ends and r.period_end>starts)
    or exists(select from private.attendance_v2_ordinary_payroll_cases r
      join private.attendance_v2_ordinary_payroll_results e using(case_id)
      where (r.employer_id,r.staff_id)=(employer,worker) and r.period_start<ends and r.period_end>starts)
  then return '{"reason":"allocation"}'::jsonb;end if;
  return jsonb_build_object('actualStart',starts,'actualEnd',ends,'employerId',employer,'workerId',worker,
    'mandateId',first_id,'parts',parts,'scopePin',private.attendance_v2_month_close_hash(to_jsonb(versions)));
end $$;

create function private.payroll_projection(p_org uuid,p_staff uuid,p_contract uuid,p_start date,p_end date,
  p_proposed jsonb default null)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  plan jsonb;
  result jsonb:='{"status":"held"}'::jsonb;
  basis jsonb;
  seal private.attendance_period_closes;
  facts private.payroll_period_inputs;
  basis_pin text;
  prepared jsonb;
  evaluated jsonb;
  snapshot jsonb;
  detail jsonb;
  payee uuid;
  a date;
  b date;
begin
  if private.attendance_enabled(p_org) is not true then return result||'{"reason":"paused"}';end if;
  plan:=private.payroll_plan(p_org,p_staff,p_contract,p_start,p_end);
  if plan ? 'reason' then return result||plan;end if;
  a:=(plan->>'actualStart')::date;
  b:=(plan->>'actualEnd')::date;
  result:=result||jsonb_build_object('actualStart',a,'actualEnd',b);
  -- D4. Neither a subsequent nominal month nor unrelated future days can
  -- be a dependency for this cut-off.
  if private.payroll_due(p_end,statement_timestamp()) is not true
  then return result||'{"reason":"future"}';end if;
  select * into seal from private.attendance_period_closes s
    where (s.organization_id,s.staff_id,s.period_start,s.period_end)=(p_org,p_staff,a,b)
    order by result_version desc limit 1;
  if not found then return result||'{"reason":"unsealed"}';end if;
  basis:=private.attendance_period_basis(p_org,p_staff,a,b);
  if (basis->>'status'='ready' and (basis->>'closeId')::uuid=seal.close_id and basis->>'pin'=seal.pin
    and (basis->>'resultVersion')::bigint=seal.result_version) is not true
  then return result||jsonb_build_object('reason','attendance','dependency',basis->>'reason',
    'checkDate',basis->>'checkDate');end if;
  basis_pin:=private.attendance_v2_month_close_hash(jsonb_build_array(p_org,p_staff,p_contract,p_start,p_end,
    plan,seal.close_id,seal.pin));
  select * into facts from private.payroll_period_inputs f
    where (f.organization_id,f.staff_id,f.contract_id,f.period_start)=(p_org,p_staff,p_contract,p_start)
      and not exists(select from private.payroll_period_inputs n where n.prior_id=f.input_id);
  result:=result||jsonb_build_object('basisPin',basis_pin,'previousInput',facts.input_id);
  if facts.basis_pin is distinct from basis_pin then facts:=null;end if;
  prepared:=coalesce(p_proposed,facts.facts);
  evaluated:=private.payroll_calculation(p_start,p_end,seal.result_version,plan->'parts',basis,prepared);
  result:=result||(evaluated-'detail');
  if evaluated ? 'reason' then return result;end if;
  detail:=evaluated->'detail';
  -- Unlinked workers can be calculated and finalized. A subsequent verified
  -- link must produce a new reviewable version, never transfer an immutable
  -- statement to a different recipient. It does not change expense evidence.
  payee:=private.attendance_payee(p_org,p_staff,a,b);
  snapshot:=plan||jsonb_build_object(
    'recipientPin',private.attendance_v2_month_close_hash(jsonb_build_array(payee,(
      select max(link.version) from private.attendance_account_bindings link
      where (link.organization_id,link.staff_id)=(p_org,p_staff)
        and link.user_id is not distinct from payee))),
    'detail',detail,'basisPin',basis_pin,'closeId',seal.close_id,'inputId',facts.input_id,
    'frame',jsonb_build_object('sealVersion',seal.result_version),
    'value',jsonb_build_object('closeResultVersion',seal.result_version),
    'amount',jsonb_build_object('workedSeconds',detail->'worked','grossYen',detail->'gross',
      'dailySeconds',detail->'daily','additionalWeeklySeconds',detail->'weekly','over60Seconds',detail->'over60'));
  return result||jsonb_build_object('status','ready','pin',private.attendance_v2_month_close_hash(snapshot),
    'snapshot',snapshot);
exception when data_exception then return '{"status":"held","reason":"invalid"}'::jsonb;
end $$;

create function public.save_payroll_materials(p_org uuid,p_staff uuid,p_contract uuid,p_start date,p_end date,
  p_previous uuid,p_basis text,p_facts jsonb,p_request uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  member_id uuid;
  current_input private.payroll_period_inputs;
  proposal jsonb;
  i uuid;
begin
  member_id:=private.payroll_manager(p_org,p_staff);
  if p_request is null or p_facts is null or p_basis is null or octet_length(p_facts::text)>65536
  then return '{"status":"held","reason":"invalid"}'::jsonb;end if;
  perform private.attendance_lock_period(p_org,p_staff);
  select * into current_input from private.payroll_period_inputs where (actor_id,request_id)=(auth.uid(),p_request);
  if found then
    if (current_input.organization_id,current_input.staff_id,current_input.contract_id,current_input.period_start,
        current_input.period_end,current_input.prior_id,current_input.basis_pin,current_input.facts)
      is distinct from (p_org,p_staff,p_contract,p_start,p_end,p_previous,p_basis,p_facts)
    then return '{"status":"held","reason":"stale"}'::jsonb;end if;
    return jsonb_build_object('status','unchanged','id',current_input.input_id);
  end if;
  proposal:=private.payroll_projection(p_org,p_staff,p_contract,p_start,p_end,p_facts);
  if proposal->>'status'<>'ready' then
    return jsonb_build_object('status','held','reason',proposal->>'reason');end if;
  if proposal->>'basisPin' is distinct from p_basis or (proposal->>'previousInput')::uuid is distinct from p_previous
  then return '{"status":"held","reason":"stale"}'::jsonb;end if;
  if exists(select from private.payroll_period_inputs where input_id=p_previous and facts=p_facts and basis_pin=p_basis)
  then return jsonb_build_object('status','unchanged','id',p_previous);end if;
  insert into private.payroll_period_inputs(organization_id,staff_id,contract_id,period_start,period_end,basis_pin,
    facts,prior_id,actor_id,membership_id,request_id)
    values(p_org,p_staff,p_contract,p_start,p_end,p_basis,p_facts,p_previous,auth.uid(),member_id,p_request)
    returning input_id into i;
  perform private.payroll_audit(p_org,'materials',i,p_request);
  if private.payroll_manager(p_org,p_staff)<>member_id or private.attendance_enabled(p_org) is not true
  then raise insufficient_privilege;end if;
  return jsonb_build_object('status','recorded','id',i);
exception when unique_violation then return '{"status":"held","reason":"stale"}'::jsonb;
end $$;

create function private.payroll_store_candidate(p_org uuid,p_staff uuid,p_contract uuid,p_start date,p_end date,
  p_projection jsonb)
returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare
  snap jsonb:=p_projection->'snapshot';
  cid uuid;
begin
  if p_projection->>'status' is distinct from 'ready' then return null;end if;
  insert into private.payroll_candidates(organization_id,staff_id,employer_id,worker_id,contract_id,
    period_start,period_end,mandate_id,close_id,input_id,evidence_pin,snapshot)
  values(p_org,p_staff,(snap->>'employerId')::uuid,(snap->>'workerId')::uuid,p_contract,p_start,p_end,
    (snap->>'mandateId')::uuid,(snap->>'closeId')::uuid,(snap->>'inputId')::uuid,p_projection->>'pin',snap)
  on conflict (employer_id,contract_id,period_start,evidence_pin) do nothing returning candidate_id into cid;
  if cid is null then
    select candidate_id into strict cid from private.payroll_candidates c
      where (c.organization_id,c.staff_id,c.contract_id,c.period_start,c.period_end,c.evidence_pin,c.snapshot)
        =(p_org,p_staff,p_contract,p_start,p_end,p_projection->>'pin',snap);
  end if;
  return cid;
end $$;

-- Worker-only. No actor, adoption or publication rights. Stale work cannot
-- replace a newer candidate: each candidate is an immutable content address.
create function private.payroll_refresh(p_org uuid,p_staff uuid,p_day date,p_start date default null,p_end date default null)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  span record;
  result jsonb;
  last_result jsonb;
  n int:=0;
  contract_pins jsonb:='{}'::jsonb;
  contract_reasons jsonb:='{}'::jsonb;
  held boolean:=false;
begin
  if p_day is null or not isfinite(p_day) or p_day not between '1001-01-01' and '9998-12-31'
  then return '{"status":"held","reason":"period","pin":null}'::jsonb;end if;
  for span in select * from private.payroll_bounds(p_org,p_staff,p_day)
    where (p_start is null and p_end is null) or (period_start,period_end)=(p_start,p_end) order by contract_id loop
    n:=n+1;
    result:=private.payroll_projection(p_org,p_staff,span.contract_id,span.period_start,span.period_end);
    if result->>'status'='ready' then
      perform private.payroll_store_candidate(p_org,p_staff,span.contract_id,span.period_start,span.period_end,result);
      contract_pins:=contract_pins||jsonb_build_object(span.contract_id,result->>'pin');
    else
      held:=true;
      contract_reasons:=contract_reasons||jsonb_build_object(span.contract_id,result->>'reason');
    end if;
    last_result:=jsonb_build_object('status',result->>'status','reason',result->>'reason','pin',result->>'pin',
      'periodStart',span.period_start,'periodEnd',span.period_end);
  end loop;
  if n=0 then return '{"status":"held","reason":"terms","pin":null}'::jsonb;end if;
  if n=1 then return last_result;end if;
  return jsonb_build_object('status',case when held then 'held' else 'ready' end,
    'contractPins',contract_pins,'contractReasons',contract_reasons,
    'pin',private.attendance_v2_month_close_hash(jsonb_build_array(contract_pins,contract_reasons)));
end $$;


-- Historic publications are tied to the then-approved office assignment.
-- A changed account or a name match can never transfer those statements.
create function private.payroll_statement_staff(d private.attendance_v2_statements)
returns uuid language sql stable security invoker set search_path='' as $$
  select coalesce(d.staff_id,(
    select case when count(distinct a.legacy_staff_id)=1 then (array_agg(a.legacy_staff_id))[1] end
    from private.attendance_v2_identity_revisions a
    where (a.organization_id,a.employer_id,a.staff_id)=(d.organization_id,d.employer_id,d.worker_id)
      and a.kind='assignment' and a.state='approved' and a.legacy_staff_id is not null
      and a.approved_at<=d.created_at and a.effective_from<d.period_end and coalesce(a.effective_until,'infinity')>d.period_start
      and not exists(select from private.attendance_v2_identity_revisions n
        where n.replaces_version=a.version and n.approved_at<=d.created_at)
  ))
$$;

create function private.payroll_statement_intact(d private.attendance_v2_statements)
returns boolean language sql stable security invoker set search_path='' as $$
  select coalesce(d.evidence_pin=private.attendance_v2_month_close_hash(d.snapshot)
    and (d.snapshot#>>'{detail,start}')::date=d.period_start and (d.snapshot#>>'{detail,end}')::date=d.period_end
    and d.snapshot#>'{amount,grossYen}'=d.snapshot#>'{detail,gross}'
    and d.snapshot#>'{amount,workedSeconds}'=d.snapshot#>'{detail,worked}'
    and exists(select from private.attendance_v2_statement_events f where f.statement_id=d.statement_id
      and f.stage='finalize' and f.candidate_id is not distinct from d.candidate_id)
    and (d.close_case_id is not null or exists(
      select from private.payroll_candidates c
      join private.attendance_v2_statement_events r on r.candidate_id=c.candidate_id and r.stage='review'
      where (c.candidate_id,c.organization_id,c.staff_id,c.employer_id,c.worker_id,c.contract_id,
             c.period_start,c.period_end,c.close_id,c.mandate_id,c.evidence_pin,c.snapshot)
           =(d.candidate_id,d.organization_id,d.staff_id,d.employer_id,d.worker_id,d.contract_id,
             d.period_start,d.period_end,d.period_close_id,d.mandate_id,d.evidence_pin,d.snapshot)
    )),false)
$$;

-- An archive is not a termination and it is not an account transfer. Use
-- the same recipient and actual paid interval when offering release, writing
-- it, and selecting the authenticated reader. A legacy statement continues
-- through its own publication and former-grant readers.
create function private.payroll_statement_delivery(d private.attendance_v2_statements)
returns text language plpgsql volatile security invoker set search_path='' as $$
declare
  a date:=(d.snapshot->>'actualStart')::date;
  b date:=(d.snapshot->>'actualEnd')::date;
  s public.staffs;
  local_job private.attendance_staff_settings;
  assignment private.attendance_v2_identity_revisions;
  job private.attendance_v2_identity_revisions;
  permission private.attendance_v2_identity_former_grants;
  employment_end date;
  as_of timestamptz;
  today date;
  until_day date;
  worker_scope jsonb;
  binding bigint;
  signed_version bigint;
  signed_assignment boolean;
  prior_mode text;
begin
  if d.staff_id is null or d.recipient_id is null or (a>=d.period_start and a<b and b<=d.period_end
    and b-a<=31) is not true then return null;end if;
  perform 1 from public.organizations where id=d.organization_id and deleted_at is null for share;
  if not found then return null;end if;
  perform 1 from public.profiles f join auth.users u on u.id=f.id
    where f.id=d.recipient_id and f.deleted_at is null and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=clock_timestamp()) for share of f,u;
  if not found then return null;end if;
  select * into strict s from public.staffs where (organization_id,id)=(d.organization_id,d.staff_id)
    and deleted_at is null for share;
  if private.attendance_payee(d.organization_id,d.staff_id,a,b) is distinct from d.recipient_id
    then return null;end if;
  signed_assignment:=d.snapshot->>'scopePin' is distinct from
    private.attendance_v2_month_close_hash(to_jsonb(array_fill('local'::text,array[b-a])));
  if signed_assignment then
    -- These locks serialize the decision with identity edits and quarantine.
    perform 1 from private.attendance_v2_identity_employers
      where employer_id=d.employer_id and approved_at<=d.created_at for share;
    if not found then return null;end if;
    perform 1 from private.attendance_v2_identity_staff x join private.attendance_v2_identity_people p using(person_id)
      where (x.employer_id,x.staff_id)=(d.employer_id,d.worker_id)
        and x.approved_at<=d.created_at and p.approved_at<=d.created_at for share of x;
    if not found then return null;end if;
  end if;
  as_of:=clock_timestamp();
  today:=(as_of at time zone 'Asia/Tokyo')::date;
  select * into local_job from private.attendance_employments(d.organization_id,d.staff_id)
    where starts_on is null or starts_on<=today order by ends_before desc nulls first limit 1;
  if local_job.ends_before<=today then
    if local_job.recipient_id is distinct from d.recipient_id
      or private.attendance_payee(d.organization_id,d.staff_id,local_job.ends_before-1,local_job.ends_before)
        is distinct from d.recipient_id then return null;end if;
    employment_end:=local_job.ends_before;
  end if;
  if signed_assignment then
    -- The statement must still belong to this exact assignment. A transfer,
    -- an assignment expiry or the nominal payroll cut-off is not proof of exit.
    worker_scope:=private.attendance_staff_scope(d.organization_id,d.staff_id,b-1);
    if (worker_scope->>'employerId',worker_scope->>'workerId')
       is distinct from (d.employer_id::text,d.worker_id::text)
      then return null;end if;
    select * into strict assignment from private.attendance_v2_identity_live_revisions(d.employer_id,d.worker_id,as_of) x
      where x.kind='assignment' and x.version=(worker_scope->>'assignmentVersion')::bigint
       and (x.organization_id,x.legacy_staff_id)=(d.organization_id,d.staff_id);
    select * into strict job from private.attendance_v2_identity_live_revisions(d.employer_id,d.worker_id,as_of) x
      where x.kind='employment' and x.entity_id=assignment.employment_contract_id
       and daterange(x.effective_from,x.effective_until,'[)') @> (b-1);
    if (employment_end is not null and employment_end is distinct from job.effective_until)
      or exists(select from private.attendance_v2_identity_incident_state(d.employer_id,d.worker_id,a,today+1,as_of)
        where blocked) then return null;end if;
    -- A formal retirement replaces the assignment to close its upper
    -- boundary. Only a statement already released before that change may
    -- refer to its immediate, otherwise identical, approved predecessor.
    -- Keep comparing every paid day with the original signed versions.
    signed_version:=assignment.version;
    if assignment.approved_at>d.created_at and job.effective_until<=today
      and assignment.effective_until=job.effective_until then
      select old.version into strict signed_version from private.attendance_v2_identity_revisions old
        where old.version=assignment.replaces_version and old.state='approved'
          and old.approved_at<=d.created_at and coalesce(old.effective_until,'infinity')>job.effective_until
          and (old.kind,old.entity_id,old.employer_id,old.staff_id,old.organization_id,old.legacy_staff_id,
               old.employment_contract_id,old.effective_from)
            =('assignment',assignment.entity_id,d.employer_id,d.worker_id,d.organization_id,d.staff_id,
               job.entity_id,assignment.effective_from)
          and exists(select from private.attendance_v2_statement_events r
            where (r.statement_id,r.candidate_id,r.stage)=(d.statement_id,d.candidate_id,'release')
              and r.recorded_at<=assignment.approved_at);
    end if;
    if d.snapshot->>'scopePin' is distinct from (
      select private.attendance_v2_month_close_hash(jsonb_agg(
        case when sc->>'assignmentVersion'=assignment.version::text then signed_version::text
          else sc->>'assignmentVersion' end order by i))
      from generate_series(0,b-a-1) i
      cross join lateral private.attendance_staff_scope(d.organization_id,d.staff_id,a+i) sc
      where (sc->>'employerId',sc->>'workerId')=(d.employer_id::text,d.worker_id::text))
      then return null;end if;
    if exists(select from private.attendance_v2_identity_revisions x
      where x.kind='account' and x.employer_id=d.employer_id
       and (x.staff_id=d.worker_id or x.actor_id=d.recipient_id) and x.approved_at<=as_of) then
      if job.effective_until<=today then
        -- A departing worker loses their current business identity. The
        -- staff and employer must cover the paid interval, while the
        -- re-attested account must still be unique and current today.
        if not exists(select from private.attendance_v2_identity_actor_account(d.employer_id,d.recipient_id,as_of,today) x
          where x.staff_id=d.worker_id and x.effective_from<job.effective_until)
          or exists(select from private.attendance_v2_identity_live_revisions(d.employer_id,d.worker_id,as_of) x
            where x.kind='account' and x.actor_id<>d.recipient_id
              and daterange(x.effective_from,x.effective_until,'[)') && daterange(a,today+1,'[)'))
          or 2<>(select count(*) from private.attendance_v2_identity_live_revisions(d.employer_id,d.worker_id,as_of) x
            where x.kind in ('staff','employer') and x.effective_from<=a and coalesce(x.effective_until,'infinity')>=b)
          then return null;end if;
      elsif private.resolve_attendance_v2_identity_person_at(d.employer_id,d.worker_id,d.recipient_id,as_of) is null
        then return null;end if;
    end if;
    if job.effective_until<=today then
      if (local_job.ends_before is not null and local_job.ends_before<>job.effective_until)
        or assignment.effective_until<job.effective_until
        or exists(select from private.attendance_v2_identity_live_revisions(d.employer_id,d.worker_id,as_of) x
          where x.kind='employment' and x.effective_from<=today and coalesce(x.effective_until,'infinity')>job.effective_until)
        or exists(select from private.attendance_employments(d.organization_id,d.staff_id) x
          where x.starts_on>=job.effective_until and x.starts_on<=today)
        then return null;end if;
      employment_end:=job.effective_until;
      -- Verify the immutable recipient revision, including a normal first
      -- link. No reassignment after the actual end can transfer past wages.
      select max(l.version) into binding from private.attendance_account_bindings l where
        (l.organization_id,l.staff_id,l.user_id)=(d.organization_id,d.staff_id,d.recipient_id);
      if d.snapshot->>'recipientPin' is distinct from
           private.attendance_v2_month_close_hash(jsonb_build_array(d.recipient_id,binding))
        or exists(select from private.attendance_account_bindings l where l.version=binding
          and (l.recorded_at at time zone 'Asia/Tokyo')::date>=employment_end)
        then return null;end if;
      -- An explicit mandate for this employment is authoritative, including
      -- withdrawal, supersession, its own expiry and an approved extension.
      -- record_attendance_v2_responsible_departure closes the employment
      -- and replaces the account together under one protected approval.
      -- This channel always requires an independent former grant. Check
      -- the immutable history so a later revision cannot reopen 90 days.
      if exists(select from private.attendance_v2_identity_former_grants g
        join private.attendance_v2_identity_revisions original on original.version=g.ended_employment_version
        where (g.organization_id,g.employer_id,g.staff_id)=(d.organization_id,d.employer_id,d.worker_id)
          and original.entity_id=job.entity_id and g.granted_at<=as_of)
        or exists(select from private.attendance_v2_identity_revisions ended
          join private.attendance_v2_identity_revisions account using(employer_id,staff_id,approval_basis_id)
          where (ended.employer_id,ended.staff_id,ended.kind,ended.entity_id)
              =(d.employer_id,d.worker_id,'employment',job.entity_id)
            and ended.effective_until is not null and ended.replaces_version is not null
            and ended.state='approved' and ended.approved_at<=as_of
            and account.kind='account' and account.state='approved'
            and account.replaces_version is not null and account.approved_at<=as_of) then
        select g.* into strict permission from private.attendance_v2_identity_former_grants g
        where (g.organization_id,g.employer_id,g.staff_id,g.ended_employment_version,g.actor_id)
          =(d.organization_id,d.employer_id,d.worker_id,job.version,d.recipient_id)
         and g.granted_at<=as_of and g.revoked_at is null and g.business_revoked_at<=as_of
         and not exists(select from private.attendance_v2_identity_former_grants n
              where n.replaces_version=g.version and n.granted_at<=as_of)
         and private.attendance_v2_identity_grant_actor_valid(g.employer_id,g.staff_id,g.actor_id,g.account_version,
             g.actor_authority_version,as_of,today);
        until_day:=case when permission.extension_approved_at<=as_of then permission.extension_until
          else employment_end+permission.viewer_days end;
      elsif exists(select from private.attendance_v2_identity_revisions x
        where x.kind='account' and x.employer_id=d.employer_id and x.approved_at<=as_of
          and (x.staff_id=d.worker_id or x.actor_id=d.recipient_id)
          and (x.state='revoked' or (x.staff_id,x.actor_id)<>(d.worker_id,d.recipient_id))
          and daterange(x.effective_from,x.effective_until,'[)') && daterange(a,today+1,'[)')) then
        -- A new account confirmation cannot silently reset a disputed
        -- account history to the ordinary former viewer window.
        return null;
      end if;
    end if;
  end if;
  if employment_end is not null then
    -- Emergency suspension covers every former reader, even when the
    -- ordinary 90-day period has no separate historical grant.
    select c.mode into prior_mode from private.attendance_v2_office_controls c
      where c.organization_id=d.organization_id for share;
    if prior_mode='emergency-stop' then return null;end if;
    if b<=employment_end and today<coalesce(until_day,employment_end+90) then return 'former';end if;
    return null;
  end if;
  if s.archived_at is null and s.user_id=d.recipient_id
    and private.attendance_active_member(d.organization_id,d.recipient_id)
    and private.attendance_payee(d.organization_id,d.staff_id,today,today+1)=d.recipient_id
    and exists(select from public.organization_members where organization_id=d.organization_id
      and user_id=d.recipient_id) then return 'own';end if;
  return null;
exception when no_data_found or too_many_rows or data_exception then return null;
end $$;
revoke all on function private.payroll_statement_delivery(private.attendance_v2_statements)
 from public,anon,authenticated,service_role,mcp_import;

-- Web adoption serializes on the same locks as source and policy edits.
-- A worker can prepare a candidate independently, never adopt it.
create function private.payroll_lock(p_org uuid,p_staff uuid,p_contract uuid)
returns void language plpgsql volatile security invoker set search_path='' as $$
declare
  employer uuid;
  worker uuid;
begin
  -- A contract's worker and employer are immutable. Identity revisions
  -- lock that employer, and archive/removal locks the roster row before
  -- their triggers obtain the period. Take both rows before that same
  -- period lock. Only the projection read afterwards may be adopted.
  select t.employer_id,t.worker_id into employer,worker from private.attendance_v2_statement_terms t
    where (t.organization_id,t.staff_id,t.contract_id)=(p_org,p_staff,p_contract)
    order by t.effective_from desc limit 1;
  if found then
    perform 1 from private.attendance_v2_identity_employers where employer_id=employer for share;
  end if;
  perform 1 from public.staffs where id=p_staff and organization_id=p_org and deleted_at is null for share;
  if not found then raise insufficient_privilege;end if;
  perform private.attendance_lock_period(p_org,p_staff);
  if employer is not null then
    perform pg_advisory_xact_lock(hashtextextended('payroll:'||employer::text||':'||worker::text,0));
  end if;
end $$;

create function public.apply_payroll_operation(p_org uuid,p_staff uuid,p_contract uuid,p_start date,p_end date,
  p_stage text,p_pin text,p_statement uuid,p_request uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  member_id uuid;
  prior private.attendance_v2_statements;
  submitted private.attendance_v2_statement_events;
  current_candidate private.payroll_candidates;
  checked jsonb;
  cid uuid;
  doc_id uuid;
  event uuid;
  recipient uuid;
  action_key text;
begin
  member_id:=private.payroll_manager(p_org,p_staff);
  if (p_stage in ('review','finalize','release') and p_request is not null and p_pin~'^[a-f0-9]{64}$'
    and p_contract is not null and p_end-p_start between 1 and 31 and isfinite(p_start) and isfinite(p_end)
    and (p_stage<>'release' or p_statement is not null)) is not true
  then return '{"status":"held","reason":"invalid"}'::jsonb;end if;
  perform private.payroll_lock(p_org,p_staff,p_contract);
  action_key:=private.attendance_v2_month_close_hash(jsonb_build_array(p_org,p_staff,p_contract,p_start,p_end,
    p_stage,p_pin,p_statement));
  select * into submitted from private.attendance_v2_statement_events where (actor_id,request_id)=(auth.uid(),p_request);
  if found then
    if submitted.action_pin<>action_key then return '{"status":"held","reason":"stale"}'::jsonb;end if;
    return jsonb_build_object('status','unchanged','id',submitted.event_id);
  end if;
  checked:=private.payroll_projection(p_org,p_staff,p_contract,p_start,p_end);
  if checked->>'status'<>'ready' then
    return jsonb_build_object('status','held','reason',checked->>'reason');end if;
  if checked->>'pin' is distinct from p_pin then return '{"status":"held","reason":"stale"}'::jsonb;end if;
  select * into prior from private.attendance_v2_statements d where
    (d.organization_id,d.staff_id,d.contract_id,d.period_start)=(p_org,p_staff,p_contract,p_start)
    order by d.revision desc limit 1;
  if prior.statement_id is not null and (prior.period_end<>p_end or not private.payroll_statement_intact(prior))
  then return '{"status":"held","reason":"history"}'::jsonb;end if;
  if p_stage='finalize' and prior.evidence_pin=p_pin and p_statement is not distinct from prior.prior_id
  then return jsonb_build_object('status','unchanged','id',prior.statement_id);end if;
  -- For corrections the operator must have seen this exact prior version.
  if p_statement is distinct from prior.statement_id then return '{"status":"held","reason":"stale"}'::jsonb;end if;
  if p_stage='release' then
    if prior.evidence_pin<>p_pin then return '{"status":"held","reason":"stale"}'::jsonb;end if;
    if exists(select from private.attendance_v2_statement_events where statement_id=prior.statement_id and stage='release')
    then return jsonb_build_object('status','unchanged','id',prior.statement_id);end if;
    if private.payroll_statement_delivery(prior) is null
    then return '{"status":"held","reason":"recipient"}'::jsonb;end if;
    cid:=prior.candidate_id;
    doc_id:=prior.statement_id;
  else
    if prior.evidence_pin=p_pin then return jsonb_build_object('status','unchanged','id',prior.statement_id);end if;
    if p_stage='review' then
      cid:=private.payroll_store_candidate(p_org,p_staff,p_contract,p_start,p_end,checked);
      select event_id into event from private.attendance_v2_statement_events where candidate_id=cid and stage='review';
      if found then return jsonb_build_object('status','unchanged','id',event);end if;
    else
      select c.* into current_candidate from private.payroll_candidates c
        join private.attendance_v2_statement_events r on r.candidate_id=c.candidate_id and r.stage='review'
        where (c.organization_id,c.staff_id,c.contract_id,c.period_start,c.period_end,c.evidence_pin,c.snapshot)
          =(p_org,p_staff,p_contract,p_start,p_end,p_pin,checked->'snapshot');
      if not found then return '{"status":"held","reason":"review"}'::jsonb;end if;
      cid:=current_candidate.candidate_id;
      recipient:=private.attendance_payee(p_org,p_staff,(current_candidate.snapshot->>'actualStart')::date,
        (current_candidate.snapshot->>'actualEnd')::date);
      insert into private.attendance_v2_statements(organization_id,employer_id,contract_id,worker_id,period_start,
        period_end,mandate_id,period_close_id,candidate_id,staff_id,recipient_id,snapshot,evidence_pin,
        prior_id,revision)
      values(p_org,current_candidate.employer_id,p_contract,current_candidate.worker_id,p_start,p_end,
        current_candidate.mandate_id,current_candidate.close_id,cid,p_staff,recipient,current_candidate.snapshot,p_pin,
        prior.statement_id,coalesce(prior.revision,0)+1)
      returning statement_id into doc_id;
    end if;
  end if;
  insert into private.attendance_v2_statement_events(statement_id,candidate_id,stage,actor_id,membership_id,
    request_id,action_pin)
  values(doc_id,cid,p_stage,auth.uid(),member_id,p_request,action_key) returning event_id into event;
  perform private.payroll_audit(p_org,p_stage,event,p_request,jsonb_build_object('statementId',doc_id,'candidateId',cid));
  if private.payroll_manager(p_org,p_staff)<>member_id or private.attendance_enabled(p_org) is not true
  then raise insufficient_privilege;end if;
  return jsonb_build_object('status','recorded','id',event);
exception when unique_violation then return '{"status":"held","reason":"stale"}'::jsonb;
end $$;


-- Use the original finalization event as the document record. A reprint
-- addresses an immutable issuance directly and never changes the baseline.
create function public.download_payroll_statement(p_org uuid,p_staff uuid,p_statement uuid,
  p_issue boolean,p_prior uuid,p_request uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  member_id uuid;
  doc private.attendance_v2_statements;
  previous private.attendance_v2_statements;
  issued private.attendance_v2_statement_events;
  final_id uuid;
  prior_record uuid;
  prior_issue uuid;
  event uuid;
  payload jsonb;
  output jsonb;
  operation text:=case when p_issue then 'issue' else 'retrieve' end;
  action_key text;
  fresh jsonb;
begin
  member_id:=private.payroll_manager(p_org,p_staff);
  if p_request is null or p_statement is null or p_issue is null
  then return '{"status":"held","reason":"invalid"}'::jsonb;end if;
  select d.* into doc from private.attendance_v2_statements d
    where (d.organization_id,d.statement_id)=(p_org,p_statement) and private.payroll_statement_staff(d)=p_staff;
  if not found or not private.payroll_statement_intact(doc) then return '{"status":"held","reason":"history"}'::jsonb;end if;
  perform private.payroll_lock(p_org,p_staff,doc.contract_id);
  perform pg_advisory_xact_lock(hashtextextended('payroll-export:'||auth.uid()::text,0));
  action_key:=private.attendance_v2_month_close_hash(jsonb_build_array(p_org,p_staff,p_statement,operation,p_prior));
  select * into issued from private.attendance_v2_statement_events where (actor_id,request_id)=(auth.uid(),p_request);
  if found then
    if issued.action_pin<>action_key then return '{"status":"held","reason":"stale"}'::jsonb;end if;
    return jsonb_build_object('status','unchanged','id',issued.event_id);
  end if;
  if (select count(*) from private.attendance_v2_statement_events e
    where e.actor_id=auth.uid() and e.stage in ('issue','retrieve') and e.recorded_at>clock_timestamp()-interval '1 minute')>=3
  then return '{"status":"held","reason":"frequency"}'::jsonb;end if;
  select event_id into strict final_id from private.attendance_v2_statement_events
    where statement_id=p_statement and stage='finalize';
  select * into issued from private.attendance_v2_statement_events where statement_id=p_statement and stage='issue';
  if p_issue then
    if issued.event_id is not null then return jsonb_build_object('status','unchanged','id',issued.event_id);end if;
    if doc.candidate_id is null or exists(select from private.attendance_v2_statements where prior_id=p_statement)
    then return '{"status":"held","reason":"stale"}'::jsonb;end if;
    fresh:=private.payroll_projection(p_org,p_staff,doc.contract_id,doc.period_start,doc.period_end);
    if fresh->>'status'<>'ready' then return jsonb_build_object('status','held','reason',fresh->>'reason');end if;
    if fresh->>'pin' is distinct from doc.evidence_pin or fresh->'snapshot' is distinct from doc.snapshot
    then return '{"status":"held","reason":"stale"}'::jsonb;end if;
    select d.* into previous from private.attendance_v2_statements d
      join private.attendance_v2_statement_events e on e.statement_id=d.statement_id and e.stage='issue'
      where (d.organization_id,d.staff_id,d.employer_id,d.contract_id,d.period_start,d.period_end)
           =(p_org,p_staff,doc.employer_id,doc.contract_id,doc.period_start,doc.period_end)
      order by d.revision desc limit 1;
    if previous.statement_id is null then
      payload:=doc.snapshot||'{"template":"ordinary-calculation-nonpayment-v2","lineage":{"kind":"initial"}}';
    else
      if not private.payroll_statement_intact(previous) or previous.revision>=doc.revision
      then return '{"status":"held","reason":"history"}'::jsonb;end if;
      select i.event_id,f.event_id into strict prior_issue,prior_record
        from private.attendance_v2_statement_events i join private.attendance_v2_statement_events f using(statement_id)
        where i.statement_id=previous.statement_id and i.stage='issue' and f.stage='finalize';
      payload:=doc.snapshot||jsonb_build_object('template','ordinary-adjustment-nonpayment-v1',
        'lineage',jsonb_build_object('kind','adjustment','priorRecordId',prior_record,'priorIssuanceId',prior_issue,
          'priorSeconds',previous.snapshot#>'{amount,workedSeconds}','priorGrossYen',previous.snapshot#>'{amount,grossYen}'));
    end if;
    if prior_issue is distinct from p_prior then return '{"status":"held","reason":"stale"}'::jsonb;end if;
    output:=private.attendance_v2_verification_output(payload,final_id);
  else
    if issued.event_id is null or p_prior is distinct from issued.event_id
    then return '{"status":"held","reason":"history"}'::jsonb;end if;
    payload:=doc.snapshot;
    if issued.document is not null then
      payload:=payload||jsonb_build_object('template',issued.document->'template','lineage',issued.document->'lineage');
    end if;
    output:=private.attendance_v2_verification_output(payload,final_id);
    if output->>'pin' is distinct from issued.output_pin or
      (issued.document is not null and output->'document' is distinct from issued.document->'body')
    then return '{"status":"held","reason":"history"}'::jsonb;end if;
  end if;
  if output->>'pin' is null or output->'document' is null then return '{"status":"held","reason":"history"}'::jsonb;end if;
  insert into private.attendance_v2_statement_events(statement_id,candidate_id,stage,actor_id,membership_id,
    request_id,action_pin,output_pin,document)
  values(p_statement,doc.candidate_id,operation,auth.uid(),member_id,p_request,action_key,output->>'pin',
    case when p_issue then jsonb_build_object('template',payload->'template','lineage',payload->'lineage',
      'body',output->'document') end)
  returning event_id into event;
  perform private.payroll_audit(p_org,operation,event,p_request,
    jsonb_build_object('statementId',p_statement,'recordId',final_id,'issuanceId',coalesce(issued.event_id,event)));
  if private.payroll_manager(p_org,p_staff)<>member_id or (p_issue and private.attendance_enabled(p_org) is not true)
  then raise insufficient_privilege;end if;
  return jsonb_build_object('status','download','statementId',p_statement,'recordId',final_id,
    'outputPin',output->>'pin','pin',action_key,'document',output->'document',
    'amount',jsonb_build_object('grossYen',doc.snapshot#>'{detail,gross}','workedSeconds',doc.snapshot#>'{detail,worked}',
      'dailySeconds',doc.snapshot#>'{detail,daily}','additionalWeeklySeconds',doc.snapshot#>'{detail,weekly}',
      'over60Seconds',doc.snapshot#>'{detail,over60}'),'sealVersion',doc.snapshot#>'{detail,seal}');
exception when unique_violation then return '{"status":"held","reason":"stale"}'::jsonb;
end $$;


-- The roster is the starting point even in a completely unconfigured office.
-- Settings use employment identifiers, not names or the viewing user's role.
-- Only prefill facts confirmed for the original employee and effective dates.
-- A comparison grant alone is never a salary or a monthly base rate. A
-- multirate mandate often coexists with a verification-only hourly setup.
create function private.payroll_known_terms(p_org uuid,p_staff uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  with source as (
    select t.first_period_start,t.first_period_end,t.calculation,t.premium_basis_yen,
      s.source_kind,s.employer_id,s.staff_id,s.contract_id,m.items,
      case when t.calculation='ordinary' and r.hourly_yen=d.hourly_yen
         and (r.effective_from,r.effective_until)=(d.scope_from,d.scope_until)
         and not exists(select from private.attendance_v2_ordinary_payroll_rates n where n.replaces_version=r.version)
         and not exists(select from private.attendance_v2_ordinary_payroll_rates n
           where (n.organization_id,n.employer_id,n.staff_id)=(s.organization_id,s.employer_id,s.staff_id)
            and n.version<>r.version and n.effective_from<t.first_period_end and n.effective_until>t.first_period_start
            and not exists(select from private.attendance_v2_ordinary_payroll_rates x where x.replaces_version=n.version))
        then r.hourly_yen::text end hourly
    from private.attendance_v2_statement_terms t
    join private.attendance_v2_payroll_source_offers s on (s.organization_id,s.offer_id)=(p_org,t.source_id)
    join private.attendance_v2_payroll_item_master_offers m
      on (m.offer_id,m.organization_id,m.employer_id,m.office_id,m.staff_id,m.binding_version,m.payroll_version,m.contract_id)
       =(t.master_id,p_org,s.employer_id,s.office_id,s.staff_id,s.binding_version,s.payroll_version,s.contract_id)
    join private.attendance_v2_ordinary_payroll_setup_receipts b
      on (b.decision_id,b.organization_id,b.binding_version,b.payroll_version)=(t.setup_id,p_org,s.binding_version,s.payroll_version)
    join private.attendance_v2_ordinary_payroll_setup_cases d on (d.decision_id,d.organization_id,d.employer_id,d.office_id,d.staff_id)
       =(b.decision_id,p_org,s.employer_id,s.office_id,s.staff_id)
    join private.attendance_v2_ordinary_payroll_rates r
      on (r.version,r.organization_id,r.employer_id,r.office_id,r.staff_id,r.assignment_version,r.employment_version,r.payroll_version)
       =(b.rate_version,p_org,s.employer_id,s.office_id,s.staff_id,d.assignment_version,d.employment_version,s.payroll_version)
    where t.organization_id=p_org and t.staff_id is null and t.recorded_at<=statement_timestamp()
      and t.valid_until>statement_timestamp()
      and s.source_kind='internal'
      and t.first_period_start>=greatest(s.effective_from,m.effective_from,d.scope_from)
      and t.first_period_end<=least(s.effective_until,m.effective_until,d.scope_until)
      and not exists(select from private.attendance_v2_statement_terms n where n.supersedes=t.mandate_id)
      and not exists(select from private.attendance_v2_payroll_source_selections n where n.replaces_selection_id=s.offer_id)
      and not exists(select from private.attendance_v2_payroll_source_withdrawals w where w.offer_id=s.offer_id)
      and not exists(select from private.attendance_v2_payroll_item_master_selections n where n.replaces_selection_id=m.offer_id)
      and not exists(select from private.attendance_v2_payroll_item_master_withdrawals w where w.offer_id=m.offer_id)
      and not exists(select from private.attendance_v2_ordinary_payroll_setup_withdrawals w
        join private.attendance_v2_ordinary_payroll_setup_sources k using(source_key) where k.decision_id=b.decision_id)
      and (select count(*) from private.attendance_v2_identity_live_revisions(s.employer_id,s.staff_id,statement_timestamp()) v
        where v.effective_from<=t.first_period_start and coalesce(v.effective_until,'infinity')>=t.first_period_end
          and (v.kind='assignment' and (v.version,v.legacy_staff_id,v.organization_id)=(d.assignment_version,p_staff,p_org)
            or v.kind='employment' and v.version=d.employment_version
            or v.kind='payroll' and (v.version,v.entity_id)=(b.payroll_version,s.contract_id)))=3
      and not (select blocked from private.attendance_v2_identity_incident_state(s.employer_id,s.staff_id,
        t.first_period_start,t.first_period_end,statement_timestamp()))
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'from',s.first_period_start,'until',s.first_period_end,'source',s.source_kind,
    -- Old month anchors that can shift in February do not prove a cutoff.
    'closingDay',case when extract(day from s.first_period_start)<=28 then extract(day from s.first_period_start)::integer-1 end,
    'unit',case when a.basis in ('hour','month','day') then a.basis end,
    'baseYen',case when a.basis='hour' then s.hourly end,
    'premiumBasisYen',s.premium_basis_yen::text,
    'covered',exists(select from private.attendance_v2_statements old
      join private.attendance_v2_statement_events f on f.statement_id=old.statement_id and f.stage='finalize'
      where (old.organization_id,old.employer_id,old.worker_id)=(p_org,s.employer_id,s.staff_id)
        and old.period_end>s.first_period_start and old.period_start<s.first_period_end
        and private.payroll_statement_staff(old)=p_staff and private.payroll_statement_intact(old))
  ) order by s.first_period_start),'[]'::jsonb)
  from source s
  cross join lateral (
    select case when count(*)=1 then min(item->>'valuationUnit') end basis
    from jsonb_array_elements(s.items) item where item->>'kind'='base-pay'
  ) a
  cross join lateral private.attendance_staff_scope(p_org,p_staff,s.first_period_start) v
  where (v->>'payrollEligible')::boolean and coalesce((v->>'until')::date,'infinity')>=s.first_period_end
    and ((v->>'employerId')::uuid,(v->>'workerId')::uuid)=(s.employer_id,s.staff_id)
$$;
revoke all on function private.payroll_known_terms(uuid,uuid) from public,anon,authenticated,service_role,mcp_import;

create function public.read_payroll_terms(p_org uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  staff_rows jsonb;
  today date:=(statement_timestamp() at time zone 'Asia/Tokyo')::date;
begin
  perform private.attendance_actor(p_org);
  select coalesce(jsonb_agg(jsonb_build_object('staffId',s.id,'name',s.name,
    'archived',s.archived_at is not null,'employerKnown',scope->>'employerId' is not null,
    'from',scope->'from','until',scope->'until','groupName',scope->'groupName',
    'former',case when (scope->>'until')::date<=today then private.payroll_former_settings(p_org,s.id) end,
    'known',case when exists(select from private.attendance_v2_statement_terms t
      where t.organization_id=p_org and t.staff_id is null) then private.payroll_known_terms(p_org,s.id) end,'terms',
    coalesce((select jsonb_agg(jsonb_build_object(
      'id',x.mandate_id,'contractId',x.contract_id,'from',x.effective_from,'until',x.effective_until,
      'effectiveUntil',a.ends,'reason',x.change_reason,'policy',x.policy,'at',x.recorded_at,
      'active',a.mandate_id is not null) order by x.effective_from desc,x.recorded_at desc)
      from private.attendance_v2_statement_terms x
      left join private.payroll_schedule(p_org,s.id) a using(mandate_id)
      where x.organization_id=p_org and x.staff_id=s.id),'[]'::jsonb))
      order by s.archived_at nulls first,s.sort_order,s.name,s.id),'[]'::jsonb) into staff_rows
  from public.staffs s cross join lateral private.attendance_staff_scope(p_org,s.id,today) scope
  where s.organization_id=p_org and s.deleted_at is null
    and private.attendance_can(p_org,s.id,'payroll_manage');
  if staff_rows='[]' and not private.attendance_can(p_org,null,'payroll_manage') then raise insufficient_privilege;end if;
  perform private.payroll_audit(p_org,'terms.read',p_org,gen_random_uuid());
  return jsonb_build_object('enabled',private.attendance_enabled(p_org),'staff',staff_rows);
end $$;

create function private.payroll_periods(p_org uuid,p_staff uuid,p_month date)
returns table(contract_id uuid,period_start date,period_end date,settled boolean,contract_start date,contract_end date)
language sql stable security invoker set search_path='' as $$
  with periods as (select * from private.payroll_month(p_org,p_staff,p_month)),
    history as (select distinct d.contract_id,d.period_start,d.period_end
      from private.attendance_v2_statements d
      join private.attendance_v2_statement_events f on f.statement_id=d.statement_id and f.stage='finalize'
      where d.organization_id=p_org and (d.staff_id=p_staff or d.staff_id is null)
        and d.period_end>p_month and d.period_end<=(p_month+interval '1 month')::date
        and private.payroll_statement_staff(d)=p_staff)
  select * from periods
  union all select h.*,false,null::date,null::date from history h where not exists(select from periods p
    where (h.contract_id,h.period_start,h.period_end)=(p.contract_id,p.period_start,p.period_end))
$$;

-- The monthly register never synchronously recalculates every employee.
-- Worker state is advisory. Detail and all writes use fresh source checks.
create function public.read_payroll_register(p_org uuid,p_month date)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  enabled boolean;
  may_edit boolean;
  has_scope boolean;
  s public.staffs;
  span record;
  scope jsonb;
  base jsonb;
  rows jsonb:='[]'::jsonb;
  queue jsonb;
  last_doc private.attendance_v2_statements;
  added boolean;
  state text;
  reason text;
  candidate private.payroll_candidates;
  next_month date;
begin
  perform private.attendance_actor(p_org);
  if (p_month between '1001-01-01' and '9998-12-01' and extract(day from p_month)=1) is not true
  then raise invalid_parameter_value;end if;
  next_month:=(p_month+interval '1 month')::date;
  enabled:=private.attendance_enabled(p_org);
  has_scope:=private.attendance_can(p_org,null,'payroll_read');
  for s in select * from public.staffs x where x.organization_id=p_org and x.deleted_at is null
    and private.attendance_can(p_org,x.id,'payroll_read') order by x.sort_order,x.name,x.id
  loop
    has_scope:=true;
    may_edit:=private.attendance_can(p_org,s.id,'payroll_manage');
    scope:=private.attendance_staff_scope(p_org,s.id,p_month);
    base:=jsonb_build_object('staffId',s.id,'name',s.name,'canManage',may_edit,
      'canOpenWork',private.attendance_can(p_org,s.id,'attendance'),'groupName',scope->'groupName');
    added:=false;
    for span in select * from private.payroll_periods(p_org,s.id,p_month) order by period_end,contract_start,contract_id loop
      select d.* into last_doc
        from private.attendance_v2_statements d
        join private.attendance_v2_statement_events f on f.statement_id=d.statement_id and f.stage='finalize'
        where (d.organization_id,d.contract_id,d.period_start,d.period_end)=(p_org,span.contract_id,span.period_start,span.period_end)
          and private.payroll_statement_staff(d)=s.id
        order by d.created_at desc limit 1;
      if last_doc.statement_id is null and (
        (scope->>'from')::date>=span.period_end or (scope->>'until')::date<=span.period_start
        or exists(select from private.attendance_employments(p_org,s.id)))
        and not exists(select from private.attendance_employments(p_org,s.id) e where
          not e.excluded and not e.payroll_excluded
          and daterange(e.starts_on,e.ends_before,'[)') && daterange(span.period_start,span.period_end,'[)'))
      then continue;end if;
      added:=true;
      queue:=null;
      state:='pending';
      reason:=null;
      candidate:=null;
      if not enabled then reason:='paused';
      elsif not span.settled then reason:=case when last_doc.statement_id is null then 'period' else 'archive' end;
      elsif private.payroll_due(span.period_end,statement_timestamp()) is not true then reason:='future';
      else
        -- The roster is already scoped to payroll_read. Show the same
        -- calculation state in the register and the individual reader.
        queue:=private.recalc_status(p_org,s.id,span.period_start,span.period_end,'payroll');
        if queue->>'state'='current' or (queue->>'state'='held' and queue->'contractPins' ? span.contract_id::text) then
          select * into candidate from private.payroll_candidates c
            where (c.organization_id,c.staff_id,c.contract_id,c.period_start,c.period_end,c.evidence_pin)
                 =(p_org,s.id,span.contract_id,span.period_start,span.period_end,
                    coalesce(queue->'contractPins'->>span.contract_id::text,queue->>'pin'));
          if found and candidate.candidate_id=last_doc.candidate_id then
            state:=case when exists(select from private.attendance_v2_statement_events
              where statement_id=last_doc.statement_id and stage='release') then 'published' else 'finalized' end;
          elsif found then
            state:=case when exists(select from private.attendance_v2_statement_events
              where candidate_id=candidate.candidate_id and stage='review') then 'reviewed' else 'candidate' end;
          end if;
        elsif queue->>'state' in ('held','failed','excluded') then
          reason:=coalesce(queue->'contractReasons'->>span.contract_id::text,queue->>'reason',queue->>'state');
        end if;
      end if;
      if reason is not null then state:='held';end if;
      rows:=rows||(base||jsonb_build_object('contractId',span.contract_id,'periodStart',span.period_start,'periodEnd',span.period_end,
        'contractStart',span.contract_start,'contractEnd',span.contract_end,
        'state',state,'reason',reason,'queue',queue->>'state','checkedAt',queue->'checkedAt',
        'statementId',last_doc.statement_id,'revision',last_doc.revision,
        'confirmed',last_doc.snapshot#>'{detail,gross}','calculated',candidate.snapshot#>'{detail,gross}',
        'pin',case when may_edit then candidate.evidence_pin end));
    end loop;
    if not added and (
      (s.archived_at is null and not exists(select from private.attendance_employments(p_org,s.id)))
      or exists(select from private.attendance_employments(p_org,s.id) e
        where not e.excluded and not e.payroll_excluded and daterange(e.starts_on,e.ends_before,'[)')
          && daterange((p_month-interval '1 month')::date+1,next_month,'[)')))
    then rows:=rows||(base||jsonb_build_object('state','held','reason','terms'));end if;
  end loop;
  if not has_scope then raise insufficient_privilege;end if;
  perform private.payroll_audit(p_org,'register.read',p_org,gen_random_uuid());
  return jsonb_build_object('enabled',enabled,'rows',rows);
end $$;

create function public.read_payroll_target(p_org uuid,p_staff uuid,p_contract uuid,p_start date,p_end date)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  may_edit boolean;
  eligible boolean;
  result jsonb;
  preview jsonb;
  history jsonb;
  prior private.attendance_v2_statements;
  state text;
  candidate uuid;
  can_publish boolean:=false;
  facts jsonb;
begin
  perform private.attendance_actor(p_org);
  if p_staff is null or private.attendance_can(p_org,p_staff,'payroll_read') is not true then raise insufficient_privilege;end if;
  may_edit:=private.attendance_can(p_org,p_staff,'payroll_manage');
  if (p_start between '1000-12-01' and '9998-12-31' and p_end-p_start between 1 and 62) is not true
  then raise invalid_parameter_value;end if;
  select s.settled into eligible from private.payroll_periods(p_org,p_staff,date_trunc('month',(p_end-1)::timestamp)::date) s
    where (s.contract_id,s.period_start,s.period_end)=(p_contract,p_start,p_end);
  if not found then return '{"state":"held","reason":"stale","history":[]}'::jsonb;end if;
  if not eligible then preview:='{"status":"held","reason":"period"}'::jsonb;
  else preview:=private.payroll_projection(p_org,p_staff,p_contract,p_start,p_end);end if;
  select d.* into prior from private.attendance_v2_statements d
    join private.attendance_v2_statement_events f on f.statement_id=d.statement_id and f.stage='finalize'
    where (d.organization_id,d.contract_id,d.period_start,d.period_end)=(p_org,p_contract,p_start,p_end)
      and private.payroll_statement_staff(d)=p_staff order by d.created_at desc limit 1;
  if not eligible and prior.statement_id is not null then preview:='{"status":"held","reason":"archive"}'::jsonb;end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'revision',number,'recordId',record_id,'at',at_time,
      'publishedAt',publication,'issueId',issue,'issuedAt',issuance,'detail',detail,
      'difference',(detail->>'gross')::bigint-previous_gross) order by number desc),'[]'::jsonb)
    into history from (
      select d.statement_id id,coalesce(d.revision,row_number() over w) as number,
        f.event_id record_id,f.recorded_at at_time,r.recorded_at publication,i.event_id issue,i.recorded_at issuance,
        d.snapshot->'detail' detail,lag((d.snapshot#>>'{detail,gross}')::bigint) over w previous_gross
      from private.attendance_v2_statements d
      join private.attendance_v2_statement_events f on f.statement_id=d.statement_id and f.stage='finalize'
      left join private.attendance_v2_statement_events r on r.statement_id=d.statement_id and r.stage='release'
        and (d.staff_id is not null or r.publication is not null)
      left join private.attendance_v2_statement_events i on i.statement_id=d.statement_id and i.stage='issue'
      where (d.organization_id,d.contract_id,d.period_start,d.period_end)=(p_org,p_contract,p_start,p_end)
        and private.payroll_statement_staff(d)=p_staff and private.payroll_statement_intact(d)
      window w as (order by f.recorded_at,d.statement_id)) entries;
  state:='held';
  if prior.statement_id is not null and not private.payroll_statement_intact(prior) then
    preview:='{"status":"held","reason":"history"}'::jsonb;
  elsif preview->>'status'='ready' then
    if prior.evidence_pin=preview->>'pin' then
      state:=case when history#>>'{0,publishedAt}' is null then 'finalized' else 'published' end;
      can_publish:=may_edit and state='finalized' and private.payroll_statement_delivery(prior) is not null;
    else
      select c.candidate_id into candidate from private.payroll_candidates c
        join private.attendance_v2_statement_events r on r.candidate_id=c.candidate_id and r.stage='review'
        where (c.organization_id,c.staff_id,c.contract_id,c.period_start,c.period_end,c.evidence_pin)
           =(p_org,p_staff,p_contract,p_start,p_end,preview->>'pin');
      state:=case when candidate is null then 'candidate' else 'reviewed' end;
    end if;
  end if;
  result:=jsonb_build_object('state',state,'history',history,'reason',preview->'reason',
    'detail',preview#>'{snapshot,detail}','actualStart',preview->'actualStart','actualEnd',preview->'actualEnd',
    'canManage',may_edit,'canPublish',can_publish,'canOpenWork',private.attendance_can(p_org,p_staff,'attendance'));
  if may_edit then
    select i.facts into facts from private.payroll_period_inputs i where i.input_id=(preview->>'previousInput')::uuid
      and i.basis_pin=preview->>'basisPin';
    result:=result||jsonb_build_object('pin',preview->'pin','basisPin',preview->'basisPin',
      'previousInput',preview->'previousInput','requests',preview->'requests','external',preview->'external','facts',facts);
  end if;
  if private.attendance_can(p_org,p_staff,'attendance') then
    result:=result||jsonb_build_object('dependency',preview->'dependency','checkDate',preview->'checkDate');
  end if;
  perform private.payroll_audit(p_org,'target.read',p_staff,gen_random_uuid());
  return result;
end $$;


-- For historical statements an enabled row once used for publication is
-- insufficient. The same grant, active visibility epoch and payee must still
-- match. The office lock serializes a read with a concurrent stop/resume.
-- A later release deliberately made without employee publication is a
-- disclosure barrier. A merely finalized successor is not.
create function private.payroll_legacy_publication(
  d private.attendance_v2_statements,t private.attendance_v2_statement_terms,
  r private.attendance_v2_statement_events,p_staff uuid)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare
  src private.attendance_v2_payroll_source_offers;
begin
  if d.staff_id is not null or r.publication is null or t.disclosure_actor is distinct from auth.uid()
    or (r.statement_id,r.stage,r.actor_id,t.organization_id,t.mandate_id)
       is distinct from (d.statement_id,'release'::text,t.actors[3],d.organization_id,d.mandate_id)
  then return false;end if;
  perform 1 from private.attendance_v2_office_controls where organization_id=d.organization_id for share;
  if not found then return false;end if;
  select * into src from private.attendance_v2_payroll_source_offers s
    where (s.offer_id,s.organization_id,s.employer_id,s.staff_id,s.contract_id)
      =(t.source_id,d.organization_id,d.employer_id,d.worker_id,d.contract_id);
  if not found then return false;end if;
  if private.attendance_v2_statement_visibility(t,src,d.period_start) is distinct from r.publication
    or not exists(select from private.attendance_v2_self_read_grants g where
      (g.organization_id,g.actor_id,g.grant_version,g.staff_id)=(d.organization_id,auth.uid(),t.disclosure_grant,p_staff)
      and g.revoked_at is null)
  then return false;end if;
  return not exists(
    with recursive later as (
      select n.statement_id from private.attendance_v2_statements n where n.prior_id=d.statement_id
      union all
      select n.statement_id from later l join private.attendance_v2_statements n on n.prior_id=l.statement_id
    )
    select from later l join private.attendance_v2_statement_events e using(statement_id)
    where e.stage='release' and e.publication is distinct from r.publication
  );
end $$;

-- Only the signed/published portion of each chain is visible to its payee.
-- In particular lag() must not use the amount of an unpublished correction.
-- A former employee never receives membership or manager privileges here.
create function public.read_payroll_statements(p_org uuid,p_month date,p_former boolean)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  payee uuid:=auth.uid();
  out_rows jsonb:='[]'::jsonb;
  office record;
  entries jsonb;
  legacy_former boolean;
begin
  if payee is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or current_setting('transaction_isolation')<>'read committed' or private.is_session_active_at_write() is not true
    or p_former is distinct from (p_org is null)
  then raise insufficient_privilege;end if;
  if not p_former then perform private.attendance_actor(p_org);end if;
  if p_month is not null and (p_month not between '1001-01-01' and '9998-12-01' or extract(day from p_month)<>1)
  then raise invalid_parameter_value;end if;
  for office in
    select distinct d.organization_id as org,private.payroll_statement_staff(d) as staff
    from private.attendance_v2_statements d
    join private.attendance_v2_statement_terms t using(mandate_id)
    join private.attendance_v2_statement_events r on r.statement_id=d.statement_id and r.stage='release'
    where (p_former or d.organization_id=p_org)
      and (p_month is null or (d.period_end>p_month and d.period_end<=(p_month+interval '1 month')::date))
      and (d.recipient_id=payee or (d.staff_id is null and t.disclosure_actor=payee and r.publication is not null))
    order by 1,2
  loop
    if office.staff is null then continue;end if;
    if p_former then
      -- A normal statement can be governed by a verified contract end
      -- even when no roster termination or legacy filing desk exists.
      legacy_former:=private.attendance_former(office.org,office.staff,payee);
    else
      perform 1 from public.staffs where id=office.staff and organization_id=p_org for share;
      if not found or private.attendance_can(p_org,office.staff,'own') is not true then continue;end if;
    end if;
    select jsonb_agg(jsonb_build_object('office',office_name,'id',id,'at',published,'revision',edition,'detail',detail,
      'previous',previous,'difference',(detail->>'gross')::bigint-previous_gross)
      order by end_date desc,published desc) into entries
    from (
      select o.name as office_name,d.statement_id id,r.recorded_at published,d.period_end as end_date,
        -- A later release keeps its actual revision even when intervening
        -- editions were private. Only released gross amounts enter lag().
        coalesce(d.revision,row_number() over w) as edition,d.snapshot->'detail' as detail,
        exists(select from private.attendance_v2_statements n join private.attendance_v2_statement_events f
          on n.statement_id=f.statement_id and f.stage='finalize' where n.prior_id=d.statement_id) as previous,
        lag((d.snapshot#>>'{detail,gross}')::bigint) over w previous_gross
      from private.attendance_v2_statements d
      join public.organizations o on o.id=d.organization_id and o.deleted_at is null
      join private.attendance_v2_statement_terms t using(mandate_id)
      join private.attendance_v2_statement_events r on r.statement_id=d.statement_id and r.stage='release'
      where d.organization_id=office.org and private.payroll_statement_staff(d)=office.staff
        and (p_month is null or (d.period_end>p_month and d.period_end<=(p_month+interval '1 month')::date))
        and case when d.staff_id is null then (not p_former or legacy_former)
            and private.payroll_legacy_publication(d,t,r,office.staff)
            and private.attendance_payee(office.org,office.staff,
              coalesce((d.snapshot->>'actualStart')::date,d.period_start),
              coalesce((d.snapshot->>'actualEnd')::date,d.period_end))=payee
          when d.recipient_id=payee and r.candidate_id=d.candidate_id then
            private.payroll_statement_delivery(d)=case when p_former then 'former' else 'own' end
          else false end
        and private.payroll_statement_intact(d)
      window w as (partition by d.employer_id,d.contract_id,d.period_start order by r.recorded_at,d.statement_id)
    ) released;
    if entries is not null then
      perform private.payroll_audit(office.org,case when p_former then 'former.read' else 'own.read' end,
        office.staff,gen_random_uuid());
      out_rows:=out_rows||entries;
    end if;
  end loop;
  if private.is_session_active_at_write() is not true then raise insufficient_privilege;end if;
  return out_rows;
end $$;

revoke all on function
  private.payroll_cycle(date,integer,text),private.payroll_due(date,timestamptz),private.payroll_schedule(uuid,uuid),
  private.payroll_month(uuid,uuid,date),private.payroll_bounds(uuid,uuid,date),
  private.payroll_manager(uuid,uuid),private.payroll_audit(uuid,text,uuid,uuid,jsonb),
  private.payroll_valid_policy(jsonb),private.payroll_line(text,text,text,bigint,text,date),
  private.payroll_segment(jsonb,jsonb,date,boolean,boolean,jsonb),
  private.payroll_calculation(date,date,bigint,jsonb,jsonb,jsonb),
  private.payroll_plan(uuid,uuid,uuid,date,date),private.payroll_projection(uuid,uuid,uuid,date,date,jsonb),
  private.payroll_store_candidate(uuid,uuid,uuid,date,date,jsonb),private.payroll_refresh(uuid,uuid,date,date,date),
  private.payroll_statement_staff(private.attendance_v2_statements),
  private.payroll_statement_intact(private.attendance_v2_statements),
  private.payroll_legacy_publication(private.attendance_v2_statements,private.attendance_v2_statement_terms,
    private.attendance_v2_statement_events,uuid),
  private.payroll_lock(uuid,uuid,uuid),private.payroll_periods(uuid,uuid,date)
from public,anon,authenticated,service_role,mcp_import;
revoke all on function
  public.save_payroll_terms(uuid,uuid,uuid,uuid,date,date,jsonb,text,uuid),
  public.save_payroll_materials(uuid,uuid,uuid,date,date,uuid,text,jsonb,uuid),
  public.apply_payroll_operation(uuid,uuid,uuid,date,date,text,text,uuid,uuid),
  public.download_payroll_statement(uuid,uuid,uuid,boolean,uuid,uuid),
  public.read_payroll_terms(uuid),public.read_payroll_register(uuid,date),
  public.read_payroll_target(uuid,uuid,uuid,date,date),public.read_payroll_statements(uuid,date,boolean)
from public,anon,authenticated,service_role,mcp_import;
grant execute on function
  public.save_payroll_terms(uuid,uuid,uuid,uuid,date,date,jsonb,text,uuid),
  public.save_payroll_materials(uuid,uuid,uuid,date,date,uuid,text,jsonb,uuid),
  public.apply_payroll_operation(uuid,uuid,uuid,date,date,text,text,uuid,uuid),
  public.download_payroll_statement(uuid,uuid,uuid,boolean,uuid,uuid),
  public.read_payroll_terms(uuid),public.read_payroll_register(uuid,date),
  public.read_payroll_target(uuid,uuid,uuid,date,date),public.read_payroll_statements(uuid,date,boolean)
to authenticated;

-- #306. Viewing a former employee's published statements and filing a
-- correction have different lifetimes. A normal, verified termination is
-- sufficient for a disclosure/inquiry receipt. No pay is inferred or edited.
create table private.payroll_former_windows (
  window_id uuid primary key default gen_random_uuid(),
  employment_version bigint not null references private.attendance_staff_settings,
  starts_on date,
  ends_before date,
  prior_id uuid unique references private.payroll_former_windows,
  recorded_by uuid not null,
  membership_id uuid not null,
  request_id uuid not null,
  recorded_at timestamptz not null default clock_timestamp(),
  unique(recorded_by,request_id),
  check ((starts_on is null and ends_before is null) or
    (starts_on is not null and ends_before is not null and starts_on<ends_before
      and isfinite(starts_on) and isfinite(ends_before)))
);
create unique index payroll_first_former_window on private.payroll_former_windows(employment_version)
  where prior_id is null;
create index payroll_current_former_window on private.payroll_former_windows(employment_version,recorded_at desc);
alter table private.payroll_former_windows enable row level security;
alter table private.payroll_former_windows force row level security;
revoke all on private.payroll_former_windows from public,anon,authenticated,service_role,mcp_import;
create trigger payroll_former_windows_immutable before update or delete or truncate on private.payroll_former_windows
  for each statement execute function private.attendance_v2_privilege_immutable();

-- Retain the legacy FK and original correction evidence for existing desks.
-- New receipts bind to an actual roster employment revision. A correction
-- additionally identifies the explicit window authorizing that request.
alter table private.attendance_v2_former_contacts
  alter column desk_id drop not null,
  drop constraint attendance_v2_former_contacts_check,
  add column employment_version bigint references private.attendance_staff_settings,
  add column target_day date,
  add column window_id uuid references private.payroll_former_windows,
  add column submitted_by uuid,
  add column request_id uuid,
  add constraint payroll_contact_evidence check (
    ((submitted_by is null)=(request_id is null)) and
    case when desk_id is not null then
      num_nonnulls(employment_version,window_id,target_day)=0 and ((purpose='correction')=(correction_version is not null))
    else
      submitted_by is not null and employment_version is not null and correction_version is null
      and ((purpose='correction')=(target_day is not null)) and ((purpose='correction')=(window_id is not null))
    end);
create unique index payroll_former_request on private.attendance_v2_former_contacts(submitted_by,request_id)
  where request_id is not null;
create unique index payroll_former_same_day on private.attendance_v2_former_contacts
  (employment_version,purpose,filed_on,target_day) nulls not distinct where employment_version is not null;

create function private.payroll_former_employment(p_desk uuid,p_user uuid,p_today date)
returns private.attendance_staff_settings language sql stable security invoker set search_path='' as $$
  select e.* from private.attendance_staff_settings e
  where e.employment_id=p_desk and e.recipient_id=p_user and e.ends_before<=p_today
    and not exists(select from private.attendance_staff_settings n
      where n.employment_id=e.employment_id and n.version>e.version)
    and not exists(select from private.attendance_employments(e.organization_id,e.staff_id) current_job
      where current_job.employment_id<>e.employment_id and (current_job.starts_on is null or current_job.starts_on<=p_today)
        and (current_job.ends_before is null or current_job.ends_before>e.ends_before))
    and private.attendance_payee(e.organization_id,e.staff_id,e.ends_before-1,e.ends_before)=p_user
$$;

-- Preserve explicit #509 grant validity, identity, incident, independent
-- extension and correction checks without consulting the obsolete office mode.
create function private.payroll_legacy_desk(p_desk uuid,p_now timestamptz)
returns private.attendance_v2_identity_former_grants
language sql volatile security invoker set search_path='' as $$
  with dt as (select (p_now at time zone 'Asia/Tokyo')::date as today)
  select g.* from private.attendance_v2_former_desks d
  join private.attendance_v2_identity_former_grants g on g.version=d.grant_version
  join private.attendance_v2_office_controls c on c.organization_id=g.organization_id and c.mode in ('formal','normal-stop')
  join public.organizations o on o.id=g.organization_id and o.deleted_at is null
  cross join dt
  where d.desk_id=p_desk and g.actor_id=auth.uid() and d.approved_by<>g.actor_id
    and d.authorized_from<=p_now and p_now<d.authorized_until
    and g.granted_at<=p_now and g.revoked_at is null and g.first_former_date<=dt.today and g.business_revoked_at<=p_now
    and not exists(select from private.attendance_v2_identity_former_grants n
      where n.replaces_version=g.version and n.granted_at<=p_now)
    and private.attendance_v2_identity_grant_actor_valid(g.employer_id,g.staff_id,g.actor_id,g.account_version,
      g.actor_authority_version,p_now,dt.today)
    and exists(select from private.attendance_v2_identity_live_revisions(g.employer_id,g.staff_id,p_now) e
      where e.kind='employment' and e.version=g.ended_employment_version and e.effective_until=g.first_former_date)
    and not exists(select from private.attendance_v2_identity_live_revisions(g.employer_id,g.staff_id,p_now) e
      where e.kind='employment' and e.effective_from<=dt.today and (e.effective_until is null or e.effective_until>dt.today))
    and not exists(select from private.attendance_v2_identity_incident_state(g.employer_id,g.staff_id,
      g.first_former_date-1,dt.today+1,p_now) i where i.blocked)
    and private.is_session_active_at_write()
$$;

create function private.payroll_former_settings(p_org uuid,p_staff uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  e private.attendance_staff_settings;
  win private.payroll_former_windows;
  receipts jsonb;
  today date:=(statement_timestamp() at time zone 'Asia/Tokyo')::date;
begin
  if private.attendance_can(p_org,null,'payroll_settings') is not true then return null;end if;
  select * into e from private.attendance_employments(p_org,p_staff)
    where ends_before<=today and recipient_id is not null order by ends_before desc limit 1;
  if not found or (private.payroll_former_employment(e.employment_id,e.recipient_id,today)).version is distinct from e.version
  then return null;end if;
  select * into win from private.payroll_former_windows w where w.employment_version=e.version
    and not exists(select from private.payroll_former_windows n where n.prior_id=w.window_id);
  select coalesce(jsonb_agg(jsonb_build_object('receipt',r.receipt_id,'purpose',r.purpose,
    'day',r.target_day,'filed',r.filed_on) order by r.filed_at desc),'[]'::jsonb)
  into receipts from private.attendance_v2_former_contacts r
    join private.attendance_staff_settings a on a.version=r.employment_version
    where a.employment_id=e.employment_id and a.recipient_id=e.recipient_id;
  return jsonb_build_object('employment',e.version,'previous',win.window_id,
    'from',win.starts_on,'until',win.ends_before,'receipts',receipts);
end $$;

create function public.save_payroll_former_window(p_org uuid,p_staff uuid,p_employment bigint,p_previous uuid,
 p_from date,p_until date,p_request uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  member_id uuid;
  e private.attendance_staff_settings;
  win private.payroll_former_windows;
  today date:=(clock_timestamp() at time zone 'Asia/Tokyo')::date;
  next_id uuid;
begin
  member_id:=private.payroll_manager(p_org,p_staff);
  if private.attendance_can(p_org,null,'payroll_settings') is not true then raise insufficient_privilege;end if;
  if private.attendance_enabled(p_org) is not true then return '{"status":"held","reason":"paused"}'::jsonb;end if;
  perform 1 from public.staffs where (organization_id,id)=(p_org,p_staff) for share;
  select * into e from private.attendance_staff_settings where (organization_id,staff_id,version)=(p_org,p_staff,p_employment);
  if not found or (private.payroll_former_employment(e.employment_id,e.recipient_id,today)).version is distinct from e.version
  then return '{"status":"held","reason":"stale"}'::jsonb;end if;
  if p_request is null or (p_from is null)<>(p_until is null) or p_until<=p_from or p_from<e.ends_before
    or p_until>'9999-01-01' then return '{"status":"held","reason":"invalid"}'::jsonb;end if;
  perform pg_advisory_xact_lock(hashtextextended('former:'||e.employment_id::text,0));
  select * into win from private.payroll_former_windows where (recorded_by,request_id)=(auth.uid(),p_request);
  if found then
    if (win.employment_version,win.prior_id,win.starts_on,win.ends_before)
      is distinct from (p_employment,p_previous,p_from,p_until)
    then return '{"status":"held","reason":"stale"}'::jsonb;end if;
    return jsonb_build_object('status','unchanged','id',win.window_id);
  end if;
  select * into win from private.payroll_former_windows w where w.employment_version=e.version
    and not exists(select from private.payroll_former_windows n where n.prior_id=w.window_id);
  if p_previous is distinct from win.window_id then return '{"status":"held","reason":"stale"}'::jsonb;end if;
  if win.window_id is not null and (win.starts_on,win.ends_before) is not distinct from (p_from,p_until)
  then return jsonb_build_object('status','unchanged','id',win.window_id);end if;
  if win.window_id is null and p_from is null then return '{"status":"held","reason":"invalid"}'::jsonb;end if;
  insert into private.payroll_former_windows(employment_version,starts_on,ends_before,prior_id,recorded_by,membership_id,request_id)
    values(e.version,p_from,p_until,p_previous,auth.uid(),member_id,p_request) returning window_id into next_id;
  perform private.payroll_audit(p_org,'former.window',next_id,p_request);
  if private.payroll_manager(p_org,p_staff)<>member_id or private.attendance_can(p_org,null,'payroll_settings') is not true
    or private.attendance_enabled(p_org) is not true then raise insufficient_privilege;end if;
  return jsonb_build_object('status','recorded','id',next_id);
exception when unique_violation then return '{"status":"held","reason":"stale"}'::jsonb;
end $$;


create function public.payroll_former_desk(p_desk uuid,p_action text,p_day date,p_request uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  actor uuid:=auth.uid();
  current_time_jst date:=(statement_timestamp() at time zone 'Asia/Tokyo')::date;
  worker private.attendance_staff_settings;
  legacy private.attendance_v2_identity_former_grants;
  window_for_filing private.payroll_former_windows;
  existing private.attendance_v2_former_contacts;
  org uuid;
  org_name text;
  can_file boolean;
  stopped boolean;
  legacy_mode text;
  legacy_days jsonb:='[]'::jsonb;
  token uuid;
  correction bigint;
  output jsonb;
  filed timestamptz;
begin
  if actor is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or current_setting('transaction_isolation')<>'read committed' or private.is_session_active_at_write() is not true
    or p_action is null or p_action not in ('list','view','disclosure','inquiry','correction')
    or (p_desk is null)<>(p_action='list') or (p_day is not null)<>(p_action='correction')
    or (p_request is null)<>(p_action in ('list','view')) or not isfinite(p_day)
  then return null;end if;
  if not exists(select from public.profiles p join auth.users u on p.id=u.id
    where p.id=actor and p.deleted_at is null and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=clock_timestamp())) then return null;end if;
  if p_action='list' then
    return (select coalesce(jsonb_agg(id order by id),'[]'::jsonb) from (
      select distinct e.employment_id id from private.attendance_staff_settings e
        join public.organizations o on o.id=e.organization_id and o.deleted_at is null
        where e.recipient_id=actor and e.ends_before<=current_time_jst
          and (private.payroll_former_employment(e.employment_id,actor,current_time_jst)).version=e.version
      union
      select d.desk_id from private.attendance_v2_former_desks d
        join private.attendance_v2_identity_former_grants g on d.grant_version=g.version
        where g.actor_id=actor and (private.payroll_legacy_desk(d.desk_id,clock_timestamp())).version=g.version
    ) desks);
  end if;
  worker:=private.payroll_former_employment(p_desk,actor,current_time_jst);
  legacy:=private.payroll_legacy_desk(p_desk,clock_timestamp());
  if (worker.version is null)=(legacy.version is null) then return null;end if;
  org:=coalesce(worker.organization_id,legacy.organization_id);
  select name into org_name from public.organizations where id=org and deleted_at is null for share;
  if not found then return null;end if;
  perform 1 from public.profiles p join auth.users u on p.id=u.id
    where p.id=actor and p.deleted_at is null and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=clock_timestamp()) for share of p,u;
  if not found then return null;end if;
  perform 1 from public.user_session_activity where user_id=actor and auth_session_id=auth.jwt()->>'session_id'
    and revoked_at is null for share;
  if not found then return null;end if;
  stopped:=private.attendance_enabled(org) is not true;
  if legacy.version is not null then
    select mode into legacy_mode from private.attendance_v2_office_controls where organization_id=org for share;
    if not found or legacy_mode not in ('formal','normal-stop') then return null;end if;
    stopped:=stopped or legacy_mode<>'formal';
  end if;
  if stopped and p_action<>'view' then return null;end if;
  if worker.version is not null then
    perform 1 from public.staffs where (organization_id,id)=(org,worker.staff_id) and deleted_at is null for share;
    if not found then return null;end if;
  else
    perform 1 from private.attendance_v2_identity_employers where employer_id=legacy.employer_id for no key update;
    perform 1 from private.attendance_v2_identity_staff where employer_id=legacy.employer_id and staff_id=legacy.staff_id for no key update;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('former:'||p_desk::text,0));
  filed:=clock_timestamp();
  if current_time_jst<>(filed at time zone 'Asia/Tokyo')::date or private.is_session_active_at_write() is not true
  then return null;end if;
  if worker.version is not null then
    if (private.payroll_former_employment(p_desk,actor,current_time_jst)).version is distinct from worker.version
    then return null;end if;
    select * into window_for_filing from private.payroll_former_windows f where f.employment_version=worker.version
      and f.starts_on<=current_time_jst and current_time_jst<f.ends_before
      and not exists(select from private.payroll_former_windows n where n.prior_id=f.window_id);
    can_file:=found;
  else
    if (private.payroll_legacy_desk(p_desk,filed)).version is distinct from legacy.version then return null;end if;
    can_file:=coalesce(current_time_jst>=legacy.correction_from and current_time_jst<legacy.correction_until,false);
  end if;
  if p_action='view' then
    if legacy.version is not null then
      legacy_days:=private.attendance_v2_former_statement(legacy,p_desk,current_time_jst);
    end if;
    output:=jsonb_build_object('statements',legacy_days,'office',org_name,'correctionOpen',can_file and not stopped);
    if worker.version is not null then
      output:=output||jsonb_build_object('lastDay',worker.ends_before+89);
    end if;
    if stopped then output:=output||'{"readOnly":true}'::jsonb;end if;
  else
    select * into existing from private.attendance_v2_former_contacts where (submitted_by,request_id)=(actor,p_request);
    if found and (existing.purpose<>p_action or existing.filed_on<>current_time_jst
      or existing.employment_version is distinct from worker.version
      or existing.desk_id is distinct from (case when legacy.version is not null then p_desk end)
      or (worker.version is not null and existing.target_day is distinct from p_day)
      or (existing.correction_version is not null and not exists(select from private.attendance_v2_identity_correction_requests r
        where r.version=existing.correction_version and r.target_from=p_day))) then return null;end if;
    if p_action='correction' then
      if not can_file then return null;end if;
      if worker.version is not null then
        if p_day>=worker.ends_before or p_day<worker.starts_on then return null;end if;
      else
        if p_day>=legacy.first_former_date then return null;end if;
        select version into correction from private.attendance_v2_identity_correction_requests r
          where r.grant_version=legacy.version and r.actor_id=actor and r.target_from=p_day and r.target_until=p_day+1
            and (r.submitted_at at time zone 'Asia/Tokyo')::date=current_time_jst order by r.version desc limit 1;
        if correction is null then
          insert into private.attendance_v2_identity_correction_requests(request_id,organization_id,employer_id,staff_id,
            actor_id,grant_version,target_from,target_until,request_basis_id)
            values(p_request,org,legacy.employer_id,legacy.staff_id,actor,legacy.version,p_day,p_day+1,legacy.correction_basis_id)
            returning version into correction;
        end if;
      end if;
    end if;
    if legacy.version is not null then
      select receipt_id into token from private.attendance_v2_former_contacts
       where desk_id=p_desk and purpose=p_action and filed_on=current_time_jst
         and correction_version is not distinct from correction;
    else
      select receipt_id into token from private.attendance_v2_former_contacts
       where employment_version=worker.version and purpose=p_action and filed_on=current_time_jst
         and target_day is not distinct from p_day;
    end if;
    if token is null then
      insert into private.attendance_v2_former_contacts(desk_id,purpose,filed_on,correction_version,filed_at,
        employment_version,target_day,window_id,submitted_by,request_id)
      values(case when legacy.version is not null then p_desk end,p_action,current_time_jst,correction,filed,
        worker.version,case when worker.version is not null then p_day end,
        case when p_action='correction' then window_for_filing.window_id end,actor,p_request)
      returning receipt_id into token;
    end if;
    output:=jsonb_build_object('receipt',token);
  end if;
  perform private.payroll_audit(org,'former.'||p_action,coalesce(token,p_desk),coalesce(p_request,gen_random_uuid()));
  if current_time_jst<>(clock_timestamp() at time zone 'Asia/Tokyo')::date
    or private.is_session_active_at_write() is not true
    or (p_action<>'view' and private.attendance_enabled(org) is not true)
    or (worker.version is not null and
      (private.payroll_former_employment(p_desk,actor,current_time_jst)).version is distinct from worker.version)
    or (legacy.version is not null and ((private.payroll_legacy_desk(p_desk,clock_timestamp())).version is distinct from legacy.version
      or (p_action='view' and private.attendance_v2_former_statement(legacy,p_desk,current_time_jst) is distinct from legacy_days)))
  then raise check_violation;end if;
  return output;
exception when check_violation or unique_violation or data_exception then return null;
end $$;

revoke all on function private.payroll_former_employment(uuid,uuid,date),private.payroll_legacy_desk(uuid,timestamptz),
 private.payroll_former_settings(uuid,uuid),public.save_payroll_former_window(uuid,uuid,bigint,uuid,date,date,uuid),
 public.payroll_former_desk(uuid,text,date,uuid)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.save_payroll_former_window(uuid,uuid,bigint,uuid,date,date,uuid),
 public.payroll_former_desk(uuid,text,date,uuid) to authenticated;
