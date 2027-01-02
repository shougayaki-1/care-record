-- #856. A narrow external read of the current account's own business data.
-- Separate from the exact-resource attendance_v2_mcp_permits; never grant a
-- browser RPC to mcp_import or substitute an identity in the JWT.
create table private.mcp_personal_overview_consents (
 organization_id uuid not null references public.organizations,
 actor_id uuid not null,
 staff_id uuid not null references public.staffs,
 membership_id uuid not null,
 client_id uuid not null,
 session_id uuid not null,
 consent_at timestamptz not null,
 binding_version bigint,
 employment_version bigint,
 office_version bigint,
 revoked_at timestamptz,
 purpose text not null check(purpose in ('attendance','statements')),
 granted_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null,
 primary key(organization_id,actor_id,session_id,purpose),
 check(expires_at>granted_at)
);
alter table private.mcp_personal_overview_consents enable row level security;
revoke all on table private.mcp_personal_overview_consents from public,anon,authenticated,service_role,mcp_import;

-- Web choice is current workspace and strictly the actor's own session.
-- A new OAuth session or grant generation requires a new explicit choice.
create function public.mcp_personal_overview_choices(p_org uuid,p_session uuid,p_purpose text,p_choice text)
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
   if p_session is null or p_purpose is null or p_purpose not in ('attendance','statements') then raise invalid_parameter_value;end if;
   update private.mcp_personal_overview_consents set revoked_at=clock_timestamp() where
     (organization_id,actor_id,session_id,purpose)=(p_org,m.user_id,p_session,p_purpose) and revoked_at is null;
   insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome,details)
     values(p_org,m.user_id,'mcp.personal.stop','mcp_personal_overview',null,'success',jsonb_build_object('purpose',p_purpose));
   return '{"state":"stopped"}'::jsonb;
 end if;
 select s.id into strict staff from public.staffs s
  where s.organization_id=p_org and s.user_id=m.user_id and s.deleted_at is null and s.archived_at is null for share;
 if not private.attendance_can(p_org,staff,'own') or not private.attendance_enabled(p_org) then raise insufficient_privilege;end if;
 select max(version) into bind from private.attendance_account_bindings where organization_id=p_org and staff_id=staff;
 select count(*),max(version) into employment_count,employment from private.attendance_employments(p_org,staff) e where daterange(e.starts_on,e.ends_before,'[)') @> today;
 if employment_count>1 then raise insufficient_privilege;end if;
 select max(version) into office from private.attendance_office_settings where organization_id=p_org;
 if p_choice='list' then
   if p_session is not null or p_purpose is not null then raise invalid_parameter_value;end if;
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
 if p_session is null or p_purpose is null or p_purpose not in ('attendance','statements') then raise invalid_parameter_value;end if;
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

-- A read-time identity, independent of caller-supplied staff selectors. For
-- existing shift/record reads the Web path permits shift-only staff, but we
-- also guard against ambiguous or superseded recipient bindings.
create function private.mcp_personal_staff(p_org uuid)
returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare m public.organization_members; staff uuid; today date:=(clock_timestamp() at time zone 'Asia/Tokyo')::date;
begin
 if not private.is_mcp_oauth_active() or current_setting('transaction_isolation')<>'read committed' then raise insufficient_privilege;end if;
 select m0.* into strict m from public.organization_members m0
 join public.profiles f on f.id=m0.user_id and f.deleted_at is null
 join auth.users u on u.id=m0.user_id and u.deleted_at is null and (u.banned_until is null or u.banned_until<=clock_timestamp())
 join public.organizations o on o.id=m0.organization_id and o.deleted_at is null
 where m0.organization_id=p_org and m0.user_id=auth.uid() for share of m0,f,u,o;
 select s.id into strict staff from public.staffs s where s.organization_id=p_org and s.user_id=m.user_id
   and s.deleted_at is null and s.archived_at is null for share;
 if private.attendance_payee(p_org,staff,today,today+1) is distinct from m.user_id then raise insufficient_privilege;end if;
 return staff;
exception when no_data_found or too_many_rows then raise insufficient_privilege;
end$$;
revoke all on function private.mcp_personal_staff(uuid) from public,anon,authenticated,service_role,mcp_import;

