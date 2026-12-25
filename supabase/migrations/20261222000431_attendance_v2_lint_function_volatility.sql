-- Strict native lint reported 22 pre-existing volatility warnings in eight
-- routines on the populated 240 schema. Correct metadata only: no body,
-- signature, ACL, data, search_path, SECURITY mode, or migration rewrite.
-- Schedule evaluation observes current authorization and display identity.
-- Its three otherwise-STABLE wrappers must inherit the VOLATILE contract.
alter function private.attendance_v2_schedule_grant(uuid,bigint,date,text,uuid,timestamptz) volatile;
alter function private.attendance_v2_schedule_reviewable(private.attendance_v2_schedule_proposals,jsonb,timestamptz) volatile;
alter function private.attendance_v2_schedule_grants(uuid,date,timestamptz) volatile;
alter function private.attendance_v2_schedule_absence_reviewable(private.attendance_v2_schedule_proposals,jsonb,timestamptz) volatile;

-- These bounded validators/projections call PostgreSQL STABLE JSON/date/
-- formatting helpers. Mark them STABLE rather than claim immutability to
-- the planner. No persistently dependent index/constraint/function was
-- present in the exact pre-change native catalogue.
alter function private.resolve_attendance_v2_ordinary_rule_items(jsonb,uuid,uuid,date,date) stable;
alter function private.attendance_v2_external_work_payload(text,jsonb) stable;
alter function private.attendance_v2_holiday_days_valid(date,date,jsonb) stable;
alter function private.attendance_v2_visit_duty_payload(text,jsonb,boolean) stable;
alter function private.attendance_v2_visit_month_day_projection(date,jsonb,jsonb,bigint,bigint) stable;
alter function private.attendance_v2_visit_payroll_seal_pin(jsonb,date,date,bigint,bigint) stable;
alter function private.attendance_v2_payroll_evidence_matches_time_frame(jsonb,jsonb,text,text) stable;
