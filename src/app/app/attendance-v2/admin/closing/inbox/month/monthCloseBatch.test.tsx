import { readActionResult } from '@/utils/actionResult';
import { renderToStaticMarkup } from 'react-dom/server';
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssignedClose } from '../closeInbox';
import { prepareMonthCloseBatch, confirmMonthCloseBatch, readMonthCloseBatch } from './monthCloseBatch';
import Page from './page';
import NonworkPage from '../nonwork/page';
import { NonworkForm } from '../nonwork/NonworkForm';
import { confirmNonwork, prepareNonwork, readSelectedNonwork } from '../nonwork/nonworkBatch';

const m = vi.hoisted(() => ({ workspace: vi.fn(), rpc: vi.fn(), proof: vi.fn(), seal: vi.fn() }));
vi.mock('../../../../me/readSelfAttendanceWorkspace', () => ({ readSelfAttendanceActiveWorkspace: m.workspace }));
vi.mock('@/utils/supabase/auth', () => ({ createSessionClient: async () => ({ rpc: m.rpc }) }));
vi.mock('@/utils/supabase/reauth', () => ({ issueAttendanceV2PrivilegeDecisionReauth: m.proof }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('not found'); } }));

const id = (n: number) => '21200000-4000-4000-8000-' + String(n).padStart(12, '0');
const workspace = { actorId: id(501), organizationId: id(502), sessionId: id(503) };
const month = '2024-02';
const expiresAt = '2099-03-01T08:00:00+09:00';
const assigned = (n: number): AssignedClose => ({
  lane: 'month', caseId: id(n), officeLabel: '合成事業所', workerLabel: '合成職員' + n,
  target: month + '-01', expiresAt,
});
const revision = (n: number) => String(n).padStart(64, 'a');
const token = (caseId: string) => caseId.padStart(43, 'P');
const receipt = (n: number, incomplete = false) => {
  const { caseId, officeLabel, workerLabel } = assigned(n);
  return {
    status: incomplete ? 'incomplete' : 'ready', officeLabel, workerLabel, caseId, expiresAt,
    reviewId: id(1000 + n), periodStart: month + '-01', periodEndExclusive: '2024-03-01',
    canReauthenticateWithPassword: true, missingDays: incomplete ? 1 : 0,
    confirmedWorkedSeconds: incomplete ? null : 3600, candidateRevision: incomplete ? null : revision(n),
    days: Array.from({ length: 29 }, (_, i) => ({
      day: month + '-' + String(i + 1).padStart(2, '0'),
      state: i > 0 ? 'confirmed-nonwork' : incomplete ? 'unconfirmed' : 'work',
      confirmedWorkedSeconds: i > 0 ? 0 : incomplete ? null : 3600,
    })),
  };
};
const form = () => {
  const f = new FormData();
  f.set('intent', 'confirm-assigned-month');
  f.set('password', '合成入力');
  f.set('consent', 'all-ready');
  return f;
};
const query = { month };
const page = () => Page({ searchParams: Promise.resolve(query) });
const listing = 'list_attendance_v2_assigned_close_cases';
const reading = 'read_attendance_v2_month_close_case';
const writing = 'confirm_attendance_v2_month_close_case';
let items: AssignedClose[];
let tickets: Map<string, unknown>;
function provision(count: number, missing = 0) {
  items = Array.from({ length: count }, (_, i) => assigned(i + 1));
  tickets = new Map(items.map((item, i) => [item.caseId, receipt(i + 1, i >= count - missing)]));
}
async function prepare() {
  const pre = await prepareMonthCloseBatch(query);
  if (pre?.status !== 'ready') throw new Error('synthetic preview unavailable');
  return pre;
}
const ok = (data: unknown) => ({ data, error: null });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
  provision(3);
  m.workspace.mockResolvedValue(workspace);
  m.proof.mockImplementation(async (_, scope) => ({ token: token(scope.decisionId) }));
  m.seal.mockImplementation(async scope => {
    items = items.filter(item => item.caseId !== scope.p_case_id);
    tickets.set(scope.p_case_id, { status: 'finalized' });
    return true;
  });
  m.rpc.mockImplementation(async (name, args) => {
    if (args.p_organization_id !== workspace.organizationId) return ok(null);
    if (name === reading || name === 'read_attendance_v2_nonwork_case') return ok(tickets.get(args.p_case_id));
    if (name === writing || name === 'confirm_attendance_v2_nonwork_case') return ok(await m.seal(args));
    if (name !== listing || !items.length) return ok(null);
    if (args.p_entry_only) return ok({ status: 'available', lane: items[0].lane, caseId: items[0].caseId, expiresAt });
    const after = args.p_after_case_id
      ? items.findIndex(i => i.caseId === args.p_after_case_id && i.lane === args.p_after_lane) + 1 : 0;
    if (!after && args.p_after_case_id) return ok(null);
    return ok({ status: 'ready', items: items.slice(after, after + 20), hasMore: after + 20 < items.length, expiresAt });
  });
});
afterEach(() => vi.unstubAllEnvs());

