-- #314: Private, unconnected evidence check. Do not call it from any existing
-- candidate RPC or use its result to authorize a write. The binding must come
-- from a server-owned confirmation, never the tool's request parameters.
create function private.check_mcp_assigned_candidate_target(
  p_organization_id uuid,
  p_client_id uuid,
  p_shift_id uuid,
  p_bound_actor_id uuid,
  p_bound_oauth_client_id uuid,
  p_bound_oauth_session_id uuid,
  p_bound_shift_snapshot bytea
) returns boolean
language plpgsql volatile security invoker
set search_path = ''
as $$
declare v_matches boolean;
begin
  if p_organization_id is null or p_client_id is null or p_shift_id is null
    or p_bound_actor_id is null or p_bound_oauth_client_id is null or p_bound_oauth_session_id is null
    or octet_length(p_bound_shift_snapshot) is distinct from 32
    or auth.uid() is distinct from p_bound_actor_id
    or auth.role() is distinct from 'mcp_import'
    or (auth.jwt()->>'client_id') is distinct from p_bound_oauth_client_id::text
    or (auth.jwt()->>'session_id') is distinct from p_bound_oauth_session_id::text
    or private.is_mcp_oauth_active() is distinct from true then
    return false;
  end if;

  -- Read the present target/permission context together. Existing shift-read
  -- access is necessary but not sufficient: candidate create must still be
  -- assigned and scoped to this same live client, independently of the shift.
  select exists(
    select 1
    from public.organizations o
    join public.clients c on c.organization_id = o.id and c.id = p_client_id
    join public.shifts s on s.organization_id = o.id and s.client_id = c.id and s.id = p_shift_id
    where o.id = p_organization_id and o.deleted_at is null
      and c.deleted_at is null and s.deleted_at is null and s.status = 'published'
      and s.end_at > s.start_at
      and private.is_org_member(o.id)
      and private.get_member_record_action_scope(o.id, p_bound_actor_id, 'create') = 'assigned'
      and private.can_record_action_for_client(o.id, c.id, 'create')
      and private.can_access_shift_row(s.id, o.id, c.id, s.deleted_at)
      and exists (select 1 from private.mcp_import_controls i where i.organization_id = o.id and i.enabled)
      and exists (select 1 from private.mcp_shift_read_controls r where r.organization_id = o.id and r.enabled)
      -- The existing snapshot includes shift and child staff/segment rows.
      and private.mcp_shift_change_snapshot(o.id, s.id) = p_bound_shift_snapshot
  ) into v_matches;

  return v_matches and private.is_mcp_oauth_active() is true;
end;
$$;

revoke all on function private.check_mcp_assigned_candidate_target(uuid, uuid, uuid, uuid, uuid, uuid, bytea)
  from public, anon, authenticated, service_role, mcp_import;

