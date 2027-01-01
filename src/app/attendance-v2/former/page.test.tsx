import { randomUUID } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import FormerPage from './page';

const db = vi.hoisted(() => ({ rpc: vi.fn(), auth: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('not available'); } }));
vi.mock('@/utils/supabase/auth', () => ({
  getAuthedUser: db.auth, createSessionClient: async () => ({ rpc: db.rpc }),
}));
const statement = {
  office: '合成事業所', id: randomUUID(), at: '2026-12-16T10:00:00+09:00', previous: false, difference: null, revision: 1,
  detail: {
    start: '2026-11-16', end: '2026-12-16', seal: 2, calculation: 'ordinary', rounding: 'none',
    worked: 3600, leave: 0, daily: 0, weekly: 0, over60: 0, gross: 1600,
    lines: [{ label: '基本給', kind: 'base-pay', day: '2026-12-09', unit: 'hour', quantity: 3600,
      rate: '1600', supplied: false, units: '5760000000000000000000000' }],
  },
};

describe('former payee without an inquiry desk or current membership', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    db.auth.mockResolvedValue({ id: randomUUID(), sessionId: randomUUID() });
  });

  it('renders a published statement without opening a filing window', async () => {
    db.rpc.mockImplementation(async name => ({ data: name === 'read_payroll_statements' ? [statement] : [] }));
    const html = renderToStaticMarkup(await FormerPage());
    expect(db.rpc).toHaveBeenCalledWith('read_payroll_statements', { p_org: null, p_month: null, p_former: true });
    expect(html).toContain('published-salary-1');
    expect(html).toContain('1,600円');
    expect(html).toContain('勤務していた事業所へお問い合わせください');
    expect(html).not.toContain('<form');
  });

  it('returns only a neutral explanation when the signed-in reader has no available documents', async () => {
    db.rpc.mockResolvedValue({ data: [] });
    const html = renderToStaticMarkup(await FormerPage());
    expect(html).toContain('現在このアカウントで確認できる明細はありません');
    expect(html).not.toContain('published-salary-');
    expect(html).not.toContain(statement.office);
    expect(html).not.toContain('<form');
  });

  it('does not open the route or query any office when the session cannot be verified', async () => {
    db.auth.mockRejectedValue(new Error('session unavailable'));
    await expect(FormerPage()).rejects.toThrow('not available');
    expect(db.rpc).not.toHaveBeenCalled();
  });
});
