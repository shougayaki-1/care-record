-- #301. Date parsing and JSON constructors depend on PostgreSQL settings.
-- Keep the exact calculations, invoker security, ACLs and stored snapshots as-is.
alter function private.attendance_v2_multirate_exact(numeric) stable;
alter function private.attendance_v2_resolve_multirate(jsonb, jsonb, date, date) stable;
alter function private.attendance_v2_multirate_frame_lines(jsonb, jsonb, date, date) stable;
alter function private.attendance_v2_multirate_baseline_frame(jsonb, jsonb) stable;