-- #314 continuation of the ungranted 101 read evidence check. No public RPC,
-- tool registration, legacy candidate/approval changes, or enabled rows.
-- A private, purpose-specific hold queue is distinct from approved V1 reports.
create table private.mcp_assigned_candidate_controls (
 revision bigint generated always as identity primary key,
 organization_id uuid not null references public.organizations(id),
 enabled boolean not null default false,
 approval_id uuid not null unique,
 approval_fingerprint bytea not null check(octet_length(approval_fingerprint)=32),
 valid_until timestamptz not null check(isfinite(valid_until))
);
create index mcp_assigned_candidate_control_current on private.mcp_assigned_candidate_controls(organization_id,revision desc);
revoke all on sequence private.mcp_assigned_candidate_controls_revision_seq from public,anon,authenticated,service_role,mcp_import;
create table private.mcp_assigned_candidate_intents (
 id uuid primary key default pg_catalog.gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 client_id uuid not null, shift_id uuid not null, actor_id uuid not null,staff_id uuid not null,
 oauth_client_id uuid not null,oauth_session_id uuid not null, consent_granted_at timestamptz not null,
 control_approval_id uuid not null,
 start_at timestamptz not null,end_at timestamptz not null,
 scope_pin bytea not null check(octet_length(scope_pin)=32),
 shift_pin bytea not null check(octet_length(shift_pin)=32),
 original_ref uuid not null unique,original_pin bytea not null unique check(octet_length(original_pin)=32),
 payload_pin bytea not null check(octet_length(payload_pin)=32),
 request_id uuid not null,recorded_at timestamptz not null,expires_at timestamptz not null,
 unique(organization_id,actor_id,request_id),
 unique(organization_id,client_id,shift_id),
 check(isfinite(start_at) and isfinite(end_at) and start_at<end_at),
 check(isfinite(recorded_at) and isfinite(expires_at) and recorded_at<expires_at)
);
create table private.mcp_assigned_candidate_confirmations (
 intent_id uuid primary key references private.mcp_assigned_candidate_intents,
 actor_id uuid not null,session_id text not null check(length(session_id)>0),
 confirmation_ref uuid not null unique,confirmed_at timestamptz not null
);
create table private.mcp_assigned_candidate_submissions (
 intent_id uuid primary key references private.mcp_assigned_candidate_confirmations,
 -- The actual candidate body is confined to the dedicated unexposed queue.
 -- A deployment must approve retention/purge before any future activation.
 payload jsonb not null check(jsonb_typeof(payload)='object' and octet_length(payload::text)<=100000),
 submitted_at timestamptz not null,request_id uuid not null unique
);
create table private.mcp_assigned_candidate_reviews (
 intent_id uuid primary key references private.mcp_assigned_candidate_submissions,
 reviewer_id uuid not null,reviewer_staff_id uuid not null,session_id text not null check(length(session_id)>0),
 review_ref uuid not null unique,
 outcome text not null check(outcome in ('confirmed-candidate','returned')),
 reviewed_at timestamptz not null
);
create table private.mcp_assigned_candidate_withdrawals (
 intent_id uuid primary key references private.mcp_assigned_candidate_intents,
 actor_id uuid not null,withdraw_ref uuid not null unique,withdrawn_at timestamptz not null
);
create function private.mcp_assigned_candidate_immutable()
returns trigger language plpgsql security invoker set search_path='' as $$
begin raise check_violation using message='scoped candidate evidence is append-only'; end$$;
do $$declare n text;begin
 foreach n in array array['controls','intents','confirmations','submissions','reviews','withdrawals'] loop
  n:='mcp_assigned_candidate_'||n;
  execute pg_catalog.format('alter table private.%I enable row level security',n);
  execute pg_catalog.format('alter table private.%I force row level security',n);
  execute pg_catalog.format('revoke all on private.%I from public,anon,authenticated,service_role,mcp_import',n);
  execute pg_catalog.format('create trigger mcp_assigned_candidate_immutable before update or delete or truncate on private.%I for each statement execute function private.mcp_assigned_candidate_immutable()',n);
 end loop;
end$$;

-- Exact assigned actor, independently re-evaluated even by a different
-- current reviewer. Never use auth.uid of that reviewer as the submitter.
-- Existing role/assignment and shift-child writes are serialized under the
-- same conservative lock discipline as existing MCP shift confirmation.
create function private.mcp_assigned_candidate_scope(
 p_org uuid,p_client uuid,p_shift uuid,p_actor uuid,p_oauth_client uuid,p_oauth_session uuid
) returns jsonb language plpgsql volatile security invoker set search_path='' set timezone='UTC' set lock_timeout='5s' as $$
declare c public.clients%rowtype;s public.shifts%rowtype;staff public.staffs%rowtype;
 ctl private.mcp_assigned_candidate_controls%rowtype;consent timestamptz;pin jsonb;
