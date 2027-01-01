-- #281 / #293. Preserve the distinction between an empty pending
-- interval set and missing proof under an existing verified assignment.
-- Keep the employer/worker selection, private invoker signature and ACL.
create or replace function private.attendance_preceding_day(p_employer uuid,p_worker uuid,p_day date)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 subject record; fact jsonb; result jsonb; pending jsonb:='[]'::jsonb;
 missing constant jsonb:='{"status":"held","reason":"employer_conflict"}'::jsonb;
begin
 if p_employer is null or p_worker is null or exists(
    select from private.attendance_v2_identity_incident_state(p_employer,p_worker,p_day,p_day+1,statement_timestamp())
    where blocked) then return missing; end if;
 with active as materialized (
   select r.* from private.attendance_v2_identity_live_revisions(p_employer,p_worker,statement_timestamp()) r
    where daterange(r.effective_from,r.effective_until,'[)') @> p_day
 )
 select a.organization_id,a.legacy_staff_id into subject
 from active e left join active a on a.kind='assignment' and a.employment_contract_id=e.entity_id
 where e.kind='employment'
 order by a.organization_id,a.legacy_staff_id limit 1;
 if not found then return '{"status":"excluded"}'::jsonb; end if;
 if subject.organization_id is null or subject.legacy_staff_id is null then return missing; end if;
 fact:=private.attendance_employer_day(subject.organization_id,subject.legacy_staff_id,p_day);
 if fact->>'status'='excluded' or fact#>>'{scope,employerId}' is distinct from p_employer::text
   or fact#>>'{scope,workerId}' is distinct from p_worker::text then return missing; end if;
 result:=jsonb_build_object('status',fact->'status','pin',fact->'pin','workedSeconds',fact->'workedSeconds',
     'worked',fact->'worked','carried',fact->'carried','rule',fact->'rule');
 -- An unresolved peer assignment may contain unobserved intervals.
 -- In that case keep the conservative bound. Otherwise project only
 -- pending time spans. Do not propagate identities, ids or free text.
 if fact->>'reason'='employer_conflict' then return result; end if;
 if fact->>'status'='held' and (fact->'sources'<>'[]'::jsonb or fact->'events'<>'[]'::jsonb) then
   select coalesce(jsonb_agg(to_jsonb(r) order by r.starts,r.ends,r.continued,r.state),'[]'::jsonb) into pending
   from (
     select (s->>'starts')::int starts,(s->>'ends')::int ends,
       (s->>'continued')::boolean continued,s->>'state' state
     from jsonb_array_elements(fact->'sources') s where s->>'state' in ('pending','conflict')
     union all
     -- Resolve only immutable events pinned by this exact daily fact.
     select lower(span),upper(span),e.continuity_pin is not null or e.cross_midnight,'pending'
     from jsonb_array_elements_text(fact->'events') k
     join private.attendance_work_events e on e.event_id=k::uuid
       and (e.organization_id,e.staff_id,e.work_date)=(subject.organization_id,subject.legacy_staff_id,p_day)
     cross join lateral unnest(e.credited) span
     where e.kind='work' and e.state='pending'
   ) r;
 end if;
 return result||jsonb_build_object('sources',pending,
    'reason',case when fact->>'reason'='pending' then 'pending' end);
end $$;
