import { beforeEach, expect, it, vi } from 'vitest';
import { exportReportsAsCsv, exportReportsAsJson, getActiveOrganizationIds } from './export';
import { getBackupRecords, triggerDailyBackup } from '@/app/actions/backup';

const mock = vi.hoisted(() => ({ from: vi.fn(), put: vi.fn(), read: vi.fn() }));
vi.mock('@/utils/supabase/serviceRole', () => ({ serviceRoleForBackup: () => ({ from: mock.from }) }));
vi.mock('@/utils/supabase/auth', () => ({ assertOrgPermission: async () => ({ userId: 'test' }) }));
vi.mock('@/utils/supabase/audit', () => ({ recordAuditEvent: vi.fn() }));
vi.mock('@/utils/log', () => ({ logError: vi.fn() }));
vi.mock('./backupFailure', () => ({ notifyAutomaticBackupFailure: vi.fn() }));
vi.mock('./upload', () => ({ isGcsBackupConfigured: () => true, uploadToGCS: mock.put, readGCSFile: mock.read }));

const tables = ['organizations', 'clients', 'form_templates', 'reports'] as const;
type Table = typeof tables[number];
type Limit = Table | 'all' | 'none';
type Row = Record<string, unknown>;
type Store = Record<Table, Row[]>;
const L = 3;
const series = (n: number) => Array.from({ length: n }, (_, i) => i);
const localStart = new Date(2026, 10, 1).getTime();
const iso = (ms: number) => new Date(ms).toISOString();
const first = iso(localStart);
const following = new Date(2026, 11, 1).toISOString();
const name = (id: string) => '利用者,"' + id + '"';
const value = (id: string) => '合成,\n"' + id + '"';

function report(id: string, client: string, time = first) {
  return {
    id, client_id: client, start_at: time, end_at: time, deleted_at: null,
    created_at: time, updated_at: time, status: 'approved',
    helper: { name: '担当' + client }, clients: { name: name(client) },
    report_values: { data: { q: value(id) } },
  };
}

// Build ledgers from intended identities, never by reading back the query results.
function fixture(axis: Table, n: number) {
  const db: Store = { organizations: [], clients: [], form_templates: [], reports: [] };
  const orgs = series(axis === 'organizations' ? n : 1).map(i => 'o' + i);
  const csv = new Map<string, string[][]>();
  const json = new Map<string, string[][]>();
  for (const org of orgs) {
    db.organizations.push({ id: org, deleted_at: null });
    csv.set(org, []);
    json.set(org, []);
    const clients = axis === 'clients' ? n : axis === 'form_templates' ? 7 : 1;
    const templates = axis === 'form_templates' ? n : axis === 'clients' ? 0 : 1;
    for (const i of series(clients)) {
      const client = org + 'c' + i;
      db.clients.push({ id: client, organization_id: org, name: name(client), deleted_at: null,
        archived_at: i === 0 ? first : null });
      if (i < templates) db.form_templates.push({ client_id: client, schema: [{ id: 'q', label: '問' + client }] });
      for (const j of series(axis === 'reports' ? n : 1)) {
        const id = client + 'r' + j;
        db.reports.push(report(id, client));
        csv.get(org)!.push([id, name(client), first, '担当' + client, i < templates ? '問' + client : 'q', value(id)]);
        json.get(org)!.push([id, client, name(client), first, '担当' + client, value(id)]);
      }
    }
    db.clients.push({ id: 'deleted' + org, organization_id: org, deleted_at: first });
    db.reports.push(report('hidden' + org, 'deleted' + org),
      { ...report('deleted' + org, org + 'c0'), deleted_at: first });
  }
  db.organizations.push({ id: 'removed', deleted_at: first });
  return { db, orgs, csv, json };
}

// Post-filter, post-order limit, with ties retaining input order in this stub only.
function connect(db: Store, limit: Limit, fail?: Table, after?: (table: Table) => void) {
  const reads: [Table, number, number][] = [];
  let last = 0;
  mock.from.mockImplementation((table: Table) => {
    const start = performance.now();
    let rows = [...db[table]];
    const query = {
      select: () => query,
      eq(key: string, v: unknown) { rows = rows.filter(r => r[key] === v); return query; },
      is(key: string, v: unknown) { return query.eq(key, v); },
      in(key: string, ids: string[]) { rows = rows.filter(r => ids.includes(String(r[key]))); return query; },
      gte(key: string, v: string) { rows = rows.filter(r => String(r[key]) >= v); return query; },
      lt(key: string, v: string) { rows = rows.filter(r => String(r[key]) < v); return query; },
      order(key: string, { ascending }: { ascending: boolean }) {
        rows.sort((a, b) => String(a[key]).localeCompare(String(b[key])) * (ascending ? 1 : -1));
        return query;
      },
      then(resolve: (result: unknown) => void) {
        const data = rows.slice(0, limit === table || limit === 'all' ? L : rows.length);
        last = performance.now();
        reads.push([table, data.length, Math.round((last - start) * 1000)]);
        after?.(table);
        resolve(table === fail ? { error: { code: 'synthetic' } } : { data });
      },
    };
    return query;
  });
  return { reads, last: () => last };
}

