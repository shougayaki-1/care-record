-- #305/#510: a distinct, verification-only adjustment document. It is never a
-- legacy import, payout, offset, or proof that the previous amount was paid.
create table private.attendance_v2_ordinary_adjustment_releases (
  case_id uuid primary key references private.attendance_v2_ordinary_payroll_revisions(case_id),
  actor_id uuid not null, person_id uuid not null, review_id uuid not null unique,
  export_grant_version bigint not null, view_grant_version bigint not null,
  outcome jsonb not null check (pg_catalog.jsonb_typeof(outcome)='object'),
  recorded_at timestamptz not null
);
create table private.attendance_v2_ordinary_adjustment_issuances (
  issuance_id uuid primary key default pg_catalog.gen_random_uuid(),
  case_id uuid not null unique references private.attendance_v2_ordinary_adjustment_releases(case_id),
  actor_id uuid not null, person_id uuid not null, request_id uuid not null,
  export_grant_version bigint not null,
  template_revision text not null check (template_revision='ordinary-payroll-adjustment-nonpayment-v1'),
  recorded_at timestamptz not null, unique(actor_id,request_id)
);
create table private.attendance_v2_ordinary_adjustment_retrievals (
  issuance_id uuid not null references private.attendance_v2_ordinary_adjustment_issuances(issuance_id),
  actor_id uuid not null, person_id uuid not null, request_id uuid not null,
  retrieval_grant_version bigint not null, recorded_at timestamptz not null,
  primary key(issuance_id,actor_id,request_id),unique(actor_id,request_id)
);
do $$
declare t text;
begin
  foreach t in array array['attendance_v2_ordinary_adjustment_releases','attendance_v2_ordinary_adjustment_issuances',
      'attendance_v2_ordinary_adjustment_retrievals'] loop
    execute pg_catalog.format('alter table private.%I enable row level security',t);
    execute pg_catalog.format('alter table private.%I force row level security',t);
    execute pg_catalog.format('revoke all on table private.%I from public,anon,authenticated,service_role,mcp_import',t);
    execute pg_catalog.format('create trigger attendance_v2_payroll_adjustment_immutable before update or delete or truncate '
      ||'on private.%I for each statement execute function private.attendance_v2_privilege_immutable()',t);
  end loop;
end
$$;

-- Both versions must already be finalized. Re-read the native exact lineage
-- through payroll_line; the immutable evidence is not a current authority.
create function private.attendance_v2_ordinary_adjustment_amount(c private.attendance_v2_ordinary_payroll_cases)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare d private.attendance_v2_ordinary_payroll_revisions%rowtype; r private.attendance_v2_ordinary_payroll_results%rowtype;
  total jsonb; previous_seconds integer; previous_yen bigint;
begin
  select * into d from private.attendance_v2_ordinary_payroll_revisions w where w.case_id=c.case_id;
  if not found then return null; end if;
  select * into r from private.attendance_v2_ordinary_payroll_results w where (w.case_id,w.close_result_version,w.rate_version)
    =(c.case_id,c.close_result_version,c.rate_version);
  if not found then return null; end if;
  total:=private.attendance_v2_ordinary_payroll_line(c);
  previous_seconds:=(d.evidence->>'priorWorkedSeconds')::integer;
  previous_yen:=(d.evidence->>'priorGrossYen')::bigint;
  if total is null or previous_seconds is null or previous_yen is null or (r.worked_seconds,r.hourly_yen,r.gross_yen)
    is distinct from ((total->>'confirmedWorkedSeconds')::integer,(total->>'hourlyYen')::integer,(total->>'grossYen')::bigint)
    or (d.evidence->>'priorHourlyYen')::integer is distinct from r.hourly_yen then return null; end if;
  return pg_catalog.jsonb_build_object('priorRecordId',(d.evidence->>'priorRecordId')::uuid,'revisedRecordId',r.record_id,
    'priorCloseVersion',d.previous_close_version,'attendanceCloseVersion',d.current_close_version,'rateRevision',c.rate_version,
    'workedSecondsDifference',r.worked_seconds-previous_seconds,'grossYenDifference',r.gross_yen-previous_yen);
exception when data_exception then return null;
end
$$;

