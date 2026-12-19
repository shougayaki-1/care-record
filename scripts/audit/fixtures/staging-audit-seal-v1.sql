WITH selected AS MATERIALIZED (
  SELECT e.id,e.integrity_version,
   pg_catalog.jsonb_build_array('audit-inventory:2',e.id,e.event_id,e.organization_id,e.actor_id,e.action_type,e.resource_type,
    e.resource_id,e.outcome,e.request_id,e.session_id,e.reason,
    pg_catalog.to_char(e.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    e.details,e.ip_hash,e.user_agent,e.previous_hash,e.event_hash,e.integrity_version,e.chain_scope,e.chain_sequence::text,e.chain_cutover_id) AS item
  FROM public.audit_events AS e LIMIT 2049
), bounds AS MATERIALIZED (
  SELECT count(*)::integer AS n,
   coalesce(bool_and(integrity_version=1 AND item->19='null'::jsonb AND item->20='null'::jsonb AND item->21='null'::jsonb),true) AS all_v1,
   coalesce(max(pg_catalog.octet_length(item::text)),0) AS largest,
   coalesce(sum(pg_catalog.octet_length(item::text)),0)::bigint AS row_bytes
  FROM selected
), allow AS MATERIALIZED (
  SELECT n,
   current_user='supabase_read_only_user' AND NOT pg_catalog.row_security_active('public.audit_events'::regclass)
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class AS c JOIN pg_catalog.pg_namespace AS n ON n.oid=c.relnamespace WHERE n.nspname='private' AND c.relname='audit_cutover_state')
    AND all_v1 AND n<=2048 AND largest<=16384
    AND row_bytes+greatest(n-1,0)*2+2<=1560000 AS allowed
  FROM bounds
), aggregate AS MATERIALIZED (
  SELECT pg_catalog.convert_to(coalesce(pg_catalog.jsonb_agg(s.item ORDER BY s.id)::text,'[]'),'UTF8') AS payload
  FROM selected AS s CROSS JOIN allow AS a WHERE a.allowed
)
SELECT 'care_staging_audit_seal_v1'::text AS probe_version,
 CASE WHEN allowed AND pg_catalog.octet_length(payload)<=1560000 THEN 'ok' ELSE 'stop' END AS status,
 pg_catalog.to_char(pg_catalog.statement_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS source_time_utc,
 CASE WHEN allowed AND pg_catalog.octet_length(payload)<=1560000 THEN n END AS row_count,
 CASE WHEN allowed AND pg_catalog.octet_length(payload)<=1560000 THEN pg_catalog.octet_length(payload) END AS payload_bytes,
 CASE WHEN allowed AND pg_catalog.octet_length(payload)<=1560000 THEN pg_catalog.encode(pg_catalog.sha256(payload),'hex') END AS payload_sha256,
 CASE WHEN allowed AND pg_catalog.octet_length(payload)<=1560000 THEN pg_catalog.replace(pg_catalog.encode(payload,'base64'),E'\n','') END AS payload_base64
FROM allow CROSS JOIN aggregate;
