import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, devices, test, expect, type BrowserContext } from '@playwright/test';
import { generateUser, login, setupNewOrg } from './helpers';

test.skip(process.env.E2E_PUNCH_JOURNAL !== 'true' || process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用DBで勤怠V2を有効にした場合だけ実行');

function fixture(org: string, sql: string) {
  const project = process.env.E2E_LOCAL_PROJECT ?? '';
  if (process.env.APP_ENV !== 'test' || process.env.E2E_TEST_ENV !== 'true'
    || !/^care-record-e2e-[0-9a-f]{10}$/.test(project) || !/^Org [a-f0-9]{8}$/.test(org)
    || new URL(process.env.E2E_SUPABASE_TARGET_URL!).hostname !== '127.0.0.1') throw new Error('Local fixture only');
  return execFileSync('docker', ['exec', '-i', 'supabase_db_' + project, 'psql', '-U', 'postgres',
    '-d', 'postgres', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-v', 'org=' + org], {
    input: `begin;
      select o.id as office,m.user_id as operator from public.organizations o
      join public.organization_members m on m.organization_id=o.id and m.role='owner'
      join public.profiles p on p.id=m.user_id and p.last_organization_id=o.id
      where o.name=:'org' \\gset
      ${sql}
      commit;`,
    encoding: 'utf8', timeout: 20000, stdio: ['pipe', 'pipe', 'pipe'],
  }).trim().split('\n').at(-1);
}

test('圏外の出勤を暗号化して再読し、オンラインで一度だけ同期する', async ({ page, context }) => {
  test.slow();
  // Browser and isolated server may have different dates (including across
  // a JST midnight). Let this clock run with the synthetic test runner.
  await page.clock.install({ time: Date.now() });
  const user = generateUser();
  await setupNewOrg(page, user);
  fixture(user.orgName, readFileSync('scripts/testing/attendance-v2-punch.psql', 'utf8'));
  await page.goto('/app/attendance-v2/me/punch');
  const punch = page.getByRole('button', { name: '出勤', exact: true });
  await expect(punch).toBeEnabled();
  await context.setOffline(true);
  try {
    await page.getByRole('button', { name: '出勤', exact: true }).click();
    await expect(page.getByRole('button', { name: '未送信の打刻を再送' })).toBeEnabled();
  } finally { await context.setOffline(false); }
  await page.reload();
  await page.getByRole('button', { name: '未送信の打刻を再送' }).click();
  await expect(page.getByText(/出勤を受け付けました/)).toBeVisible();
  await page.reload();
  await expect(punch).toBeEnabled();
  expect(fixture(user.orgName, `select count(*) from private.attendance_v2_punch_receipts r
    join public.audit_events a on a.resource_id=r.receipt_id::text and a.organization_id=r.organization_id
    where r.organization_id=:'office' and r.actor_id=:'operator' and r.kind='clock_in'
      and a.action_type='attendance_v2.punch.accept';`)).toBe('1');
  await expect(page.getByText('退勤の打刻待ち')).toBeVisible();
  await expect(page.getByRole('link', { name: /の勤務申告を開く/ })).toHaveCount(0);
  await page.getByText('同期できないときの手順').click();
  await expect(page.getByText(/新しく打刻すると重複/)).toBeVisible();
  for (const label of ['休憩開始', '休憩終了', '退勤']) {
    await page.getByRole('button', { name: label, exact: true }).click();
    await expect(page.getByRole('heading', { name: label, exact: true })).toBeVisible();
  }
  await page.reload();
  await expect(page.getByText(/本日の打刻集計/)).toBeVisible();
  await expect(page.getByText('受付応答あり', { exact: true })).toHaveCount(4);
  fixture(user.orgName, "update private.attendance_v2_punch_permits set revoked_at=now() where organization_id=:'office';");
  await page.reload();
  await expect(punch).toHaveCount(0);
});

test('圏外タブ終了後に同じ本人が再開し、再送を二度受けても原本と確認申請を分ける', async ({ page, context }) => {
  test.slow();
  // Browser and isolated server may have different dates (including across
  // a JST midnight). Let this clock run with the synthetic test runner.
  await page.clock.install({ time: Date.now() });
  const user = generateUser();
  await setupNewOrg(page, user);
  fixture(user.orgName, readFileSync('scripts/testing/attendance-v2-punch.psql', 'utf8') + `
    insert into private.attendance_v2_punch_recovery_grants
    select decision_id,gen_random_uuid(),expires_at,null from private.attendance_v2_punch_permits where organization_id=:'office';`);
  const path = '/app/attendance-v2/me/punch';
  const first = await context.newPage();
  await first.goto(path);
  const start = first.getByRole('button', { name: '出勤', exact: true });
  await expect(start).toBeEnabled();
  await context.setOffline(true);
  try {
    await start.click();
    await expect(first.getByText('未送信の打刻を再送')).toBeVisible();
    await first.close();
  } finally { await context.setOffline(false); }
  const restored = await context.newPage();
  await page.goto(path);
  await restored.goto(path);
  for (const tab of [page, restored]) await expect(tab.getByText('未送信の打刻を再送')).toBeVisible();
  // Both tabs resumed A. The first now sends A and records a different
  // offline event B before the second tab receives A's idempotent receipt.
  await page.getByText('未送信の打刻を再送').click();
  await expect(page.getByText(/出勤を受け付けました/)).toBeVisible();
  await context.setOffline(true);
  try {
    await page.getByRole('button', { name: '休憩開始', exact: true }).click();
    await expect(page.getByRole('button', { name: '未送信の打刻を再送' })).toBeEnabled();
  } finally { await context.setOffline(false); }
  await restored.getByText('未送信の打刻を再送').click();
  await expect(restored.getByText(/出勤を受け付けました/)).toBeVisible();
  await restored.close();
  await page.reload();
  await expect(page.getByText('受付応答あり', { exact: true })).toHaveCount(1);
  await page.getByRole('button', { name: '未送信の打刻を再送' }).click();
  await expect(page.getByText(/休憩開始を受け付けました/)).toBeVisible();
  await expect(page.getByText('受付応答あり', { exact: true })).toHaveCount(2);
  await page.getByText('打刻を忘れたとき').click();
  const prior = new Date(Date.now() + 9 * 3600000 - 60000).toISOString().slice(0, 16);
  await page.getByLabel(/実際の日時/).fill(prior);
  await page.getByRole('button', { name: '退勤の打刻忘れを申請' }).click();
  await expect(page.getByText(/打刻忘れ（確認待ち）/)).toBeVisible();
  await page.getByText(/出勤を確認$/).click();
  await page.getByRole('button', { name: '二重打刻を申請' }).click();
  await expect(page.getByText(/二重打刻（確認待ち）/)).toBeVisible();
  await page.reload();
  await expect(page.getByText('受付応答あり', { exact: true })).toHaveCount(2);
  expect(fixture(user.orgName, `select count(*) from public.audit_events
    where organization_id=:'office' and action_type='attendance_v2.punch.request';`)).toBe('2');
});

// Preserve the real database clock. A dedicated guest scheduled for 10:00
// can additionally check the exact 09:00 case without a client sync time.
test('ブラウザを再起動し、同じ圏外打刻を二つのタブから同時に送信する', async ({ baseURL }, info) => {
  test.slow();
  if (baseURL !== 'http://127.0.0.1:3000' || process.env.APP_ENV !== 'test'
    || process.env.E2E_TEST_ENV !== 'true') throw new Error('Dedicated local application required');
  const profile = await mkdtemp(join(tmpdir(), 'cr-synthetic-punch-'));
  const device = info.project.name === 'mobile-chrome' ? devices['Pixel 7'] : devices['Desktop Chrome'];
  const open = () => chromium.launchPersistentContext(profile, { ...device, baseURL, permissions: [] });
  const user = generateUser();
  const path = '/app/attendance-v2/me/punch';
  let browser: BrowserContext | undefined;
  try {
    browser = await open();
    const first = await browser.newPage();
    await setupNewOrg(first, user);
    fixture(user.orgName, readFileSync('scripts/testing/attendance-v2-punch.psql', 'utf8'));
    const dbNow = Number(fixture(user.orgName, 'select floor(extract(epoch from clock_timestamp())*1000);'));
    const exact = process.env.PUNCH_ISOLATED_HOUR === '10';
    const started = exact ? Math.floor(dbNow / 86400000) * 86400000 : dbNow - 3600000;
    if (exact) expect(new Date(dbNow).getUTCHours()).toBe(1);
    await first.goto(path);
    const start = first.getByRole('button', { name: '出勤', exact: true });
    await expect(start).toBeEnabled();
    await first.clock.setFixedTime(started);
    await browser.setOffline(true);
    await start.click();
    await expect(first.getByText('未送信の打刻を再送')).toBeVisible();
    const saved = await first.evaluate(() => new Promise<boolean>((resolve, reject) => {
      const req = indexedDB.open('synthetic-punch');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const read = db.transaction('pending').objectStore('pending').getAll();
        read.onerror = () => reject(read.error);
        read.onsuccess = () => {
          const [entry] = read.result;
          resolve(read.result.length === 1 && Object.keys(entry).sort().join(',') === 'ciphertext,expires,iv,key'
            && entry.ciphertext instanceof ArrayBuffer && entry.key.extractable === false);
          db.close();
        };
      };
    }));
    expect(saved).toBe(true);
    await browser.close();
    browser = await open();
    const tabs = await Promise.all([browser.newPage(), browser.newPage()]);
    const label = '未送信の打刻を再送';
    for (const tab of tabs) {
      await tab.goto(path);
      await expect(tab.getByRole('button', { name: label })).toBeEnabled();
    }
    await Promise.all(tabs.map(tab => tab.getByRole('button', { name: label }).click()));
    const replies = await Promise.all(tabs.map(async tab => {
      const receipt = tab.getByText(/出勤を受け付けました/);
      await expect(receipt).toBeVisible();
      return receipt.textContent();
    }));
    expect(replies[1]).toEqual(replies[0]);
    const check = fixture(user.orgName, `select jsonb_build_object(
      'count',count(*),'occurred',min(r.occurred_ms),'accepted',min(r.accepted_ms),
      'events',count(distinct r.event_id),'receipts',count(distinct r.receipt_id),
      'audits',count(a.resource_id),
      'position',bool_or(to_jsonb(r) ?| array['lat','lng','latitude','longitude','position','coordinates','location']))
      from private.attendance_v2_punch_receipts r
      left join public.audit_events a on a.organization_id=r.organization_id and a.actor_id=r.actor_id
        and a.action_type='attendance_v2.punch.accept' and a.resource_id=r.receipt_id::text
      where r.organization_id=:'office' and r.actor_id=:'operator' and r.kind='clock_in';`);
    const facts = JSON.parse(check ?? '{}');
    expect(facts).toEqual({ count: 1, occurred: started, accepted: expect.any(Number),
      events: 1, receipts: 1, audits: 1, position: false });
    expect(facts.accepted).toBeGreaterThanOrEqual(dbNow);
    if (exact) {
      expect(new Date(facts.accepted).getUTCHours()).toBe(1);
      expect(new Date(facts.accepted).getUTCMinutes()).toBe(0);
    }
  } finally {
    await browser?.close();
    await rm(profile, { recursive: true, force: true });
  }
});

