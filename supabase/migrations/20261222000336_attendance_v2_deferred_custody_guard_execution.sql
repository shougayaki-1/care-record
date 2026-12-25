-- Deferred constraint checks execute after a SECURITY DEFINER browser
-- writer returns, with the request role active again. In isolated native
-- PostgreSQL the INVOKER guard failed 42501 at COMMIT (no row persisted);
-- the equivalent DEFINER guard accepted valid linkage and rejected invalid
-- linkage with 23514. Match the established private audit trigger pattern.
-- Do not alter existing guard bodies, timing, protected predicates or ACL.
alter function private.attendance_v2_office_source_offer_link_guard() security definer;
alter function private.attendance_v2_office_source_offer_link_guard() set search_path to '';
alter function private.attendance_v2_worker_binding_reserved_link_guard() security definer;
alter function private.attendance_v2_worker_binding_reserved_link_guard() set search_path to '';
revoke all on function private.attendance_v2_office_source_offer_link_guard(),
 private.attendance_v2_worker_binding_reserved_link_guard()
 from public,anon,authenticated,service_role,mcp_import;