create function private.mcp_personal_allowed(p_org uuid,p_staff uuid,p_purpose text)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare bind bigint; employment bigint; employment_count integer; office bigint; now_at timestamptz:=clock_timestamp();
begin
 if not private.attendance_enabled(p_org) or not private.attendance_active_member(p_org,auth.uid()) then return false;end if;
 select max(version) into bind from private.attendance_account_bindings where organization_id=p_org and staff_id=p_staff;
 select count(*),max(version) into employment_count,employment from private.attendance_employments(p_org,p_staff) e
 where daterange(e.starts_on,e.ends_before,'[)') @> (now_at at time zone 'Asia/Tokyo')::date;
 if employment_count>1 then return false;end if;
 select max(version) into office from private.attendance_office_settings where organization_id=p_org;
 perform 1 from private.mcp_personal_overview_consents a
 join auth.oauth_consents c on (c.user_id,c.client_id,c.granted_at)=(a.actor_id,a.client_id,a.consent_at)
 join public.organization_members m on (m.id,m.organization_id,m.user_id)=(a.membership_id,a.organization_id,a.actor_id)
 where (a.organization_id,a.actor_id,a.staff_id,a.purpose)=(p_org,auth.uid(),p_staff,p_purpose)
   and a.session_id::text=auth.jwt()->>'session_id' and a.client_id::text=auth.jwt()->>'client_id'
   and c.revoked_at is null and a.granted_at<=now_at and a.expires_at>now_at
   and a.binding_version is not distinct from bind and a.employment_version is not distinct from employment
   and a.office_version is not distinct from office and a.revoked_at is null for share of a,c,m;
 return found;
exception when no_data_found or too_many_rows then return false;
end$$;
revoke all on function private.mcp_personal_allowed(uuid,uuid,text) from public,anon,authenticated,service_role,mcp_import;

