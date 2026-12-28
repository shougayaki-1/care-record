-- #573 / #292. In a 35-day verification the #210 onboarding join was
-- planned once for each historical check. Prepare the static query
-- once per backend, never cache an identity, designation or permission.
-- Keep the STABLE snapshot for each call, the original clock argument,
-- historical independent review, withdrawal and exactly-one checks.
create or replace function private.attendance_v2_office_grant_reviewer(p_org uuid,p_employer uuid,p_at timestamptz)
returns jsonb language plpgsql stable security invoker set search_path=''
set plan_cache_mode=force_generic_plan as $$
begin
  return (
    with candidate as materialized (
      select (i.draft->>'employerSignerActorId')::uuid actor_id,s.staff_id,
        private.resolve_attendance_v2_identity_person_at(p_employer,s.staff_id,(i.draft->>'employerSignerActorId')::uuid,p_at) person_pin
        from private.attendance_v2_identity_onboarding_issues o
        join private.attendance_v2_identity_onboarding_intents i on i.intent_id=o.intent_id
        join private.attendance_v2_identity_onboarding_reviews r on r.intent_id=o.intent_id
        join private.attendance_v2_identity_onboarding_sources src
          on (src.source_id,src.source_version,src.organization_id,src.draft)=(i.source_id,i.source_version,p_org,i.draft)
        join private.attendance_v2_identity_staff s on s.employer_id=p_employer and s.person_id=src.source_issuer_identity_id
        where (o.organization_id,o.employer_id)=(p_org,p_employer) and o.registered_at<=p_at
          and r.independent_basis_id=src.independent_review_basis_id
          and not exists(select 1 from private.attendance_v2_identity_onboarding_source_withdrawals w where w.source_id=src.source_id)
    )
    select pg_catalog.jsonb_build_object('actorId',actor_id,'staffId',staff_id,'identity',person_pin)
      from candidate where person_pin is not null
        and (select count(*) from candidate where person_pin is not null)=1
  );
end;
$$;
revoke all on function private.attendance_v2_office_grant_reviewer(uuid,uuid,timestamptz)
  from public,anon,authenticated,service_role,mcp_import;
