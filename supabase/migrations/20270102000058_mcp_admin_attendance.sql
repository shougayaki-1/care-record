-- #858: explicitly consented current-owner, exact-target attendance summary.
-- Preserve existing T0 personal consent and its Web list response contract.
alter table private.mcp_personal_overview_consents
 drop constraint mcp_personal_overview_consents_purpose_check,
 add constraint mcp_personal_overview_consents_purpose_check
 check(purpose in ('attendance','statements','admin_attendance','admin_payroll_status')),
 add column target_staff_id uuid references public.staffs,
 add column target_contract_id uuid,
 add column target_period_start date,
 add column target_period_end date,
 add constraint mcp_payroll_status_target_shape check(
   case when purpose='admin_payroll_status' then
    num_nonnulls(target_staff_id,target_contract_id,target_period_start,target_period_end)=4
    and target_period_end-target_period_start between 1 and 62
   else num_nonnulls(target_staff_id,target_contract_id,target_period_start,target_period_end)=0 end);


create or replace function public.mcp_personal_overview_choices(p_org uuid,p_session uuid,p_purpose text,p_choice text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 m public.organization_members; staff uuid; bind bigint; employment bigint; employment_count integer; office bigint; now_at timestamptz:=clock_timestamp();
 today date:=(now_at at time zone 'Asia/Tokyo')::date; picked record; out_rows jsonb;
begin
 if auth.role() is distinct from 'authenticated' or auth.jwt() ? 'client_id'
    or p_choice is null or p_choice not in ('list','allow','stop') then raise insufficient_privilege; end if;
 m:=private.attendance_actor(p_org);
 if not exists(select from public.profiles where id=m.user_id and last_organization_id=p_org) then raise insufficient_privilege;end if;
 if p_choice='stop' then
   if p_session is null or p_purpose is null or p_purpose not in ('attendance','statements','admin_attendance') then raise invalid_parameter_value;end if;
   update private.mcp_personal_overview_consents set revoked_at=clock_timestamp() where
     (organization_id,actor_id,session_id,purpose)=(p_org,m.user_id,p_session,p_purpose) and revoked_at is null;
   insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome,details)
     values(p_org,m.user_id,'mcp.personal.stop','mcp_personal_overview',null,'success',jsonb_build_object('purpose',p_purpose));
   return '{"state":"stopped"}'::jsonb;
 end if;
 if p_purpose='admin_attendance' and m.role<>'owner' then raise insufficient_privilege;end if;
 select s.id into strict staff from public.staffs s
  where s.organization_id=p_org and s.user_id=m.user_id and s.deleted_at is null and s.archived_at is null for share;
 if not private.attendance_can(p_org,staff,'own') or not private.attendance_enabled(p_org) then raise insufficient_privilege;end if;
 select max(version) into bind from private.attendance_account_bindings where organization_id=p_org and staff_id=staff;
 select count(*),max(version) into employment_count,employment from private.attendance_employments(p_org,staff) e where daterange(e.starts_on,e.ends_before,'[)') @> today;
 if employment_count>1 then raise insufficient_privilege;end if;
 select max(version) into office from private.attendance_office_settings where organization_id=p_org;
 if p_choice='list' then
   if p_session is not null or (p_purpose is not null and p_purpose<>'admin_attendance') then raise invalid_parameter_value;end if;
   if p_purpose='admin_attendance' then
     select coalesce(jsonb_agg(jsonb_build_object('session',s.id,'client',s.oauth_client_id,
       'name',coalesce(nullif(to_jsonb(c)->>'client_name',''),s.oauth_client_id::text),'created',s.created_at,
       'allowed',exists(select from private.mcp_personal_overview_consents a where
         (a.organization_id,a.actor_id,a.staff_id,a.membership_id,a.session_id,a.client_id,a.consent_at,a.purpose)
         =(p_org,m.user_id,staff,m.id,s.id,s.oauth_client_id,g.granted_at,'admin_attendance')
         and a.binding_version is not distinct from bind and a.employment_version is not distinct from employment
         and a.office_version is not distinct from office and a.revoked_at is null and a.expires_at>now_at))
       order by s.created_at,s.id),'[]') into out_rows
     from auth.sessions s join auth.oauth_consents g on (g.user_id,g.client_id)=(s.user_id,s.oauth_client_id)
     join auth.oauth_clients c on c.id=s.oauth_client_id
     join private.mcp_reauth_proofs p on (p.user_id,p.client_id,p.consent_granted_at)=(g.user_id,g.client_id,g.granted_at)
     where s.user_id=m.user_id and g.revoked_at is null and s.created_at<=now_at and s.created_at+interval '30 days'>now_at
       and (s.not_after is null or s.not_after>now_at) and p.verified_at<=now_at and p.verified_at+interval '30 days'>now_at;
     return out_rows;
   end if;
   select coalesce(jsonb_agg(jsonb_build_object('session',s.id,'client',s.oauth_client_id,
     'name',coalesce(nullif(to_jsonb(c)->>'client_name',''),s.oauth_client_id::text),
     'created',s.created_at,
     'attendance',exists(select from private.mcp_personal_overview_consents a where
        (a.organization_id,a.actor_id,a.staff_id,a.membership_id,a.session_id,a.client_id,a.consent_at,a.purpose)
        =(p_org,m.user_id,staff,m.id,s.id,s.oauth_client_id,g.granted_at,'attendance')
        and a.binding_version is not distinct from bind and a.employment_version is not distinct from employment
        and a.office_version is not distinct from office and a.revoked_at is null and a.expires_at>now_at),
     'statements',exists(select from private.mcp_personal_overview_consents a where
        (a.organization_id,a.actor_id,a.staff_id,a.membership_id,a.session_id,a.client_id,a.consent_at,a.purpose)
        =(p_org,m.user_id,staff,m.id,s.id,s.oauth_client_id,g.granted_at,'statements')
        and a.binding_version is not distinct from bind and a.employment_version is not distinct from employment
        and a.office_version is not distinct from office and a.revoked_at is null and a.expires_at>now_at))
     order by s.created_at,s.id),'[]') into out_rows
   from auth.sessions s join auth.oauth_consents g on (g.user_id,g.client_id)=(s.user_id,s.oauth_client_id)
   join auth.oauth_clients c on c.id=s.oauth_client_id
   join private.mcp_reauth_proofs p on (p.user_id,p.client_id,p.consent_granted_at)=(g.user_id,g.client_id,g.granted_at)
   where s.user_id=m.user_id and g.revoked_at is null and s.created_at<=now_at and s.created_at+interval '30 days'>now_at
     and (s.not_after is null or s.not_after>now_at) and p.verified_at<=now_at and p.verified_at+interval '30 days'>now_at;
   return out_rows;
 end if;
 if p_session is null or p_purpose is null or p_purpose not in ('attendance','statements','admin_attendance') then raise invalid_parameter_value;end if;
 select s.oauth_client_id client_id,g.granted_at, least(s.created_at+interval '30 days',p.verified_at+interval '30 days',
    coalesce(s.not_after,'infinity'),now_at+interval '7 days') expires into strict picked
 from auth.sessions s join auth.oauth_consents g on (g.user_id,g.client_id)=(s.user_id,s.oauth_client_id)
 join private.mcp_reauth_proofs p on (p.user_id,p.client_id,p.consent_granted_at)=(g.user_id,g.client_id,g.granted_at)
 where s.id=p_session and s.user_id=m.user_id and g.revoked_at is null
   and s.created_at<=now_at and s.created_at+interval '30 days'>now_at
   and (s.not_after is null or s.not_after>now_at) and p.verified_at<=now_at and p.verified_at+interval '30 days'>now_at
 for share of s,g,p;
 if picked.expires<=clock_timestamp() or not private.is_session_active_at_write() then raise insufficient_privilege;end if;
 insert into private.mcp_personal_overview_consents(organization_id,actor_id,staff_id,membership_id,client_id,session_id,
   consent_at,binding_version,employment_version,office_version,purpose,granted_at,expires_at)
 values(p_org,m.user_id,staff,m.id,picked.client_id,p_session,picked.granted_at,bind,employment,office,p_purpose,now_at,picked.expires)
 on conflict(organization_id,actor_id,session_id,purpose) do update
 set staff_id=excluded.staff_id,membership_id=excluded.membership_id,client_id=excluded.client_id,consent_at=excluded.consent_at,
   binding_version=excluded.binding_version,employment_version=excluded.employment_version,office_version=excluded.office_version,
   granted_at=excluded.granted_at,expires_at=excluded.expires_at,revoked_at=null;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome,details)
   values(p_org,m.user_id,'mcp.personal.allow','mcp_personal_overview',null,'success',jsonb_build_object('purpose',p_purpose));
 return '{"state":"allowed"}'::jsonb;
