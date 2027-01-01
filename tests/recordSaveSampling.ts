import { expect, type Page } from '@playwright/test';
import { localAttendanceFixture } from './localAttendanceFixture';
import { fixture } from './stage-one/ledger';

type Mode = 'baseline' | 'normal';

export function sampleModes(): (Mode | null)[] {
  switch (process.env.E2E_RECORD_SAVE_SAMPLE) {
    case undefined: return [null];
    case 'baseline':
    case 'normal': return [process.env.E2E_RECORD_SAVE_SAMPLE];
    default: throw new Error('Invalid E2E_RECORD_SAVE_SAMPLE');
  }
}

// Use the regular disposable E2E runner's guard. No mode changes on an
// existing office, no remote data, and no access to the separate VM runner.
export function startSample(org: string) {
  const plan = fixture('standard', '2026-11');
  function verify(index: number) {
    const result = localAttendanceFixture(org, `
      select count(*) from public.clients cl join public.reports r on r.client_id=cl.id
      join public.report_values v on v.report_id=r.id
      join public.record_versions rev on rev.organization_id=cl.organization_id and rev.resource_type='report'
       and rev.resource_id=r.id and rev.id=r.current_revision_id and rev.actor_id=:'operator'
       and rev.version_number=1 and r.current_version=1
      join public.audit_events a on a.organization_id=cl.organization_id and a.actor_id=rev.actor_id
       and a.session_id=rev.session_id and a.action_type='report.create' and a.resource_id=r.id::text
       and a.outcome='success' and a.details->>'newStatus'='pending'
      join public.staffs s on s.user_id=rev.actor_id and s.organization_id=cl.organization_id
       and s.deleted_at is null and s.archived_at is null
      where cl.organization_id=:'office' and r.deleted_at is null and r.helper_id=:'operator' and r.status='pending'
       and (select array_agg(staff_id) from public.report_actual_staffs where report_id=r.id)=array[s.id]
       and r.start_at=(:'day'::date+time '09:00') at time zone 'Asia/Tokyo'
       and r.end_at=(:'day'::date+time '10:00') at time zone 'Asia/Tokyo'
       and (v.data->>'service_time')::numeric=1 and (v.data->>'travel_time')::numeric=0.5
       and (v.data->>'travel_cost_yen')::int=0
       and (select count(*) from public.reports where client_id=cl.id)=:'expected'::int;
    `, ['-v', 'day=' + plan.days[index], '-v', 'expected=' + (index + 1)]);
    expect(result).toBe('1');
  }
  return { plan, verify };
}

// Same success frame as #786. Keep the exact-text expectation outside the
// timing interval, where Playwright's backoff cannot skew the 50 ms criterion.
export async function saveEndFrame(page: Page) {
  const visible = await page.waitForFunction(text => Array.from(document.querySelectorAll('[role="alert"]')).some(node => {
    if (node.textContent?.trim() !== text) return false;
    const box = node.getBoundingClientRect();
    const css = getComputedStyle(node);
    return box.width > 0 && box.height > 0 && css.visibility === 'visible' && Number(css.opacity) > 0;
  }), '記録を送信しました', { polling: 'raf', timeout: 15_000 });
  const end = performance.now();
  await visible.dispose();
  return end;
}