create function private.attendance_v2_ordinary_adjustment_review(
  c private.attendance_v2_ordinary_payroll_cases,p_export jsonb,p_view jsonb
) returns boolean language sql volatile security invoker set search_path='' as $$
  select coalesce(auth.uid()=c.release_actor and (p_export->>'personId')::uuid=c.release_person
    and (p_view->>'personId')::uuid=c.release_person and pg_catalog.clock_timestamp()<c.expires_at
    and public.current_user_has_password(),false);
$$;

create function private.attendance_v2_ordinary_adjustment_release_current(
  c private.attendance_v2_ordinary_payroll_cases,p_outcome jsonb
) returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare a private.attendance_v2_ordinary_adjustment_releases%rowtype; t timestamptz;
begin
  select * into a from private.attendance_v2_ordinary_adjustment_releases w where
    (w.case_id,w.actor_id,w.person_id,w.review_id)=(c.case_id,c.release_actor,c.release_person,c.release_id);
  if not found or a.outcome is distinct from p_outcome then return false; end if;
  perform 1 from public.organization_members m where m.organization_id=c.organization_id and m.user_id=a.actor_id for share;
  perform 1 from auth.users u where u.id=a.actor_id for share;
  t:=pg_catalog.clock_timestamp();
  return (private.attendance_v2_ordinary_payroll_authority(c,a.actor_id,'payroll-export-formal',t)->>'grantVersion')::bigint
      is not distinct from a.export_grant_version and
    (private.attendance_v2_ordinary_payroll_authority(c,a.actor_id,'payroll-view-simulation',t)->>'grantVersion')::bigint
      is not distinct from a.view_grant_version;
end
$$;

-- A generated adjustment remains immutable; the current retrieval is held
-- conservatively if the exact recorded issuer's export authority is no longer
-- current. This verification-only policy does not recall bytes already read
-- and does not infer or modify any amount actually paid.
create function private.attendance_v2_ordinary_adjustment_issuer_current(
  c private.attendance_v2_ordinary_payroll_cases,i private.attendance_v2_ordinary_adjustment_issuances
) returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare proof jsonb;
begin
  if i.issuance_id is null or i.case_id is distinct from c.case_id then return false; end if;
  perform 1 from public.organization_members m where m.organization_id=c.organization_id and m.user_id=i.actor_id for share;
  if not found then return false; end if;
  perform 1 from auth.users u where u.id=i.actor_id for share;
  if not found then return false; end if;
  proof:=private.attendance_v2_ordinary_payroll_authority(c,i.actor_id,'payroll-export-formal',pg_catalog.clock_timestamp());
  return proof is not null and (proof->>'personId')::uuid is not distinct from i.person_id
    and (proof->>'grantVersion')::bigint is not distinct from i.export_grant_version;
end
$$;