begin
 if p_org is null or p_client is null or p_shift is null or p_actor is null or p_oauth_client is null or p_oauth_session is null
  or current_setting('transaction_isolation')<>'read committed'
  or private.mcp_shift_create_oauth_valid(p_actor,p_oauth_client,p_oauth_session) is distinct from true then return null;end if;
 select granted_at into strict consent from auth.oauth_consents where user_id=p_actor and client_id=p_oauth_client and revoked_at is null for share;
 perform 1 from public.organizations where id=p_org and deleted_at is null for share;
 if not found then return null;end if;
 perform 1 from public.organization_members where organization_id=p_org and user_id=p_actor for share;
 if not found then return null;end if;
 lock table public.organization_member_roles,public.organization_roles,public.assignments,public.staffs in share mode;
 lock table private.mcp_assigned_candidate_controls,private.mcp_import_controls,private.mcp_shift_read_controls in share mode;
 select * into strict ctl from private.mcp_assigned_candidate_controls where organization_id=p_org order by revision desc limit 1;
 if ctl.enabled is distinct from true or ctl.valid_until<=clock_timestamp() or not exists(select 1 from private.mcp_import_controls where organization_id=p_org and enabled)
   or not exists(select 1 from private.mcp_shift_read_controls where organization_id=p_org and enabled) then return null;end if;
 perform 1 from auth.users u where u.id=p_actor and u.deleted_at is null and (u.banned_until is null or u.banned_until<=clock_timestamp()) for share;
 if not found then return null;end if;
 select * into strict staff from public.staffs where organization_id=p_org and user_id=p_actor and deleted_at is null and archived_at is null;
 if private.get_member_record_action_scope(p_org,p_actor,'create') is distinct from 'assigned'
  or not coalesce(private.get_member_shift_action_scope(p_org,p_actor,'view') in ('assigned','all'),false)
  or private.is_assigned_client_for_user(p_client,p_org,p_actor) is distinct from true
  or not exists(select 1 from public.assignments a where a.client_id=p_client and a.staff_id=staff.id
       and (a.helper_id is null or a.helper_id=p_actor)) then return null;end if;
 select * into strict c from public.clients where (id,organization_id)=(p_client,p_org) and deleted_at is null for share;
 lock table public.shifts,public.shift_segments,public.shift_segment_staffs,public.shift_staffs in share mode;
 select * into strict s from public.shifts where (id,organization_id,client_id)=(p_shift,p_org,p_client)
  and deleted_at is null and status='published' and isfinite(start_at) and isfinite(end_at) and end_at>start_at;
 if ctl.valid_until<=clock_timestamp() or private.mcp_shift_create_oauth_valid(p_actor,p_oauth_client,p_oauth_session) is distinct from true then return null;end if;
 pin:=jsonb_build_object('org',p_org,'actor',p_actor,'staff',to_jsonb(staff),'client',to_jsonb(c),
   'member',(select to_jsonb(m) from public.organization_members m where m.organization_id=p_org and m.user_id=p_actor),
   'roles',(select coalesce(jsonb_agg(jsonb_build_array(to_jsonb(m),to_jsonb(r)) order by r.id),'[]'::jsonb)
    from public.organization_member_roles m join public.organization_roles r on r.id=m.role_id
    where m.organization_id=p_org and m.user_id=p_actor),
   'assignments',(select coalesce(jsonb_agg(to_jsonb(a) order by a.id),'[]'::jsonb) from public.assignments a
    where a.client_id=p_client and (a.staff_id=staff.id or a.helper_id=p_actor)),
   'control',to_jsonb(ctl),'importControl',(select to_jsonb(i) from private.mcp_import_controls i where i.organization_id=p_org),
   'shiftReadControl',(select to_jsonb(i) from private.mcp_shift_read_controls i where i.organization_id=p_org),
   'consent',consent,'oauthClient',p_oauth_client,'oauthSession',p_oauth_session);
 return jsonb_build_object('staff',staff.id,'control',ctl.approval_id,'controlExpires',ctl.valid_until,
  'consent',consent,'startAt',s.start_at,'endAt',s.end_at,'shiftPin',encode(private.mcp_shift_change_snapshot(p_org,p_shift),'hex'),
  'scopePin',encode(extensions.digest(convert_to(pin::text,'UTF8'),'sha256'),'hex'));
exception when no_data_found or too_many_rows or data_exception or serialization_failure or deadlock_detected or lock_not_available then return null;
end$$;

