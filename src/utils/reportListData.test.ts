import { beforeEach, describe, expect, it, vi } from 'vitest';

const transport = vi.hoisted(() => vi.fn<typeof fetch>());
vi.mock('@/lib/supabase', async () => {
  const { createClient } = await import('@supabase/supabase-js');
  return { supabase: createClient('http://127.0.0.1:54321', 'synthetic-test-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: transport },
  }) };
});

import { assertSameReportManifest, loadReportManifest, loadReportAiCount, loadReportPage, readTransitionStates, revalidateSelectedReports, type ReportListFilters } from './reportListData';

const filters: ReportListFilters = {
  organizationId: 'synthetic-org',
  filterClientId: 'all',
  filterStatus: 'all',
  filterShiftId: null,
  startDate: '',
  endDate: '',
  onlyPending: false,
  order: 'desc',
  orderBy: 'client_name',
};
const rows = Array.from({ length: 501 }, (_, i) => ({
  id: `report-${String(i).padStart(4, '0')}`,
  start_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z', status: 'pending',
  clients: { id: 'client', name: '同名', organization_id: filters.organizationId },
}));
const respond = (items: typeof rows, from: number, total: number) => new Response(JSON.stringify(items), {
  headers: { 'Content-Type': 'application/json', 'Content-Range': `${from}-${from + items.length - 1}/${total}` },
});
const rangeError = (total: number) => new Response(JSON.stringify({ code: 'PGRST103' }), {
  status: 416, headers: { 'Content-Type': 'application/json', 'Content-Range': `*/${total}` },
});
const callUrl = (index = 0) => new URL(String(transport.mock.calls[index][0]));
const offsetOf = (input: Parameters<typeof fetch>[0]) => Number(new URL(String(input)).searchParams.get('offset'));

beforeEach(() => {
  transport.mockReset();
  transport.mockImplementation(async (input) => {
    const offset = offsetOf(input);
    const limit = Number(new URL(String(input)).searchParams.get('limit'));
    return respond(rows.slice(offset, offset + limit), offset, rows.length);
  });
});

