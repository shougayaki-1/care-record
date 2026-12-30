-- #297 / #309. Shared logins are not authority. The trusted inventory
-- binds an individual permit to a registered, versioned terminal. No
-- inventory is inferred from a UA, device cookie or ordinary read grant.
create table private.attendance_v2_punch_terminals (
  terminal_id uuid primary key, organization_id uuid not null, generation uuid not null unique,
  approval_id uuid not null unique, confirmation_seconds int not null check(confirmation_seconds between 1 and 86400),
  valid_from timestamptz not null, expires_at timestamptz not null,
  check(isfinite(valid_from) and isfinite(expires_at) and expires_at>valid_from),
  unique(terminal_id,generation,organization_id)
);
create table private.attendance_v2_terminal_assignments (
  decision_id uuid primary key references private.attendance_v2_punch_permits,
  terminal_id uuid not null, generation uuid not null, organization_id uuid not null,
  assignment_id uuid not null unique, session_id uuid not null, assigned_at timestamptz not null default clock_timestamp(),
  foreign key(terminal_id,generation,organization_id)
    references private.attendance_v2_punch_terminals(terminal_id,generation,organization_id)
);
create table private.attendance_v2_terminal_steps (
  step_id uuid primary key default gen_random_uuid(), review_id uuid not null unique default gen_random_uuid(),
  decision_id uuid not null references private.attendance_v2_terminal_assignments,
  event_id uuid not null unique, kind text not null check(kind in('clock_in','clock_out')),
  position integer not null check(position>0), occurred_ms bigint not null, until_at timestamptz not null
);
create table private.attendance_v2_terminal_confirmations (
  step_id uuid primary key references private.attendance_v2_terminal_steps,
  terminal_id uuid not null references private.attendance_v2_punch_terminals,
  position integer not null, receipt_id uuid not null unique references private.attendance_v2_punch_receipts,
  actor_id uuid not null, confirmed_at timestamptz not null default clock_timestamp(),
  unique(terminal_id,position)
);
do $$declare t text;begin
 foreach t in array array['attendance_v2_punch_terminals','attendance_v2_terminal_assignments',
    'attendance_v2_terminal_steps','attendance_v2_terminal_confirmations'] loop
  execute format('alter table private.%I enable row level security',t);
  execute format('alter table private.%I force row level security',t);
  execute format('revoke all on private.%I from public,anon,authenticated,service_role,mcp_import',t);
  execute format('create trigger immutable_terminal before update or delete or truncate on private.%I
   for each statement execute function private.attendance_v2_privilege_immutable()',t);
 end loop;
end $$;
-- Do not fall back to individual sync if a shared assignment has expired.
-- Its existing permit must be retired before a new one is issued.
alter function public.sync_attendance_v2_punch(uuid,bigint,bigint,uuid,uuid,text,bigint) set schema private;
revoke all on function private.sync_attendance_v2_punch(uuid,bigint,bigint,uuid,uuid,text,bigint)
 from public,anon,authenticated,service_role,mcp_import;
create function public.sync_attendance_v2_punch(p_org uuid,p_mode bigint,p_grant bigint,p_decision uuid,
 p_event uuid,p_kind text,p_occurred_ms bigint)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
begin
 if auth.uid() is null or auth.jwt()->>'client_id' is not null then return null;end if;
 perform 1 from private.attendance_v2_punch_permits where decision_id=p_decision and actor_id=auth.uid()
   and organization_id=p_org for share;
 if not found or exists(select from private.attendance_v2_terminal_assignments where decision_id=p_decision)
 then return null;end if;
 return private.sync_attendance_v2_punch(p_org,p_mode,p_grant,p_decision,p_event,p_kind,p_occurred_ms);
end $$;
-- A durable intent binds the exact server-observed time, kind and next
-- position to a single password proof. The browser supplies no worker,
-- sequence, recorded time, assignment or terminal identity.
create function public.review_attendance_v2_terminal_punch(
 p_org uuid,p_mode bigint,p_grant bigint,p_decision uuid,p_action text,
 p_event uuid default null,p_kind text default null,p_token text default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 g private.attendance_v2_punch_permits%rowtype;
 a private.attendance_v2_terminal_assignments%rowtype;
 t private.attendance_v2_punch_terminals%rowtype;
 s private.attendance_v2_terminal_steps%rowtype;
 n int; moment timestamptz; reply jsonb; receipt jsonb;
begin
 if p_decision is null or p_action is null or p_action not in ('state','prepare','confirm')
  or auth.uid() is null or auth.jwt()->>'client_id' is not null
  or current_setting('transaction_isolation')<>'read committed' then return null;end if;
 g:=private.attendance_v2_check_punch_permit(p_org,p_mode,p_grant,clock_timestamp());
 if g.decision_id is distinct from p_decision then return null;end if;
 select * into a from private.attendance_v2_terminal_assignments where decision_id=p_decision;
 if not found then return case when p_action='state' then '{"state":"personal"}'::jsonb end;end if;
 if a.session_id::text is distinct from (auth.jwt()->>'session_id') or a.organization_id<>p_org then return null;end if;
 select * into t from private.attendance_v2_punch_terminals
  where terminal_id=a.terminal_id and generation=a.generation and organization_id=p_org for no key update;
 moment:=clock_timestamp();
 if not found or moment<a.assigned_at or moment<t.valid_from or moment>=t.expires_at then return null;end if;
 if p_action='state' then return '{"state":"shared"}'::jsonb;end if;
 if p_event is null or p_kind is null or p_kind not in ('clock_in','clock_out') then return null;end if;
 select coalesce(max(position),0)+1 into n from private.attendance_v2_terminal_confirmations where terminal_id=t.terminal_id;
 select * into s from private.attendance_v2_terminal_steps where event_id=p_event;
 if not found then
   if p_action<>'prepare' or p_token is not null then return null;end if;
   insert into private.attendance_v2_terminal_steps(decision_id,event_id,kind,position,occurred_ms,until_at)
   values(p_decision,p_event,p_kind,n,floor(extract(epoch from moment)*1000)::bigint,
     least(t.expires_at,g.expires_at,moment+make_interval(secs=>t.confirmation_seconds))) returning * into s;
 end if;
 if (s.decision_id,s.kind,s.position) is distinct from (p_decision,p_kind,n) or s.until_at<=clock_timestamp()
   or private.attendance_v2_check_punch_permit(p_org,p_mode,p_grant,to_timestamp(s.occurred_ms/1000.0)) is distinct from g
 then return null;end if;
 if p_action='prepare' then
   reply:=jsonb_build_object('state','prepared','eventId',s.event_id,'stepId',s.step_id,'reviewId',s.review_id,
     'terminal',a.assignment_id,'generation',a.generation,'sequence',s.position,'kind',s.kind,
     'occurredAtMs',s.occurred_ms,'revision',g.assignment_version);
 else
   if private.consume_attendance_v2_bound_reauth('attendance_v2_privilege_decision',p_org,
     s.step_id,null,s.review_id,p_token) is distinct from true then return null;end if;
   receipt:=private.sync_attendance_v2_punch(p_org,p_mode,p_grant,p_decision,p_event,s.kind,s.occurred_ms);
   if receipt is null or receipt->>'clockReview' is not null then raise check_violation;end if;
   insert into private.attendance_v2_terminal_confirmations(step_id,terminal_id,position,receipt_id,actor_id)
    values(s.step_id,a.terminal_id,n,(receipt->>'originalRecordId')::uuid,auth.uid());
   insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
    values(p_org,auth.uid(),'attendance_v2.punch.confirm_identity','attendance_v2_punch_receipt',
      receipt->>'originalRecordId',a.session_id::text,p_event::text,'success');
   reply:='{"state":"confirmed"}'::jsonb;
 end if;
 if private.attendance_v2_check_punch_permit(p_org,p_mode,p_grant,clock_timestamp()) is distinct from g
    or s.until_at<=clock_timestamp() then raise check_violation;end if;
 return reply;
exception when integrity_constraint_violation or data_exception or serialization_failure or deadlock_detected then return null;
end $$;
revoke all on function public.sync_attendance_v2_punch(uuid,bigint,bigint,uuid,uuid,text,bigint),
 public.review_attendance_v2_terminal_punch(uuid,bigint,bigint,uuid,text,uuid,text,text)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.sync_attendance_v2_punch(uuid,bigint,bigint,uuid,uuid,text,bigint),
 public.review_attendance_v2_terminal_punch(uuid,bigint,bigint,uuid,text,uuid,text,text) to authenticated;
