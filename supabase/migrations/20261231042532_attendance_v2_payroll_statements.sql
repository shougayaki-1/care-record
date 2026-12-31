-- #301. No grants, approvals, payments or tenant settings are installed.
-- Contract-level protected custody, alongside #231/#360/#361. This is
-- an explicit employer mandate, never inferred from a simulation grant.
-- The independently confirmed master identifies the economic inventory.
-- Override neither a rate nor a quantity at statement preparation time.
create table private.attendance_v2_statement_terms (
  mandate_id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations,
  source_id uuid not null references private.attendance_v2_payroll_source_selections,
  master_id uuid not null references private.attendance_v2_payroll_item_master_selections,
  first_period_start date not null, first_period_end date not null,
  check(isfinite(first_period_start) and isfinite(first_period_end) and first_period_end=(first_period_start+interval '1 month')::date),
  setup_id uuid not null references private.attendance_v2_ordinary_payroll_setup_receipts,
  actors uuid[] not null check (array_ndims(actors)=1 and array_lower(actors,1)=1 and cardinality(actors)=5),
  policy_source uuid not null unique, independent_basis uuid not null unique,
  fingerprint text not null unique check (fingerprint~'^[0-9a-f]{64}$'),
  calculation text not null check(calculation in ('ordinary','multirate')),
  -- Whole hourly amounts from the approved policy, ordered ordinary
  -- overtime, >60h, holiday, night. No default monthly wage divisor.
  premium_basis_yen integer check(premium_basis_yen between 1 and 1000000),
  premium_rates integer[], premium_items uuid[],
  leave_policy text not null check(leave_policy in ('included-monthly','item','hold')),
  paid_leave_item uuid, paid_leave_hourly_yen integer check(paid_leave_hourly_yen between 1 and 1000000),
  -- Independent, scope-specific disclosure authorization is optional.
  disclosure_basis uuid unique, disclosure_actor uuid, disclosure_grant bigint,
  valid_until timestamptz not null check(isfinite(valid_until)),
  recorded_at timestamptz not null default clock_timestamp(),
  supersedes uuid unique references private.attendance_v2_statement_terms,
  check (policy_source<>independent_basis and mandate_id is distinct from supersedes),
  check (num_nonnulls(disclosure_basis,disclosure_actor,disclosure_grant) in (0,3)
    and (disclosure_basis is null or disclosure_basis not in (policy_source,independent_basis))),
  check (case when calculation='multirate' then
     premium_basis_yen is not null and premium_rates is not null and premium_items is not null
     and array_ndims(premium_rates)=1 and cardinality(premium_rates)=4 and array_lower(premium_rates,1)=1
     and array_ndims(premium_items)=1 and cardinality(premium_items)=4 and array_lower(premium_items,1)=1
     and array_position(premium_rates,null) is null and 0<=all(premium_rates) and 10000000>=all(premium_rates)
    else num_nonnulls(premium_basis_yen,premium_rates,premium_items)=0 and leave_policy<>'included-monthly' end),
  check (num_nonnulls(paid_leave_item,paid_leave_hourly_yen)=case when leave_policy='item' then 2 else 0 end)
);
create unique index attendance_v2_statement_terms_root on private.attendance_v2_statement_terms(source_id,master_id)
 where supersedes is null;

-- The complete input pins, native line versions and original fractions stay
-- private. Each superseding draft is a separate immutable record.
create table private.attendance_v2_statements (
  statement_id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations,
  employer_id uuid not null, contract_id uuid not null, worker_id uuid not null,
  period_start date not null, period_end date not null check(period_start<period_end),
  mandate_id uuid not null references private.attendance_v2_statement_terms,
  close_case_id uuid not null references private.attendance_v2_month_close_artifacts(case_id),
  snapshot jsonb not null check(jsonb_typeof(snapshot)='object'),
  evidence_pin text not null check(evidence_pin~'^[a-f0-9]{64}$'),
  review_id uuid not null unique default gen_random_uuid(),
  final_id uuid not null unique default gen_random_uuid(),
  release_id uuid not null unique default gen_random_uuid(),
  prior_id uuid unique references private.attendance_v2_statements,
  created_at timestamptz not null default clock_timestamp(),
  unique(employer_id,contract_id,period_start,evidence_pin)
);
create unique index attendance_v2_statements_root on private.attendance_v2_statements(employer_id,contract_id,period_start)
 where prior_id is null;
create index attendance_v2_statements_worker on private.attendance_v2_statements(organization_id,worker_id,period_start);
create table private.attendance_v2_statement_events (
  event_id uuid primary key default gen_random_uuid(),
  statement_id uuid not null references private.attendance_v2_statements,
  stage text not null check(stage in ('prepare','review','finalize','release','issue','retrieve')),
  actor_id uuid not null, person_id uuid not null, grant_version bigint not null,
  request_id uuid not null, action_pin text not null check(action_pin~'^[a-f0-9]{64}$'),
  output_pin text check(output_pin~'^[a-f0-9]{64}$'),
  publication uuid references private.attendance_v2_own_payroll_visibility(basis_id),
  recorded_at timestamptz not null default clock_timestamp(),
  check((stage in ('issue','retrieve'))=(output_pin is not null)),
  check(publication is null or stage='release'), unique(actor_id,request_id)
);
create unique index attendance_v2_statement_once on private.attendance_v2_statement_events(statement_id,stage)
 where stage<>'retrieve';