test('共用端末は本人確認と打刻を結び、訂正申請や別セッションで原本を変更しない', async ({ page, context }) => {
  test.slow();
  const user = generateUser();
  await setupNewOrg(page, user);
  const path = '/app/attendance-v2/me/punch';
  const stale = await context.newPage();
  fixture(user.orgName, readFileSync('scripts/testing/attendance-v2-punch.psql', 'utf8') + `
    insert into private.attendance_v2_punch_recovery_grants
    select decision_id,gen_random_uuid(),expires_at,null from private.attendance_v2_punch_permits where organization_id=:'office';`);
  await stale.goto(path);
  await expect(stale.getByRole('button', { name: '出勤', exact: true })).toBeEnabled();
  fixture(user.orgName, `
    insert into private.attendance_v2_punch_terminals
    values(gen_random_uuid(),:'office',gen_random_uuid(),gen_random_uuid(),150,now()-interval '1 hour',now()+interval '1 hour');
    insert into private.attendance_v2_terminal_assignments
      (decision_id,terminal_id,generation,organization_id,assignment_id,session_id)
    select p.decision_id,t.terminal_id,t.generation,t.organization_id,gen_random_uuid(),
      (select id from auth.sessions where user_id=:'operator' order by created_at desc limit 1)
    from private.attendance_v2_punch_terminals t join private.attendance_v2_punch_permits p using(organization_id)
    where t.organization_id=:'office';`);
  await expect(stale.getByRole('button', { name: '出勤', exact: true })).toBeEnabled();
  await stale.getByRole('button', { name: '出勤', exact: true }).click();
  await expect(stale.getByText(/受付を確認できません/)).toBeVisible();
  await stale.close();
  const originals = () => fixture(user.orgName,
    "select count(*) from private.attendance_v2_punch_receipts where organization_id=:'office';");
  expect(originals()).toBe('0');
  await page.goto(path);
  await expect(page.getByRole('heading', { name: '共用端末の本人確認' })).toBeVisible();
  await expect(page.getByRole('button', { name: '出勤', exact: true })).toHaveCount(0);
  await page.getByLabel('現在のパスワード').fill(user.password);
  await page.getByRole('button', { name: '本人確認して出勤' }).click();
  await expect(page.getByText('受付応答あり', { exact: true })).toHaveCount(1);
  await page.getByText(/出勤を確認$/).click();
  await page.getByRole('button', { name: '時刻の誤りを申請' }).click();
  await expect(page.getByText(/時刻誤り（確認待ち）/)).toBeVisible();
  expect(originals()).toBe('1');
  expect(fixture(user.orgName, `select count(*) from private.attendance_v2_terminal_confirmations c
    join private.attendance_v2_terminal_steps s using(step_id)
    join private.attendance_v2_punch_receipts r using(receipt_id)
    join private.attendance_v2_punch_recoveries z on z.decision_id=s.decision_id
      and (z.kind,z.occurred_ms,z.reason)=(r.kind,r.occurred_ms,'wrong_time')
    join public.audit_events a on a.resource_id=r.receipt_id::text and a.action_type='attendance_v2.punch.confirm_identity'
    join public.audit_events b on b.resource_id=z.request_id::text and b.action_type='attendance_v2.punch.request'
    join public.reauth_grants g on g.attendance_v2_decision_id=s.step_id and g.attendance_v2_review_id=s.review_id
      and g.used_at is not null and g.user_id=r.actor_id
    where c.position=1 and r.organization_id=:'office' and c.actor_id=:'operator'
      and (r.kind,r.event_id,r.occurred_ms,r.actor_id)=(s.kind,s.event_id,s.occurred_ms,c.actor_id);`)).toBe('1');
  await page.getByRole('link', { name: '利用を終えてログアウトに進む' }).click();
  await page.getByRole('button', { name: 'ログアウトしてやり直す' }).click();
  await expect(page.getByRole('button', { name: 'ログイン', exact: true })).toBeVisible();
  await login(page, user.email, user.password);
  await page.goto(path);
  await expect(page.getByRole('heading', { name: '共用端末の本人確認' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '出勤', exact: true })).toHaveCount(0);
  await expect(page.getByText(/時刻誤り（確認待ち）/)).toHaveCount(0);
  expect(originals()).toBe('1');
});

