-- Synthetic data only. Run in an authorized disposable local Supabase after migrations.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path TO public, extensions;
SELECT no_plan();

INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
SELECT ('47000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'issue47-' || n || '@example.invalid', 'x', now(), now(), now() FROM generate_series(1,3) n;
INSERT INTO public.profiles (id, name)
SELECT ('47000000-0000-4000-8000-00000000000' || n)::uuid, 'Synthetic actor ' || n FROM generate_series(1,3) n ON CONFLICT (id) DO NOTHING;
INSERT INTO public.organizations (id, name) VALUES
 ('47000000-0000-4000-8000-000000000011', 'Synthetic org A'),
 ('47000000-0000-4000-8000-000000000012', 'Synthetic org B');
INSERT INTO public.organization_members (organization_id, user_id, role) VALUES
 ('47000000-0000-4000-8000-000000000011', '47000000-0000-4000-8000-000000000001', 'owner'),
 ('47000000-0000-4000-8000-000000000012', '47000000-0000-4000-8000-000000000001', 'owner'),
 ('47000000-0000-4000-8000-000000000011', '47000000-0000-4000-8000-000000000002', 'owner'),
 ('47000000-0000-4000-8000-000000000011', '47000000-0000-4000-8000-000000000003', 'member');
INSERT INTO public.staffs (id, organization_id, user_id, name) VALUES
 ('47000000-0000-4000-8000-000000000021', '47000000-0000-4000-8000-000000000011', '47000000-0000-4000-8000-000000000001', 'Synthetic staff A'),
 ('47000000-0000-4000-8000-000000000022', '47000000-0000-4000-8000-000000000012', '47000000-0000-4000-8000-000000000001', 'Synthetic staff B'),
 ('47000000-0000-4000-8000-000000000023', '47000000-0000-4000-8000-000000000011', '47000000-0000-4000-8000-000000000003', 'Synthetic assigned staff');
INSERT INTO public.user_session_activity (session_hash, auth_session_id, user_id, last_activity, absolute_expires_at)
SELECT 'issue47-hash-' || n, 'issue47-session-' || n, ('47000000-0000-4000-8000-00000000000' || n)::uuid, now(), now() + interval '1 hour' FROM generate_series(1,3) n;

CREATE FUNCTION pg_temp.save_work(
 p_org uuid DEFAULT '47000000-0000-4000-8000-000000000011',
 p_staff uuid DEFAULT '47000000-0000-4000-8000-000000000021',
 p_key uuid DEFAULT '47000000-0000-4000-8000-000000000041',
 p_title text DEFAULT 'Meeting', p_hours numeric DEFAULT 1
) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.save_internal_work_idempotent(p_org, p_staff, p_key, p_title, 'meeting',
 '2026-10-04 01:00:00+00', '2026-10-04 02:00:00+00', p_hours, '')
$$;
GRANT EXECUTE ON FUNCTION pg_temp.save_work(uuid, uuid, uuid, text, numeric) TO authenticated;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"47000000-0000-4000-8000-000000000001","role":"authenticated","session_id":"issue47-session-1"}', true);
CREATE TEMP TABLE first_result AS SELECT pg_temp.save_work() AS result;
SELECT is((SELECT result->>'replayed' FROM first_result), 'false', 'first save creates');
-- Ignore the first response, then retry the actual RPC, as after response loss.
SELECT is(pg_temp.save_work()->>'id', (SELECT result->>'id' FROM first_result), 'lost response retry returns original ID');
reset role;
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 where has_function_privilege(r,'private.attendance_v2_internal_day(uuid,uuid,date,timestamptz)','EXECUTE')), 'no direct internal access');
create function pg_temp.observed(p_org uuid default '47000000-0000-4000-8000-000000000011') returns jsonb language sql as $$
 select private.attendance_v2_internal_day(p_org,'47000000-0000-4000-8000-000000000021','2026-10-04',clock_timestamp())
$$;
select is(pg_temp.observed()->'intervals','[{"startSecond":36000,"endSecond":39600,"declaredSeconds":3600}]'::jsonb,'one JST interval after retry');
select is(pg_temp.observed('47000000-0000-4000-8000-000000000012'),'{}'::jsonb,'different organization');
select is(private.attendance_v2_internal_day('47000000-0000-4000-8000-000000000011','47000000-0000-4000-8000-000000000023','2026-10-04',clock_timestamp()),'{}'::jsonb,'different worker');
create function pg_temp.matches(p_payload jsonb) returns boolean language sql as $$
 select private.attendance_v2_visit_duty_eligible(p_payload,jsonb_build_object('status','observed','internal',pg_temp.observed()->'intervals','intervals','[]'::jsonb))
$$;
select is(pg_temp.matches('{"complete":true,"kind":"no-work","intervals":[]}'),false,'no zero when internal work exists');
select is(pg_temp.matches('{"complete":true,"kind":"work","intervals":[{"kind":"work","category":"internal","startSecond":36000,"endSecond":39600}]}'),true,'explicit work is eligible for independent review');
create temp table before_change as select pg_temp.observed()->>'version' v;
update public.internal_work_records set work_hours=0.5 where id=(select (result->>'id')::uuid from first_result);
select isnt(pg_temp.observed()->>'version',(select v from before_change),'quantity-only correction changes source version');
select is(pg_temp.matches('{"complete":true,"kind":"work","intervals":[{"kind":"work","category":"internal","startSecond":36000,"endSecond":39600}]}'),false,'mismatch is not silently rounded');
-- 0.17 hours is the native rounded representation of 10 minutes.
update public.internal_work_records set work_hours=0.17,end_at=start_at+interval '10 minutes' where id=(select (result->>'id')::uuid from first_result);
select is(pg_temp.matches('{"complete":true,"kind":"work","intervals":[{"kind":"work","category":"internal","startSecond":36000,"endSecond":36600}]}'),true,'ten minute source uses native quantity precision');
select is(pg_temp.matches('{"complete":true,"kind":"work","intervals":[{"kind":"work","category":"internal","startSecond":36000,"endSecond":36540}]}'),false,'actual one minute discrepancy still holds');
select * from finish();
rollback;
