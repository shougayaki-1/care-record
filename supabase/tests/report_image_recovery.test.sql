BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
-- Resolve assertion helpers while exercising the dedicated role. Both grants
-- are test-only and disappear with the transaction rollback.
GRANT USAGE ON SCHEMA extensions TO care_report_image_verifier;
GRANT care_report_image_verifier TO postgres;
SET search_path TO public, extensions;
SELECT no_plan();
INSERT INTO auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at) VALUES
 ('e2730000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','fixture-273-0@example.invalid','local synthetic',now(),now(),now()),
 ('e2730000-0000-4000-8000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','fixture-273-1@example.invalid','local synthetic',now(),now(),now()),
 ('e2730000-0000-4000-8000-000000000003','00000000-0000-0000-0000-000000000000','authenticated','authenticated','fixture-273-2@example.invalid','local synthetic',now(),now(),now()),
 ('e2730000-0000-4000-8000-000000000004','00000000-0000-0000-0000-000000000000','authenticated','authenticated','fixture-273-3@example.invalid','local synthetic',now(),now(),now());
INSERT INTO auth.sessions(id,user_id,created_at,updated_at,not_after) VALUES
 ('e2730000-0000-4000-8000-000000000005','e2730000-0000-4000-8000-000000000001',now(),now(),now()+interval '1 hour'),
 ('e2730000-0000-4000-8000-000000000010','e2730000-0000-4000-8000-000000000001',now(),now(),now()+interval '1 hour'),
 ('e2730000-0000-4000-8000-000000000011','e2730000-0000-4000-8000-000000000004',now(),now(),now()+interval '1 hour'),
 ('e2730000-0000-4000-8000-000000000006','e2730000-0000-4000-8000-000000000002',now(),now(),now()+interval '1 hour'),
 ('e2730000-0000-4000-8000-000000000007','e2730000-0000-4000-8000-000000000003',now(),now(),now()+interval '1 hour'),
 ('e2730000-0000-4000-8000-000000000008','e2730000-0000-4000-8000-000000000003',now(),now(),now()+interval '1 hour'),
 ('e2730000-0000-4000-8000-000000000009','e2730000-0000-4000-8000-000000000003',now(),now(),now()+interval '1 hour');
INSERT INTO public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at) VALUES
 ('fixture-recovery-0','e2730000-0000-4000-8000-000000000005','e2730000-0000-4000-8000-000000000001',now(),now()+interval '1 hour'),
 ('fixture-recovery-1','e2730000-0000-4000-8000-000000000010','e2730000-0000-4000-8000-000000000001',now(),now()+interval '1 hour'),
 ('fixture-recovery-2','e2730000-0000-4000-8000-000000000011','e2730000-0000-4000-8000-000000000004',now(),now()+interval '1 hour');