describe('report list PostgREST contract', () => {
  it('loads the 501st matching report using a stable same-name order and one page request', async () => {
    const result = await loadReportPage(filters, 10);
    expect(result).toEqual({ reports: rows.slice(500), total: 501 });
    expect(transport).toHaveBeenCalledOnce();
    const url = callUrl();
    expect(url.pathname).toBe('/rest/v1/reports');
    expect(url.searchParams.get('order')).toBe('clients(name).desc,id.asc');
    expect(url.searchParams.get('offset')).toBe('500');
    expect(url.searchParams.get('limit')).toBe('50');
    expect(new Headers(transport.mock.calls[0][1]?.headers).get('Prefer')).toBe('count=exact');
  });

  it('reads the real matching total if the last page disappears instead of reporting zero', async () => {
    transport.mockResolvedValueOnce(rangeError(500)).mockResolvedValueOnce(respond(rows.slice(0, 1), 0, 500));
    const scoped = { ...filters, filterClientId: 'client', filterShiftId: 'shift', filterStatus: 'approved' };
    await expect(loadReportPage(scoped, 10)).resolves.toEqual({ reports: [], total: 500 });
    const original = callUrl(0).searchParams;
    const recovery = callUrl(1).searchParams;
    expect(original.get('offset')).toBe('500');
    expect(recovery.get('offset')).toBe('0');
    expect(recovery.get('limit')).toBe('1');
    for (const key of ['select', 'clients.organization_id', 'client_id', 'matching_shift.shift_id', 'deleted_at', 'status', 'order']) {
      expect(recovery.getAll(key)).toEqual(original.getAll(key));
    }
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('retries the requested page once if it becomes valid again during recovery', async () => {
    transport.mockResolvedValueOnce(rangeError(500)).mockResolvedValueOnce(respond(rows.slice(0, 1), 0, 501));
    await expect(loadReportPage(filters, 10)).resolves.toEqual({ reports: rows.slice(500), total: 501 });
    expect(transport.mock.calls.map(([input]) => offsetOf(input))).toEqual([500, 0, 500]);
  });

  it('does not treat a failed total recovery as an empty search', async () => {
    transport.mockResolvedValueOnce(rangeError(500)).mockResolvedValueOnce(new Response(JSON.stringify({ code: 'SERVER_ERROR' }), { status: 500 }));
    await expect(loadReportPage(filters, 10)).rejects.toMatchObject({ code: 'SERVER_ERROR' });
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('retains established filters and uses a shift relation instead of a limited list of IDs', async () => {
    await loadReportPage({ ...filters, orderBy: 'start_at', order: 'asc', filterClientId: 'client',
      filterStatus: 'approved', onlyPending: true, filterShiftId: 'shift', startDate: '2026-10-01', endDate: '2026-10-31' }, 0);
    const query = callUrl().searchParams;
    expect(query.get('order')).toBe('start_at.asc,id.asc');
    expect(query.get('select')).toContain('matching_shift:report_shifts!inner()');
    expect(query.get('matching_shift.shift_id')).toBe('eq.shift');
    expect(query.get('clients.organization_id')).toBe('eq.synthetic-org');
    expect(query.get('client_id')).toBe('eq.client');
    expect(query.get('deleted_at')).toBe('is.null');
    expect(query.getAll('status')).toEqual(['neq.draft', 'in.(pending,remanded)']);
    expect(query.get('start_at')).toBe('gte.2026-10-01T00:00:00');
    expect(query.get('end_at')).toBe('lte.2026-10-31T23:59:59');
  });

  it('reads all 501 same-time reports in a single bounded manifest independent of the earlier page', async () => {
    const first = await loadReportPage(filters, 0);
    const replacements = [{ ...rows[0], id: 'new-at-same-count' }, ...rows.slice(1)];
    transport.mockResolvedValueOnce(respond(replacements, 0, replacements.length));
    const result = await loadReportManifest({ ...filters, orderBy: 'start_at' }, first.total);
    expect(result.map(({ id }) => id)).toEqual(replacements.map(({ id }) => id));
    expect(transport).toHaveBeenCalledTimes(2);
    expect(callUrl(1).searchParams.get('limit')).toBe('1000');
    expect(callUrl(1).searchParams.get('offset')).toBe('0');
  });

  it.each(['different-count', 'duplicate', 'foreign-org', 'short-page'] as const)('fails closed on manifest %s', async (kind) => {
    const part = [...rows];
    let total = rows.length;
    if (kind === 'different-count') { part.pop(); total--; }
    if (kind === 'duplicate') part[50] = rows[0];
    if (kind === 'foreign-org') part[50] = { ...part[50], clients: { ...part[50].clients, organization_id: 'other' } };
    if (kind === 'short-page') part.pop();
    transport.mockResolvedValueOnce(respond(part, 0, total));
    await expect(loadReportManifest(filters, rows.length)).rejects.toThrow('再検索');
    expect(transport).toHaveBeenCalledOnce();
  });

  it('rejects equal-count membership or version changes after confirmation', async () => {
    const before = await loadReportManifest(filters, rows.length);
    const changedMembership = [{ ...rows[0], id: 'replacement' }, ...rows.slice(1)];
    const changedVersion = [{ ...rows[0], updated_at: '2026-10-02T00:00:00Z' }, ...rows.slice(1)];
    for (const changed of [changedMembership, changedVersion]) {
      transport.mockResolvedValueOnce(respond(changed, 0, rows.length));
      const after = await loadReportManifest(filters, rows.length);
      expect(() => assertSameReportManifest(before, after)).toThrow('再検索');
    }
  });

  it('revalidates explicit IDs within filters without an OFFSET scan and rejects a missing selected row', async () => {
    const pinned = await loadReportManifest(filters, rows.length);
    const selected = [pinned[0], pinned[500]];
    transport.mockResolvedValueOnce(respond([rows[500], rows[0]], 0, 2));
    await expect(revalidateSelectedReports(filters, selected)).resolves.toBeUndefined();
    expect(callUrl(1).searchParams.get('id')).toBe('in.(report-0000,report-0500)');
    expect(callUrl(1).searchParams.get('clients.organization_id')).toBe('eq.synthetic-org');
    transport.mockResolvedValueOnce(respond([rows[0]], 0, 1));
    await expect(revalidateSelectedReports(filters, selected)).rejects.toThrow('再検索');
  });

  it('returns nothing on a server error or cancellation', async () => {
    transport.mockResolvedValueOnce(new Response(JSON.stringify({ code: 'SERVER_ERROR' }), { status: 500 }));
    await expect(loadReportManifest(filters, rows.length)).rejects.toMatchObject({ code: 'SERVER_ERROR' });
    const controller = new AbortController();
    controller.abort();
    transport.mockClear();
    await expect(loadReportManifest(filters, rows.length, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(transport).not.toHaveBeenCalled();
  });

  it('rejects 1,001 before reading when known, and does not adopt a truncated 1,000-row response if the count has grown', async () => {
    await expect(loadReportManifest(filters, 1001)).rejects.toThrow('1,000件');
    expect(transport).not.toHaveBeenCalled();
    const rowsAtCeiling = [...rows, ...Array.from({ length: 499 }, (_, i) => ({ ...rows[0], id: `extra-${i}` }))];
    transport.mockResolvedValueOnce(respond(rowsAtCeiling, 0, 1001));
    await expect(loadReportManifest(filters, 1000)).rejects.toThrow('1,000件');
  });

  it('gets the AI count through a separate HEAD-only request', async () => {
    transport.mockResolvedValueOnce(new Response(null, { headers: { 'Content-Range': '0-16/17' } }));
    await expect(loadReportAiCount(filters.organizationId)).resolves.toBe(17);
    expect(callUrl().pathname).toBe('/rest/v1/ai_import_candidates');
    expect(callUrl().searchParams.get('organization_id')).toBe('eq.synthetic-org');
    expect(transport.mock.calls[0][1]?.method).toBe('HEAD');
  });
});

describe('page boundaries and export consistency (#329)', () => {
  it.each([0, 1, 500, 501])('reads every stable same-name row exactly once at total %i', async total => {
    const expected = rows.slice(0, total);
    const ids: string[] = [];
    for (let page = 0; page === 0 || page * 50 < total; page++) {
      const offset = page * 50;
      transport.mockResolvedValueOnce(total
        ? respond(expected.slice(offset, offset + 50), offset, total)
        : new Response('[]', { headers: { 'Content-Range': '*/0' } }));
      const result = await loadReportPage(filters, page);
      expect(result.total).toBe(total);
      expect(offsetOf(transport.mock.calls[page][0])).toBe(offset);
      expect(callUrl(page).searchParams.get('order')).toBe('clients(name).desc,id.asc');
      ids.push(...result.reports.map(row => row.id));
    }
    expect(ids).toEqual(expected.map(row => row.id));
  });

  it('rejects an export after a same-count update shifts a page boundary', async () => {
    const original = await loadReportManifest(filters, rows.length);
    const changed = [{ ...rows[0], id: 'report-0000-new' }, ...rows.slice(0, -1)];
    transport.mockResolvedValueOnce(respond(changed, 0, changed.length));
    const refreshed = await loadReportManifest(filters, rows.length);
    expect(() => assertSameReportManifest(original, refreshed)).toThrow();
  });
  it('reads exact transition states without the obsolete status predicate, retaining tenant/shift/date scope', async () => {
    transport.mockResolvedValueOnce(respond([{ ...rows[0], status: 'approved' }], 0, 1));
    const scoped = { ...filters, filterShiftId: 'shift', startDate: '2026-10-01', onlyPending: true };
    await expect(readTransitionStates(scoped, [rows[0].id])).resolves.toEqual({ pending: 0, approved: 1, remanded: 0 });
    const query = callUrl().searchParams;
    expect(query.getAll('status')).toEqual(['neq.draft']);
    expect(query.get('id')).toBe('in.(report-0000)');
    expect(query.get('clients.organization_id')).toBe('eq.synthetic-org');
    expect(query.get('matching_shift.shift_id')).toBe('eq.shift');
    expect(query.get('start_at')).toBe('gte.2026-10-01T00:00:00');
  });

  it('does not interpret a missing or foreign target as an approved transition', async () => {
    transport.mockResolvedValueOnce(respond([], 0, 0));
    await expect(readTransitionStates(filters, [rows[0].id])).resolves.toBeNull();
    transport.mockResolvedValueOnce(respond([{ ...rows[0], clients: { ...rows[0].clients, organization_id: 'foreign' } }], 0, 1));
    await expect(readTransitionStates(filters, [rows[0].id])).rejects.toThrow();
  });

});

// Opt-in CPU and serialization timings. The existing transport never opens a socket.
it.runIf(process.env.REPORT_TIMING === '1')('compares selected CSV verification with full-manifest rereads (#764)', async () => {
  const { loadReportValues, loadExportTemplates, snapshotExportReports } = await import('./reportExportData');
  const { buildReportsCsv } = await import('./reportsExport');
  const { REPORT_MUTATION_LIMIT } = await import('./reportListData');
  expect(REPORT_MUTATION_LIMIT).toBe(100);
  for (const size of [1, 50, 51, 100, 1000]) {
    const source = Array.from({ length: size }, (_, i) => ({
      ...rows[0], id: `r${String(i).padStart(4, '0')}`, end_at: '2026-10-01T01:00:00Z', created_at: rows[0].updated_at,
    }));
    const ids = source.map(row => row.id);
    const originalVersion = source[0].updated_at;
    transport.mockImplementation(async input => {
      const { pathname, searchParams } = new URL(String(input));
      const requested = (column: string) => searchParams.get(column)?.slice(4, -1).split(',');
      if (pathname.endsWith('/report_values')) {
        return Response.json(requested('report_id')!.reverse().map(report_id => ({ report_id, data: { _helpers: [report_id] } })));
      }
      if (pathname.endsWith('/form_templates')) return Response.json([]);
      if (!pathname.endsWith('/reports')) throw new Error('unexpected table');
      const selected = requested('id');
      const current = selected ? selected.map(id => source[Number(id.slice(1))]) : source;
      return respond(current.slice(0, Number(searchParams.get('limit'))), 0, current.length);
    });
    async function run(full: boolean, change?: 'before' | 'after' | 'added') {
      transport.mockClear();
      source[0].updated_at = originalVersion;
      const times: number[] = [];
      const reads: number[] = [];
      let previous = performance.now();
      let calls = 0;
      const step = () => {
        const now = performance.now();
        times.push(now - previous);
        previous = now;
        reads.push(transport.mock.calls.length - calls);
        calls = transport.mock.calls.length;
      };
      const page = await loadReportPage(filters, 0);
      step();
      const all = await loadReportManifest(filters, page.total);
      const pinned = snapshotExportReports(all, all.map(row => row.id));
      step();
      const check = async () => {
        if (full) assertSameReportManifest(pinned, await loadReportManifest(filters, page.total));
        else await revalidateSelectedReports(filters, pinned);
      };
      if (change === 'added') source.push({ ...source[0], id: 'r9999' });
      if (change === 'before') source[0].updated_at = '2026-10-02T00:00:00Z';
      await check();
      step();
      // Skip confirmation and audit I/O in both branches. No downloads.
      const templates = await loadExportTemplates(pinned.map(row => row.clients.id));
      step();
      const values = await loadReportValues(pinned);
      step();
      const csv = buildReportsCsv(values, templates);
      step();
      if (change === 'after') source[0].updated_at = '2026-10-02T00:00:00Z';
      await check();
      step();
      times.push(times.reduce((sum, value) => sum + value, 0));
      expect(page.reports).toHaveLength(Math.min(size, 50));
      expect(pinned.map(row => row.id)).toEqual(ids);
      const lines = csv.split('\n').slice(1);
      expect(lines.map(row => row.split(',')[0])).toEqual(ids);
      expect(lines.map(row => row.split(',')[4])).toEqual(ids);
      const batches = Math.ceil(size / 50);
      expect(reads).toEqual([1, 1, full ? 1 : batches, 1, batches, 0, full ? 1 : batches]);
      return { times, reads, csv };
    }
    const control = await run(false);
    const candidate = await run(true);
    expect(candidate.csv).toBe(control.csv);
    for (const full of [false, true]) {
      for (const change of ['before', 'after'] as const) await expect(run(full, change)).rejects.toThrow(/検索結果が変わった/);
    }
    if (size === 51) {
      // A newly matching row must not enlarge the explicit original selection.
      expect((await run(false, 'added')).csv).toBe(control.csv);
      source.pop();
      await expect(run(true, 'added')).rejects.toThrow(/検索結果が変わった/);
      source.pop();
    }
    const samples: number[][][] = [[], []];
    for (let i = 0; i < 30; i++) {
      for (const full of i % 2 ? [true, false] : [false, true]) {
        const result = await run(full);
        expect(result.csv).toBe(control.csv);
        samples[Number(full)].push(result.times);
      }
    }
    const timings = samples.map(group => group[0].map((_, index) => {
      const sorted = group.map(row => row[index]).sort((a, b) => a - b);
      return [sorted[14], sorted[28]].map(value => Number(value.toFixed(4)));
    }));
    console.info('reportTiming', JSON.stringify({ size, reads: [control.reads, candidate.reads], timings }));
  }
}, 90_000);