describe('assigned first monthly closes', () => {
  it('previews 30 across mixed pages, seals only 26 with individual proofs and preserves the four missing days on retry', async () => {
    provision(30, 4);
    items.unshift({ ...assigned(40), target: '2024-01-01' }, { ...assigned(41), lane: 'nonwork', target: '2024-02-29' });
    const { view, plan } = await prepare();
    expect(view.rows).toHaveLength(30);
    expect(view.rows.filter(row => row.status === 'ready')).toHaveLength(26);
    expect(view.rows.slice(26).every(r => r.status === 'incomplete' && r.confirmedWorkedSeconds === null &&
      r.days?.[0].state === 'unconfirmed')).toBe(true);
    expect(m.rpc.mock.calls.filter(([name]) => name === reading)).toHaveLength(60);
    expect(m.rpc).toHaveBeenCalledWith(listing, { p_organization_id: workspace.organizationId, p_entry_only: false,
      p_after_case_id: id(18), p_after_lane: 'month' });
    expect(m.proof).not.toHaveBeenCalled();
    expect(JSON.stringify(view)).not.toMatch(/reviewId|candidateRevision|expectedTicket|sessionId/);
    expect(JSON.stringify(plan)).not.toMatch(/合成|reviewId|candidateRevision|password/);
    const result = await confirmMonthCloseBatch(plan, form());
    expect(result.rows).toEqual([...Array(26).fill('confirmed'), ...Array(4).fill('excluded')]);
    expect(result.inboxHref).toBe('/app/attendance-v2/admin/closing/inbox');
    expect(m.proof).toHaveBeenCalledTimes(26);
    expect(m.seal).toHaveBeenCalledTimes(26);
    for (let n = 1; n <= 26; n++) {
      expect(m.proof).toHaveBeenNthCalledWith(n, '合成入力', { organizationId: workspace.organizationId,
        decisionId: id(n), reviewId: id(1000 + n) });
      expect(m.seal).toHaveBeenNthCalledWith(n, { p_organization_id: workspace.organizationId, p_case_id: id(n),
        p_review_id: id(1000 + n), p_candidate_revision: revision(n), p_proof: token(id(n)) });
    }
    expect((await confirmMonthCloseBatch(plan, form())).rows).toEqual([...Array(26).fill('changed'), ...Array(4).fill('excluded')]);
    expect(m.proof).toHaveBeenCalledTimes(26);
    expect(m.seal).toHaveBeenCalledTimes(26);
  });

  it('never presents a subset when tickets exceed 30 or an unrelated backlog exceeds ten pages', async () => {
    provision(31);
    expect(renderToStaticMarkup(await page())).toContain('30件を超える');
    provision(201);
    items = items.map((item, i) => i ? { ...item, lane: 'nonwork' } : item);
    expect(await prepareMonthCloseBatch(query)).toEqual({ status: 'limit' });
    expect(m.rpc.mock.calls.every(([name]) => name === listing)).toBe(true);
    expect(m.proof).not.toHaveBeenCalled();
  });

  it('denies forged cursors, arbitrary scopes, malformed months and the disabled feature before any RPC', async () => {
    for (const input of [{ month, after: id(4) }, { month, workerId: id(1) }, { month: [month] }, { month: '2024-13' }]) {
      expect(await prepareMonthCloseBatch(input)).toBeNull();
    }
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
    await expect(page()).rejects.toThrow('not found');
    expect(m.rpc).not.toHaveBeenCalled();
  });

  it('does not disclose partial lists when the page boundary repeats, a case disappears, or a label changes', async () => {
    provision(22);
    items[21] = items[0];
    expect(await prepareMonthCloseBatch(query)).toBeNull();
    provision(3);
    tickets.set(id(2), null);
    expect(await prepareMonthCloseBatch(query)).toBeNull();
    tickets.set(id(2), { ...receipt(2), workerLabel: '別名' });
    expect(await prepareMonthCloseBatch(query)).toBeNull();
    provision(3);
    const initial = m.rpc.getMockImplementation()!;
    m.rpc.mockImplementation(async (name, args) => {
      if (name === reading || name === 'read_attendance_v2_nonwork_case') items = items.filter(i => i.caseId !== id(1));
      return initial(name, args);
    });
    expect(await prepareMonthCloseBatch(query)).toBeNull();
  });

  it('does not equate names with identity, including full-width matches across pages and offices', async () => {
    provision(21);
    items[20] = { ...items[20], officeLabel: '別事業所', workerLabel: '合成　職員１' };
    tickets.set(id(21), { ...receipt(21), officeLabel: items[20].officeLabel, workerLabel: items[20].workerLabel });
    tickets.set(id(2), { status: 'held' });
    tickets.set(id(3), { ...receipt(3), canReauthenticateWithPassword: false });
    const { view, plan } = await prepare();
    expect(view.rows.slice(0, 3).map(r => r.status)).toEqual(['ambiguous', 'held', 'no-password']);
    expect(view.rows[20].status).toBe('ambiguous');
    expect(view.rows[0].days).toBeUndefined();
    expect(plan.pins.filter(pin => !pin)).toHaveLength(4);
  });

  it('only accepts explicit all-row consent, intent and one password, with no browser-controlled identifiers', async () => {
    const { plan } = await prepare();
    for (const name of ['password', 'intent', 'consent', 'target', 'candidateRevision', 'proof']) {
      const submitted = form();
      submitted.append(name, id(1));
      expect((await confirmMonthCloseBatch(plan, submitted)).rows).toEqual(Array(3).fill('not-sent'));
    }
    for (const name of ['password', 'intent', 'consent']) {
      const submitted = form();
      submitted.set(name, '');
      expect((await confirmMonthCloseBatch(plan, submitted)).rows).toEqual(Array(3).fill('not-sent'));
    }
    expect(m.proof).not.toHaveBeenCalled();
    expect(m.seal).not.toHaveBeenCalled();
  });
});

