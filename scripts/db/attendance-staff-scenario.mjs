// #285. Use the dedicated #47 synthetic actor after the #282 checks.
// Exercise both serialization orders through the ordinary writers. The
// worker that starts second must re-read the committed state after waiting.
import assert from 'node:assert/strict';

export async function exerciseStaffHistory({ query, session, org, client }) {
  const login = `BEGIN; SET LOCAL ROLE authenticated;
    SELECT set_config('request.jwt.claims',
      '{"sub":"47000000-0000-4000-8000-000000000001","role":"authenticated","session_id":"issue47-session-1"}',true);`;
  for (const visit of [false, true]) {
    for (const removeFirst of [false, true]) {
      const provider = query('SELECT gen_random_uuid()');
      query(`INSERT INTO public.staffs (id,organization_id,name)
        VALUES ('${provider}','${org}','Synthetic #285');`);
      const save = visit ? `PERFORM public.save_report_versioned(
        p_organization_id=>'${org}',p_report_id=>NULL,p_client_id=>'${client}',p_shift_id=>NULL,p_segment_id=>NULL,
        p_start_at=>'2026-10-06 09:00+09',p_end_at=>'2026-10-06 10:00+09',p_status=>'pending',
        p_values=>'{"service_time":1}',p_expected_version=>0,p_idempotency_key=>gen_random_uuid(),
        p_session_id=>'issue47-session-1',p_actual_staffs=>'[{"staff_id":"${provider}"}]');`
        : `PERFORM public.save_internal_work_idempotent('${org}','${provider}',gen_random_uuid(),
          'Meeting','meeting','2026-10-06 11:00+09','2026-10-06 12:00+09',1,'');`;
      const remove = `PERFORM public.soft_delete_staff_authorized('${org}','${provider}','synthetic');`;
      const [first, second] = removeFirst ? [remove, save] : [save, remove];
      const expected = !removeFirst ? 'staff_history_requires_archive' : visit ? 'invalid_actual_staff' : 'staff_not_found';
      const firstWriter = session('ci-285-first');
      const secondWriter = session('ci-285-second');
      let pending;
      try {
        await firstWriter.execute(`${login} DO $$ BEGIN ${first} END $$;`);
        pending = secondWriter.execute(`${login} DO $$ BEGIN
          ${second} RAISE EXCEPTION 'unexpected second write';
          EXCEPTION WHEN OTHERS THEN IF SQLERRM <> '${expected}' THEN RAISE; END IF;
        END $$; COMMIT;`);
        let writeError;
        pending.catch(error => { writeError = error; });
        const deadline = Date.now() + 10_000;
        while (query(`SELECT count(*) FROM pg_stat_activity a JOIN pg_stat_activity b
          ON a.pid=ANY(pg_blocking_pids(b.pid)) WHERE a.application_name='ci-285-first'
          AND b.application_name='ci-285-second' AND b.wait_event_type='Lock';`) !== '1') {
          if (writeError) throw writeError;
          if (Date.now() > deadline) throw new Error('No provider lock wait');
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        await firstWriter.execute('COMMIT;');
        await pending;
        const records = visit ? 'public.report_actual_staffs' : 'public.internal_work_records';
        assert.equal(query(`SELECT count(*) FROM public.staffs s WHERE s.id='${provider}'
          AND s.deleted_at IS ${removeFirst ? 'NOT ' : ''}NULL
          AND (SELECT count(*) FROM ${records} WHERE staff_id=s.id)=${removeFirst ? 0 : 1};`), '1');
        console.log(`PASS #285: ${visit ? 'visit' : 'office work'} / ${removeFirst ? 'remove' : 'save'} first`);
      } finally {
        firstWriter.close();
        await pending?.catch(() => {});
        secondWriter.close();
      }
    }
  }
}
