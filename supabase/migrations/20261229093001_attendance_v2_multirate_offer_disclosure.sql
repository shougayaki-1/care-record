-- #301/#510: scope-bound disclosure before stage approval. Preserve the
-- applied 54002 migration and its immutable calculation/approval tables.
-- Operation-specific value grants do not imply permission to see calculated
-- wages. The already deployed #402 context proves separate payroll and time
-- read grants. This is mandatory for the offer display and both actions.
create function private.attendance_v2_multirate_offer_scope_matches(o private.attendance_v2_multirate_offers,ctx jsonb)
returns boolean language sql stable security invoker set search_path='' as $$
 select o.offer_id is not null and ctx is not null and
 (ctx->>'caseId',ctx->>'employerId',ctx->>'officeId',ctx->>'staffId',ctx->>'contractId',
 ctx->>'bindingVersion',ctx->>'payrollVersion',ctx->'periodStart',ctx->'periodEndExclusive',ctx->>'sealVersion') is not distinct from
 (o.close_case_id::text,o.employer_id::text,o.office_id::text,o.staff_id::text,o.contract_id::text,
 o.binding_version::text,o.payroll_version::text,to_jsonb(o.period_from),to_jsonb(o.period_until),o.close_version::text)
$$;
revoke all on function private.attendance_v2_multirate_offer_scope_matches(private.attendance_v2_multirate_offers,jsonb) from public,anon,authenticated,service_role,mcp_import;