create function private.mcp_assigned_candidate_payload_pin(p_payload jsonb)
returns bytea language plpgsql immutable security invoker set search_path='' as $$
begin
 if jsonb_typeof(p_payload) is distinct from 'object' or octet_length(p_payload::text)>100000
  or jsonb_typeof(p_payload->'meta') is distinct from 'object' or jsonb_typeof(p_payload->'values') is distinct from 'object'
  or jsonb_typeof(p_payload->'warnings') is distinct from 'array' or coalesce(p_payload->>'confidence','') not in ('high','medium','low')
 then return null;end if;
 if (select count(*) from jsonb_object_keys(p_payload))<>4 or not(p_payload ?& array['meta','values','warnings','confidence'])
  or (select count(*) from jsonb_object_keys(p_payload->'values'))>100 or jsonb_array_length(p_payload->'warnings')>50 then return null;end if;
 return extensions.digest(convert_to(p_payload::text,'UTF8'),'sha256');
end$$;


-- A candidate's metadata is never an authority. For this first narrow
-- slice require exact day/client name and integral-minute-or-second shift
-- bounds. Unsupported cross-midnight, fractional seconds or mismatch holds.
create function private.mcp_assigned_candidate_meta_matches(p_org uuid,p_client uuid,p_start timestamptz,p_end timestamptz,p_payload jsonb)
returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce(p_start<p_end and isfinite(p_start) and isfinite(p_end)
  and (p_start at time zone 'Asia/Tokyo')::date=(p_end at time zone 'Asia/Tokyo')::date
  and date_trunc('second',p_start)=p_start and date_trunc('second',p_end)=p_end
  and p_payload->'meta'->>'date'=to_char(p_start at time zone 'Asia/Tokyo','YYYY-MM-DD')
  and (p_payload->'meta'->>'start_at'=to_char(p_start at time zone 'Asia/Tokyo','HH24:MI:SS')
       or (date_trunc('minute',p_start)=p_start and p_payload->'meta'->>'start_at'=to_char(p_start at time zone 'Asia/Tokyo','HH24:MI')))
  and (p_payload->'meta'->>'end_at'=to_char(p_end at time zone 'Asia/Tokyo','HH24:MI:SS')
       or (date_trunc('minute',p_end)=p_end and p_payload->'meta'->>'end_at'=to_char(p_end at time zone 'Asia/Tokyo','HH24:MI')))
  and exists(select 1 from public.clients c where (c.id,c.organization_id)=(p_client,p_org)
   and c.deleted_at is null and c.name=p_payload->'meta'->>'client_name'),false)
$$;

-- Must reconstruct source + roles + exact shift + original consent, not
-- accept a returned identifier as authorization. Never rebind to a new head.
create function private.mcp_assigned_candidate_current(i private.mcp_assigned_candidate_intents)
returns boolean language plpgsql volatile security invoker set search_path='' set timezone='UTC' as $$
declare v jsonb;
begin
 if i.id is null or i.expires_at<=clock_timestamp() or exists(select 1 from private.mcp_assigned_candidate_withdrawals w where w.intent_id=i.id) then return false;end if;
 v:=private.mcp_assigned_candidate_scope(i.organization_id,i.client_id,i.shift_id,i.actor_id,i.oauth_client_id,i.oauth_session_id);
 return coalesce((v->>'staff',v->>'control',v->>'scopePin',v->>'shiftPin',(v->>'consent')::timestamptz,
  (v->>'startAt')::timestamptz,(v->>'endAt')::timestamptz)=(i.staff_id::text,i.control_approval_id::text,
   encode(i.scope_pin,'hex'),encode(i.shift_pin,'hex'),i.consent_granted_at,i.start_at,i.end_at)
  and i.expires_at<=(v->>'controlExpires')::timestamptz and i.expires_at>clock_timestamp(),false);
end$$;

