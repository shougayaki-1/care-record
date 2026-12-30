-- #510. One authorization covers a single reviewed, fixed group. Versioned
-- worker bindings include assignment, contract and pay-contract pins. A read
-- never accepts an employee, filter, a minimum count or a time range.
create table private.attendance_v2_total_releases(
 release_id uuid primary key,
 organization_id uuid not null references public.organizations,
 employer_id uuid not null references private.attendance_v2_identity_employers,
 office_id uuid not null, group_id uuid not null, period_start date not null,
 minimum_people integer not null check(minimum_people>=2),
 bindings bigint[] not null, results bigint[] not null,
 mode_version bigint not null check(mode_version>0),
 policy_id uuid not null, approval_id uuid not null unique,
 version bigint not null unique default nextval('private.attendance_v2_gate_version'),
 expires_at timestamptz not null, created_at timestamptz not null default clock_timestamp(),
 check(isfinite(period_start) and extract(day from period_start)=1),
 check(created_at<expires_at and isfinite(expires_at) and policy_id<>approval_id),
 check(cardinality(bindings)>0 and array_ndims(bindings)=1 and array_ndims(results)=1
   and array_lower(bindings,1)=1 and array_lower(results,1)=1 and cardinality(bindings)=cardinality(results)
   and array_position(bindings,null) is null and array_position(results,null) is null)
);
create table private.attendance_v2_total_authorities(
 grant_version bigint primary key default nextval('private.attendance_v2_gate_version'),
 release_id uuid not null references private.attendance_v2_total_releases,
 holder_id uuid not null, membership_id uuid not null, role_name text not null,
 staff_id uuid not null, account_version bigint not null, authority_version bigint not null,
 issuer_version bigint not null references private.attendance_v2_privilege_events(version),
 decision_id uuid not null unique,
 channel text not null check(channel in ('web','api','export','cache','mcp','job')),
 expires_at timestamptz not null, created_at timestamptz not null default clock_timestamp(),
 check(created_at<expires_at and isfinite(expires_at))
);
create index attendance_v2_total_by_actor on private.attendance_v2_total_authorities(holder_id,release_id,channel);
create table private.attendance_v2_total_stops(
 grant_version bigint primary key references private.attendance_v2_total_authorities,
 basis_id uuid not null unique, recorded_at timestamptz not null default clock_timestamp()
);
-- Durable artifacts are private, immutable and never addressed by a bearer URL.
create table private.attendance_v2_total_artifacts(
 artifact_id uuid primary key default gen_random_uuid(),
 release_id uuid not null references private.attendance_v2_total_releases,
 producer_version bigint not null references private.attendance_v2_total_authorities,
 kind text not null check(kind in ('cache','export')),
 total_seconds bigint not null check(total_seconds between 0 and 9007199254740991),
 created_at timestamptz not null default clock_timestamp(),
 unique(release_id,producer_version,kind)
);
alter table private.attendance_v2_total_releases enable row level security;
alter table private.attendance_v2_total_releases force row level security;
alter table private.attendance_v2_total_authorities enable row level security;
alter table private.attendance_v2_total_authorities force row level security;
alter table private.attendance_v2_total_stops enable row level security;
alter table private.attendance_v2_total_stops force row level security;
alter table private.attendance_v2_total_artifacts enable row level security;
alter table private.attendance_v2_total_artifacts force row level security;
revoke all on private.attendance_v2_total_releases,private.attendance_v2_total_authorities,
 private.attendance_v2_total_stops,private.attendance_v2_total_artifacts from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_total_release before update or delete or truncate on private.attendance_v2_total_releases
 for each statement execute function private.attendance_v2_privilege_immutable();
create trigger immutable_total_authority before update or delete or truncate on private.attendance_v2_total_authorities
 for each statement execute function private.attendance_v2_privilege_immutable();
create trigger immutable_total_stop before update or delete or truncate on private.attendance_v2_total_stops
 for each statement execute function private.attendance_v2_privilege_immutable();
create trigger immutable_total_artifact before update or delete or truncate on private.attendance_v2_total_artifacts
 for each statement execute function private.attendance_v2_privilege_immutable();

create function private.attendance_v2_log_total_change()
returns trigger language plpgsql security invoker set search_path='' as $$
declare org uuid; ref uuid; act text;
begin
 case tg_table_name
 when 'attendance_v2_total_releases' then
   org:=new.organization_id;ref:=new.release_id;act:='review';
   perform private.attendance_v2_dependency_lock(org);
 when 'attendance_v2_total_authorities' then
   select organization_id into strict org from private.attendance_v2_total_releases where release_id=new.release_id for update;
   ref:=new.decision_id;act:='grant';
 when 'attendance_v2_total_stops' then
   select r.organization_id,a.decision_id into strict org,ref
    from private.attendance_v2_total_authorities a join private.attendance_v2_total_releases r using(release_id)
    where a.grant_version=new.grant_version for update of a;
   act:='stop';
 when 'attendance_v2_total_artifacts' then
   select organization_id into strict org from private.attendance_v2_total_releases where release_id=new.release_id;
   ref:=new.artifact_id;act:='prepare';
 end case;
 if tg_table_name='attendance_v2_total_stops' then new.recorded_at:=clock_timestamp();else new.created_at:=clock_timestamp();end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(org,auth.uid(),'attendance_v2.total.'||act,'attendance_v2_total',ref::text,'success');
 return new;