create function private.attendance_v2_multirate_offer_view_context(p_org uuid,p_offer uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_multirate_offers%rowtype; ctx jsonb; t timestamptz;
begin
 if p_org is null or p_offer is null or auth.uid() is null or auth.role() is distinct from 'authenticated'
 or auth.jwt()->>'client_id' is not null or current_setting('transaction_isolation')<>'read committed' then return null;end if;
 select * into strict o from private.attendance_v2_multirate_offers x where (x.organization_id,x.offer_id)=(p_org,p_offer)
 and auth.uid() in(x.proposer_actor,x.confirmer_actor);
 ctx:=private.attendance_v2_ordinary_payroll_candidate_context(p_org,o.close_case_id);
 if private.attendance_v2_multirate_offer_scope_matches(o,ctx) is distinct from true
 or not exists(select 1 from private.attendance_v2_office_controls c where (c.organization_id,c.mode,c.state_version)=(p_org,'formal',o.mode_version))
 or not exists(select 1 from private.attendance_v2_month_close_artifacts a where (a.organization_id,a.case_id,a.result_version,a.mode_version)=(p_org,o.close_case_id,o.close_version,o.mode_version)) then return null;end if;
 t:=clock_timestamp();
 if ctx->>'expiresAt' is null or t>=(ctx->>'expiresAt')::timestamptz or t>=o.expires_at
 or private.attendance_v2_privilege_session_at(t) is distinct from true then return null;end if;
 return ctx;
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end $$;
revoke all on function private.attendance_v2_multirate_offer_view_context(uuid,uuid) from public,anon,authenticated,service_role,mcp_import;

-- Assigned tasks remain discoverable as existing metadata-only cards. A
-- missing separate view authority yields no amount, pin, or actionable offer.
create or replace function public.read_attendance_v2_multirate_offer(p_organization_id uuid,p_offer_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v jsonb; view_ctx jsonb; deadline timestamptz;
begin
 if p_organization_id is null or p_offer_id is null then return '{"status":"denied"}'::jsonb;end if;
 -- Gate before evaluating monetary stage; missing authority has one generic
 -- amount-free state, whether the case exists or not.
 view_ctx:=private.attendance_v2_multirate_offer_view_context(p_organization_id,p_offer_id);
 if view_ctx is null then return '{"status":"held"}'::jsonb;end if;
 v:=private.attendance_v2_multirate_stage(p_organization_id,p_offer_id);
 if v is null then return '{"status":"denied"}'::jsonb;end if;
 if v->>'expiresAt' is null or view_ctx->>'expiresAt' is null or v->>'basisPin' is null then return '{"status":"held"}'::jsonb;end if;
 deadline:=least((v->>'expiresAt')::timestamptz,(view_ctx->>'expiresAt')::timestamptz);
 if deadline is null or private.attendance_v2_multirate_stage(p_organization_id,p_offer_id) is distinct from v
 or private.attendance_v2_multirate_offer_view_context(p_organization_id,p_offer_id) is distinct from view_ctx
 or clock_timestamp()>=deadline then return '{"status":"held"}'::jsonb;end if;
 -- Keep the response shape, but bind the server-only action snapshot to
 -- the separately authorized view, not just the unchanged money/evidence.
 return jsonb_set(jsonb_set(v,'{expiresAt}',to_jsonb(deadline)),'{basisPin}',
 to_jsonb(private.attendance_v2_month_close_hash(jsonb_build_array(v->'basisPin',view_ctx))));
exception when data_exception or serialization_failure or deadlock_detected then return '{"status":"denied"}'::jsonb;
end $$;

create or replace function public.confirm_attendance_v2_multirate_stage(p_organization_id uuid,p_offer_id uuid,p_action_id uuid,p_stage text,p_reauth_token text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare o private.attendance_v2_multirate_offers%rowtype;v jsonb;t timestamptz;g private.attendance_v2_privilege_events%rowtype;h private.attendance_v2_privilege_events%rowtype;basis jsonb;view_ctx jsonb;
begin
 view_ctx:=private.attendance_v2_multirate_offer_view_context(p_organization_id,p_offer_id);
 if view_ctx is null then return '{"status":"held"}'::jsonb;end if;
 v:=private.attendance_v2_multirate_stage(p_organization_id,p_offer_id);if v is null or (v->>'stage',v->>'actionId') is distinct from (p_stage,p_action_id::text) then return '{"status":"held"}'::jsonb;end if;
 select * into strict o from private.attendance_v2_multirate_offers where (organization_id,offer_id)=(p_organization_id,p_offer_id);
 -- Employer lock serializes approval/replacement/withdrawal (stage reader
 -- deliberately takes share, avoid upgrading contested lock in a writer).
 -- Bound proofs consume only inside the same atomic transaction.
 if private.consume_attendance_v2_bound_reauth('attendance_v2_privilege_decision',p_organization_id,p_offer_id,null,p_action_id,p_reauth_token) is distinct from true then return '{"status":"held"}'::jsonb;end if;
 if private.attendance_v2_multirate_stage(p_organization_id,p_offer_id) is distinct from v
 or private.attendance_v2_multirate_offer_view_context(p_organization_id,p_offer_id) is distinct from view_ctx then raise check_violation;end if;
 t:=clock_timestamp();if p_stage='propose' then insert into private.attendance_v2_multirate_proposals values(o.offer_id,o.proposer_actor,o.proposer_person,o.proposer_grant,t);
 elsif p_stage='confirm' then insert into private.attendance_v2_multirate_confirmations values(o.offer_id,o.confirmer_actor,o.confirmer_person,o.confirmer_grant,t);
 else raise check_violation;end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
 values(p_organization_id,auth.uid(),'attendance_v2.multirate.'||p_stage,'attendance_v2_multirate',p_offer_id::text,auth.jwt()->>'session_id',p_action_id::text,'success',jsonb_build_object('verificationOnly',true,'modeVersion',o.mode_version));
 t:=clock_timestamp();basis:=private.attendance_v2_multirate_basis(o,t);g:=private.attendance_v2_multirate_grant(o,o.proposer_grant,'payroll-ordinary-value-propose',t);h:=private.attendance_v2_multirate_grant(o,o.confirmer_grant,'payroll-ordinary-value-confirm',t);
 if private.attendance_v2_multirate_offer_view_context(p_organization_id,p_offer_id) is distinct from view_ctx then raise check_violation;end if;
 t:=clock_timestamp();
 if t>=(view_ctx->>'expiresAt')::timestamptz or (private.attendance_v2_privilege_current_event(o.proposer_grant,t)).version is distinct from o.proposer_grant or (private.attendance_v2_privilege_current_event(o.confirmer_grant,t)).version is distinct from o.confirmer_grant or t>=o.expires_at or private.attendance_v2_privilege_session_at(t) is distinct from true or basis is null or private.attendance_v2_month_close_hash(basis) is distinct from o.basis_pin
 or (g.holder_actor_id,g.holder_person_id,h.holder_actor_id,h.holder_person_id) is distinct from (o.proposer_actor,o.proposer_person,o.confirmer_actor,o.confirmer_person) then raise check_violation;end if;
 return jsonb_build_object('status',case p_stage when 'propose' then 'proposed' else 'confirmed' end);
exception when data_exception or no_data_found or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end $$;
