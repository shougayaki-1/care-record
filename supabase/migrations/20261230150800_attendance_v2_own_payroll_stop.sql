-- Additional denial only. The existing independent own publication,
-- membership and grant are still required. Resume never restores old rows.
create table private.attendance_v2_own_payroll_visibility (
 version bigint generated always as identity primary key,
 organization_id uuid not null references public.organizations,
 basis_id uuid not null unique, enabled boolean not null,
 recorded_at timestamptz not null default clock_timestamp()
);
alter table private.attendance_v2_own_payroll_visibility enable row level security;
alter table private.attendance_v2_own_payroll_visibility force row level security;
revoke all on private.attendance_v2_own_payroll_visibility from public,anon,authenticated,service_role,mcp_import;
revoke all on sequence private.attendance_v2_own_payroll_visibility_version_seq from public,anon,authenticated,service_role,mcp_import;
create index attendance_v2_own_payroll_latest on private.attendance_v2_own_payroll_visibility(organization_id,version desc);
create trigger immutable_own_payroll_visibility before update or delete or truncate on private.attendance_v2_own_payroll_visibility
 for each statement execute function private.attendance_v2_privilege_immutable();
create function private.attendance_v2_record_own_payroll_visibility()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if current_setting('transaction_isolation')<>'read committed' then raise check_violation;end if;
 perform 1 from private.attendance_v2_office_controls where organization_id=new.organization_id for update;
 if not found or exists(select from private.attendance_v2_own_payroll_visibility
   where organization_id=new.organization_id and version>=new.version) then raise check_violation; end if;
 new.recorded_at:=clock_timestamp();
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(new.organization_id,auth.uid(),case when new.enabled then 'attendance_v2.payroll.resume' else 'attendance_v2.payroll.stop' end,
  'attendance_v2_own_payroll',new.basis_id::text,'success');
 return new;
end$$;
revoke all on function private.attendance_v2_record_own_payroll_visibility() from public,anon,authenticated,service_role,mcp_import;
create trigger record_own_payroll_visibility before insert on private.attendance_v2_own_payroll_visibility
 for each row execute function private.attendance_v2_record_own_payroll_visibility();

-- Keep the publication reader contract. The office lock already held here
-- serializes the stop with detail, inbox, and workflow evidence reads.
create or replace function public.read_attendance_v2_published_comparison(p_org uuid,p_mode bigint,p_grant bigint,p_decision uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare r private.attendance_v2_published_comparisons%rowtype; staff uuid; person record; t timestamptz;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
  or current_setting('transaction_isolation')<>'read committed' then return null;end if;
 select * into r from private.attendance_v2_published_comparisons
  where (decision_id,organization_id,actor_id,mode_version,grant_version)=(p_decision,p_org,auth.uid(),p_mode,p_grant)
    and recorded_at<=clock_timestamp() and expires_at>clock_timestamp() for share;
 if not found or exists(select from private.attendance_v2_comparison_withdrawals where decision_id=r.decision_id)
   then return null;end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=r.employer_id for share;
 if not found or private.attendance_v2_privilege_lock_session() is not true then return null;end if;
 perform 1 from public.profiles p join public.organizations o on o.id=p.last_organization_id
  join private.attendance_v2_office_controls c on c.organization_id=o.id
  join private.attendance_v2_self_read_grants g on (g.organization_id,g.actor_id)=(o.id,p.id)
  join public.organization_members m on m.id=g.membership_id join auth.users u on u.id=p.id
  join public.staffs s on s.id=g.staff_id
  where p.id=auth.uid() and p.deleted_at is null and o.id=p_org
   and c.state_version=p_mode and g.grant_version=p_grant for share of p,o,c,g,m,u,s;
 if not found then return null;end if;
 if r.purpose='gross_lines' and exists(
   select from (select enabled,recorded_at from private.attendance_v2_own_payroll_visibility
     where organization_id=p_org order by version desc limit 1) policy
   where not policy.enabled or r.recorded_at<=policy.recorded_at
 ) then return null; end if;
 t:=clock_timestamp();
 staff:=private.attendance_v2_actual_source_self_pin(p_org,p_mode,p_grant,t);
 if staff is null then return null;end if;
 select * into strict person from private.attendance_v2_actual_source_person_day(p_org,staff,auth.uid(),r.effective_day,t);
 if (person.employer_id,person.worker_id,(person.version_pins->>'assignment')::bigint)
  is distinct from (r.employer_id,r.worker_id,r.assignment_version) then return null;end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(p_org,auth.uid(),'attendance_v2.comparison.read','attendance_v2_comparison',p_decision::text,'success');
 if r.expires_at<=clock_timestamp() or private.attendance_v2_actual_source_self_pin(p_org,p_mode,p_grant,clock_timestamp())
  is distinct from staff then raise exception using errcode='40001',message='comparison changed';end if;
 return jsonb_build_object('purpose',r.purpose,'day',r.effective_day,'measures',r.measures);
exception when no_data_found or too_many_rows then return null;
end$$;
revoke all on function public.read_attendance_v2_published_comparison(uuid,bigint,bigint,uuid)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_published_comparison(uuid,bigint,bigint,uuid) to authenticated;