test('元の8時間30分を保ち、退勤の増減を審査前に反映し、別の担当者が確認する', async ({ page, browser, baseURL }) => {
  test.slow();
  test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_CORRECTION_ENABLED !== 'true', '訂正を有効にした専用環境だけで実行');
  const worker = generateUser();
  const reviewer = generateUser();
  const peer = await browser.newContext({ baseURL });
  try {
    await setupNewOrg(page, worker);
    const second = await peer.newPage();
    await setupNewOrg(second, reviewer);
    if (!/^Org [a-f0-9]{8}$/.test(reviewer.orgName)) throw Error('Local fixture only');
    const caseInfo = fixture(worker.orgName, `
      select m.user_id as clock_peer from public.organization_members m join public.organizations o on o.id=m.organization_id
       where o.name='${reviewer.orgName}' and m.role='owner' \\gset
      ${readFileSync('scripts/testing/attendance-v2-punch.psql', 'utf8')}
      ${readFileSync('scripts/testing/attendance-v2-punch-correction.psql', 'utf8')}
      update public.profiles set last_organization_id=:'office' where id=:'clock_peer';
      select private.attendance_v2_store_punch(p.organization_id,p.employer_id,p.office_id,p.worker_id,p.actor_id,p.assignment_version,p.mode_version,
       gen_random_uuid(),v.kind,extract(epoch from ((pg_temp.today()-1)::timestamp at time zone 'Asia/Tokyo'))::bigint*1000+v.sec*1000) is not null
       from private.attendance_v2_punch_permits p cross join
       (values ('clock_in',32400),('break_start',43200),('break_end',46800),('clock_out',66600)) v(kind,sec)
       where p.organization_id=:'office';
      select (pg_temp.today()-1)::text||'|'||pg_temp.k(323)::text;`);
    const [date, key] = caseInfo?.split('|') ?? [];
    expect(key).toMatch(/^[a-f0-9-]{36}$/);
    expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const own = '/app/attendance-v2/me/punch?correction=' + date;
    const path = '/app/attendance-v2/review/' + key;
    await page.goto(own);
    await expect(page.getByText(/打刻原本　8時間30分/)).toBeVisible();

    for (const [end, estimated, previous] of [
      ['18:30', '8時間30分', '未承認'], ['19:00', '9時間0分', '8時間30分'], ['17:00', '7時間0分', '9時間0分'],
    ]) {
      await page.getByLabel('訂正する退勤日時（日本時間）').fill(date + 'T' + end);
      const reason = '合成記録の退勤時刻を照合 ' + end;
      await page.getByLabel('退勤時刻の確認理由').fill(reason);
      await page.getByRole('button', { name: '退勤時刻の確認を申請' }).click();
      await expect(page.getByText(/審査中$/u)).toBeVisible();
      await expect(page.getByText('暫定実働　' + estimated)).toBeVisible();
      await expect(page.getByText('承認済み実働　' + previous)).toBeVisible();
      await expect(page.getByText(/打刻原本　8時間30分/)).toBeVisible();
      await second.goto(path);
      await expect(second.getByText(reason)).toBeVisible();
      await second.getByRole('button', { name: '承認を確認', exact: true }).click();
      await second.getByRole('button', { name: 'この版を承認', exact: true }).click();
      await expect(second.getByText(/この版の承認を確認しました/)).toBeVisible();
      await page.reload();
      await expect(page.getByText('承認済み実働　' + estimated)).toBeVisible();
    }
    expect(fixture(worker.orgName, `select count(*) from private.attendance_v2_punch_receipts where organization_id=:'office';`)).toBe('4');
    expect(fixture(worker.orgName, `select count(*) from public.audit_events
      where organization_id=:'office' and action_type like 'attendance_v2.correction.%';`)).toBe('6');
    // A later work interval begins at a nonzero millisecond. No departure
    // available in this whole-second form would project to exact seconds.
    fixture(worker.orgName, `
      select private.attendance_v2_store_punch(p.organization_id,p.employer_id,p.office_id,p.worker_id,p.actor_id,p.assignment_version,p.mode_version,
       gen_random_uuid(),v.kind,extract(epoch from (d.work_date::timestamp at time zone 'Asia/Tokyo'))::bigint*1000+v.ms)
       from private.attendance_v2_punch_permits p join private.attendance_v2_punch_correction_days d using(decision_id) cross join
       (values ('clock_in',72000123),('clock_out',75600000)) v(kind,ms)
       where p.organization_id=:'office';`);
    await page.reload();
    await expect(page.getByText(/訂正後の実働を秒単位で正確に表せません/)).toBeVisible();
    await expect(page.getByLabel('訂正する退勤日時（日本時間）')).toHaveCount(0);
    await expect(page.getByText(/日付と正しい退勤時刻を担当者にお知らせください/)).toBeVisible();
    await expect(page.getByText('承認済み実働　7時間0分')).toBeVisible();
    fixture(worker.orgName, `update private.attendance_v2_punch_recovery_grants set revoked_at=clock_timestamp()
      where decision_id in (select decision_id from private.attendance_v2_punch_permits where organization_id=:'office');`);
    await page.reload();
    await expect(page.getByText(/承認済み実働/)).toHaveCount(0);
    await second.reload();
    await expect(second.getByText(/合成記録の退勤時刻を照合/)).toHaveCount(0);
  } finally {
    await peer.close();
  }
});
