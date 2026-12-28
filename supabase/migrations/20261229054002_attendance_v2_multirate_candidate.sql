-- #301: independent protected monthly multi-rate candidate. Existing fixed-rate
-- 401/422 and verification/export are unchanged; never a payable result.
-- Facts not available natively are independently attested material, not guessed.
create function private.attendance_v2_multirate_object_keys(p jsonb,allowed text[])
returns boolean language sql immutable security invoker set search_path='' as $$
 select coalesce(jsonb_typeof(p)='object' and (select array_agg(k order by k) from jsonb_object_keys(p) k)=allowed,false)
$$;
create function private.attendance_v2_multirate_decimal(p text)
returns numeric language sql immutable security invoker set search_path='' as $$
 select case when p~'^(0|[1-9][0-9]{0,17})(\.[0-9]{1,18})?$' then p::numeric*1000000000000000000::numeric end
$$;
create function private.attendance_v2_multirate_exact(p_units numeric)
returns jsonb language plpgsql immutable security invoker set search_path='' as $$
declare a numeric:=p_units;b numeric:=3600000000000000000000;c numeric;
begin while b<>0 loop c:=mod(a,b);a:=b;b:=c;end loop;
 return jsonb_build_object('numerator',div(p_units,a)::text,'denominator',div(3600000000000000000000::numeric,a)::text);end $$;
-- All amounts in integer units of 1/(3600*10^18) yen; no intermediate rounding.
-- Rule layer is #284 inheritance (company, office, group, worker), numeric
-- priority is an explicitly approved per-item precedence, not insertion order.
-- A missing selection predicate is UNKNOWN; no implicit wildcard or fallback.
create function private.attendance_v2_resolve_multirate(p_packet jsonb,p_master jsonb,p_from date,p_until date)
returns jsonb language plpgsql immutable security invoker set search_path='' as $$
declare f jsonb;r jsonb;m jsonb;candidate jsonb;best jsonb;lines jsonb:='[]';output jsonb:='[]';
 k text;item text;kind text;unit text;qty bigint;day date;rank integer;priority integer;best_rank integer;best_priority integer;v numeric;best_v numeric;
 amount numeric;total numeric:=0;expenses numeric:=0;rounding text;mode text;line jsonb;other jsonb;matches jsonb;selected boolean;n integer;
 denom constant numeric:=3600000000000000000000;pattern constant text:='^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$';
 dims constant text[]:=array['duty','office','client','qualification','role','employment','weekday','timeBand','experience','tenure'];
 from_sec bigint;until_sec bigint;ref text;ver text;