-- Trusted protected source supplies independently reviewed opaque original
-- reference / fingerprint. No raw image, filename or outside storage fetch.
-- MCP context must match actual OAuth. This function is NOT granted/called.
create function private.prepare_mcp_assigned_candidate(
 p_org uuid,p_client uuid,p_shift uuid,p_shift_pin bytea,p_original_ref uuid,p_original_pin bytea,
 p_payload jsonb,p_request uuid,p_expires timestamptz
) returns uuid language plpgsql volatile security invoker set search_path='' set timezone='UTC' set lock_timeout='5s' as $$
declare actor uuid:=auth.uid();oc uuid;os uuid;v jsonb;h bytea;i uuid;
begin
 if actor is null or auth.role() is distinct from 'mcp_import' or p_original_ref is null or p_request is null
  or octet_length(p_original_pin) is distinct from 32 or octet_length(p_shift_pin) is distinct from 32
  or p_expires is null or not isfinite(p_expires) or p_expires<=clock_timestamp() then return null;end if;
 oc:=(auth.jwt()->>'client_id')::uuid;os:=(auth.jwt()->>'session_id')::uuid;
 h:=private.mcp_assigned_candidate_payload_pin(p_payload);if h is null then return null;end if;
 v:=private.mcp_assigned_candidate_scope(p_org,p_client,p_shift,actor,oc,os);
 if v is null or private.mcp_assigned_candidate_meta_matches(p_org,p_client,(v->>'startAt')::timestamptz,(v->>'endAt')::timestamptz,p_payload) is distinct from true
  or v->>'shiftPin' is distinct from encode(p_shift_pin,'hex')
  or p_expires>(v->>'controlExpires')::timestamptz
  or private.check_mcp_assigned_candidate_target(p_org,p_client,p_shift,actor,oc,os,p_shift_pin) is distinct from true then return null;end if;
 perform pg_advisory_xact_lock(hashtextextended('mcp_assigned_candidate:'||actor::text,0));
 if (select count(*) from private.mcp_assigned_candidate_intents x where x.actor_id=actor and x.recorded_at>clock_timestamp()-interval '1 hour')>=50
  or (select count(*) from private.mcp_assigned_candidate_intents x where x.actor_id=actor and x.expires_at>clock_timestamp())>=100
  or p_expires<=clock_timestamp()
  or private.mcp_assigned_candidate_scope(p_org,p_client,p_shift,actor,oc,os) is distinct from v
  or private.check_mcp_assigned_candidate_target(p_org,p_client,p_shift,actor,oc,os,p_shift_pin) is distinct from true then return null;end if;
 insert into private.mcp_assigned_candidate_intents(organization_id,client_id,shift_id,actor_id,staff_id,oauth_client_id,oauth_session_id,
 consent_granted_at,control_approval_id,start_at,end_at,scope_pin,shift_pin,original_ref,original_pin,payload_pin,request_id,recorded_at,expires_at)
 values(p_org,p_client,p_shift,actor,(v->>'staff')::uuid,oc,os,(v->>'consent')::timestamptz,(v->>'control')::uuid,
 (v->>'startAt')::timestamptz,(v->>'endAt')::timestamptz,decode(v->>'scopePin','hex'),p_shift_pin,p_original_ref,p_original_pin,h,p_request,clock_timestamp(),p_expires)
 returning id into i;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
 values(p_org,actor,'mcp.assigned-candidate.prepared','mcp_assigned_candidate',i::text,os::text,p_request::text,'success');
 if p_expires<=clock_timestamp() or private.mcp_assigned_candidate_scope(p_org,p_client,p_shift,actor,oc,os) is distinct from v
   or private.check_mcp_assigned_candidate_target(p_org,p_client,p_shift,actor,oc,os,p_shift_pin) is distinct from true then
   raise check_violation using message='candidate evidence changed';end if;
 return i;
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected or lock_not_available then return null;
end$$;

