-- #301. Standalone RPC reads keep the original two observations. In
-- apply, the pre-write and post-write checks together verify the two
-- complete time frames, live deadlines, rights, amounts and selections.
-- The paired entry point is never granted to the application.
create function private.attendance_v2_statement_checked_context(p_org uuid,p_case uuid,p_write boolean,p_paired boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 t private.attendance_v2_statement_terms;s private.attendance_v2_payroll_source_offers;
 c private.attendance_v2_ordinary_payroll_cases;doc private.attendance_v2_statements;
 r private.attendance_v2_contract_periods;
 ctx jsonb;parties jsonb;actor jsonb;pos int;period_from date;period_until date;
 reader_pin text;reader_expiry timestamptz;
 snap jsonb;lineage jsonb;change jsonb;digest text;deadline timestamptz;step uuid;proof boolean;activation uuid;
 previous_events uuid[];issued text;output jsonb;view_pin text;action text;next_no int;progress text;
 steps constant text[]:=array['review','finalize','release','issue','retrieve'];
begin
 ctx:=private.attendance_v2_ordinary_payroll_candidate_context(p_org,p_case);
 if ctx is null then return null;end if;
 period_from:=(ctx->>'periodStart')::date;period_until:=(ctx->>'periodEndExclusive')::date;
 if p_write then
   perform 1 from private.attendance_v2_identity_employers where employer_id=(ctx->>'employerId')::uuid for update nowait;
   if not found then return null;end if;
 end if;
 select x.* into strict t from private.attendance_v2_statement_terms x
  join private.attendance_v2_payroll_source_offers v on v.offer_id=x.source_id
  join private.attendance_v2_payroll_item_master_offers m on m.offer_id=x.master_id
  where (x.organization_id,v.organization_id,v.employer_id,v.office_id,v.staff_id,v.contract_id,v.binding_version,v.payroll_version)=
    (p_org,p_org,(ctx->>'employerId')::uuid,(ctx->>'officeId')::uuid,(ctx->>'staffId')::uuid,
       (ctx->>'contractId')::uuid,(ctx->>'bindingVersion')::bigint,(ctx->>'payrollVersion')::bigint)
   and x.first_period_start<=period_from
   and x.first_period_end=(x.first_period_start+interval '1 month')::date
   and auth.uid()=any(x.actors) and v.source_kind='internal' and x.recorded_at<=clock_timestamp() and x.valid_until>clock_timestamp()
   and v.effective_from<=period_from and v.effective_until>=period_until
   and m.effective_from<=period_from and m.effective_until>=period_until
   and not exists(select from private.attendance_v2_statement_terms n where n.supersedes=x.mandate_id)
   and not exists(select from private.attendance_v2_payroll_source_selections a where a.replaces_selection_id=v.offer_id)
   and not exists(select from private.attendance_v2_payroll_item_master_selections a where a.replaces_selection_id=m.offer_id);
 select * into strict s from private.attendance_v2_payroll_source_offers where offer_id=t.source_id;
 if extract(day from t.first_period_start)<>1 then
   r:=private.attendance_v2_period_scope(t.mandate_id,period_from);
   if r.terms_pin is null or r.period_start>=period_from or r.period_end>period_until then return null;end if;
   period_from:=r.period_start;
   period_until:=r.period_end;
 end if;
 c:=private.attendance_v2_statement_scope(t);
 if c.organization_id is null or period_from<c.period_start or period_until>c.period_end
   or private.attendance_v2_external_payroll_reserved(s.employer_id,s.contract_id,period_from,period_until,null)
   or exists(select from private.attendance_v2_payroll_verifications v where (v.employer_id,v.contract_id)=(s.employer_id,s.contract_id)
      and v.period_start<period_until and period_from<v.period_end and (
       exists(select from private.attendance_v2_payroll_verification_events e where e.verification_id=v.verification_id and e.stage='finalize')
       or (v.expires_at>clock_timestamp() and not exists(select from private.attendance_v2_payroll_verification_materials w
        where w.verification_id=v.verification_id and w.purpose='withdrawal'))))
   or exists(select from private.attendance_v2_ordinary_payroll_cases x
     join private.attendance_v2_identity_revisions i on i.version=x.payroll_version and i.kind='payroll'
     where (i.employer_id,i.entity_id)=(s.employer_id,s.contract_id) and x.period_start<period_until and period_from<x.period_end)
   or exists(select from private.attendance_v2_ordinary_payroll_offers x
      where (x.employer_id,x.payroll_version)=(s.employer_id,s.payroll_version) and x.period_start<period_until and period_from<(x.period_start+interval '1 month')::date
        and x.expires_at>clock_timestamp() and not exists(select from private.attendance_v2_ordinary_payroll_offer_withdrawals w where w.offer_id=x.offer_id))
 then return null;end if;
 parties:=private.attendance_v2_verification_parties(c,t.actors,clock_timestamp());
 pos:=array_position(t.actors,auth.uid());actor:=parties->(pos-1);
 if pos is null or actor->'grant' is null
  or private.attendance_v2_ordinary_payroll_use(c,actor->>'operation') is distinct from actor->'grant'
  or (pos<=3 and private.attendance_v2_ordinary_payroll_use(c,'payroll-view-simulation') is distinct from actor->'view')
 then return null;end if;
 if r.terms_pin is not null then
   if t.calculation='multirate' then
     snap:=private.attendance_v2_multirate_interval_snapshot(t,s,ctx,parties,r,p_paired);
   else
     snap:=private.attendance_v2_interval_snapshot(t,s,ctx,parties,r,p_paired);
   end if;
   reader_pin:=snap->>'_readerPin';reader_expiry:=(snap->>'_deadline')::timestamptz;
   if p_paired and (reader_pin is null or reader_expiry is null) then return null;end if;
   snap:=snap-'_readerPin'-'_deadline';
 else
   snap:=private.attendance_v2_statement_snapshot(t,s,ctx,parties);
 end if;
 if snap is null or private.attendance_v2_verification_export_summary(snap) is null then return null;end if;
 select d.* into doc from private.attendance_v2_statements d where
   (d.employer_id,d.contract_id,d.period_start)=(s.employer_id,s.contract_id,period_from)
   and not exists(select from private.attendance_v2_statements n where n.prior_id=d.statement_id);
 if doc.statement_id is not null and (doc.worker_id,doc.organization_id,doc.period_end)
    is distinct from (s.staff_id,p_org,period_until) then return null;end if;
 lineage:=private.attendance_v2_statement_lineage(t,s,doc,snap);
 if lineage is null then return null;end if;
 if lineage->>'kind'<>'initial' then
   snap:=snap||jsonb_build_object('lineage',lineage,'template',case when lineage->>'kind'='adjustment'
     then 'ordinary-adjustment-nonpayment-v1' else 'ordinary-calculation-nonpayment-v2' end);
   change:=jsonb_build_object('kind',lineage->'kind');
   -- Only the three roles with a simulation review grant see prior
   -- totals. A file officer receives just the authorized output type.
   if pos<=3 then
     change:=change||jsonb_build_object('review',jsonb_build_object(
       'previousGross',lineage->'previousGross','previousSeconds',lineage->'previousSeconds',
       'baselineGross',lineage->'priorGrossYen','baselineSeconds',lineage->'priorSeconds',
       'days',(select coalesce(jsonb_agg(distinct d order by d),'[]') from jsonb_array_elements(lineage->'changes') a
         cross join lateral jsonb_array_elements(a->'days') d)));
   end if;
 end if;
 digest:=private.attendance_v2_month_close_hash(snap);
 if doc.statement_id is null or doc.evidence_pin<>digest then
   -- A changed statement cannot reuse approvals or output. Only the
   -- assigned reviewer may initiate the linked replacement.
   if pos<>1 then return null;end if;
   action:='prepare';progress:='pending';
 else
   if doc.snapshot is distinct from snap then return null;end if;
   select array_agg(e.event_id order by array_position(steps,e.stage)) into previous_events
     from private.attendance_v2_statement_events e where e.statement_id=doc.statement_id and e.stage not in ('retrieve','prepare');
   next_no:=coalesce(cardinality(previous_events),0)+1;
   action:=steps[pos];
   progress:=case when next_no=pos then 'pending' when next_no>pos then 'completed' else 'waiting' end;
   if action='release' and progress='pending' then activation:=private.attendance_v2_statement_visibility(t,s,period_from);end if;
   if pos>=4 and progress='pending' then
     output:=private.attendance_v2_verification_output(snap,previous_events[2]);
     if output is null then return null;end if;
     if pos=5 then
       select output_pin into strict issued from private.attendance_v2_statement_events where event_id=previous_events[4];
       if issued is distinct from output->>'pin' then return null;end if;
     end if;
   end if;
   if pos<=3 and progress='pending' then step:=(array[doc.review_id,doc.final_id,doc.release_id])[pos];end if;
 end if;
 proof:=step is not null;
 deadline:=least((ctx->>'expiresAt')::timestamptz,t.valid_until,reader_expiry);
 view_pin:=private.attendance_v2_month_close_hash(jsonb_build_array(p_org,p_case,auth.uid(),auth.jwt()->>'session_id',ctx->'proof',
   action,doc.statement_id,previous_events,digest,progress,activation,issued,step));
 if p_write then perform private.attendance_v2_dependency_lock(p_org);end if;
 if deadline<=clock_timestamp() or private.attendance_v2_statement_dependencies(s,snap->'frame') is distinct from snap->'dependencies'
   or private.attendance_v2_verification_parties(c,t.actors,clock_timestamp()) is distinct from parties
   or private.attendance_v2_ordinary_payroll_candidate_context(p_org,p_case) is distinct from ctx
 then return null;end if;
 return jsonb_build_object('readerPin',reader_pin,'snapshot',snap,'evidence',digest,'employee',s.staff_id,'employer',s.employer_id,
  'contract',s.contract_id,'mandate',t.mandate_id,'actor',actor->'grant','id',doc.statement_id,
  'publication',activation,'output',output,
  'view',jsonb_build_object('caseId',p_case,'stage',action,'progress',progress,'deadline',deadline,
   'worker',ctx->'workerLabel','pin',view_pin,'detail',snap->'detail','outputPin',issued,
   'decisionId',case when proof then doc.statement_id end,'reviewId',step,'publish',activation is not null,
   'canReauthenticateWithPassword',proof and public.current_user_has_password(),
   'summary',private.attendance_v2_verification_export_summary(snap))
   ||case when change is null then '{}'::jsonb else jsonb_build_object('correction',change) end);
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected or lock_not_available
 then return null;
end $$;

revoke all on function private.attendance_v2_statement_checked_context(uuid,uuid,boolean,boolean)
 from public,anon,authenticated,service_role,mcp_import;

create or replace function private.attendance_v2_statement_context(p_org uuid,p_case uuid,p_write boolean)
returns jsonb language sql volatile security invoker set search_path='' as $$
 select private.attendance_v2_statement_checked_context(p_org,p_case,p_write,false)-'readerPin'
$$;

create or replace function public.apply_attendance_v2_statement(
 p_org uuid,p_case uuid,p_stage text,p_pin text,p_request uuid,p_token text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 ctx jsonb;card jsonb;after_write jsonb;id uuid;event uuid;
 held constant jsonb:='{"status":"held"}'::jsonb;
begin
 if p_request is null or p_stage is null or p_stage not in ('prepare','review','finalize','release','issue','retrieve')
   or p_pin is null or p_pin!~'^[a-f0-9]{64}$' or auth.uid() is null
   or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true
   or p_token is null or not pg_try_advisory_xact_lock(hashtextextended('statement:'||auth.uid()::text||':'||p_request::text,0))
 then return held;end if;
 ctx:=private.attendance_v2_statement_checked_context(p_org,p_case,true,true);card:=ctx->'view';id:=(ctx->>'id')::uuid;
 if (card->>'stage',card->>'progress',card->>'pin') is distinct from (p_stage,'pending',p_pin) then return held;end if;
 if p_stage in ('review','finalize','release') then
   if card->'canReauthenticateWithPassword' is distinct from 'true'::jsonb or p_token!~'^[A-Za-z0-9_-]{43}$'
     or private.consume_attendance_v2_bound_reauth('attendance_v2_privilege_decision',p_org,id,null::bigint,
       (card->>'reviewId')::uuid,p_token) is not true then raise check_violation;end if;
 elsif p_token<>'' then return held;end if;
 if p_stage='prepare' then
   insert into private.attendance_v2_statements(organization_id,employer_id,contract_id,worker_id,period_start,period_end,
     mandate_id,close_case_id,snapshot,evidence_pin,prior_id)
   values(p_org,(ctx->>'employer')::uuid,(ctx->>'contract')::uuid,(ctx->>'employee')::uuid,
     (card#>>'{detail,start}')::date,(card#>>'{detail,end}')::date,(ctx->>'mandate')::uuid,p_case,
     ctx->'snapshot',ctx->>'evidence',id) returning statement_id into id;
 end if;
 insert into private.attendance_v2_statement_events(statement_id,stage,actor_id,person_id,grant_version,request_id,
   action_pin,output_pin,publication)
 values(id,p_stage,auth.uid(),(ctx#>>'{actor,personId}')::uuid,(ctx#>>'{actor,grantVersion}')::bigint,p_request,
   p_pin,ctx#>>'{output,pin}',(ctx->>'publication')::uuid) returning event_id into event;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
 values(p_org,auth.uid(),'attendance_v2.statement.'||p_stage,'attendance_v2_statement',id::text,
  auth.jwt()->>'session_id',p_request::text,'success',jsonb_build_object('eventId',event,'published',card->'publish'));
 after_write:=private.attendance_v2_statement_checked_context(p_org,p_case,false,true);
 if after_write->>'id' is distinct from id::text or after_write->'actor' is distinct from ctx->'actor'
   or after_write->'readerPin' is distinct from ctx->'readerPin'
   or after_write#>'{view,deadline}' is distinct from card->'deadline'
   or after_write->'snapshot' is distinct from ctx->'snapshot' or clock_timestamp()>=(card->>'deadline')::timestamptz
   or after_write#>>'{view,progress}' is distinct from (case when p_stage in ('prepare','retrieve') then 'pending' else 'completed' end)
 then raise check_violation;end if;
 if p_stage='retrieve' then
   if after_write->'output' is distinct from ctx->'output' or after_write->'view' is distinct from card
   then raise check_violation;end if;
   return jsonb_build_object('status','retrieved','caseId',p_case,'actionPin',p_pin,'document',ctx#>'{output,document}');
 end if;
 return jsonb_build_object('status','recorded','stage',p_stage,'published',card->'publish');
exception when data_exception or no_data_found or too_many_rows or integrity_constraint_violation or
 serialization_failure or deadlock_detected or lock_not_available then return held;
end $$;

revoke all on function public.apply_attendance_v2_statement(uuid,uuid,text,text,uuid,text)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.apply_attendance_v2_statement(uuid,uuid,text,text,uuid,text) to authenticated;

-- Re-resolve both contributing signed value selections on self read.
-- Neither the private time frames nor their reader pins are disclosed.
create or replace function public.read_attendance_v2_own_statement(
 p_org uuid,p_mode bigint,p_grant bigint,p_month date default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 emp uuid;person record;doc private.attendance_v2_statements;released private.attendance_v2_statements;t private.attendance_v2_statement_terms;
 s private.attendance_v2_payroll_source_offers;published uuid;signed jsonb;months jsonb;
 approved jsonb;v uuid;parties jsonb;ts timestamptz:=clock_timestamp();entry boolean:=p_month is null;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
  or current_setting('transaction_isolation')<>'read committed' or isfinite(p_month) is false
  or private.attendance_v2_privilege_session_at(ts) is not true then return null;end if;
 emp:=private.attendance_v2_actual_source_self_pin(p_org,p_mode,p_grant,ts);
 if emp is null then return null;end if;
 if p_month is not null and extract(day from p_month)=1 then
   -- The month picker identifies the month in which a period begins.
   -- Resolve the employee's one published start, including mid-month starts.
   select distinct d.period_start into strict p_month
    from private.attendance_v2_statements d join private.attendance_v2_statement_terms x using(mandate_id)
    join private.attendance_v2_statement_events e using(statement_id)
    where (d.organization_id,x.disclosure_actor,x.disclosure_grant,e.stage)=(p_org,auth.uid(),p_grant,'release')
      and e.publication is not null and d.period_start>=p_month and d.period_start<(p_month+interval '1 month')::date;
 end if;
 if p_month is null then
   select max(x.period_start) into p_month
   from private.attendance_v2_statements x
   join private.attendance_v2_statement_terms y using(mandate_id)
   join private.attendance_v2_statement_events e using(statement_id)
   where (x.organization_id,y.disclosure_actor,y.disclosure_grant,e.stage)=(p_org,auth.uid(),p_grant,'release')
     and e.publication is not null;
   if p_month is null then return null;end if;
 end if;
 select * into strict person from private.attendance_v2_actual_source_person_day(p_org,emp,auth.uid(),p_month,ts);
 perform 1 from private.attendance_v2_identity_employers where employer_id=person.employer_id for share;
 if not found or private.attendance_v2_privilege_lock_session() is not true then return null;end if;
 perform 1 from public.profiles p join private.attendance_v2_office_controls x on x.organization_id=p.last_organization_id
  where p.id=auth.uid() and p.deleted_at is null and p.last_organization_id=p_org
   and x.state_version=p_mode and x.mode='formal' for share of p,x;
 if not found then return null;end if;
 select d.* into strict doc from private.attendance_v2_statements d
  where (d.organization_id,d.employer_id,d.worker_id,d.period_start)=(p_org,person.employer_id,person.worker_id,p_month)
   and not exists(select 1 from private.attendance_v2_statements n where n.prior_id=d.statement_id);
 select * into strict t from private.attendance_v2_statement_terms where mandate_id=doc.mandate_id
  and (organization_id,disclosure_actor,disclosure_grant)=(p_org,auth.uid(),p_grant) and valid_until>clock_timestamp();
 select * into strict s from private.attendance_v2_payroll_source_offers where offer_id=t.source_id
  and (organization_id,employer_id,staff_id,contract_id,mode_version)=(p_org,doc.employer_id,doc.worker_id,doc.contract_id,p_mode);
 -- Find the most recent release along the unique chain. Never fall
 -- through a release that omitted employee publication or was stopped.
 with recursive chain as (
   select doc.statement_id as id,doc.prior_id as parent,0 as depth
   union all
   select d.statement_id,d.prior_id,c.depth+1 from chain c
     join private.attendance_v2_statements d on d.statement_id=c.parent
 )
 select d.* into strict released from chain c join private.attendance_v2_statements d on d.statement_id=c.id
   join private.attendance_v2_statement_events e on e.statement_id=c.id and e.stage='release'
   order by c.depth limit 1;
 if (released.organization_id,released.employer_id,released.worker_id,released.contract_id,released.mandate_id,
      released.period_start,released.period_end,released.snapshot->'participants')
    is distinct from (doc.organization_id,doc.employer_id,doc.worker_id,doc.contract_id,doc.mandate_id,
      doc.period_start,doc.period_end,doc.snapshot->'participants')
    or private.attendance_v2_month_close_hash(released.snapshot) is distinct from released.evidence_pin
    or not exists(select from private.attendance_v2_statement_events e where e.statement_id=released.statement_id and e.stage='finalize')
    or private.attendance_v2_statement_lineage(t,s,doc,doc.snapshot) is distinct from doc.snapshot->'lineage'
 then return null;end if;
 select e.publication into strict published from private.attendance_v2_statement_events e
  where e.statement_id=released.statement_id and e.stage='release' and e.actor_id=t.actors[3] and e.publication is not null;
 if published is distinct from private.attendance_v2_statement_visibility(t,s,p_month)
   or private.attendance_v2_month_close_hash(doc.snapshot) is distinct from doc.evidence_pin
   or (case when doc.snapshot#>'{frame,months}' is not null then
    jsonb_array_length(doc.snapshot#>'{frame,months}')<>2 or exists(
      select from jsonb_array_elements(doc.snapshot#>'{frame,months}') m where not exists(
       select from private.attendance_v2_close_heads h where
       (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.active_result_version,h.state)
       =(p_org,doc.worker_id,'attendance',(m->>'periodStart')::date,(m->>'periodEndExclusive')::date,(m->>'sealVersion')::bigint,'finalized')))
   else not exists(select from private.attendance_v2_close_heads h where
     (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.active_result_version,h.state)
       =(p_org,doc.worker_id,'attendance',doc.period_start,doc.period_end,(doc.snapshot#>>'{frame,sealVersion}')::bigint,'finalized')) end)
 then return null;end if;
 v:=(doc.snapshot#>>'{value,version}')::uuid;
 if t.calculation='ordinary' and doc.snapshot#>'{frame,months}' is not null then
   approved:=jsonb_build_array(
    private.resolve_attendance_v2_payroll_ordinary_value(p_org,s.employer_id,s.office_id,s.staff_id,
     s.binding_version,s.payroll_version,s.contract_id,(doc.snapshot#>>'{frame,months,0,periodStart}')::date,
     (doc.snapshot#>>'{frame,months,0,periodEndExclusive}')::date,(doc.snapshot#>>'{value,firstVersion}')::uuid),
    private.resolve_attendance_v2_payroll_ordinary_value(p_org,s.employer_id,s.office_id,s.staff_id,
     s.binding_version,s.payroll_version,s.contract_id,(doc.snapshot#>>'{frame,months,1,periodStart}')::date,
     (doc.snapshot#>>'{frame,months,1,periodEndExclusive}')::date,v));
 elsif t.calculation='ordinary' then
   approved:=private.resolve_attendance_v2_payroll_ordinary_value(p_org,s.employer_id,s.office_id,s.staff_id,
     s.binding_version,s.payroll_version,s.contract_id,doc.period_start,doc.period_end,v);
 else
   months:=doc.snapshot#>'{frame,months}';
   signed:=private.attendance_v2_statement_rate_receipt(t,s,coalesce(months->1,doc.snapshot->'frame'));
   if signed is null or signed->>'version' is distinct from v::text then return null;end if;
   approved:=signed->'basis';
   if months is not null then
     signed:=private.attendance_v2_statement_rate_receipt(t,s,months->0);
     if signed is null or signed->'version' is distinct from doc.snapshot#>'{value,firstVersion}' then return null;end if;
     approved:=jsonb_build_array(signed->'basis',approved);
   end if;
 end if;
 if approved is null or private.attendance_v2_month_close_hash(approved) is distinct from doc.snapshot#>>'{value,basis}'
 then return null;end if;
 if not entry then
   insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,outcome)
   values(p_org,auth.uid(),'attendance_v2.statement.self','attendance_v2_statement',released.statement_id::text,auth.jwt()->>'session_id','success');
 end if;
 parties:=private.attendance_v2_verification_parties(private.attendance_v2_statement_scope(t),t.actors,clock_timestamp());
 if parties is null or parties is distinct from doc.snapshot->'participants'
   or private.attendance_v2_statement_dependencies(s,doc.snapshot->'frame') is distinct from doc.snapshot->'dependencies'
   or private.attendance_v2_actual_source_self_pin(p_org,p_mode,p_grant,clock_timestamp()) is distinct from emp
   or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true or clock_timestamp()>=t.valid_until
 then raise check_violation;end if;
 if entry then return jsonb_build_object('start',released.period_start,'calculation',t.calculation);end if;
 return released.snapshot->'detail'||case when released.statement_id=doc.statement_id then '{}'::jsonb
   else '{"archived":true}'::jsonb end;
exception when data_exception or no_data_found or too_many_rows or integrity_constraint_violation
 or serialization_failure or deadlock_detected or lock_not_available then return null;
end $$;
revoke all on function private.attendance_v2_statement_context(uuid,uuid,boolean),
 public.read_attendance_v2_own_statement(uuid,bigint,bigint,date)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_own_statement(uuid,bigint,bigint,date) to authenticated;