end$$;
revoke all on function private.attendance_v2_log_total_change() from public,anon,authenticated,service_role,mcp_import;
create trigger record_total_release before insert on private.attendance_v2_total_releases
 for each row execute function private.attendance_v2_log_total_change();
create trigger record_total_authority before insert on private.attendance_v2_total_authorities
 for each row execute function private.attendance_v2_log_total_change();
create trigger record_total_stop before insert on private.attendance_v2_total_stops
 for each row execute function private.attendance_v2_log_total_change();
create trigger record_total_artifact before insert on private.attendance_v2_total_artifacts
 for each row execute function private.attendance_v2_log_total_change();
-- Search by a fixed release id only. Check both membership and canonical
-- holder / employer mandate. Fail closed on overlapping authorizations.
create function private.attendance_v2_total_authority(
 r private.attendance_v2_total_releases,p_actor uuid,p_channel text,p_version bigint)
returns private.attendance_v2_total_authorities language plpgsql volatile security invoker set search_path='' as $$
declare a private.attendance_v2_total_authorities%rowtype;
 issuer private.attendance_v2_privilege_events%rowtype; holder uuid; t timestamptz;
begin
 select g.* into strict a from private.attendance_v2_total_authorities g
 join public.organization_members m on (m.id,m.role::text,m.user_id)=(g.membership_id,g.role_name,g.holder_id)
 join public.profiles f on f.id=m.user_id and f.deleted_at is null
 join public.organizations o on o.id=m.organization_id and o.deleted_at is null
 join auth.users u on u.id=m.user_id and u.deleted_at is null and (u.banned_until is null or u.banned_until<=clock_timestamp())
 join private.attendance_v2_office_controls c on c.organization_id=m.organization_id and c.mode='formal'
 where (m.organization_id,g.holder_id,g.release_id,g.channel,c.state_version)=
   (r.organization_id,p_actor,r.release_id,p_channel,r.mode_version)
   and g.created_at<=clock_timestamp() and g.expires_at>clock_timestamp()
   and not exists(select from private.attendance_v2_total_stops where grant_version=g.grant_version)
 for share of g,m,f,c,u,o;
 t:=clock_timestamp();
 if (p_version is not null and a.grant_version<>p_version) or a.expires_at<=t or r.expires_at<=t
  or r.created_at>t or a.created_at<r.created_at
  or exists(select from private.attendance_v2_total_stops where grant_version=a.grant_version) then return null;end if;
 select person_id into strict holder from private.attendance_v2_identity_staff
  where employer_id=r.employer_id and staff_id=a.staff_id;
 issuer:=private.attendance_v2_privilege_current_event(a.issuer_version,t);
 if (issuer.kind,issuer.organization_id,issuer.employer_id,issuer.mode_version)
    is distinct from ('responsible',r.organization_id,r.employer_id,r.mode_version)
  or holder=issuer.holder_person_id
  or private.attendance_v2_privilege_actor_is_current(r.employer_id,a.staff_id,p_actor,holder,
    a.account_version,a.authority_version,null,t) is not true
  or private.attendance_v2_privilege_actor_is_current(r.employer_id,issuer.holder_staff_id,
    issuer.holder_actor_id,issuer.holder_person_id,issuer.holder_account_version,issuer.holder_authority_version,
    issuer.holder_incident_version,t) is not true
  or exists(select from private.attendance_v2_privilege_bindings b
    join private.attendance_v2_identity_staff s on (s.staff_id,s.employer_id)=(b.staff_id,b.employer_id)
    where b.version=any(r.bindings) and s.person_id=holder) then return null;end if;
 return a;
exception when no_data_found or too_many_rows then return null;
end$$;
revoke all on function private.attendance_v2_total_authority(private.attendance_v2_total_releases,uuid,text,bigint)
 from public,anon,authenticated,service_role,mcp_import;

-- No disclosure here. A worker whose closed attendance is missing, superseded,
-- reopened, affected by a later input change, or outside this office blocks
-- the entire metric. A payroll-only change does not change worked seconds.
create function private.attendance_v2_total_snapshot(
 r private.attendance_v2_total_releases,out people uuid[],out worked bigint)