// Newlines in a quoted cell are data. JSON escapes its own line breaks.
function parseCsv(text: string) {
  if (!text) return [];
  const rows: string[][] = [];
  let cells: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && (ch === ',' || ch === '\n')) {
      cells.push(cell);
      cell = '';
      if (ch === '\n') { rows.push(cells); cells = []; }
    } else cell += ch;
  }
  expect(quoted).toBe(false);
  rows.push([...cells, cell]);
  expect(rows[0][0]).toBe('id');
  return rows.slice(1).map(cols => {
    expect(cols).toHaveLength(9);
    const data = JSON.parse(cols[6]);
    const keys = Object.keys(data);
    expect(keys).toHaveLength(1);
    return [cols[0], cols[1], cols[2], cols[4], keys[0], data[keys[0]] as string];
  });
}

function parseJson(text: string, org: string) {
  const data = JSON.parse(text);
  expect(data).toMatchObject({ organization_id: org, year: 2026, month: 11, record_count: data.records.length });
  return data.records.map((r: ReturnType<typeof report>) =>
    [r.id, r.client_id, r.clients.name, r.start_at, r.helper.name, r.report_values.data.q]) as string[][];
}

function compare(expected: string[][], actual: string[][]) {
  const ids = new Set(actual.map(r => r[0]));
  expect(ids.size).toBe(actual.length);
  const ledger = new Map(expected.map(r => [r[0], r]));
  const wrong: string[] = [];
  for (const row of actual) {
    const target = ledger.get(row[0]);
    expect(target).toBeDefined();
    if (JSON.stringify(row) !== JSON.stringify(target)) {
      expect(row.filter((_, i) => i !== 4)).toEqual(target!.filter((_, i) => i !== 4));
      expect(row[4]).toBe('q');
      wrong.push(row[0]);
    }
  }
  return { wanted: expected.length, got: actual.length, missing: [...ledger.keys()].filter(k => !ids.has(k)), wrong };
}

beforeEach(() => { vi.resetAllMocks(); });
for (const axis of tables) {
  it.each([0, 2, 3, 4, 7])('characterizes ' + axis + ' at %i', async n => {
    const { db, orgs, csv, json } = fixture(axis, n);
    for (const limit of ['none', axis, 'all'] as const) {
      for (const format of ['csv', 'json'] as const) {
        const expected = format === 'csv' ? csv : json;
        const log = [];
        for (const pass of [1, 2]) {
          const meter = connect(db, limit);
          const start = performance.now();
          const ids = await getActiveOrganizationIds();
          const actual: string[][] = [];
          let bytes = 0, outputUs = 0;
          for (const org of ids) {
            const text = format === 'csv' ? await exportReportsAsCsv(org) : await exportReportsAsJson(org, 2026, 11);
            outputUs += Math.round((performance.now() - meter.last()) * 1000);
            bytes += Buffer.byteLength(text);
            const rows = format === 'csv' ? parseCsv(text) : parseJson(text, org);
            expect(rows.every(r => r[0].startsWith(org + 'c'))).toBe(true);
            actual.push(...rows);
          }
          const elapsedUs = Math.round((performance.now() - start) * 1000);
          expect(ids).toEqual(limit !== 'none' && axis === 'organizations' ? orgs.slice(0, L) : orgs);
          const ledger = [...expected.values()].flat();
          const diff = compare(ledger, actual);
          const capped = limit === 'all' || (limit === axis && axis !== 'form_templates');
          expect(diff.missing).toEqual(capped ? ledger.slice(L).map(r => r[0]) : []);
          const lostLabels = limit === 'form_templates' && format === 'csv' ? ledger.slice(L, n) : [];
          expect(diff.wrong).toEqual(lostLabels.map(r => r[0]));
          log.push({ pass, ...diff, bytes, elapsedUs, outputUs, reads: meter.reads });
        }
        if (process.env.EXPORT_TIMING === '1') console.log('EXPORT759 ' + JSON.stringify({ axis, n, limit, format, log }));
      }
    }
  });
}

