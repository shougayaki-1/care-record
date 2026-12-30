-- Extend the existing fixed, non-sensitive notification templates.
CREATE OR REPLACE FUNCTION private.create_notification(
  p_user_id uuid, p_organization_id uuid, p_event_type text,
  p_resource_id uuid DEFAULT NULL, p_actor_id uuid DEFAULT NULL, p_dedupe_key uuid DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  templates constant jsonb := $notification_templates${
  "report.submitted": {
    "category": "action_required",
    "priority": "high",
    "title": "記録の承認待ち",
    "content": "提出された記録を確認してください。",
    "resourceType": "report",
    "linkUrl": "/app/reports"
  },
  "report.approved": {
    "category": "info",
    "priority": "normal",
    "title": "記録が承認されました",
    "content": "提出した記録が承認されました。",
    "resourceType": "report",
    "linkUrl": "/app/reports"
  },
  "report.remanded": {
    "category": "action_required",
    "priority": "high",
    "title": "記録が差し戻されました",
    "content": "内容を確認して修正してください。",
    "resourceType": "report",
    "linkUrl": "/app/reports"
  },
  "deletion_request.created": {
    "category": "action_required",
    "priority": "high",
    "title": "削除申請の確認待ち",
    "content": "削除申請を確認してください。",
    "resourceType": "deletion_request",
    "linkUrl": "/app/reports/deletion-requests"
  },
  "deletion_request.approved": {
    "category": "info",
    "priority": "normal",
    "title": "削除申請が承認されました",
    "content": "申請の結果を確認してください。",
    "resourceType": "deletion_request",
    "linkUrl": "/app/reports/deletion-requests"
  },
  "deletion_request.rejected": {
    "category": "action_required",
    "priority": "high",
    "title": "削除申請が却下されました",
    "content": "申請の結果を確認してください。",
    "resourceType": "deletion_request",
    "linkUrl": "/app/reports/deletion-requests"
  },
  "shift.assigned": {
    "category": "info",
    "priority": "normal",
    "title": "シフトが割り当てられました",
    "content": "担当シフトを確認してください。",
    "resourceType": "shift",
    "linkUrl": "/app/shifts/my"
  },
  "shift.unassigned": {
    "category": "action_required",
    "priority": "normal",
    "title": "シフトの担当が解除されました",
    "content": "担当シフトの変更を確認してください。",
    "resourceType": "shift",
    "linkUrl": "/app/shifts/my"
  },
  "shift.time_changed": {
    "category": "action_required",
    "priority": "high",
    "title": "シフトの時間が変更されました",
    "content": "変更後のシフトを確認してください。",
    "resourceType": "shift",
    "linkUrl": "/app/shifts/my"
  },
  "shift.cancelled": {
    "category": "action_required",
    "priority": "high",
    "title": "シフトが中止されました",
    "content": "担当シフトの変更を確認してください。",
    "resourceType": "shift",
    "linkUrl": "/app/shifts/my"
  },
  "shift.reopened": {
    "category": "action_required",
    "priority": "high",
    "title": "シフトが再開されました",
    "content": "担当シフトの変更を確認してください。",
    "resourceType": "shift",
    "linkUrl": "/app/shifts/my"
  },
  "google_calendar.sync_failed": {
    "category": "warning",
    "priority": "high",
    "title": "Googleカレンダーの同期に失敗しました",
    "content": "未同期のシフトを確認してください。",
    "resourceType": null,
    "linkUrl": "/app/shifts/manage"
  },
  "backup.failed": {
    "category": "warning",
    "priority": "critical",
    "title": "バックアップに失敗しました",
    "content": "バックアップの状態を確認してください。",
    "resourceType": null,
    "linkUrl": "/app/backup"
  },
  "account.permissions_changed": {
    "category": "action_required",
    "priority": "normal",
    "title": "権限が変更されました",
    "content": "事業所で利用できる機能が変更されました。",
    "resourceType": "account",
    "linkUrl": null
  },
  "account.removed_from_organization": {
    "category": "action_required",
    "priority": "high",
    "title": "事業所の所属が解除されました",
    "content": "この事業所へのアクセス権がなくなりました。",
    "resourceType": "account",
    "linkUrl": null
  },
  "business.pending_reports": {
    "category": "action_required",
    "priority": "normal",
    "title": "未承認の記録があります",
    "content": "未承認の記録を確認してください。",
    "resourceType": null,
    "linkUrl": "/app/reports"
  },
  "business.unassigned_shifts": {
    "category": "action_required",
    "priority": "normal",
    "title": "未割当のシフトがあります",
    "content": "担当が未割当のシフトを確認してください。",
    "resourceType": null,
    "linkUrl": "/app/shifts/manage"
  },
  "attendance.pending": {
    "category": "action_required",
    "priority": "high",
    "title": "勤怠の確認依頼",
    "content": "期限までに未確認の申告を確認してください。",
    "resourceType": "attendance",
    "linkUrl": "/app/attendance-v2/initial-reviews/deadlines"
  },
  "attendance.handoff": {
    "category": "action_required",
    "priority": "high",
    "title": "勤怠の代替確認依頼",
    "content": "期限が近づいています。未確認の申告と対応手続きを確認してください。",
    "resourceType": "attendance",
    "linkUrl": "/app/attendance-v2/initial-reviews/deadlines"
  }
}$notification_templates$::jsonb;
  template jsonb;
  notification_id uuid;
  destination text;
  client_id uuid;
BEGIN
  template := templates -> p_event_type;
  IF template IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION 'invalid_notification_event' USING ERRCODE = '22023';
  END IF;
  IF p_organization_id IS NULL THEN
    IF p_event_type <> 'backup.failed' OR p_actor_id IS NOT NULL OR p_resource_id IS NOT NULL THEN
      RAISE EXCEPTION 'notification_organization_required' USING ERRCODE = '22023';
    END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.organizations WHERE id = p_organization_id) THEN
      RAISE EXCEPTION 'notification_organization_invalid' USING ERRCODE = '22023';
    END IF;
    IF p_event_type <> 'account.removed_from_organization' AND NOT EXISTS (
      SELECT 1 FROM public.organization_members WHERE organization_id = p_organization_id AND user_id = p_user_id
    ) THEN
      RAISE EXCEPTION 'notification_receiver_not_member' USING ERRCODE = '42501';
    END IF;
    IF p_actor_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.organization_members WHERE organization_id = p_organization_id AND user_id = p_actor_id
    ) THEN
      RAISE EXCEPTION 'notification_actor_not_member' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF p_resource_id IS NOT NULL THEN
    CASE template ->> 'resourceType'
      WHEN 'report' THEN
        IF NOT EXISTS (SELECT 1 FROM public.reports r JOIN public.clients c ON c.id = r.client_id
          WHERE r.id = p_resource_id AND c.organization_id = p_organization_id) THEN
          RAISE EXCEPTION 'notification_resource_invalid' USING ERRCODE = '42501';
        END IF;
      WHEN 'shift' THEN
        IF NOT EXISTS (SELECT 1 FROM public.shifts WHERE id = p_resource_id AND organization_id = p_organization_id) THEN
          RAISE EXCEPTION 'notification_resource_invalid' USING ERRCODE = '42501';
        END IF;
      WHEN 'deletion_request' THEN
        IF NOT EXISTS (SELECT 1 FROM public.deletion_requests WHERE id = p_resource_id AND organization_id = p_organization_id) THEN
          RAISE EXCEPTION 'notification_resource_invalid' USING ERRCODE = '42501';
        END IF;
      WHEN 'account' THEN
        IF p_resource_id <> p_user_id THEN
          RAISE EXCEPTION 'notification_resource_invalid' USING ERRCODE = '42501';
        END IF;
      ELSE
        RAISE EXCEPTION 'notification_resource_invalid' USING ERRCODE = '22023';
    END CASE;
  END IF;
  destination := template ->> 'linkUrl';
  IF p_resource_id IS NOT NULL AND template ->> 'resourceType' = 'report' THEN
    SELECT r.client_id INTO client_id FROM public.reports r WHERE r.id = p_resource_id;
    destination := '/app/record/' || client_id::text || '?reportId=' || p_resource_id::text;
    IF p_dedupe_key IS NOT NULL THEN destination := destination || '&draftKey=' || p_dedupe_key::text; END IF;
  ELSIF p_resource_id IS NOT NULL AND template ->> 'resourceType' = 'deletion_request' THEN
    destination := destination || '?requestId=' || p_resource_id::text;
  END IF;
  INSERT INTO public.notifications (user_id, organization_id, type, event_type, category, priority,
    title, content, resource_type, resource_id, actor_id, dedupe_key, link_url)
  VALUES (p_user_id, p_organization_id, p_event_type, p_event_type, template ->> 'category', template ->> 'priority',
    template ->> 'title', template ->> 'content',
    CASE WHEN p_resource_id IS NOT NULL THEN template ->> 'resourceType' END,
    p_resource_id, p_actor_id, p_dedupe_key, destination)
  ON CONFLICT (user_id, organization_id, event_type, dedupe_key) WHERE dedupe_key IS NOT NULL
    DO NOTHING RETURNING id INTO notification_id;
  RETURN notification_id;
