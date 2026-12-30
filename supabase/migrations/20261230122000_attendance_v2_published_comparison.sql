-- Protected publication after a separate own-disclosure decision. No
-- operational records, personal labels, or free text in the projection.
create table private.attendance_v2_published_comparisons (
  decision_id uuid primary key,
  organization_id uuid not null references public.organizations(id),
  actor_id uuid not null references auth.users(id),
  employer_id uuid not null, worker_id uuid not null, assignment_version bigint not null,
  mode_version bigint not null, grant_version bigint not null,
  purpose text not null check(purpose ~ '^[a-z_]{3,40}$'),
  source_version uuid not null, effective_day date not null check(isfinite(effective_day)),
  measures bigint[] not null check(array_ndims(measures)=1 and cardinality(measures) between 1 and 32
    and array_position(measures,null) is null and 0<=all(measures) and 9007199254740991>=all(measures)),
  recorded_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null check(isfinite(expires_at) and recorded_at<expires_at),
  unique(organization_id,actor_id,worker_id,purpose,source_version)
);
create table private.attendance_v2_comparison_withdrawals (
  decision_id uuid primary key references private.attendance_v2_published_comparisons(decision_id),
  recorded_at timestamptz not null default clock_timestamp()
);
alter table private.attendance_v2_published_comparisons enable row level security;
alter table private.attendance_v2_published_comparisons force row level security;
alter table private.attendance_v2_comparison_withdrawals enable row level security;
alter table private.attendance_v2_comparison_withdrawals force row level security;
revoke all on private.attendance_v2_published_comparisons,private.attendance_v2_comparison_withdrawals
 from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_comparison before update or delete or truncate on private.attendance_v2_published_comparisons
 for each statement execute function private.attendance_v2_privilege_immutable();
create trigger immutable_comparison_withdrawal before update or delete or truncate on private.attendance_v2_comparison_withdrawals
 for each statement execute function private.attendance_v2_privilege_immutable();

create function private.attendance_v2_publication_audit()
returns trigger language plpgsql security invoker set search_path='' as $$
declare org uuid; op text;
begin
 if tg_table_name='attendance_v2_published_comparisons' then
  org:=new.organization_id; op:='attendance_v2.comparison.publish';
 else
  select organization_id into strict org from private.attendance_v2_published_comparisons
    where decision_id=new.decision_id for update;
  op:='attendance_v2.comparison.withdraw';
 end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(org,auth.uid(),op,'attendance_v2_comparison',new.decision_id::text,'success');
 return new;
end$$;
revoke all on function private.attendance_v2_publication_audit() from public,anon,authenticated,service_role,mcp_import;
create trigger comparison_audit after insert on private.attendance_v2_published_comparisons
 for each row execute function private.attendance_v2_publication_audit();
create trigger withdrawal_audit before insert on private.attendance_v2_comparison_withdrawals
 for each row execute function private.attendance_v2_publication_audit();

-- Only exact, explicitly released snapshots. Never fall back from an expired,
-- withdrawn or mismatched publication to a previous decision.
create function public.read_attendance_v2_published_comparison(p_org uuid,p_mode bigint,p_grant bigint,p_decision uuid)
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