create function public.read_mcp_my_overview(p_org uuid,p_start date,p_end date,p_section text)
returns jsonb language plpgsql volatile security definer set search_path='' set timezone='UTC' as $$
declare staff uuid; rows jsonb:='[]'::jsonb; d date; fact jsonb;
begin
 if p_section is null or p_section not in ('schedule','records','attendance','statements')
   or not coalesce(isfinite(p_start) and isfinite(p_end) and p_end-p_start between 1 and 31,false)
   then raise invalid_parameter_value; end if;
 staff:=private.mcp_personal_staff(p_org);
 if p_section='schedule' then
   perform private.assert_mcp_shift_read(p_org);
   select coalesce(jsonb_agg(to_jsonb(q) order by q.start_at,q.id),'[]') into rows from (
     select s.id,s.start_at,s.end_at,s.status from public.shifts s
     join public.shift_staffs a on a.shift_id=s.id and a.staff_id=staff
     where s.organization_id=p_org and s.deleted_at is null
       and s.start_at<(p_end::timestamp at time zone 'Asia/Tokyo') and s.end_at>(p_start::timestamp at time zone 'Asia/Tokyo')
       and private.can_access_shift_row(s.id,s.organization_id,s.client_id,s.deleted_at)
       and private.attendance_payee(p_org,staff,(s.start_at at time zone 'Asia/Tokyo')::date,
          (s.start_at at time zone 'Asia/Tokyo')::date+1)=auth.uid()
       and private.attendance_payee(p_org,staff,((s.end_at-interval '1 microsecond') at time zone 'Asia/Tokyo')::date,
          ((s.end_at-interval '1 microsecond') at time zone 'Asia/Tokyo')::date+1)=auth.uid()
     order by s.start_at,s.id limit 101
   ) q;
 elsif p_section='records' then
   perform private.assert_mcp_record_read(p_org);
   -- As on the Web history: actual service staff, not merely author/helper.
   select coalesce(jsonb_agg(to_jsonb(q) order by q.start_at desc,q.id),'[]') into rows from (
     select r.id,r.start_at,r.status from public.reports r join public.clients c on c.id=r.client_id
     where c.organization_id=p_org and c.deleted_at is null and r.deleted_at is null
       and r.status in ('pending','approved','remanded') and private.can_access_report(r.id)
       and r.start_at>=(p_start::timestamp at time zone 'Asia/Tokyo') and r.start_at<(p_end::timestamp at time zone 'Asia/Tokyo')
       and exists(select from public.report_actual_staffs a where a.report_id=r.id and a.staff_id=staff)
       and private.attendance_payee(p_org,staff,(r.start_at at time zone 'Asia/Tokyo')::date,
          (r.start_at at time zone 'Asia/Tokyo')::date+1)=auth.uid()
     order by r.start_at desc,r.id limit 101
   ) q;
 else
   if private.mcp_personal_allowed(p_org,staff,p_section) is not true then raise insufficient_privilege;end if;
   if p_section='attendance' then
     for d in select p_start+i from generate_series(0,p_end-p_start-1) i loop
       fact:=private.attendance_present_day(p_org,staff,d,false,true);
       -- Use the formal Web day projection, then allowlist only status and
       -- seconds. No origins, client/staff details, notes, or other employers.
       rows:=rows||jsonb_build_array(jsonb_build_object('day',d,'status',fact->'status',
         'workedSeconds',case when fact->>'status'='ready' then fact->'workedSeconds' end,
         'plannedSeconds',case when fact->>'status'<>'excluded' then fact->'plannedSeconds' end,
         'paidLeaveSeconds',case when fact->>'status'='ready' then fact->'paidLeaveSeconds' end,
         'pendingCount',case when fact->>'status'<>'excluded' then jsonb_array_length(fact->'pending') end,
         'leaveStatuses',case when fact->>'status'<>'excluded' then
           (select coalesce(jsonb_agg(e.state order by e.revision),'[]') from private.attendance_live_events(p_org,staff,d) e where e.kind='leave') end,
         'revisedEventStatuses',case when fact->>'status'<>'excluded' then
           (select coalesce(jsonb_agg(e.state order by e.revision),'[]') from private.attendance_live_events(p_org,staff,d) e where e.prior_id is not null and e.kind<>'external') end));
     end loop;
   else
     -- Current normal published statements only. Legacy and former routes
     -- remain in Web; this does not expand own-payroll permits to amounts.
     select coalesce(jsonb_agg(to_jsonb(q) order by q.period_end desc,q.id),'[]') into rows from (
       select d0.statement_id id,d0.period_start,d0.period_end,d0.revision,r.recorded_at released_at
       from private.attendance_v2_statements d0
       join private.attendance_v2_statement_events r on (r.statement_id,r.candidate_id)=(d0.statement_id,d0.candidate_id) and r.stage='release'
       where (d0.organization_id,d0.staff_id,d0.recipient_id)=(p_org,staff,auth.uid())
         and d0.period_end>p_start and d0.period_end<=p_end
         and private.payroll_statement_delivery(d0)='own' and private.payroll_statement_intact(d0)
       order by d0.period_end desc,d0.statement_id limit 101
     ) q;
   end if;
 end if;
 -- Refresh all decisive checks before returning; no stale/alternate subject.
 if private.mcp_personal_staff(p_org) is distinct from staff then raise insufficient_privilege;end if;
 if p_section='schedule' then perform private.assert_mcp_shift_read(p_org);
 elsif p_section='records' then perform private.assert_mcp_record_read(p_org);
 elsif private.mcp_personal_allowed(p_org,staff,p_section) is not true then raise insufficient_privilege;end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome,details)
   values(p_org,auth.uid(),'mcp.personal.read','mcp_personal_overview',null,'success',jsonb_build_object('purpose',p_section));
 -- Audit insertion may wait on the per-office chain lock; never deliver an
 -- expired or revoked grant or a switched account even after that wait.
 if private.mcp_personal_staff(p_org) is distinct from staff then raise insufficient_privilege;end if;
 if p_section='schedule' then perform private.assert_mcp_shift_read(p_org);
 elsif p_section='records' then perform private.assert_mcp_record_read(p_org);
 elsif private.mcp_personal_allowed(p_org,staff,p_section) is not true then raise insufficient_privilege;end if;
 return jsonb_build_object('section',p_section,'start',p_start,'end',p_end,'hasMore',jsonb_array_length(rows)>100,
   'rows',case when jsonb_array_length(rows)>100 then rows-100 else rows end)
   -- One opaque selector for the current authenticated staff, only after
   -- the existing attendance-purpose permit was checked twice. Not a name
   -- search, an arbitrary staff selector, or a grant for historical dates.
   ||(case when p_section='attendance' then jsonb_build_object('staff_id',staff) else '{}'::jsonb end);
end$$;
revoke all on function public.read_mcp_my_overview(uuid,date,date,text) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_mcp_my_overview(uuid,date,date,text) to mcp_import;
