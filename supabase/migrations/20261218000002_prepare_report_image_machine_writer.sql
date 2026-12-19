-- Prepared disabled. Machine identities and cutover are separately controlled.
do $$
begin
  if to_regprocedure('storage.allow_only_operation(text)') is null then
    raise exception 'report image writer requires operation-aware Storage RLS';
  end if;
  create role care_report_image_writer nologin noinherit nobypassrls;
  create role care_report_image_verifier nologin noinherit nobypassrls;
  create role care_report_image_disabled nologin noinherit nobypassrls;
end $$;
grant care_report_image_writer, care_report_image_verifier, care_report_image_disabled to authenticator;
grant usage on schema public, private, storage to care_report_image_writer, care_report_image_verifier;
grant insert on storage.objects to care_report_image_writer;
grant select on storage.objects to care_report_image_verifier;

create table private.report_image_machine_accounts (
  user_id uuid primary key references auth.users(id) on delete restrict,
  purpose text not null check (purpose in ('writer','verifier')),
  enabled boolean not null default false
);
create unique index report_image_machine_accounts_one_active
  on private.report_image_machine_accounts(purpose) where enabled;
create table private.report_image_machine_config (
  singleton boolean primary key default true check (singleton),
  active boolean not null default false
);
insert into private.report_image_machine_config default values;
-- Tombstones are intentionally independent of a report's retention lifecycle.
-- A previously scoped machine session may never acquire another object.
create table private.report_image_machine_used_sessions (
  session_id uuid primary key,
  claimed_at timestamptz not null default now()
);
alter table private.report_image_machine_used_sessions enable row level security;
revoke all on private.report_image_machine_used_sessions from public,anon,authenticated,
  care_report_image_writer,care_report_image_verifier;
-- Keep this path tombstone even after a reservation/report is deleted. As long
-- as an object exists, it must not fall back into legacy visibility rules.
create table private.report_image_machine_objects (
  path_sha256 bytea primary key,
  image_id uuid
);
alter table private.report_image_machine_objects enable row level security;
revoke all on private.report_image_machine_objects from public,anon,authenticated,
  care_report_image_writer,care_report_image_verifier;

create table private.report_image_machine_grants (
  reservation_id uuid primary key references public.report_image_upload_events(reservation_id) on delete cascade,
  organization_id uuid not null,
  actor_session text not null,
  object_key text not null unique,
  writer_session uuid not null unique,
  verifier_session uuid not null unique,
  writer_user uuid not null references private.report_image_machine_accounts(user_id),
  verifier_user uuid not null references private.report_image_machine_accounts(user_id),
  file_sha text not null check (file_sha ~ '^[a-f0-9]{64}$'),
  file_size integer not null check (file_size between 1 and 10485760),
  expires_at timestamptz not null,
  verified_at timestamptz,
  image_id uuid,
  check (writer_user <> verifier_user and writer_session <> verifier_session),
  check (image_id is null or verified_at is not null)
);
alter table private.report_image_machine_accounts enable row level security;
alter table private.report_image_machine_config enable row level security;
alter table private.report_image_machine_grants enable row level security;
revoke all on private.report_image_machine_accounts, private.report_image_machine_config, private.report_image_machine_grants
  from public,anon,authenticated,care_report_image_writer,care_report_image_verifier;