describe('individual rechecks and partial outcomes', () => {
  it('binds the Server Action to the exact preview and leaves newly valid exclusions for a new check', async () => {
    provision(5, 1);
    const rendered = await page();
    expect(JSON.stringify(rendered.props)).not.toMatch(/reviewId|candidateRevision|expectedTicket|expectedWorkspace|sessionId/);
    items = items.filter(item => item.caseId !== id(1)); // authorization lost after display
    tickets.set(id(2), { ...receipt(2), candidateRevision: revision(55) }); // same seconds, new source
    tickets.set(id(5), receipt(5));
    items.push(assigned(6)); // no authority to grow the batch
    tickets.set(id(6), receipt(6));
    m.seal.mockResolvedValueOnce(false); // conflict inside the native RPC
    expect((await rendered.props.action(form())).rows).toEqual(['changed', 'changed', 'changed', 'confirmed', 'excluded']);
    expect(m.seal.mock.calls.map(([args]) => args.p_case_id)).toEqual([id(3), id(4)]);
    expect(m.proof).toHaveBeenCalledTimes(2);
  });
  it('checks for namesakes added both before submission and while issuing the proof', async () => {
    const { plan } = await prepare();
    items.push({ ...assigned(31), workerLabel: assigned(1).workerLabel });
    m.proof.mockImplementationOnce(async (_, scope) => {
      items.push({ ...assigned(32), workerLabel: assigned(2).workerLabel });
      return { token: token(scope.decisionId) };
    });
    expect((await confirmMonthCloseBatch(plan, form())).rows).toEqual(['changed', 'changed', 'confirmed']);
    expect(m.proof.mock.calls.map(([, scope]) => scope.decisionId)).toEqual([id(2), id(3)]);
    expect(m.seal.mock.calls.map(([args]) => args.p_case_id)).toEqual([id(3)]);
  });
  it('excludes a candidate that changed inside reauthentication and retains earlier success', async () => {
    const { plan } = await prepare();
    m.proof.mockImplementation(async (_, scope) => {
      if (scope.decisionId === id(2)) tickets.set(id(2), receipt(2, true));
      return { token: token(scope.decisionId) };
    });
    const result = await confirmMonthCloseBatch(plan, form());
    expect(result.rows).toEqual(['confirmed', 'changed', 'confirmed']);
    expect(m.seal.mock.calls.map(([args]) => args.p_case_id)).toEqual([id(1), id(3)]);
  });
  it.each(['exception', 'invalid-token'])('stops immediately after a failed password check (%s)', async failure => {
    const { plan } = await prepare();
    m.proof.mockResolvedValueOnce({ token: token(id(1)) });
    if (failure === 'exception') m.proof.mockRejectedValueOnce(new Error('private'));
    else m.proof.mockResolvedValueOnce({ token: 'private' });
    const result = await confirmMonthCloseBatch(plan, form());
    expect(result.rows).toEqual(['confirmed', 'reauth-failed', 'not-sent']);
    expect(JSON.stringify(result)).not.toMatch(/合成|private|21200000/);
    expect(m.proof).toHaveBeenCalledTimes(2);
    expect(m.seal).toHaveBeenCalledTimes(1);
  });
  it('stops on unknown write outcomes without attributing completed operations to this request', async () => {
    const { plan } = await prepare();
    const save = m.seal.getMockImplementation()!;
    m.seal.mockImplementation(async scope => {
      const result = await save(scope);
      if (scope.p_case_id === id(2)) throw new Error('lost after commit');
      return result;
    });
    const result = await confirmMonthCloseBatch(plan, form());
    expect(result.rows).toEqual(['confirmed', 'unknown', 'not-sent']);
    expect(m.proof).toHaveBeenCalledTimes(2);
    expect(m.seal).toHaveBeenCalledTimes(2);
  });
  it.each(['sessionId', 'organizationId', 'actorId'])('stops on even a temporary change of %s', async field => {
    const { plan } = await prepare();
    m.proof.mockImplementationOnce(async (_, scope) => {
      m.workspace.mockResolvedValueOnce({ ...workspace, [field]: id(701) });
      return { token: token(scope.decisionId) };
    });
    const result = await confirmMonthCloseBatch(plan, form());
    expect(result.rows).toEqual(Array(3).fill('not-sent'));
    expect(result.inboxHref).toBeUndefined();
    expect(m.proof).toHaveBeenCalledTimes(1);
    expect(m.seal).not.toHaveBeenCalled();
  });
  it('does not write in another session, or send anything after disabling V2 during a write', async () => {
    const { plan } = await prepare();
    m.workspace.mockResolvedValueOnce({ ...workspace, sessionId: id(888) });
    expect((await confirmMonthCloseBatch(plan, form())).rows).toEqual(Array(3).fill('not-sent'));
    expect(m.proof).not.toHaveBeenCalled();
    m.seal.mockImplementationOnce(async () => {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
      return true;
    });
    expect((await confirmMonthCloseBatch(plan, form())).rows).toEqual(['unknown', 'not-sent', 'not-sent']);
    expect(m.proof).toHaveBeenCalledTimes(1);
    expect(m.seal).toHaveBeenCalledTimes(1);
  });
  it('allows all-confirmed non-work to close at zero but never converts a missing day to zero', async () => {
    provision(2, 1);
    const f = receipt(1);
    tickets.set(id(1), { ...f, confirmedWorkedSeconds: 0, days: f.days.map(d => ({
      ...d, state: 'confirmed-nonwork', confirmedWorkedSeconds: 0,
    })) });
    const { plan, view } = await prepare();
    expect(view.rows.map(r => r.confirmedWorkedSeconds)).toEqual([0, null]);
    expect((await confirmMonthCloseBatch(plan, form())).rows).toEqual(['confirmed', 'excluded']);
    expect(m.seal).toHaveBeenCalledTimes(1);
  });
  it('offers no write action if all the initial months have missing days', async () => {
    provision(2, 2);
    const rendered = await page();
    expect(rendered.props.action).toBeUndefined();
    expect(rendered.props.readbackAction).toBeUndefined();
    expect(m.proof).not.toHaveBeenCalled();
    expect(m.seal).not.toHaveBeenCalled();
  });
});

