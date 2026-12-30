-- #286. Additional opt-in for a single connector, action and reviewed object.
-- Source readers enforce current business rights again, inside this transaction.
-- No public issuer and no default or inherited grants.
create table private.attendance_v2_mcp_permits (
  permit_id uuid primary key,
  organization_id uuid not null references public.organizations,
  actor_id uuid not null, membership_id uuid not null, membership_role text not null,
  client_id uuid not null, session_id uuid not null, consent_at timestamptz not null,
  purpose text not null check (purpose in ('own-payroll','rate-proposal','aggregate','leave-plan','shift-alternative')),
  resource_id uuid not null, mode_version bigint not null check(mode_version>0),
  grant_version bigint not null check(grant_version>0),
  actor_consent_id uuid not null, authority_id uuid not null, approved_by uuid not null,
  recorded_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  check(actor_consent_id<>authority_id and approved_by<>actor_id),
  check(isfinite(consent_at) and consent_at<=recorded_at and isfinite(expires_at) and recorded_at<expires_at),
  unique(organization_id,actor_id,session_id,purpose,resource_id)
);
create table private.attendance_v2_mcp_stops (
  permit_id uuid primary key references private.attendance_v2_mcp_permits,
  basis_id uuid not null unique, recorded_at timestamptz not null default clock_timestamp()
);
alter table private.attendance_v2_mcp_permits enable row level security;
alter table private.attendance_v2_mcp_permits force row level security;
alter table private.attendance_v2_mcp_stops enable row level security;
alter table private.attendance_v2_mcp_stops force row level security;
revoke all on private.attendance_v2_mcp_permits,private.attendance_v2_mcp_stops
 from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_mcp_permits before update or delete or truncate on private.attendance_v2_mcp_permits
 for each statement execute function private.attendance_v2_privilege_immutable();
create trigger immutable_mcp_stops before update or delete or truncate on private.attendance_v2_mcp_stops
 for each statement execute function private.attendance_v2_privilege_immutable();

create function private.attendance_v2_audit_mcp_permit()
returns trigger language plpgsql security invoker set search_path='' as $$
declare org uuid; action text;
begin
 if tg_table_name='attendance_v2_mcp_stops' then
   select organization_id into strict org from private.attendance_v2_mcp_permits where permit_id=new.permit_id for update;
   action:='attendance_v2.connector.stop';
 else
   org:=new.organization_id;
   action:='attendance_v2.connector.permit';
 end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(org,auth.uid(),action,'attendance_v2_mcp_permit',new.permit_id::text,'success');
 return new;
end$$;
revoke all on function private.attendance_v2_audit_mcp_permit() from public,anon,authenticated,service_role,mcp_import;
create trigger mcp_permit_audit before insert on private.attendance_v2_mcp_permits
 for each row execute function private.attendance_v2_audit_mcp_permit();
create trigger mcp_stop_audit before insert on private.attendance_v2_mcp_stops
 for each row execute function private.attendance_v2_audit_mcp_permit();

-- The private decision is only an invitation. The person must opt in from
-- their own active web session. Neither an OAuth token nor a web session
-- alone can create a permission. Stopping requires no active OAuth session.
create table private.attendance_v2_mcp_confirmations (
 permit_id uuid primary key references private.attendance_v2_mcp_permits,
 consent_id uuid not null unique, confirmed_at timestamptz not null default clock_timestamp()
);
alter table private.attendance_v2_mcp_confirmations enable row level security;
alter table private.attendance_v2_mcp_confirmations force row level security;
revoke all on private.attendance_v2_mcp_confirmations from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_mcp_confirmations before update or delete or truncate on private.attendance_v2_mcp_confirmations
 for each statement execute function private.attendance_v2_privilege_immutable();

