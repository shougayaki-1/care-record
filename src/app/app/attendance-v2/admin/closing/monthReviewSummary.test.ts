import { describe, expect, it } from 'vitest';
import { summarizeCloseDays, summarizeCloseTickets } from './monthReviewSummary';
import type { MonthBatchView } from './inbox/month/monthCloseBatch';

describe('month-close display counts', () => {
  it('shows supplied confirmed work, explicitly confirmed nonwork, and unknown separately', () => {
    expect(summarizeCloseDays([
      { day: '2028-02-01', state: 'work', confirmedWorkedSeconds: 3600 },
      { day: '2028-02-02', state: 'confirmed-nonwork', confirmedWorkedSeconds: 0 },
      { day: '2028-02-29', state: 'unconfirmed', confirmedWorkedSeconds: null },
    ])).toEqual({ work: 1, nonwork: 1, unconfirmed: 1 });
  });
  it('counts only visible admitted tickets without recomputing a readiness decision', () => {
    const statuses = ['ready', 'incomplete', 'ambiguous', 'held', 'no-password', 'ready'] as const;
    const rows = statuses.map((status, i): MonthBatchView['rows'][number] => ({ status, workerLabel: '合成' + i,
      officeLabel: '架空', expiresAt: '2099-04-01T00:00:00Z', href: '/fictional-' + i }));
    expect(summarizeCloseTickets(rows)).toEqual({ ready: 2, incomplete: 1, ambiguous: 1, held: 1, 'no-password': 1 });
    expect(rows.map(row => row.status)).toEqual(statuses);
  });
});