-- UI must later use a human confirmation of the exact server candidate and
-- original fingerprint; this separate web step never generates a report.
create function private.confirm_mcp_assigned_candidate_intent(p_org uuid,p_intent uuid,p_original_pin bytea,p_payload_pin bytea,p_confirmation uuid)
returns boolean language plpgsql volatile security invoker set search_path='' set lock_timeout='5s' as $$
declare i private.mcp_assigned_candidate_intents%rowtype;sid text:=auth.jwt()->>'session_id';actor uuid:=auth.uid();
begin
 if actor is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
  or sid is null or p_confirmation is null or private.is_session_active() is distinct from true then return false;end if;
 perform 1 from auth.users u where u.id=actor and u.deleted_at is null and (u.banned_until is null or u.banned_until<=clock_timestamp()) for share;
 if not found then return false;end if;
 perform 1 from public.profiles where id=actor and last_organization_id=p_org and deleted_at is null for share;
 if not found then return false;end if;
 select * into strict i from private.mcp_assigned_candidate_intents where (id,organization_id,actor_id)=(p_intent,p_org,actor) for update;
 if (i.original_pin,i.payload_pin) is distinct from(p_original_pin,p_payload_pin)
  or private.mcp_assigned_candidate_current(i) is distinct from true then return false;end if;
 perform 1 from public.user_session_activity where user_id=actor and auth_session_id=sid and revoked_at is null
  and last_activity>=clock_timestamp()-interval '24 hours' and absolute_expires_at>clock_timestamp() for share;
 if not found or private.is_session_active() is distinct from true or private.mcp_assigned_candidate_current(i) is distinct from true then return false;end if;
 insert into private.mcp_assigned_candidate_confirmations values(i.id,actor,sid,p_confirmation,clock_timestamp());
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
 values(p_org,actor,'mcp.assigned-candidate.intent-confirmed','mcp_assigned_candidate',i.id::text,sid,p_confirmation::text,'success');
 if private.mcp_assigned_candidate_current(i) is distinct from true or private.is_session_active() is distinct from true
  or not exists(select 1 from public.user_session_activity a where a.user_id=actor and a.auth_session_id=sid and a.revoked_at is null
    and a.last_activity>=clock_timestamp()-interval '24 hours' and a.absolute_expires_at>clock_timestamp()) then
  raise check_violation using message='candidate evidence changed';end if;
 return true;
exception when no_data_found or too_many_rows or data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected or lock_not_available then return false;
end$$;

-- All writes are to the new isolated private queue only. The legacy
-- public.ai_import_candidates and approve_ai_import_candidate never see it.
create function private.submit_mcp_assigned_candidate_bound(p_org uuid,p_intent uuid,p_payload jsonb,p_request uuid)
returns uuid language plpgsql volatile security invoker set search_path='' set lock_timeout='5s' as $$
declare i private.mcp_assigned_candidate_intents%rowtype;s private.mcp_assigned_candidate_submissions%rowtype;actor uuid:=auth.uid();h bytea;
begin
 if actor is null or auth.role() is distinct from 'mcp_import' or p_request is null then return null;end if;
 select * into strict i from private.mcp_assigned_candidate_intents where (id,organization_id,actor_id)=(p_intent,p_org,actor) for update;
 h:=private.mcp_assigned_candidate_payload_pin(p_payload);
 if h is null or h is distinct from i.payload_pin or private.mcp_assigned_candidate_current(i) is distinct from true
  or private.mcp_assigned_candidate_meta_matches(p_org,i.client_id,i.start_at,i.end_at,p_payload) is distinct from true
  or private.check_mcp_assigned_candidate_target(p_org,i.client_id,i.shift_id,actor,i.oauth_client_id,i.oauth_session_id,i.shift_pin) is distinct from true
  or not exists(select 1 from private.mcp_assigned_candidate_confirmations c where c.intent_id=i.id and c.actor_id=i.actor_id
    and c.confirmed_at>=i.recorded_at and c.confirmed_at<i.expires_at) or i.expires_at<=clock_timestamp() then return null;end if;
 select * into s from private.mcp_assigned_candidate_submissions where intent_id=i.id;
 if found then return case when s.request_id=p_request and private.mcp_assigned_candidate_payload_pin(s.payload)=h
  and private.mcp_assigned_candidate_current(i) is true
  and private.check_mcp_assigned_candidate_target(p_org,i.client_id,i.shift_id,actor,i.oauth_client_id,i.oauth_session_id,i.shift_pin) is true then i.id end;end if;
 if private.mcp_assigned_candidate_current(i) is distinct from true
  or private.check_mcp_assigned_candidate_target(p_org,i.client_id,i.shift_id,actor,i.oauth_client_id,i.oauth_session_id,i.shift_pin) is distinct from true then return null;end if;
 insert into private.mcp_assigned_candidate_submissions values(i.id,p_payload,clock_timestamp(),p_request);
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
 values(p_org,actor,'mcp.assigned-candidate.submitted','mcp_assigned_candidate',i.id::text,i.oauth_session_id::text,p_request::text,'success');
 if private.mcp_assigned_candidate_current(i) is distinct from true
  or private.check_mcp_assigned_candidate_target(p_org,i.client_id,i.shift_id,actor,i.oauth_client_id,i.oauth_session_id,i.shift_pin) is distinct from true then
  raise check_violation using message='candidate evidence changed';end if;
 return i.id;