exception when no_data_found or too_many_rows then raise insufficient_privilege;
end$$;
revoke all on function public.mcp_personal_overview_choices(uuid,uuid,text,text) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.mcp_personal_overview_choices(uuid,uuid,text,text) to authenticated;


-- The current owner's external admin disclosure cannot revive on demotion
-- and later re-promotion, even during the original connection's expiry.
create function private.mcp_admin_membership_changed()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' or (old.organization_id,old.user_id,old.role) is distinct from
     (new.organization_id,new.user_id,new.role) then
   update private.mcp_personal_overview_consents set revoked_at=clock_timestamp()
   where membership_id=old.id and purpose in ('admin_attendance','admin_payroll_status') and revoked_at is null;
 end if;
 return null;
end$$;
revoke all on function private.mcp_admin_membership_changed() from public,anon,authenticated,service_role,mcp_import;
create trigger mcp_admin_membership_changed after delete or update of organization_id,user_id,role on public.organization_members
 for each row execute function private.mcp_admin_membership_changed();

create function private.mcp_admin_attendance_allowed(p_org uuid,p_staff uuid)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare actor_staff uuid;
begin
 actor_staff:=private.mcp_personal_staff(p_org);
 -- This is deliberately only the owner branch of normal attendance_can:
 -- delegated management permissions are NOT copied or inferred here.
 perform 1 from public.organization_members m where m.organization_id=p_org and m.user_id=auth.uid()
    and m.role='owner' for share;
 if not found or private.mcp_personal_allowed(p_org,actor_staff,'admin_attendance') is not true then return false;end if;
 perform 1 from public.staffs s where s.organization_id=p_org and s.id=p_staff and s.deleted_at is null for share;
 return found;