-- Retain the currently configured Hook URI and exact ordinary OAuth / MCP behavior.
-- Immutable machine users take precedence; disable by retaining their tombstone row.
create or replace function public.mcp_access_token_hook(event jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  claims jsonb := event -> 'claims';
  machine private.report_image_machine_accounts%rowtype;
  machine_role text;
begin
  select a.* into machine from private.report_image_machine_accounts a
    where a.user_id::text = event ->> 'user_id';
  if found then
    machine_role := case
      when machine.enabled and event ->> 'authentication_method' = 'password'
        and nullif(coalesce(event ->> 'client_id', claims ->> 'client_id'), '') is null
        and coalesce((select active from private.report_image_machine_config where singleton),false)
      then case machine.purpose when 'writer' then 'care_report_image_writer' else 'care_report_image_verifier' end
      else 'care_report_image_disabled' end;
    return jsonb_set(event, '{claims}', jsonb_set(claims, '{role}', to_jsonb(machine_role)));
  end if;
  if nullif(coalesce(event ->> 'client_id', claims ->> 'client_id'), '') is not null then
    return jsonb_set(event, '{claims}', jsonb_set(claims, '{role}', '"mcp_import"'::jsonb));
  end if;
  return event;
end $$;
revoke all on function public.mcp_access_token_hook(jsonb) from public,anon,authenticated,mcp_import,
  care_report_image_writer,care_report_image_verifier,care_report_image_disabled;
grant execute on function public.mcp_access_token_hook(jsonb) to supabase_auth_admin;

create function private.report_image_machine_active()
returns boolean language sql stable security definer set search_path = '' as $$
 select coalesce((select active from private.report_image_machine_config where singleton),false)
$$;
revoke all on function private.report_image_machine_active() from public,anon,authenticated;
grant execute on function private.report_image_machine_active() to authenticated;

-- Unrelated policies, read, and delete remain unchanged. When active, fencing
-- closes the legacy authenticated paths without reopening any preexisting deny.
create policy "Dedicated mode fences legacy report image storage insert" on storage.objects
 as restrictive for insert to authenticated with check (
   bucket_id<>'report-images' or not private.report_image_machine_active());
create policy "Dedicated mode fences legacy image reference insert" on public.report_images
 as restrictive for insert to authenticated with check (not private.report_image_machine_active());

-- Existing legacy paths are not modified. A new machine-origin object is
-- readable by the existing authorized viewer only after the matching real
-- reference was published, never simply because the object exists in Storage.
create function private.report_image_machine_is_visible(p_key text)
returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (
    select from private.report_image_machine_objects o
      where o.path_sha256=sha256(convert_to(p_key,'UTF8'))
      and not exists (select from public.report_images i where i.id=o.image_id and i.storage_path=p_key)
  )
$$;
revoke all on function private.report_image_machine_is_visible(text) from public,anon,authenticated;
grant execute on function private.report_image_machine_is_visible(text) to authenticated;
create policy "Machine report image pending bytes stay private" on storage.objects
 as restrictive for select to authenticated using (
   bucket_id<>'report-images' or private.report_image_machine_is_visible(objects.name));

alter table public.report_image_upload_events add column machine_actor_session text;

-- Preserve the old optional cleanup path but do not let it complete or cancel
-- a scoped claim, including while the switch is off during rollback.
create or replace function public.finish_report_image_upload(p_reservation_id uuid, p_completed boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null then raise exception 'authentication_required'; end if;
  update public.report_image_upload_events e
  set completed_at = case when p_completed then now() else e.completed_at end,
      canceled_at = case when p_completed then e.canceled_at else now() end
  where e.reservation_id=p_reservation_id and e.user_id=actor
    and e.completed_at is null and e.canceled_at is null
    and (not p_completed or not private.report_image_machine_active())
    and e.machine_actor_session is null
    and not exists(select 1 from private.report_image_machine_grants g where g.reservation_id=e.reservation_id);
  if not found then raise exception 'invalid_upload_reservation'; end if;
end $$;
revoke all on function public.finish_report_image_upload(uuid,boolean) from public,anon;
grant execute on function public.finish_report_image_upload(uuid,boolean) to authenticated;

-- This helper checks original actor rights even when invoked under a machine JWT.
create function private.report_image_actor_can_edit(p_actor uuid,p_session text,p_org uuid,p_report uuid)
returns boolean language sql stable security definer set search_path = '' as $$
 select exists (select 1 from public.user_session_activity a
   join auth.sessions s on s.user_id=a.user_id and s.id=case
     when p_session ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
     then p_session::uuid else null::uuid end
   where a.user_id=p_actor and a.auth_session_id=p_session and a.revoked_at is null
     and a.last_activity>=clock_timestamp()-interval '24 hours' and a.absolute_expires_at>clock_timestamp()
     and (s.not_after is null or s.not_after>clock_timestamp()))
 and exists (select 1 from public.reports r join public.clients c on c.id=r.client_id
   where r.id=p_report and c.organization_id=p_org and r.deleted_at is null and c.deleted_at is null
     and r.status<>'approved'
     and (private.get_member_record_action_scope(p_org,p_actor,'edit')='all'
       or (private.get_member_record_action_scope(p_org,p_actor,'edit')='assigned'
         and private.is_assigned_client_for_user(c.id,p_org,p_actor))))
$$;
revoke all on function private.report_image_actor_can_edit(uuid,text,uuid,uuid) from public,anon,authenticated;

create function private.report_image_machine_session(p_user uuid,p_session uuid,p_purpose text)
returns boolean language sql stable security definer set search_path = '' as $$
 select exists(select 1 from private.report_image_machine_accounts a join auth.sessions s on s.user_id=a.user_id
  where a.user_id=p_user and s.id=p_session and a.purpose=p_purpose and a.enabled
    and (s.not_after is null or s.not_after>clock_timestamp())
    and not exists(select 1 from public.organization_members m where m.user_id=a.user_id))
$$;
revoke all on function private.report_image_machine_session(uuid,uuid,text) from public,anon,authenticated;

-- Bind the same authoritative browser session at reservation time and at each
-- later checkpoint. A general legacy reservation cannot be upgraded into a grant.
create function public.reserve_report_image_machine(p_organization uuid,p_report uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  bound_session text := auth.jwt()->>'session_id';
  reservation uuid;
begin
  if not private.report_image_machine_active() or actor is null or bound_session is null
    or not private.report_image_actor_can_edit(actor,bound_session,p_organization,p_report) then
    raise exception 'access_denied';
  end if;
  reservation := public.reserve_report_image_upload(p_report);
  update public.report_image_upload_events set machine_actor_session=bound_session
   where reservation_id=reservation and user_id=actor and report_id=p_report;
  if not found then raise exception 'invalid_upload_reservation'; end if;
  return reservation;
end $$;
revoke all on function public.reserve_report_image_machine(uuid,uuid) from public,anon;
grant execute on function public.reserve_report_image_machine(uuid,uuid) to authenticated;

create function public.claim_report_image_machine(
  p_reservation uuid,p_organization uuid,p_report uuid,p_writer_session uuid,p_verifier_session uuid,p_sha text,p_size integer
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  actor_session text := auth.jwt()->>'session_id';
  writer_id uuid;
  verifier_id uuid;
  object_key text;
  rid uuid;
begin
  if not private.report_image_machine_active() or actor is null
    or p_sha is null or p_sha !~ '^[a-f0-9]{64}$' or p_size is null or p_size not between 1 and 10485760
    or not private.report_image_actor_can_edit(actor,actor_session,p_organization,p_report) then return false; end if;
  select a.user_id into writer_id from private.report_image_machine_accounts a where a.enabled and a.purpose='writer';
  select a.user_id into verifier_id from private.report_image_machine_accounts a where a.enabled and a.purpose='verifier';
  if not private.report_image_machine_session(writer_id,p_writer_session,'writer')
    or not private.report_image_machine_session(verifier_id,p_verifier_session,'verifier') then return false; end if;
  select e.reservation_id into rid from public.report_image_upload_events e
    where e.reservation_id=p_reservation and e.user_id=actor and e.report_id=p_report
      and e.machine_actor_session=actor_session and e.completed_at is null and e.canceled_at is null and e.created_at>=clock_timestamp()-interval '10 minutes'
    for update;
  if not found then return false; end if;
  perform 1 from public.reports r where r.id=p_report and r.deleted_at is null and r.status<>'approved' for update;
  if not found or not private.report_image_actor_can_edit(actor,actor_session,p_organization,p_report) then return false; end if;
  object_key := p_organization::text||'/'||p_report::text||'/'||rid::text||'.webp';
  -- One subtransaction: a duplicate or failed grant must not consume
  -- an unrelated session or leave a partially established binding.
  begin
    insert into private.report_image_machine_used_sessions(session_id)
      select session_id from (values (p_writer_session), (p_verifier_session)) as s(session_id) order by session_id;
    insert into private.report_image_machine_objects(path_sha256) values (sha256(convert_to(object_key,'UTF8')));
    insert into private.report_image_machine_grants (
      reservation_id,organization_id,actor_session,object_key,writer_session,verifier_session,writer_user,verifier_user,file_sha,file_size,expires_at
    ) values (rid,p_organization,actor_session,object_key,
      p_writer_session,p_verifier_session,writer_id,verifier_id,p_sha,p_size,clock_timestamp()+interval '60 seconds');
  exception when unique_violation then
    return false;
  end;
  return true;
end $$;
revoke all on function public.claim_report_image_machine(uuid,uuid,uuid,uuid,uuid,text,integer) from public,anon;
grant execute on function public.claim_report_image_machine(uuid,uuid,uuid,uuid,uuid,text,integer) to authenticated;

create function private.report_image_machine_allows(p_key text,p_purpose text,p_metadata jsonb)
returns boolean language sql stable security definer set search_path = '' as $$
 select private.report_image_machine_active() and exists (
 select 1 from private.report_image_machine_grants g join public.report_image_upload_events e using(reservation_id)
 where g.object_key=p_key and g.expires_at>clock_timestamp() and g.verified_at is null and g.image_id is null
   and e.canceled_at is null and e.completed_at is null
   and private.report_image_actor_can_edit(e.user_id,g.actor_session,g.organization_id,e.report_id)
   and case p_purpose
   when 'writer' then auth.uid()=g.writer_user and auth.jwt()->>'session_id'=g.writer_session::text
     and private.report_image_machine_session(g.writer_user,g.writer_session,'writer')
     and p_metadata->>'mimetype'='image/webp'
     and coalesce(p_metadata->>'size',p_metadata->>'contentLength')=g.file_size::text
   when 'verifier' then auth.uid()=g.verifier_user and auth.jwt()->>'session_id'=g.verifier_session::text
     and private.report_image_machine_session(g.verifier_user,g.verifier_session,'verifier')
   else false end)
$$;
revoke all on function private.report_image_machine_allows(text,text,jsonb) from public,anon,authenticated;
grant execute on function private.report_image_machine_allows(text,text,jsonb) to care_report_image_writer,care_report_image_verifier;
create policy "Dedicated report image writer inserts only claimed objects" on storage.objects
 for insert to care_report_image_writer with check (
   bucket_id='report-images' and storage.allow_only_operation('storage.object.upload')
   and private.report_image_machine_allows(name,'writer',metadata));
create policy "Dedicated report image verifier reads only claimed objects" on storage.objects
 for select to care_report_image_verifier using (
   bucket_id='report-images' and storage.allow_only_operation('storage.object.get_authenticated')
   and private.report_image_machine_allows(name,'verifier',null));

create function public.attest_report_image_machine(p_reservation uuid,p_sha text,p_size integer)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
 update private.report_image_machine_grants g set verified_at=clock_timestamp()
 where g.reservation_id=p_reservation and g.file_sha=p_sha and g.file_size=p_size
   and private.report_image_machine_allows(g.object_key,'verifier',null)
   and exists (select 1 from storage.objects o where o.bucket_id='report-images' and o.name=g.object_key
      and o.metadata->>'size'=g.file_size::text and o.metadata->>'mimetype'='image/webp');
 return found;
end $$;
revoke all on function public.attest_report_image_machine(uuid,text,integer) from public,anon,authenticated;
grant execute on function public.attest_report_image_machine(uuid,text,integer) to care_report_image_verifier;

create function public.finalize_report_image_machine(p_reservation uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  actor_session text := auth.jwt()->>'session_id';
  g private.report_image_machine_grants%rowtype;
  e public.report_image_upload_events%rowtype;
  image uuid;
begin
  if not private.report_image_machine_active() or actor is null then return null; end if;
  select * into e from public.report_image_upload_events where reservation_id=p_reservation and user_id=actor for update;
  if not found or e.canceled_at is not null then return null; end if;
  select * into g from private.report_image_machine_grants where reservation_id=p_reservation for update;
  if not found or g.actor_session is distinct from actor_session or g.verified_at is null
    or not private.report_image_actor_can_edit(actor,actor_session,g.organization_id,e.report_id) then return null; end if;
  if g.image_id is not null then return g.image_id; end if;
  perform 1 from public.reports r where r.id=e.report_id and r.deleted_at is null and r.status<>'approved' for update;
  if not found or e.completed_at is not null or g.expires_at<=clock_timestamp()
    or not private.report_image_actor_can_edit(actor,actor_session,g.organization_id,e.report_id)
    or not private.report_image_machine_session(g.writer_user,g.writer_session,'writer')
    or not private.report_image_machine_session(g.verifier_user,g.verifier_session,'verifier') then return null; end if;
  insert into public.report_images(report_id,storage_path) values(e.report_id,g.object_key) returning id into image;
  update public.report_image_upload_events set completed_at=clock_timestamp() where reservation_id=p_reservation;
  update private.report_image_machine_grants set image_id=image where reservation_id=p_reservation;
  update private.report_image_machine_objects set image_id=image where path_sha256=sha256(convert_to(g.object_key,'UTF8'));
  if not found then raise exception 'report image object visibility binding missing'; end if;
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,details)
    values(g.organization_id,actor,'report_image.upload','report',e.report_id::text,actor_session,
      jsonb_build_object('imageId',image,'storedContentType','image/webp','storedSize',g.file_size));
  return image;
end $$;
revoke all on function public.finalize_report_image_machine(uuid) from public,anon;
grant execute on function public.finalize_report_image_machine(uuid) to authenticated;