exception when no_data_found or too_many_rows or data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected or lock_not_available then return null;
end$$;

-- Independent reviewer confirms custody and candidate scope only. Not a
-- completed report, not an actual legacy approval. No client/shift argument.
create function private.review_mcp_assigned_candidate_bound(p_org uuid,p_intent uuid,p_original_pin bytea,p_payload_pin bytea,p_review uuid,p_outcome text)
returns boolean language plpgsql volatile security invoker set search_path='' set lock_timeout='5s' as $$
declare i private.mcp_assigned_candidate_intents%rowtype;s private.mcp_assigned_candidate_submissions%rowtype;
 c private.mcp_assigned_candidate_confirmations%rowtype;staff uuid;sid text:=auth.jwt()->>'session_id';actor uuid:=auth.uid();
begin
 if actor is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
  or sid is null or p_review is null or p_outcome is null or p_outcome not in ('confirmed-candidate','returned')
  or private.is_session_active() is distinct from true then return false;end if;
 perform 1 from auth.users u where u.id=actor and u.deleted_at is null and (u.banned_until is null or u.banned_until<=clock_timestamp()) for share;
 if not found then return false;end if;
 perform 1 from public.profiles where id=actor and last_organization_id=p_org and deleted_at is null for share;
 if not found then return false;end if;
 select * into strict i from private.mcp_assigned_candidate_intents where (id,organization_id)=(p_intent,p_org) for update;
 if actor=i.actor_id or (i.original_pin,i.payload_pin) is distinct from(p_original_pin,p_payload_pin)
  or private.mcp_assigned_candidate_current(i) is distinct from true then return false;end if;
 select * into strict c from private.mcp_assigned_candidate_confirmations where intent_id=i.id;
 select * into strict s from private.mcp_assigned_candidate_submissions where intent_id=i.id;
 if c.actor_id<>i.actor_id or c.confirmed_at<i.recorded_at or s.submitted_at<c.confirmed_at or s.submitted_at>=i.expires_at
  or private.mcp_assigned_candidate_payload_pin(s.payload) is distinct from i.payload_pin
  or private.mcp_assigned_candidate_meta_matches(p_org,i.client_id,i.start_at,i.end_at,s.payload) is distinct from true then return false;end if;
 perform 1 from public.organization_members where organization_id=p_org and user_id=actor for share;
 if not found then return false;end if;
 select x.id into strict staff from public.staffs x where x.organization_id=p_org and x.user_id=actor and x.deleted_at is null and x.archived_at is null;
 if staff=i.staff_id or private.has_management_permission(p_org,actor,'reports') is distinct from true
  or private.can_record_action_for_client(p_org,i.client_id,'create') is distinct from true
  or private.can_record_action_for_client(p_org,i.client_id,'approve') is distinct from true then return false;end if;
 perform 1 from public.user_session_activity where user_id=actor and auth_session_id=sid and revoked_at is null
  and last_activity>=clock_timestamp()-interval '24 hours' and absolute_expires_at>clock_timestamp() for share;
 if not found or private.is_session_active() is distinct from true or private.mcp_assigned_candidate_current(i) is distinct from true then return false;end if;
 if private.has_management_permission(p_org,actor,'reports') is distinct from true
  or private.can_record_action_for_client(p_org,i.client_id,'create') is distinct from true
  or private.can_record_action_for_client(p_org,i.client_id,'approve') is distinct from true then return false;end if;
 insert into private.mcp_assigned_candidate_reviews values(i.id,actor,staff,sid,p_review,p_outcome,clock_timestamp());
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
 values(p_org,actor,'mcp.assigned-candidate.'||p_outcome,'mcp_assigned_candidate',i.id::text,sid,p_review::text,'success');
 if private.mcp_assigned_candidate_current(i) is distinct from true or private.is_session_active() is distinct from true
  or not exists(select 1 from public.user_session_activity a where a.user_id=actor and a.auth_session_id=sid and a.revoked_at is null
    and a.last_activity>=clock_timestamp()-interval '24 hours' and a.absolute_expires_at>clock_timestamp()) then
  raise check_violation using message='candidate evidence changed';end if;
 return true;
