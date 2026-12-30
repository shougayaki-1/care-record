-- #286. Resolve only fixed, qualified, exact signatures. A provider can
-- legitimately be absent in a deployment without its corresponding module.
create or replace function private.attendance_v2_connector_read(p private.attendance_v2_mcp_permits)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare response jsonb; provider text;
begin
 provider := case p.purpose
   when 'own-payroll' then 'attendance_v2_connector_gross'
   when 'rate-proposal' then 'attendance_v2_connector_rate'
   when 'aggregate' then 'attendance_v2_connector_total'
   when 'leave-plan' then 'attendance_v2_connector_leave'
   when 'shift-alternative' then 'attendance_v2_connector_alternative'
 end;
 if provider is null or pg_catalog.to_regprocedure(pg_catalog.format(
    'private.%I(uuid,uuid,uuid,bigint,bigint)',provider)) is null
 then return null; end if;
 execute pg_catalog.format('select private.%I($1,$2,$3,$4,$5)',provider) into response
   using p.organization_id,p.actor_id,p.resource_id,p.mode_version,p.grant_version;
 return response;
exception when undefined_function or no_data_found or too_many_rows then return null;
end$$;
revoke all on function private.attendance_v2_connector_read(private.attendance_v2_mcp_permits)
 from public,anon,authenticated,service_role,mcp_import;
