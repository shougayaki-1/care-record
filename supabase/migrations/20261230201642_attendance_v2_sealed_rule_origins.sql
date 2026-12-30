-- #284 / N07. Bind the actual winning revision at seal time. The
-- immutable offer already retains every winning source and inheritance step.
-- A historical replay never substitutes a later (or inferred) setting.
create table private.attendance_v2_sealed_rule_evidence (
 result_version bigint primary key references private.attendance_v2_month_close_artifacts(result_version),
 rule_version bigint references private.attendance_v2_ordinary_rule_revisions(version),
 snapshot_pin text check(snapshot_pin~'^[a-f0-9]{64}$'),
 status text not null check(status in ('captured','unresolved','read-failed')),
 recorded_at timestamptz not null default clock_timestamp(),
 check((status='captured')=(rule_version is not null) and (status='captured')=(snapshot_pin is not null))
);
alter table private.attendance_v2_sealed_rule_evidence enable row level security;
alter table private.attendance_v2_sealed_rule_evidence force row level security;
revoke all on table private.attendance_v2_sealed_rule_evidence from public,anon,authenticated,service_role,mcp_import;
create trigger immutable before update or delete or truncate on private.attendance_v2_sealed_rule_evidence
 for each statement execute function private.attendance_v2_privilege_immutable();

