begin;
set search_path=public,extensions,pg_temp;
select plan(10);
select ok(exists(select 1 from pg_constraint c
 where c.conrelid='private.attendance_v2_ordinary_payroll_offers'::regclass
 and c.conname='attendance_v2_payroll_offer_correction_kind' and c.contype='c'
 and pg_get_constraintdef(c.oid) like '%issued-adjustment%' and pg_get_constraintdef(c.oid) like '%unissued-replacement%'),
 'explicit kind and prior-case constraint');
select ok(not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 cross join (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(name)
 where n.nspname='private' and p.proname in ('attendance_v2_ordinary_payroll_offer_scope_available',
  'attendance_v2_ordinary_payroll_offer_lineage','admit_attendance_v2_ordinary_payroll_correction_offer',
  'record_attendance_v2_ordinary_payroll_offer_successor') and has_function_privilege(r.name,p.oid,'EXECUTE')),
 'correction intake/lineage never a public authority');
select ok(private.attendance_v2_ordinary_payroll_offer_custody_current(null::private.attendance_v2_ordinary_payroll_cases),
 'legacy provisional/no-offer source compatibility retained');
select is(private.attendance_v2_ordinary_payroll_offer_lineage(null::private.attendance_v2_ordinary_payroll_offers),null::jsonb,
 'unknown correction lineage is held');
select is(private.record_attendance_v2_ordinary_payroll_offer_successor(null::private.attendance_v2_ordinary_payroll_offers),null::uuid,
 'missing case/offer cannot start a successor');
select throws_ok($retired$select public.start_attendance_v2_ordinary_payroll_offer(null,null)$retired$,'42883',null,'retired RPC unavailable · no ambient actor or new public correction mode switch');
select ok(pg_get_functiondef('private.attendance_v2_ordinary_payroll_offer_lineage(private.attendance_v2_ordinary_payroll_offers)'::regprocedure)
 like '%ordinary_payroll_revision_evidence%'
 and pg_get_functiondef('private.attendance_v2_ordinary_payroll_offer_lineage(private.attendance_v2_ordinary_payroll_offers)'::regprocedure)
 like '%ordinary_payroll_unissued_evidence%', 'both native lineage contracts are separately used');
select ok(pg_get_functiondef('private.record_attendance_v2_ordinary_payroll_offer_successor(private.attendance_v2_ordinary_payroll_offers)'::regprocedure)
 like '%record_attendance_v2_ordinary_payroll_case_core%'
 and pg_get_functiondef('private.record_attendance_v2_ordinary_payroll_offer_successor(private.attendance_v2_ordinary_payroll_offers)'::regprocedure)
 like '%offer_starts%ordinary_payroll_line%', 'existing protected case core, immutable link before final line');
select ok(pg_get_functiondef('private.attendance_v2_ordinary_payroll_offer_custody_current(private.attendance_v2_ordinary_payroll_cases)'::regprocedure)
 like '%previous_case_id%c.close_result_version%' and
 pg_get_functiondef('private.attendance_v2_ordinary_payroll_offer_custody_current(private.attendance_v2_ordinary_payroll_cases)'::regprocedure)
 like '%offer_withdrawals%', 'ancestral source and decreasing close version guard');
select ok(pg_get_functiondef('private.attendance_v2_ordinary_payroll_offer_custody_current(private.attendance_v2_ordinary_payroll_cases)'::regprocedure)
 like '%offer_evidence_keys k%where k.evidence_id=c.source_id%', 'legacy unlinked custody cannot reuse any globally reserved evidence ID');
select * from finish();
rollback;