create function public.attendance_v2_connector_choices(p_org uuid,p_permit uuid,p_choice text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 actor uuid:=auth.uid(); p private.attendance_v2_mcp_permits%rowtype;
 confirmed boolean; response jsonb:='[]'::jsonb;
begin
 if actor is null or auth.role() is distinct from 'authenticated' or auth.jwt() ? 'client_id'
   or current_setting('transaction_isolation')<>'read committed' or private.is_session_active() is not true
   or p_choice is null or p_choice not in ('list','confirm','stop') or (p_choice='list')<>(p_permit is null)
   then return null; end if;
 perform 1 from public.organization_members m
 join public.profiles f on f.id=m.user_id and f.last_organization_id=m.organization_id and f.deleted_at is null
 join auth.users u on u.id=m.user_id and u.deleted_at is null and (u.banned_until is null or u.banned_until<=clock_timestamp())
 join public.organizations o on o.id=m.organization_id and o.deleted_at is null
 where m.user_id=actor and m.organization_id=p_org for share of m,f,u,o;
 if not found then return null;end if;
 for p in select a.* from private.attendance_v2_mcp_permits a
   join public.organization_members m on (m.id,m.user_id,m.organization_id)=(a.membership_id,a.actor_id,a.organization_id)
   join private.attendance_v2_office_controls v on v.organization_id=a.organization_id
   where (a.organization_id,a.actor_id)=(p_org,actor) and (p_permit is null or a.permit_id=p_permit)
    and a.recorded_at<=clock_timestamp() and a.expires_at>clock_timestamp()
    and (p_choice='stop' or (v.mode='formal' and v.state_version=a.mode_version and m.role::text=a.membership_role))
    and not exists(select from private.attendance_v2_mcp_stops where permit_id=a.permit_id)
   order by a.recorded_at,a.permit_id for update of a for share of v
 loop
   if exists(select from private.attendance_v2_mcp_stops where permit_id=p.permit_id) then continue; end if;
   if p_choice='stop' then
     insert into private.attendance_v2_mcp_stops(permit_id,basis_id) values(p.permit_id,gen_random_uuid());
     return '{"state":"stopped"}'::jsonb;
   end if;
   perform 1 from auth.oauth_consents c
     join auth.sessions s on (s.user_id,s.oauth_client_id)=(c.user_id,c.client_id)
     join private.mcp_reauth_proofs r on (r.user_id,r.client_id,r.consent_granted_at)=(c.user_id,c.client_id,c.granted_at)
     where (c.user_id,c.client_id,c.granted_at,s.id)=(actor,p.client_id,p.consent_at,p.session_id)
       and c.revoked_at is null and s.created_at<=clock_timestamp() and s.created_at+interval '30 days'>clock_timestamp()
       and (s.not_after is null or s.not_after>clock_timestamp())
       and r.verified_at<=clock_timestamp() and r.verified_at+interval '30 days'>clock_timestamp()
     for share of c,s,r;
   if not found then continue;end if;
   confirmed:=exists(select from private.attendance_v2_mcp_confirmations
      where (permit_id,consent_id)=(p.permit_id,p.actor_consent_id));
   if p_choice='confirm' then
     if confirmed or p.expires_at<=clock_timestamp() or private.is_session_active() is not true then return null;end if;
     insert into private.attendance_v2_mcp_confirmations(permit_id,consent_id) values(p.permit_id,p.actor_consent_id);
     insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
     values(p_org,actor,'attendance_v2.connector.confirm','attendance_v2_mcp_permit',p.permit_id::text,'success');
     return '{"state":"confirmed"}'::jsonb;
   end if;
   response:=response||jsonb_build_array(jsonb_build_object('id',p.permit_id,'resource',p.resource_id,
     'connector',p.client_id,'purpose',p.purpose,'expires',p.expires_at,'confirmed',confirmed));
 end loop;
 if p_choice='list' and private.is_session_active() then return response;end if;
 return null;
end$$;
revoke all on function public.attendance_v2_connector_choices(uuid,uuid,text)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.attendance_v2_connector_choices(uuid,uuid,text) to authenticated;

-- Resource providers ship separately. Literal, schema-qualified calls only.
-- Missing providers return no data. No SQL fragment comes from a caller.
create function private.attendance_v2_connector_read(p private.attendance_v2_mcp_permits)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare response jsonb;
begin
 case p.purpose
 when 'own-payroll' then
   execute 'select private.attendance_v2_connector_gross($1,$2,$3,$4,$5)' into response
   using p.organization_id,p.actor_id,p.resource_id,p.mode_version,p.grant_version;
 when 'rate-proposal' then
   execute 'select private.attendance_v2_connector_rate($1,$2,$3,$4,$5)' into response
   using p.organization_id,p.actor_id,p.resource_id,p.mode_version,p.grant_version;
 when 'aggregate' then
   execute 'select private.attendance_v2_connector_total($1,$2,$3,$4,$5)' into response
   using p.organization_id,p.actor_id,p.resource_id,p.mode_version,p.grant_version;
 when 'leave-plan' then
   execute 'select private.attendance_v2_connector_leave($1,$2,$3,$4,$5)' into response
   using p.organization_id,p.actor_id,p.resource_id,p.mode_version,p.grant_version;
 when 'shift-alternative' then
   execute 'select private.attendance_v2_connector_alternative($1,$2,$3,$4,$5)' into response
   using p.organization_id,p.actor_id,p.resource_id,p.mode_version,p.grant_version;
 else return null;
 end case;
 return response;
exception when undefined_function or no_data_found or too_many_rows then return null;
end$$;
revoke all on function private.attendance_v2_connector_read(private.attendance_v2_mcp_permits)
 from public,anon,authenticated,service_role,mcp_import;

create function public.read_mcp_attendance_review(p_organization_id uuid,p_purpose text,p_resource_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 actor uuid:=auth.uid(); p private.attendance_v2_mcp_permits%rowtype;
 response jsonb; org uuid; reason text:='unavailable';
begin
 if actor is null or auth.role() is distinct from 'mcp_import'
   or current_setting('transaction_isolation')<>'read committed' then return null;end if;
 if private.is_mcp_oauth_active() is true then
   select m.organization_id into org from public.organization_members m
   join public.profiles f on f.id=m.user_id and f.deleted_at is null
   join auth.users u on u.id=m.user_id and u.deleted_at is null and (u.banned_until is null or u.banned_until<=clock_timestamp())
   join public.organizations o on o.id=m.organization_id and o.deleted_at is null
   where m.user_id=actor and m.organization_id=p_organization_id for share of m,f,u,o;
   if org is not null then
     select a.* into p from private.attendance_v2_mcp_permits a
     join private.attendance_v2_mcp_confirmations k on (k.permit_id,k.consent_id)=(a.permit_id,a.actor_consent_id)
       and k.confirmed_at between a.recorded_at and clock_timestamp()
     join auth.oauth_consents c on (c.user_id,c.client_id,c.granted_at)=(a.actor_id,a.client_id,a.consent_at)
     join public.organization_members m on (m.id,m.user_id,m.organization_id,m.role::text)=
       (a.membership_id,a.actor_id,a.organization_id,a.membership_role)
     join private.attendance_v2_office_controls v on v.organization_id=a.organization_id and v.mode='formal'
       and v.state_version=a.mode_version
     where (a.organization_id,a.actor_id,a.purpose,a.resource_id)=(org,actor,p_purpose,p_resource_id)
       and a.client_id::text=auth.jwt()->>'client_id' and a.session_id::text=auth.jwt()->>'session_id'
       and c.revoked_at is null and a.recorded_at<=clock_timestamp() and a.expires_at>clock_timestamp()
     for share of a,c,v;
     if found and not exists(select from private.attendance_v2_mcp_stops where permit_id=p.permit_id) then
       response:=private.attendance_v2_connector_read(p);
       if response is not null and jsonb_typeof(response)='object' then reason:='released';
       else response:=null;end if;
     end if;
   end if;
 end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome,details)
 values(org,actor,'attendance_v2.connector.read','attendance_v2_mcp_permit',p.permit_id::text,
   case when response is not null then 'success' else 'failure' end,
   jsonb_build_object('purpose',case when p_purpose in ('own-payroll','rate-proposal','aggregate','leave-plan','shift-alternative')
    then p_purpose else 'unavailable' end,'grantVersion',p.grant_version,'result',reason));
 if response is not null and (p.expires_at<=clock_timestamp() or private.is_mcp_oauth_active() is not true)
   then raise exception using errcode='40001',message='authorization changed';end if;
 return response;
end$$;
revoke all on function public.read_mcp_attendance_review(uuid,text,uuid) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_mcp_attendance_review(uuid,text,uuid) to mcp_import;