end$$;
revoke all on function private.mcp_admin_attendance_allowed(uuid,uuid) from public,anon,authenticated,service_role,mcp_import;

create function private.mcp_admin_attendance_reason(p_value text)
returns text language sql immutable security invoker set search_path='' as $$
 select case when p_value is null then null
  when p_value in ('source_conflict','claim_conflict','interrupted_break','pending','continuation','external',
   'leave_conflict','nonwork_conflict','unconfirmed','planned','correction_changed','employer_conflict','rules','range',
   'prior_week','prior_month','week_boundary','future','outside') then p_value else 'other' end
$$;
revoke all on function private.mcp_admin_attendance_reason(text) from public,anon,authenticated,service_role,mcp_import;

create function public.read_mcp_admin_attendance(p_org uuid,p_staff uuid,p_start date,p_end date,p_section text)
returns jsonb language plpgsql volatile security definer set search_path='' set timezone='UTC' as $$
declare result jsonb:='[]'::jsonb; fact jsonb; d date;
begin
 if p_staff is null or p_section is null or p_section not in ('actuals','closing','recalculation')
    or not coalesce(isfinite(p_start) and isfinite(p_end) and p_start>='1001-01-01' and p_end<='9999-01-01'
      and p_end-p_start between 1 and 62,false)
    or (p_section='recalculation' and p_end-p_start<>1) then raise invalid_parameter_value;end if;
 if private.mcp_admin_attendance_allowed(p_org,p_staff) is not true then raise insufficient_privilege;end if;
 if p_section='actuals' then
   for d in select p_start+i from generate_series(0,p_end-p_start-1) i loop
     fact:=private.attendance_present_day(p_org,p_staff,d,false,false);
     result:=result||jsonb_build_array(jsonb_build_object('day',d,'status',fact->'status',
       'reason',case when fact->>'status'='held' then private.mcp_admin_attendance_reason(fact->>'reason') end,
       'workedSeconds',case when fact->>'status'='ready' then fact->'workedSeconds' end,
       'plannedSeconds',case when fact->>'status'<>'excluded' then fact->'plannedSeconds' end,
       'paidLeaveSeconds',case when fact->>'status'='ready' then fact->'paidLeaveSeconds' end,
       'pendingCount',case when fact->>'status'<>'excluded' then jsonb_array_length(fact->'pending') end));
   end loop;
 elsif p_section='closing' then
   -- This projection already removes employer-wide quantities from local
   -- office readers. Do not return the original raw period facts, pins,
   -- approver identity, history reasons or salary data.
   fact:=private.attendance_close_view(p_org,p_staff,p_start,p_end);
   result:=jsonb_build_object('status',fact->'status','reason',private.mcp_admin_attendance_reason(fact->>'reason'),'checkDate',fact->'checkDate',
     'workedSeconds',case when fact->>'status'='ready' then fact->'workedSeconds' end,
     'officeOnly',fact->'officeOnly',
     'history',coalesce((select jsonb_agg(jsonb_build_object('id',x->'id','version',x->'version',
       'at',x->'at','current',x->'current','workedSeconds',x->'workedSeconds') order by (x->>'version')::int desc)
       from (select x from jsonb_array_elements(fact->'history') h(x) order by (x->>'version')::int desc limit 50) h),'[]'),
     'hasMoreHistory',coalesce(jsonb_array_length(fact->'history'),0)>50);
 else
   -- Exactly the current date/time recalculation projection, never payroll.
   fact:=private.recalc_status(p_org,p_staff,p_start,p_end,'time');
   result:=jsonb_build_object('state',fact->'state','checkedAt',fact->'checkedAt',
     'reason',private.mcp_admin_attendance_reason(fact->>'reason'),'workedSeconds',case when fact->>'state'='current' then fact->'workedSeconds' end);
 end if;
 if private.mcp_admin_attendance_allowed(p_org,p_staff) is not true then raise insufficient_privilege;end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome,details)
   values(p_org,auth.uid(),'mcp.admin_attendance.read','mcp_personal_overview',null,'success',jsonb_build_object('section',p_section));
 if private.mcp_admin_attendance_allowed(p_org,p_staff) is not true then raise insufficient_privilege;end if;
 return jsonb_build_object('section',p_section,'staff',p_staff,'start',p_start,'end',p_end,'data',result);