do $$
declare t text;
begin
 foreach t in array array['attendance_v2_statement_terms','attendance_v2_statements','attendance_v2_statement_events'] loop
   execute format('alter table private.%I enable row level security',t);
   execute format('alter table private.%I force row level security',t);
   execute format('revoke all on private.%I from public,anon,authenticated,service_role,mcp_import',t);
   execute format('create trigger immutable_statement before update or delete or truncate on private.%I
     for each statement execute function private.attendance_v2_privilege_immutable()',t);
 end loop;
end $$;

-- A policy applies to one previously selected contract/master. Revocation
-- or replacement is an append with a new independent basis. An expired
-- successor cannot reactivate the previous permission.
create function private.attendance_v2_check_statement_terms()
returns trigger language plpgsql security invoker set search_path='' as $$
declare s private.attendance_v2_payroll_source_offers%rowtype;
begin
 select * into strict s from private.attendance_v2_payroll_source_offers
   where offer_id=new.source_id and organization_id=new.organization_id and source_kind='internal';
 perform 1 from private.attendance_v2_identity_employers where employer_id=s.employer_id for update;
 if not found or (select count(distinct x) from unnest(new.actors) x)<>5
  or not exists(select 1 from private.attendance_v2_payroll_item_master_offers m
   join private.attendance_v2_ordinary_payroll_setup_receipts d on d.decision_id=new.setup_id
   where (m.offer_id,m.organization_id,m.employer_id,m.office_id,m.staff_id,m.contract_id,m.mode_version,m.binding_version,m.payroll_version)=
     (new.master_id,s.organization_id,s.employer_id,s.office_id,s.staff_id,s.contract_id,s.mode_version,s.binding_version,s.payroll_version)
    and greatest(s.effective_from,m.effective_from)<=new.first_period_start
    and least(s.effective_until,m.effective_until)>=new.first_period_end
    and (d.organization_id,d.binding_version,d.payroll_version)=(s.organization_id,s.binding_version,s.payroll_version))
  or (new.supersedes is not null and not exists(select from private.attendance_v2_statement_terms t
     where (t.mandate_id,t.organization_id,t.source_id,t.master_id)=(new.supersedes,s.organization_id,new.source_id,new.master_id)))
  or exists(select from private.attendance_v2_statement_terms t where
    array[t.independent_basis,t.policy_source,t.disclosure_basis]&&array[new.independent_basis,new.policy_source,new.disclosure_basis])
 then raise check_violation;end if;
 new.recorded_at:=clock_timestamp();
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
  values(s.organization_id,auth.uid(),'attendance_v2.statement.policy','attendance_v2_statement_terms',new.mandate_id::text,'success');
 return new;
end $$;
create trigger check_terms before insert on private.attendance_v2_statement_terms
 for each row execute function private.attendance_v2_check_statement_terms();
revoke all on function private.attendance_v2_check_statement_terms() from public,anon,authenticated,service_role,mcp_import;

-- Share the exclusion point with the older verification admissions. The
-- reverse check at preparation is made under the same employer row lock.
create function private.attendance_v2_statement_overlap()
returns trigger language plpgsql security invoker set search_path='' as $$
declare contract uuid; employer uuid; starts date; ends date; incoming jsonb:=to_jsonb(new);
begin
 if tg_table_name='attendance_v2_payroll_source_selections' then
   select o.employer_id,o.contract_id,o.effective_from,o.effective_until into strict employer,contract,starts,ends
     from private.attendance_v2_payroll_source_offers o where o.offer_id=(incoming->>'selection_id')::uuid;
 else
   employer:=(incoming->>'employer_id')::uuid; starts:=(incoming->>'period_start')::date;
   if tg_table_name in ('attendance_v2_ordinary_payroll_cases','attendance_v2_ordinary_payroll_offers') then
     select entity_id into contract from private.attendance_v2_identity_revisions
       where version=(incoming->>'payroll_version')::bigint and kind='payroll' and employer_id=employer;
     ends:=(starts+interval '1 month')::date;
   else contract:=(incoming->>'contract_id')::uuid;ends:=(incoming->>'period_end')::date;end if;
 end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=employer for update;
 if exists(select from private.attendance_v2_statements s
   where (s.employer_id,s.contract_id)=(employer,contract)
    and s.period_start<ends and starts<s.period_end) then raise check_violation;end if;
 return new;
end $$;
revoke all on function private.attendance_v2_statement_overlap() from public,anon,authenticated,service_role,mcp_import;
do $$
declare t text;
begin
 foreach t in array array['ordinary_payroll_cases','ordinary_payroll_offers','payroll_verifications','external_payroll_results','payroll_source_selections'] loop
   execute format('create trigger check_statement_overlap before insert on private.%I
     for each row execute function private.attendance_v2_statement_overlap()','attendance_v2_'||t);
 end loop;
end $$;

-- Reconcile selected lines at the existing exact 1/(3600*10^18)-yen
-- precision. A monthly premium must match the approved contract rate
-- and the verified seconds in the correct category, even when supplied.
create function private.attendance_v2_statement_lines(
 t private.attendance_v2_statement_terms, seconds jsonb, gross jsonb, master jsonb, leave_seconds bigint)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
 scale constant numeric:=3600000000000000000000;
 total numeric:=0; costs numeric:=0; exact numeric; factor numeric; line jsonb; lines jsonb:='[]'::jsonb;
 premium numeric[]:=array[0,0,0,0]::numeric[]; paid numeric:=0;
 categories int[]:=array[(seconds->>'dailySeconds')::int+(seconds->>'additionalWeeklySeconds')::int-(seconds->>'over60Seconds')::int,
  (seconds->>'over60Seconds')::int,(seconds->>'holidaySeconds')::int,(seconds->>'nightSeconds')::int];
 minimum int[]:=array[12500,15000,13500,2500]; pos int; monthly boolean:=false; item uuid;
begin
 if t.calculation is distinct from 'multirate' or gross->>'status' is distinct from 'candidate'
   or gross->'formalPayroll' is distinct from 'false'::jsonb or gross->>'finalYen' is null
   or gross->>'roundingMode' is distinct from master#>>'{rounding,amountMode}'
   or t.premium_basis_yen is null or cardinality(t.premium_rates) is distinct from 4 or array_position(t.premium_rates,null) is not null
   or cardinality(t.premium_items) is distinct from 4
   or array_position(categories,null) is not null or 0>any(categories) or leave_seconds is null or leave_seconds<0
   or (select count(distinct id) from unnest(t.premium_items) id)<>num_nonnulls(variadic t.premium_items)
   or exists(select from jsonb_array_elements(master->'items') x where
     (x->>'kind'='base-pay' and x->>'basisTreatment' is distinct from 'include')
     or (x->>'kind'='statutory-premium' and x->>'basisTreatment' is distinct from 'exclude'))
   or exists(select from jsonb_array_elements(gross->'lines') x where x->>'unit' in ('visit','shift')
       and x->>'selected'='true' group by x->>'itemId',x->>'sourceRef' having count(*)>1)
 then return null;end if;
 for line in select value from jsonb_array_elements(gross->'lines') where value->>'selected'='true' loop
   item:=(line->>'itemId')::uuid;
   factor:=(line#>>'{exactYen,denominator}')::numeric;
   if factor is null or factor<=0 or mod(scale,factor)<>0 then return null;end if;
   exact:=(line#>>'{exactYen,numerator}')::numeric*div(scale,factor);
   if exact is null or exact<0 then return null;end if;
   if line->>'kind'='expense' then costs:=costs+exact;else total:=total+exact;end if;
   if line->>'kind'='base-pay' and line->>'unit'='month' and line->>'quantity'='1' then monthly:=true;end if;
   pos:=array_position(t.premium_items,item);
   if (line->>'kind'='statutory-premium') is distinct from (pos is not null) then return null;end if;
   if pos is not null then premium[pos]:=premium[pos]+exact;end if;
   if item=t.paid_leave_item then
     if line->>'kind'<>'allowance' then return null;end if;
     paid:=paid+exact;
   end if;
   lines:=lines||jsonb_build_object('label',line->'label','kind',line->'kind','units',trunc(exact)::text,
     'day',line->'date','unit',line->'unit','quantity',line->'quantity','rate',line->'rateYen',
     'supplied',line->>'sourceKind'='supplied');
 end loop;
 if (t.leave_policy='included-monthly' and not monthly) or (t.leave_policy='hold' and leave_seconds>0)
   or (t.leave_policy='item' and paid<>leave_seconds::numeric*t.paid_leave_hourly_yen*1000000000000000000)
   or private.attendance_v2_multirate_exact(total) is distinct from gross->'exactGross'
   or private.attendance_v2_multirate_exact(costs) is distinct from gross->'exactExpenses'
   or (gross->>'finalYen')::numeric is distinct from div(total,scale)+(case
      when mod(total,scale)=0 then 0 when gross->>'roundingMode'='confirmed-final-yen-ceiling' then 1 end)
 then return null;end if;
 -- The native interval guard requires an hourly base to cover every
 -- worked second, so only the additional rate applies in that case.
 if not exists(select from jsonb_array_elements(gross->'lines') x where x->>'kind'='base-pay' and x->>'unit'<>'hour')
   then minimum:=array[2500,5000,3500,2500];end if;
 -- An amount supplied for one premium cannot credit another category.
 for k in 1..4 loop
   if (categories[k]>0 and (t.premium_items[k] is null or
      t.premium_rates[k]::numeric*10000<t.premium_basis_yen::numeric*minimum[k]))
     or premium[k]<>categories[k]::numeric*t.premium_rates[k]*1000000000000000000 then return null;end if;
 end loop;
 return lines;
exception when data_exception then return null;
end $$;
revoke all on function private.attendance_v2_statement_lines(private.attendance_v2_statement_terms,jsonb,jsonb,jsonb,bigint)
 from public,anon,authenticated,service_role,mcp_import;

create function private.attendance_v2_statement_hourly(
 t private.attendance_v2_statement_terms, evidence jsonb, money jsonb, amount jsonb, leave_seconds bigint)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
 scale constant numeric:=3600000000000000000000; factor constant numeric:=100000000000000;
 lines jsonb; labels text[]:=array['時間外割増','月60時間超割増','法定休日割増','深夜割増'];
 categories int[]:=array[(amount->>'dailySeconds')::int+(amount->>'additionalWeeklySeconds')::int-(amount->>'over60Seconds')::int,
   (amount->>'over60Seconds')::int,(amount->>'holidaySeconds')::int,(amount->>'nightSeconds')::int];
 i int:=0; item jsonb; paid numeric; allowance_ids uuid[];
begin
 if amount is null or money is null or t.calculation<>'ordinary' or leave_seconds is null
   or (t.leave_policy='hold' and leave_seconds>0) then return null;end if;
 lines:=jsonb_build_array(jsonb_build_object('label','基本給','kind','base-pay','unit','hour','quantity',amount->'workedSeconds',
   'rate',money->'hourlyYen','units',((amount->>'baseUnits')::numeric*factor)::text,'supplied',false,'day',null));
 for k in 1..4 loop
   if categories[k]>0 then
     lines:=lines||jsonb_build_object('label',labels[k],'kind','statutory-premium','unit','hour','quantity',categories[k],
      'rate',null,'units',((amount->'statutory'->(k-1)->>'proposedUnits')::numeric*factor)::text,'supplied',false,'day',null);
   end if;
 end loop;
 -- Preserve the order used by verification_archived_money. Labels are
 -- display text and must not identify a pay item.
 select array_agg((x.v->>'itemId')::uuid order by x.i) into allowance_ids
 from jsonb_array_elements(evidence#>'{packet,values}') with ordinality x(v,i)
 join jsonb_array_elements(evidence#>'{basis,master,items}') m(v)
   on m.v->'itemId'=x.v->'itemId' and m.v->>'kind'='allowance';
 if coalesce(cardinality(allowance_ids),0)<>jsonb_array_length(money->'allowances') then return null;end if;
 for item in select a.v from jsonb_array_elements(money->'allowances') with ordinality a(v,n) order by n loop
   if amount->'selected'->i='true'::jsonb then
     lines:=lines||jsonb_build_object('label',item->'label','kind','allowance','unit','fixed','quantity',null,'rate',null,
       'units',((item->>'amountYen')::numeric*scale)::text,'supplied',true,'day',null);
     if allowance_ids[i+1]=t.paid_leave_item then
       if paid is not null or item->>'creditCategory' is not null then return null;end if;
       paid:=(item->>'amountYen')::numeric;
     end if;
   end if;
   i:=i+1;
 end loop;
 if t.leave_policy='item' and coalesce(paid,0)*3600 is distinct from leave_seconds::numeric*t.paid_leave_hourly_yen then return null;end if;
 for item in select value from jsonb_array_elements(money->'expenses') loop
   lines:=lines||jsonb_build_object('label',item->'label','kind','expense','unit','fixed','quantity',null,'rate',null,
     'units',((item->>'amountYen')::numeric*scale)::text,'supplied',true,'day',null);
 end loop;
 return lines;
end $$;
revoke all on function private.attendance_v2_statement_hourly(private.attendance_v2_statement_terms,jsonb,jsonb,jsonb,bigint)
 from public,anon,authenticated,service_role,mcp_import;

-- Paid leave never becomes worked time. A credited allowance is already
-- present in the signed inventory, so check its value instead of adding it.
create function private.attendance_v2_statement_leave(s private.attendance_v2_payroll_source_offers,d1 date,d2 date)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare d date:=d1; entry jsonb; pins jsonb:='[]'::jsonb; seconds bigint:=0;
begin
 if d1 is null or d2-d1 not between 1 and 31 or d2 is null then return null;end if;
 while d<d2 loop
  entry:=private.attendance_v2_leave_seconds(s.organization_id,s.employer_id,s.staff_id,d);
  if entry->>'payrollSeconds' is null or (entry->>'payrollSeconds')::int not between 0 and 86400
    or (entry->>'source' is not null and (entry->>'payrollVersion')::bigint is distinct from s.payroll_version)
    or ((entry->>'payrollSeconds')::int>0 and entry->>'source' is null) then return null;end if;
  if entry->>'source' is not null then
    pins:=pins||jsonb_build_array(jsonb_build_array(d,entry));
    seconds:=seconds+(entry->>'payrollSeconds')::int;
  end if;
  d:=d+1;
 end loop;
 return jsonb_build_object('seconds',seconds,'days',pins);
end $$;
revoke all on function private.attendance_v2_statement_leave(private.attendance_v2_payroll_source_offers,date,date)
 from public,anon,authenticated,service_role,mcp_import;

-- Bind the sealed assignment, the payroll contract and the separate
-- setup grants. No use of the caller's organization role as a substitute.
create function private.attendance_v2_statement_scope(t private.attendance_v2_statement_terms)
returns private.attendance_v2_ordinary_payroll_cases language sql stable security invoker set search_path='' as $$
 select jsonb_populate_record(null::private.attendance_v2_ordinary_payroll_cases,jsonb_build_object(
   'organization_id',s.organization_id,'employer_id',s.employer_id,'office_id',s.office_id,'staff_id',s.staff_id,
   'binding_version',s.binding_version,'payroll_version',s.payroll_version,'mode_version',s.mode_version,
   'rate_version',r.rate_version,'period_start',d.scope_from,'period_end',d.scope_until))
 from private.attendance_v2_payroll_source_offers s
 join private.attendance_v2_ordinary_payroll_setup_receipts r on (r.organization_id,r.binding_version,r.payroll_version)
   =(s.organization_id,s.binding_version,s.payroll_version)
 join private.attendance_v2_ordinary_payroll_setup_cases d on d.decision_id=r.decision_id
 where (s.organization_id,s.offer_id,r.decision_id)=(t.organization_id,t.source_id,t.setup_id)
   and (d.organization_id,d.employer_id,d.office_id,d.staff_id,d.mode_version)
     =(s.organization_id,s.employer_id,s.office_id,s.staff_id,s.mode_version)
   and not exists(select from private.attendance_v2_statement_terms n where n.supersedes=t.mandate_id)
$$;

create function private.attendance_v2_statement_dependencies(
 s private.attendance_v2_payroll_source_offers, frame jsonb)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare d1 date:=(frame->>'periodStart')::date;d2 date:=(frame->>'periodEndExclusive')::date;
 first_date date:=(to_timestamp((frame#>>'{window,startSecond}')::bigint) at time zone 'Asia/Tokyo')::date;
 last_date date:=(to_timestamp((frame#>>'{window,endSecond}')::bigint) at time zone 'Asia/Tokyo')::date;
 times jsonb;pay jsonb;leave_info jsonb;
begin
 times:=private.attendance_v2_dependency_snapshot(s.organization_id,s.employer_id,s.office_id,s.staff_id,first_date,last_date,'time');
 pay:=private.attendance_v2_dependency_snapshot(s.organization_id,s.employer_id,s.office_id,s.staff_id,d1,d2,'payroll');
 leave_info:=private.attendance_v2_statement_leave(s,d1,d2);
 if leave_info is null or times->>'status' is distinct from 'observed' or pay->>'status' is distinct from 'observed'
   or (times->>'modeVersion',pay->>'modeVersion') is distinct from (s.mode_version::text,s.mode_version::text)
 then return null;end if;
 return jsonb_build_object('time',times->'pin','payroll',pay->'pin','leave',leave_info);
end $$;

create function private.attendance_v2_statement_snapshot(
 t private.attendance_v2_statement_terms,s private.attendance_v2_payroll_source_offers,ctx jsonb,parties jsonb)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 d1 date:=(ctx->>'periodStart')::date;d2 date:=(ctx->>'periodEndExclusive')::date;
 cid uuid:=(ctx->>'caseId')::uuid;time_frame jsonb;frame jsonb;candidate jsonb;source jsonb;master jsonb;
 deps jsonb;amount jsonb;lines jsonb;value_id uuid;evidence jsonb;leave_seconds bigint;gross jsonb;
 offer private.attendance_v2_multirate_offers;rule text;value_proof text;observed jsonb;
begin
 source:=private.resolve_attendance_v2_payroll_contract_source(s.organization_id,s.employer_id,s.office_id,s.staff_id,
   s.binding_version,s.payroll_version,s.contract_id,d1,d2,t.source_id);
 master:=private.resolve_attendance_v2_payroll_item_master(s.organization_id,s.employer_id,s.office_id,s.staff_id,
   s.binding_version,s.payroll_version,s.contract_id,d1,d2,t.master_id);
 if source->>'sourceKind' is distinct from 'internal' or master is null
   or private.attendance_v2_ordinary_rounding_projection(master,'internal') is null then return null;end if;
 rule:=master#>>'{rounding,amountMode}';
 if t.calculation='ordinary' then
   -- #650 observes the complete time frame twice, on either side of
   -- monetary resolution. Use that exact, already rechecked frame. Detect
   -- any committed dependency racing this call, even in a boundary week.
   -- The broad guard is transient. Only native exact ranges are stored.
   observed:=private.attendance_v2_dependency_snapshot(s.organization_id,s.employer_id,s.office_id,s.staff_id,d1-37,d2+34,'payroll');
   if observed->>'status' is distinct from 'observed' then return null;end if;
   candidate:=public.read_attendance_v2_ordinary_payroll_candidate_case(s.organization_id,cid);
   if candidate->>'status' is distinct from 'ready' then return null;end if;
   frame:=candidate->'frame';
 else
   time_frame:=private.attendance_v2_ordinary_calculation_frame(s.organization_id,cid);
   if time_frame->>'status' is distinct from 'ready' then return null;end if;
   frame:=time_frame->'frame';
 end if;
 if frame->'sealVersion' is distinct from ctx->'sealVersion'
   or (frame->'caseId',frame->'periodStart',frame->'periodEndExclusive') is distinct from
     (ctx->'caseId',ctx->'periodStart',ctx->'periodEndExclusive') then return null;end if;
 deps:=private.attendance_v2_statement_dependencies(s,frame);
 if deps is null then return null;end if;
 leave_seconds:=(deps#>>'{leave,seconds}')::bigint;
 if t.calculation='ordinary' then
   evidence:=private.resolve_attendance_v2_payroll_ordinary_value(s.organization_id,s.employer_id,s.office_id,s.staff_id,
     s.binding_version,s.payroll_version,s.contract_id,d1,d2,null);
   if (evidence#>'{basis,source}',evidence#>'{basis,master}',evidence->'closeCaseId',evidence->'closeResultVersion')
     is distinct from (source,master,ctx->'caseId',ctx->'sealVersion')
    or private.attendance_v2_verification_archived_money(evidence) is distinct from candidate->'money'
   then return null;end if;
   value_id:=(evidence->>'valueVersion')::uuid;
   value_proof:=private.attendance_v2_month_close_hash(evidence);
   amount:=private.attendance_v2_verify_payroll_amount(frame,candidate->'money');
   lines:=private.attendance_v2_statement_hourly(t,evidence,candidate->'money',amount,leave_seconds);
 else
   -- Require the two real signed material decisions plus native claim,
   -- interval and assignment verification. Never post a comparison amount.
   candidate:=public.read_attendance_v2_multirate_candidate(s.organization_id,cid);
   if candidate->>'status' is distinct from 'ready' or candidate->'closeVersion' is distinct from ctx->'sealVersion'
     or candidate->'formalPayroll' is distinct from 'false'::jsonb then return null;end if;
   select x.* into strict offer from private.attendance_v2_multirate_offers x
    join private.attendance_v2_multirate_confirmations c using(offer_id)
    where (x.organization_id,x.close_case_id,x.source_selection_id,x.master_selection_id,x.contract_id)=
      (s.organization_id,cid,t.source_id,t.master_id,s.contract_id)
      and not exists(select 1 from private.attendance_v2_multirate_withdrawals w where w.offer_id=x.offer_id)
      and not exists(select 1 from private.attendance_v2_multirate_offers y
       join private.attendance_v2_multirate_confirmations z using(offer_id) where y.previous_id=x.offer_id);
   evidence:=private.attendance_v2_multirate_basis(offer,clock_timestamp());
   value_id:=offer.offer_id;value_proof:=offer.basis_pin;
   gross:=evidence->'gross';
   if private.attendance_v2_month_close_hash(evidence) is distinct from value_proof
     or (evidence->'source',evidence->'master') is distinct from (source,master)
     or private.attendance_v2_multirate_public_gross((gross-'lines')||jsonb_build_object('lines',
        private.attendance_v2_multirate_frame_lines(gross,frame,d1,d2))) is distinct from candidate->'candidate'
     or private.attendance_v2_ordinary_calculation_frame(s.organization_id,cid) is distinct from time_frame then return null;end if;
   amount:=private.attendance_v2_verify_payroll_seconds(frame);
   lines:=private.attendance_v2_statement_lines(t,amount,gross,master,leave_seconds);
   amount:=amount||jsonb_build_object('grossYen',(gross->>'finalYen')::bigint);
 end if;
 if value_id is null or value_proof is null or amount is null or lines is null or jsonb_array_length(lines) not between 1 and 256
   or (amount->>'grossYen')::bigint not between 0 and 9007199254740991
   or (observed is not null and private.attendance_v2_dependency_snapshot(s.organization_id,s.employer_id,s.office_id,s.staff_id,d1-37,d2+34,'payroll') is distinct from observed)
   or private.attendance_v2_statement_dependencies(s,frame) is distinct from deps
 then return null;end if;
 return jsonb_build_object('mandate',t.mandate_id,'participants',parties,'dependencies',deps,
   'frame',frame-'framePin','value',jsonb_build_object('version',value_id,'basis',value_proof,
     'closeResultVersion',frame->'sealVersion','source',t.source_id,'master',t.master_id),
   'amount',amount,'template','ordinary-calculation-nonpayment-v2','lineage',jsonb_build_object('kind','initial'),
   'detail',jsonb_build_object('calculation',t.calculation,'start',d1,'end',d2,'seal',frame->'sealVersion','worked',amount->'workedSeconds',
     'leave',leave_seconds,'gross',amount->'grossYen','rounding',rule,'lines',lines,
     'daily',amount->'dailySeconds','weekly',amount->'additionalWeeklySeconds','over60',amount->'over60Seconds'));
end $$;
revoke all on function private.attendance_v2_statement_scope(private.attendance_v2_statement_terms),
 private.attendance_v2_statement_dependencies(private.attendance_v2_payroll_source_offers,jsonb),
 private.attendance_v2_statement_snapshot(private.attendance_v2_statement_terms,private.attendance_v2_payroll_source_offers,jsonb,jsonb)
 from public,anon,authenticated,service_role,mcp_import;

create function private.attendance_v2_statement_visibility(
 t private.attendance_v2_statement_terms,s private.attendance_v2_payroll_source_offers,d date)
returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare employee uuid;person record;active uuid;at_time timestamptz:=clock_timestamp();
begin
 if t.disclosure_basis is null or t.disclosure_actor=any(t.actors) then return null;end if;
 select case when enabled then basis_id end into active from private.attendance_v2_own_payroll_visibility
  where organization_id=t.organization_id order by version desc limit 1;
 if active is null then return null;end if;
 select g.staff_id into strict employee from private.attendance_v2_self_read_grants g
  join public.staffs r on (r.organization_id,r.id,r.user_id)=(g.organization_id,g.staff_id,g.actor_id)
  join public.organization_members m on (m.id,m.user_id,m.organization_id)=(g.membership_id,g.actor_id,g.organization_id)
  join auth.users u on u.id=g.actor_id
  where (g.organization_id,g.actor_id,g.grant_version)=(t.organization_id,t.disclosure_actor,t.disclosure_grant)
   and g.revoked_at is null and r.deleted_at is null and r.archived_at is null and u.deleted_at is null
   and (u.banned_until is null or u.banned_until<=at_time) for share of g,m,r,u;
 select * into strict person from private.attendance_v2_actual_source_person_day(t.organization_id,employee,t.disclosure_actor,d,at_time);
 if (person.employer_id,person.worker_id) is distinct from (s.employer_id,s.staff_id)
  or not exists(select from private.attendance_v2_privilege_bindings b where b.version=s.binding_version
    and (b.assignment_version,b.employment_version)=
      ((person.version_pins->>'assignment')::bigint,(person.version_pins->>'employment')::bigint))
 then return null;end if;
 return active;
exception when no_data_found or too_many_rows or data_exception then return null;
end $$;
revoke all on function private.attendance_v2_statement_visibility(private.attendance_v2_statement_terms,
 private.attendance_v2_payroll_source_offers,date) from public,anon,authenticated,service_role,mcp_import;

create function private.attendance_v2_statement_context(p_org uuid,p_case uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 t private.attendance_v2_statement_terms;s private.attendance_v2_payroll_source_offers;
 c private.attendance_v2_ordinary_payroll_cases;doc private.attendance_v2_statements;
 ctx jsonb;parties jsonb;actor jsonb;pos int;period_from date;period_until date;
 snap jsonb;digest text;deadline timestamptz;step uuid;proof boolean;activation uuid;
 previous_events uuid[];issued text;output jsonb;view_pin text;action text;next_no int;progress text;
 steps constant text[]:=array['review','finalize','release','issue','retrieve'];
begin
 ctx:=private.attendance_v2_ordinary_payroll_candidate_context(p_org,p_case);
 if ctx is null then return null;end if;
 period_from:=(ctx->>'periodStart')::date;period_until:=(ctx->>'periodEndExclusive')::date;
 if p_write then
   perform 1 from private.attendance_v2_identity_employers where employer_id=(ctx->>'employerId')::uuid for update nowait;
   if not found then return null;end if;
 end if;
 select x.* into strict t from private.attendance_v2_statement_terms x
  join private.attendance_v2_payroll_source_offers v on v.offer_id=x.source_id
  join private.attendance_v2_payroll_item_master_offers m on m.offer_id=x.master_id
  where (x.organization_id,v.organization_id,v.employer_id,v.office_id,v.staff_id,v.contract_id,v.binding_version,v.payroll_version)=
    (p_org,p_org,(ctx->>'employerId')::uuid,(ctx->>'officeId')::uuid,(ctx->>'staffId')::uuid,
       (ctx->>'contractId')::uuid,(ctx->>'bindingVersion')::bigint,(ctx->>'payrollVersion')::bigint)
   and x.first_period_start<=period_from and extract(day from x.first_period_start)=1
   and x.first_period_end=(x.first_period_start+interval '1 month')::date
   and auth.uid()=any(x.actors) and v.source_kind='internal' and x.recorded_at<=clock_timestamp() and x.valid_until>clock_timestamp()
   and v.effective_from<=period_from and v.effective_until>=period_until
   and m.effective_from<=period_from and m.effective_until>=period_until
   and not exists(select from private.attendance_v2_statement_terms n where n.supersedes=x.mandate_id)
   and not exists(select from private.attendance_v2_payroll_source_selections a where a.replaces_selection_id=v.offer_id)
   and not exists(select from private.attendance_v2_payroll_item_master_selections a where a.replaces_selection_id=m.offer_id);
 select * into strict s from private.attendance_v2_payroll_source_offers where offer_id=t.source_id;
 c:=private.attendance_v2_statement_scope(t);
 if c.organization_id is null or period_from<c.period_start or period_until>c.period_end
   or private.attendance_v2_external_payroll_reserved(s.employer_id,s.contract_id,period_from,period_until,null)
   or exists(select from private.attendance_v2_payroll_verifications v where (v.employer_id,v.contract_id)=(s.employer_id,s.contract_id)
      and v.period_start<period_until and period_from<v.period_end and (
       exists(select from private.attendance_v2_payroll_verification_events e where e.verification_id=v.verification_id and e.stage='finalize')
       or (v.expires_at>clock_timestamp() and not exists(select from private.attendance_v2_payroll_verification_materials w
        where w.verification_id=v.verification_id and w.purpose='withdrawal'))))
   or exists(select from private.attendance_v2_ordinary_payroll_cases x
     join private.attendance_v2_identity_revisions i on i.version=x.payroll_version and i.kind='payroll'
     where (i.employer_id,i.entity_id)=(s.employer_id,s.contract_id) and x.period_start<period_until and period_from<x.period_end)
   or exists(select from private.attendance_v2_ordinary_payroll_offers x
      where (x.employer_id,x.payroll_version,x.period_start)=(s.employer_id,s.payroll_version,period_from)
        and x.expires_at>clock_timestamp() and not exists(select from private.attendance_v2_ordinary_payroll_offer_withdrawals w where w.offer_id=x.offer_id))
 then return null;end if;
 parties:=private.attendance_v2_verification_parties(c,t.actors,clock_timestamp());
 pos:=array_position(t.actors,auth.uid());actor:=parties->(pos-1);
 if pos is null or actor->'grant' is null
  or private.attendance_v2_ordinary_payroll_use(c,actor->>'operation') is distinct from actor->'grant'
  or (pos<=3 and private.attendance_v2_ordinary_payroll_use(c,'payroll-view-simulation') is distinct from actor->'view')
 then return null;end if;
 snap:=private.attendance_v2_statement_snapshot(t,s,ctx,parties);
 if snap is null or private.attendance_v2_verification_export_summary(snap) is null then return null;end if;
 digest:=private.attendance_v2_month_close_hash(snap);
 select d.* into doc from private.attendance_v2_statements d where
   (d.employer_id,d.contract_id,d.period_start)=(s.employer_id,s.contract_id,period_from)
   and not exists(select from private.attendance_v2_statements n where n.prior_id=d.statement_id);
 if doc.statement_id is not null and (doc.worker_id,doc.organization_id,doc.period_end)
    is distinct from (s.staff_id,p_org,period_until) then return null;end if;
 if doc.statement_id is null or doc.evidence_pin<>digest then
   -- Changes invalidate even an amount-preserving review. A finalized
   -- period must enter the independent reopen/difference procedure.
   if pos<>1 or exists(select from private.attendance_v2_statement_events e
        where e.statement_id=doc.statement_id and e.stage='finalize') then return null;end if;
   action:='prepare';progress:='pending';
 else
   if doc.snapshot is distinct from snap then return null;end if;
   select array_agg(e.event_id order by array_position(steps,e.stage)) into previous_events
     from private.attendance_v2_statement_events e where e.statement_id=doc.statement_id and e.stage not in ('retrieve','prepare');
   next_no:=coalesce(cardinality(previous_events),0)+1;
   action:=steps[pos];
   progress:=case when next_no=pos then 'pending' when next_no>pos then 'completed' else 'waiting' end;
   if action='release' and progress='pending' then activation:=private.attendance_v2_statement_visibility(t,s,period_from);end if;
   if pos>=4 and progress='pending' then
     output:=private.attendance_v2_verification_output(snap,previous_events[2]);
     if output is null then return null;end if;
     if pos=5 then
       select output_pin into strict issued from private.attendance_v2_statement_events where event_id=previous_events[4];
       if issued is distinct from output->>'pin' then return null;end if;
     end if;
   end if;
   if pos<=3 and progress='pending' then step:=(array[doc.review_id,doc.final_id,doc.release_id])[pos];end if;
 end if;
 proof:=step is not null;
 deadline:=least((ctx->>'expiresAt')::timestamptz,t.valid_until);
 view_pin:=private.attendance_v2_month_close_hash(jsonb_build_array(p_org,p_case,auth.uid(),auth.jwt()->>'session_id',ctx->'proof',
   action,doc.statement_id,previous_events,digest,progress,activation,issued,step));
 if p_write then perform private.attendance_v2_dependency_lock(p_org);end if;
 if deadline<=clock_timestamp() or private.attendance_v2_statement_dependencies(s,snap->'frame') is distinct from snap->'dependencies'
   or private.attendance_v2_verification_parties(c,t.actors,clock_timestamp()) is distinct from parties
   or private.attendance_v2_ordinary_payroll_candidate_context(p_org,p_case) is distinct from ctx
 then return null;end if;
 return jsonb_build_object('snapshot',snap,'evidence',digest,'employee',s.staff_id,'employer',s.employer_id,
  'contract',s.contract_id,'mandate',t.mandate_id,'actor',actor->'grant','id',doc.statement_id,
  'publication',activation,'output',output,
  'view',jsonb_build_object('caseId',p_case,'stage',action,'progress',progress,'deadline',deadline,
   'worker',ctx->'workerLabel','pin',view_pin,'detail',snap->'detail','outputPin',issued,
   'decisionId',case when proof then doc.statement_id end,'reviewId',step,'publish',activation is not null,
   'canReauthenticateWithPassword',proof and public.current_user_has_password(),
   'summary',private.attendance_v2_verification_export_summary(snap)));
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected or lock_not_available
 then return null;
end $$;
revoke all on function private.attendance_v2_statement_context(uuid,uuid,boolean)
 from public,anon,authenticated,service_role,mcp_import;

create function public.read_attendance_v2_statement(p_org uuid,p_case uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare ctx jsonb;
begin
 if auth.uid() is null then return null;end if;
 ctx:=private.attendance_v2_statement_context(p_org,p_case,false);
 if ctx is null then return null;end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(p_org,auth.uid(),'attendance_v2.statement.read','attendance_v2_month_close',p_case::text,'success');
 return ctx->'view';
end $$;

create function public.apply_attendance_v2_statement(
 p_org uuid,p_case uuid,p_stage text,p_pin text,p_request uuid,p_token text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 ctx jsonb;card jsonb;after_write jsonb;id uuid;event uuid;
 held constant jsonb:='{"status":"held"}'::jsonb;
begin
 if p_request is null or p_stage is null or p_stage not in ('prepare','review','finalize','release','issue','retrieve')
   or p_pin is null or p_pin!~'^[a-f0-9]{64}$' or auth.uid() is null
   or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true
   or p_token is null or not pg_try_advisory_xact_lock(hashtextextended('statement:'||auth.uid()::text||':'||p_request::text,0))
 then return held;end if;
 ctx:=private.attendance_v2_statement_context(p_org,p_case,true);card:=ctx->'view';id:=(ctx->>'id')::uuid;
 if (card->>'stage',card->>'progress',card->>'pin') is distinct from (p_stage,'pending',p_pin) then return held;end if;
 if p_stage in ('review','finalize','release') then
   if card->'canReauthenticateWithPassword' is distinct from 'true'::jsonb or p_token!~'^[A-Za-z0-9_-]{43}$'
     or private.consume_attendance_v2_bound_reauth('attendance_v2_privilege_decision',p_org,id,null::bigint,
       (card->>'reviewId')::uuid,p_token) is not true then raise check_violation;end if;
 elsif p_token<>'' then return held;end if;
 if p_stage='prepare' then
   insert into private.attendance_v2_statements(organization_id,employer_id,contract_id,worker_id,period_start,period_end,
     mandate_id,close_case_id,snapshot,evidence_pin,prior_id)
   values(p_org,(ctx->>'employer')::uuid,(ctx->>'contract')::uuid,(ctx->>'employee')::uuid,
     (card#>>'{detail,start}')::date,(card#>>'{detail,end}')::date,(ctx->>'mandate')::uuid,p_case,
     ctx->'snapshot',ctx->>'evidence',id) returning statement_id into id;
 end if;
 insert into private.attendance_v2_statement_events(statement_id,stage,actor_id,person_id,grant_version,request_id,
   action_pin,output_pin,publication)
 values(id,p_stage,auth.uid(),(ctx#>>'{actor,personId}')::uuid,(ctx#>>'{actor,grantVersion}')::bigint,p_request,
   p_pin,ctx#>>'{output,pin}',(ctx->>'publication')::uuid) returning event_id into event;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
 values(p_org,auth.uid(),'attendance_v2.statement.'||p_stage,'attendance_v2_statement',id::text,
  auth.jwt()->>'session_id',p_request::text,'success',jsonb_build_object('eventId',event,'published',card->'publish'));
 after_write:=private.attendance_v2_statement_context(p_org,p_case,false);
 if after_write->>'id' is distinct from id::text or after_write->'actor' is distinct from ctx->'actor'
   or after_write->'snapshot' is distinct from ctx->'snapshot' or clock_timestamp()>=(card->>'deadline')::timestamptz
   or after_write#>>'{view,progress}' is distinct from (case when p_stage in ('prepare','retrieve') then 'pending' else 'completed' end)
 then raise check_violation;end if;
 if p_stage='retrieve' then
   if after_write->'output' is distinct from ctx->'output' or after_write->'view' is distinct from card
   then raise check_violation;end if;
   return jsonb_build_object('status','retrieved','caseId',p_case,'actionPin',p_pin,'document',ctx#>'{output,document}');
 end if;
 return jsonb_build_object('status','recorded','stage',p_stage,'published',card->'publish');
exception when data_exception or no_data_found or too_many_rows or integrity_constraint_violation or
 serialization_failure or deadlock_detected or lock_not_available then return held;
end $$;
revoke all on function public.read_attendance_v2_statement(uuid,uuid),
 public.apply_attendance_v2_statement(uuid,uuid,text,text,uuid,text) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_statement(uuid,uuid),
 public.apply_attendance_v2_statement(uuid,uuid,text,text,uuid,text) to authenticated;

-- Self read has its own authorization. Never impersonate a payroll actor
-- or return a private snapshot, references, other people's records or fees
-- beyond those explicitly released. A stop/resume tombstones old releases.
create function public.read_attendance_v2_own_statement(
 p_org uuid,p_mode bigint,p_grant bigint,p_month date default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 emp uuid;person record;doc private.attendance_v2_statements;t private.attendance_v2_statement_terms;
 s private.attendance_v2_payroll_source_offers;published uuid;offer private.attendance_v2_multirate_offers;
 approved jsonb;v uuid;parties jsonb;ts timestamptz:=clock_timestamp();entry boolean:=p_month is null;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
  or current_setting('transaction_isolation')<>'read committed' or extract(day from p_month)<>1
  or private.attendance_v2_privilege_session_at(ts) is not true then return null;end if;
 emp:=private.attendance_v2_actual_source_self_pin(p_org,p_mode,p_grant,ts);
 if emp is null then return null;end if;
 if p_month is null then
   select max(x.period_start) into p_month
   from private.attendance_v2_statements x
   join private.attendance_v2_statement_terms y using(mandate_id)
   join private.attendance_v2_statement_events e using(statement_id)
   where (x.organization_id,y.disclosure_actor,y.disclosure_grant,e.stage)=(p_org,auth.uid(),p_grant,'release')
     and e.publication is not null;
   if p_month is null then return null;end if;
 end if;
 select * into strict person from private.attendance_v2_actual_source_person_day(p_org,emp,auth.uid(),p_month,ts);
 perform 1 from private.attendance_v2_identity_employers where employer_id=person.employer_id for share;
 if not found or private.attendance_v2_privilege_lock_session() is not true then return null;end if;
 perform 1 from public.profiles p join private.attendance_v2_office_controls x on x.organization_id=p.last_organization_id
  where p.id=auth.uid() and p.deleted_at is null and p.last_organization_id=p_org
   and x.state_version=p_mode and x.mode='formal' for share of p,x;
 if not found then return null;end if;
 select d.* into strict doc from private.attendance_v2_statements d
  where (d.organization_id,d.employer_id,d.worker_id,d.period_start)=(p_org,person.employer_id,person.worker_id,p_month)
   and not exists(select 1 from private.attendance_v2_statements n where n.prior_id=d.statement_id)
   and exists(select from private.attendance_v2_statement_events e where e.statement_id=d.statement_id and e.stage='finalize');
 select * into strict t from private.attendance_v2_statement_terms where mandate_id=doc.mandate_id
  and (organization_id,disclosure_actor,disclosure_grant)=(p_org,auth.uid(),p_grant) and valid_until>clock_timestamp();
 select * into strict s from private.attendance_v2_payroll_source_offers where offer_id=t.source_id
  and (organization_id,employer_id,staff_id,contract_id,mode_version)=(p_org,doc.employer_id,doc.worker_id,doc.contract_id,p_mode);
 select e.publication into strict published from private.attendance_v2_statement_events e
  where e.statement_id=doc.statement_id and e.stage='release' and e.actor_id=t.actors[3] and e.publication is not null;
 if published is distinct from private.attendance_v2_statement_visibility(t,s,p_month)
   or private.attendance_v2_month_close_hash(doc.snapshot) is distinct from doc.evidence_pin
   or not exists(select from private.attendance_v2_close_heads h where
     (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.active_result_version,h.state)
       =(p_org,doc.worker_id,'attendance',doc.period_start,doc.period_end,(doc.snapshot#>>'{frame,sealVersion}')::bigint,'finalized'))
 then return null;end if;
 if entry then
   return jsonb_build_object('start',doc.period_start,'calculation',t.calculation);
 end if;
 v:=(doc.snapshot#>>'{value,version}')::uuid;
 if t.calculation='ordinary' then
   approved:=private.resolve_attendance_v2_payroll_ordinary_value(p_org,s.employer_id,s.office_id,s.staff_id,
     s.binding_version,s.payroll_version,s.contract_id,doc.period_start,doc.period_end,v);
 else
   select * into strict offer from private.attendance_v2_multirate_offers o
    where (o.offer_id,o.organization_id,o.source_selection_id,o.master_selection_id,o.close_case_id)
       =(v,p_org,t.source_id,t.master_id,doc.close_case_id)
      and not exists(select from private.attendance_v2_multirate_withdrawals w where w.offer_id=v)
      and not exists(select from private.attendance_v2_multirate_offers n join private.attendance_v2_multirate_confirmations q using(offer_id)
       where n.previous_id=v);
   if (private.attendance_v2_multirate_grant(offer,offer.proposer_grant,'payroll-ordinary-value-propose',clock_timestamp())).version
       is distinct from offer.proposer_grant
     or (private.attendance_v2_multirate_grant(offer,offer.confirmer_grant,'payroll-ordinary-value-confirm',clock_timestamp())).version
       is distinct from offer.confirmer_grant then return null;end if;
   approved:=private.attendance_v2_multirate_basis(offer,clock_timestamp());
 end if;
 if approved is null or private.attendance_v2_month_close_hash(approved) is distinct from doc.snapshot#>>'{value,basis}'
 then return null;end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,outcome)
 values(p_org,auth.uid(),'attendance_v2.statement.self','attendance_v2_statement',doc.statement_id::text,auth.jwt()->>'session_id','success');
 parties:=private.attendance_v2_verification_parties(private.attendance_v2_statement_scope(t),t.actors,clock_timestamp());
 if parties is null or parties is distinct from doc.snapshot->'participants'
   or private.attendance_v2_statement_dependencies(s,doc.snapshot->'frame') is distinct from doc.snapshot->'dependencies'
   or private.attendance_v2_actual_source_self_pin(p_org,p_mode,p_grant,clock_timestamp()) is distinct from emp
   or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true or clock_timestamp()>=t.valid_until
 then raise check_violation;end if;
 return doc.snapshot->'detail';
exception when data_exception or no_data_found or too_many_rows or integrity_constraint_violation
 or serialization_failure or deadlock_detected or lock_not_available then return null;
end $$;
revoke all on function public.read_attendance_v2_own_statement(uuid,bigint,bigint,date)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_own_statement(uuid,bigint,bigint,date) to authenticated;

-- An eligibility probe is not an approval and discloses neither amounts
-- nor an internal identifier. Resolve the full case again at the destination.
create function public.probe_attendance_v2_statement(p_org uuid,p_case uuid)
returns boolean language plpgsql volatile security definer set search_path='' as $$
declare ctx jsonb;t private.attendance_v2_statement_terms;c private.attendance_v2_ordinary_payroll_cases;parties jsonb;pos integer;
begin
 if auth.uid() is null then return false;end if;
 ctx:=private.attendance_v2_ordinary_payroll_candidate_context(p_org,p_case);
 if ctx is null then return false;end if;
 select x.* into strict t from private.attendance_v2_statement_terms x
   join private.attendance_v2_payroll_source_offers s on s.offer_id=x.source_id
   join private.attendance_v2_payroll_item_master_offers m on m.offer_id=x.master_id
   where x.organization_id=p_org and auth.uid()=any(x.actors) and x.valid_until>clock_timestamp()
    and s.binding_version=(ctx->>'bindingVersion')::bigint and s.contract_id=(ctx->>'contractId')::uuid
    and greatest(s.effective_from,m.effective_from,x.first_period_start)<=(ctx->>'periodStart')::date
    and least(s.effective_until,m.effective_until)>=(ctx->>'periodEndExclusive')::date
    and not exists(select from private.attendance_v2_statement_terms n where n.supersedes=x.mandate_id)
    and not exists(select from private.attendance_v2_payroll_source_selections n where n.replaces_selection_id=s.offer_id)
    and not exists(select from private.attendance_v2_payroll_item_master_selections n where n.replaces_selection_id=m.offer_id);
 c:=private.attendance_v2_statement_scope(t);
 parties:=private.attendance_v2_verification_parties(c,t.actors,clock_timestamp());
 pos:=array_position(t.actors,auth.uid())-1;
 return parties is not null and (private.attendance_v2_ordinary_payroll_use(c,parties->pos->>'operation')=parties->pos->'grant') is true
   and clock_timestamp()<(ctx->>'expiresAt')::timestamptz and private.attendance_v2_privilege_session_at(clock_timestamp());
exception when no_data_found or too_many_rows or serialization_failure or data_exception or deadlock_detected then return false;
end $$;
revoke all on function public.probe_attendance_v2_statement(uuid,uuid) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.probe_attendance_v2_statement(uuid,uuid) to authenticated;

-- #231's existing operator selects an independently attested contract
-- once. These offers are private custody just like the underlying master,
-- never a way for an operator to create evidence, rates, or grants.
create table private.attendance_v2_statement_offers (
 like private.attendance_v2_statement_terms including defaults including constraints,
 review_id uuid not null unique default gen_random_uuid(),
 primary key(mandate_id), unique(fingerprint), unique(policy_source), unique(independent_basis), unique(disclosure_basis),
 check(review_id<>mandate_id),
 foreign key(source_id) references private.attendance_v2_payroll_source_selections,
 foreign key(master_id) references private.attendance_v2_payroll_item_master_selections,
 foreign key(setup_id) references private.attendance_v2_ordinary_payroll_setup_receipts,
 foreign key(supersedes) references private.attendance_v2_statement_terms
);
create index attendance_v2_statement_offer_org on private.attendance_v2_statement_offers(organization_id,setup_id);
alter table private.attendance_v2_statement_offers enable row level security;
alter table private.attendance_v2_statement_offers force row level security;
revoke all on private.attendance_v2_statement_offers from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_statement before update or delete or truncate on private.attendance_v2_statement_offers
 for each statement execute function private.attendance_v2_privilege_immutable();

create function private.attendance_v2_statement_offer(p_org uuid,p_id uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 o private.attendance_v2_statement_offers;t private.attendance_v2_statement_terms;d private.attendance_v2_ordinary_payroll_setup_cases;
 c private.attendance_v2_ordinary_payroll_cases;persons jsonb;recipient_labels jsonb;master jsonb;source jsonb;accepted boolean;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
  or current_setting('transaction_isolation')<>'read committed' or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true
 then return null;end if;
 select x.* into strict o from private.attendance_v2_statement_offers x
   join private.attendance_v2_ordinary_payroll_setup_cases y on (y.decision_id,y.organization_id)=(x.setup_id,x.organization_id)
   where (x.organization_id,x.mandate_id,y.operator_id)=(p_org,p_id,auth.uid()) and x.valid_until>clock_timestamp();
 select * into strict d from private.attendance_v2_ordinary_payroll_setup_cases where decision_id=o.setup_id;
 if private.attendance_v2_payroll_setup_state(p_org,o.setup_id,false,p_write)->>'status' is distinct from 'applied'
  or (o.disclosure_actor is not null and o.disclosure_actor::text is distinct from d.participants#>>'{subject,actorId}')
  or d.scope_from>o.first_period_start or d.scope_until<o.first_period_end
  or (o.supersedes is not null and not exists(select from private.attendance_v2_statement_terms a
     where (a.mandate_id,a.organization_id,a.source_id,a.master_id)=(o.supersedes,p_org,o.source_id,o.master_id)))
  or exists(select from private.attendance_v2_statement_terms a
     where (a.source_id,a.master_id)=(o.source_id,o.master_id) and a.mandate_id<>p_id
       and a.supersedes is not distinct from o.supersedes)
 then return null;end if;
 t:=jsonb_populate_record(null::private.attendance_v2_statement_terms,to_jsonb(o));
 c:=private.attendance_v2_statement_scope(t);
 if c.organization_id is null then return null;end if;
 source:=private.resolve_attendance_v2_payroll_contract_source(p_org,c.employer_id,c.office_id,c.staff_id,
   c.binding_version,c.payroll_version,(select contract_id from private.attendance_v2_payroll_source_offers where offer_id=o.source_id),
   o.first_period_start,o.first_period_end,o.source_id);
 if source->>'sourceKind' is distinct from 'internal' then return null;end if;
 master:=private.resolve_attendance_v2_payroll_item_master(p_org,c.employer_id,c.office_id,c.staff_id,
   c.binding_version,c.payroll_version,(source->>'contractId')::uuid,o.first_period_start,o.first_period_end,o.master_id);
 if master is null or private.attendance_v2_ordinary_rounding_projection(master,'internal') is null then return null;end if;
 if o.paid_leave_item is not null and not exists(select from jsonb_array_elements(master->'items') x
   where (x->>'itemId',x->>'kind')=(o.paid_leave_item::text,'allowance')) then return null;end if;
 if exists(select from unnest(o.premium_items) item where item is not null and not exists(
  select from jsonb_array_elements(master->'items') x where (x->>'itemId',x->>'kind')=(item::text,'statutory-premium')))
  or (select count(distinct a) from unnest(o.premium_items) a)<>coalesce(num_nonnulls(variadic o.premium_items),0)
 then return null;end if;
 persons:=private.attendance_v2_verification_parties(c,o.actors,clock_timestamp());
 if persons is null then return null;end if;
 select jsonb_agg(g->'label' order by a.n) into recipient_labels from unnest(o.actors) with ordinality a(id,n)
  join jsonb_array_elements(d.participants->'grants') g
   on (g->>'actorId',g->>'operation')=(a.id::text,persons->(a.n::integer-1)->>'operation');
 select exists(select from private.attendance_v2_statement_terms where mandate_id=p_id) into accepted;
 if jsonb_array_length(recipient_labels) is distinct from 5 or clock_timestamp()>=o.valid_until
  or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true
  or private.attendance_v2_payroll_setup_state(p_org,o.setup_id,false,false)->>'status' is distinct from 'applied'
 then return null;end if;
 return jsonb_build_object('id',p_id,'reviewId',o.review_id,'mode',d.mode_version,'accepted',accepted,
   'start',o.first_period_start,'end',o.first_period_end,'worker',d.participants#>'{subject,label}','office',d.office_label,
   'actors',recipient_labels,'leave',o.leave_policy,'leaveRate',o.paid_leave_hourly_yen,
   'basis',o.premium_basis_yen,'rates',o.premium_rates,'calculation',o.calculation,
   'rounding',master#>>'{rounding,amountMode}','disclosure',o.disclosure_actor is not null,
   'expiresAt',o.valid_until,'canReauthenticateWithPassword',public.current_user_has_password(),
   'pin',private.attendance_v2_month_close_hash(jsonb_build_array(o,source,master,persons,auth.uid(),auth.jwt()->>'session_id')));
exception when no_data_found or too_many_rows or serialization_failure or data_exception or deadlock_detected or lock_not_available
 then return null;
end $$;
revoke all on function private.attendance_v2_statement_offer(uuid,uuid,boolean)
 from public,anon,authenticated,service_role,mcp_import;

create function public.list_attendance_v2_statement_offers(p_org uuid,p_probe boolean)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare item uuid;card jsonb;rows jsonb:='[]'::jsonb;
begin
 if auth.uid() is null or p_probe is null then return null;end if;
 for item in select x.mandate_id from private.attendance_v2_statement_offers x
   join private.attendance_v2_ordinary_payroll_setup_cases d on (d.decision_id,d.organization_id)=(x.setup_id,x.organization_id)
   where (x.organization_id,d.operator_id)=(p_org,auth.uid()) and x.valid_until>clock_timestamp()
    and not exists(select from private.attendance_v2_statement_terms a where a.supersedes=x.mandate_id)
   order by x.first_period_start desc,x.mandate_id loop
  card:=private.attendance_v2_statement_offer(p_org,item,false);
  if card is null then continue;end if;
  if p_probe then return 'true'::jsonb;end if;
  rows:=rows||jsonb_build_array(card);
  if jsonb_array_length(rows)>100 then return null;end if;
 end loop;
 if p_probe or jsonb_array_length(rows)=0 then return null;end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(p_org,auth.uid(),'attendance_v2.statement.settings','attendance_v2_statement_offers',p_org::text,'success');
 if private.attendance_v2_privilege_session_at(clock_timestamp()) is not true then raise check_violation;end if;
 return rows;
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end $$;

create function public.apply_attendance_v2_statement_offer(p_org uuid,p_id uuid,p_pin text,p_token text)
returns boolean language plpgsql volatile security definer set search_path='' as $$
declare card jsonb;updated jsonb;
begin
 if auth.uid() is null or p_id is null or p_pin is null or p_token is null or p_pin!~'^[a-f0-9]{64}$'
   or p_token!~'^[A-Za-z0-9_-]{43}$' then return false;end if;
 card:=private.attendance_v2_statement_offer(p_org,p_id,true);
 if (card->>'pin',card->>'accepted',card->>'canReauthenticateWithPassword') is distinct from (p_pin,'false'::text,'true'::text)
   or not private.consume_attendance_v2_ordinary_payroll_setup_reauth(p_org,p_id,
    (card->>'mode')::bigint,(card->>'reviewId')::uuid,p_token)
 then return false;end if;
 insert into private.attendance_v2_statement_terms
   select (jsonb_populate_record(null::private.attendance_v2_statement_terms,to_jsonb(o))).*
    from private.attendance_v2_statement_offers o where (o.organization_id,o.mandate_id)=(p_org,p_id);
 updated:=private.attendance_v2_statement_offer(p_org,p_id,false);
 if updated is distinct from card||'{"accepted":true}'::jsonb then raise check_violation;end if;
 return true;
exception when integrity_constraint_violation or serialization_failure or deadlock_detected or data_exception then return false;
end $$;
revoke all on function public.list_attendance_v2_statement_offers(uuid,boolean),
 public.apply_attendance_v2_statement_offer(uuid,uuid,text,text) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.list_attendance_v2_statement_offers(uuid,boolean),
 public.apply_attendance_v2_statement_offer(uuid,uuid,text,text) to authenticated;

-- Forward #510's single kernel, preserving its entire window and original
-- attendance seal check. Only the returned counters are bounded to the
-- half-open intersection. Weekly and premium counters continue accruing
-- before the first payable day. Never prorate a monetary component.
create function private.attendance_v2_statement_period_seconds(p_frame jsonb,p_from date,p_until date)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  rules jsonb:=p_frame->'rule'; cal jsonb:=p_frame->'calendar';
  start_day date:=(p_frame->>'periodStart')::date; end_day date:=(p_frame->>'periodEndExclusive')::date;
  week_start integer:=(rules->>'weekStartsOn')::integer;
  week_limit integer:=(rules->>'weeklyLimitSeconds')::integer;
  month_start integer:=(rules->'monthlyOvertimePeriod'->>'startDay')::integer;
  first_day date; last_day date; work_day date; midnight bigint;
  actual jsonb; other_job jsonb; holiday jsonb; duty jsonb; part jsonb; adjustment jsonb;
  statutory boolean; current_month boolean; from_sec integer; to_sec integer; next_start integer;
  day_used integer; week_used integer:=0; month_used integer:=0;
  duration integer; eligible integer; extra integer; ot integer; at_night integer;
  sealed integer:=0; worked integer:=0; daily integer:=0; additional integer:=0; night integer:=0;
  on_holiday integer:=0; over_sixty integer:=0; ot_night integer:=0; holiday_night integer:=0;
begin
  if not coalesce(p_from>=start_day and p_from<p_until and p_until<=end_day and start_day is not null and extract(day from start_day)=1
    and end_day=(start_day+interval '1 month')::date
    and rules->>'regime'='ordinary' and rules->'dailyLimitSeconds'='28800'::jsonb
    and week_start between 0 and 6 and week_limit in (144000,158400) and month_start between 1 and 28
    and rules->'nightWindow'='{"startSecond":79200,"endSecond":18000}'::jsonb
    and cal->>'state'='approved' and cal->'scope'->>'ruleRevision'=rules->>'ruleVersion'
    and jsonb_typeof(cal->'adjustments')='array',false) then return null; end if;
  -- Reconstruct the complete accrual window, independent of the display
  -- month. Weekly carry-in precedes the monthly threshold calculation.
  first_day:=case when month_start=1 then start_day else (start_day-interval '1 month')::date+month_start-1 end;
  last_day:=end_day+month_start-1;
  first_day:=first_day-((extract(dow from first_day)::integer-week_start+7)%7);
  last_day:=last_day+((week_start-extract(dow from last_day)::integer+7)%7);
  if not coalesce(last_day-first_day between 28 and 80
    and (p_frame->'window'->>'startSecond')::bigint=extract(epoch from first_day::timestamp at time zone 'Asia/Tokyo')::bigint
    and (p_frame->'window'->>'endSecond')::bigint=extract(epoch from last_day::timestamp at time zone 'Asia/Tokyo')::bigint
    and jsonb_array_length(p_frame->'actualDays')=last_day-first_day
    and jsonb_array_length(p_frame->'externalDays')=last_day-first_day
    and jsonb_array_length(cal->'days')=last_day-first_day,false) then return null; end if;

  for pos in 0..(last_day-first_day-1) loop
    work_day:=first_day+pos;
    midnight:=extract(epoch from work_day::timestamp at time zone 'Asia/Tokyo')::bigint;
    if pos%7=0 then week_used:=0; end if;
    if extract(day from work_day)=month_start then month_used:=0; end if;
    current_month:=work_day>=p_from and work_day<p_until;
    actual:=p_frame->'actualDays'->pos;
    other_job:=p_frame->'externalDays'->pos;
    holiday:=cal->'days'->pos;
    if actual->'workDate' is distinct from to_jsonb(work_day)
      or other_job->'workDate' is distinct from to_jsonb(work_day)
      or other_job->>'kind' is distinct from 'no-external-work'
      or holiday->'dateJst' is distinct from to_jsonb(work_day)
      or jsonb_typeof(holiday->'statutoryHoliday') is distinct from 'boolean'
    then return null; end if;
    statutory:=(holiday->>'statutoryHoliday')::boolean;
    -- The native calendar provider has already checked the original and
    -- replacement versions. A later compensatory rest never moves H.
    select a.v into adjustment from jsonb_array_elements(cal->'adjustments') a(v)
      where work_day::text in (a.v->>'originalDateJst',a.v->>'replacementDateJst');
    if found then
      if (select count(*) from jsonb_array_elements(cal->'adjustments') a(v)
          where work_day::text in (a.v->>'originalDateJst',a.v->>'replacementDateJst'))<>1
        or adjustment->>'verification' is distinct from 'trusted_adapter_verified'
        or adjustment->'scope' is distinct from cal->'scope'
        or not coalesce(adjustment->>'kind' in ('predesignated_substitute','retroactive_rest'),false)
        or not exists(
          select 1 from jsonb_array_elements(cal->'days') a(v), jsonb_array_elements(cal->'days') b(v)
          where a.v->'dateJst'=adjustment->'originalDateJst' and b.v->'dateJst'=adjustment->'replacementDateJst'
            and a.v->'dateJst'<>b.v->'dateJst' and a.v->'evidenceRef'=adjustment->'originalDayRef'
            and b.v->'evidenceRef'=adjustment->'replacementDayRef'
            and case when adjustment->>'kind'='predesignated_substitute' then
              a.v->'statutoryHoliday'='true'::jsonb and b.v->'statutoryHoliday'='false'::jsonb
              and b.v->'scheduledHoliday'='false'::jsonb
              and (adjustment->>'decidedAtEpochMicroseconds')::bigint<midnight*1000000
            else (adjustment->>'originalDutyEndedAtEpochMicroseconds')::bigint<=(adjustment->>'decidedAtEpochMicroseconds')::bigint
              and case when a.v->'dateJst'=holiday->'dateJst'
                then (adjustment->>'originalDutyEndedAtEpochMicroseconds')::bigint>midnight*1000000
                else (adjustment->>'originalDutyEndedAtEpochMicroseconds')::bigint<=midnight*1000000 end
            end)
      then return null; end if;
      if adjustment->>'kind'='predesignated_substitute' then statutory:=adjustment->'replacementDateJst'=holiday->'dateJst'; end if;
    end if;
    if actual->'explicitNonwork'='true'::jsonb then
      if not coalesce(actual->>'sourceKind' in ('confirmed-nonwork','visit-duty-nonwork')
        and actual->'duties'='[]'::jsonb and actual->'workedSeconds'='0'::jsonb,false) then return null; end if;
      continue;
    end if;
    if not coalesce(actual->'explicitNonwork'='false'::jsonb and actual->>'sourceKind' in ('manual','visit-duty')
      and jsonb_array_length(actual->'duties')=1,false) then return null; end if;
    duty:=actual->'duties'->0;
    if not coalesce(jsonb_array_length(duty->'evidence') between 1 and 128
      and duty->'evidence'->0->>'kind'='confirmed-attendance',false) then return null; end if;
    day_used:=0;
    next_start:=(duty->'span'->>'startSecond')::bigint-midnight;
    for part in select e.v from jsonb_array_elements(duty->'evidence') with ordinality e(v,i) order by e.i loop
      from_sec:=(part->>'startSecond')::bigint-midnight;
      to_sec:=(part->>'endSecond')::bigint-midnight;
      if not coalesce(from_sec=next_start and from_sec>=0 and to_sec>from_sec and to_sec<=86400
        and part->>'kind' in ('confirmed-attendance','confirmed-break'),false) then return null; end if;
      next_start:=to_sec;
      if part->>'kind'='confirmed-break' then continue; end if;
      duration:=to_sec-from_sec;
      at_night:=greatest(0,least(to_sec,18000)-from_sec)+greatest(0,to_sec-greatest(79200,from_sec));
      if work_day>=start_day and work_day<end_day then sealed:=sealed+duration; end if;
      if current_month then worked:=worked+duration; night:=night+at_night; end if;
      if statutory then
        if current_month then
          on_holiday:=on_holiday+duration; holiday_night:=holiday_night+at_night;
        end if;
      else
        -- The tail past the day limit is excluded before adding the
        -- weekly tail. Holiday work consumes neither limit nor the 60 h.
        eligible:=least(duration,greatest(0,28800-day_used));
        extra:=greatest(0,eligible-greatest(0,week_limit-week_used));
        ot:=duration-eligible+extra;
        if current_month then
          daily:=daily+duration-eligible; additional:=additional+extra;
          over_sixty:=over_sixty+greatest(0,ot-greatest(0,216000-month_used));
          ot_night:=ot_night+greatest(0,least(to_sec,18000)-(to_sec-ot))+greatest(0,to_sec-greatest(79200,to_sec-ot));
        end if;
        week_used:=week_used+eligible; month_used:=month_used+ot;
      end if;
      day_used:=day_used+duration;
    end loop;
    if day_used<=0 or actual->'workedSeconds' is distinct from to_jsonb(day_used)
      or (duty->'span'->>'endSecond')::bigint is distinct from midnight+next_start then return null; end if;
  end loop;
  -- Zero is possible only after every covered day above passed its
  -- explicit non-work or positive, evidence-backed attendance checks.
  if p_frame->'sealedWorkedSeconds' is distinct from to_jsonb(sealed) then return null; end if;
  return jsonb_build_object('workedSeconds',worked,'dailySeconds',daily,'additionalWeeklySeconds',additional,
    'over60Seconds',over_sixty,'holidaySeconds',on_holiday,'nightSeconds',night,
    'overtimeNightSeconds',ot_night,'holidayNightSeconds',holiday_night);
exception when data_exception then return null;
end $$;
revoke all on function private.attendance_v2_statement_period_seconds(jsonb,date,date)
  from public,anon,authenticated,service_role,mcp_import;

create or replace function private.attendance_v2_verify_payroll_seconds(p_frame jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
begin
 return private.attendance_v2_statement_period_seconds(p_frame,
   (p_frame->>'periodStart')::date,(p_frame->>'periodEndExclusive')::date);
exception when data_exception then return null;
end $$;
revoke all on function private.attendance_v2_verify_payroll_seconds(jsonb)
 from public,anon,authenticated,service_role,mcp_import;

-- The caller acquires both sealed frames under one worker/contract
-- authority. Resolve both intersections only if the adjacent versions
-- agree on the worker, regime, and all shared facts in the carry window.
create function private.attendance_v2_statement_period_seconds(
 p_left jsonb,p_right jsonb,p_from date,p_until date)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare boundary date:=(p_left->>'periodEndExclusive')::date; a jsonb;b jsonb;counts jsonb;
begin
 if p_right is null then return private.attendance_v2_statement_period_seconds(p_left,p_from,p_until);end if;
 if p_left#>>'{calendar,scope,workerId}' is null or p_left#>>'{calendar,scope,employerId}' is null
   or (p_left#>'{calendar,scope,workerId}',p_left#>'{calendar,scope,employerId}',p_left->'rule',p_left->'periodEndExclusive')
    is distinct from (p_right#>'{calendar,scope,workerId}',p_right#>'{calendar,scope,employerId}',p_right->'rule',p_right->'periodStart')
   or exists(select from jsonb_array_elements(p_left->'actualDays') x join jsonb_array_elements(p_right->'actualDays') y
      on x->'workDate'=y->'workDate' where x is distinct from y)
   or exists(select from jsonb_array_elements(p_left->'externalDays') x join jsonb_array_elements(p_right->'externalDays') y
      on x->'workDate'=y->'workDate' where x is distinct from y)
   or exists(select from jsonb_array_elements(p_left#>'{calendar,days}') x join jsonb_array_elements(p_right#>'{calendar,days}') y
      on x->'dateJst'=y->'dateJst' where (x-'evidenceRef') is distinct from (y-'evidenceRef'))
 then return null;end if;
 a:=private.attendance_v2_statement_period_seconds(p_left,p_from,boundary);
 b:=private.attendance_v2_statement_period_seconds(p_right,boundary,p_until);
 if a is null or b is null or p_until-p_from>31 then return null;end if;
 select jsonb_object_agg(k,v::int+(b->>k)::int) into counts from jsonb_each_text(a) u(k,v);
 return counts;
exception when data_exception then return null;
end $$;
revoke all on function private.attendance_v2_statement_period_seconds(jsonb,jsonb,date,date)
 from public,anon,authenticated,service_role,mcp_import;
