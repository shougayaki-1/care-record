import { createHash } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import Page from './[caseId]/multirate/page';

const f = vi.hoisted(() => ({
  month: vi.fn(), workspace: vi.fn(), candidate: vi.fn(), list: vi.fn(), line: vi.fn(), rpc: vi.fn(), proof: vi.fn(),
}));
vi.mock('next/navigation', () => ({ notFound: () => { throw Error('not found'); } }));
vi.mock('@/utils/supabase/auth', () => ({ createSessionClient: async () => ({ rpc: f.rpc }) }));
vi.mock('@/utils/supabase/reauth', () => ({ issueAttendanceV2PrivilegeDecisionReauth: f.proof }));
vi.mock('../../me/readSelfAttendanceWorkspace', () => ({ readSelfAttendanceActiveWorkspace: f.workspace }));

const id = (n: number) => 'a0000000-0000-4000-8000-' + String(n).padStart(12, '0');
const hash = (n: number) => createHash('sha256').update(JSON.stringify(id(n))).digest('hex');
const actor = { organizationId: id(101), actorId: id(102), sessionId: id(103) };
const caseId = id(104);
const path = '/app/attendance-v2/admin/ordinary-payroll-candidate/' + caseId;
const periodFrom = '2027-01-01', periodUntil = '2027-02-01', workDate = '2027-01-03';
const expiresAt = '9999-01-01T00:00:00Z';
const amount = (yen: number) => ({ numerator: String(yen), denominator: '1' });
const item = { workDate, kind: 'allowance', unit: 'visit', itemLabel: '合成訪問手当', expiresAt };
const claim = (i: number) => ({ ...item, claimId: id(i) });
const detail = (i: number) => ({
  ...claim(i), closeCaseId: caseId, periodFrom, periodUntil, formalPayroll: false, wholeMonthTotalReady: false,
  status: 'ready', operand: '1', method: 'per-unit', unitYen: '200.0000', basisTreatment: 'include', linePin: hash(4000 + i),
});
function page(start: number, size = 20) {
  return { closeCaseId: caseId, periodFrom, periodUntil, expiresAt, status: 'ready',
    tasks: Array.from({ length: size }, (_, i) => claim(start + i)), nextCursor: size === 20 ? id(start + 19) : null };
}
function visit(i: number) {
  return { factId: hash(1000 + i), itemId: hash(2000), kind: item.kind, label: item.itemLabel,
    sourceKind: 'calculated', sourceOrigin: 'native-visit-claim', sourceRef: hash(i), sourceVersion: hash(3000 + i),
    date: workDate, unit: item.unit, quantity: 1, rateYen: '200', rateLayer: 1, ratePriority: 10,
    rules: [{ ruleRef: hash(5000), ruleVersion: hash(5001) }], selected: true, decision: 'selected',
    exactYen: amount(200), closedDayPin: hash(6000), quantityOrigin: 'confirmed-native-visit-claim' };
}
function additionalComponents() {
  // The five non-visit components from X10 retain their separate provenance.
  return ([
    ['基本給', 'base-pay', 'month', 1, 220000],
    ['資格', 'allowance', 'fixed', null, 10000],
    ['時間外', 'statutory-premium', 'fixed', null, 18750],
    ['夜勤', 'allowance', 'shift', 4, 8000],
    ['通勤', 'allowance', 'fixed', null, 8400],
  ] as const).map(([label, kind, unit, quantity, yen], i) => ({
    ...visit(201 + i), label, kind, unit, itemId: hash(600 + i), quantity,
    sourceOrigin: 'attested-material', quantityOrigin: 'independently-attested-material',
    sourceKind: quantity === null ? 'supplied' : 'calculated',
    rateYen: quantity === null ? null : String(yen), rateLayer: quantity === null ? -1 : 0,
    ratePriority: quantity === null ? -1 : 0, rules: quantity === null ? [] : [{ ruleRef: hash(901 + i), ruleVersion: hash(951 + i) }],
    exactYen: amount(yen * (quantity ?? 1)),
  }));
}
function candidate(lines: unknown[] = [visit(85)], total = 200) {
  return { status: 'ready', caseId, periodFrom, periodUntil, expiresAt, valuePin: hash(7000), closeVersion: 2,
    masterVersion: hash(7001), sourceSelectionVersion: hash(7002), formalPayroll: false, sourceKind: 'internal',
    candidate: { status: 'candidate', formalPayroll: false, overlapMode: 'manager-review', roundingMode: 'none',
      lines, exactGross: amount(total), exactExpenses: amount(0), finalYen: String(total) }, contractBaselines: [] };
}
const load = (query: { coverage?: string | string[]; visit?: string | string[]; after?: string | string[] } = {}) =>
  Page({ params: Promise.resolve({ caseId }), searchParams: Promise.resolve(query) });