returns record language plpgsql volatile security invoker set search_path='' as $$
declare ending date:=(r.period_start+interval '1 month')::date; t timestamptz; i int;
 b private.attendance_v2_privilege_bindings%rowtype; who uuid; seconds bigint;
begin
 perform private.attendance_v2_dependency_lock(r.organization_id);
 people:='{}';worked:=0;t:=clock_timestamp();
 for i in 1..cardinality(r.bindings) loop
   select * into strict b from private.attendance_v2_privilege_bindings where version=r.bindings[i]
    and (organization_id,employer_id,office_id,binding_kind)=(r.organization_id,r.employer_id,r.office_id,'worker')
    and valid_from<=r.period_start and valid_until>=ending;
   if private.attendance_v2_privilege_binding_is_current(b.version,t) is not true
    or exists(select from private.attendance_v2_identity_incident_state(r.employer_id,b.staff_id,r.period_start,ending,t) x where x.blocked)
    or exists(select from private.attendance_v2_dependency_receipts d where d.organization_id=r.organization_id
      and d.effect in ('time','mode') and d.captured_at>=r.created_at and d.effective_from<ending and d.effective_until>r.period_start
      and (d.employer_id is null or d.employer_id=r.employer_id)
      and (d.office_id is null or d.office_id=r.office_id) and (d.worker_id is null or d.worker_id=b.staff_id))
    then raise no_data_found;end if;
   select person_id into strict who from private.attendance_v2_identity_staff
     where (employer_id,staff_id)=(r.employer_id,b.staff_id);
   perform 1 from private.attendance_v2_close_heads where
     (organization_id,staff_id,period_start,close_kind)=(r.organization_id,b.staff_id,r.period_start,'attendance') for share;
   select confirmed_worked_seconds into strict seconds
     from private.read_attendance_v2_sealed_attendance_result(r.organization_id,b.staff_id,r.period_start)
     where result_version=r.results[i] and mode_version=r.mode_version;
   people:=array_append(people,who); worked:=worked+seconds;
 end loop;
 if worked is null or worked>9007199254740991 then raise no_data_found;end if;
exception when no_data_found or too_many_rows or numeric_value_out_of_range then
 people:=null;worked:=null;
end$$;
revoke all on function private.attendance_v2_total_snapshot(private.attendance_v2_total_releases)
 from public,anon,authenticated,service_role,mcp_import;
-- The internal job may materialize an immutable candidate only. It never
-- receives an amount, a row count, identities or an output URL. A candidate
-- cannot itself authorize retrieval (including by the job holder).
create function private.attendance_v2_prepare_total(p_producer bigint,p_kind text)
returns void language plpgsql volatile security invoker set search_path='' as $$
declare r private.attendance_v2_total_releases%rowtype;
 maker uuid; snap record;
begin
 if current_setting('transaction_isolation')<>'read committed' or p_kind is null
  or p_kind not in ('cache','export') then return;end if;
 select b.* into strict r from private.attendance_v2_total_releases b
  join private.attendance_v2_total_authorities a using(release_id)
  where a.grant_version=p_producer and a.channel='job';
 perform 1 from private.attendance_v2_identity_employers where employer_id=r.employer_id for update;
 select holder_id into strict maker from private.attendance_v2_total_authorities where grant_version=p_producer;
 if (private.attendance_v2_total_authority(r,maker,'job',p_producer)).grant_version is null then return;end if;
 select * into snap from private.attendance_v2_total_snapshot(r);
 if snap.worked is null or cardinality(snap.people)<r.minimum_people or
  (select count(distinct p) from unnest(snap.people) p)<>cardinality(snap.people) then return;end if;
 if exists(select from private.attendance_v2_total_artifacts
   where (release_id,producer_version,kind)=(r.release_id,p_producer,p_kind)) then return;end if;
 if (private.attendance_v2_total_authority(r,maker,'job',p_producer)).grant_version is null then return;end if;
 insert into private.attendance_v2_total_artifacts(release_id,producer_version,kind,total_seconds)
 values(r.release_id,p_producer,p_kind,snap.worked);
exception when no_data_found or too_many_rows then return;
end$$;
revoke all on function private.attendance_v2_prepare_total(bigint,text)
 from public,anon,authenticated,service_role,mcp_import;

create function private.attendance_v2_publish_total(
 p_org uuid,p_release uuid,p_channel text,p_mode bigint,p_grant bigint)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare r private.attendance_v2_total_releases%rowtype;
 g private.attendance_v2_total_authorities%rowtype; actor uuid:=auth.uid(); snap record;
 artifact private.attendance_v2_total_artifacts%rowtype; producer uuid;