describe('read-only recovery of interrupted initial closes', () => {
  const inboxHref = '/app/attendance-v2/admin/closing/inbox';
  const preflightHref = inboxHref + '/month?month=' + month;

  it('reads the original numbered targets after a lost commit, then requires fresh consent for the next preview', async () => {
    provision(4, 1);
    const rendered = await page();
    const save = m.seal.getMockImplementation()!;
    m.seal.mockImplementation(async scope => {
      const saved = await save(scope);
      if (scope.p_case_id === id(2)) throw new Error('lost after commit');
      return saved;
    });
    expect((await rendered.props.action(form())).rows).toEqual(['confirmed', 'unknown', 'not-sent', 'excluded']);
    items.push(assigned(5));
    tickets.set(id(5), receipt(5));
    m.rpc.mockClear();
    const observed = await readActionResult(rendered.props.readbackAction());
    expect(observed).toEqual({ rows: ['finalized', 'finalized', 'unchanged', null], preflightHref, inboxHref });
    expect(m.rpc.mock.calls.filter(([name]) => name === reading).map(([, args]) => args.p_case_id))
      .toEqual([id(1), id(1), id(2), id(2), id(3), id(3)]);
    expect(m.rpc.mock.calls.every(([name]) => name === listing || name === reading)).toBe(true);
    expect(JSON.stringify(observed)).not.toMatch(/合成|21200000|proof|revision|password/i);
    const next = await page();
    expect(next.props.view.rows.map((row: { status: string }) => row.status)).toEqual(['ready', 'incomplete', 'ready']);
    expect((await next.props.action(new FormData())).rows).toEqual(['not-sent', 'excluded', 'not-sent']);
    expect(m.proof).toHaveBeenCalledTimes(2);
    expect(m.seal).toHaveBeenCalledTimes(2);
    expect((await next.props.action(form())).rows).toEqual(['confirmed', 'excluded', 'confirmed']);
    expect(m.seal.mock.calls.map(([args]) => args.p_case_id)).toEqual([id(1), id(2), id(3), id(5)]);
  });

  it('recovers a 30-ticket batch after a rejected proof without repeating reauthentication or reading exclusions', async () => {
    provision(30, 4);
    const rendered = await page();
    m.proof.mockResolvedValueOnce({ token: token(id(1)) }).mockRejectedValueOnce(new Error('limited'));
    const stopped = await rendered.props.action(form());
    expect(stopped.rows.slice(0, 3)).toEqual(['confirmed', 'reauth-failed', 'not-sent']);
    const original = m.rpc.getMockImplementation()!;
    let running = 0;
    let peak = 0;
    m.rpc.mockClear().mockImplementation(async (name, args) => {
      peak = Math.max(peak, ++running);
      try { return await original(name, args); } finally { running--; }
    });
    expect(await readActionResult(rendered.props.readbackAction())).toEqual({
      rows: ['finalized', ...Array(25).fill('unchanged'), ...Array(4).fill(null)], preflightHref, inboxHref,
    });
    expect(peak).toBe(1);
    expect(m.rpc.mock.calls.filter(([name]) => name === reading)).toHaveLength(52);
    expect(m.proof).toHaveBeenCalledTimes(2);
    expect(m.seal).toHaveBeenCalledTimes(1);
  });

  it('only reports a seal from a stable individual read, even if no more tickets are assigned', async () => {
    const rendered = await page();
    items = [];
    tickets.set(id(1), { status: 'finalized' }); // another ticket could have closed this month
    tickets.set(id(2), null);
    expect(await readActionResult(rendered.props.readbackAction())).toEqual({ rows: ['finalized', 'unverified', 'unverified'] });
    tickets.set(id(2), { status: 'finalized' });
    tickets.set(id(3), { status: 'finalized' });
    expect(await readActionResult(rendered.props.readbackAction())).toEqual({ rows: Array(3).fill('finalized') });
    expect(m.proof).not.toHaveBeenCalled();
    expect(m.seal).not.toHaveBeenCalled();
  });

  it('distinguishes revoked, changed, incomplete, held, ambiguous and mismatched tickets', async () => {
    provision(7);
    const rendered = await page();
    tickets.set(id(1), null);
    tickets.set(id(2), { ...receipt(2), candidateRevision: revision(52) });
    tickets.set(id(3), receipt(3, true));
    tickets.set(id(4), { status: 'held' });
    tickets.set(id(5), { ...receipt(5), canReauthenticateWithPassword: false });
    items.push({ ...assigned(8), workerLabel: '合成　職員６' });
    items[6] = { ...items[6], officeLabel: '別事業所' };
    const rows = ['unverified', 'changed', 'incomplete', 'held', 'held', 'held', 'unverified'];
    expect(await readActionResult(rendered.props.readbackAction())).toEqual({ rows, preflightHref, inboxHref });
    items = items.filter(item => item.caseId !== id(2));
    rows[1] = 'unverified';
    expect(await readActionResult(rendered.props.readbackAction())).toEqual({ rows, inboxHref });
    expect(m.proof).not.toHaveBeenCalled();
    expect(m.seal).not.toHaveBeenCalled();
  });

  it('does not offer another batch when a read races or the assigned month has grown past the bound', async () => {
    provision(1);
    const rendered = await page();
    m.rpc.mockResolvedValueOnce(ok({ status: 'finalized' }));
    expect(await readActionResult(rendered.props.readbackAction())).toEqual({ rows: ['unverified'], inboxHref });
    provision(31);
    expect(await readActionResult(rendered.props.readbackAction())).toEqual({ rows: ['unchanged'], inboxHref });
    expect(m.proof).not.toHaveBeenCalled();
  });

  it.each(['sessionId', 'organizationId', 'actorId'])('drops even preceding results on a temporary %s mismatch', async field => {
    const rendered = await page();
    tickets.set(id(1), { status: 'finalized' });
    const original = m.rpc.getMockImplementation()!;
    m.rpc.mockImplementation(async (name, args) => {
      if (name === reading && args.p_case_id === id(2)) m.workspace.mockResolvedValueOnce({ ...workspace, [field]: id(600) });
      return original(name, args);
    });
    expect(await readActionResult(rendered.props.readbackAction())).toBeNull();
    expect(m.proof).not.toHaveBeenCalled();
    expect(m.seal).not.toHaveBeenCalled();
  });

  it('discards the entire read on stop and refuses subsequent calls while disabled', async () => {
    const rendered = await page();
    const original = m.rpc.getMockImplementation()!;
    m.rpc.mockImplementation(async (name, args) => {
      if (name === listing) vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
      return original(name, args);
    });
    expect(await readActionResult(rendered.props.readbackAction())).toBeNull();
    m.rpc.mockClear();
    expect(await readActionResult(rendered.props.readbackAction())).toBeNull();
    expect(m.rpc).not.toHaveBeenCalled();
  });
});