const render = (node: React.ReactNode) => renderToStaticMarkup(<ThemeProvider theme={theme}>{node}</ThemeProvider>);
const selection = { visit: id(85) };

describe('multi-rate visit review through the server page and both readers, synthetic RPC replies', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    for (const feature of ['ENABLED', 'ORDINARY_PAYROLL_CANDIDATE_ENABLED', 'PAYROLL_VALUE_EVIDENCE_ENABLED',
      'MULTIRATE_CANDIDATE_ENABLED', 'ALLOCATION_CLAIM_ENABLED', 'ALLOCATION_VALUE_CANDIDATE_ENABLED']) {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_' + feature, 'true');
    }
    f.workspace.mockResolvedValue(actor);
    f.candidate.mockReturnValue(candidate());
    f.list.mockReturnValue(page(85, 1));
    f.line.mockReturnValue(detail(85));
    f.rpc.mockImplementation(async (name: string, args: Record<string, string>) => {
      if (args.p_organization_id !== actor.organizationId || args.p_close_case_id !== caseId) throw Error('wrong scope');
      switch (name) {
        case 'read_attendance_v2_multirate_visit_basis': return { data: f.month(args) };
        case 'read_attendance_v2_multirate_candidate': return { data: f.candidate(args) };
        case 'list_attendance_v2_allocation_value_claims': return { data: f.list(args) };
        case 'read_attendance_v2_allocation_value_candidate': return { data: f.line(args) };
        default: throw Error('unexpected RPC');
      }
    });
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });


  function monthly() {
    return { status: 'ready', formalPayroll: false, caseId, expiresAt, valuePin: hash(7000), comparisonPin: hash(7003),
      closeVersion: 2, totals: { visits: 85, visitIncluded: amount(17000), otherIncluded: amount(230000),
        included: amount(247000), excluded: amount(59150), expenses: amount(0) } };
  }
  function wholeMonth() {
    f.list.mockReturnValue(page(1));
    f.candidate.mockReturnValue(candidate([...Array.from({ length: 85 }, (_, i) => visit(i + 1)), ...additionalComponents()], 306150));
    f.month.mockReturnValue(monthly());
  }
  it('only reconciles an entire month on request, without adding the 85 visits again', async () => {
    wholeMonth();
    expect(render(await load())).toContain('月全体の算入額を照合');
    expect(f.month).not.toHaveBeenCalled();
    const body = render(await load({ coverage: 'month' }));
    expect(f.month).toHaveBeenCalledTimes(2);
    for (const price of ['306,150', '17,000', '230,000', '247,000', '59,150']) expect(body).toContain(price);
    expect(body).not.toContain('323,150');
    expect(body).not.toContain(hash(7003));
    expect(f.line).not.toHaveBeenCalled();
  });
  it('retains the independent gross but hides unproven monthly coverage and amount', async () => {
    wholeMonth();
    const x = monthly();
    for (const next of [{ ...x, expiresAt: new Date(0).toISOString() }, { ...x, valuePin: hash(6000) },
      { ...x, caseId: id(1) }, { ...x, closeVersion: 1 }, { ...x, formalPayroll: true }, { status: 'held' },
      ...[{ visits: 84 }, { visitIncluded: amount(17100) }, { included: amount(246999) },
        { expenses: amount(1) }, { excluded: amount(59149) }].map(patch => ({ ...x, totals: { ...x.totals, ...patch } }))]) {
      f.month.mockReturnValue(next);
      const body = render(await load({ coverage: 'month' }));
      expect(body).toContain('月全体の照合を保留');
      expect(body).not.toContain('247,000');
      expect(body).toContain('306,150');
    }
  });
  it('does not reuse a previous monthly comparison after the policy changes or permission expires', async () => {
    wholeMonth();
    f.month.mockReturnValueOnce(monthly()).mockReturnValueOnce({ ...monthly(), comparisonPin: hash(7004) });
    expect(render(await load({ coverage: 'month' }))).not.toContain('247,000');
    f.month.mockClear();
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ALLOCATION_VALUE_CANDIDATE_ENABLED', 'false');
    expect(render(await load({ coverage: 'month' }))).not.toContain('月全体');
    expect(f.month).not.toHaveBeenCalled();
  });
  it('rejects an ambiguous page or detail scope for a whole month', async () => {
    for (const q of [{ coverage: 'month', visit: id(1) }, { coverage: 'month', after: id(20) }, { coverage: ['month'] }]) {
      await expect(load(q)).rejects.toThrow('not found');
    }
    expect(f.rpc).not.toHaveBeenCalled();
  });

  it('matches the 85th monthly visit in X10 without probing other pages or adding the individual value twice', async () => {
    // The RPC uses the full digest of the JSON-quoted receipt, independent
    // of the shorter display references. All 85 visits share date and label.
    const last = { ...visit(85), sourceRef: '1e2368d4ddcbcd9c2c99a8b7e371eec6a95d25a0eea105a6e9886be3071347ce' };
    const lines = [...Array.from({ length: 84 }, (_, i) => visit(i + 1)), last, ...additionalComponents()];
    f.candidate.mockReturnValue(candidate(lines, 306150));
    for (const start of [1, 21, 41, 61]) {
      f.list.mockClear().mockReturnValue(page(start));
      const after = start === 1 ? undefined : id(start - 1);
      const screen = await load({ after });
      expect(screen.props.visits.review.next).toBe(id(start + 19));
      expect(screen.props.visits.review.choices).toHaveLength(20);
      expect(f.list).toHaveBeenCalledTimes(2);
      expect(f.list.mock.calls.every(([args]) => args.p_after === after)).toBe(true);
      expect(f.line).not.toHaveBeenCalled();
    }
    f.list.mockClear().mockReturnValue(page(81, 5));
    f.candidate.mockClear();
    const screen = await load({ after: id(80), ...selection });
    const html = render(screen);
    expect(screen.props.visits.review.choices).toHaveLength(5);
    expect(html).toContain('明細 85');
    expect(html).toContain('個別候補　1件 × 200.0000 円 ＝ 200 円');
    expect(html).toContain('数量・単価・金額が一致');
    expect(html).toContain('控除前総額（原精度）：306,150 円');
    expect(html).toContain('時間外：18,750 円');
    expect(html).toContain('夜勤：32,000 円');
    expect(html).not.toContain('306,350 円');
    expect(html).toContain(path + '/allocation-values/' + id(85) + '?returnAfter=' + id(80));
    expect(html).toContain(path + '/multirate?after=' + id(80) + '&amp;visit=' + id(85) + '#visit-review');
    expect(html).not.toContain('次の範囲を確認');
    expect(html).not.toContain('<form');
    expect(f.candidate).toHaveBeenCalledTimes(2);
    expect(f.list).toHaveBeenCalledTimes(2);
    expect(f.line).toHaveBeenCalledTimes(2);
    expect(f.line.mock.calls.every(([args]) => args.p_claim_id === id(85))).toBe(true);
    expect(f.list.mock.invocationCallOrder[0]).toBeLessThan(f.line.mock.invocationCallOrder[0]);
    expect(f.list.mock.invocationCallOrder[1]).toBeGreaterThan(f.line.mock.invocationCallOrder[1]);
    expect(f.proof).not.toHaveBeenCalled();
    for (const hidden of [hash(85), last.sourceVersion, last.closedDayPin, detail(85).linePin, hash(7000), actor.actorId,
      'expectedWorkspace', 'deadline', 'expiresAt', 'linePin', 'sourceVersion']) {
      expect(JSON.stringify(screen.props)).not.toContain(hidden);
    }
  });

  it('keeps an empty intersection pageable, never querying a guessed receipt outside the current page', async () => {
    f.list.mockReturnValue(page(1));
    const html = render(await load(selection));
    expect(html).toContain(path + '/multirate?after=' + id(20) + '#visit-review');
    expect(html).not.toContain(id(85));
    expect(html).not.toContain(id(1));
    expect(html).not.toContain('個別候補と照合');
    expect(f.line).not.toHaveBeenCalled();
  });

  it('uses only one independently confirmed native visit, never aggregate material or ambiguous identifiers', async () => {
    const line = visit(85);
    for (const changed of [{ sourceOrigin: 'attested-material' }, { quantityOrigin: 'independently-attested-material' },
      { quantity: 85 }, { selected: false }, { sourceKind: 'supplied' }, { unit: 'shift' }]) {
      f.candidate.mockReturnValue(candidate([{ ...line, ...changed }]));
      expect((await load()).props.visits).toBeUndefined();
    }
    expect(f.list).not.toHaveBeenCalled();
    for (const lines of [[line, { ...line, factId: hash(102) }], [{ ...line, sourceRef: hash(84) }],
      [{ ...line, sourceRef: line.sourceRef.slice(0, 12) + hash(84).slice(12) }],
      [{ ...line, date: '2027-01-08' }], [{ ...line, label: '別の項目' }]]) {
      f.candidate.mockReturnValue(candidate(lines));
      expect(JSON.stringify((await load(selection)).props)).not.toContain(id(85));
    }
    expect(f.line).not.toHaveBeenCalled();
  });

  it('distinguishes confirmed zero from a missing candidate', async () => {
    f.candidate.mockReturnValue(candidate([{ ...visit(85), rateYen: '0', exactYen: amount(0) }], 0));
    f.line.mockReturnValue({ ...detail(85), unitYen: '0.0000' });
    const html = render(await load(selection));
    expect(html).toContain('個別候補　1件 × 0.0000 円 ＝ 0 円');
    expect(html).toContain('数量・単価・金額が一致');
    f.line.mockReturnValue(null);
    expect(render(await load(selection))).not.toContain('個別候補　1件');
  });

  it('compares at original precision and surfaces a difference without changing the candidate', async () => {
    const exactYen = { numerator: '200000000000000000001', denominator: '1000000000000000000' };
    const result = candidate([{ ...visit(85), rateYen: '200.000000000000000001', exactYen }]);
    f.candidate.mockReturnValue({ ...result, candidate: { ...result.candidate, exactGross: exactYen, finalYen: null } });
    const html = render(await load(selection));
    expect(html).toContain('単価または金額に差があります');
    expect(html).toContain('200.000000000000000001');
    expect(html).toContain('200000000000000000001 / 1000000000000000000');
    expect(html).not.toContain('数量・単価・金額が一致');
  });

  it('holds a conflicting quantity or policy while keeping the next independently admitted visit usable', async () => {
    const held = { ...claim(85), closeCaseId: caseId, periodFrom, periodUntil,
      formalPayroll: false, wholeMonthTotalReady: false, status: 'held', reason: 'policy' };
    f.list.mockReturnValue(page(85, 2));
    f.candidate.mockReturnValue(candidate([visit(85), visit(86)], 400));
    for (const reply of [held, { ...detail(85), operand: '0' }]) {
      f.line.mockReturnValue(reply);
      const html = render(await load(selection));
      expect(html).toContain('明細 1 の照合を保留');
      expect(html).toContain(path + '/multirate?visit=' + id(86) + '#visit-review');
      expect(html).toContain('次の訪問を照合');
      expect(html).not.toContain('個別候補の根拠へ');
      expect(html).not.toContain('個別候補　0件');
    }
  });

  it('drops a separately denied, inconsistent or stale detail without clearing the monthly candidate', async () => {
    for (const reply of [null, { ...detail(85), workDate: '2027-01-04' }, { ...detail(85), claimId: id(84) },
      { ...detail(85), closeCaseId: id(105) }, { ...detail(85), periodUntil: '2027-01-31' },
      { ...detail(85), expiresAt: '2020-01-01T00:00:00Z' }]) {
      f.line.mockReturnValue(reply);
      const html = render(await load(selection));
      expect(html).toContain('控除前総額（原精度）：200 円');
      expect(html).not.toContain('個別候補の根拠へ');
      expect(html).not.toContain('200.0000');
    }
    f.line.mockReturnValueOnce(detail(85)).mockReturnValueOnce({ ...detail(85), linePin: hash(998) });
    expect((await load(selection)).props.visits.review).toBeNull();
  });

  it('requires a fresh #303 list, correct period and active switches without blocking the #301 read', async () => {
    for (const reply of [null, { ...page(85, 1), closeCaseId: id(88) }, { ...page(85, 1), periodUntil: '2027-01-31' },
      { ...page(85, 1), expiresAt: '2020-01-01T00:00:00Z' }]) {
      f.list.mockReturnValue(reply);
      const screen = await load(selection);
      expect(screen.props.visits.review).toBeNull();
      expect(screen.props.view.exactGross).toEqual(amount(200));
    }
    expect(f.line).not.toHaveBeenCalled();
    f.list.mockClear();
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ALLOCATION_CLAIM_ENABLED', 'false');
    expect((await load(selection)).props.visits).toBeUndefined();
    expect(f.list).not.toHaveBeenCalled();
    f.rpc.mockClear();
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
    await expect(load(selection)).rejects.toThrow('not found');
    expect(f.rpc).not.toHaveBeenCalled();
  });

  it('preserves other authorized receipts after a denial, only if the page remains current', async () => {
    f.list.mockReturnValue(page(85, 2));
    f.candidate.mockReturnValue(candidate([visit(85), visit(86)], 400));
    f.line.mockReturnValue(null);
    const html = render(await load(selection));
    expect(html).toContain('控除前総額（原精度）：400 円');
    expect(html).toContain(path + '/multirate?visit=' + id(86) + '#visit-review');
    expect(html).not.toContain(id(85));
    expect(html).not.toContain('個別候補の根拠へ');
    f.list.mockReturnValueOnce(page(85, 2)).mockReturnValueOnce(page(86, 1));
    expect((await load(selection)).props.visits.review).toBeNull();
    f.list.mockReturnValue({ ...page(85, 2), tasks: [claim(86), claim(85)] });
    f.line.mockClear();
    expect((await load(selection)).props.visits.review).toBeNull();
    expect(f.line).not.toHaveBeenCalled();
  });

  it('rejects session drift before an optional page or after a denied RPC even if the original session returns', async () => {
    f.workspace.mockResolvedValueOnce(actor).mockResolvedValueOnce(actor).mockResolvedValueOnce({ ...actor, actorId: id(999) });
    await expect(load(selection)).rejects.toThrow('not found');
    expect(f.list).not.toHaveBeenCalled();
    f.line.mockImplementationOnce(() => {
      f.workspace.mockResolvedValueOnce({ ...actor, sessionId: id(999) });
      return null;
    });
    await expect(load(selection)).rejects.toThrow('not found');
    expect(f.line).toHaveBeenCalledTimes(1);
  });

  it('retains the monthly read on an allocation stop, but stops all display on a multi-rate stop', async () => {
    f.list.mockImplementationOnce(() => {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ALLOCATION_VALUE_CANDIDATE_ENABLED', 'false');
      return page(85, 1);
    });
    const screen = await load(selection);
    expect(screen.props.visits).toBeUndefined();
    expect(screen.props.view.exactGross).toEqual(amount(200));
    expect(f.line).not.toHaveBeenCalled();
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ALLOCATION_VALUE_CANDIDATE_ENABLED', 'true');
    f.line.mockImplementationOnce(() => {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_MULTIRATE_CANDIDATE_ENABLED', 'false');
      return detail(85);
    });
    await expect(load(selection)).rejects.toThrow('not found');
    expect(f.line).toHaveBeenCalledTimes(1);
  });

  it('discards a changed close snapshot, and suppresses a separately expired detail before rendering', async () => {
    f.candidate.mockReturnValueOnce(candidate()).mockReturnValueOnce({ ...candidate(), valuePin: hash(999) });
    await expect(load(selection)).rejects.toThrow('not found');
    vi.useFakeTimers();
    f.line.mockReturnValue({ ...detail(85), expiresAt: new Date(Date.now() + 500).toISOString() });
    f.candidate.mockReturnValueOnce(candidate()).mockImplementationOnce(() => {
      vi.advanceTimersByTime(1000);
      return candidate();
    });
    const screen = await load(selection);
    expect(screen.props.visits.review).toBeNull();
    expect(screen.props.view.exactGross).toEqual(amount(200));
  });

  it('rejects repeated, noncanonical or off-site selectors before any RPC', async () => {
    for (const query of [{ after: [id(1)] }, { visit: [id(85)] }, { visit: '//wrong.invalid' }, { after: id(90).toUpperCase() }]) {
      await expect(load(query)).rejects.toThrow('not found');
    }
    expect(f.rpc).not.toHaveBeenCalled();
  });
});
