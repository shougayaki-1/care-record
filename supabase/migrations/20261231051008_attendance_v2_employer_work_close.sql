-- #293. An employer may designate ONE existing payroll contract to cover
-- work under multiple approved assignments. No reader may supply that
-- decision. The *separate* #288 operator permits still govern aggregate
-- disclosure during closing. Keep local totals and source IDs local.
create table private.attendance_v2_combined_payroll (
 mandate_id uuid primary key references private.attendance_v2_statement_terms,
 organization_id uuid not null references public.organizations(id),
 payroll_version bigint not null references private.attendance_v2_identity_revisions(version),
 -- Exact assignment revisions and their corresponding formal office epochs.
 assignments bigint[] not null, modes bigint[] not null, designations bigint[] not null,
 authority_id uuid not null unique, independent_basis uuid not null unique,
 scope_from date not null,scope_until date not null,
 valid_until timestamptz not null, approved_at timestamptz not null,
 check(authority_id<>independent_basis and scope_from<scope_until and approved_at<valid_until
   and isfinite(scope_from) and isfinite(scope_until) and isfinite(valid_until)
   and isfinite(approved_at) and cardinality(assignments) between 2 and 64
   and array_ndims(assignments)=1 and array_lower(assignments,1)=1
   and array_ndims(modes)=1 and array_lower(modes,1)=1 and cardinality(assignments)=cardinality(modes)
   and array_ndims(designations)=1 and array_lower(designations,1)=1
   and cardinality(assignments)=cardinality(designations) and array_position(designations,null) is null
   and array_position(assignments,null) is null and array_position(modes,null) is null)
);
create table private.attendance_v2_combined_withdrawals (
 mandate_id uuid primary key references private.attendance_v2_combined_payroll,
 organization_id uuid not null references public.organizations(id),
 recorded_at timestamptz not null default clock_timestamp()
);
create table private.attendance_v2_combined_allocations (
 mandate_id uuid not null references private.attendance_v2_combined_payroll,
 organization_id uuid not null references public.organizations(id),
 result_version bigint not null references private.attendance_v2_multi_office_days(version),
 decision_id uuid not null unique, independent_basis uuid not null unique,
 approved_at timestamptz not null check(isfinite(approved_at)),
 primary key(mandate_id,result_version), check(decision_id<>independent_basis)
);
create index combined_allocation_version on private.attendance_v2_combined_allocations(result_version);
do $$declare rel text;begin
 foreach rel in array array['attendance_v2_combined_payroll','attendance_v2_combined_withdrawals','attendance_v2_combined_allocations'] loop
  execute format('alter table private.%I enable row level security',rel);
  execute format('alter table private.%I force row level security',rel);
  execute format('revoke all on private.%I from public,anon,authenticated,service_role,mcp_import',rel);
  execute format('create trigger immutable_combination before update or delete or truncate on private.%I
    for each statement execute function private.attendance_v2_privilege_immutable()',rel);
 end loop;
end$$;

-- The protected custody process supplies the employer's signed approval
-- and independent evidence for aggregate *pay*, never a login or tenant match.
create function private.attendance_v2_combination_record()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare t private.attendance_v2_statement_terms;s private.attendance_v2_payroll_source_offers;
 b private.attendance_v2_privilege_bindings; operation text; entry private.attendance_v2_combined_payroll;
begin
 select * into strict t from private.attendance_v2_statement_terms where
    (mandate_id,organization_id)=(new.mandate_id,new.organization_id);
 select * into strict s from private.attendance_v2_payroll_source_offers where offer_id=t.source_id and organization_id=t.organization_id;
 perform 1 from private.attendance_v2_identity_employers where employer_id=s.employer_id for update;
 if not found then raise check_violation;end if;
 if tg_table_name='attendance_v2_combined_payroll' then
  entry:=jsonb_populate_record(null::private.attendance_v2_combined_payroll,to_jsonb(new));
  select * into strict b from private.attendance_v2_privilege_bindings where version=s.binding_version;
  if s.source_kind<>'internal' or t.calculation<>'ordinary' or entry.payroll_version<>s.payroll_version
   or entry.approved_at>clock_timestamp() or entry.valid_until<=clock_timestamp() or entry.valid_until>t.valid_until
   or entry.authority_id in (t.policy_source,t.independent_basis) or entry.independent_basis in (t.policy_source,t.independent_basis)
   or not b.assignment_version=any(entry.assignments)
   or entry.modes[array_position(entry.assignments,b.assignment_version)]<>s.mode_version
   or exists(select from private.attendance_v2_statement_terms x where x.supersedes=t.mandate_id)
   or exists(select from private.attendance_v2_combined_payroll y
       join private.attendance_v2_statement_terms t2 using(mandate_id,organization_id)
       join private.attendance_v2_payroll_source_offers p on p.offer_id=t2.source_id
       where (p.employer_id,p.staff_id)=(s.employer_id,s.staff_id)
         and daterange(y.scope_from,y.scope_until,'[)') && daterange(entry.scope_from,entry.scope_until,'[)')
         and not exists(select from private.attendance_v2_combined_withdrawals w where w.mandate_id=y.mandate_id)
         and not exists(select from private.attendance_v2_statement_terms n where n.supersedes=y.mandate_id))
   or (select count(distinct a.version) from private.attendance_v2_identity_revisions a
       join private.attendance_v2_identity_revisions e on e.version=b.employment_version and e.entity_id=a.employment_contract_id
       join private.attendance_v2_office_controls c on (c.organization_id,c.state_version,c.mode)=
         (a.organization_id,entry.modes[array_position(entry.assignments,a.version)],'formal')
       join private.attendance_v2_privilege_events g on g.version=entry.designations[array_position(entry.assignments,a.version)]
         and (g.employer_id,g.organization_id,g.mode_version,g.kind)=(a.employer_id,a.organization_id,c.state_version,'responsible')
         and (private.attendance_v2_privilege_current_event(g.version,clock_timestamp())).version=g.version
       where a.version=any(entry.assignments) and (a.kind,a.employer_id,a.staff_id)=('assignment',s.employer_id,s.staff_id)
          and a.effective_from<entry.scope_until and (a.effective_until is null or a.effective_until>entry.scope_from))
        <>cardinality(entry.assignments)
  then raise check_violation;end if;
  operation:='authorize';
 else
  perform 1 from private.attendance_v2_combined_payroll where
   (mandate_id,organization_id)=(new.mandate_id,new.organization_id) for update;
  if not found then raise check_violation;end if;
  operation:='withdraw';
 end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(t.organization_id,auth.uid(),'attendance_v2.employer_payroll.'||operation,
    'attendance_v2_statement_terms',t.mandate_id::text,'success');
 return new;
end$$;
revoke all on function private.attendance_v2_combination_record() from public,anon,authenticated,service_role,mcp_import;
create trigger combined_payroll_entry before insert on private.attendance_v2_combined_payroll
 for each row execute function private.attendance_v2_combination_record();
create trigger combined_withdrawal before insert on private.attendance_v2_combined_withdrawals
 for each row execute function private.attendance_v2_combination_record();

-- The payroll approval explicitly names the #510 designation in every
-- contributing office. Authority to read an operator's screen is separate.
create function private.attendance_v2_combined_designations(
 a private.attendance_v2_combined_payroll,d date,stamp timestamptz)
returns boolean language plpgsql volatile strict security invoker set search_path='' as $$
declare
 r record; e private.attendance_v2_privilege_events; n integer:=0;
begin
 if stamp>=a.valid_until or stamp<a.approved_at or d<a.scope_from or d>=a.scope_until
  or exists(select from private.attendance_v2_combined_withdrawals where mandate_id=a.mandate_id)
  or exists(select from private.attendance_v2_statement_terms where supersedes=a.mandate_id) then return false;end if;
 for r in select i.*,w.person_id,idx.k from generate_subscripts(a.assignments,1) idx(k)
   join private.attendance_v2_identity_revisions i on i.version=a.assignments[idx.k]
   join private.attendance_v2_identity_staff w on (w.employer_id,w.staff_id)=(i.employer_id,i.staff_id)
   where i.effective_from<=d and (i.effective_until is null or i.effective_until>d)
 loop
  e:=private.attendance_v2_privilege_current_event(a.designations[r.k],stamp);
  if (e.organization_id,e.employer_id,e.mode_version,e.kind)
      is distinct from (r.organization_id,r.employer_id,a.modes[r.k],'responsible')
    or e.holder_person_id=r.person_id or not (e.scope_from<=d and d<e.scope_until)
    or not exists(select from private.attendance_v2_privilege_bindings b
      join private.attendance_v2_office_controls c on (c.organization_id,c.mode,c.state_version)=(b.organization_id,'formal',e.mode_version)
      where (b.version,b.organization_id,b.employer_id)=(e.binding_version,r.organization_id,r.employer_id)
      and b.valid_from<=d and d<b.valid_until
      and ((b.binding_kind='worker' and b.assignment_version=r.version and b.staff_id=r.staff_id)
        or (b.binding_kind='office-settings' and b.version=(private.attendance_v2_office_source_scope(
          r.organization_id,r.employer_id,d,d+1)->>'bindingVersion')::bigint)))
    or private.attendance_v2_privilege_binding_is_current(e.binding_version,stamp) is not true
    or private.attendance_v2_privilege_actor_is_current(e.employer_id,e.holder_staff_id,e.holder_actor_id,
        e.holder_person_id,e.holder_account_version,e.holder_authority_version,e.holder_incident_version,stamp) is not true
    or private.attendance_v2_ordinary_active_member(r.organization_id,e.holder_actor_id,stamp) is not true
  then return false;end if;
  n:=n+1;
 end loop;
 return n>1;
end$$;
revoke all on function private.attendance_v2_combined_designations(private.attendance_v2_combined_payroll,date,timestamptz)
 from public,anon,authenticated,service_role,mcp_import;

-- A signed employer allocation designates this ONE payroll contract for
-- the exact overlap version. Never infer the payer from work order,
-- duration or the person who closed a month. Revoking or superseding the
-- mandate also cancels every dependent monetary allocation.
create function private.attendance_v2_check_combined_allocation()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare a private.attendance_v2_combined_payroll; s private.attendance_v2_payroll_source_offers;
 d private.attendance_v2_multi_office_days;
begin
 select * into strict a from private.attendance_v2_combined_payroll where
   (mandate_id,organization_id)=(new.mandate_id,new.organization_id);
 select p.* into strict s from private.attendance_v2_payroll_source_offers p
   join private.attendance_v2_statement_terms t on p.offer_id=t.source_id where t.mandate_id=a.mandate_id;
 perform 1 from private.attendance_v2_identity_employers where employer_id=s.employer_id for no key update;
 select * into strict d from private.attendance_v2_multi_office_days where
    (organization_id,employer_id,worker_id,version)=(s.organization_id,s.employer_id,s.staff_id,new.result_version);
 if new.approved_at<a.approved_at or new.approved_at<d.recorded_at or new.approved_at>clock_timestamp()
    or new.decision_id in (a.authority_id,a.independent_basis) or new.independent_basis in (a.authority_id,a.independent_basis)
    or private.attendance_v2_combined_designations(a,d.work_date,clock_timestamp()) is not true
    or private.attendance_v2_current_multi_office_seconds(s.organization_id,s.employer_id,s.staff_id,d.work_date,d.version)
       is distinct from d.worked_seconds
    or (select sum((e#>>'{actual,workedSeconds}')::int) from jsonb_array_elements(d.sources) e)<=d.worked_seconds
 then raise check_violation;end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(a.organization_id,auth.uid(),'attendance_v2.employer_payroll.allocate',
   'attendance_v2_statement_terms',a.mandate_id::text,'success');
 return new;
end$$;
revoke all on function private.attendance_v2_check_combined_allocation() from public,anon,authenticated,service_role,mcp_import;
create trigger check_combined_allocation before insert on private.attendance_v2_combined_allocations
 for each row execute function private.attendance_v2_check_combined_allocation();

-- Preserve #288's union and original pin. Only a matching decision on the
-- exact live version can resolve #455's allocation hold. The payroll decision
-- changes the dependency pin, never the local attendance seal.
alter function private.attendance_v2_employer_day(uuid,uuid,uuid,uuid,bigint,bigint,date,bigint,boolean)
 rename to attendance_v2_elapsed_day;
create function private.attendance_v2_employer_day(p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,
 p_assignment bigint,p_employment bigint,p_day date,p_mode bigint,p_refresh boolean default false)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare result jsonb; decision record;
begin
 result:=private.attendance_v2_elapsed_day(p_org,p_employer,p_office,p_worker,p_assignment,p_employment,p_day,p_mode,p_refresh);
 if result->>'allocationPending' is distinct from 'true' then return result;end if;
 select a.mandate_id,x.decision_id,count(*) over() as matches into decision from private.attendance_v2_combined_allocations x
  join private.attendance_v2_combined_payroll a using(mandate_id,organization_id)
  join private.attendance_v2_statement_terms t using(mandate_id,organization_id)
  join private.attendance_v2_payroll_source_offers s on s.offer_id=t.source_id
  where x.result_version=(result->>'version')::bigint
    and (s.organization_id,s.employer_id,s.office_id,s.staff_id,s.mode_version)=(p_org,p_employer,p_office,p_worker,p_mode)
    and private.attendance_v2_combined_designations(a,p_day,clock_timestamp());
 if not found or decision.matches<>1 then return result;end if;
 return result||jsonb_build_object('allocationPending',false,'allocatedMandate',decision.mandate_id,
   'elapsedPin',result->'pin','pin',private.attendance_v2_month_close_hash(jsonb_build_array(result->'pin',decision)));
end$$;
revoke all on function private.attendance_v2_employer_day(uuid,uuid,uuid,uuid,bigint,bigint,date,bigint,boolean),
 private.attendance_v2_elapsed_day(uuid,uuid,uuid,uuid,bigint,bigint,date,bigint,boolean)
 from public,anon,authenticated,service_role,mcp_import;


-- Validate every contributing epoch and worker. The day ledger has its
-- own authoritative reread, including the versions of all remote inputs.
-- Only the employer's calculation adapter below may read the ranges.
create function private.attendance_v2_combined_day(
 s private.attendance_v2_payroll_source_offers, authority private.attendance_v2_combined_payroll,d date)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare b private.attendance_v2_privilege_bindings; stamp timestamptz:=clock_timestamp(); a record;
 n int:=0; item jsonb; row_data jsonb; v bigint; raw private.attendance_v2_multi_office_days;
begin
 if s.organization_id is distinct from authority.organization_id or s.payroll_version is distinct from authority.payroll_version
    or d<authority.scope_from or d>=authority.scope_until or d>=(stamp at time zone 'Asia/Tokyo')::date
    or private.attendance_v2_combined_designations(authority,d,stamp) is not true
    or exists(select from private.attendance_v2_statements z
      where (z.employer_id,z.worker_id)=(s.employer_id,s.staff_id) and z.period_start<=d and d<z.period_end
      and (z.organization_id,z.contract_id)<>(s.organization_id,s.contract_id)
      and exists(select from private.attendance_v2_statement_events e where e.statement_id=z.statement_id and e.stage='finalize'))
    or exists(select from private.attendance_v2_combined_withdrawals where mandate_id=authority.mandate_id)
    or exists(select from private.attendance_v2_statement_terms where supersedes=authority.mandate_id)
    or not exists(select from private.attendance_v2_statement_terms t where
     (t.mandate_id,t.source_id,t.organization_id)=(authority.mandate_id,s.offer_id,s.organization_id) and t.valid_until>stamp)
 then return null;end if;
 select * into strict b from private.attendance_v2_privilege_bindings where version=s.binding_version
  and (organization_id,staff_id,office_id,employer_id,payroll_version)=(s.organization_id,s.staff_id,s.office_id,s.employer_id,s.payroll_version);
 -- A second payroll identity or another employment requires explicit
 -- resolution. Never turn the employer total into two separate wages.
 for a in select x.* from private.attendance_v2_identity_live_revisions(s.employer_id,s.staff_id,stamp) x
   where x.kind in ('assignment','employment','payroll') and x.effective_from<=d
   and (x.effective_until is null or x.effective_until>d) order by x.organization_id,x.version loop
  if a.kind='payroll' and a.version<>s.payroll_version or a.kind='employment' and a.version<>b.employment_version
   then return null;end if;
  if a.kind<>'assignment' then continue;end if;
  if not a.version=any(authority.assignments) or not exists(select from private.attendance_v2_office_controls c
    where (c.organization_id,c.mode,c.state_version)=
      (a.organization_id,'formal',authority.modes[array_position(authority.assignments,a.version)]))
   then return null;end if;
  if a.organization_id<>s.organization_id then
   -- A paid absence or a pending conflicting absence at a contributing
   -- office cannot be represented by the payer's own single leave ledger.
   item:=private.attendance_v2_leave_seconds(a.organization_id,s.employer_id,s.staff_id,d);
   if item is null or item->>'source' is not null then return null;end if;
  end if;
  n:=n+1;
 end loop;
 if n<2 then return null;end if;
 row_data:=private.attendance_v2_employer_day(s.organization_id,s.employer_id,s.office_id,s.staff_id,
   b.assignment_version,b.employment_version,d,s.mode_version,false);
 if row_data->>'multiple' is distinct from 'true' then return null;end if;
 v:=(row_data->>'version')::bigint;
 select * into strict raw from private.attendance_v2_multi_office_days where
  (version,organization_id,employer_id,worker_id,work_date)=(v,s.organization_id,s.employer_id,s.staff_id,d);
 select x into strict item from jsonb_array_elements(raw.sources) x where x->>'organization'=s.organization_id::text;
 if jsonb_array_length(raw.sources)<>n or private.attendance_v2_month_close_hash(jsonb_build_array(v,raw.sources))
      is distinct from coalesce(row_data->>'elapsedPin',row_data->>'pin')
    or (row_data?'allocatedMandate' and row_data->>'allocatedMandate'<>authority.mandate_id::text) then return null;end if;
 return row_data||jsonb_build_object('local',item);
exception when no_data_found or too_many_rows or data_exception then return null;
end$$;
revoke all on function private.attendance_v2_combined_day(private.attendance_v2_payroll_source_offers,
 private.attendance_v2_combined_payroll,date) from public,anon,authenticated,service_role,mcp_import;

-- #510 custody appoints one responsible person on office-settings, not a
-- second holder on a worker binding. Accept that exact source binding only
-- if the employer has separately authorized the worker, every contributing
-- assignment and every mode. #288 still requires all current designations
-- held by the same independent person plus a separate, day-specific permit.
create function private.attendance_v2_combined_scope(
 c private.attendance_v2_month_close_cases,d date,src jsonb,stamp timestamptz)
returns boolean language sql volatile strict security invoker set search_path='' as $$
 select count(*)=1 from private.attendance_v2_combined_payroll a
 join private.attendance_v2_statement_terms t using(mandate_id,organization_id)
 join private.attendance_v2_payroll_source_offers p on p.offer_id=t.source_id
 where (a.organization_id,p.employer_id,p.office_id,p.staff_id,p.mode_version)=
      (c.organization_id,c.employer_id,c.office_id,c.worker_id,c.mode_version)
   and private.attendance_v2_combined_designations(a,d,stamp) and stamp<t.valid_until
   and not exists(select from private.attendance_v2_combined_withdrawals w where w.mandate_id=a.mandate_id)
   and not exists(select from private.attendance_v2_statement_terms n where n.supersedes=a.mandate_id)
   and not exists(select from jsonb_array_elements(src) r where
     ((r#>>'{actual,assignmentVersion}')::bigint=any(a.assignments)
       and a.modes[array_position(a.assignments,(r#>>'{actual,assignmentVersion}')::bigint)]=(r->>'mode')::bigint) is not true)
$$;
revoke all on function private.attendance_v2_combined_scope(private.attendance_v2_month_close_cases,date,jsonb,timestamptz)
 from public,anon,authenticated,service_role,mcp_import;
create or replace function private.attendance_v2_multi_office_authority(
 c private.attendance_v2_month_close_cases,t private.attendance_v2_multi_office_tasks,src jsonb
) returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare a jsonb; e private.attendance_v2_privilege_events%rowtype; target private.attendance_v2_privilege_events%rowtype;
 at_time timestamptz:=clock_timestamp(); person uuid;
begin
 if src is null or jsonb_array_length(src)<>cardinality(t.designations)
  or t.case_id<>c.case_id or t.work_date<c.period_start or t.work_date>=c.period_start+interval '1 month'
  or c.expires_at<=at_time or c.operator_id=t.reviewer then return false;end if;
 target:=private.attendance_v2_privilege_current_event(c.read_grant,at_time);
 if target.holder_actor_id is distinct from c.operator_id or target.subject_person_id is null
  or (private.attendance_v2_privilege_current_event(c.finalize_grant,at_time)).holder_actor_id is distinct from c.operator_id
  or private.attendance_v2_ordinary_active_member(c.organization_id,c.operator_id,at_time) is not true
  or exists(select from private.attendance_v2_month_close_artifacts where case_id=c.case_id) then return false;end if;
 for a in select value from jsonb_array_elements(src) loop
  select x.* into strict e from private.attendance_v2_privilege_events x
   join private.attendance_v2_privilege_bindings b on b.version=x.binding_version
   where x.version=any(t.designations) and x.kind='responsible' and x.holder_actor_id=t.reviewer
    and (x.organization_id,x.employer_id,x.mode_version)=((a->>'organization')::uuid,c.employer_id,(a->>'mode')::bigint)
    and (b.organization_id,b.employer_id,b.office_id)=
        (x.organization_id,c.employer_id,(a->>'office')::uuid)
    and ((b.staff_id,b.binding_kind)=(c.worker_id,'worker') or
      (b.binding_kind='office-settings' and b.version=(a->>'binding')::bigint
       and private.attendance_v2_combined_scope(c,t.work_date,src,at_time)))
    and x.scope_from<=t.work_date and x.scope_until>t.work_date
    and b.valid_from<=t.work_date and b.valid_until>t.work_date
    and (private.attendance_v2_privilege_current_event(x.version,at_time)).version=x.version
    and private.attendance_v2_privilege_binding_is_current(b.version,at_time)
    and private.attendance_v2_privilege_actor_is_current(x.employer_id,x.holder_staff_id,x.holder_actor_id,
      x.holder_person_id,x.holder_account_version,x.holder_authority_version,x.holder_incident_version,at_time)
    and private.attendance_v2_ordinary_active_member(x.organization_id,t.reviewer,at_time);
  if e.holder_person_id in (target.holder_person_id,target.subject_person_id)
   or (person is not null and person<>e.holder_person_id) then return false;end if;
  person:=e.holder_person_id;
 end loop;
 return person is not null;
exception when no_data_found or too_many_rows then return false;
end$$;
create or replace function public.request_attendance_v2_multi_office(p_org uuid,p_case uuid,p_day date)
returns boolean language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_month_close_cases%rowtype; t private.attendance_v2_multi_office_tasks%rowtype;
 pin jsonb; src jsonb; now_at timestamptz; issuer private.attendance_v2_privilege_events%rowtype;
begin
 if p_day is null or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true then return false;end if;
 select * into c from private.attendance_v2_month_close_cases
  where (case_id,operator_id,organization_id)=(p_case,auth.uid(),p_org) and expires_at>clock_timestamp()
   and p_day>=period_start and p_day<period_start+interval '1 month';
 if not found then return false;end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=c.employer_id for no key update;
 pin:=private.attendance_v2_month_close_grants(c);
 if pin is null or exists(select from private.attendance_v2_month_close_artifacts where case_id=c.case_id)
  then return false;end if;
 insert into private.attendance_v2_total_requests(case_id,work_date) values(c.case_id,p_day) on conflict do nothing;
 if found then
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
   values(p_org,auth.uid(),'attendance_v2.multi_office.request','attendance_v2_month_close_case',p_case::text,'success');
 end if;
 now_at:=clock_timestamp();
 issuer:=private.attendance_v2_privilege_current_event(
  (pin #>> '{read,designationVersion}')::bigint,now_at);
 if issuer.kind='responsible' and issuer.holder_actor_id<>auth.uid() then
  t.case_id:=c.case_id; t.work_date:=p_day; t.reviewer:=issuer.holder_actor_id;
  src:=private.attendance_v2_multi_office_sources(p_org,c.employer_id,c.worker_id,p_day);
  select array_agg(e.version order by e.organization_id) into t.designations
   from private.attendance_v2_privilege_events e
   join private.attendance_v2_privilege_bindings b on b.version=e.binding_version
   join jsonb_array_elements(src) a on (e.organization_id,b.office_id)=((a->>'organization')::uuid,(a->>'office')::uuid)
   where e.employer_id=c.employer_id and ((b.staff_id,b.binding_kind)=(c.worker_id,'worker') or
    (b.binding_kind='office-settings' and b.version=(a->>'binding')::bigint))
    and e.kind='responsible' and e.holder_actor_id=t.reviewer
    and (private.attendance_v2_privilege_current_event(e.version,now_at)).version=e.version;
  if issuer.version=any(t.designations) and private.attendance_v2_multi_office_authority(c,t,src) is true then
   insert into private.attendance_v2_multi_office_tasks(case_id,work_date,reviewer,designations)
    values(c.case_id,p_day,t.reviewer,t.designations) on conflict(case_id,work_date) do nothing;
  end if;
 end if;
 if private.attendance_v2_month_close_grants(c) is distinct from pin or c.expires_at<=clock_timestamp()
  then raise exception using errcode='40001',message='case changed';end if;
 return true;
end$$;

-- Keep the closing operator's local projection separate from the private
-- employer pin. The signed employer scope is revalidated here. Never
-- require a daily *read* approval to seal a local subtotal. A separate
-- operator permit remains mandatory for actually viewing any total.
alter function private.attendance_v2_month_close_manifest(private.attendance_v2_month_close_cases)
 rename to attendance_v2_local_month_manifest;
create function private.attendance_v2_month_close_manifest(c private.attendance_v2_month_close_cases)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 original jsonb; d date; row_value jsonb; facts jsonb; source jsonb; seal_at timestamptz;
 b private.attendance_v2_privilege_bindings; s private.attendance_v2_payroll_source_offers;
 authz private.attendance_v2_combined_payroll; revision bigint; total bigint:=0; missing int:=0;
 entries jsonb:='[]'::jsonb; found_multi boolean:=false;
begin
 original:=private.attendance_v2_local_month_manifest(c);
 if original is null then return null;end if;
 select sealed_at into seal_at from private.attendance_v2_month_close_artifacts where case_id=c.case_id;
 -- Preserve exact historical artifacts. Additional pay authority is never
 -- attached to a previously closed month by substituting newer information.
 if seal_at is not null and not exists(select from private.attendance_v2_month_close_artifacts x,
    jsonb_array_elements(x.days) y where x.case_id=c.case_id and y?'employerPin') then return original;end if;
 select * into strict b from private.attendance_v2_privilege_bindings where version=c.binding_version;
 select x.* into authz from private.attendance_v2_combined_payroll x
   join private.attendance_v2_statement_terms t using(mandate_id,organization_id)
   join private.attendance_v2_payroll_source_offers p on p.offer_id=t.source_id
   where (x.organization_id,p.employer_id,p.office_id,p.staff_id,p.mode_version)=
      (c.organization_id,c.employer_id,c.office_id,c.worker_id,c.mode_version)
    and x.scope_from<c.period_start+interval '1 month' and x.scope_until>c.period_start
    and not exists(select from private.attendance_v2_combined_withdrawals w where w.mandate_id=x.mandate_id)
    and not exists(select from private.attendance_v2_statement_terms n where n.supersedes=x.mandate_id)
   order by x.approved_at desc limit 1;
 if not found then return original;end if;
 select p.* into strict s from private.attendance_v2_statement_terms t
    join private.attendance_v2_payroll_source_offers p on p.offer_id=t.source_id
    where t.mandate_id=authz.mandate_id;
 for row_value in select x from jsonb_array_elements(original->'days') with ordinality a(x,i) order by i loop
  d:=(row_value->>'day')::date;
  if exists(select from private.attendance_v2_identity_live_revisions(c.employer_id,c.worker_id,clock_timestamp()) a
    where a.kind='assignment' and a.version<>b.assignment_version and a.effective_from<=d
      and (a.effective_until is null or a.effective_until>d)) then
    found_multi:=true;
    facts:=private.attendance_v2_combined_day(s,authz,d);
    revision:=(facts->>'version')::bigint;
    source:=facts->'local';
    if facts->>'pin' is null then row_value:=null;
    else
     row_value:=private.attendance_v2_month_close_work_day(d,source->'actual',b.assignment_version,b.employment_version);
     if source->>'origin'='care_records' then
       row_value:=row_value||jsonb_build_object('sourceKind','visit-duty','sourcePin',source->'sourcePin');
     end if;
     row_value:=row_value||jsonb_build_object('employerPin',coalesce(facts->'elapsedPin',facts->'pin'),
       'employerVersion',revision,'mandate',authz.mandate_id);
    end if;
  end if;
  if row_value->>'confirmedWorkedSeconds' is null then
    missing:=missing+1;row_value:=jsonb_build_object('day',d,'state','unconfirmed');
  else total:=total+(row_value->>'confirmedWorkedSeconds')::int;end if;
  entries:=entries||jsonb_build_array(row_value);
 end loop;
 if not found_multi then return original;end if;
 return jsonb_build_object('days',entries,'missingDays',missing,
   'confirmedWorkedSeconds',case when missing=0 then total end);
exception when no_data_found or too_many_rows or data_exception then return null;
end$$;
revoke all on function private.attendance_v2_local_month_manifest(private.attendance_v2_month_close_cases),
 private.attendance_v2_month_close_manifest(private.attendance_v2_month_close_cases) from public,anon,authenticated,service_role,mcp_import;

-- Legacy single-rate lines cannot consume a local subtotal after a
-- consolidated close, even if all component sources are manual.
create or replace function private.attendance_v2_legacy_ordinary_month_sources(p_days jsonb)
returns boolean language sql immutable strict security invoker set search_path='' as $$
 select case when jsonb_typeof(p_days)='array' then jsonb_array_length(p_days)>0
   and not exists(select from jsonb_array_elements(p_days) a(v)
    where jsonb_typeof(v) is distinct from 'object' or v ?| array['sourceKind','employerPin'])
 else false end
$$;

-- Keep the interval union from #288 at its original second resolution.
-- The spans are separate duties. A gap is neither worked time nor a
-- verified rest. Only an explicitly confirmed break may count as rest.
create function private.attendance_v2_combined_intervals(facts jsonb,d date)
returns jsonb language plpgsql stable strict security invoker set search_path='' as $$
declare
 ranges int8multirange:=(facts->>'spans')::int8multirange; span int8range;
 start_of_day bigint:=extract(epoch from d::timestamp at time zone 'Asia/Tokyo')::bigint;
 first_second bigint; previous bigint; worked int:=0; evidence jsonb:='[]'::jsonb;
begin
 if facts->'allocationPending' is distinct from 'false'::jsonb or facts->>'pin' is null or ranges is null then return null;end if;
 for span in select unnest(ranges) loop
   if lower(span)<=start_of_day or upper(span)>=start_of_day+86400 or lower_inf(span) or upper_inf(span)
      then return null;end if;
   if previous is not null then
     evidence:=evidence||jsonb_build_object('kind','between-duties','startSecond',previous,'endSecond',lower(span));
   end if;
   evidence:=evidence||jsonb_build_object('kind','confirmed-attendance','startSecond',lower(span),'endSecond',upper(span));
   first_second:=coalesce(first_second,lower(span));previous:=upper(span);
   worked:=worked+upper(span)-lower(span);
 end loop;
 if worked<=0 or worked is distinct from (facts->>'workedSeconds')::int or jsonb_array_length(evidence)>128 then return null;end if;
 return jsonb_build_object('workDate',d,'sourcePin',facts->'pin','employerVersion',facts->'version',
    'sourceKind',case when facts#>>'{local,origin}'='care_records' then 'visit-duty' else 'manual' end,
    'explicitNonwork',false,'workedSeconds',worked,'duties',jsonb_build_array(jsonb_build_object(
        'span',jsonb_build_object('startSecond',first_second,'endSecond',previous),'evidence',evidence)));
exception when data_exception then return null;
end$$;
revoke all on function private.attendance_v2_combined_intervals(jsonb,date) from public,anon,authenticated,service_role,mcp_import;

-- The local month still proves every local day. The payer's own ordinary
-- grants (including the full external/roster window) are checked in addition
-- to the mandate for employer-wide arithmetic. This private frame must not
-- be returned by any time, payroll-candidate or self-service RPC.
create function private.attendance_v2_combined_card(
 t private.attendance_v2_statement_terms,s private.attendance_v2_payroll_source_offers,ctx jsonb)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 id uuid:=(ctx->>'caseId')::uuid; org uuid:=s.organization_id;
 a private.attendance_v2_month_close_artifacts; authz private.attendance_v2_combined_payroll;
 grant_pin jsonb; external_grant jsonb; external_day jsonb; rules jsonb; cal jsonb; roster jsonb;
 b private.attendance_v2_privilege_bindings; bounds record; person uuid; legacy uuid; shift_pins jsonb;
 sealed jsonb; saved jsonb; row_value jsonb; day_key date; facts jsonb; total int:=0;
 actuals jsonb:='[]'::jsonb; other jsonb:='[]'::jsonb; local_days jsonb:='[]'::jsonb;
 frame jsonb; basis jsonb; money jsonb; approval jsonb; calendar_days jsonb; work_type text; duty jsonb; duty_rows jsonb; evidence_rows jsonb;
begin
 select * into authz from private.attendance_v2_combined_payroll x
   where x.mandate_id=t.mandate_id and x.organization_id=org for share;
 if not found then return public.read_attendance_v2_ordinary_payroll_candidate_case(org,id);end if;
 if (t.source_id,s.payroll_version,t.calculation) is distinct from (s.offer_id,authz.payroll_version,'ordinary')
   or clock_timestamp()>=authz.valid_until or not auth.uid()=any(t.actors)
   or exists(select from private.attendance_v2_combined_withdrawals where mandate_id=t.mandate_id)
   or ctx is distinct from private.attendance_v2_ordinary_payroll_candidate_context(org,id)
 then return null;end if;
 a:=private.attendance_v2_ordinary_calculation_sealed_case(org,id);
 if (a.organization_id,a.employer_id,a.office_id,a.worker_id,a.mode_version,a.result_version)
    is distinct from (org,s.employer_id,s.office_id,s.staff_id,s.mode_version,(ctx->>'sealVersion')::bigint)
   then return null;end if;
 select * into strict b from private.attendance_v2_privilege_bindings where version=s.binding_version;
 rules:=private.resolve_attendance_v2_ordinary_rule_version(org,s.employer_id,s.office_id,s.staff_id,
  b.assignment_version,b.employment_version,a.period_start,a.period_end_exclusive,s.mode_version,null);
 if rules->>'status' is distinct from 'resolved' or rules->>'regime' is distinct from 'ordinary' then return null;end if;
 select * into strict bounds from private.attendance_v2_period_bounds(a.period_start,a.period_start,
   (rules->>'weekStartsOn')::int,(rules#>>'{monthlyOvertimePeriod,startDay}')::int);
 if bounds.hi-bounds.lo not between 1 and 80 or bounds.hi>(clock_timestamp() at time zone 'Asia/Tokyo')::date
  or not exists(select from private.attendance_v2_identity_live_revisions(s.employer_id,s.staff_id,clock_timestamp()) r
   where r.kind='assignment' and r.version<>b.assignment_version and r.effective_from<bounds.hi
    and (r.effective_until is null or r.effective_until>bounds.lo))
 then return public.read_attendance_v2_ordinary_payroll_candidate_case(org,id);end if;
 grant_pin:=private.attendance_v2_ordinary_calculation_grant(a,'attendance-ordinary-calculation-read',bounds.lo,bounds.hi);
 external_grant:=private.attendance_v2_ordinary_calculation_grant(a,'attendance-external-work-view-confirmed',bounds.lo,bounds.hi);
 if grant_pin is null or external_grant is null
    or (grant_pin->>'assignmentVersion',grant_pin->>'employmentVersion')
      is distinct from (b.assignment_version::text,b.employment_version::text)
    or private.resolve_attendance_v2_ordinary_rule_version(org,s.employer_id,s.office_id,s.staff_id,
      b.assignment_version,b.employment_version,bounds.lo,bounds.hi,s.mode_version,(rules->>'ruleVersion')::bigint)
      is distinct from rules
    or exists(select from private.attendance_v2_identity_incident_state(s.employer_id,s.staff_id,bounds.lo,bounds.hi,clock_timestamp()) i where i.blocked)
 then return null;end if;
 sealed:=private.read_attendance_v2_confirmed_month_artifact(org,s.employer_id,s.office_id,s.staff_id,a.period_start,a.result_version);
 if sealed is null then return null;end if;
 select i.person_id,r.legacy_staff_id into strict person,legacy
    from private.attendance_v2_identity_revisions r join private.attendance_v2_identity_staff i
    on (i.employer_id,i.staff_id)=(r.employer_id,r.staff_id)
    where r.version=b.assignment_version and (r.organization_id,r.employer_id,r.staff_id)=(org,s.employer_id,s.staff_id);
 roster:=private.attendance_v2_complete_schedule_snapshot(org,s.employer_id,s.office_id,s.staff_id,
   person,b.assignment_version,b.employment_version,legacy,bounds.lo,bounds.hi,s.mode_version);
 cal:=private.resolve_attendance_v2_holiday_calendar(org,s.employer_id,s.office_id,s.staff_id,
   b.assignment_version,b.employment_version,bounds.lo,bounds.hi,s.mode_version,null);
 if cal->>'status' is distinct from 'approved' or cal->'ruleVersion' is distinct from rules->'ruleVersion'
   or roster->'versionPins' is null then return null;end if;
 select coalesce(jsonb_agg(x order by x->>'day'),'[]'::jsonb) into shift_pins
   from jsonb_array_elements(roster->'versionPins') x
   where exists(select from jsonb_array_elements(cal->'days') y
           where y->>'basis'='shift_designation' and y->'day'=x->'day');
 if cal->'scheduleApprovalPins' is distinct from shift_pins
  or jsonb_array_length(shift_pins)<>(select count(*) from jsonb_array_elements(cal->'days') y where y->>'basis'='shift_designation')
 then return null;end if;
 for day_key in select bounds.lo+i from generate_series(0,bounds.hi-bounds.lo-1) i loop
  saved:=null;facts:=null;
  if day_key>=a.period_start and day_key<a.period_end_exclusive then
   select x into strict saved from jsonb_array_elements(sealed->'days') x where x->'day'=to_jsonb(day_key);
  end if;
  if exists(select from private.attendance_v2_identity_live_revisions(s.employer_id,s.staff_id,clock_timestamp()) r
    where r.kind='assignment' and r.version<>b.assignment_version and r.effective_from<=day_key
    and (r.effective_until is null or r.effective_until>day_key)) then
    facts:=private.attendance_v2_combined_day(s,authz,day_key);
    row_value:=private.attendance_v2_combined_intervals(facts,day_key);
    if row_value is null or (saved is not null and
      (saved->'employerPin',saved->'employerVersion',saved->'mandate',saved->'confirmedWorkedSeconds')
       is distinct from (coalesce(facts->'elapsedPin',facts->'pin'),facts->'version',to_jsonb(t.mandate_id),facts->'localSeconds'))
      or (private.attendance_v2_leave_seconds(org,s.employer_id,s.staff_id,day_key))->'source' is distinct from 'null'::jsonb
    then return null;end if;
  else
    row_value:=private.read_attendance_v2_approved_actual_day(org,s.employer_id,s.office_id,s.staff_id,
      b.assignment_version,b.employment_version,day_key,s.mode_version);
    if row_value->>'status' is distinct from 'confirmed' or row_value->>'sourcePin' is null
       or (saved is not null and (saved->'confirmedWorkedSeconds',saved->'approvedRevision')
           is distinct from (row_value->'workedSeconds',row_value->'approvalRevision')) then return null;end if;
    work_type:=row_value->>'sourceKind';
    if work_type not in ('confirmed-nonwork','manual','visit-duty')
       or (work_type='manual' and saved is not null and (saved?'sourceKind' or saved->>'state' is distinct from 'work'
         or saved->'sourceRevision' is distinct from row_value->'sourceRevision'))
       or (work_type='visit-duty' and saved is not null and (saved->>'sourceKind' is distinct from 'visit-duty'
         or saved->'sourcePin' is distinct from row_value->'sourcePin')) then return null;end if;
    if work_type='confirmed-nonwork' and (saved?'sourceKind' or
       (row_value->'explicitNonwork'='true'::jsonb and private.resolve_attendance_v2_office_source_selection(
          org,s.employer_id,s.office_id,day_key,day_key+1,s.mode_version)->>'sourceSelection'='care_records'))
    then work_type:='visit-duty-nonwork';end if;
   duty_rows:='[]'::jsonb;
   for duty in select v from pg_catalog.jsonb_array_elements(row_value->'duties') x(v) loop
    select pg_catalog.jsonb_agg((x.v-'reference')||pg_catalog.jsonb_build_object('reference',
      private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(row_value->'sourcePin',x.v->'reference'))) order by x.i)
     into evidence_rows from pg_catalog.jsonb_array_elements(duty->'evidence') with ordinality x(v,i);
    duty_rows:=duty_rows||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'dutyId',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(duty->'dutyId',row_value->'sourcePin')),
     'dutyVersion',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(duty->'dutyVersion',row_value->'sourcePin')),
     'span',duty->'span','evidence',evidence_rows));
   end loop;
    row_value:=jsonb_build_object('workDate',day_key,'workedSeconds',row_value->'workedSeconds','sourceKind',work_type,
      'sourcePin',row_value->'sourcePin','duties',duty_rows,'explicitNonwork',row_value->'explicitNonwork');
  end if;
  if saved is not null then
   total:=total+(row_value->>'workedSeconds')::int;
   local_days:=local_days||jsonb_build_array(row_value||jsonb_build_object('workedSeconds',saved->'confirmedWorkedSeconds',
     'sourcePin',coalesce(facts#>'{local,sourcePin}',row_value->'sourcePin')));
  end if;
  actuals:=actuals||jsonb_build_array(row_value);
  external_day:=private.read_attendance_v2_external_work_confirmed_day(org,day_key,
      (external_grant->>'grantVersion')::bigint,(external_grant->>'bindingVersion')::bigint);
  if external_day->>'status' is distinct from 'confirmed-evidence' or external_day->'workDate' is distinct from to_jsonb(day_key)
   or external_day->>'kind' is distinct from 'no-external-work' or external_day->'intervals' is distinct from '[]'::jsonb
    then return null;end if;
  other:=other||jsonb_build_array(jsonb_build_object('workDate',day_key,'kind','no-external-work',
   'sourcePin',private.attendance_v2_month_close_hash(external_day)));
 end loop;
 -- Preserve the approval-time calendar including later compensatory rest
 -- (which does not move a statutory holiday).
  approval:=pg_catalog.jsonb_build_object(
    'employerId',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(a.employer_id)),
    'workerId',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(a.employer_id,a.worker_id)),
    'calendarRevision',cal->'calendarVersionPin','ruleRevision',rules->>'ruleVersion',
    'scheduleRevision',roster->'scheduleRevision');
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('dateJst',x.v->'day','basis',x.v->'basis',
    'evidenceRef',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(cal->'calendarVersionPin',x.v->'day',x.v->'evidenceRef')),
    'statutoryHoliday',x.v->'statutoryHoliday','scheduledHoliday',x.v->'scheduledHoliday','publicHoliday',x.v->'publicHoliday',
    'officeHoliday',x.v->'officeHoliday','specialPremiumDay',x.v->'specialPremiumDay') order by x.i)
   into calendar_days from pg_catalog.jsonb_array_elements(cal->'days') with ordinality x(v,i);
 frame:=jsonb_build_object('caseId',id,'periodStart',a.period_start,'periodEndExclusive',a.period_end_exclusive,
    'sealVersion',a.result_version,'sealedWorkedSeconds',total,'mandate',t.mandate_id,
    'window',jsonb_build_object('startSecond',extract(epoch from bounds.lo::timestamp at time zone 'Asia/Tokyo')::bigint,
     'endSecond',extract(epoch from bounds.hi::timestamp at time zone 'Asia/Tokyo')::bigint),
    'actualDays',actuals,'externalDays',other,
   'rule',pg_catalog.jsonb_build_object('regime',rules->'regime','ruleVersion',rules->'ruleVersion','contextVersion',rules->'contextVersion',
    'weekStartsOn',rules->'weekStartsOn','dailyLimitSeconds',rules->'dailyLimitSeconds','weeklyLimitSeconds',rules->'weeklyLimitSeconds',
    'nightWindow',rules->'nightWindow','monthlyOvertimePeriod',rules->'monthlyOvertimePeriod',
    'crossWeekAllocation',rules->'crossWeekAllocation','payrollBoundaryAllocation',rules->'payrollBoundaryAllocation'),
    'calendar',jsonb_build_object('scope',approval,'state','approved','days',calendar_days,
      'adjustments',(select coalesce(jsonb_agg(jsonb_build_object('verification','trusted_adapter_verified','scope',approval,
       'kind',x->'kind','evidenceRef',private.attendance_v2_month_close_hash(x),'originalDateJst',x->'originalDay','replacementDateJst',x->'replacementDay',
       'originalDayRef',oa->'evidenceRef','replacementDayRef',ob->'evidenceRef',
       'decidedAtEpochMicroseconds',(extract(epoch from (x->>'decidedAt')::timestamptz)*1000000)::bigint::text,
       'originalDutyEndedAtEpochMicroseconds',(extract(epoch from (x->>'originalDutyEndedAt')::timestamptz)*1000000)::bigint::text)
        order by x->>'originalDay'),'[]'::jsonb)
       from jsonb_array_elements(cal->'adjustments') x
       join jsonb_array_elements(calendar_days) oa on oa->'dateJst'=x->'originalDay'
       join jsonb_array_elements(calendar_days) ob on ob->'dateJst'=x->'replacementDay')),
    'approvedBasis',private.attendance_v2_month_close_hash(jsonb_build_array(authz,cal->'versionPins',roster->'versionPins')));
 basis:=private.resolve_attendance_v2_payroll_ordinary_value(org,s.employer_id,s.office_id,s.staff_id,s.binding_version,
   s.payroll_version,s.contract_id,a.period_start,a.period_end_exclusive,null);
 if basis#>'{basis,closed}' is distinct from sealed or basis->'ruleVersion' is distinct from rules->'ruleVersion'
   or private.attendance_v2_payroll_evidence_matches_time_frame(sealed,frame||jsonb_build_object(
       'actualDays',local_days,'sealedWorkedSeconds',sealed->'confirmedWorkedSeconds'),basis->>'sourceFamily',
       basis->>'visitSealPin') is not true
   or jsonb_array_length(frame#>'{calendar,adjustments}') is distinct from jsonb_array_length(cal->'adjustments')
   or private.attendance_v2_complete_schedule_snapshot(org,s.employer_id,s.office_id,s.staff_id,person,b.assignment_version,
      b.employment_version,legacy,bounds.lo,bounds.hi,s.mode_version) is distinct from roster
   or private.resolve_attendance_v2_holiday_calendar(org,s.employer_id,s.office_id,s.staff_id,b.assignment_version,
      b.employment_version,bounds.lo,bounds.hi,s.mode_version,cal->'versionPins') is distinct from cal
   or private.attendance_v2_ordinary_calculation_grant(a,'attendance-ordinary-calculation-read',bounds.lo,bounds.hi) is distinct from grant_pin
   or private.attendance_v2_ordinary_calculation_grant(a,'attendance-external-work-view-confirmed',bounds.lo,bounds.hi) is distinct from external_grant
   or private.attendance_v2_ordinary_payroll_candidate_context(org,id) is distinct from ctx
   or clock_timestamp()>=authz.valid_until then return null;end if;
 money:=private.attendance_v2_verification_archived_money(basis);
 if money is null then return null;end if;
 return jsonb_build_object('status','ready','frame',frame,'money',money);
exception when data_exception or no_data_found or too_many_rows then return null;
end$$;
revoke all on function private.attendance_v2_combined_card(private.attendance_v2_statement_terms,
 private.attendance_v2_payroll_source_offers,jsonb) from public,anon,authenticated,service_role,mcp_import;

-- The signed day versions must still be current at finalization, release,
-- CSV retrieval, own-statement read and periodic reconciliation. A remote
-- correction is significant even if its duration stays the same.
alter function private.attendance_v2_statement_dependencies(private.attendance_v2_payroll_source_offers,jsonb)
 rename to attendance_v2_local_statement_dependencies;
create function private.attendance_v2_statement_dependencies(
 s private.attendance_v2_payroll_source_offers, frame jsonb)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 deps jsonb; authz private.attendance_v2_combined_payroll; month_data jsonb; d jsonb; current_day jsonb;
 pins jsonb:='[]'::jsonb; work_day date;
begin
 deps:=private.attendance_v2_local_statement_dependencies(s,frame);
 if deps is null then return null;end if;
 for month_data in select value from jsonb_array_elements(coalesce(frame->'months',jsonb_build_array(frame))) loop
  if month_data->>'mandate' is null then continue;end if;
  select * into strict authz from private.attendance_v2_combined_payroll x where
   (x.mandate_id,x.organization_id,x.payroll_version)=((month_data->>'mandate')::uuid,s.organization_id,s.payroll_version)
   and x.valid_until>clock_timestamp() for share;
  for d in select value from jsonb_array_elements(month_data->'actualDays') where value?'employerVersion' loop
   work_day:=(d->>'workDate')::date;
   current_day:=private.attendance_v2_combined_day(s,authz,work_day);
   if d is distinct from private.attendance_v2_combined_intervals(current_day,work_day)
     or clock_timestamp()>=authz.valid_until then return null;end if;
   pins:=pins||jsonb_build_array(jsonb_build_array(work_day,current_day->'pin',authz.mandate_id));
  end loop;
 end loop;
 if pins='[]'::jsonb then return deps;end if;
 return deps||jsonb_build_object('employerScope',private.attendance_v2_month_close_hash(pins));
exception when no_data_found or too_many_rows or data_exception then return null;
end$$;
revoke all on function private.attendance_v2_statement_dependencies(private.attendance_v2_payroll_source_offers,jsonb),
 private.attendance_v2_local_statement_dependencies(private.attendance_v2_payroll_source_offers,jsonb)
 from public,anon,authenticated,service_role,mcp_import;
-- #301 arithmetic: retain the one day/week/holiday/month kernel. Recognize
-- a separation of independently attested duties only on the private
-- employer frame. No gap or break counts as work. Other frames stay strict.
create or replace function private.attendance_v2_statement_period_seconds(p_frame jsonb,p_from date,p_until date)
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
        and (part->>'kind' in ('confirmed-attendance','confirmed-break') or
         (part->>'kind'='between-duties' and actual?'employerVersion' and p_frame?'mandate')),false) then return null; end if;
      next_start:=to_sec;
      if part->>'kind' in ('confirmed-break','between-duties') then continue; end if;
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

-- #301 and #292: only the private card provider changes. Keep all
-- monetary checks, source/grant checks, controls and snapshot semantics.
create or replace function private.attendance_v2_statement_snapshot(
 t private.attendance_v2_statement_terms,s private.attendance_v2_payroll_source_offers,ctx jsonb,parties jsonb)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 d1 date:=(ctx->>'periodStart')::date;d2 date:=(ctx->>'periodEndExclusive')::date;
 cid uuid:=(ctx->>'caseId')::uuid;frame jsonb;candidate jsonb;source jsonb;master jsonb;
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
 -- The two native providers each read the entire authoritative frame
 -- before and after resolving money. Check for any committed changes
 -- throughout our read, including potential boundary weeks, then retain
 -- only the exact observed dependency range in the immutable snapshot.
 observed:=private.attendance_v2_dependency_snapshot(s.organization_id,s.employer_id,s.office_id,s.staff_id,d1-37,d2+34,'payroll');
 if observed->>'status' is distinct from 'observed' then return null;end if;
 if t.calculation='ordinary' then
   candidate:=private.attendance_v2_combined_card(t,s,ctx);
 else
   candidate:=private.attendance_v2_statement_multirate_candidate(s.organization_id,cid);
 end if;
 if candidate->>'status' is distinct from 'ready' then return null;end if;
 frame:=candidate->'frame';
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
        private.attendance_v2_multirate_frame_lines(gross,frame,d1,d2))) is distinct from candidate->'candidate' then return null;end if;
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

create or replace function private.attendance_v2_interval_snapshot(
 t private.attendance_v2_statement_terms,s private.attendance_v2_payroll_source_offers,ctx jsonb,parties jsonb,
 r private.attendance_v2_contract_periods)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 boundary date:=(ctx->>'periodStart')::date; left_id uuid; left_ctx jsonb; card jsonb; source jsonb; master jsonb;
 receipts jsonb:='[]'::jsonb; frames jsonb:='[]'::jsonb; evidence jsonb; money jsonb:='[]'::jsonb;
 env jsonb; pair jsonb; frame jsonb; deps jsonb; amount jsonb; lines jsonb; paid bigint; sealed bigint;
begin
 if t.calculation is distinct from 'ordinary' or r.period_start>=boundary or r.period_end<=boundary
    or r.period_end>(ctx->>'periodEndExclusive')::date or r.terms_pin is null
    or r.mandate_id is distinct from t.mandate_id then return null;end if;
 left_id:=private.attendance_v2_interval_left_case(s,r.period_start,boundary);
 left_ctx:=private.attendance_v2_ordinary_payroll_candidate_context(s.organization_id,left_id);
 if left_ctx is null or
  (left_ctx->'bindingVersion',left_ctx->'contractId',left_ctx->'staffId',left_ctx->'employerId',left_ctx->'officeId',left_ctx->'payrollVersion')
  is distinct from (ctx->'bindingVersion',ctx->'contractId',ctx->'staffId',ctx->'employerId',ctx->'officeId',ctx->'payrollVersion')
 then return null;end if;
 source:=private.resolve_attendance_v2_payroll_contract_source(s.organization_id,s.employer_id,s.office_id,s.staff_id,
   s.binding_version,s.payroll_version,s.contract_id,r.period_start,r.period_end,t.source_id);
 master:=private.resolve_attendance_v2_payroll_item_master(s.organization_id,s.employer_id,s.office_id,s.staff_id,
   s.binding_version,s.payroll_version,s.contract_id,r.period_start,r.period_end,t.master_id);
 if source->>'sourceKind' is distinct from 'internal' or master is null
   or private.attendance_v2_ordinary_rounding_projection(master,'internal') is null then return null;end if;
 for env in select value from jsonb_array_elements(jsonb_build_array(left_ctx,ctx)) loop
   card:=private.attendance_v2_combined_card(t,s,env);
   if card->>'status' is distinct from 'ready' or (card#>'{frame,caseId}',card#>'{frame,sealVersion}',
      card#>'{frame,periodStart}',card#>'{frame,periodEndExclusive}') is distinct from
     (env->'caseId',env->'sealVersion',env->'periodStart',env->'periodEndExclusive') then return null;end if;
   evidence:=private.resolve_attendance_v2_payroll_ordinary_value(s.organization_id,s.employer_id,s.office_id,s.staff_id,
     s.binding_version,s.payroll_version,s.contract_id,(env->>'periodStart')::date,(env->>'periodEndExclusive')::date,null);
   if (evidence#>'{basis,source}',evidence#>'{basis,master}',evidence->'closeCaseId',evidence->'closeResultVersion')
     is distinct from (source,master,env->'caseId',env->'sealVersion')
     or private.attendance_v2_verification_archived_money(evidence) is distinct from card->'money' then return null;end if;
   receipts:=receipts||jsonb_build_array(evidence);
   frames:=frames||jsonb_build_array((card->'frame')-'framePin');
   money:=money||jsonb_build_array(card->'money');
 end loop;
 amount:=private.attendance_v2_interval_amount(frames->0,frames->1,money->0,money->1,r.period_start,r.period_end);
 if amount is null then return null;end if;
 sealed:=(ctx->>'sealVersion')::bigint;
 -- Bind both contributing seals and both overlapping reference windows.
 -- The exposed seal is that of the closing month, as in the existing CSV.
 frame:=jsonb_build_object('periodStart',r.period_start,'periodEndExclusive',r.period_end,'sealVersion',sealed,
   'caseId',ctx->'caseId','months',frames,'window',jsonb_build_object('startSecond',frames#>'{0,window,startSecond}',
     'endSecond',frames#>'{1,window,endSecond}'));
 deps:=private.attendance_v2_statement_dependencies(s,frame);
 paid:=(deps#>>'{leave,seconds}')::bigint;
 lines:=private.attendance_v2_statement_hourly(t,evidence,money->1,amount,paid);
 if lines is null or jsonb_array_length(lines) not between 1 and 256 or paid is null then return null;end if;
 pair:=jsonb_build_object('version',receipts#>'{1,valueVersion}','firstVersion',receipts#>'{0,valueVersion}',
   'basis',private.attendance_v2_month_close_hash(receipts),'closeResultVersion',sealed,'source',t.source_id,'master',t.master_id);
 if clock_timestamp()>=(left_ctx->>'expiresAt')::timestamptz
   or private.attendance_v2_ordinary_payroll_candidate_context(s.organization_id,left_id) is distinct from left_ctx
   or (private.attendance_v2_period_scope(t.mandate_id,r.period_start)).terms_pin is distinct from r.terms_pin
   or private.attendance_v2_statement_dependencies(s,frame) is distinct from deps then return null;end if;
 return jsonb_build_object('mandate',t.mandate_id,'participants',parties,'dependencies',deps,
   'frame',frame,'value',pair,'amount',amount,'template','ordinary-calculation-nonpayment-v2',
   'lineage',jsonb_build_object('kind','initial'),'detail',jsonb_build_object('calculation',t.calculation,
    'start',r.period_start,'end',r.period_end,'seal',sealed,'worked',amount->'workedSeconds','leave',paid,
    'gross',amount->'grossYen','rounding','none','lines',lines,'daily',amount->'dailySeconds',
    'weekly',amount->'additionalWeeklySeconds','over60',amount->'over60Seconds'));
exception when data_exception or no_data_found or too_many_rows then return null;
end$$;