it('uses the local calendar month, retaining archived clients but excluding deleted data', async () => {
  const { db } = fixture('reports', 0);
  const before = iso(localStart - 1);
  const last = iso(Date.parse(following) - 1);
  for (const [id, time] of [['a', before], ['b', first], ['c', last], ['d', following]]) {
    db.reports.push(report(id, 'o0c0', time));
  }
  connect(db, 'none');
  expect(parseCsv(await exportReportsAsCsv('o0')).map(r => [r[0], r[2]]))
    .toEqual([['d', following], ['c', last], ['b', first], ['a', before]]);
  expect(parseJson(await exportReportsAsJson('o0', 2026, 11), 'o0').map(r => [r[0], r[3]]))
    .toEqual([['b', first], ['c', last]]);
});

for (const format of ['csv', 'json'] as const) {
  const run = async () => format === 'csv'
    ? parseCsv(await exportReportsAsCsv('o0'))
    : parseJson(await exportReportsAsJson('o0', 2026, 11), 'o0');

  it(format + ' returns a different subset if equal-time rows arrive reversed', async () => {
    const { db } = fixture('reports', 4);
    connect(db, 'all');
    expect((await run()).map(r => r[0])).toEqual(['o0c0r0', 'o0c0r1', 'o0c0r2']);
    db.reports.reverse();
    expect((await run()).map(r => r[0])).toEqual(['o0c0r3', 'o0c0r2', 'o0c0r1']);
  });

  it(format + ' observes a late insert on an existing client and misses a new client in the same change', async () => {
    const { db } = fixture('reports', 1);
    connect(db, 'none', undefined, table => {
      if (table !== 'clients') return;
      db.clients.push({ id: 'new', organization_id: 'o0', deleted_at: null });
      db.reports.push(report('late', 'o0c0'), report('other', 'new'));
    });
    expect((await run()).map(r => r[0])).toEqual(['o0c0r0', 'late']);
  });

  it(format + ' observes a time correction after reading clients', async () => {
    const { db } = fixture('reports', 1);
    connect(db, 'none', undefined, table => {
      if (table === 'clients') db.reports[0] = report('o0c0r0', 'o0c0', following);
    });
    const rows = await run();
    if (format === 'json') expect(rows).toEqual([]);
    else expect(rows.map(r => [r[0], r[2]])).toEqual([['o0c0r0', following]]);
  });

  it(format + ' rejects explicit query errors, even after a previous success', async () => {
    const { db } = fixture('reports', 1);
    connect(db, 'none');
    expect(await run()).toHaveLength(1);
    for (const table of tables) {
      connect(db, 'none', table);
      if (table === 'organizations') await expect(getActiveOrganizationIds()).rejects.toThrow();
      else if (table === 'form_templates' && format === 'json') expect(await run()).toHaveLength(1);
      else await expect(run()).rejects.toThrow();
    }
  });
}

it('manual export reports success for a capped subset, but stops before upload on explicit failure', async () => {
  const { db } = fixture('reports', 4);
  connect(db, 'all');
  expect(await triggerDailyBackup('o0')).toMatchObject({ ok: true, data: { records: 3 } });
  expect(mock.put).toHaveBeenCalledTimes(2);
  connect(db, 'all', 'reports');
  expect(await triggerDailyBackup('o0')).toMatchObject({ ok: false });
  expect(mock.put).toHaveBeenCalledTimes(2);
});

it('distinguishes quoted CSV records from line-based manual counts and reads', async () => {
  const { db } = fixture('reports', 1);
  db.reports[0].helper = { name: '担当\n者' };
  connect(db, 'none');
  expect(await triggerDailyBackup('o0')).toMatchObject({ ok: true, data: { records: 2 } });
  const csv = mock.put.mock.calls[0][2];
  expect(parseCsv(csv).map(r => [r[0], r[3]])).toEqual([['o0c0r0', '担当\n者']]);
  mock.read.mockResolvedValue(csv);
  const result = await getBackupRecords('o0', 'daily/o0/example.csv');
  expect(result.ok && result.data.length).toBe(2);
});

it('isolates a fourth client or template while holding the report count at one', async () => {
  const { db } = fixture('clients', 4);
  db.reports = [report('only', 'o0c3')];
  connect(db, 'all');
  expect(parseCsv(await exportReportsAsCsv('o0'))).toEqual([]);
  expect(parseJson(await exportReportsAsJson('o0', 2026, 11), 'o0')).toEqual([]);
  db.form_templates = db.clients.slice(0, 4).map(c => ({
    client_id: c.id, schema: [{ id: 'q', label: '問' + c.id }],
  }));
  connect(db, 'form_templates');
  expect(parseCsv(await exportReportsAsCsv('o0')).map(r => [r[0], r[4]])).toEqual([['only', 'q']]);
  connect(db, 'none');
  expect(parseCsv(await exportReportsAsCsv('o0')).map(r => [r[0], r[4]])).toEqual([['only', '問o0c3']]);
});
