import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { generateUser, setupNewOrg } from './helpers';
import { localAttendanceFixture } from './localAttendanceFixture';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用の勤怠V2試験のみ');

test('集計の本人別許可・同版取得・差分抑制・取得直前の失効', async ({ page }) => {
  test.slow();
  const owner = generateUser();
  await setupNewOrg(page, owner);
  // Use the same signed employer and close fixtures as pgTAP. Bind the
  // intended recipient only to the fresh browser account, with new IDs per run.
  const source = readFileSync('supabase/tests/attendance_v2_group_totals.test.sql', 'utf8');
  const start = source.indexOf('create function pg_temp.vday');
  const end = source.indexOf('-- Real close heads');
  expect(start > 0 && end > start).toBe(true);
  const checks = source.slice(start, end);
  const seed = (checks.slice(0, checks.indexOf('select is((select pg_catalog.count(*)')) +
    checks.slice(checks.indexOf('insert into auth.users'))
      .replace(/insert into public.organizations[^;]+;/, '')
      .replace('now(),now() from pg_catalog.generate_series(11,15) i;', 'now(),now() from pg_catalog.generate_series(12,15) i;')
      .replace(/select lives_ok\(\$\$(select pg_temp.vchange[^$]+)\$\$[^;]+;/, '$1;')
      .replace(",'member' from generate_series(11,15)", ",'member' from generate_series(12,15)"))
      .replaceAll('fixture-510-', 'fixture-' + owner.orgName.slice(4) + '-');
  const ids = localAttendanceFixture(owner.orgName, `
    create temp table test_keys as select i,gen_random_uuid() id from generate_series(1,1600) i;
    update test_keys set id=:'office' where i=1;
    update test_keys set id=:'operator' where i=11;
    create function pg_temp.vi(n integer) returns uuid language sql stable as
      $$select id from test_keys where i=n$$;
    ${seed}
    select private.attendance_v2_prepare_total(grant_version,kind)
      from private.attendance_v2_total_authorities cross join (values('cache'),('export')) a(kind)
      where channel='job' and release_id=pg_temp.vi(600);
    select pg_temp.vi(600),pg_temp.vi(601);`);
  const [current, changed] = ids!.split('|');
  expect(current).toMatch(/^[a-f0-9-]{36}$/);
  await page.goto('/app/attendance-v2');
  await page.getByRole('link', { name: '公開された労働時間の集計を照会' }).click();
  const key = page.getByLabel('集計ID', { exact: true });
  await key.fill(current);
  await page.getByRole('button', { name: '集計を照会' }).click();
  await expect(page.getByText(/確定実働.*21時間/)).toBeVisible();
  await page.getByRole('button', { name: '作成済みの集計を確認' }).click();
  await expect(page.getByText(/確定実働.*21時間/)).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'CSVを取得' }).click();
  const stream = await (await download).createReadStream();
  let csv = '';
  for await (const bytes of stream) csv += bytes.toString();
  expect(csv).toBe('total_seconds\r\n75600\r\n');
  const api = (release: string) => page.request.post('/api/attendance-v2/group-total', { data: { release, operation: 'api' } });
  expect(await (await api(current)).json()).toEqual({ totalSeconds: 75600 });
  expect(await (await api(changed)).json()).toEqual({ state: 'unavailable' });
  localAttendanceFixture(owner.orgName, `insert into private.attendance_v2_total_stops(grant_version,basis_id)
    select grant_version,gen_random_uuid() from private.attendance_v2_total_authorities
    where holder_id=:'operator' and channel='export';`);
  await page.getByRole('button', { name: 'CSVを取得' }).click();
  await expect(page.getByText(/集計を表示できません/)).toBeVisible();
});
