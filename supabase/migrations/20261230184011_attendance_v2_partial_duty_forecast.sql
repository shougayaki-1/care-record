-- #288 Q01: a worker's optional estimate is a forecast only. It cannot
-- complete a visit declaration, change approved intervals, or enter a seal.
create table private.attendance_v2_duty_estimates (
 version bigint primary key default nextval('private.attendance_v2_gate_version'::regclass),
 organization_id uuid not null, declaration_id uuid not null references private.attendance_v2_visit_duty_declarations(declaration_id),
 actor_id uuid not null, request_id uuid not null, mode_version bigint not null,
 submit_grant bigint not null references private.attendance_v2_privilege_events(version),
 view_grant bigint not null references private.attendance_v2_privilege_events(version),
 previous_version bigint unique references private.attendance_v2_duty_estimates(version),
 source_pin text not null check (source_pin ~ '^[0-9a-f]{64}$'), start_second integer, end_second integer,
 only_gap boolean not null check (only_gap=(start_second is not null)),
 recorded_at timestamptz not null default clock_timestamp(),
 check ((start_second is null)=(end_second is null)),
 check (start_second>=0 and start_second<end_second and end_second<=86400),
 check (start_second is not null or previous_version is not null),
 unique(organization_id,actor_id,request_id)
);
alter table private.attendance_v2_duty_estimates enable row level security;
alter table private.attendance_v2_duty_estimates force row level security;
revoke all on table private.attendance_v2_duty_estimates from public,anon,authenticated,service_role,mcp_import;
create trigger attendance_v2_duty_estimates_immutable before update or delete or truncate
 on private.attendance_v2_duty_estimates for each statement execute function private.attendance_v2_privilege_immutable();
create unique index attendance_v2_duty_estimates_first on private.attendance_v2_duty_estimates(declaration_id) where previous_version is null;
create index attendance_v2_duty_estimates_latest on private.attendance_v2_duty_estimates(declaration_id,version desc);
-- "Confirmed" here is the part matching the published visit ledger. Do
-- not infer a duration from a schedule, mark the day complete or approve it.
create function private.attendance_v2_duty_estimate_baseline(p_org uuid,p_day date)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v jsonb; d jsonb; authority jsonb; spans jsonb; latest private.attendance_v2_duty_estimates%rowtype;
begin
 authority:=private.attendance_v2_visit_duty_own(p_org,p_day,'attendance-visit-duty-view-own',false);
 if authority is null then return null;end if;
 v:=public.read_attendance_v2_own_visit_duty_day(p_org,p_day);
 d:=v->'current';
 if authority->'grant' is distinct from v->'viewGrant' or v->>'status' is distinct from 'ready' or v#>>'{source,status}' is distinct from 'observed'
   or d->>'status' is distinct from 'pending' or d->>'kind' is distinct from 'work'
   or d->'complete' is distinct from 'false'::jsonb or d->'eligibleForConfirmation' is distinct from 'false'::jsonb
   or d->>'sourcePin' is distinct from v#>>'{source,revisionPin}' then return null;end if;
 select jsonb_agg(x-'kind'-'category' order by n) into spans
  from jsonb_array_elements(d->'intervals') with ordinality a(x,n)
  where x->>'kind'='work' and x->>'category'='service';
 if spans is null or spans is distinct from v#>'{source,intervals}' or jsonb_array_length(spans)<>jsonb_array_length(d->'intervals')
   or exists(select 1 from (select (x->>'startSecond')::int as lo,lag((x->>'endSecond')::int) over(order by n) as prev
    from jsonb_array_elements(spans) with ordinality a(x,n)) z where z.lo<z.prev)
   then return null;end if;
 select * into latest from private.attendance_v2_duty_estimates e where e.declaration_id=(d->>'id')::uuid
  order by e.version desc limit 1;
 if found and (latest.organization_id,latest.actor_id,latest.source_pin,latest.mode_version)
   is distinct from (p_org,auth.uid(),d->>'sourcePin',(v->>'modeVersion')::bigint) then return null;end if;
 return jsonb_build_object('day',p_day,'revision',d->'revision','declaration',d->'id','sourcePin',d->'sourcePin',
   'employerRef',private.attendance_v2_month_close_hash(jsonb_build_array(p_org,authority->'employer')),
   'workerRef',private.attendance_v2_month_close_hash(jsonb_build_array(p_org,authority->'worker')),
   'selection',authority#>'{scope,selection,selectionRevision}','periods',spans,'version',latest.version,'startSecond',latest.start_second,'endSecond',latest.end_second,
   'mode',v->'modeVersion','viewGrant',v->'viewGrant','submitGrant',v->'submitGrant',
   'pin',private.attendance_v2_month_close_hash(jsonb_build_array(p_org,auth.uid(),auth.jwt()->>'session_id',v,latest.version)));