end$$;
revoke all on function public.read_mcp_admin_attendance(uuid,uuid,date,date,text) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_mcp_admin_attendance(uuid,uuid,date,date,text) to mcp_import;


-- #859 uses the same consent store, but a separate exact payroll status
-- target. The ordinary generic choices RPC cannot grant this purpose.
create function private.mcp_payroll_period_exists(p_org uuid,p_staff uuid,p_contract uuid,p_start date,p_end date)
returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce(p_staff is not null and p_contract is not null and p_start between '1000-12-01' and '9998-12-31'
   and p_end-p_start between 1 and 62 and exists(
   select from private.payroll_periods(p_org,p_staff,date_trunc('month',(p_end-1)::timestamp)::date) b
   where (b.contract_id,b.period_start,b.period_end)=(p_contract,p_start,p_end)),false)
$$;
revoke all on function private.mcp_payroll_period_exists(uuid,uuid,uuid,date,date) from public,anon,authenticated,service_role,mcp_import;

create function public.mcp_admin_payroll_status_choice(p_org uuid,p_session uuid,p_staff uuid,p_contract uuid,p_start date,p_end date,p_choice text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare m public.organization_members; actor_staff uuid; target_name text; bind bigint; employment bigint; office bigint;
 now_at timestamptz:=clock_timestamp(); today date:=(now_at at time zone 'Asia/Tokyo')::date;
 employment_count integer; picked record; out_rows jsonb;
begin
 if auth.role() is distinct from 'authenticated' or auth.jwt() ? 'client_id'
    or p_choice is null or p_choice not in ('list','current','allow','stop') then raise insufficient_privilege;end if;
 m:=private.attendance_actor(p_org);
 if not exists(select from public.profiles where id=m.user_id and last_organization_id=p_org) then raise insufficient_privilege;end if;
 if p_choice='stop' then
   if p_session is null or num_nonnulls(p_staff,p_contract,p_start,p_end)<>4 then raise invalid_parameter_value;end if;
   update private.mcp_personal_overview_consents set revoked_at=clock_timestamp()
   where (organization_id,actor_id,session_id,purpose,target_staff_id,target_contract_id,target_period_start,target_period_end)
      =(p_org,m.user_id,p_session,'admin_payroll_status',p_staff,p_contract,p_start,p_end) and revoked_at is null;
   insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome,details)
    values(p_org,m.user_id,'mcp.personal.stop','mcp_personal_overview',null,'success',jsonb_build_object('purpose','admin_payroll_status'));
   return '{"state":"stopped"}'::jsonb;
 end if;
 if m.role<>'owner' then raise insufficient_privilege;end if;
 select s.id into strict actor_staff from public.staffs s where s.organization_id=p_org and s.user_id=m.user_id
   and s.deleted_at is null and s.archived_at is null for share;
 if not private.attendance_can(p_org,actor_staff,'own') or not private.attendance_enabled(p_org) then raise insufficient_privilege;end if;
 select max(version) into bind from private.attendance_account_bindings where organization_id=p_org and staff_id=actor_staff;
 select count(*),max(version) into employment_count,employment from private.attendance_employments(p_org,actor_staff) e
   where daterange(e.starts_on,e.ends_before,'[)') @> today;
 if employment_count>1 then raise insufficient_privilege;end if;
 select max(version) into office from private.attendance_office_settings where organization_id=p_org;
 if p_choice='current' then
   if num_nonnulls(p_session,p_staff,p_contract,p_start,p_end)<>0 then raise invalid_parameter_value;end if;
   select coalesce(jsonb_agg(jsonb_build_object('session',a.session_id,'client',a.client_id,
      'staff',a.target_staff_id,'contract',a.target_contract_id,'start',a.target_period_start,'end',a.target_period_end,'expires',a.expires_at)
      order by a.expires_at desc),'[]') into out_rows from private.mcp_personal_overview_consents a
   where (a.organization_id,a.actor_id,a.purpose)=(p_org,m.user_id,'admin_payroll_status') and a.revoked_at is null and a.expires_at>now_at;
   return out_rows;
 end if;
 if num_nonnulls(p_staff,p_contract,p_start,p_end)<>4 or
    private.attendance_can(p_org,p_staff,'payroll_read') is not true
    or private.mcp_payroll_period_exists(p_org,p_staff,p_contract,p_start,p_end) is not true
    then raise insufficient_privilege;end if;
 select s.name into strict target_name from public.staffs s where (s.organization_id,s.id)=(p_org,p_staff) and s.deleted_at is null for share;
 if p_choice='list' then
   if p_session is not null then raise invalid_parameter_value;end if;
   select coalesce(jsonb_agg(jsonb_build_object('session',s.id,'client',s.oauth_client_id,
     'name',coalesce(nullif(to_jsonb(c)->>'client_name',''),s.oauth_client_id::text),'created',s.created_at,
     'allowed',exists(select from private.mcp_personal_overview_consents a where
       (a.organization_id,a.actor_id,a.staff_id,a.membership_id,a.session_id,a.client_id,a.consent_at,a.purpose,
        a.target_staff_id,a.target_contract_id,a.target_period_start,a.target_period_end)
       =(p_org,m.user_id,actor_staff,m.id,s.id,s.oauth_client_id,g.granted_at,'admin_payroll_status',p_staff,p_contract,p_start,p_end)
       and a.binding_version is not distinct from bind and a.employment_version is not distinct from employment
       and a.office_version is not distinct from office and a.revoked_at is null and a.expires_at>now_at))
     order by s.created_at,s.id),'[]') into out_rows
   from auth.sessions s join auth.oauth_consents g on (g.user_id,g.client_id)=(s.user_id,s.oauth_client_id)
   join auth.oauth_clients c on c.id=s.oauth_client_id
   join private.mcp_reauth_proofs p on (p.user_id,p.client_id,p.consent_granted_at)=(g.user_id,g.client_id,g.granted_at)
   where s.user_id=m.user_id and g.revoked_at is null and s.created_at<=now_at and s.created_at+interval '30 days'>now_at
     and (s.not_after is null or s.not_after>now_at) and p.verified_at<=now_at and p.verified_at+interval '30 days'>now_at;
   return jsonb_build_object('targetName',target_name,'sessions',out_rows);
 end if;
 if p_session is null then raise invalid_parameter_value;end if;
 select s.oauth_client_id client_id,g.granted_at,least(s.created_at+interval '30 days',p.verified_at+interval '30 days',
   coalesce(s.not_after,'infinity'),now_at+interval '7 days') expires into strict picked
 from auth.sessions s join auth.oauth_consents g on (g.user_id,g.client_id)=(s.user_id,s.oauth_client_id)
 join private.mcp_reauth_proofs p on (p.user_id,p.client_id,p.consent_granted_at)=(g.user_id,g.client_id,g.granted_at)
 where s.id=p_session and s.user_id=m.user_id and g.revoked_at is null and s.created_at<=now_at
   and s.created_at+interval '30 days'>now_at and (s.not_after is null or s.not_after>now_at)
   and p.verified_at<=now_at and p.verified_at+interval '30 days'>now_at for share of s,g,p;
 if picked.expires<=clock_timestamp() or not private.is_session_active_at_write() then raise insufficient_privilege;end if;
 insert into private.mcp_personal_overview_consents(organization_id,actor_id,staff_id,membership_id,client_id,session_id,
   consent_at,binding_version,employment_version,office_version,purpose,granted_at,expires_at,
   target_staff_id,target_contract_id,target_period_start,target_period_end)
 values(p_org,m.user_id,actor_staff,m.id,picked.client_id,p_session,picked.granted_at,bind,employment,office,'admin_payroll_status',
   now_at,picked.expires,p_staff,p_contract,p_start,p_end)
 on conflict(organization_id,actor_id,session_id,purpose) do update
 set staff_id=excluded.staff_id,membership_id=excluded.membership_id,client_id=excluded.client_id,consent_at=excluded.consent_at,
   binding_version=excluded.binding_version,employment_version=excluded.employment_version,office_version=excluded.office_version,
   granted_at=excluded.granted_at,expires_at=excluded.expires_at,revoked_at=null,target_staff_id=excluded.target_staff_id,
   target_contract_id=excluded.target_contract_id,target_period_start=excluded.target_period_start,target_period_end=excluded.target_period_end;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome,details)
    values(p_org,m.user_id,'mcp.personal.allow','mcp_personal_overview',null,'success',jsonb_build_object('purpose','admin_payroll_status'));
 return '{"state":"allowed"}'::jsonb;