// Opt-in, mock-only timings. No credentials, ticket identifiers or form data in output.
it.runIf(process.env.CLOSE_TIMING === '1').each(['normal', 'conflict', 'interruption'])(
  'times the 30-ticket fixture (%s)', async scenario => {
    provision(30, 4);
    const samples: Record<string, number[]> = { preview: [], proof: [], seal: [], submit: [], readback: [] };
    async function measure<T>(phase: string, run: () => Promise<T>) {
      const start = performance.now();
      try { return await run(); }
      finally { samples[phase].push(performance.now() - start); }
    }
    const proof = m.proof.getMockImplementation()!;
    const seal = m.seal.getMockImplementation()!;
    m.proof.mockImplementation((...args) => measure('proof', async () => {
      if (scenario === 'interruption' && m.proof.mock.calls.length === 2) throw new Error('interrupted');
      return proof(...args);
    }));
    m.seal.mockImplementation((...args) => measure('seal', async () =>
      scenario === 'conflict' && m.seal.mock.calls.length === 2 ? false : seal(...args)));
    const { plan } = await measure('preview', prepare);
    const receipt = await measure('submit', () => confirmMonthCloseBatch(plan, form()));
    const calls = m.seal.mock.calls.length;
    const back = await measure('readback', () => readMonthCloseBatch(plan));
    const expected = scenario === 'normal' ? 26 : scenario === 'conflict' ? 25 : 1;
    expect(receipt.rows.filter(row => row === 'confirmed')).toHaveLength(expected);
    expect(receipt.rows.filter(row => row === 'excluded')).toHaveLength(4);
    expect(back?.rows.filter(row => row === 'finalized')).toHaveLength(expected);
    expect(calls).toBe(scenario === 'interruption' ? 1 : 26);
    expect(m.seal).toHaveBeenCalledTimes(calls);
    expect(new Set(m.seal.mock.calls.map(([args]) => args.p_case_id)).size).toBe(calls);
    console.info(JSON.stringify({ scenario, samples, response: receipt.rows, current: back?.rows }));
  },
);