end $$;

create function public.review_attendance_v2_duty_estimate(p_org uuid,p_day date,p_action text,
 p_expected text default null,p_request uuid default null,p_begin integer default null,p_finish integer default null,p_only_gap boolean default false)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v jsonb; a jsonb; key_id uuid; prior bigint; n bigint;
begin
 if p_only_gap is distinct from (p_action='record') or p_action is null or p_action not in ('read','record','withdraw') or current_setting('transaction_isolation')<>'read committed'
   or auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null then return null;end if;
 if p_action<>'read' then
  a:=private.attendance_v2_visit_duty_own(p_org,p_day,'attendance-visit-duty-submit-own',true);
  if a is null or p_request is null or p_expected is null then return null;end if;
 end if;
 v:=private.attendance_v2_duty_estimate_baseline(p_org,p_day);
 if v is null or p_action='read' then return v;end if;
 if v->>'pin' is distinct from p_expected or v->>'submitGrant' is null or v->'submitGrant' is distinct from a->'grant'
   or v->'mode' is distinct from a->'mode' then return null;end if;
 key_id:=(v->>'declaration')::uuid; prior:=(v->>'version')::bigint;
 if p_action='withdraw' then
  if v->>'startSecond' is null or p_begin is not null or p_finish is not null then return null;end if;
 elsif p_begin is null or p_finish is null or p_begin<0 or p_finish>86400 or p_begin>=p_finish
   or ((v->>'startSecond')::int,(v->>'endSecond')::int) is not distinct from (p_begin,p_finish)
   or exists(select from jsonb_array_elements(v->'periods') i
     where p_begin<(i->>'endSecond')::integer and p_finish>(i->>'startSecond')::integer)
   then return null;end if;

 insert into private.attendance_v2_duty_estimates(organization_id,declaration_id,actor_id,request_id,mode_version,
   submit_grant,view_grant,previous_version,source_pin,start_second,end_second,only_gap)
 values(p_org,key_id,auth.uid(),p_request,(v->>'mode')::bigint,(v->>'submitGrant')::bigint,
  (v->>'viewGrant')::bigint,prior,v->>'sourcePin',p_begin,p_finish,p_only_gap) returning version into n;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
 values(p_org,auth.uid(),'attendance_v2.estimate.'||p_action,'attendance_v2_duty_estimate',key_id::text,
   auth.jwt()->>'session_id',p_request::text,'success',jsonb_build_object('version',n,'prior',prior,'forecastOnly',true));
 a:=private.attendance_v2_duty_estimate_baseline(p_org,p_day);
 if (a->>'version')::bigint is distinct from n or a-array['pin','version','startSecond','endSecond'] is distinct from
    v-array['pin','version','startSecond','endSecond'] then raise check_violation;end if;
 return a;
exception when data_exception or integrity_constraint_violation or deadlock_detected or serialization_failure then return null;
end $$;
revoke all on function private.attendance_v2_duty_estimate_baseline(uuid,date),
 public.review_attendance_v2_duty_estimate(uuid,date,text,text,uuid,integer,integer,boolean)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.review_attendance_v2_duty_estimate(uuid,date,text,text,uuid,integer,integer,boolean) to authenticated;