begin
 if p_from is null or p_until is null or p_from>=p_until or not isfinite(p_from) or not isfinite(p_until)
 or not private.attendance_v2_multirate_object_keys(p_packet,array['contractSchedule','facts','overlapMode','rules','version'])
 or p_packet->>'version' is distinct from 'multi-rate-v1' or jsonb_typeof(p_packet->'facts') is distinct from 'array'
 or jsonb_typeof(p_packet->'contractSchedule') is distinct from 'array' or jsonb_array_length(p_packet->'contractSchedule')>31
 or jsonb_typeof(p_packet->'rules') is distinct from 'array' or jsonb_array_length(p_packet->'facts') not between 1 and 256
 or jsonb_array_length(p_packet->'rules') not between 1 and 256
 or octet_length(p_packet::text)>524288 or jsonb_typeof(p_master->'items') is distinct from 'array' then return null;end if;
 mode:=p_packet->>'overlapMode';rounding:=p_master->'rounding'->>'amountMode';
 if not coalesce(mode in ('manager-review','high-rate','duty-priority','base-plus-allowance'),false)
 or not coalesce(rounding in ('none','confirmed-final-yen-ceiling'),false)
 or p_master->'rounding'->>'timeMode' is distinct from 'none' or p_master->'rounding'->>'stage' is distinct from 'final-total' then return null;end if;
 if (select count(distinct x->>'id') from jsonb_array_elements(p_packet->'rules') x)<>jsonb_array_length(p_packet->'rules')
 or (select count(distinct x->>'id') from jsonb_array_elements(p_packet->'facts') x)<>jsonb_array_length(p_packet->'facts')
 or exists(select 1 from jsonb_array_elements(p_packet->'facts') x group by x->>'itemId',x->>'sourceRef',x->>'sourceVersion',x->>'fromSecond',x->>'untilSecond' having count(*)>1)
 or exists(select 1 from jsonb_array_elements(p_packet->'facts') x where x->>'unit' in ('month','fixed') group by x->>'itemId' having count(*)>1)
 or exists(select 1 from jsonb_array_elements(p_packet->'facts') x where x->>'unit'='day' group by x->>'itemId',x->>'workDate' having count(*)>1)
 then return null;end if;
 for r in select value from jsonb_array_elements(p_packet->'rules') loop
  if not private.attendance_v2_multirate_object_keys(r,array['conditions','effectiveFrom','effectiveUntil','id','itemId','layer','priority','rateYen','unit','version'])
   or not coalesce(r->>'id'~pattern,false) or not coalesce(r->>'itemId'~pattern,false) or not coalesce(r->>'version'~pattern,false)
   or not coalesce(r->>'unit' in ('month','day','hour','visit','shift','fixed'),false)
   or not coalesce(r->>'layer'~'^[0-3]$',false) or not coalesce(r->>'priority'~'^(0|[1-9][0-9]{0,2})$',false)
   or not coalesce(r->>'effectiveFrom'~'^\d{4}-\d{2}-\d{2}$',false) or not coalesce(r->>'effectiveUntil'~'^\d{4}-\d{2}-\d{2}$',false)
   or (r->>'effectiveFrom')::date >= (r->>'effectiveUntil')::date or jsonb_typeof(r->'conditions') is distinct from 'object'
   or private.attendance_v2_multirate_decimal(r->>'rateYen') is null or jsonb_typeof(r->'rateYen') is distinct from 'string'
   or exists(select 1 from jsonb_each(r->'conditions') e where not(e.key=any(dims)) or jsonb_typeof(e.value) is distinct from 'string' or length(e.value#>>'{}') not between 1 and 120)
   or not exists(select 1 from jsonb_array_elements(p_master->'items') x where x->>'itemId'=r->>'itemId' and x->>'valuationUnit'=r->>'unit')
   then return null;end if;
 end loop;
 for f in select value from jsonb_array_elements(p_packet->'facts') order by value->>'id' loop
  if not private.attendance_v2_multirate_object_keys(f,array['amountYen','conditions','fromSecond','id','itemId','kind','quantity','sourceOrigin','sourceRef','sourceVersion','unit','untilSecond','workDate'])
   or not coalesce(f->>'id'~pattern,false) or not coalesce(f->>'itemId'~pattern,false)
   or not coalesce(case when f->>'sourceOrigin' in ('native-interval','native-duty-occurrence') then f->>'sourceRef'~'^[a-f0-9]{64}$' and f->>'sourceVersion'~'^[a-f0-9]{64}$' else f->>'sourceRef'~pattern and f->>'sourceVersion'~pattern end,false)
   or not coalesce(f->>'sourceOrigin' in ('attested-material','native-interval','native-visit-claim','native-duty-occurrence'),false)
   or not coalesce(f->>'workDate'~'^\d{4}-\d{2}-\d{2}$',false) or jsonb_typeof(f->'conditions') is distinct from 'object'
   or exists(select 1 from jsonb_each(f->'conditions') e where not(e.key=any(dims)) or jsonb_typeof(e.value) is distinct from 'string' or length(e.value#>>'{}') not between 1 and 120)
   then return null;end if;
  day:=(f->>'workDate')::date;if day<p_from or day>=p_until then return null;end if;
  item:=f->>'itemId';select x into strict m from jsonb_array_elements(p_master->'items') x where x->>'itemId'=item;
  kind:=m->>'kind';unit:=f->>'unit';if unit is distinct from m->>'valuationUnit' or not coalesce(kind in ('base-pay','allowance','statutory-premium','expense'),false)
   or m->>'creditTreatment' is distinct from 'none' or not coalesce(m->>'stackingMode' in ('not-applicable','coexist'),false) then return null;end if;
  best:=null;best_v:=null;best_rank:=-1;best_priority:=-1;matches:='[]';from_sec:=null;until_sec:=null;qty:=null;
  if f->>'kind'='supplied' then
   -- Fixed externally supplied amount requires a confirmed master fixed item;
   -- this is evidence about a component, NOT a formal external payroll result.
   if f->>'sourceOrigin'<>'attested-material' or unit<>'fixed' or f->'quantity' is distinct from 'null'::jsonb or f->'fromSecond' is distinct from 'null'::jsonb or f->'untilSecond' is distinct from 'null'::jsonb
    or jsonb_typeof(f->'amountYen') is distinct from 'string' or private.attendance_v2_multirate_decimal(f->>'amountYen') is null then return null;end if;
   amount:=private.attendance_v2_multirate_decimal(f->>'amountYen')*3600;
  elsif f->>'kind'='calculated' then
   if not coalesce(f->>'quantity'~'^(0|[1-9][0-9]{0,8})$',false) or jsonb_typeof(f->'quantity') is distinct from 'number' or f->'amountYen' is distinct from 'null'::jsonb then return null;end if;
   qty:=(f->>'quantity')::bigint;
   if unit='hour' then
    if f->>'sourceOrigin'<>'native-interval' or not coalesce(f->>'fromSecond'~'^-?[0-9]{1,12}$',false) or not coalesce(f->>'untilSecond'~'^-?[0-9]{1,12}$',false) or qty=0 then return null;end if;
    from_sec:=(f->>'fromSecond')::bigint;until_sec:=(f->>'untilSecond')::bigint;
    if until_sec-from_sec<>qty or (to_timestamp(from_sec) at time zone 'Asia/Tokyo')::date<>day
      or (to_timestamp(until_sec-1) at time zone 'Asia/Tokyo')::date<>day then return null;end if;
   elsif (f->>'sourceOrigin'='native-visit-claim' and (unit<>'visit' or qty<>1)) or (f->>'sourceOrigin'='native-duty-occurrence' and (unit<>'shift' or qty<>1))
    or f->>'sourceOrigin'='native-interval' or f->'fromSecond' is distinct from 'null'::jsonb or f->'untilSecond' is distinct from 'null'::jsonb
    or (unit='month' and qty not in (0,1)) or (unit in ('fixed','day') and qty not in (0,1)) then return null;end if;
   for r in select value from jsonb_array_elements(p_packet->'rules') where value->>'itemId'=item and value->>'unit'=unit
     and (value->>'effectiveFrom')::date<=day and (value->>'effectiveUntil')::date>day order by value->>'id' loop
    -- Known contradiction makes a rule inapplicable. Otherwise missing facts
    -- make it unresolved, even if another lower-priority rule looks plausible.
    if exists(select 1 from jsonb_each(r->'conditions') e where f->'conditions' ? e.key and f->'conditions'->e.key is distinct from e.value) then continue;end if;
    if exists(select 1 from jsonb_each(r->'conditions') e where not(f->'conditions' ? e.key)) then return null;end if;
    rank:=(r->>'layer')::integer;priority:=(r->>'priority')::integer;v:=private.attendance_v2_multirate_decimal(r->>'rateYen');
    if rank>best_rank or (rank=best_rank and priority>best_priority) then best:=r;best_v:=v;best_rank:=rank;best_priority:=priority;matches:=jsonb_build_array(jsonb_build_object('ruleRef',r->'id','ruleVersion',r->'version'));
    elsif rank=best_rank and priority=best_priority then
      if best_v<>v then return null;end if;
      matches:=matches||jsonb_build_array(jsonb_build_object('ruleRef',r->'id','ruleVersion',r->'version'));
    end if;
   end loop;
   if best is null then return null;end if;
   -- A single month/aggregate-count fact cannot silently prorate or adopt
   -- a different effective rate within that month.
   if (unit='month' or (unit in ('visit','shift') and qty>1)) and exists(
     select 1 from jsonb_array_elements(p_packet->'rules') x where x->>'itemId'=item and (x->>'effectiveFrom')::date<p_until and (x->>'effectiveUntil')::date>p_from
       and ((x->>'effectiveFrom')::date>p_from or (x->>'effectiveUntil')::date<p_until)) then return null;end if;
   amount:=best_v*qty*(case when unit='hour' then 1 else 3600 end);
  else return null;end if;
  lines:=lines||jsonb_build_array(jsonb_build_object('factId',f->'id','itemId',item,'kind',kind,'label',m->'label','sourceKind',f->'kind',
   'sourceOrigin',f->'sourceOrigin','sourceRef',f->'sourceRef','sourceVersion',f->'sourceVersion','date',day,'unit',unit,'quantity',qty,'rateYen',best->'rateYen','rateLayer',best_rank,'ratePriority',best_priority,'rules',matches,
   'fromSecond',from_sec,'untilSecond',until_sec,'amountUnits',trunc(amount)::text));
 end loop;
 -- Explicit zero is an attested fact. Missing master item is never zero.
 if exists(select 1 from jsonb_array_elements(p_master->'items') x where not exists(select 1 from jsonb_array_elements(lines) y where y->>'itemId'=x->>'itemId')) then return null;end if;
 for line in select value from jsonb_array_elements(lines) loop
  selected:=true;amount:=(line->>'amountUnits')::numeric;
  if line->>'fromSecond' is not null then
   for other in select value from jsonb_array_elements(lines) where value->>'factId'<>line->>'factId' and value->>'fromSecond' is not null
     and (value->>'fromSecond')::bigint<(line->>'untilSecond')::bigint and (line->>'fromSecond')::bigint<(value->>'untilSecond')::bigint loop
    -- Partial overlap must be split at approved boundaries, never guessed.
    if (other->>'fromSecond',other->>'untilSecond') is distinct from (line->>'fromSecond',line->>'untilSecond') then return null;end if;
    if mode='manager-review' then return null;
    elsif mode='base-plus-allowance' then
     if other->>'itemId'=line->>'itemId' or (other->>'kind'='base-pay' and line->>'kind'='base-pay')
       or other->>'kind' not in ('base-pay','allowance') or line->>'kind' not in ('base-pay','allowance') then return null;end if;
    elsif other->>'itemId'<>line->>'itemId' or line->>'kind'<>'base-pay' then return null;
    elsif mode='high-rate' then
     if amount=(other->>'amountUnits')::numeric then return null;end if;
     if amount<(other->>'amountUnits')::numeric then selected:=false;end if;
    elsif mode='duty-priority' then
     if line->>'ratePriority'=other->>'ratePriority' then return null;end if;
     if (line->>'ratePriority')::integer<(other->>'ratePriority')::integer then selected:=false;end if;
    end if;
   end loop;
  end if;
  if selected then if line->>'kind'='expense' then expenses:=expenses+amount;else total:=total+amount;end if;end if;
  output:=output||jsonb_build_array((line-'amountUnits')||jsonb_build_object('selected',selected,'decision',case when selected then 'selected' else mode end,
    'exactYen',private.attendance_v2_multirate_exact(amount)));
 end loop;
 return jsonb_build_object('status','candidate','formalPayroll',false,'lines',output,'overlapMode',mode,'roundingMode',rounding,
  'exactGross',private.attendance_v2_multirate_exact(total),
  'exactExpenses',private.attendance_v2_multirate_exact(expenses),
  'finalYen',case when rounding='confirmed-final-yen-ceiling' then (div(total,denom)+case when mod(total,denom)>0 then 1 else 0 end)::text when mod(total,denom)=0 then div(total,denom)::text else null end);
exception when data_exception or no_data_found or too_many_rows then return null;
end $$;

-- Close/binding/source/master are native, not supplied from the browser.
-- Owner-only intake admits independently checked material; separate sessions
-- propose and confirm the exact immutable packet before candidate disclosure.
create table private.attendance_v2_multirate_offers (
 offer_id uuid primary key default pg_catalog.gen_random_uuid(),
 previous_id uuid unique references private.attendance_v2_multirate_offers(offer_id),
 organization_id uuid not null,employer_id uuid not null,office_id uuid not null,staff_id uuid not null,
 binding_version bigint not null references private.attendance_v2_privilege_bindings(version),
 payroll_version bigint not null references private.attendance_v2_identity_revisions(version),
 contract_id uuid not null,mode_version bigint not null,period_from date not null,period_until date not null,
 close_case_id uuid not null references private.attendance_v2_month_close_artifacts(case_id),close_version bigint not null,
 source_selection_id uuid not null references private.attendance_v2_payroll_source_selections(selection_id),
 master_selection_id uuid not null references private.attendance_v2_payroll_item_master_selections(selection_id),
 packet jsonb not null check(jsonb_typeof(packet)='object' and octet_length(packet::text)<=524288),
 basis_pin text not null check(basis_pin~'^[a-f0-9]{64}$'),
 source_fingerprint text not null unique check(source_fingerprint~'^[a-f0-9]{64}$'),
 proposer_grant bigint not null references private.attendance_v2_privilege_events(version),
 confirmer_grant bigint not null references private.attendance_v2_privilege_events(version),
 proposer_actor uuid not null,confirmer_actor uuid not null,proposer_person uuid not null,confirmer_person uuid not null,
 propose_ref uuid not null unique default pg_catalog.gen_random_uuid(),confirm_ref uuid not null unique default pg_catalog.gen_random_uuid(),
 recorded_at timestamptz not null,expires_at timestamptz not null,
 check(previous_id is distinct from offer_id and proposer_grant<>confirmer_grant and proposer_actor<>confirmer_actor and proposer_person<>confirmer_person and propose_ref<>confirm_ref),
 check(period_from<period_until and expires_at>recorded_at and expires_at<=recorded_at+interval '30 minutes')
);
create unique index attendance_v2_multirate_root on private.attendance_v2_multirate_offers(employer_id,contract_id,period_from) where previous_id is null;
create table private.attendance_v2_multirate_materials(
 evidence_id uuid primary key,offer_id uuid not null references private.attendance_v2_multirate_offers(offer_id),purpose text not null check(purpose in ('source','independent','policy','withdrawal')),
 unique(offer_id,purpose)
);
create table private.attendance_v2_multirate_proposals(offer_id uuid primary key references private.attendance_v2_multirate_offers(offer_id),actor_id uuid not null,person_id uuid not null,grant_version bigint not null,recorded_at timestamptz not null);
create table private.attendance_v2_multirate_confirmations(offer_id uuid primary key references private.attendance_v2_multirate_offers(offer_id),actor_id uuid not null,person_id uuid not null,grant_version bigint not null,recorded_at timestamptz not null);
create table private.attendance_v2_multirate_withdrawals(offer_id uuid primary key references private.attendance_v2_multirate_offers(offer_id),basis_id uuid not null unique references private.attendance_v2_multirate_materials(evidence_id),recorded_at timestamptz not null);
do $$declare t text;begin foreach t in array array['attendance_v2_multirate_offers','attendance_v2_multirate_materials','attendance_v2_multirate_proposals','attendance_v2_multirate_confirmations','attendance_v2_multirate_withdrawals'] loop
 execute format('alter table private.%I enable row level security',t);execute format('alter table private.%I force row level security',t);
 execute format('revoke all on private.%I from public,anon,authenticated,service_role,mcp_import',t);
 execute format('create trigger multirate_immutable before update or delete or truncate on private.%I for each statement execute function private.attendance_v2_privilege_immutable()',t);
end loop;end$$;

create function private.attendance_v2_multirate_basis(o private.attendance_v2_multirate_offers,p_at timestamptz)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare b private.attendance_v2_privilege_bindings%rowtype;a private.attendance_v2_month_close_artifacts%rowtype;
 src jsonb;master jsonb;closed jsonb;gross jsonb;claim private.attendance_v2_allocation_claim_offers%rowtype;claim_basis jsonb;f jsonb;baselines jsonb:='[]';s jsonb;day date;orig record;d jsonb;scheduled bigint;worked bigint;
begin
 if o.period_from is null or o.period_until is distinct from (o.period_from+interval '1 month')::date or extract(day from o.period_from)<>1
 or o.period_until>(p_at at time zone 'Asia/Tokyo')::date or not exists(select 1 from private.attendance_v2_office_controls c where (c.organization_id,c.state_version,c.mode)=(o.organization_id,o.mode_version,'formal')) then return null;end if;
 select * into strict b from private.attendance_v2_privilege_bindings x where x.version=o.binding_version and
 (x.organization_id,x.employer_id,x.office_id,x.staff_id,x.payroll_version,x.binding_kind)=(o.organization_id,o.employer_id,o.office_id,o.staff_id,o.payroll_version,'worker');
 if private.attendance_v2_q11_binding_for_purpose(b.version,'payroll-ordinary-value-read',p_at) is distinct from true then return null;end if;
 select * into strict a from private.attendance_v2_month_close_artifacts x where (x.case_id,x.result_version,x.organization_id,x.employer_id,x.office_id,x.worker_id,x.mode_version,x.period_start,x.period_end_exclusive)=
 (o.close_case_id,o.close_version,o.organization_id,o.employer_id,o.office_id,o.staff_id,o.mode_version,o.period_from,o.period_until);
 if not exists(select 1 from private.attendance_v2_month_close_cases c join private.attendance_v2_privilege_bindings y on y.version=c.binding_version
 join private.attendance_v2_close_heads h on (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.active_result_version,h.head_version,h.state)=
 (a.organization_id,a.worker_id,'attendance',a.period_start,a.period_end_exclusive,a.result_version,a.head_version,'finalized') where c.case_id=a.case_id and (y.assignment_version,y.employment_version)=(b.assignment_version,b.employment_version)) then return null;end if;
 closed:=private.read_attendance_v2_confirmed_month_artifact(o.organization_id,o.employer_id,o.office_id,o.staff_id,o.period_from,o.close_version);
 if closed is null or jsonb_array_length(closed->'days')<>o.period_until-o.period_from
 or exists(select 1 from jsonb_array_elements(closed->'days') x where not coalesce(x->>'state' in ('work','confirmed-nonwork'),false)) then return null;end if;
 src:=private.resolve_attendance_v2_payroll_contract_source(o.organization_id,o.employer_id,o.office_id,o.staff_id,o.binding_version,o.payroll_version,o.contract_id,o.period_from,o.period_until,o.source_selection_id);
 master:=private.resolve_attendance_v2_payroll_item_master(o.organization_id,o.employer_id,o.office_id,o.staff_id,o.binding_version,o.payroll_version,o.contract_id,o.period_from,o.period_until,o.master_selection_id);
 if src->>'sourceKind' is distinct from 'internal' or master is null then return null;end if;
 gross:=private.attendance_v2_resolve_multirate(o.packet,master,o.period_from,o.period_until);if gross is null then return null;end if;
 -- Only a confirmed current #303 economic occurrence earns the native-visit
 -- provenance label. A report count alone is not the eligible visit count.
 for f in select value from jsonb_array_elements(o.packet->'facts') where value->>'sourceOrigin'='native-visit-claim' loop
  select x.* into strict claim from private.attendance_v2_allocation_claim_offers x join private.attendance_v2_allocation_claim_submissions sub on sub.offer_id=x.offer_id join private.attendance_v2_allocation_claim_reviews rev on rev.offer_id=x.offer_id
  where x.offer_id=(f->>'sourceRef')::uuid and (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.payroll_binding,x.payroll_version,x.contract_id,x.mode_version,x.period_from,x.period_until,x.master_selection,x.item_id,x.valuation_unit,x.work_date)=
   (o.organization_id,o.employer_id,o.office_id,o.staff_id,o.binding_version,o.payroll_version,o.contract_id,o.mode_version,o.period_from,o.period_until,o.master_selection_id,(f->>'itemId')::uuid,'visit',(f->>'workDate')::date)
   and sub.operand='1' and (sub.actor_id,sub.person_id,sub.grant_version)=(x.subject_actor_id,x.subject_person_id,x.submit_grant) and sub.submitted_at>=x.recorded_at and sub.submitted_at<x.submit_until
   and rev.decision='confirmed' and (rev.actor_id,rev.person_id,rev.grant_version)=(x.confirmer_actor_id,x.confirmer_person_id,x.confirm_grant) and rev.recorded_at>=sub.submitted_at and rev.recorded_at<=p_at;
  if private.attendance_v2_allocation_claim_open(claim) is distinct from true then return null;end if;
  claim_basis:=private.attendance_v2_allocation_claim_basis(claim,p_at);
  if claim_basis is null or private.attendance_v2_month_close_hash(claim_basis) is distinct from claim.basis_pin or claim_basis->'reportRef'->>'approvalBearingRevisionId' is distinct from f->>'sourceVersion' then return null;end if;
 end loop;
 -- An original confirmed schedule is not automatically an employment rule.
 -- A distinct protected contract-basis ref is required in the signed packet;
 -- no-schedule or missing baseline is UNKNOWN, never zero.
 if (select count(distinct x->>'date') from jsonb_array_elements(o.packet->'contractSchedule') x)<>jsonb_array_length(o.packet->'contractSchedule') then return null;end if;
 for s in select value from jsonb_array_elements(o.packet->'contractSchedule') order by value->>'date' loop
  if not private.attendance_v2_multirate_object_keys(s,array['contractBasisRef','date','scheduleVersion']) or not coalesce(s->>'contractBasisRef'~'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$',false)
    or not coalesce(s->>'scheduleVersion'~'^[1-9][0-9]{0,15}$',false) or not coalesce(s->>'date'~'^\d{4}-\d{2}-\d{2}$',false) then return null;end if;
  day:=(s->>'date')::date;if day<o.period_from or day>=o.period_until then return null;end if;
  select p.source_snapshot,v.version into strict orig from private.attendance_v2_schedule_versions v join private.attendance_v2_schedule_proposals p on p.proposal_id=v.proposal_id
   join private.attendance_v2_privilege_bindings z on z.version=p.binding_version
   where v.version=(s->>'scheduleVersion')::bigint and p.previous_proposal_id is null and (p.organization_id,p.employer_id,p.office_id,p.worker_id,p.work_date,p.mode_version,z.assignment_version,z.employment_version)=
    (o.organization_id,o.employer_id,o.office_id,o.staff_id,day,o.mode_version,b.assignment_version,b.employment_version);
  if orig.source_snapshot->>'kind' is distinct from 'scheduled' then return null;end if;
  select sum((x->>'endSecond')::bigint-(x->>'startSecond')::bigint) into scheduled from jsonb_array_elements(orig.source_snapshot->'sources') x where x->>'published'='true';
  select x into strict d from jsonb_array_elements(closed->'days') x where x->>'day'=day::text;worked:=(d->>'confirmedWorkedSeconds')::bigint;
  if scheduled is null or scheduled<0 or worked is null or worked<0 then return null;end if;
  baselines:=baselines||jsonb_build_array(jsonb_build_object('date',day,'scheduleVersion',orig.version,'scheduledSeconds',scheduled,'workedSeconds',worked,'contractExcessSeconds',greatest(0,worked-scheduled)));
 end loop;
 return jsonb_build_object('source',src,'master',master,'closed',closed,'gross',gross,'contractBaselines',baselines);
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end $$;

-- Strict scope/provenance for the existing amount-evidence purposes. This is
-- not an extension of general office management or payroll finalization.
create function private.attendance_v2_multirate_grant(o private.attendance_v2_multirate_offers,p_grant bigint,p_operation text,p_at timestamptz)
returns private.attendance_v2_privilege_events language plpgsql volatile security invoker set search_path='' as $$
declare g private.attendance_v2_privilege_events%rowtype;i private.attendance_v2_privilege_events%rowtype;subject uuid;
begin
 if p_operation not in ('payroll-ordinary-value-propose','payroll-ordinary-value-confirm') then return null;end if;
 select s.person_id into strict subject from private.attendance_v2_identity_staff s where (s.employer_id,s.staff_id)=(o.employer_id,o.staff_id);
 g:=private.attendance_v2_privilege_current_event(p_grant,p_at);
 if g.version is null or g.kind<>'grant' or (g.organization_id,g.employer_id,g.binding_version,g.mode_version,g.operation,g.relation,g.subject_person_id) is distinct from
 (o.organization_id,o.employer_id,o.binding_version,o.mode_version,p_operation,'other',subject)
 or g.holder_person_id=subject or g.scope_from>o.period_from or g.scope_until<o.period_until
 or private.attendance_v2_ordinary_grant_provenance(g.version,p_at) is distinct from true
 or not private.attendance_v2_privilege_actor_is_current(g.employer_id,g.holder_staff_id,g.holder_actor_id,g.holder_person_id,g.holder_account_version,g.holder_authority_version,g.holder_incident_version,p_at)
 or (select count(*) from private.attendance_v2_privilege_events e where (e.organization_id,e.employer_id,e.binding_version,e.holder_actor_id,e.mode_version,e.operation,e.relation)=(o.organization_id,o.employer_id,o.binding_version,g.holder_actor_id,o.mode_version,p_operation,'other') and e.scope_from<=o.period_from and e.scope_until>=o.period_until and (private.attendance_v2_privilege_current_event(e.version,p_at)).version=e.version)<>1 then return null;end if;
 i:=private.attendance_v2_privilege_current_event(g.basis_version,p_at);
 if i.version is null or i.kind<>'responsible' or (i.organization_id,i.employer_id,i.holder_person_id) is distinct from (o.organization_id,o.employer_id,g.issued_by_person_id)
 or private.attendance_v2_privilege_binding_is_current(i.binding_version,p_at) is distinct from true
 or not exists(select 1 from private.attendance_v2_privilege_bindings b where b.version=i.binding_version and b.office_id=o.office_id)
 or not private.attendance_v2_privilege_actor_is_current(i.employer_id,i.holder_staff_id,i.holder_actor_id,i.holder_person_id,i.holder_account_version,i.holder_authority_version,i.holder_incident_version,p_at) then return null;end if;
 perform 1 from auth.users u where u.id in(g.holder_actor_id,i.holder_actor_id) and u.deleted_at is null and (u.banned_until is null or u.banned_until<=p_at) order by u.id for share;
 if (select count(*) from auth.users u where u.id in(g.holder_actor_id,i.holder_actor_id) and u.deleted_at is null and (u.banned_until is null or u.banned_until<=p_at))<>(case when g.holder_actor_id=i.holder_actor_id then 1 else 2 end) then return null;end if;
 perform 1 from public.organization_members m join public.organizations z on z.id=m.organization_id where m.organization_id=o.organization_id and m.user_id in(g.holder_actor_id,i.holder_actor_id) and z.deleted_at is null order by m.user_id for share of m,z;
 if (select count(*) from public.organization_members m join public.organizations z on z.id=m.organization_id where m.organization_id=o.organization_id and m.user_id in(g.holder_actor_id,i.holder_actor_id) and z.deleted_at is null)<>(case when g.holder_actor_id=i.holder_actor_id then 1 else 2 end) then return null;end if;
 return g;
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end $$;

create function private.attendance_v2_multirate_available(o private.attendance_v2_multirate_offers)
returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce(not exists(select 1 from private.attendance_v2_multirate_offers n where n.previous_id=o.offer_id and n.offer_id<>o.offer_id)
 and (o.previous_id is null or exists(select 1 from private.attendance_v2_multirate_offers p join private.attendance_v2_multirate_confirmations c on c.offer_id=p.offer_id
   where p.offer_id=o.previous_id and (p.organization_id,p.employer_id,p.office_id,p.staff_id,p.contract_id,p.period_from,p.period_until)=(o.organization_id,o.employer_id,o.office_id,o.staff_id,o.contract_id,o.period_from,o.period_until)
   and not exists(select 1 from private.attendance_v2_multirate_offers n join private.attendance_v2_multirate_confirmations q on q.offer_id=n.offer_id where n.previous_id=p.offer_id))),false)
$$;
create function private.admit_attendance_v2_multirate_offer(p_org uuid,p_case uuid,p_binding bigint,p_source_selection uuid,p_master_selection uuid,p_packet jsonb,p_fingerprint text,p_source uuid,p_independent uuid,p_policy uuid,p_previous uuid,p_propose bigint,p_confirm bigint,p_expires timestamptz)
returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare a private.attendance_v2_month_close_artifacts%rowtype;b private.attendance_v2_privilege_bindings%rowtype;g private.attendance_v2_privilege_events%rowtype;h private.attendance_v2_privilege_events%rowtype;o private.attendance_v2_multirate_offers%rowtype;t timestamptz;contract uuid;basis jsonb;
begin
 if current_setting('transaction_isolation')<>'read committed' or p_org is null or p_case is null or p_binding is null or p_source_selection is null or p_master_selection is null or p_packet is null
 or not coalesce(p_fingerprint~'^[a-f0-9]{64}$',false) or p_source is null or p_independent is null or p_policy is null or p_source=p_independent or p_source=p_policy or p_independent=p_policy
 or p_propose is null or p_confirm is null or p_expires is null then return null;end if;
 select * into strict a from private.attendance_v2_month_close_artifacts where (organization_id,case_id)=(p_org,p_case);
 perform 1 from private.attendance_v2_identity_employers where employer_id=a.employer_id for update;if not found then return null;end if;
 perform 1 from private.attendance_v2_office_controls where (organization_id,mode,state_version)=(p_org,'formal',a.mode_version) for share;if not found then return null;end if;
 t:=clock_timestamp();if p_expires<=t or p_expires>t+interval '30 minutes' then return null;end if;
 select * into strict b from private.attendance_v2_privilege_bindings x where x.version=p_binding and (x.organization_id,x.employer_id,x.office_id,x.staff_id,x.binding_kind)=(p_org,a.employer_id,a.office_id,a.worker_id,'worker');
 select pc.entity_id into strict contract from private.attendance_v2_identity_revisions pc join private.attendance_v2_identity_revisions emp on emp.version=b.employment_version and emp.kind='employment'
 where (pc.version,pc.employer_id,pc.staff_id,pc.kind,pc.employment_contract_id)=(b.payroll_version,a.employer_id,a.worker_id,'payroll',emp.entity_id)
 and pc.effective_from<=a.period_start and (pc.effective_until is null or pc.effective_until>=a.period_end_exclusive);
 o:=jsonb_populate_record(null::private.attendance_v2_multirate_offers,jsonb_build_object('offer_id',pg_catalog.gen_random_uuid(),'previous_id',p_previous,'organization_id',p_org,'employer_id',a.employer_id,'office_id',a.office_id,'staff_id',a.worker_id,'binding_version',b.version,'payroll_version',b.payroll_version,'contract_id',contract,'mode_version',a.mode_version,'period_from',a.period_start,'period_until',a.period_end_exclusive,'close_case_id',a.case_id,'close_version',a.result_version,'source_selection_id',p_source_selection,'master_selection_id',p_master_selection,'packet',p_packet,'source_fingerprint',p_fingerprint,'proposer_grant',p_propose,'confirmer_grant',p_confirm,'recorded_at',t,'expires_at',p_expires));
 if not private.attendance_v2_multirate_available(o) or (p_previous is null and exists(select 1 from private.attendance_v2_multirate_offers x where (x.employer_id,x.contract_id,x.period_from)=(o.employer_id,o.contract_id,o.period_from)))
 or exists(select 1 from private.attendance_v2_payroll_ordinary_value_evidence_keys x where x.evidence_id in(p_source,p_independent,p_policy)) then return null;end if;
 basis:=private.attendance_v2_multirate_basis(o,t);if basis is null then return null;end if;
 g:=private.attendance_v2_multirate_grant(o,p_propose,'payroll-ordinary-value-propose',t);h:=private.attendance_v2_multirate_grant(o,p_confirm,'payroll-ordinary-value-confirm',t);
 if g.version is null or h.version is null or g.holder_actor_id=h.holder_actor_id or g.holder_person_id=h.holder_person_id then return null;end if;
 t:=clock_timestamp();if t>=p_expires or private.attendance_v2_multirate_basis(o,t) is distinct from basis or private.attendance_v2_multirate_grant(o,p_propose,'payroll-ordinary-value-propose',t) is distinct from g or private.attendance_v2_multirate_grant(o,p_confirm,'payroll-ordinary-value-confirm',t) is distinct from h then return null;end if;
 insert into private.attendance_v2_multirate_offers(offer_id,previous_id,organization_id,employer_id,office_id,staff_id,binding_version,payroll_version,contract_id,mode_version,period_from,period_until,close_case_id,close_version,source_selection_id,master_selection_id,packet,basis_pin,source_fingerprint,proposer_grant,confirmer_grant,proposer_actor,confirmer_actor,proposer_person,confirmer_person,recorded_at,expires_at)
 values(o.offer_id,o.previous_id,o.organization_id,o.employer_id,o.office_id,o.staff_id,o.binding_version,o.payroll_version,o.contract_id,o.mode_version,o.period_from,o.period_until,o.close_case_id,o.close_version,o.source_selection_id,o.master_selection_id,o.packet,private.attendance_v2_month_close_hash(basis),p_fingerprint,p_propose,p_confirm,g.holder_actor_id,h.holder_actor_id,g.holder_person_id,h.holder_person_id,o.recorded_at,o.expires_at);
 insert into private.attendance_v2_multirate_materials values(p_source,o.offer_id,'source'),(p_independent,o.offer_id,'independent'),(p_policy,o.offer_id,'policy');return o.offer_id;
exception when data_exception or no_data_found or too_many_rows or integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end $$;

-- Application roles receive only opaque, calculation-specific lineage hashes,
-- not raw protected document, item, rule, or occurrence identifiers/intervals.
create function private.attendance_v2_multirate_public_gross(p jsonb)
returns jsonb language sql immutable security invoker set search_path='' as $$
 select (p-'lines')||jsonb_build_object('lines',coalesce((select jsonb_agg((x-'factId'-'itemId'-'sourceRef'-'sourceVersion'-'rules'-'fromSecond'-'untilSecond')||jsonb_build_object(
  'factId',private.attendance_v2_month_close_hash(x->'factId'),'itemId',private.attendance_v2_month_close_hash(x->'itemId'),
  'sourceRef',private.attendance_v2_month_close_hash(x->'sourceRef'),'sourceVersion',private.attendance_v2_month_close_hash(x->'sourceVersion'),
  'rules',coalesce((select jsonb_agg(jsonb_build_object('ruleRef',private.attendance_v2_month_close_hash(r->'ruleRef'),'ruleVersion',private.attendance_v2_month_close_hash(r->'ruleVersion')) order by j) from jsonb_array_elements(x->'rules') with ordinality r(r,j)),'[]'::jsonb)) order by i) from jsonb_array_elements(p->'lines') with ordinality l(x,i)),'[]'::jsonb))
$$;
create function private.attendance_v2_multirate_stage(p_org uuid,p_offer uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_multirate_offers%rowtype;t timestamptz;stage text;act uuid;pin bigint;operation text;g private.attendance_v2_privilege_events%rowtype;h private.attendance_v2_privilege_events%rowtype;basis jsonb;proof jsonb;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null or current_setting('transaction_isolation')<>'read committed' or private.attendance_v2_privilege_session_at(clock_timestamp()) is distinct from true then return null;end if;
 select * into strict o from private.attendance_v2_multirate_offers x where (x.organization_id,x.offer_id)=(p_org,p_offer) and auth.uid() in(x.proposer_actor,x.confirmer_actor);
 perform 1 from private.attendance_v2_identity_employers where employer_id=o.employer_id for share;if not found then return null;end if;
 perform 1 from private.attendance_v2_office_controls where (organization_id,mode,state_version)=(p_org,'formal',o.mode_version) for share;if not found then return null;end if;
 if private.attendance_v2_privilege_lock_session() is distinct from true or not exists(select 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_org and p.deleted_at is null for share) then return null;end if;
 t:=clock_timestamp();if t>=o.expires_at or private.attendance_v2_privilege_session_at(t) is distinct from true or not private.attendance_v2_multirate_available(o)
 or exists(select 1 from private.attendance_v2_multirate_confirmations x where x.offer_id=o.offer_id) or exists(select 1 from private.attendance_v2_multirate_withdrawals x where x.offer_id=o.offer_id)
 or (select count(*) from private.attendance_v2_multirate_materials x where x.offer_id=o.offer_id and x.purpose in('source','independent','policy'))<>3 then return null;end if;
 g:=private.attendance_v2_multirate_grant(o,o.proposer_grant,'payroll-ordinary-value-propose',t);h:=private.attendance_v2_multirate_grant(o,o.confirmer_grant,'payroll-ordinary-value-confirm',t);
 if (g.holder_actor_id,g.holder_person_id,h.holder_actor_id,h.holder_person_id) is distinct from (o.proposer_actor,o.proposer_person,o.confirmer_actor,o.confirmer_person) then return null;end if;
 if not exists(select 1 from private.attendance_v2_multirate_proposals x where x.offer_id=o.offer_id) then
  if auth.uid()<>o.proposer_actor then return null;end if;stage:='propose';act:=o.propose_ref;pin:=o.proposer_grant;operation:='payroll-ordinary-value-propose';
 else
  if auth.uid()<>o.confirmer_actor or not exists(select 1 from private.attendance_v2_multirate_proposals x where (x.offer_id,x.actor_id,x.person_id,x.grant_version)=(o.offer_id,o.proposer_actor,o.proposer_person,o.proposer_grant) and x.recorded_at<o.expires_at) then return null;end if;
  stage:='confirm';act:=o.confirm_ref;pin:=o.confirmer_grant;operation:='payroll-ordinary-value-confirm';
 end if;
 proof:=private.attendance_v2_privilege_read_candidate(p_org,o.employer_id,pin,o.binding_version,operation,'other',o.period_from,o.period_until,o.mode_version,(t at time zone 'Asia/Tokyo')::date);
 basis:=private.attendance_v2_multirate_basis(o,t);
 if proof is null or basis is null or private.attendance_v2_month_close_hash(basis) is distinct from o.basis_pin then return null;end if;
 t:=clock_timestamp();if t>=o.expires_at or private.attendance_v2_privilege_session_at(t) is distinct from true
 or (private.attendance_v2_privilege_current_event(o.proposer_grant,t)).version is distinct from o.proposer_grant
 or (private.attendance_v2_privilege_current_event(o.confirmer_grant,t)).version is distinct from o.confirmer_grant then return null;end if;
 return jsonb_build_object('status','ready','caseId',o.offer_id,'stage',stage,'actionId',act,'expiresAt',o.expires_at,'periodFrom',o.period_from,'periodUntil',o.period_until,'basisPin',o.basis_pin,'canReauthenticateWithPassword',public.current_user_has_password(),'candidate',private.attendance_v2_multirate_public_gross(basis->'gross'),'contractBaselines',basis->'contractBaselines');
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end $$;
create function public.list_attendance_v2_multirate_offers(p_organization_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare o record;v jsonb;cards jsonb:='[]';seen integer:=0;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null or private.attendance_v2_privilege_session_at(clock_timestamp()) is distinct from true then return '{"status":"denied"}'::jsonb;end if;
 for o in select x.offer_id from private.attendance_v2_multirate_offers x where x.organization_id=p_organization_id and auth.uid() in(x.proposer_actor,x.confirmer_actor) and x.expires_at>clock_timestamp() and not exists(select 1 from private.attendance_v2_multirate_confirmations c where c.offer_id=x.offer_id) order by x.recorded_at,x.offer_id limit 101 loop
  seen:=seen+1;if seen>100 then return '{"status":"held"}'::jsonb;end if;
  v:=private.attendance_v2_multirate_stage(p_organization_id,o.offer_id);
  if v is null then continue;end if;
  if private.attendance_v2_multirate_stage(p_organization_id,o.offer_id) is distinct from v then return '{"status":"denied"}'::jsonb;end if;
  if jsonb_array_length(cards)=20 then return '{"status":"held"}'::jsonb;end if;
  cards:=cards||jsonb_build_array(jsonb_build_object('caseId',v->'caseId','stage',v->'stage','expiresAt',v->'expiresAt','periodFrom',v->'periodFrom','periodUntil',v->'periodUntil'));
 end loop;
 return jsonb_build_object('status','ready','tasks',cards);
exception when data_exception or serialization_failure or deadlock_detected then return '{"status":"denied"}'::jsonb;
end $$;
create function public.read_attendance_v2_multirate_offer(p_organization_id uuid,p_offer_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v jsonb;begin v:=private.attendance_v2_multirate_stage(p_organization_id,p_offer_id);if v is null or private.attendance_v2_multirate_stage(p_organization_id,p_offer_id) is distinct from v then return '{"status":"denied"}'::jsonb;end if;return v;end $$;
create function public.confirm_attendance_v2_multirate_stage(p_organization_id uuid,p_offer_id uuid,p_action_id uuid,p_stage text,p_reauth_token text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare o private.attendance_v2_multirate_offers%rowtype;v jsonb;t timestamptz;g private.attendance_v2_privilege_events%rowtype;h private.attendance_v2_privilege_events%rowtype;basis jsonb;
begin
 v:=private.attendance_v2_multirate_stage(p_organization_id,p_offer_id);if v is null or (v->>'stage',v->>'actionId') is distinct from (p_stage,p_action_id::text) then return '{"status":"held"}'::jsonb;end if;
 select * into strict o from private.attendance_v2_multirate_offers where (organization_id,offer_id)=(p_organization_id,p_offer_id);
 -- Employer lock serializes approval/replacement/withdrawal (stage reader
 -- deliberately takes share, avoid upgrading contested lock in a writer).
 -- Bound proofs consume only inside the same atomic transaction.
 if private.consume_attendance_v2_bound_reauth('attendance_v2_privilege_decision',p_organization_id,p_offer_id,null,p_action_id,p_reauth_token) is distinct from true then return '{"status":"held"}'::jsonb;end if;
 if private.attendance_v2_multirate_stage(p_organization_id,p_offer_id) is distinct from v then raise check_violation;end if;
 t:=clock_timestamp();if p_stage='propose' then insert into private.attendance_v2_multirate_proposals values(o.offer_id,o.proposer_actor,o.proposer_person,o.proposer_grant,t);
 elsif p_stage='confirm' then insert into private.attendance_v2_multirate_confirmations values(o.offer_id,o.confirmer_actor,o.confirmer_person,o.confirmer_grant,t);
 else raise check_violation;end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
 values(p_organization_id,auth.uid(),'attendance_v2.multirate.'||p_stage,'attendance_v2_multirate',p_offer_id::text,auth.jwt()->>'session_id',p_action_id::text,'success',jsonb_build_object('verificationOnly',true,'modeVersion',o.mode_version));
 t:=clock_timestamp();basis:=private.attendance_v2_multirate_basis(o,t);g:=private.attendance_v2_multirate_grant(o,o.proposer_grant,'payroll-ordinary-value-propose',t);h:=private.attendance_v2_multirate_grant(o,o.confirmer_grant,'payroll-ordinary-value-confirm',t);
 t:=clock_timestamp();
 if (private.attendance_v2_privilege_current_event(o.proposer_grant,t)).version is distinct from o.proposer_grant or (private.attendance_v2_privilege_current_event(o.confirmer_grant,t)).version is distinct from o.confirmer_grant or t>=o.expires_at or private.attendance_v2_privilege_session_at(t) is distinct from true or basis is null or private.attendance_v2_month_close_hash(basis) is distinct from o.basis_pin
 or (g.holder_actor_id,g.holder_person_id,h.holder_actor_id,h.holder_person_id) is distinct from (o.proposer_actor,o.proposer_person,o.confirmer_actor,o.confirmer_person) then raise check_violation;end if;
 return jsonb_build_object('status',case p_stage when 'propose' then 'proposed' else 'confirmed' end);
exception when data_exception or no_data_found or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end $$;

create function private.withdraw_attendance_v2_multirate_offer(p_org uuid,p_offer uuid,p_basis uuid)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_multirate_offers%rowtype;
begin
 if p_basis is null then return false;end if;select * into strict o from private.attendance_v2_multirate_offers where (organization_id,offer_id)=(p_org,p_offer);
 perform 1 from private.attendance_v2_identity_employers where employer_id=o.employer_id for update;if not found then return false;end if;
 insert into private.attendance_v2_multirate_materials values(p_basis,o.offer_id,'withdrawal');insert into private.attendance_v2_multirate_withdrawals values(o.offer_id,p_basis,clock_timestamp());return true;
exception when no_data_found or integrity_constraint_violation or serialization_failure or deadlock_detected then return false;
end $$;

-- Match source-attested clock intervals against genuine native closed work.
-- Count and fixed components carry protected material lineage; no assertion
-- that a supplied visit/shift quantity was independently derived from V1.
create function private.attendance_v2_multirate_frame_lines(p_gross jsonb,p_frame jsonb,p_from date,p_until date)
returns jsonb language plpgsql immutable security invoker set search_path='' as $$
declare line jsonb;d jsonb;out_lines jsonb:='[]';lo bigint;hi bigint;hours bigint;native bigint;
begin
 for line in select value from jsonb_array_elements(p_gross->'lines') loop
  select x into strict d from jsonb_array_elements(p_frame->'actualDays') x where x->>'workDate'=line->>'date';
  if d->>'sourcePin' is null then return null;end if;
  if line->>'sourceOrigin'='native-duty-occurrence' and not exists(select 1 from jsonb_array_elements(d->'duties') q where (q->>'dutyId',q->>'dutyVersion')=(line->>'sourceRef',line->>'sourceVersion')) then return null;end if;
  if line->>'fromSecond' is not null then
   lo:=(line->>'fromSecond')::bigint;hi:=(line->>'untilSecond')::bigint;
   -- Each packet interval is split on duty/evidence/break boundaries; a
   -- partial overlap or unknown segment is held rather than reconstructed.
   if not exists(select 1 from jsonb_array_elements(d->'duties') q cross join lateral jsonb_array_elements(q->'evidence') x
     where (q->>'dutyId',q->>'dutyVersion')=(line->>'sourceRef',line->>'sourceVersion') and x->>'kind' in ('confirmed-attendance','confirmed-task') and (x->>'startSecond')::bigint<=lo and (x->>'endSecond')::bigint>=hi)
    or exists(select 1 from jsonb_array_elements(d->'duties') q cross join lateral jsonb_array_elements(q->'evidence') x where x->>'kind'='confirmed-break' and (x->>'startSecond')::bigint<hi and lo<(x->>'endSecond')::bigint) then return null;end if;
  end if;
  out_lines:=out_lines||jsonb_build_array(line||jsonb_build_object('closedDayPin',d->'sourcePin','quantityOrigin',case line->>'sourceOrigin' when 'native-interval' then 'native-interval-and-material' when 'native-visit-claim' then 'confirmed-native-visit-claim' when 'native-duty-occurrence' then 'native-duty-and-material' else 'independently-attested-material' end));
 end loop;
 -- An exclusively hourly base must cover all approved work once. Mixed
 -- monthly/daily/visit base needs separately confirmed contract allocation;
 -- its packet and all source quantities are explicitly independent materials.
 if not exists(select 1 from jsonb_array_elements(out_lines) x where x->>'kind'='base-pay' and x->>'unit'<>'hour') then
  select coalesce(sum((x->>'quantity')::bigint),0) into hours from jsonb_array_elements(out_lines) x where x->>'kind'='base-pay' and x->>'selected'='true';
  select coalesce(sum((x->>'workedSeconds')::bigint),0) into native from jsonb_array_elements(p_frame->'actualDays') x where (x->>'workDate')::date>=p_from and (x->>'workDate')::date<p_until;
  if hours<>native then return null;end if;
 end if;
 return out_lines;
exception when data_exception or no_data_found or too_many_rows then return null;
end $$;

-- Narrow same-calendar-day display for T27. The general legal time engine
-- stays authoritative; overnight/ambiguous duty cannot be classified here.
create function private.attendance_v2_multirate_baseline_frame(p_baselines jsonb,p_frame jsonb)
returns jsonb language plpgsql immutable security invoker set search_path='' as $$
declare b jsonb;d jsonb;outcome jsonb:='[]';daily bigint;work_day date;
begin
 for b in select value from jsonb_array_elements(p_baselines) loop
  select x into strict d from jsonb_array_elements(p_frame->'actualDays') x where x->>'workDate'=b->>'date';
  if d->'workedSeconds' is distinct from b->'workedSeconds' then return null;end if;
  work_day:=(b->>'date')::date;daily:=null;
  if p_frame->'rule'->>'regime'='ordinary' and p_frame->'rule'->>'dailyLimitSeconds'='28800'
   and not exists(select 1 from jsonb_array_elements(d->'duties') q where (to_timestamp((q->'span'->>'startSecond')::bigint) at time zone 'Asia/Tokyo')::date<>work_day or (to_timestamp((q->'span'->>'endSecond')::bigint-1) at time zone 'Asia/Tokyo')::date<>work_day)
   then daily:=greatest(0,(b->>'workedSeconds')::bigint-28800);end if;
  outcome:=outcome||jsonb_build_array(b||jsonb_build_object('dailyStatutoryExcessSeconds',daily));
 end loop;return outcome;
exception when data_exception or no_data_found or too_many_rows then return null;
end $$;
create function public.read_attendance_v2_multirate_candidate(p_organization_id uuid,p_close_case_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare ctx jsonb;frame_reply jsonb;frame jsonb;basis jsonb;o private.attendance_v2_multirate_offers%rowtype;lines jsonb;baselines jsonb;family text;visit_pin text;expires timestamptz;t timestamptz;g private.attendance_v2_privilege_events%rowtype;h private.attendance_v2_privilege_events%rowtype;dependency_before jsonb;
begin
 ctx:=private.attendance_v2_ordinary_payroll_candidate_context(p_organization_id,p_close_case_id);if ctx is null then return '{"status":"denied"}'::jsonb;end if;
 select x.* into strict o from private.attendance_v2_multirate_offers x join private.attendance_v2_multirate_confirmations c on c.offer_id=x.offer_id
 where (x.organization_id,x.employer_id,x.office_id,x.staff_id,x.binding_version,x.payroll_version,x.contract_id,x.period_from,x.period_until,x.close_case_id,x.close_version)=
 (p_organization_id,(ctx->>'employerId')::uuid,(ctx->>'officeId')::uuid,(ctx->>'staffId')::uuid,(ctx->>'bindingVersion')::bigint,(ctx->>'payrollVersion')::bigint,(ctx->>'contractId')::uuid,(ctx->>'periodStart')::date,(ctx->>'periodEndExclusive')::date,p_close_case_id,(ctx->>'sealVersion')::bigint)
 and not exists(select 1 from private.attendance_v2_multirate_offers n join private.attendance_v2_multirate_confirmations q on q.offer_id=n.offer_id where n.previous_id=x.offer_id)
 and not exists(select 1 from private.attendance_v2_multirate_withdrawals w where w.offer_id=x.offer_id)
 and (c.actor_id,c.person_id,c.grant_version)=(x.confirmer_actor,x.confirmer_person,x.confirmer_grant) and c.recorded_at<x.expires_at
 and exists(select 1 from private.attendance_v2_multirate_proposals p where (p.offer_id,p.actor_id,p.person_id,p.grant_version)=(x.offer_id,x.proposer_actor,x.proposer_person,x.proposer_grant) and p.recorded_at<=c.recorded_at);
 dependency_before:=private.attendance_v2_dependency_snapshot(o.organization_id,o.employer_id,o.office_id,o.staff_id,o.period_from,o.period_until,'payroll');
 if dependency_before->>'status' is distinct from 'observed' then return '{"status":"held"}'::jsonb;end if;
 t:=clock_timestamp();basis:=private.attendance_v2_multirate_basis(o,t);
 if basis is null or private.attendance_v2_month_close_hash(basis) is distinct from o.basis_pin or (select count(*) from private.attendance_v2_multirate_materials x where x.offer_id=o.offer_id and x.purpose in('source','independent','policy'))<>3 then return '{"status":"held"}'::jsonb;end if;
 g:=private.attendance_v2_multirate_grant(o,o.proposer_grant,'payroll-ordinary-value-propose',t);h:=private.attendance_v2_multirate_grant(o,o.confirmer_grant,'payroll-ordinary-value-confirm',t);
 if (g.holder_actor_id,g.holder_person_id,h.holder_actor_id,h.holder_person_id) is distinct from (o.proposer_actor,o.proposer_person,o.confirmer_actor,o.confirmer_person) then return '{"status":"held"}'::jsonb;end if;
 frame_reply:=private.attendance_v2_ordinary_calculation_frame(p_organization_id,p_close_case_id);
 if frame_reply->>'status' is distinct from 'ready' then return '{"status":"held"}'::jsonb;end if;frame:=frame_reply->'frame';
 expires:=least((ctx->>'expiresAt')::timestamptz,(frame_reply->>'expiresAt')::timestamptz);
 if exists(select 1 from jsonb_array_elements(basis->'closed'->'days') x where x ? 'sourceKind') then family:='visit-included';visit_pin:=private.attendance_v2_month_close_hash(basis->'closed');else family:='legacy-manual';end if;
 if private.attendance_v2_payroll_evidence_matches_time_frame(basis->'closed',frame,family,visit_pin) is distinct from true then return '{"status":"held"}'::jsonb;end if;
 lines:=private.attendance_v2_multirate_frame_lines(basis->'gross',frame,o.period_from,o.period_until);baselines:=private.attendance_v2_multirate_baseline_frame(basis->'contractBaselines',frame);if baselines is null or lines is null then return '{"status":"held"}'::jsonb;end if;
 -- Exact same current source/master/close, frame and authority before disclosure.
 if private.attendance_v2_multirate_basis(o,clock_timestamp()) is distinct from basis or private.attendance_v2_ordinary_calculation_frame(p_organization_id,p_close_case_id) is distinct from frame_reply
 or private.attendance_v2_ordinary_payroll_candidate_context(p_organization_id,p_close_case_id) is distinct from ctx or expires is null or clock_timestamp()>=expires
 or private.attendance_v2_privilege_session_at(clock_timestamp()) is distinct from true
 or private.attendance_v2_dependency_snapshot(o.organization_id,o.employer_id,o.office_id,o.staff_id,o.period_from,o.period_until,'payroll') is distinct from dependency_before then return '{"status":"denied"}'::jsonb;end if;
 t:=clock_timestamp();if t>=expires or private.attendance_v2_privilege_session_at(t) is distinct from true
 or (private.attendance_v2_privilege_current_event(o.proposer_grant,t)).version is distinct from o.proposer_grant
 or (private.attendance_v2_privilege_current_event(o.confirmer_grant,t)).version is distinct from o.confirmer_grant then return '{"status":"denied"}'::jsonb;end if;
 return jsonb_build_object('status','ready','caseId',p_close_case_id,'expiresAt',expires,'periodFrom',o.period_from,'periodUntil',o.period_until,
  'valuePin',private.attendance_v2_month_close_hash(jsonb_build_array(o.offer_id,o.basis_pin,frame->'framePin',ctx->'proof',case when (dependency_before->>'receiptCount')::bigint>0 then dependency_before->'pin' end)),
  'sourceKind','internal','formalPayroll',false,'closeVersion',o.close_version,'masterVersion',private.attendance_v2_month_close_hash(to_jsonb(o.master_selection_id)),'sourceSelectionVersion',private.attendance_v2_month_close_hash(to_jsonb(o.source_selection_id)),
  'candidate',private.attendance_v2_multirate_public_gross(((basis->'gross')-'lines')||jsonb_build_object('lines',lines)),'contractBaselines',baselines);
exception when no_data_found then return '{"status":"held"}'::jsonb;
 when data_exception or too_many_rows or serialization_failure or deadlock_detected then return '{"status":"denied"}'::jsonb;
end $$;

-- Navigation-only hint, not monetary availability or a candidate result.
-- Full current frame/source/master checks occur only on the detail route.
create function public.probe_attendance_v2_multirate_candidate(p_organization_id uuid,p_close_case_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare ctx jsonb;expiry timestamptz;
begin
 ctx:=private.attendance_v2_ordinary_payroll_candidate_context(p_organization_id,p_close_case_id);if ctx is null then return '{"status":"denied"}'::jsonb;end if;
 if not exists(select 1 from private.attendance_v2_multirate_offers x join private.attendance_v2_multirate_confirmations c on c.offer_id=x.offer_id
 where (x.organization_id,x.employer_id,x.office_id,x.staff_id,x.binding_version,x.payroll_version,x.contract_id,x.period_from,x.period_until,x.close_case_id,x.close_version)=
 (p_organization_id,(ctx->>'employerId')::uuid,(ctx->>'officeId')::uuid,(ctx->>'staffId')::uuid,(ctx->>'bindingVersion')::bigint,(ctx->>'payrollVersion')::bigint,(ctx->>'contractId')::uuid,(ctx->>'periodStart')::date,(ctx->>'periodEndExclusive')::date,p_close_case_id,(ctx->>'sealVersion')::bigint)
 and not exists(select 1 from private.attendance_v2_multirate_offers n join private.attendance_v2_multirate_confirmations q on q.offer_id=n.offer_id where n.previous_id=x.offer_id)
 and not exists(select 1 from private.attendance_v2_multirate_withdrawals w where w.offer_id=x.offer_id)) then return '{"status":"denied"}'::jsonb;end if;
 expiry:=(ctx->>'expiresAt')::timestamptz;
 if expiry is null or private.attendance_v2_ordinary_payroll_candidate_context(p_organization_id,p_close_case_id) is distinct from ctx or clock_timestamp()>=expiry then return '{"status":"denied"}'::jsonb;end if;
 return jsonb_build_object('status','ready','caseId',p_close_case_id,'expiresAt',expiry);
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return '{"status":"denied"}'::jsonb;
end $$;

-- #455 migration 54001 is the explicit predecessor. Capture only immutable
-- successful selection or withdrawal and exactly the dependent payroll month.
create function private.attendance_v2_multirate_capture_dependency()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_multirate_offers%rowtype;
begin
 select * into strict o from private.attendance_v2_multirate_offers x where x.offer_id=new.offer_id;
 perform private.attendance_v2_capture_dependency_change('payroll-rate',case tg_table_name when 'attendance_v2_multirate_confirmations' then 'multirate-confirm:' else 'multirate-withdraw:' end||o.offer_id::text,
 o.organization_id,o.employer_id,o.office_id,o.staff_id,o.period_from,o.period_until,'payroll');return new;
end $$;
create trigger attendance_v2_multirate_confirm_capture after insert on private.attendance_v2_multirate_confirmations for each row execute function private.attendance_v2_multirate_capture_dependency();
create trigger attendance_v2_multirate_withdraw_capture after insert on private.attendance_v2_multirate_withdrawals for each row execute function private.attendance_v2_multirate_capture_dependency();
revoke all on function private.attendance_v2_multirate_object_keys(jsonb,text[]),private.attendance_v2_multirate_decimal(text),private.attendance_v2_multirate_exact(numeric),private.attendance_v2_resolve_multirate(jsonb,jsonb,date,date),
 private.attendance_v2_multirate_basis(private.attendance_v2_multirate_offers,timestamptz),private.attendance_v2_multirate_grant(private.attendance_v2_multirate_offers,bigint,text,timestamptz),
 private.attendance_v2_multirate_available(private.attendance_v2_multirate_offers),private.admit_attendance_v2_multirate_offer(uuid,uuid,bigint,uuid,uuid,jsonb,text,uuid,uuid,uuid,uuid,bigint,bigint,timestamptz),
 private.attendance_v2_multirate_public_gross(jsonb),private.attendance_v2_multirate_stage(uuid,uuid),private.withdraw_attendance_v2_multirate_offer(uuid,uuid,uuid),private.attendance_v2_multirate_frame_lines(jsonb,jsonb,date,date),private.attendance_v2_multirate_baseline_frame(jsonb,jsonb),private.attendance_v2_multirate_capture_dependency(),
 public.list_attendance_v2_multirate_offers(uuid),public.read_attendance_v2_multirate_offer(uuid,uuid),public.confirm_attendance_v2_multirate_stage(uuid,uuid,uuid,text,text),public.read_attendance_v2_multirate_candidate(uuid,uuid),public.probe_attendance_v2_multirate_candidate(uuid,uuid)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.list_attendance_v2_multirate_offers(uuid),public.read_attendance_v2_multirate_offer(uuid,uuid),public.confirm_attendance_v2_multirate_stage(uuid,uuid,uuid,text,text),public.read_attendance_v2_multirate_candidate(uuid,uuid),public.probe_attendance_v2_multirate_candidate(uuid,uuid) to authenticated;