function provisionNonwork(count: number, missing = 0) {
  items = Array.from({ length: count }, (_, i) => ({
    ...assigned(i + 1), lane: 'nonwork' as const,
    target: month + '-' + String(i % 29 + 1).padStart(2, '0'),
  }));
  tickets.clear();
  for (const [index, { caseId, workerLabel, officeLabel, target }] of items.slice(0, count - missing).entries()) {
    tickets.set(caseId, { status: 'ready', caseId, workerLabel, officeLabel, expiresAt,
      workDate: target, reviewId: id(index + 1200), kind: 'confirmed-no-work', canReauthenticateWithPassword: true });
  }
  m.seal.mockImplementation(async scope => {
    items = items.filter(v => v.caseId !== scope.p_case_id);
    tickets.set(scope.p_case_id, { status: 'confirmed' });
    return true;
  });
}
async function nonworkPreview() {
  const prepared = await prepareNonwork(query);
  if (!prepared) throw new Error('missing preview');
  return prepared;
}
function selection(...rows: (number | string)[]) {
  const input = new FormData();
  for (const row of rows) input.append('selected', String(row));
  return input;
}
function nonworkForm(...rows: (number | string)[]) {
  const input = selection(...rows);
  input.set('consent', 'nonwork');
  input.set('password', '合成入力');
  return input;
}