create function public.read_attendance_v2_ordinary_adjustment(
  p_organization_id uuid,p_case_id uuid
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_ordinary_payroll_cases%rowtype; i private.attendance_v2_ordinary_adjustment_issuances%rowtype;
  expo jsonb; vi jsonb; get_it jsonb; data jsonb; approval jsonb;
  release_current boolean; can_issue boolean:=false; download_id uuid;
begin
  c:=private.attendance_v2_ordinary_payroll_lock(p_organization_id,p_case_id,false);
  if c.case_id is null then return '{"status":"denied"}'::jsonb; end if;
  expo:=private.attendance_v2_ordinary_payroll_use(c,'payroll-export-formal');
  get_it:=private.attendance_v2_ordinary_payroll_use(c,'payroll-retrieve-output');
  if expo is null and get_it is null then return '{"status":"denied"}'::jsonb; end if;
  data:=private.attendance_v2_ordinary_adjustment_amount(c);
  if data is null then return '{"status":"held"}'::jsonb; end if;
  if auth.uid()=c.release_actor then
    vi:=private.attendance_v2_ordinary_payroll_use(c,'payroll-view-simulation');
    if private.attendance_v2_ordinary_adjustment_review(c,expo,vi)
      and not exists(select 1 from private.attendance_v2_ordinary_adjustment_releases a where a.case_id=c.case_id) then
      approval:=pg_catalog.jsonb_build_object('proofActionId',c.release_action_id,'reviewId',c.release_id,'expiresAt',c.expires_at,
        'periodStart',c.period_start,'priorCloseVersion',(data->>'priorCloseVersion')::bigint,
        'attendanceCloseVersion',c.close_result_version,'rateRevision',c.rate_version,
        'workedSecondsDifference',(data->>'workedSecondsDifference')::integer,'grossYenDifference',(data->>'grossYenDifference')::bigint);
    end if;
  end if;
  release_current:=private.attendance_v2_ordinary_adjustment_release_current(c,data);
  if release_current then
    select * into i from private.attendance_v2_ordinary_adjustment_issuances w where w.case_id=c.case_id;
    if not found and expo is not null and auth.uid()<>c.release_actor and (expo->>'personId')::uuid<>c.release_person
      then can_issue:=true; end if;
    if i.issuance_id is not null and get_it is not null and auth.uid() not in (c.release_actor,i.actor_id)
      and (get_it->>'personId')::uuid not in (c.release_person,i.person_id)
      and private.attendance_v2_ordinary_adjustment_issuer_current(c,i) then download_id:=i.issuance_id; end if;
  end if;
  if private.attendance_v2_ordinary_adjustment_amount(c) is distinct from data
    or ((can_issue or download_id is not null) and not private.attendance_v2_ordinary_adjustment_release_current(c,data))
    or (download_id is not null and not private.attendance_v2_ordinary_adjustment_issuer_current(c,i))
    or ((can_issue or approval is not null) and private.attendance_v2_ordinary_payroll_use(c,'payroll-export-formal') is distinct from expo)
    or (approval is not null and (
      private.attendance_v2_ordinary_payroll_use(c,'payroll-view-simulation') is distinct from vi
      or not private.attendance_v2_ordinary_adjustment_review(c,expo,vi)))
    or (download_id is not null and private.attendance_v2_ordinary_payroll_use(c,'payroll-retrieve-output') is distinct from get_it)
    or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp())
    then return '{"status":"held"}'::jsonb; end if;
  -- Explicit export roles can see only their own available operations here.
  return pg_catalog.jsonb_build_object('status','ready','caseId',c.case_id,'approval',approval,
    'canIssue',can_issue,'downloadableIssuanceId',download_id);
exception when data_exception or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end
$$;