begin
 if actor is null or current_setting('transaction_isolation')<>'read committed' or p_channel is null
   or p_channel not in ('web','api','mcp','cache','export') then return null;end if;
 if p_channel='mcp' then
   if auth.role() is distinct from 'mcp_import' or p_mode is null or p_grant is null
     or private.is_mcp_oauth_active() is not true then return null;end if;
 elsif auth.role() is distinct from 'authenticated' or auth.jwt() ? 'client_id'
   or private.attendance_v2_privilege_lock_session() is not true
   or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true then return null;end if;
 select * into strict r from private.attendance_v2_total_releases
   where (release_id,organization_id)=(p_release,p_org) and (p_mode is null or mode_version=p_mode);
 perform 1 from private.attendance_v2_identity_employers where employer_id=r.employer_id for update;
 g:=private.attendance_v2_total_authority(r,actor,p_channel,p_grant);
 if g.grant_version is null then return null;end if;
 select * into snap from private.attendance_v2_total_snapshot(r);
 if snap.worked is null then return null;end if;
 if p_channel in ('cache','export') then
   select * into strict artifact from private.attendance_v2_total_artifacts
     where release_id=r.release_id and kind=p_channel and total_seconds=snap.worked;
   select holder_id into strict producer from private.attendance_v2_total_authorities
     where grant_version=artifact.producer_version;
   if (private.attendance_v2_total_authority(r,producer,'job',artifact.producer_version)).grant_version is null then return null;end if;
 end if;
 if private.attendance_v2_reserve_aggregate(r.employer_id,p_org,p_channel,p_release,r.version,snap.people,r.minimum_people)
    is not true then return null;end if;
 if (private.attendance_v2_total_authority(r,actor,p_channel,g.grant_version)).grant_version is null
   or (p_channel in ('cache','export') and (private.attendance_v2_total_authority(r,producer,'job',artifact.producer_version)).grant_version is null)
   or (case when p_channel='mcp' then private.is_mcp_oauth_active()
     else private.attendance_v2_privilege_session_at(clock_timestamp()) end) is not true
   then raise no_data_found;end if;
 return jsonb_build_object('totalSeconds',coalesce(artifact.total_seconds,snap.worked));
exception when no_data_found or too_many_rows then return null;
end$$;
revoke all on function private.attendance_v2_publish_total(uuid,uuid,text,bigint,bigint)
 from public,anon,authenticated,service_role,mcp_import;

create function private.attendance_v2_connector_total(
 p_org uuid,p_actor uuid,p_resource uuid,p_mode bigint,p_grant bigint)
returns jsonb language sql volatile security invoker set search_path='' as $$
 select case when p_actor=auth.uid() then private.attendance_v2_publish_total(p_org,p_resource,'mcp',p_mode,p_grant) end
$$;
revoke all on function private.attendance_v2_connector_total(uuid,uuid,uuid,bigint,bigint)
 from public,anon,authenticated,service_role,mcp_import;

create function public.read_attendance_v2_group_total(p_org uuid,p_release uuid,p_operation text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare response jsonb;
begin
 if p_operation in ('web','api','cache','export') and auth.role()='authenticated' and not (auth.jwt() ? 'client_id')
   and exists(select from public.profiles where id=auth.uid() and deleted_at is null and last_organization_id=p_org)
 then response:=private.attendance_v2_publish_total(p_org,p_release,p_operation,null,null);
 end if;
 if response is null and auth.uid() is not null then
   insert into public.audit_events(organization_id,actor_id,action_type,resource_type,outcome)
    values(null,auth.uid(),'attendance_v2.total.refused','attendance_v2_total','failure');
 end if;
 return response;
end$$;
revoke all on function public.read_attendance_v2_group_total(uuid,uuid,text) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_group_total(uuid,uuid,text) to authenticated;
-- A recipient can reach the lookup form without an unrelated V2 permission.
-- Return no identifiers, group count, member list, amount or case status.
create function public.has_attendance_v2_total_access(p_org uuid)
returns boolean language plpgsql volatile security definer set search_path='' as $$
declare s record;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt() ? 'client_id'
    or private.is_session_active() is not true or not exists(select from public.profiles where id=auth.uid()
    and deleted_at is null and last_organization_id=p_org) then return false;end if;
 for s in select r as release,a.channel,a.grant_version from private.attendance_v2_total_releases r
  join private.attendance_v2_total_authorities a using(release_id)
  where r.organization_id=p_org and a.holder_id=auth.uid() and a.channel in ('web','cache','export')
   and r.expires_at>clock_timestamp() and a.expires_at>clock_timestamp()
 loop
   if (private.attendance_v2_total_authority(s.release,auth.uid(),s.channel,s.grant_version)).grant_version is not null
     then return true;end if;
 end loop;
 return false;
end$$;
revoke all on function public.has_attendance_v2_total_access(uuid) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.has_attendance_v2_total_access(uuid) to authenticated;