exception when no_data_found or too_many_rows or data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected or lock_not_available then return false;
end$$;

-- Owner may withdraw a pending private candidate even if source assignment
-- or OAuth has since changed; no response exposes candidate contents.
create function private.withdraw_mcp_assigned_candidate_bound(p_org uuid,p_intent uuid,p_withdraw uuid)
returns boolean language plpgsql volatile security invoker set search_path='' set lock_timeout='5s' as $$
declare i uuid;actor uuid:=auth.uid();sid text:=auth.jwt()->>'session_id';
begin
 if actor is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null or sid is null
  or p_withdraw is null or private.is_session_active() is distinct from true or private.is_org_member(p_org) is distinct from true then return false;end if;
 perform 1 from auth.users u where u.id=actor and u.deleted_at is null and (u.banned_until is null or u.banned_until<=clock_timestamp()) for share;
 if not found then return false;end if;
 perform 1 from public.profiles where id=actor and last_organization_id=p_org and deleted_at is null for share;
 if not found then return false;end if;
 perform 1 from public.user_session_activity where user_id=actor and auth_session_id=sid and revoked_at is null
  and last_activity>=clock_timestamp()-interval '24 hours' and absolute_expires_at>clock_timestamp() for share;
 if not found or private.is_session_active() is distinct from true then return false;end if;
 select x.id into strict i from private.mcp_assigned_candidate_intents x where (x.id,x.organization_id,x.actor_id)=(p_intent,p_org,actor) for update;
 perform 1 from public.organization_members where organization_id=p_org and user_id=actor for share;
 if not found or private.is_session_active() is distinct from true
  or private.is_org_member(p_org) is distinct from true
  or exists(select 1 from private.mcp_assigned_candidate_reviews r where r.intent_id=i) then return false;end if;
 insert into private.mcp_assigned_candidate_withdrawals values(i,actor,p_withdraw,clock_timestamp());
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
 values(p_org,actor,'mcp.assigned-candidate.withdrawn','mcp_assigned_candidate',i::text,sid,p_withdraw::text,'success');
 if private.is_session_active() is distinct from true or private.is_org_member(p_org) is distinct from true
  or not exists(select 1 from public.user_session_activity a where a.user_id=actor and a.auth_session_id=sid and a.revoked_at is null
    and a.last_activity>=clock_timestamp()-interval '24 hours' and a.absolute_expires_at>clock_timestamp()) then
  raise check_violation using message='candidate authority changed';end if;
 return true;
exception when no_data_found or too_many_rows or data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected or lock_not_available then return false;
end$$;

revoke all on function private.mcp_assigned_candidate_immutable(),
 private.mcp_assigned_candidate_scope(uuid,uuid,uuid,uuid,uuid,uuid),
 private.mcp_assigned_candidate_payload_pin(jsonb),
 private.mcp_assigned_candidate_meta_matches(uuid,uuid,timestamptz,timestamptz,jsonb),
 private.mcp_assigned_candidate_current(private.mcp_assigned_candidate_intents),
 private.prepare_mcp_assigned_candidate(uuid,uuid,uuid,bytea,uuid,bytea,jsonb,uuid,timestamptz),
 private.confirm_mcp_assigned_candidate_intent(uuid,uuid,bytea,bytea,uuid),
 private.submit_mcp_assigned_candidate_bound(uuid,uuid,jsonb,uuid),
 private.review_mcp_assigned_candidate_bound(uuid,uuid,bytea,bytea,uuid,text),
 private.withdraw_mcp_assigned_candidate_bound(uuid,uuid,uuid)
 from public,anon,authenticated,service_role,mcp_import;