describe('assigned non-work selection and readback', () => {
  it('keeps the actual non-work page bound to exactly its preview when executing and reading back a row', async () => {
    provisionNonwork(3, 1);
    const rendered = await NonworkPage({ searchParams: Promise.resolve(query) });
    function boundForm(node: ReactNode): ReactElement<Parameters<typeof NonworkForm>[0]> | undefined {
      if (!isValidElement<{ children?: ReactNode }>(node)) return;
      if (node.type === NonworkForm) return node as ReactElement<Parameters<typeof NonworkForm>[0]>;
      for (const child of Children.toArray(node.props.children)) {
        const found = boundForm(child);
        if (found) return found;
      }
    }
    const panel = boundForm(rendered);
    if (!panel) throw new Error('non-work entry must render the bound action');
    expect(panel.props.rows.map(row => row.label)).toEqual(['非勤務', '非勤務', '個別確認']);
    expect(renderToStaticMarkup(rendered)).toContain('未提出');
    expect(await panel.props.action(nonworkForm(1))).toEqual(['not-selected', 'confirmed', 'held']);
    expect(await panel.props.readbackAction(selection(1))).toEqual([null, 'confirmed', null]);
    expect(m.seal.mock.calls.map(([args]) => args.p_case_id)).toEqual([id(2)]);
  });

  it('confirms only selected eligible rows, not every ready row, and never writes a lost source', async () => {
    provisionNonwork(5, 1);
    const prepared = await nonworkPreview();
    expect(prepared.rows[4].label).toBe('個別確認');
    tickets.delete(id(2)); // source no longer verifies
    const input = nonworkForm(0, 1, 2);
    expect(await confirmNonwork(prepared.plan, input)).toEqual(['confirmed', 'held', 'confirmed', 'not-selected', 'held']);
    expect(await readSelectedNonwork(prepared.plan, selection(0, 1, 2))).toEqual(['confirmed', 'unverified', 'confirmed', null, null]);
    // Old selection may not issue a second confirmation.
    await confirmNonwork(prepared.plan, input);
    expect(m.seal.mock.calls.map(([args]) => args.p_case_id)).toEqual([id(1), id(3)]);
    expect(m.proof).toHaveBeenCalledTimes(2);
    expect(items.some(i => i.caseId === id(4))).toBe(true);
  });

  it('rejects an empty, duplicate, out-of-range, unready, noncanonical or injected selection before any reauth or mutation', async () => {
    provisionNonwork(3, 1);
    const prepared = await nonworkPreview();
    const malicious = nonworkForm(0);
    malicious.set('caseId', id(2));
    const missingConsent = nonworkForm(0);
    missingConsent.delete('consent');
    const doublePassword = nonworkForm(0);
    doublePassword.append('password', '合成');
    m.rpc.mockClear();
    for (const input of [nonworkForm(), nonworkForm(0, 0), nonworkForm(0, 2), nonworkForm(3),
      nonworkForm(-1), nonworkForm('00'), nonworkForm('0e0'), malicious, missingConsent, doublePassword]) {
      await confirmNonwork(prepared.plan, input);
    }
    expect(await readSelectedNonwork(prepared.plan, selection(0, 2))).toBeNull();
    expect(await readSelectedNonwork(prepared.plan, malicious)).toBeNull();
    expect(m.rpc).not.toHaveBeenCalled();
    expect(m.proof).not.toHaveBeenCalled();
    expect(m.seal).not.toHaveBeenCalled();
  });

  it('allows any eligible row across pages but caps each explicit action at thirty', async () => {
    provisionNonwork(32);
    const prepared = await nonworkPreview();
    expect(prepared.rows.every(row => row.label === '非勤務')).toBe(true);
    await confirmNonwork(prepared.plan, nonworkForm(...Array.from({ length: 31 }, (_, i) => i)));
    expect(m.proof).not.toHaveBeenCalled();
    const result = await confirmNonwork(prepared.plan, nonworkForm(31));
    expect(result).toEqual([...Array(31).fill('not-selected'), 'confirmed']);
    expect(m.seal.mock.calls.map(([args]) => args.p_case_id)).toEqual([id(32)]);
  });

  it('preserves the selected scope and stops on a lost reply, then reconciles without another write or password', async () => {
    provisionNonwork(4);
    const prepared = await nonworkPreview();
    const save = m.seal.getMockImplementation()!;
    m.seal.mockImplementation(async scope => {
      const saved = await save(scope);
      if (scope.p_case_id === id(2)) throw new Error('lost after commit');
      return saved;
    });
    const input = nonworkForm(0, 1, 2);
    expect(await confirmNonwork(prepared.plan, input)).toEqual(['confirmed', 'unknown', 'unsent', 'not-selected']);
    expect(await readSelectedNonwork(prepared.plan, selection(0, 1, 2))).toEqual(['confirmed', 'confirmed', 'unchanged', null]);
    expect(m.proof).toHaveBeenCalledTimes(2);
    expect(m.seal).toHaveBeenCalledTimes(2);
  });

  it('rechecks the exact original assigned row and ticket, and refuses a changed office or session', async () => {
    provisionNonwork(3);
    const prepared = await nonworkPreview();
    m.proof.mockImplementationOnce(async (_, scope) => {
      items[0] = { ...items[0], officeLabel: '変更された事業所' };
      return { token: token(scope.decisionId) };
    });
    expect(await confirmNonwork(prepared.plan, nonworkForm(0))).toEqual(['held', 'not-selected', 'not-selected']);
    expect(m.seal).not.toHaveBeenCalled();
    m.workspace.mockResolvedValue({ ...workspace, organizationId: id(900) });
    expect(await confirmNonwork(prepared.plan, nonworkForm(1))).toEqual(['not-selected', 'unsent', 'not-selected']);
    expect(await readSelectedNonwork(prepared.plan, selection(0))).toBeNull();
    expect(m.seal).not.toHaveBeenCalled();
    expect(m.proof).toHaveBeenCalledTimes(1);
  });
});
