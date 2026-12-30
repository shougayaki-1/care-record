-- #291. Revisit an interrupted automatic review on the existing protected
-- reconciliation path. A pending manual case, self-first step or variation
-- in even one interval is never an instruction to approve.
create function private.attendance_v2_retry_duty_orders(p_org uuid,p_limit integer)
returns integer language plpgsql volatile security invoker set search_path='' as $$
declare item record; done integer:=0;
begin
 if p_org is null or p_limit is null or p_limit not between 1 and 20
   or current_setting('transaction_isolation')<>'read committed'
   or auth.uid() is not null or auth.jwt()->>'client_id' is not null then return 0;end if;
 for item in
  select o.order_id,s.revision
  from private.attendance_v2_duty_orders o
  join private.attendance_v2_duty_signatures d using(order_id)
  join private.attendance_v2_manual_initial_submissions s on
   (s.organization_id,s.employer_id,s.office_id,s.worker_id,s.work_date,s.mode_version,s.selection_revision,s.selection_head_version)=
   (o.organization_id,o.employer_id,o.office_id,o.worker_id,o.work_date,o.mode_version,o.selection_revision,o.selection_head_version)
  join private.attendance_v2_identity_employers e on e.employer_id=o.employer_id
  where o.organization_id=p_org and o.strategy in ('on-submit','exceptions')
   and o.recorded_at<=d.signed_at and d.signed_at<s.confirmed_by_subject_at and d.source_revision is null
   and d.actor_id<>s.actor_id and s.intervals=o.expected_intervals and o.expires_at>clock_timestamp()
   and not exists(select from private.attendance_v2_manual_initial_reviews r where r.source_revision=s.revision)
   and not exists(select from private.attendance_v2_duty_executions x where x.order_id=o.order_id)
   and private.attendance_v2_duty_signer(o,s)=d.person_id
  order by o.employer_id,o.expires_at,o.order_id limit p_limit for no key update of e skip locked
 loop
  if private.attendance_v2_apply_duty_order(item.revision,item.order_id,'job')='approved' then done:=done+1;end if;
 end loop;
 return done;
end $$;
alter function private.attendance_v2_recalc_sweep(uuid,uuid,integer) rename to attendance_v2_sweep_before_duty_retry;
create function private.attendance_v2_recalc_sweep(p_org uuid,p_after uuid,p_size integer)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
begin
 perform private.attendance_v2_retry_duty_orders(p_org,p_size);
 return private.attendance_v2_sweep_before_duty_retry(p_org,p_after,p_size);
end $$;
revoke all on function private.attendance_v2_retry_duty_orders(uuid,integer),
 private.attendance_v2_sweep_before_duty_retry(uuid,uuid,integer),private.attendance_v2_recalc_sweep(uuid,uuid,integer)
 from public,anon,authenticated,service_role,mcp_import;
