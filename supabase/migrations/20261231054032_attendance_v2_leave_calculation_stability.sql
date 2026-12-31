-- jsonb_build_object follows PostgreSQL's STABLE conversion rules.
alter function private.attendance_v2_interval_leave_item(private.attendance_v2_statement_terms,
 jsonb,jsonb,bigint[],bigint) stable;
