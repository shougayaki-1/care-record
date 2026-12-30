-- #306. Visibility is installed by the payroll branch. Resolve the fixed,
-- schema-qualified name only when present. An installed but unreadable
-- policy must still prevent returning the statement.
create or replace function private.attendance_v2_former_statement(
 g private.attendance_v2_identity_former_grants,p_desk uuid,p_today date
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare item record; items jsonb:='[]'::jsonb; hidden boolean;
 visibility constant regclass := to_regclass('private.attendance_v2_own_payroll_visibility');
begin
 if not exists(select from private.attendance_v2_former_desks d where d.desk_id=p_desk
  and d.grant_version=g.version and d.payroll_enabled) then return items;end if;
 for item in
  select b.period_from,b.period_until,r.released_at,p.gross_yen,p.hourly_yen,p.worked_seconds,
    private.read_attendance_v2_former_entitlement(g.organization_id,g.employer_id,g.staff_id,
      g.actor_id,r.release_id,b.result_version) as access, r.version release_version,b.version basis_version
  from private.attendance_v2_identity_sealed_basis b
  join private.attendance_v2_identity_releases r on r.sealed_basis_version=b.version
  join private.attendance_v2_ordinary_payroll_results p on p.record_id=b.record_id
   and p.close_result_version=b.result_version and p.actor_id=b.finalized_actor_id
  join private.attendance_v2_ordinary_payroll_cases c on c.case_id=p.case_id
   and (c.organization_id,c.employer_id,c.staff_id,c.period_start,c.period_end,c.close_result_version,c.rate_version)
    =(b.organization_id,b.employer_id,b.staff_id,b.period_from,b.period_until,b.result_version,p.rate_version)
  join private.attendance_v2_month_close_artifacts a on a.result_version=p.close_result_version
   and (a.organization_id,a.employer_id,a.office_id,a.worker_id,a.period_start,a.period_end_exclusive,a.mode_version)
    =(c.organization_id,c.employer_id,c.office_id,c.staff_id,c.period_start,c.period_end,c.mode_version)
  join private.attendance_v2_ordinary_payroll_releases l on l.case_id=c.case_id and l.actor_id=c.release_actor
  join private.attendance_v2_ordinary_payroll_issuances i on i.case_id=c.case_id and i.recorded_at<=r.released_at
  where (b.organization_id,b.employer_id,b.staff_id)=(g.organization_id,g.employer_id,g.staff_id)
   and r.kind='payroll-statement' and r.revoked_at is null and r.released_by<>g.actor_id
   and not exists(select from private.attendance_v2_ordinary_payroll_revisions v
    where v.previous_case_id=c.case_id or v.case_id=c.case_id)
  order by b.period_from desc,r.version desc
 loop
  if (item.access->>'grantVersion',item.access->>'releaseVersion',item.access->>'basisVersion',item.access->>'authorizationDate')
    is distinct from (g.version::text,item.release_version::text,item.basis_version::text,p_today::text)
   or p_today>=(item.access->>'untilExclusive')::date then continue;end if;
  if visibility is not null then
   execute pg_catalog.format('select exists(select from (select enabled,recorded_at from %s
     where organization_id=$1 order by version desc limit 1) v where not v.enabled or $2<=v.recorded_at)',visibility)
    into hidden using g.organization_id,item.released_at;
   if hidden is distinct from false then continue;end if;
  end if;
  items:=items||jsonb_build_array(jsonb_build_object('from',item.period_from,'through',item.period_until-1,
    'lastDay',(item.access->>'untilExclusive')::date-1,'gross',item.gross_yen,'seconds',item.worked_seconds,'rate',item.hourly_yen));
 end loop;
 return items;
end$$;
revoke all on function private.attendance_v2_former_statement(private.attendance_v2_identity_former_grants,uuid,date)
 from public,anon,authenticated,service_role,mcp_import;