exception when no_data_found or too_many_rows then raise insufficient_privilege;
end$$;
revoke all on function public.mcp_admin_payroll_status_choice(uuid,uuid,uuid,uuid,date,date,text) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.mcp_admin_payroll_status_choice(uuid,uuid,uuid,uuid,date,date,text) to authenticated;

create function private.mcp_payroll_status_allowed(p_org uuid,p_staff uuid,p_contract uuid,p_start date,p_end date)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare actor_staff uuid;
begin
 actor_staff:=private.mcp_personal_staff(p_org);
 -- Current owner is the existing payroll_read branch, narrower than all
 -- delegated read rules. No Web-only helper is called with an altered JWT.
 perform 1 from public.organization_members m where (m.organization_id,m.user_id,m.role)=(p_org,auth.uid(),'owner') for share;
 if not found or private.mcp_personal_allowed(p_org,actor_staff,'admin_payroll_status') is not true then return false;end if;
 perform 1 from public.staffs s where (s.organization_id,s.id)=(p_org,p_staff) and s.deleted_at is null for share;
 if not found or private.mcp_payroll_period_exists(p_org,p_staff,p_contract,p_start,p_end) is not true then return false;end if;
 perform 1 from private.mcp_personal_overview_consents a
 where (a.organization_id,a.actor_id,a.purpose,a.target_staff_id,a.target_contract_id,a.target_period_start,a.target_period_end)
  =(p_org,auth.uid(),'admin_payroll_status',p_staff,p_contract,p_start,p_end)
  and a.session_id::text=auth.jwt()->>'session_id' and a.client_id::text=auth.jwt()->>'client_id'
  and a.revoked_at is null and a.expires_at>clock_timestamp() for share;
 return found;
end$$;
revoke all on function private.mcp_payroll_status_allowed(uuid,uuid,uuid,date,date) from public,anon,authenticated,service_role,mcp_import;