INSERT INTO public.organizations(id,name) VALUES ('e2730000-0000-4000-8000-000000000012','Synthetic 273'),('e2730000-0000-4000-8000-000000000013','Synthetic 273 other');
INSERT INTO public.organization_members(organization_id,user_id,role) VALUES ('e2730000-0000-4000-8000-000000000012','e2730000-0000-4000-8000-000000000001','owner'),('e2730000-0000-4000-8000-000000000013','e2730000-0000-4000-8000-000000000004','owner');
INSERT INTO public.clients(id,organization_id,name) VALUES ('e2730000-0000-4000-8000-000000000014','e2730000-0000-4000-8000-000000000012','Synthetic client');
INSERT INTO public.reports(id,client_id,helper_id) VALUES ('e2730000-0000-4000-8000-000000000015','e2730000-0000-4000-8000-000000000014','e2730000-0000-4000-8000-000000000001'),('e2730000-0000-4000-8000-000000000016','e2730000-0000-4000-8000-000000000014','e2730000-0000-4000-8000-000000000001');
INSERT INTO private.report_image_machine_accounts(user_id,purpose,enabled) VALUES ('e2730000-0000-4000-8000-000000000002','writer',true),('e2730000-0000-4000-8000-000000000003','verifier',true);
UPDATE private.report_image_machine_config SET active=true WHERE singleton;
SELECT is((SELECT recovery_active FROM private.report_image_machine_config WHERE singleton),false,'recovery defaults off even when writer is active');
SELECT ok(NOT has_function_privilege('authenticated','public.read_report_image_machine_recovery_intent()','EXECUTE'),'intent is not readable by ordinary authenticated role');
SELECT ok(NOT has_function_privilege('care_report_image_writer','public.attest_report_image_machine_recovery(uuid,text,integer)','EXECUTE'),'writer cannot attest recovery');
SELECT ok(NOT has_table_privilege('care_report_image_verifier','storage.objects','INSERT,UPDATE,DELETE'),'verifier has no Storage write grant');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','e2730000-0000-4000-8000-000000000001','role','authenticated','session_id','e2730000-0000-4000-8000-000000000005')::text,true);
SELECT is(public.get_report_image_machine_attempt('e2730000-0000-4000-8000-000000000012','e2730000-0000-4000-8000-000000000015','e2730000-0000-4000-8000-000000000017'),'unverified','disabled status is non-disclosing');
SELECT throws_ok($$SELECT public.reserve_report_image_machine_attempt('e2730000-0000-4000-8000-000000000012','e2730000-0000-4000-8000-000000000015','e2730000-0000-4000-8000-000000000017')$$,'P0001','access_denied','correlated reservation is disabled while old writer is active');
SELECT ok(public.reserve_report_image_machine('e2730000-0000-4000-8000-000000000012','e2730000-0000-4000-8000-000000000016') IS NOT NULL,'ordinary writer reservation stays available');
RESET ROLE;
UPDATE private.report_image_machine_config SET recovery_active=true WHERE singleton;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','e2730000-0000-4000-8000-000000000001','role','authenticated','session_id','e2730000-0000-4000-8000-000000000005')::text,true);
SELECT set_config('test.image_recovery_reservation',public.reserve_report_image_machine_attempt('e2730000-0000-4000-8000-000000000012','e2730000-0000-4000-8000-000000000015','e2730000-0000-4000-8000-000000000017')::text,true);
SELECT ok(current_setting('test.image_recovery_reservation')::uuid IS NOT NULL,'one correlated reservation can be created');
SELECT is(public.reserve_report_image_machine_attempt('e2730000-0000-4000-8000-000000000012','e2730000-0000-4000-8000-000000000015','e2730000-0000-4000-8000-000000000017'),NULL::uuid,'duplicate correlation ID cannot create a second reservation');
RESET ROLE;
UPDATE private.report_image_machine_config SET recovery_active=false WHERE singleton;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','e2730000-0000-4000-8000-000000000001','role','authenticated','session_id','e2730000-0000-4000-8000-000000000005')::text,true);
SELECT throws_ok($$SELECT public.claim_report_image_machine(current_setting('test.image_recovery_reservation')::uuid,'e2730000-0000-4000-8000-000000000012','e2730000-0000-4000-8000-000000000015','e2730000-0000-4000-8000-000000000006','e2730000-0000-4000-8000-000000000007',repeat('a',64),33)$$,'23514','report_image_recovery_disabled','off switch cannot create a new correlated writer grant after reserve');
RESET ROLE;
UPDATE private.report_image_machine_config SET recovery_active=true WHERE singleton;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','e2730000-0000-4000-8000-000000000001','role','authenticated','session_id','e2730000-0000-4000-8000-000000000005')::text,true);
SELECT is(public.claim_report_image_machine(current_setting('test.image_recovery_reservation')::uuid,'e2730000-0000-4000-8000-000000000012','e2730000-0000-4000-8000-000000000015','e2730000-0000-4000-8000-000000000006','e2730000-0000-4000-8000-000000000007',repeat('a',64),33),true,'normal first writer claim succeeds once');
SELECT is(public.begin_report_image_machine_recovery('e2730000-0000-4000-8000-000000000012','e2730000-0000-4000-8000-000000000015','e2730000-0000-4000-8000-000000000017','e2730000-0000-4000-8000-000000000008'),false,'cannot start rescue during original writer lease');
SELECT is(public.get_report_image_machine_attempt('e2730000-0000-4000-8000-000000000012','e2730000-0000-4000-8000-000000000015','e2730000-0000-4000-8000-000000000017'),'waiting','original attempt still active');
RESET ROLE;
UPDATE private.report_image_machine_grants SET expires_at=clock_timestamp()-interval '1 second' WHERE reservation_id=current_setting('test.image_recovery_reservation')::uuid;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','e2730000-0000-4000-8000-000000000001','role','authenticated','session_id','e2730000-0000-4000-8000-000000000005')::text,true);
SELECT is(public.get_report_image_machine_attempt('e2730000-0000-4000-8000-000000000012','e2730000-0000-4000-8000-000000000015','e2730000-0000-4000-8000-000000000017'),'recoverable','expired writer lease may be reverified inside reservation window');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','e2730000-0000-4000-8000-000000000004','role','authenticated','session_id','e2730000-0000-4000-8000-000000000011')::text,true);
SELECT is(public.get_report_image_machine_attempt('e2730000-0000-4000-8000-000000000012','e2730000-0000-4000-8000-000000000015','e2730000-0000-4000-8000-000000000017'),'unverified','a different signed-in account cannot inspect the attempt');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','e2730000-0000-4000-8000-000000000001','role','authenticated','session_id','e2730000-0000-4000-8000-000000000010')::text,true);
SELECT is(public.begin_report_image_machine_recovery('e2730000-0000-4000-8000-000000000012','e2730000-0000-4000-8000-000000000015','e2730000-0000-4000-8000-000000000017','e2730000-0000-4000-8000-000000000008'),false,'same account in a fresh login cannot take over old reserved image');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','e2730000-0000-4000-8000-000000000001','role','authenticated','session_id','e2730000-0000-4000-8000-000000000005')::text,true);
SELECT is(public.begin_report_image_machine_recovery('e2730000-0000-4000-8000-000000000012','e2730000-0000-4000-8000-000000000015','e2730000-0000-4000-8000-000000000017','e2730000-0000-4000-8000-000000000008'),true,'original live session can open one verifier-only lease');
SELECT is(public.begin_report_image_machine_recovery('e2730000-0000-4000-8000-000000000012','e2730000-0000-4000-8000-000000000015','e2730000-0000-4000-8000-000000000017','e2730000-0000-4000-8000-000000000009'),false,'cannot renew or switch a one-time verifier lease');
SELECT is(public.finalize_report_image_machine_recovery('e2730000-0000-4000-8000-000000000012','e2730000-0000-4000-8000-000000000015','e2730000-0000-4000-8000-000000000017'),NULL::uuid,'cannot publish before verified evidence');
RESET ROLE;
SELECT ok((SELECT expires_at<clock_timestamp() AND writer_session='e2730000-0000-4000-8000-000000000006' AND verifier_session='e2730000-0000-4000-8000-000000000007' FROM private.report_image_machine_grants WHERE reservation_id=current_setting('test.image_recovery_reservation')::uuid),'original expiry and binding were not changed');
SELECT is((SELECT count(*) FROM private.report_image_machine_used_sessions WHERE session_id='e2730000-0000-4000-8000-000000000009'),0::bigint,'rejected competing lease does not consume a session');
SET LOCAL ROLE care_report_image_verifier;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','e2730000-0000-4000-8000-000000000003','role','care_report_image_verifier','session_id','e2730000-0000-4000-8000-000000000007')::text,true);
SELECT is(public.read_report_image_machine_recovery_intent(),NULL::jsonb,'original verifier is not a recovery verifier');
SET LOCAL ROLE care_report_image_verifier;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','e2730000-0000-4000-8000-000000000003','role','care_report_image_verifier','session_id','e2730000-0000-4000-8000-000000000008')::text,true);
SELECT is(public.read_report_image_machine_recovery_intent()->>'reservationId',current_setting('test.image_recovery_reservation')::uuid::text,'only new verifier receives the scoped intent');
SELECT is(public.attest_report_image_machine_recovery(current_setting('test.image_recovery_reservation')::uuid,repeat('a',64),33),false,'no attestation for a missing Storage object');
RESET ROLE;
INSERT INTO storage.objects(bucket_id,name,metadata) VALUES ('report-images','e2730000-0000-4000-8000-000000000012/e2730000-0000-4000-8000-000000000015/'||current_setting('test.image_recovery_reservation')::uuid::text||'.webp','{"size":33,"mimetype":"image/webp"}');
SELECT is(private.report_image_machine_is_visible('e2730000-0000-4000-8000-000000000012/e2730000-0000-4000-8000-000000000015/'||current_setting('test.image_recovery_reservation')::uuid::text||'.webp'),false,'unconfirmed bytes stay private');
SET LOCAL ROLE care_report_image_verifier;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','e2730000-0000-4000-8000-000000000003','role','care_report_image_verifier','session_id','e2730000-0000-4000-8000-000000000008')::text,true);
SELECT is(public.attest_report_image_machine_recovery(current_setting('test.image_recovery_reservation')::uuid,repeat('b',64),33),false,'mismatched digest cannot attest');
SELECT is(public.attest_report_image_machine_recovery(current_setting('test.image_recovery_reservation')::uuid,repeat('a',64),33),true,'matching normalized fixture attestation succeeds');
SELECT is(public.read_report_image_machine_recovery_intent(),NULL::jsonb,'once attested, the verifier can no longer get the intent');
RESET ROLE;
UPDATE public.user_session_activity SET revoked_at=clock_timestamp() WHERE auth_session_id='e2730000-0000-4000-8000-000000000005';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','e2730000-0000-4000-8000-000000000001','role','authenticated','session_id','e2730000-0000-4000-8000-000000000005')::text,true);
SELECT is(public.finalize_report_image_machine_recovery('e2730000-0000-4000-8000-000000000012','e2730000-0000-4000-8000-000000000015','e2730000-0000-4000-8000-000000000017'),NULL::uuid,'revocation after readback prevents finalization');
RESET ROLE;
UPDATE public.user_session_activity SET revoked_at=NULL WHERE auth_session_id='e2730000-0000-4000-8000-000000000005';
UPDATE public.report_image_upload_events SET created_at=clock_timestamp()-interval '11 minutes' WHERE reservation_id=current_setting('test.image_recovery_reservation')::uuid;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','e2730000-0000-4000-8000-000000000001','role','authenticated','session_id','e2730000-0000-4000-8000-000000000005')::text,true);
SELECT is(public.finalize_report_image_machine_recovery('e2730000-0000-4000-8000-000000000012','e2730000-0000-4000-8000-000000000015','e2730000-0000-4000-8000-000000000017'),NULL::uuid,'no recovery after the original ten-minute window');
RESET ROLE;
UPDATE public.report_image_upload_events SET created_at=clock_timestamp()-interval '2 minutes' WHERE reservation_id=current_setting('test.image_recovery_reservation')::uuid;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','e2730000-0000-4000-8000-000000000001','role','authenticated','session_id','e2730000-0000-4000-8000-000000000005')::text,true);
SELECT is(public.get_report_image_machine_attempt('e2730000-0000-4000-8000-000000000012','e2730000-0000-4000-8000-000000000015','e2730000-0000-4000-8000-000000000017'),'attested','rechecking an attested attempt does not require a new lease');
SELECT set_config('test.image_recovery_result',public.finalize_report_image_machine_recovery('e2730000-0000-4000-8000-000000000012','e2730000-0000-4000-8000-000000000015','e2730000-0000-4000-8000-000000000017')::text,true);
SELECT ok(current_setting('test.image_recovery_result')::uuid IS NOT NULL,'atomic lifecycle returned an image');
SELECT is(public.finalize_report_image_machine_recovery('e2730000-0000-4000-8000-000000000012','e2730000-0000-4000-8000-000000000015','e2730000-0000-4000-8000-000000000017'),current_setting('test.image_recovery_result')::uuid,'finalization replay returns the same reference');
SELECT is(public.get_report_image_machine_attempt('e2730000-0000-4000-8000-000000000012','e2730000-0000-4000-8000-000000000015','e2730000-0000-4000-8000-000000000017'),'published','published status is bounded');
RESET ROLE;
SELECT is((SELECT count(*) FROM public.report_images WHERE report_id='e2730000-0000-4000-8000-000000000015'),1::bigint,'one image reference');
SELECT is((SELECT count(*) FROM public.report_image_upload_events WHERE report_id='e2730000-0000-4000-8000-000000000015' AND completed_at IS NOT NULL),1::bigint,'one completion');
SELECT is((SELECT count(*) FROM public.audit_events WHERE resource_id='e2730000-0000-4000-8000-000000000015' AND action_type='report_image.upload' AND outcome='success'),1::bigint,'one success audit');
SELECT is(private.report_image_machine_is_visible('e2730000-0000-4000-8000-000000000012/e2730000-0000-4000-8000-000000000015/'||current_setting('test.image_recovery_reservation')::uuid::text||'.webp'),true,'only the published reference unlocks visibility');
SELECT * FROM finish();
ROLLBACK;
