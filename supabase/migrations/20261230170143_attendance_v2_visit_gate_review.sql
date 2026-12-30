-- #290. The reconciliation mandate authorizes only the specified duty
-- reviewer, worker, day and actions. No generic office role or V1 record write.
create table private.attendance_v2_visit_gate_mandates(
 mandate_id uuid primary key, basis_id uuid not null unique,
 confirm_grant bigint not null references private.attendance_v2_privilege_events,
 work_date date not null check(isfinite(work_date)),
 allow_exception boolean not null, allow_resolution boolean not null,
 starts_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null check(isfinite(expires_at) and expires_at>starts_at),
 unique(confirm_grant,work_date)
);
create table private.attendance_v2_visit_gate_appeals(
 request_id uuid primary key, gate_version bigint not null references private.attendance_v2_visit_submission_gates,
 view_grant bigint not null references private.attendance_v2_privilege_events, submission jsonb not null,
 recorded_at timestamptz not null default clock_timestamp()
);
create index visit_gate_appeals_by_gate on private.attendance_v2_visit_gate_appeals(gate_version,recorded_at desc);
create table private.attendance_v2_visit_gate_decisions(
 basis_id uuid primary key references private.attendance_v2_visit_submission_gates(basis_id),
 mandate_id uuid not null references private.attendance_v2_visit_gate_mandates,
 reason text not null check(length(reason) between 1 and 240 and reason=btrim(reason) and reason !~ '[[:cntrl:]]')
);
do $$declare t text;begin
 foreach t in array array['attendance_v2_visit_gate_mandates','attendance_v2_visit_gate_appeals','attendance_v2_visit_gate_decisions'] loop
   execute format('alter table private.%I enable row level security',t);
   execute format('alter table private.%I force row level security',t);
   execute format('revoke all on private.%I from public,anon,authenticated,service_role,mcp_import',t);
   execute format('create trigger immutable_gate_decision before update or delete or truncate on private.%I for each statement
     execute function private.attendance_v2_privilege_immutable()',t);
 end loop;
end$$;

create function private.attendance_v2_visit_gate_latest(a jsonb,p_day date)
returns private.attendance_v2_visit_submission_gates language sql volatile security invoker set search_path='' as $$
 select g.* from private.attendance_v2_visit_submission_gates g
 where (g.organization_id,g.employer_id,g.office_id,g.worker_id,g.work_date)=
  ((a->>'organization')::uuid,(a->>'employer')::uuid,(a->>'office')::uuid,(a->>'worker')::uuid,p_day)
 order by g.version desc limit 1
$$;

-- The worker reviews and sends the SAME immutable request after the exception.
-- An appeal is not a submission, nor does it release a payroll hold.
create function public.attendance_v2_visit_exception(p_org uuid,p_day date,p_action text,p_input jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare a jsonb; v jsonb; src jsonb; payload jsonb; body jsonb; result jsonb; request uuid;
 g private.attendance_v2_visit_submission_gates%rowtype;
 d private.attendance_v2_visit_duty_declarations%rowtype;
 e private.attendance_v2_visit_gate_appeals%rowtype;
begin
 if p_action is null or p_action not in ('read','appeal','submit') then return null;end if;
 a:=private.attendance_v2_visit_duty_own(p_org,p_day,'attendance-visit-duty-submit-own',p_action<>'read');
 if a is null then return null;end if;
 v:=private.attendance_v2_visit_duty_own(p_org,p_day,'attendance-visit-duty-view-own',false);
 if not private.attendance_v2_visit_duty_same_subject(a,v) then return null;end if;
 g:=private.attendance_v2_visit_gate_latest(a,p_day);
 if g.version is null or g.mode_version is distinct from (a->>'mode')::bigint
   or g.disposition not in ('restrict','exception') or g.reviewer_person_id=(a->>'person')::uuid then return null;end if;
 src:=private.attendance_v2_visit_duty_source_snapshot(v,p_day,clock_timestamp());
 if g.source_pin is distinct from src->>'revisionPin' then return null;end if;
 d:=private.attendance_v2_visit_duty_head(a,p_day);
 if d.declaration_id is not null and not private.attendance_v2_visit_duty_matches(d,a) then return null;end if;
 if p_action<>'read' and g.version is distinct from (p_input->>'gate')::bigint then return null;end if;
 if g.disposition='restrict' then
   if p_action='appeal' then
     if src->>'revisionPin' is distinct from p_input->>'source' or d.declaration_id is distinct from (p_input->>'previous')::uuid
       or jsonb_typeof(p_input->'complete') is distinct from 'boolean' then return null;end if;
     payload:=private.attendance_v2_visit_duty_payload(p_input->>'kind',p_input->'intervals',(p_input->>'complete')::boolean);
     request:=(p_input->>'requestId')::uuid;
     if payload is null or request is null then return null;end if;
     body:=payload||jsonb_build_object('actor',auth.uid(),'subject',a->'person','previous',d.declaration_id,'grant',a->'grant');
     insert into private.attendance_v2_visit_gate_appeals(request_id,gate_version,view_grant,submission)
      values(request,g.version,(v->>'grant')::bigint,body);
     insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
      values(p_org,auth.uid(),'attendance_v2.visit_gate.appeal','attendance_v2_visit_gate',g.basis_id::text,
        auth.jwt()->>'session_id',request::text,'success');
     result:='{"status":"requested"}'::jsonb;
   elsif p_action='read' then
     result:=jsonb_build_object('status','restrict','gate',g.version,'source',g.source_pin,'previous',d.declaration_id);
   else return null;end if;
 else
   select * into e from private.attendance_v2_visit_gate_appeals where request_id=g.request_id;
   if not found or e.submission is distinct from g.approved_submission or g.expires_at<=clock_timestamp()
    or (e.submission->>'actor',e.submission->'subject',e.submission->'grant',e.view_grant,(e.submission->>'previous')::uuid)
     is distinct from (auth.uid()::text,a->'person',a->'grant',(v->>'grant')::bigint,d.declaration_id) then return null;end if;
   if p_action='read' then
     result:=jsonb_build_object('status','exception','requestId',g.request_id,'gate',g.version,
       'kind',e.submission->'kind','intervals',e.submission->'intervals','complete',e.submission->'complete');
   elsif p_action='submit' and g.request_id=(p_input->>'requestId')::uuid then
     return public.submit_attendance_v2_visit_duty_day(p_org,p_day,g.mode_version,e.view_grant,(a->>'grant')::bigint,g.source_pin,
       g.request_id,e.submission->>'kind',e.submission->'intervals',(e.submission->>'complete')::boolean,
       case when d.declaration_id is null then 'initial' else 'correction' end,d.declaration_id);
   else return null;end if;
 end if;
 if private.attendance_v2_visit_duty_own(p_org,p_day,'attendance-visit-duty-submit-own',false) is distinct from a
   or private.attendance_v2_visit_duty_own(p_org,p_day,'attendance-visit-duty-view-own',false) is distinct from v
   or private.attendance_v2_visit_duty_source_snapshot(v,p_day,clock_timestamp()) is distinct from src
   then raise check_violation;end if;
 return result;
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end $$;

-- The caller supplies neither an employee nor a new scope. An independently
-- issued mandate plus the live native review grant are both necessary.
create function public.review_attendance_v2_visit_gate(p_org uuid,p_day date,p_ticket uuid,p_action text,p_input jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare m private.attendance_v2_visit_gate_mandates%rowtype; g private.attendance_v2_visit_submission_gates%rowtype;
 appeal private.attendance_v2_visit_gate_appeals%rowtype; head private.attendance_v2_visit_duty_declarations%rowtype;
 t timestamptz; a jsonb; src jsonb; result jsonb; why text; name text; k uuid; id uuid; v bigint;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
   or p_action is null or p_action not in ('list','open','pending','restrict','exception','resolved')
   or not private.is_session_active() then return null;end if;
 if p_action='list' then
   result:='[]'::jsonb;
   for k in select x.mandate_id from private.attendance_v2_visit_gate_mandates x join private.attendance_v2_privilege_events r
    on r.version=x.confirm_grant and r.organization_id=p_org and r.holder_actor_id=auth.uid()
    where x.work_date=p_day and x.expires_at>clock_timestamp() order by r.employer_id,x.mandate_id limit 21
   loop
    a:=public.review_attendance_v2_visit_gate(p_org,p_day,k,'open','{}'::jsonb);
    if a is not null then result:=result||a;end if;
   end loop;
   if jsonb_array_length(result)>20 or private.attendance_v2_manual_initial_session_at(clock_timestamp()) is not true then return null;end if;
   return result;
 end if;
 select * into m from private.attendance_v2_visit_gate_mandates where mandate_id=p_ticket and work_date=p_day;
 if not found then return null;end if;
 a:=private.attendance_v2_visit_duty_authority(p_org,p_day,'attendance-visit-duty-confirm',m.confirm_grant,p_action<>'open');
 if a is null or a->>'person' is not distinct from a->>'actorPerson' then return null;end if;
 src:=private.attendance_v2_visit_duty_source_snapshot(a,p_day,clock_timestamp());
 if src->>'revisionPin' is null then return null;end if;
 g:=private.attendance_v2_visit_gate_latest(a,p_day);
 head:=private.attendance_v2_visit_duty_head(a,p_day);
 t:=clock_timestamp();
 if m.starts_at>t or m.expires_at<=t then return null;end if;
 if g.disposition='restrict' and g.mode_version=(a->>'mode')::bigint and g.source_pin=src->>'revisionPin' then
   select * into appeal from private.attendance_v2_visit_gate_appeals e
   where e.gate_version=g.version and e.submission->'actor'=a->'subjectActor' and e.submission->'subject'=a->'person'
    and (e.submission->>'previous')::uuid is not distinct from head.declaration_id
   order by e.recorded_at desc,e.request_id limit 1;
 end if;
 if p_action='open' then
   name:=private.attendance_v2_ordinary_staff_label(p_org,(a->>'employer')::uuid,(a->>'worker')::uuid,
    (a->>'assignment')::bigint,(a->>'subjectActor')::uuid,t,false);
   if name is null then return null;end if;
   result:=jsonb_build_object('id',p_ticket,'worker',name,'state',coalesce(g.disposition,'standard'),
     'version',g.version,'head',head.declaration_id,'source',src->>'revisionPin',
     'canResolve',m.allow_resolution and src->>'status'='observed','request',appeal.request_id,
     'canExcept',m.allow_exception and appeal.request_id is not null,
     'draft',case when appeal.request_id is not null then appeal.submission-array['actor','subject','previous','grant'] end);
 else
   why:=btrim(p_input->>'reason');
   if why is null or length(why) not between 1 and 240 or why ~ '[[:cntrl:]]'
     or jsonb_typeof(p_input->'reason') is distinct from 'string'
     or (src->>'revisionPin',g.version,head.declaration_id,appeal.request_id) is distinct from
       (p_input->>'source',(p_input->>'version')::bigint,(p_input->>'head')::uuid,(p_input->>'request')::uuid)
     or (p_action='resolved' and (not m.allow_resolution or src->>'status' is distinct from 'observed'))
     or (p_action='exception' and (not m.allow_exception or appeal.request_id is null))
     or (g.disposition=p_action and g.source_pin=src->>'revisionPin' and g.mode_version=(a->>'mode')::bigint)
     then return null;end if;
   id:=gen_random_uuid();
   insert into private.attendance_v2_visit_submission_gates(organization_id,employer_id,office_id,worker_id,work_date,mode_version,
     basis_id,reviewer_person_id,disposition,source_pin,request_id,approved_submission,reason_id,expires_at)
    values(p_org,(a->>'employer')::uuid,(a->>'office')::uuid,(a->>'worker')::uuid,p_day,(a->>'mode')::bigint,
     id,(a->>'actorPerson')::uuid,p_action,src->>'revisionPin',case when p_action='exception' then appeal.request_id end,
     case when p_action='exception' then appeal.submission end,case when p_action='exception' then id end,
     case when p_action='exception' then m.expires_at end) returning version into v;
   insert into private.attendance_v2_visit_gate_decisions values(id,p_ticket,why);
   result:=jsonb_build_object('status','saved','version',v);
 end if;
 if private.attendance_v2_visit_duty_authority(p_org,p_day,'attendance-visit-duty-confirm',m.confirm_grant,false) is distinct from a
    or private.attendance_v2_visit_duty_source_snapshot(a,p_day,clock_timestamp()) is distinct from src
    or m.expires_at<=clock_timestamp() then raise check_violation;end if;
 return result;
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end $$;

revoke all on function private.attendance_v2_visit_gate_latest(jsonb,date),public.attendance_v2_visit_exception(uuid,date,text,jsonb),
 public.review_attendance_v2_visit_gate(uuid,date,uuid,text,jsonb) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.attendance_v2_visit_exception(uuid,date,text,jsonb),
 public.review_attendance_v2_visit_gate(uuid,date,uuid,text,jsonb) to authenticated;