create function private.attendance_v2_sealed_rule_basis(p_result bigint,p_rule bigint)
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object(
  'ruleVersion',r.version,'resultVersion',a.result_version,'caseId',a.case_id,
  'registeredAt',to_char(o.recorded_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
  'proposedAt',to_char(p.recorded_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
  'confirmedAt',to_char(r.confirmed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
  'effectiveFrom',o.effective_from,'effectiveUntil',o.effective_until,
  'assignment',o.assignment_version,'employment',o.employment_version,
  'offerId',o.offer_id,'items',o.items,'resolved',o.resolved)
 from private.attendance_v2_month_close_artifacts a
 join private.attendance_v2_month_close_cases c using(case_id)
 join private.attendance_v2_privilege_bindings b on b.version=c.binding_version
 join private.attendance_v2_ordinary_rule_offers o on
  (o.organization_id,o.employer_id,o.office_id,o.worker_id,o.mode_version,o.assignment_version,o.employment_version)
  =(a.organization_id,a.employer_id,a.office_id,a.worker_id,a.mode_version,b.assignment_version,b.employment_version)
 join private.attendance_v2_ordinary_rule_proposals p using(offer_id)
 join private.attendance_v2_ordinary_rule_revisions r using(offer_id)
 where a.result_version=p_result and r.version=p_rule
   and o.effective_from<=a.period_start and o.effective_until>=a.period_end_exclusive
   and o.recorded_at<=p.recorded_at and p.recorded_at<=r.confirmed_at and r.confirmed_at<=a.sealed_at
   and (p.actor_id,p.person_id,r.confirmed_by,r.confirmed_person)=(o.proposer_actor,o.proposer_person,o.confirmer_actor,o.confirmer_person)
   and o.resolved=private.resolve_attendance_v2_ordinary_rule_items(o.items,o.employer_id,o.worker_id,o.effective_from,o.effective_until)
$$;
revoke all on function private.attendance_v2_sealed_rule_basis(bigint,bigint) from public,anon,authenticated,service_role,mcp_import;

create function private.attendance_v2_capture_sealed_rule()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare
 c private.attendance_v2_month_close_cases%rowtype;
 b private.attendance_v2_privilege_bindings%rowtype;
 rule jsonb; basis jsonb; outcome text:='unresolved';
begin
 -- The original time seal is independent of future payroll eligibility.
 -- Record an unresolved source explicitly without selecting a fallback.
 begin
  select * into strict c from private.attendance_v2_month_close_cases where case_id=new.case_id;
  select * into strict b from private.attendance_v2_privilege_bindings where version=c.binding_version
   and (organization_id,employer_id,office_id,staff_id,binding_kind)
     =(new.organization_id,new.employer_id,new.office_id,new.worker_id,'worker');
  rule:=private.resolve_attendance_v2_ordinary_rule_version(
    new.organization_id,new.employer_id,new.office_id,new.worker_id,b.assignment_version,b.employment_version,
    new.period_start,new.period_end_exclusive,new.mode_version,null);
  if rule->>'status'='resolved' then
    basis:=private.attendance_v2_sealed_rule_basis(new.result_version,(rule->>'ruleVersion')::bigint);
    if basis is not null then outcome:='captured';end if;
  end if;
 exception when no_data_found or too_many_rows or data_exception or lock_not_available then
  basis:=null;outcome:='read-failed';
 end;
 insert into private.attendance_v2_sealed_rule_evidence(result_version,rule_version,snapshot_pin,status)
 values(new.result_version,(basis->>'ruleVersion')::bigint,private.attendance_v2_month_close_hash(basis),outcome);
 return new;
end $$;
revoke all on function private.attendance_v2_capture_sealed_rule() from public,anon,authenticated,service_role,mcp_import;
create trigger capture_sealed_rule after insert on private.attendance_v2_month_close_artifacts
 for each row execute function private.attendance_v2_capture_sealed_rule();

create function private.read_attendance_v2_sealed_rule(p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_result bigint)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare e private.attendance_v2_sealed_rule_evidence%rowtype; basis jsonb;
begin
 select h.* into strict e from private.attendance_v2_sealed_rule_evidence h
 join private.attendance_v2_month_close_artifacts a using(result_version)
 where (a.organization_id,a.employer_id,a.office_id,a.worker_id,a.result_version)=(p_org,p_employer,p_office,p_worker,p_result);
 if e.status<>'captured' then return jsonb_build_object('status',e.status);end if;
 basis:=private.attendance_v2_sealed_rule_basis(p_result,e.rule_version);
 if basis is null or private.attendance_v2_month_close_hash(basis) is distinct from e.snapshot_pin
 then return '{"status":"conflict"}'::jsonb;end if;
 return basis||'{"status":"replayed"}'::jsonb;
exception when no_data_found or too_many_rows then return null;
 when data_exception or lock_not_available then return '{"status":"read-failed"}'::jsonb;
end $$;
revoke all on function private.read_attendance_v2_sealed_rule(uuid,uuid,uuid,uuid,bigint) from public,anon,authenticated,service_role,mcp_import;

-- Reuse the existing history grant and projection, including its field
-- masking. Never expose which payroll months a rule was used to close.
create function public.read_attendance_v2_rule_history_evidence(p_organization_id uuid,p_grant_version bigint,p_rule_version bigint)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare original jsonb; times jsonb;
begin
 original:=public.read_attendance_v2_rule_history_version(p_organization_id,p_grant_version,p_rule_version);
 if original is null or (original->>'version')::bigint is distinct from p_rule_version then return null;end if;
 select jsonb_build_object(
   'registeredAt',to_char(o.recorded_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
   'proposedAt',to_char(p.recorded_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))
 into strict times from private.attendance_v2_ordinary_rule_revisions r
 join private.attendance_v2_ordinary_rule_offers o using(offer_id)
 join private.attendance_v2_ordinary_rule_proposals p using(offer_id)
 where (r.version,o.organization_id)=(p_rule_version,p_organization_id)
  and o.recorded_at<=p.recorded_at and p.recorded_at<=r.confirmed_at;
 if public.read_attendance_v2_rule_history_version(p_organization_id,p_grant_version,p_rule_version) is distinct from original
 then return null;end if;
 return original||times;
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end $$;
revoke all on function public.read_attendance_v2_rule_history_evidence(uuid,bigint,bigint)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_rule_history_evidence(uuid,bigint,bigint) to authenticated;

-- Read-only preflight for the private intake of a subsequent version. Reuse
-- the nine-item resolver, varying one item at a time against the same seal.
-- The 44h exception and weekly limit form one dependent pair. This result
-- cannot make an incomplete version acceptable for a calculation.
create function private.compare_attendance_v2_sealed_rule_items(
 p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_result bigint,p_observed jsonb,p_unread text[]
) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare original jsonb; item jsonb; item_key text; coupled text[]; trial jsonb; observed jsonb;
 flags jsonb:='{}'::jsonb; state text; existing_keys text[];
begin
 original:=private.read_attendance_v2_sealed_rule(p_org,p_employer,p_office,p_worker,p_result);
 if original->>'status' is distinct from 'replayed' or jsonb_typeof(p_observed) is distinct from 'array'
   or jsonb_array_length(p_observed)>18 or p_unread is null or array_position(p_unread,null) is not null
 then return null;end if;
 select array_agg(v->>'key') into existing_keys from jsonb_array_elements(original->'items') as v;
 if not (p_unread <@ existing_keys) or exists(select from jsonb_array_elements(p_observed) as v
   where v->>'key' is null or not ((v->>'key')=any(existing_keys))) then return null;end if;
 for item in select value from jsonb_array_elements(original->'items') loop
  item_key:=item->>'key';
  coupled:=case when item_key in ('weeklyLimitSeconds','special44Applicable')
    then array['weeklyLimitSeconds','special44Applicable'] else array[item_key] end;
  if p_unread && coupled then state:='read-failed';
  elsif exists(select from unnest(coupled) k where not exists(
    select from jsonb_array_elements(p_observed) v where v->>'key'=k)) then state:='missing';
  elsif exists(select from jsonb_array_elements(p_observed) v where v->>'key'=any(coupled)
    group by v->>'key' having count(*)<>1) then state:='conflict';
  else
    select jsonb_agg(v order by v->>'key') into trial from (
     select v from jsonb_array_elements(original->'items') v where not ((v->>'key')=any(coupled))
     union all select v from jsonb_array_elements(p_observed) v where (v->>'key')=any(coupled)
    ) q;
    observed:=private.resolve_attendance_v2_ordinary_rule_items(trial,p_employer,p_worker,
      (original->>'effectiveFrom')::date,(original->>'effectiveUntil')::date);
    state:=case when observed is null then 'conflict'
      when observed->'origins'->item_key is distinct from original->'resolved'->'origins'->item_key then 'changed'
      else 'matched' end;
  end if;
  flags:=flags||jsonb_build_object(item_key,state);
 end loop;
 return flags;
exception when data_exception then return null;
end $$;
revoke all on function private.compare_attendance_v2_sealed_rule_items(uuid,uuid,uuid,uuid,bigint,jsonb,text[])
 from public,anon,authenticated,service_role,mcp_import;