create function public.approve_attendance_v2_ordinary_adjustment(
  p_organization_id uuid,p_case_id uuid,p_review_id uuid,p_reauth_token text
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_ordinary_payroll_cases%rowtype; expo jsonb; vi jsonb; data jsonb;
  deadline timestamptz; used timestamptz; stamp timestamptz;
begin
  c:=private.attendance_v2_ordinary_payroll_lock(p_organization_id,p_case_id,true);
  if c.case_id is null or c.release_id is distinct from p_review_id or auth.uid()<>c.release_actor
    then return '{"status":"denied"}'::jsonb; end if;
  expo:=private.attendance_v2_ordinary_payroll_use(c,'payroll-export-formal');
  vi:=private.attendance_v2_ordinary_payroll_use(c,'payroll-view-simulation');
  if not private.attendance_v2_ordinary_adjustment_review(c,expo,vi) then return '{"status":"denied"}'::jsonb; end if;
  data:=private.attendance_v2_ordinary_adjustment_amount(c);
  if data is null or p_reauth_token is null or pg_catalog.length(p_reauth_token)<>43 or p_reauth_token !~ '^[A-Za-z0-9_-]{43}$'
    or exists(select 1 from private.attendance_v2_ordinary_adjustment_releases a where a.case_id=c.case_id)
    then return '{"status":"held"}'::jsonb; end if;
  select g.expires_at into deadline from public.reauth_grants g where g.user_id=auth.uid()
    and g.auth_session_id=auth.jwt()->>'session_id' and g.purpose='attendance_v2_privilege_decision'
    and g.attendance_v2_organization_id=c.organization_id and g.attendance_v2_decision_id=c.release_action_id
    and g.attendance_v2_review_id=p_review_id and g.attendance_v2_mode_version is null and g.used_at is null
    and g.token_hash=pg_catalog.encode(extensions.digest(p_reauth_token,'sha256'),'hex') for update;
  if not found or deadline<=pg_catalog.clock_timestamp()
    or not private.consume_attendance_v2_bound_reauth(
      'attendance_v2_privilege_decision',c.organization_id,c.release_action_id,null::bigint,p_review_id,p_reauth_token)
    then return '{"status":"held"}'::jsonb; end if;
  select g.used_at into used from public.reauth_grants g where g.user_id=auth.uid()
    and g.auth_session_id=auth.jwt()->>'session_id' and g.purpose='attendance_v2_privilege_decision'
    and g.attendance_v2_organization_id=c.organization_id and g.attendance_v2_decision_id=c.release_action_id
    and g.attendance_v2_review_id=p_review_id and g.attendance_v2_mode_version is null
    and g.token_hash=pg_catalog.encode(extensions.digest(p_reauth_token,'sha256'),'hex');
  stamp:=pg_catalog.clock_timestamp();
  if used is null or used>=deadline or stamp>=c.expires_at
    or private.attendance_v2_ordinary_payroll_use(c,'payroll-export-formal') is distinct from expo
    or private.attendance_v2_ordinary_payroll_use(c,'payroll-view-simulation') is distinct from vi
    or private.attendance_v2_ordinary_adjustment_amount(c) is distinct from data then raise check_violation; end if;
  insert into private.attendance_v2_ordinary_adjustment_releases(
    case_id,actor_id,person_id,review_id,export_grant_version,view_grant_version,outcome,recorded_at)
    values(c.case_id,auth.uid(),c.release_person,c.release_id,(expo->>'grantVersion')::bigint,(vi->>'grantVersion')::bigint,data,stamp);
  perform private.attendance_v2_ordinary_payroll_audit(c,'adjustment-release',p_review_id);
  if private.attendance_v2_ordinary_payroll_use(c,'payroll-export-formal') is distinct from expo
    or private.attendance_v2_ordinary_payroll_use(c,'payroll-view-simulation') is distinct from vi
    or private.attendance_v2_ordinary_adjustment_amount(c) is distinct from data
    or not private.attendance_v2_ordinary_adjustment_review(c,expo,vi) then raise check_violation; end if;
  return '{"status":"released"}'::jsonb;
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end
$$;

create function public.issue_attendance_v2_ordinary_adjustment_csv(
  p_organization_id uuid,p_case_id uuid,p_request_id uuid
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_ordinary_payroll_cases%rowtype; i private.attendance_v2_ordinary_adjustment_issuances%rowtype;
  expo jsonb; data jsonb;
begin
  c:=private.attendance_v2_ordinary_payroll_lock(p_organization_id,p_case_id,true);
  if c.case_id is null or p_request_id is null then return '{"status":"denied"}'::jsonb; end if;
  expo:=private.attendance_v2_ordinary_payroll_use(c,'payroll-export-formal');
  if expo is null or auth.uid()=c.release_actor or (expo->>'personId')::uuid=c.release_person
    then return '{"status":"denied"}'::jsonb; end if;
  data:=private.attendance_v2_ordinary_adjustment_amount(c);
  if data is null or not private.attendance_v2_ordinary_adjustment_release_current(c,data)
    then return '{"status":"held"}'::jsonb; end if;
  select * into i from private.attendance_v2_ordinary_adjustment_issuances w where w.case_id=c.case_id;
  if found then
    if (i.actor_id,i.person_id,i.request_id,i.export_grant_version)
      is distinct from (auth.uid(),(expo->>'personId')::uuid,p_request_id,(expo->>'grantVersion')::bigint)
      then return '{"status":"held"}'::jsonb; end if;
  else
    insert into private.attendance_v2_ordinary_adjustment_issuances(case_id,actor_id,person_id,request_id,export_grant_version,template_revision,recorded_at)
      values(c.case_id,auth.uid(),(expo->>'personId')::uuid,p_request_id,(expo->>'grantVersion')::bigint,
        'ordinary-payroll-adjustment-nonpayment-v1',pg_catalog.clock_timestamp()) returning * into i;
    perform private.attendance_v2_ordinary_payroll_audit(c,'adjustment-issue',p_request_id);
  end if;
  if private.attendance_v2_ordinary_payroll_use(c,'payroll-export-formal') is distinct from expo
    or private.attendance_v2_ordinary_adjustment_amount(c) is distinct from data
    or not private.attendance_v2_ordinary_adjustment_release_current(c,data)
    or not private.attendance_v2_ordinary_adjustment_issuer_current(c,i) then raise check_violation; end if;
  return '{"status":"issued"}'::jsonb;
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end
$$;

create function public.retrieve_attendance_v2_ordinary_adjustment_csv(
  p_organization_id uuid,p_case_id uuid,p_issuance_id uuid,p_request_id uuid
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_ordinary_payroll_cases%rowtype; i private.attendance_v2_ordinary_adjustment_issuances%rowtype;
  seen private.attendance_v2_ordinary_adjustment_retrievals%rowtype; get_it jsonb; data jsonb;
begin
  c:=private.attendance_v2_ordinary_payroll_lock(p_organization_id,p_case_id,true);
  if c.case_id is null or p_issuance_id is null or p_request_id is null then return '{"status":"denied"}'::jsonb; end if;
  get_it:=private.attendance_v2_ordinary_payroll_use(c,'payroll-retrieve-output');
  if get_it is null or auth.uid()=c.release_actor or (get_it->>'personId')::uuid=c.release_person
    then return '{"status":"denied"}'::jsonb; end if;
  data:=private.attendance_v2_ordinary_adjustment_amount(c);
  if data is null or not private.attendance_v2_ordinary_adjustment_release_current(c,data)
    then return '{"status":"held"}'::jsonb; end if;
  select * into i from private.attendance_v2_ordinary_adjustment_issuances w where (w.case_id,w.issuance_id)=(c.case_id,p_issuance_id);
  if not found or i.actor_id=auth.uid() or i.person_id=(get_it->>'personId')::uuid then return '{"status":"denied"}'::jsonb; end if;
  if not private.attendance_v2_ordinary_adjustment_issuer_current(c,i) then return '{"status":"held"}'::jsonb; end if;
  select * into seen from private.attendance_v2_ordinary_adjustment_retrievals w where (w.actor_id,w.request_id)=(auth.uid(),p_request_id);
  if found then
    if (seen.issuance_id,seen.person_id,seen.retrieval_grant_version)
      is distinct from (i.issuance_id,(get_it->>'personId')::uuid,(get_it->>'grantVersion')::bigint)
      then return '{"status":"held"}'::jsonb; end if;
  else
    insert into private.attendance_v2_ordinary_adjustment_retrievals(issuance_id,actor_id,person_id,request_id,retrieval_grant_version,recorded_at)
      values(i.issuance_id,auth.uid(),(get_it->>'personId')::uuid,p_request_id,(get_it->>'grantVersion')::bigint,pg_catalog.clock_timestamp());
    perform private.attendance_v2_ordinary_payroll_audit(c,'adjustment-retrieve',p_request_id);
  end if;
  if private.attendance_v2_ordinary_payroll_use(c,'payroll-retrieve-output') is distinct from get_it
    or private.attendance_v2_ordinary_adjustment_amount(c) is distinct from data
    or not private.attendance_v2_ordinary_adjustment_release_current(c,data)
    or not private.attendance_v2_ordinary_adjustment_issuer_current(c,i) then raise check_violation; end if;
  return pg_catalog.jsonb_build_object('status','retrieved','caseId',c.case_id,'issuanceId',i.issuance_id,'templateRevision',i.template_revision,
    'priorRecordId',(data->>'priorRecordId')::uuid,'revisedRecordId',(data->>'revisedRecordId')::uuid,
    'workedSecondsDifference',(data->>'workedSecondsDifference')::integer,'grossYenDifference',(data->>'grossYenDifference')::bigint);
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end
$$;

revoke all on function private.attendance_v2_ordinary_adjustment_amount(private.attendance_v2_ordinary_payroll_cases),
  private.attendance_v2_ordinary_adjustment_review(private.attendance_v2_ordinary_payroll_cases,jsonb,jsonb),
  private.attendance_v2_ordinary_adjustment_release_current(private.attendance_v2_ordinary_payroll_cases,jsonb),
  private.attendance_v2_ordinary_adjustment_issuer_current(private.attendance_v2_ordinary_payroll_cases,private.attendance_v2_ordinary_adjustment_issuances)
from public,anon,authenticated,service_role,mcp_import;

revoke all on function public.read_attendance_v2_ordinary_adjustment(uuid,uuid),
  public.approve_attendance_v2_ordinary_adjustment(uuid,uuid,uuid,text),
  public.issue_attendance_v2_ordinary_adjustment_csv(uuid,uuid,uuid),
  public.retrieve_attendance_v2_ordinary_adjustment_csv(uuid,uuid,uuid,uuid)
from public,anon,authenticated,service_role,mcp_import;

grant execute on function public.read_attendance_v2_ordinary_adjustment(uuid,uuid),
  public.approve_attendance_v2_ordinary_adjustment(uuid,uuid,uuid,text),
  public.issue_attendance_v2_ordinary_adjustment_csv(uuid,uuid,uuid),
  public.retrieve_attendance_v2_ordinary_adjustment_csv(uuid,uuid,uuid,uuid)
to authenticated;
