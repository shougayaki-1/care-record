-- One explicit, verifier-only recovery of an already claimed image. This
-- migration does not enable either the writer or the application recovery UI.
alter table private.report_image_machine_config add column recovery_active boolean not null default false;
create function private.report_image_recovery_active()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select active and recovery_active from private.report_image_machine_config where singleton),false)
$$;
revoke all on function private.report_image_recovery_active()
  from public,anon,authenticated,care_report_image_writer,care_report_image_verifier,care_report_image_disabled;

alter table public.report_image_upload_events add column machine_attempt_id uuid;
create unique index report_image_machine_attempt_once
  on public.report_image_upload_events(user_id, report_id, machine_attempt_id)
  where machine_attempt_id is not null;

create table private.report_image_recovery_leases (
  reservation_id uuid primary key references private.report_image_machine_grants(reservation_id) on delete cascade,
  verifier_session uuid not null unique,
  expires_at timestamptz not null,
  verified_at timestamptz,
  check (verified_at is null or verified_at < expires_at)
);
alter table private.report_image_recovery_leases enable row level security;
revoke all on private.report_image_recovery_leases
  from public,anon,authenticated,care_report_image_writer,care_report_image_verifier,care_report_image_disabled;

-- Only the first request for a correlation ID is allowed to enter the writer.
-- No verified epoch, credential or object key originates in the browser.
create function public.reserve_report_image_machine_attempt(p_organization uuid,p_report uuid,p_attempt uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  sid text := auth.jwt()->>'session_id';
  chosen uuid;
begin
  if p_attempt is null or not private.report_image_recovery_active() or actor is null
    or not private.report_image_actor_can_edit(actor,sid,p_organization,p_report) then
    raise exception 'access_denied';
  end if;
  -- Use the same report-based serialization as the existing reservation quota.
  perform pg_advisory_xact_lock(hashtextextended('report-image:'||p_report::text,0));
  if exists(select from public.report_image_upload_events e
    where e.report_id=p_report and e.user_id=actor and e.machine_attempt_id=p_attempt) then
    return null;
  end if;
  -- Other tabs cannot start another write while this actor still has a
  -- potentially written, recent, correlated attachment on this report.
  if exists(select from public.report_image_upload_events e join private.report_image_machine_grants g using(reservation_id)
    where e.report_id=p_report and e.user_id=actor and e.machine_attempt_id is not null
      and e.completed_at is null and e.canceled_at is null
      and e.created_at+interval '10 minutes'>clock_timestamp()) then
    raise exception 'previous_report_image_attempt_pending';
  end if;
  chosen := public.reserve_report_image_machine(p_organization,p_report);
  update public.report_image_upload_events e set machine_attempt_id=p_attempt
    where e.reservation_id=chosen and e.user_id=actor and e.report_id=p_report and e.machine_actor_session=sid;
  if not found then raise exception 'invalid_upload_reservation'; end if;
  return chosen;
end $$;
revoke all on function public.reserve_report_image_machine_attempt(uuid,uuid,uuid) from public,anon;
grant execute on function public.reserve_report_image_machine_attempt(uuid,uuid,uuid) to authenticated;

-- The existing claim function is also callable with a correlated reservation.
-- Fence its grant insertion at the DB so a gate-off race cannot create a new
-- writer lease. Uncorrelated/legacy claims remain unchanged.
create function private.guard_report_image_attempt_claim()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not private.report_image_recovery_active() and exists(
    select from public.report_image_upload_events e
    where e.reservation_id=new.reservation_id and e.machine_attempt_id is not null
  ) then raise exception using errcode='23514', message='report_image_recovery_disabled'; end if;
  return new;
end $$;
revoke all on function private.guard_report_image_attempt_claim()
  from public,anon,authenticated,care_report_image_writer,care_report_image_verifier,care_report_image_disabled;
create trigger report_image_attempt_requires_active_recovery before insert on private.report_image_machine_grants
  for each row execute function private.guard_report_image_attempt_claim();

-- An ordinary authenticated RPC is also callable by a browser. Return only a
-- small state; do not expose private paths, checksums, grants or session IDs.
create function public.get_report_image_machine_attempt(p_organization uuid,p_report uuid,p_attempt uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  sid text := auth.jwt()->>'session_id';
  e public.report_image_upload_events%rowtype;
  g private.report_image_machine_grants%rowtype;
  lease private.report_image_recovery_leases%rowtype;
begin
  if not private.report_image_recovery_active() or actor is null or p_attempt is null
    or not private.report_image_actor_can_edit(actor,sid,p_organization,p_report) then return 'unverified'; end if;
  select * into e from public.report_image_upload_events q
    where q.user_id=actor and q.machine_actor_session=sid and q.report_id=p_report and q.machine_attempt_id=p_attempt;
  if not found or e.canceled_at is not null then return 'unverified'; end if;
  select * into g from private.report_image_machine_grants q where q.reservation_id=e.reservation_id;
  if not found then
    return case when e.completed_at is null and e.created_at+interval '10 minutes'>clock_timestamp()
      then 'waiting' else 'unverified' end;
  end if;
  if g.organization_id is distinct from p_organization or g.actor_session is distinct from sid then return 'unverified'; end if;
  if g.image_id is not null or e.completed_at is not null then
    return case when g.image_id is not null and e.completed_at is not null
      and exists(select from public.report_images i join private.report_image_machine_objects o on o.image_id=i.id
        where i.id=g.image_id and i.report_id=p_report and i.storage_path=g.object_key
          and o.path_sha256=sha256(convert_to(g.object_key,'UTF8'))) then 'published' else 'unverified' end;
  end if;
  if e.created_at+interval '10 minutes'<=clock_timestamp()
    or not private.report_image_machine_session(g.writer_user,g.writer_session,'writer') then return 'unverified'; end if;
  if g.expires_at>clock_timestamp() then return 'waiting'; end if;
  select * into lease from private.report_image_recovery_leases l where l.reservation_id=e.reservation_id;
  if not found then return 'recoverable'; end if;
  if lease.expires_at<=clock_timestamp() or not private.report_image_machine_session(g.verifier_user,lease.verifier_session,'verifier')
    then return 'unverified'; end if;
  return case when lease.verified_at is not null then 'attested' else 'waiting' end;
end $$;
revoke all on function public.get_report_image_machine_attempt(uuid,uuid,uuid) from public,anon;
grant execute on function public.get_report_image_machine_attempt(uuid,uuid,uuid) to authenticated;

create function public.begin_report_image_machine_recovery(p_organization uuid,p_report uuid,p_attempt uuid,p_verifier_session uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  sid text := auth.jwt()->>'session_id';
  e public.report_image_upload_events%rowtype;
  g private.report_image_machine_grants%rowtype;
  deadline timestamptz;
begin
  if p_attempt is null or p_verifier_session is null or actor is null
    or not private.report_image_recovery_active()
    or not private.report_image_actor_can_edit(actor,sid,p_organization,p_report) then return false; end if;
  select * into e from public.report_image_upload_events q
    where q.user_id=actor and q.machine_actor_session=sid and q.report_id=p_report and q.machine_attempt_id=p_attempt
    for update;
  if not found or e.completed_at is not null or e.canceled_at is not null then return false; end if;
  select * into g from private.report_image_machine_grants q where q.reservation_id=e.reservation_id for update;
  if not found or g.organization_id is distinct from p_organization or g.actor_session is distinct from sid
    or g.image_id is not null or g.expires_at>clock_timestamp()
    or not private.report_image_actor_can_edit(actor,sid,p_organization,p_report)
    or not private.report_image_machine_session(g.writer_user,g.writer_session,'writer')
    or not private.report_image_machine_session(g.verifier_user,p_verifier_session,'verifier') then return false; end if;
  deadline := least(e.created_at+interval '10 minutes',clock_timestamp()+interval '60 seconds');
  if deadline<=clock_timestamp() then return false; end if;
  -- The original lease, its expiry and both original identities are immutable.
  -- A consumed recovery lease is not renewed, even following transport failure.
  begin
    insert into private.report_image_machine_used_sessions(session_id) values(p_verifier_session);
    insert into private.report_image_recovery_leases(reservation_id,verifier_session,expires_at)
      values(e.reservation_id,p_verifier_session,deadline);
  exception when unique_violation then return false;
  end;
  return true;
end $$;
revoke all on function public.begin_report_image_machine_recovery(uuid,uuid,uuid,uuid) from public,anon;
grant execute on function public.begin_report_image_machine_recovery(uuid,uuid,uuid,uuid) to authenticated;

create function private.report_image_recovery_allows(p_key text)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.report_image_recovery_active() and exists (
    select from private.report_image_recovery_leases l
      join private.report_image_machine_grants g using(reservation_id)
      join public.report_image_upload_events e using(reservation_id)
    where g.object_key=p_key and g.image_id is null and g.expires_at<=clock_timestamp()
      and l.expires_at>clock_timestamp() and l.verified_at is null
      and e.completed_at is null and e.canceled_at is null
      and e.machine_attempt_id is not null and e.machine_actor_session=g.actor_session
      and e.created_at+interval '10 minutes'>clock_timestamp()
      and auth.uid()=g.verifier_user and auth.jwt()->>'session_id'=l.verifier_session::text
      and private.report_image_machine_session(g.verifier_user,l.verifier_session,'verifier')
      and private.report_image_machine_session(g.writer_user,g.writer_session,'writer')
      and private.report_image_actor_can_edit(e.user_id,g.actor_session,g.organization_id,e.report_id))
$$;
revoke all on function private.report_image_recovery_allows(text)
  from public,anon,authenticated,care_report_image_writer,care_report_image_disabled;
grant execute on function private.report_image_recovery_allows(text) to care_report_image_verifier;

-- Same operations as the deployed bound verifier. No listing/signing/writing.
create policy "Dedicated report image recovery verifies only bound objects"
  on storage.objects for select to care_report_image_verifier using (
    bucket_id='report-images' and (
      storage.allow_only_operation('storage.object.get_authenticated')
      or storage.allow_only_operation('storage.object.get_authenticated_info'))
    and private.report_image_recovery_allows(name));

create function public.read_report_image_machine_recovery_intent()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'reservationId',e.reservation_id,'organizationId',g.organization_id,'reportId',e.report_id,
    'actorId',e.user_id,'actorSessionId',g.actor_session,'writerGrantId',g.writer_session,
    'sha256',g.file_sha,'byteLength',g.file_size)
  from private.report_image_recovery_leases l
    join private.report_image_machine_grants g using(reservation_id)
    join public.report_image_upload_events e using(reservation_id)
  where auth.jwt()->>'session_id'=l.verifier_session::text and private.report_image_recovery_allows(g.object_key)
$$;
revoke all on function public.read_report_image_machine_recovery_intent()
  from public,anon,authenticated,care_report_image_writer,care_report_image_disabled;
grant execute on function public.read_report_image_machine_recovery_intent() to care_report_image_verifier;

create function public.attest_report_image_machine_recovery(p_reservation uuid,p_sha text,p_size integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare observed_at timestamptz := clock_timestamp();
begin
  update private.report_image_recovery_leases l set verified_at=observed_at
  from private.report_image_machine_grants g
  where g.reservation_id=l.reservation_id and l.reservation_id=p_reservation and l.expires_at>observed_at
    and g.file_sha=p_sha and g.file_size=p_size and l.verified_at is null
    and private.report_image_recovery_allows(g.object_key)
    and exists(select from storage.objects o where o.bucket_id='report-images' and o.name=g.object_key
      and o.metadata->>'size'=g.file_size::text and o.metadata->>'mimetype'='image/webp');
  return found;
end $$;
revoke all on function public.attest_report_image_machine_recovery(uuid,text,integer)
  from public,anon,authenticated,care_report_image_writer,care_report_image_disabled;
grant execute on function public.attest_report_image_machine_recovery(uuid,text,integer) to care_report_image_verifier;

create function public.finalize_report_image_machine_recovery(p_organization uuid,p_report uuid,p_attempt uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  sid text := auth.jwt()->>'session_id';
  e public.report_image_upload_events%rowtype;
  g private.report_image_machine_grants%rowtype;
  lease private.report_image_recovery_leases%rowtype;
  image uuid;
begin
  if p_attempt is null or actor is null or not private.report_image_recovery_active()
    or not private.report_image_actor_can_edit(actor,sid,p_organization,p_report) then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended('report-image:'||p_report::text,0));
  select * into e from public.report_image_upload_events q
    where q.user_id=actor and q.machine_actor_session=sid and q.report_id=p_report and q.machine_attempt_id=p_attempt for update;
  if not found or e.canceled_at is not null then return null; end if;
  select * into g from private.report_image_machine_grants q where q.reservation_id=e.reservation_id for update;
  if not found or g.organization_id is distinct from p_organization or g.actor_session is distinct from sid
    or not private.report_image_actor_can_edit(actor,sid,p_organization,p_report) then return null; end if;
  if g.image_id is not null or e.completed_at is not null then
    if public.get_report_image_machine_attempt(p_organization,p_report,p_attempt)='published' then return g.image_id; end if;
    return null;
  end if;
  select * into lease from private.report_image_recovery_leases l where l.reservation_id=e.reservation_id for update;
  if not found or lease.verified_at is null then return null; end if;
  perform 1 from public.reports r where r.id=p_report and r.deleted_at is null and r.status<>'approved' for update;
  if not found or lease.expires_at<=clock_timestamp() or e.created_at+interval '10 minutes'<=clock_timestamp()
    or g.expires_at>clock_timestamp() or not private.report_image_recovery_active()
    or not private.report_image_actor_can_edit(actor,sid,p_organization,p_report)
    or not private.report_image_machine_session(g.writer_user,g.writer_session,'writer')
    or not private.report_image_machine_session(g.verifier_user,lease.verifier_session,'verifier')
    or (select count(*) from public.report_images i where i.report_id=p_report)>=20
    or not exists(select from storage.objects o where o.bucket_id='report-images' and o.name=g.object_key
      and o.metadata->>'size'=g.file_size::text and o.metadata->>'mimetype'='image/webp') then return null; end if;
  insert into public.report_images(report_id,storage_path) values(p_report,g.object_key) returning id into image;
  update public.report_image_upload_events set completed_at=clock_timestamp() where reservation_id=e.reservation_id;
  update private.report_image_machine_grants set image_id=image,verified_at=coalesce(verified_at,lease.verified_at)
    where reservation_id=e.reservation_id;
  update private.report_image_machine_objects set image_id=image
    where path_sha256=sha256(convert_to(g.object_key,'UTF8')) and image_id is null;
  if not found then raise exception 'report image object visibility binding missing'; end if;
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,details)
    values(p_organization,actor,'report_image.upload','report',p_report::text,sid,
      jsonb_build_object('imageId',image,'storedContentType','image/webp','storedSize',g.file_size));
  return image;
end $$;
revoke all on function public.finalize_report_image_machine_recovery(uuid,uuid,uuid) from public,anon;
grant execute on function public.finalize_report_image_machine_recovery(uuid,uuid,uuid) to authenticated;
