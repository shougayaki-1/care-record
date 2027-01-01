-- #281 / #293 T09. Preserve the union of real work during an approved
-- break, but require correction of conflicting evidence before sealing.
-- Replace private invoker routines in place, retaining their existing ACLs.
create or replace function private.attendance_day_input(p_org uuid,p_staff uuid,p_day date,p_validate_transfer boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' set timezone='UTC' as $$
declare
 scope jsonb:=private.attendance_staff_scope(p_org,p_staff,p_day);
 work_scope jsonb;
 rules jsonb:=private.attendance_rule_at(p_org,p_day,p_staff);
 plans int4multirange:=private.attendance_planned(p_org,p_staff,p_day);
 visits int4multirange:='{}'::int4multirange; office_work int4multirange:='{}'::int4multirange; additions int4multirange:='{}'::int4multirange;
 deductions int4multirange:='{}'::int4multirange; absence int4multirange:='{}'::int4multirange; worked int4multirange;
 origins jsonb; versions jsonb; source_pin text; adjustment_pin text; issue text;
 waiting boolean; disputed boolean; claim_problem boolean; nonwork boolean; off_day boolean; leave_conflict boolean;
 prior_leave jsonb; leave_seconds integer; elapsed integer; count_visits integer; result jsonb;
 carried int4multirange; next_duty int4multirange; schedule_pin text;
 external_day jsonb; manual_carry int4multirange; continuity_pins text[]; continuity_conflict boolean;
 transfer_pins text[]; transfer_pin text; rests int4multirange;
 source_rests int4multirange; interrupted int4multirange; confirmed_rests int4multirange;
begin
 -- An office confirming itself as sole employer is a payroll setting. It
 -- must not invalidate a local work seal. Keep eligibility on this date
 -- and the worker/assignment proof, independent of future termination edits.
 work_scope:=scope-'groupName'-'groupId'-'payrollEligible'-'from'-'until'-'version'-'employmentId';
 -- Recording the first HR end date need not change a previously open
 -- roster entry. A new employment following a departure is distinct.
 if scope->>'employmentId' is not null and exists(
    select from private.attendance_employments(p_org,p_staff) prior
    where prior.employment_id<>(scope->>'employmentId')::uuid and prior.ends_before<=p_day) then
   work_scope:=work_scope||jsonb_build_object('employmentId',scope->'employmentId');
 end if;
 if scope->>'workerId'=p_staff::text and coalesce(scope->>'employerId',p_org::text)=p_org::text
    and not exists(select from private.attendance_v2_identity_revisions
       where kind='assignment' and organization_id=p_org and legacy_staff_id=p_staff) then
   work_scope:=work_scope-'employerId';
 end if;
 if scope->'eligible' is distinct from 'true'::jsonb then
   return jsonb_build_object('workDate',p_day,'status','excluded','reason','outside','workedSeconds',null,
     'pin',private.attendance_v2_month_close_hash(jsonb_build_array(p_org,p_staff,p_day,work_scope)));
 end if;
 with src as materialized (
   select x.*,case when x.state='approved' then int4multirange(int4range(x.starts,x.ends,'[)'))-x.breaks end r
   from private.attendance_source_rows(p_org,p_staff,p_day) x
 )
 select coalesce(jsonb_agg(to_jsonb(s)-'r' order by kind,source_id),'[]'::jsonb),
    coalesce(range_agg(r) filter(where kind='visit'),'{}'::int4multirange),
    coalesce(range_agg(r) filter(where kind='internal'),'{}'::int4multirange),
    coalesce(range_agg(r) filter(where continued),'{}'::int4multirange),
    coalesce(range_agg(r) filter(where finish),'{}'::int4multirange),
    coalesce(range_agg(breaks) filter(where state='approved'),'{}'::int4multirange),
    bool_or(state='pending'),bool_or(state='conflict'),
    bool_or(state='approved' and claim_state in ('pending','conflict','stale'))
 into origins,visits,office_work,carried,next_duty,source_rests,waiting,disputed,claim_problem from src s;
 source_pin:=private.attendance_v2_month_close_hash(jsonb_build_array(p_org,p_staff,p_day,
   (select jsonb_agg(v-'claim_id'-'claim_state' order by v->>'kind',v->>'source_id')
    from jsonb_array_elements(origins) v where v->>'state'='approved')));
 -- Both the assigned interval and its holiday classification are eligibility
 -- inputs to leave. Changing either must re-open just that application.
 schedule_pin:=private.attendance_v2_month_close_hash(jsonb_build_array(p_org,p_staff,p_day,
    plans::text,rules->'statutory'));
 with live as materialized (select * from private.attendance_live_events(p_org,p_staff,p_day))
 select coalesce(jsonb_agg(e.event_id order by e.revision),'[]'::jsonb),
   coalesce(range_agg(e.credited) filter(where e.state='confirmed' and e.kind='work'),'{}'::int4multirange),
   coalesce(range_agg(e.credited) filter(where e.state='confirmed' and e.kind in ('subtract','break')),'{}'::int4multirange),
   coalesce(range_agg(e.credited) filter(where e.state='confirmed' and e.kind='break'),'{}'::int4multirange),
   coalesce(range_agg(e.credited) filter(where e.state='confirmed' and e.kind='leave'),'{}'::int4multirange),
   coalesce(range_agg(e.credited) filter(where e.state='confirmed' and (e.continuity_pin is not null or e.cross_midnight)),
     '{}'::int4multirange),
   array_agg(distinct e.continuity_pin) filter(where e.state='confirmed' and e.continuity_pin is not null and not e.cross_midnight),
   array_agg(distinct e.continuity_pin) filter(where e.state='confirmed' and e.cross_midnight),
   bool_or(e.state='pending') or coalesce(waiting,false),
   bool_or(e.state='confirmed' and e.kind='nonwork'),
   bool_or(e.state='confirmed' and e.kind='leave' and e.leave_unit='day'),
   bool_or(e.state='confirmed' and e.kind='leave' and e.basis_pin<>schedule_pin),
   coalesce(sum(e.leave_seconds) filter(where e.state='confirmed'),0)::int,
   private.attendance_v2_month_close_hash(jsonb_build_array(source_pin,
     jsonb_agg(e.event_id order by e.revision) filter(where e.state='confirmed' and e.kind='work')))
 into versions,additions,deductions,rests,absence,manual_carry,continuity_pins,transfer_pins,waiting,nonwork,off_day,leave_conflict,leave_seconds,adjustment_pin
 from live e;
 if continuity_pins is not null then
   continuity_conflict:=continuity_pins is distinct from array[private.attendance_previous_duty(p_org,p_staff,p_day)->>'pin'];
 end if;
 carried:=carried+manual_carry;
 external_day:=private.attendance_external_at(p_org,p_staff,p_day,scope);
 worked:=visits+office_work+additions;
 -- Each approved internal source already excludes its own breaks. If work
 -- remains inside a break it comes from another source or an independent
 -- supplement. A later payroll-only adjustment cannot settle that dispute.
 interrupted:=source_rests*worked;
 confirmed_rests:=source_rests-interrupted;
 -- A deduction is bound to the work it corrected. A later arrival or
 -- withdrawal requires re-checking the deduction, not shortening new work.
 if exists(select from private.attendance_live_events(p_org,p_staff,p_day)
    where kind in ('subtract','break') and state='confirmed' and basis_pin<>adjustment_pin) then
   issue:='correction_changed';
 else
   worked:=worked-deductions;
   confirmed_rests:=confirmed_rests+(rests-interrupted);
 end if;
 elapsed:=private.attendance_duration(worked);
 -- Compare the whole continuing duty, including an approved original,
 -- to its first non-rest second. A supplement taken entirely as rest
 -- leaves the original intact. Subtracting a boundary interval does not.
 if (continuity_pins is not null or (p_validate_transfer and transfer_pins is not null))
    and lower(carried-rests) is distinct from lower(carried*worked) then
   continuity_conflict:=true;
 end if;
 if p_validate_transfer and transfer_pins is not null then
   transfer_pin:=private.attendance_transfer_pin(p_org,p_staff,p_day);
   if transfer_pin is null or transfer_pins is distinct from array[transfer_pin] or not (manual_carry @> 0) then
     continuity_conflict:=true;
   end if;
 end if;
 if scope->>'employerId' is not null and scope->>'employerId'<>p_org::text then
   prior_leave:=private.attendance_v2_leave_seconds(p_org,(scope->>'employerId')::uuid,(scope->>'workerId')::uuid,p_day);
   if prior_leave is null or (prior_leave->>'source' is not null and (not isempty(absence)
       or elapsed>0 and prior_leave->'fullDay'='true'::jsonb)) then
     leave_conflict:=true;
   elsif prior_leave->>'source' is not null then
     -- Reuse the exact approved interval, including unpaid leave. The
     -- duration alone cannot establish that it covered this day's shifts.
     select int4multirange(int4range(
       case a.unit when 'hour' then a.start_minute*60 when 'pm' then g.half_boundary*60 else 0 end,
       case a.unit when 'hour' then a.end_minute*60 when 'am' then g.half_boundary*60 else 86400 end,'[)'))
       into absence
     from private.attendance_v2_workflow_cases c
     join private.attendance_v2_leave_applications a using(ticket)
     join private.attendance_v2_leave_entitlements g using(entitlement_id)
     where (c.organization_id,c.employer_id,c.worker_id,c.effective_day)=
       (p_org,(scope->>'employerId')::uuid,(scope->>'workerId')::uuid,p_day)
       and c.source_version::text=prior_leave->>'source';
     if not found then absence:='{}'::int4multirange; leave_conflict:=true; end if;
     off_day:=coalesce(off_day,false) or (prior_leave->>'fullDay')::boolean;
     leave_seconds:=leave_seconds+(prior_leave->>'payrollSeconds')::int;
   end if;
 end if;
 leave_conflict:=coalesce(leave_conflict,false) or absence && worked or (elapsed>0 and coalesce(off_day,false));
 -- A combination of hourly and half-day approvals can account for every
 -- shift. A missing plan, pending leave or obsolete approval cannot.
 off_day:=coalesce(off_day,false) or (not leave_conflict and elapsed=0 and not isempty(plans) and plans <@ absence);
 issue:=coalesce(issue,case
   when disputed then 'source_conflict'
   when claim_problem then 'claim_conflict'
   when not isempty(interrupted) then 'interrupted_break'
   when waiting then 'pending'
   when continuity_conflict then 'continuation'
   when external_day is not null and (external_day->>'state'<>'confirmed' or external_day->'intervals'<>'[]'::jsonb)
     then 'external'
   when leave_conflict then 'leave_conflict'
   when nonwork and elapsed>0 then 'nonwork_conflict'
   when elapsed=0 and not coalesce(nonwork,false) and not coalesce(off_day,false) then
     case when isempty(plans) then 'unconfirmed' else 'planned' end end);
 select count(distinct (v->>'starts',v->>'ends'))::integer into count_visits
 from jsonb_array_elements(origins) v
 where v->>'state'='approved' and v->>'kind'='visit' and v->>'origin'=p_day::text
   and case when v->>'state'='approved' then int4range((v->>'starts')::int,(v->>'ends')::int,'[)') && worked end;
 result:=jsonb_build_object('workDate',p_day,'status',case when issue is null then 'ready' else 'held' end,
   'reason',issue,'workedSeconds',case when issue is null or elapsed>0 then elapsed end,
   'visitCount',count_visits,'visitSeconds',private.attendance_duration(worked*visits),
   'internalSeconds',private.attendance_duration((worked*office_work)-visits),
   'supplementSeconds',private.attendance_duration(worked-(visits+office_work)),
   'plannedSeconds',private.attendance_duration(plans),'nonwork',coalesce(nonwork,false),
   'forecastSeconds',private.attendance_duration(case when leave_conflict then plans else plans-absence end),
   'paidLeaveSeconds',leave_seconds,'fullLeave',coalesce(off_day,false),
   'worked',worked::text,'carried',(worked*carried)::text,'continues',(worked*next_duty)::text,
   'planned',plans::text,'absence',absence::text,'scheduledPin',schedule_pin,
   'visits',(visits*worked)::text,'office',(office_work*worked)::text,'primary',(visits+office_work)::text,'additions',additions::text,'deductions',deductions::text,
   'sourcePin',source_pin,'adjustmentPin',adjustment_pin,'sources',origins,'events',versions,
   'rule',rules,'scope',scope-'groupName','priorLeave',prior_leave,'external',external_day);
 -- These projections derive entirely from the existing source and event
 -- pins. Keep unchanged seals stable while binding the new hold above.
 return result||jsonb_build_object('pin',private.attendance_v2_month_close_hash(
   result||jsonb_build_object('scope',work_scope)),
   'rests',confirmed_rests::text,'interrupted',interrupted::text);
end $$;

create or replace function private.attendance_employer_day(p_org uuid,p_staff uuid,p_day date)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 d jsonb:=private.attendance_day(p_org,p_staff,p_day);
 employer uuid:=(d#>>'{scope,employerId}')::uuid; worker uuid:=(d#>>'{scope,workerId}')::uuid;
 assignment record; other jsonb; issue text:=d->>'reason';
 total int4multirange:=(d->>'worked')::int4multirange;
 visits int4multirange:=(d->>'visits')::int4multirange;
 internal_work int4multirange:=(d->>'office')::int4multirange;
 carry int4multirange:=(d->>'carried')::int4multirange;
 absence int4multirange:=(d->>'absence')::int4multirange;
 rests int4multirange:=(d->>'rests')::int4multirange;
 paid integer:=(d->>'paidLeaveSeconds')::int;
 proof jsonb:=jsonb_build_array(d->>'pin'); visit_rows jsonb:=d->'sources';
 n integer;
begin
 if employer is null or worker is null or d->>'status'='excluded' then return d; end if;
 if employer=p_org and worker=p_staff and not exists(select from private.attendance_v2_identity_revisions
    where kind='assignment' and organization_id=p_org and legacy_staff_id=p_staff) then return d; end if;
 for assignment in
   select a.* from private.attendance_v2_identity_live_revisions(employer,worker,statement_timestamp()) a
   where a.kind='assignment' and daterange(a.effective_from,a.effective_until,'[)') @> p_day
    and (a.organization_id,a.legacy_staff_id) is distinct from (p_org,p_staff)
    and exists(select from private.attendance_v2_identity_live_revisions(employer,worker,statement_timestamp()) e
      where e.kind='employment' and e.entity_id=a.employment_contract_id
        and daterange(e.effective_from,e.effective_until,'[)') @> p_day)
   order by a.organization_id,a.legacy_staff_id
 loop
   other:=private.attendance_day(assignment.organization_id,assignment.legacy_staff_id,p_day);
   proof:=proof||jsonb_build_array(assignment.version,other->>'pin');
   if other->>'status' is distinct from 'ready' or other#>>'{scope,employerId}' is distinct from employer::text
     or other#>>'{scope,workerId}' is distinct from worker::text
     or exists(select from unnest(array['statutory','weekStart','premiumStart','weeklyHours']) k
          where other->'rule'->k is distinct from d->'rule'->k)
     or absence && (other->>'worked')::int4multirange or (other->>'absence')::int4multirange && total
     or absence && (other->>'absence')::int4multirange
     -- Keep other offices' proof private. Neither side can declare
     -- a verified break during the same worker's confirmed duty elsewhere.
     or rests && (other->>'worked')::int4multirange or (other->>'rests')::int4multirange && total
     or (paid>0 and (other->>'paidLeaveSeconds')::int>0) then
      issue:='employer_conflict'; continue;
   end if;
   total:=total+(other->>'worked')::int4multirange;
   carry:=carry+(other->>'carried')::int4multirange;
   visits:=visits+(other->>'visits')::int4multirange;
   internal_work:=internal_work+(other->>'office')::int4multirange;
   absence:=absence+(other->>'absence')::int4multirange;
   rests:=rests+(other->>'rests')::int4multirange;
   visit_rows:=visit_rows||(other->'sources');
   paid:=paid+(other->>'paidLeaveSeconds')::integer;
 end loop;
 if jsonb_array_length(proof)=1 then return d; end if;
 select count(distinct (x->>'starts',x->>'ends'))::int into n from jsonb_array_elements(visit_rows) x
 where x->>'kind'='visit' and x->>'origin'=p_day::text
   and case when x->>'state'='approved' then int4range((x->>'starts')::int,(x->>'ends')::int,'[)') && visits end;
 return d||jsonb_build_object('localEvidence',d,'pin',private.attendance_v2_month_close_hash(proof),'worked',total::text,
   'carried',carry::text,'status',case when issue is null then 'ready' else 'held' end,'reason',issue,
   'workedSeconds',private.attendance_duration(total),'visitCount',n,'visitSeconds',private.attendance_duration(visits),
   'internalSeconds',private.attendance_duration(internal_work-visits),'paidLeaveSeconds',paid,
   'supplementSeconds',private.attendance_duration(total-(visits+internal_work)));
end $$;

create or replace function private.attendance_present_day(p_org uuid,p_staff uuid,p_day date,p_detail boolean,p_employee boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 fact jsonb; card jsonb; history jsonb; evidence jsonb; lots jsonb; can_open boolean; item jsonb; previous_duty jsonb;
begin
 if p_employee and private.attendance_payee(p_org,p_staff,p_day,p_day+1) is distinct from auth.uid() then
    return jsonb_build_object('workDate',p_day,'status','excluded','reason','outside','workedSeconds',null); end if;
 fact:=private.attendance_day_input(p_org,p_staff,p_day,false);
 if fact->>'status'='excluded' then return fact-'pin'; end if;
 card:=jsonb_build_object('workDate',p_day,'pin',fact->'pin','status',fact->'status','reason',fact->'reason',
    'workedSeconds',fact->'workedSeconds','plannedSeconds',fact->'plannedSeconds','nonwork',fact->'nonwork',
    'holiday',fact#>'{rule,statutory}','holidayKind',fact#>'{rule,holidayKind}',
    'pairedDate',fact#>'{rule,pairedDate}','originalSide',fact#>'{rule,originalSide}',
    'paidLeaveSeconds',fact->'paidLeaveSeconds','fullLeave',fact->'fullLeave',
    'pending',coalesce((select jsonb_agg(e.event_id order by e.revision) from private.attendance_live_events(p_org,p_staff,p_day) e
      where e.state='pending'),'[]'));
 if not p_detail then return card; end if;
 evidence:='[]'::jsonb;
 for item in select value from jsonb_array_elements(fact->'sources') loop
    if item->>'kind'='visit' then
      can_open:=private.can_record_action_for_client(p_org,(item->>'client_id')::uuid,'view')
         and private.has_management_permission(p_org,auth.uid(),'reports');
    else
      can_open:=private.get_member_internal_work_scope(p_org,auth.uid(),'view')='all'
        or (private.get_member_internal_work_scope(p_org,auth.uid(),'view')='assigned'
            and p_staff=private.get_actor_staff_id(p_org,auth.uid()));
    end if;
    evidence:=evidence||jsonb_build_array(jsonb_build_object('kind',item->'kind','state',item->'state',
      'start',item->'starts','end',item->'ends','origin',item->'origin','continued',item->'continued',
      'continues',item->'finish','revision',left(item->>'version_pin',10),
      'breaks',private.attendance_duration((item->>'breaks')::int4multirange),
      'claim',case when can_open and not p_employee and item->>'kind'='visit' and item->>'state'='approved'
        and private.attendance_can_claim(p_org,p_staff,(item->>'source_id')::uuid)
          then private.attendance_claim_state(p_org,(item->>'source_id')::uuid) end,
      'recordId',case when can_open then item->'source_id' end,'clientId',case when can_open then item->'client_id' end));
 end loop;
 select coalesce(jsonb_agg(jsonb_build_object('id',e.event_id,'previous',e.prior_id,'kind',e.kind,'state',e.state,
    'actor',p.name,'at',e.recorded_at,'reason',e.reason,'start',e.start_second,'end',e.end_second,
    'seconds',private.attendance_duration(e.credited),'mine',e.originator=auth.uid(),
    'external',e.external_work,'continuityId',e.continuity_id,'continued',e.continuity_pin is not null or e.cross_midnight,
    'nonworkCorrection',e.nonwork_id is not null,
    'unit',e.leave_unit,'leaveId',e.leave_id,'minutes',e.charged_minutes,
    'active',not exists(select from private.attendance_work_events n where n.prior_id=e.event_id))
    order by e.revision desc),'[]') into history
 from private.attendance_work_events e left join public.profiles p on p.id=e.actor_id and p.deleted_at is null
 where (e.organization_id,e.staff_id,e.work_date)=(p_org,p_staff,p_day);
 select coalesce(jsonb_agg(to_jsonb(g) order by expires,id),'[]') into lots
    from private.attendance_leave_lots(p_org,p_staff,p_day) g;
 if not p_employee or private.attendance_payee(p_org,p_staff,p_day-1,p_day)=auth.uid() then
   previous_duty:=private.attendance_previous_duty(p_org,p_staff,p_day);
 end if;
 return card||jsonb_build_object('previousDuty',previous_duty->'eventId','previousDutyPin',previous_duty->'pin',
   'allowMidnight',fact#>>'{scope,assignmentVersion}' is not null,
   'continuationUntil',coalesce(upper((fact->>'carried')::int4multirange),0),
   'sources',evidence,'history',history,'lots',lots,
   'restSeconds',private.attendance_duration((fact->>'rests')::int4multirange),
   'interruptedBreaks',coalesce((select jsonb_agg(jsonb_build_array(lower(r),upper(r)) order by lower(r))
      from unnest((fact->>'interrupted')::int4multirange) r),'[]'),
    'visitSeconds',fact->'visitSeconds','internalSeconds',fact->'internalSeconds','supplementSeconds',fact->'supplementSeconds',
    'intervals',coalesce((select jsonb_agg(jsonb_build_array(lower(r),upper(r)) order by lower(r))
      from unnest((fact->>'worked')::int4multirange) r),'[]'),
    'plans',coalesce((select jsonb_agg(jsonb_build_array(lower(r),upper(r)) order by lower(r))
      from unnest((fact->>'planned')::int4multirange) r),'[]'));
end $$;
