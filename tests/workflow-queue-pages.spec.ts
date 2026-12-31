import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { fixture } from './ownPublication';
import { generateUser, setupNewOrg } from './helpers';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用の勤怠V2試験のみ');

// Ordinary authenticated pages + real RPCs. The fixture seeds mandates only,
// not a browser session, a granted decision, a result or a published record.
test('本人の41件目を一覧から申請し、独立担当が決裁して本人が結果を再表示できる', async ({ page, browser }) => {
  test.slow();
  const reviewerPage = await browser.newPage();
  try {
    const owner = generateUser(), reviewer = generateUser();
    await setupNewOrg(page, owner);
    await setupNewOrg(reviewerPage, reviewer);
    const seed = readFileSync('scripts/testing/attendance-v2-request.psql', 'utf8');
    const original = 'gen_random_uuid() as ticket';
    expect(seed).toContain(original);
    const ticket = fixture(owner.orgName, seed.replace(original,
      "('ffffffff' || substr(gen_random_uuid()::text,9))::uuid as ticket") +
      readFileSync('scripts/testing/request-299.psql', 'utf8') + `
        create temp table queue_siblings as select ('00000001' || substr(gen_random_uuid()::text,9))::uuid id,
          gen_random_uuid() source, n from generate_series(1,43) n;
        insert into private.attendance_v2_workflow_cases
          select (jsonb_populate_record(null::private.attendance_v2_workflow_cases, to_jsonb(c) ||
            jsonb_build_object('ticket',s.id,'source_version',s.source,'authority_id',gen_random_uuid(),
              'expires_at',case when s.n>41 then now()-interval '1 second' else c.expires_at end))).*
          from private.attendance_v2_workflow_cases c cross join queue_siblings s where c.ticket=:'ticket';
        insert into private.attendance_v2_leave_effect_requests
          select (jsonb_populate_record(null::private.attendance_v2_leave_effect_requests, to_jsonb(r) ||
            jsonb_build_object('source_version',s.source,'application_id',gen_random_uuid()))).*
          from private.attendance_v2_leave_effect_requests r cross join queue_siblings s where r.source_version=:'source_id';
        insert into private.attendance_v2_workflow_revocations(ticket) select id from queue_siblings where n=41;
        select :'ticket';`, ['-v','purpose=leave_effect','-v','reviewer_org='+reviewer.orgName]);
    expect(ticket).toMatch(/^ffffffff-/);
    const home = '/app/attendance-v2', task = home+'/workflow/'+ticket;
    const cards = page.locator('a[href^="/app/attendance-v2/workflow/"]');
    await page.goto(home);
    await expect(cards).toHaveCount(20);
    const first = await cards.evaluateAll(a => a.map(x=>x.getAttribute('href')));
    const queueNav = page.getByRole('navigation', { name:'案件一覧のページ' }).filter({
      has: page.locator('a[href^="/app/attendance-v2/workflow?"]'),
    });
    await queueNav.getByRole('link', {name:'次の案件'}).click();
    await expect(cards).toHaveCount(20);
    const second = await cards.evaluateAll(a => a.map(x=>x.getAttribute('href')));
    expect(new Set([...first,...second]).size).toBe(40);
    await page.getByRole('link',{name:'前の案件',exact:true}).click();
    await expect(cards).toHaveCount(20);
    expect(await cards.evaluateAll(a => a.map(x=>x.getAttribute('href')))).toEqual(first);
    await page.getByRole('link',{name:'次の案件',exact:true}).click();
    await page.getByRole('link',{name:'次の案件',exact:true}).click();
    await expect(cards).toHaveCount(1);
    await page.locator('a[href="'+task+'"]').click();
    await page.getByRole('button',{name:'この日の全日休暇を申請'}).click();
    await expect(page.getByText('審査待ち',{exact:true})).toBeVisible();
    await reviewerPage.goto(home);
    await reviewerPage.locator('a[href="'+task+'"]').click();
    await reviewerPage.getByRole('button',{name:'承認して反映'}).click();
    await expect(reviewerPage.getByText('承認済み',{exact:true})).toBeVisible();
    await page.goto(home);
    await page.locator('a[href="'+home+'/me/leave-effect/'+ticket+'"]').click();
    await expect(page.getByText('4日',{exact:true})).toBeVisible();
  } finally { await reviewerPage.close(); }
});