END;
$$;


-- A reviewed, dated payroll instruction, never a deadline inferred from a
-- reauthentication ticket. Browser, connector and service users cannot create it.
create table private.attendance_v2_review_deadlines(
 instruction_id uuid primary key, organization_id uuid not null, employer_id uuid not null,
 office_id uuid not null, worker_id uuid not null, work_date date not null,
 mode_version bigint not null, binding_version bigint not null references private.attendance_v2_privilege_bindings,
 reviewer_view bigint not null references private.attendance_v2_privilege_events(version),
 reviewer_action bigint not null references private.attendance_v2_privilege_events(version),
 substitute_view bigint not null references private.attendance_v2_privilege_events(version),
 substitute_action bigint not null references private.attendance_v2_privilege_events(version),
 authority_id uuid not null, policy_ref uuid not null, recorded_at timestamptz not null default clock_timestamp(),
 handover_at timestamptz not null, due_at timestamptz not null, expires_at timestamptz not null,
 check (reviewer_view<>substitute_view and reviewer_action<>substitute_action),
 check (recorded_at<due_at and handover_at<due_at and due_at<expires_at),
 unique(organization_id,employer_id,office_id,worker_id,work_date,mode_version)
);
create table private.attendance_v2_review_reminders(
 instruction_id uuid not null references private.attendance_v2_review_deadlines,
 source_revision bigint not null references private.attendance_v2_manual_initial_submissions,
 pending_version bigint not null, handover boolean not null, recipient uuid not null,
 notice_id uuid not null unique, recorded_at timestamptz not null default clock_timestamp(),
 primary key (instruction_id,pending_version,handover)
);
do $$
declare t text;
begin
 foreach t in array array['attendance_v2_review_deadlines','attendance_v2_review_reminders'] loop
  execute format('alter table private.%I enable row level security',t);
  execute format('alter table private.%I force row level security',t);
  execute format('revoke all on private.%I from public,anon,authenticated,service_role,mcp_import',t);
  execute format('create trigger protect_deadline before update or delete or truncate on private.%I for each statement
    execute function private.attendance_v2_privilege_immutable()',t);
 end loop;
end $$;


create function private.attendance_v2_review_recipient(
 o private.attendance_v2_review_deadlines,s private.attendance_v2_manual_initial_submissions,backup boolean
) returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare t timestamptz; g private.attendance_v2_privilege_events%rowtype;
 r private.attendance_v2_privilege_events%rowtype; subject uuid; signer uuid; a uuid;
 approve_pin bigint:=case when backup then o.substitute_action else o.reviewer_action end;
 view_pin bigint:=case when backup then o.substitute_view else o.reviewer_view end;
begin
 if s.revision is null or current_setting('transaction_isolation')<>'read committed' then return null;end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=o.employer_id for share;
 if not found then return null;end if;
 perform 1 from private.attendance_v2_office_controls where (organization_id,mode,state_version)=(o.organization_id,'formal',o.mode_version) for share;
 if not found then return null;end if;
 select w.person_id into subject from private.attendance_v2_identity_staff w
 join private.attendance_v2_privilege_bindings b on (b.employer_id,b.staff_id)=(w.employer_id,w.staff_id)
 where (b.organization_id,b.employer_id,b.office_id,b.binding_kind,b.staff_id,b.version)
  =(o.organization_id,o.employer_id,o.office_id,'worker',o.worker_id,o.binding_version) and b.valid_from<=o.work_date and o.work_date<b.valid_until;
 if not found then return null;end if;
 perform 1 from auth.users u join public.organization_members m on m.user_id=u.id
 join public.organizations z on z.id=m.organization_id join private.attendance_v2_privilege_events e on e.holder_actor_id=u.id
 where m.organization_id=o.organization_id and e.version in
 (select unnest(array[q.version,q.basis_version]) from private.attendance_v2_privilege_events q where q.version in(approve_pin,view_pin))
 order by u.id for share of u,m,z;
 t:=clock_timestamp();
 if t<o.recorded_at or t>=o.expires_at or o.work_date>(t at time zone 'Asia/Tokyo')::date
   or private.attendance_v2_privilege_binding_is_current(o.binding_version,t) is not true
   or exists(select 1 from private.attendance_v2_identity_incident_state(o.employer_id,o.worker_id,o.work_date,o.work_date+1,t) i where i.blocked)
   or private.attendance_v2_manual_review_binding_matches(s,o.binding_version,t) is not true
   or (s.organization_id,s.employer_id,s.office_id,s.worker_id,s.work_date,s.mode_version) is distinct from
     (o.organization_id,o.employer_id,o.office_id,o.worker_id,o.work_date,o.mode_version)
   or (backup and t<o.handover_at) then return null;end if;
 for n in 1..2 loop
   g:=private.attendance_v2_privilege_current_event(case when n=1 then approve_pin else view_pin end,t);
   r:=private.attendance_v2_privilege_current_event(g.basis_version,t);
   if g.version is null or r.version is null or g.recorded_at>o.recorded_at
    or (g.organization_id,g.employer_id,g.binding_version,g.kind,g.operation,g.relation,g.subject_person_id,g.mode_version)
      is distinct from (o.organization_id,o.employer_id,o.binding_version,'grant'::text,
       case when n=1 and backup then 'attendance-finalize' when n=1 then 'attendance-approve' else 'attendance-view-detail' end,'other'::text,subject,o.mode_version)
    or (r.organization_id,r.employer_id,r.kind,r.holder_person_id) is distinct from
      (o.organization_id,o.employer_id,'responsible'::text,g.issued_by_person_id)
    or g.holder_person_id in (subject,r.holder_person_id) or r.holder_person_id=subject
    or (s.actor_id is not null and s.actor_id in(g.holder_actor_id,r.holder_actor_id))
    or (n=2 and (g.holder_actor_id,g.holder_person_id) is distinct from (a,signer))
    or o.work_date<g.scope_from or o.work_date>=g.scope_until
    or private.attendance_v2_ordinary_active_member(o.organization_id,g.holder_actor_id,t) is not true
    or private.attendance_v2_ordinary_active_member(o.organization_id,r.holder_actor_id,t) is not true
    or private.attendance_v2_privilege_actor_is_current(o.employer_id,g.holder_staff_id,g.holder_actor_id,g.holder_person_id,
      g.holder_account_version,g.holder_authority_version,g.holder_incident_version,t) is not true
    or private.attendance_v2_privilege_actor_is_current(o.employer_id,r.holder_staff_id,r.holder_actor_id,r.holder_person_id,
      r.holder_account_version,r.holder_authority_version,r.holder_incident_version,t) is not true
    or not exists(select 1 from private.attendance_v2_ordinary_approval_cases c
      join private.attendance_v2_ordinary_approval_confirmations f on f.case_id=c.case_id and f.actor_id=c.reviewer_actor_id
      where c.case_id=g.decision_id and c.action='issue' and c.target_actor_id=g.holder_actor_id
        and c.worker_person_id=subject and c.operation=g.operation)
    then return null;end if;
   signer:=g.holder_person_id;a:=g.holder_actor_id;
 end loop;
 if exists(select 1 from private.attendance_v2_privilege_events u
     where u.version=case when backup then o.reviewer_view else o.substitute_view end
     and (u.holder_person_id=signer or u.holder_actor_id=a)) then return null;end if;
 return a;
end $$;



-- A read receipt never resolves a pending submission. The latest business
-- event, not the last notification or projected schedule, is authoritative.
create function private.attendance_v2_review_pending(s private.attendance_v2_manual_initial_submissions)
returns bigint language sql stable security invoker set search_path='' as $$
 select case when r.action='submit' then r.version when r.version is null and not exists(
  select 1 from private.attendance_v2_manual_initial_reviews a where a.source_revision=s.revision)
  then s.revision end
 from (select 1) q left join lateral (select e.version,e.action from private.attendance_v2_manual_revision_events e
   where e.initial_revision=s.revision order by e.version desc limit 1) r on true;
$$;

create function private.attendance_v2_notify_review(p_instruction uuid)
returns integer language plpgsql volatile security invoker set search_path='' as $$
declare d private.attendance_v2_review_deadlines%rowtype; s private.attendance_v2_manual_initial_submissions%rowtype;
 pending bigint; backup boolean; receiver uuid; created uuid; n integer:=0;
begin
 select * into d from private.attendance_v2_review_deadlines where instruction_id=p_instruction for update;
 if not found or clock_timestamp()>=d.expires_at then return 0;end if;
 select * into s from private.attendance_v2_manual_initial_submissions
 where (organization_id,employer_id,office_id,worker_id,work_date,mode_version)=
       (d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date,d.mode_version);
 if not found then return 0;end if;
 pending:=private.attendance_v2_review_pending(s);
 if pending is null then return 0;end if;
 foreach backup in array array[false,true] loop
  if not exists(select 1 from private.attendance_v2_review_reminders
      where (instruction_id,pending_version,handover)=(d.instruction_id,pending,backup)) then
   receiver:=private.attendance_v2_review_recipient(d,s,backup);
   if receiver is null or private.attendance_v2_review_pending(s) is distinct from pending then continue;end if;
   created:=private.create_notification(receiver,d.organization_id,
    case when backup then 'attendance.handoff' else 'attendance.pending' end,null,null,gen_random_uuid());
   if created is null then raise check_violation;end if;
   insert into private.attendance_v2_review_reminders(instruction_id,source_revision,pending_version,handover,recipient,notice_id)
    values(p_instruction,s.revision,pending,backup,receiver,created);
   n:=n+1;
  end if;
 end loop;
 return n;
end $$;


-- Dispatch on the authoritative submission as well as on a late instruction.
-- If optional delivery is unavailable, retain the submission. The sweep below
-- derives outstanding notices directly from the two ledgers, including retries.
create function private.attendance_v2_deadline_changed()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare ticket uuid; v bigint;
begin
 if tg_table_name='attendance_v2_review_deadlines' then ticket:=(to_jsonb(new)->>'instruction_id')::uuid;
 else
  if tg_table_name='attendance_v2_manual_revision_events' then v:=(to_jsonb(new)->>'initial_revision')::bigint;else v:=(to_jsonb(new)->>'revision')::bigint;end if;
  select d.instruction_id into ticket from private.attendance_v2_review_deadlines d
   join private.attendance_v2_manual_initial_submissions s using(organization_id,employer_id,office_id,worker_id,work_date,mode_version)
   where s.revision=v;
 end if;
 if ticket is not null then perform private.attendance_v2_notify_review(ticket);end if;
 return new;
exception when others then return new;
end $$;

create trigger z_review_notice after insert on private.attendance_v2_manual_initial_submissions
 for each row execute function private.attendance_v2_deadline_changed();
create trigger z_review_notice after insert on private.attendance_v2_manual_revision_events
 for each row when (new.action='submit') execute function private.attendance_v2_deadline_changed();
create trigger z_review_notice after insert on private.attendance_v2_review_deadlines
 for each row execute function private.attendance_v2_deadline_changed();

create index attendance_v2_review_deadlines_due on private.attendance_v2_review_deadlines(organization_id,due_at);
create index attendance_v2_reminder_recipient on private.attendance_v2_review_reminders(recipient,recorded_at desc);
alter function private.attendance_v2_recalc_sweep(uuid,uuid,integer) rename to attendance_v2_sweep_before_deadlines;
create function private.attendance_v2_recalc_sweep(p_org uuid,p_after uuid,p_size integer)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare item uuid;
begin
 if p_size between 1 and 20 then
  for item in
   select d.instruction_id from private.attendance_v2_review_deadlines d
    join private.attendance_v2_manual_initial_submissions s using(organization_id,employer_id,office_id,worker_id,work_date,mode_version)
    cross join lateral (select private.attendance_v2_review_pending(s) as pending) v
   where d.organization_id=p_org and v.pending is not null and d.expires_at>statement_timestamp() and
     exists(select from (values(false),(true)) h(b) where (not b or d.handover_at<=statement_timestamp())
      and not exists(select from private.attendance_v2_review_reminders r
       where (r.instruction_id,r.pending_version,r.handover)=(d.instruction_id,v.pending,b)))
   order by d.due_at,d.instruction_id limit p_size*20 for update of d skip locked
  loop
   begin perform private.attendance_v2_notify_review(item);
   exception when others then continue;end;
  end loop;
 end if;
 return private.attendance_v2_sweep_before_deadlines(p_org,p_after,p_size);
end $$;


create function public.list_attendance_v2_review_deadlines(p_organization_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare x record; d private.attendance_v2_review_deadlines%rowtype; s private.attendance_v2_manual_initial_submissions%rowtype;
 today date:=(clock_timestamp() at time zone 'Asia/Tokyo')::date; a jsonb; b jsonb;
 results jsonb:='[]'::jsonb; spans jsonb; worked integer; rest integer;
begin
 if p_organization_id is null or private.attendance_v2_manual_revision_browser(p_organization_id) is not true
  or current_setting('transaction_isolation')<>'read committed' then return null;end if;
 for x in
  select dd as instruction,ss as submitted,r.pending_version,r.handover,r.notice_id
  from private.attendance_v2_review_reminders r
   join private.attendance_v2_review_deadlines dd using(instruction_id)
   join private.attendance_v2_manual_initial_submissions ss on ss.revision=r.source_revision
  where r.recipient=auth.uid() and dd.organization_id=p_organization_id and dd.expires_at>clock_timestamp()
    and private.attendance_v2_review_pending(ss)=r.pending_version
  order by dd.due_at,r.notice_id
 loop
  d:=x.instruction;s:=x.submitted;
  if private.attendance_v2_review_recipient(d,s,x.handover) is distinct from auth.uid() then continue;end if;
  a:=private.attendance_v2_privilege_read_candidate(d.organization_id,d.employer_id,
    case when x.handover then d.substitute_view else d.reviewer_view end,d.binding_version,
    'attendance-view-detail','other',d.work_date,d.work_date+1,d.mode_version,today);
  b:=private.attendance_v2_privilege_read_candidate(d.organization_id,d.employer_id,
    case when x.handover then d.substitute_action else d.reviewer_action end,d.binding_version,
    case when x.handover then 'attendance-finalize' else 'attendance-approve' end,
    'other',d.work_date,d.work_date+1,d.mode_version,today);
  if a is null or b is null or a->'designationVersion' is distinct from b->'designationVersion' then continue;end if;
  if x.pending_version=s.revision then spans:=s.intervals; worked:=s.provisional_worked_seconds;
  else
   select intervals,worked_seconds into spans,worked from private.attendance_v2_manual_revision_events
    where version=x.pending_version and initial_revision=s.revision and action='submit';
  end if;
  if worked is null or private.attendance_v2_manual_initial_interval_seconds(s.work_date,spans) is distinct from worked
   or private.attendance_v2_review_pending(s) is distinct from x.pending_version then continue;end if;
  select coalesce(sum((i->>'endSecond')::bigint-(i->>'startSecond')::bigint),0)::integer into rest
    from jsonb_array_elements(spans) i where i->>'kind'='break';
  results:=results||jsonb_build_object('caseId',s.receipt_id,'workDate',s.work_date,'dueAt',d.due_at,
    'correction',x.pending_version<>s.revision,'handover',x.handover,'workedSeconds',worked,'breakSeconds',rest);
 end loop;
 if private.attendance_v2_manual_revision_browser(p_organization_id) is not true
    or today<>(clock_timestamp() at time zone 'Asia/Tokyo')::date then return null;end if;
 return results;
end $$;
revoke all on function private.attendance_v2_review_recipient(private.attendance_v2_review_deadlines,private.attendance_v2_manual_initial_submissions,boolean),
 private.attendance_v2_review_pending(private.attendance_v2_manual_initial_submissions),
 private.attendance_v2_notify_review(uuid),private.attendance_v2_deadline_changed(),
 private.attendance_v2_sweep_before_deadlines(uuid,uuid,integer),private.attendance_v2_recalc_sweep(uuid,uuid,integer),
 public.list_attendance_v2_review_deadlines(uuid) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.list_attendance_v2_review_deadlines(uuid) to authenticated;
