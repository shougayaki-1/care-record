// Offline, synthetic measurement of the existing snapshot-page consumer and
// preservation comparator. No database, network, provider, or production config.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { encode, sha256, type Cursor, type Head, type Item } from '@/utils/auditArchive/contracts';
import { readSnapshotPages } from '@/utils/auditVerification/pages';
import { comparePreservation } from '@/utils/auditVerification/preservation';

const MAX_PAGE_ROWS = 500;
// Conservative fixture ceiling, not a reimplementation or measurement of
// PostgreSQL jsonb::text (the SQL cap is 512 KiB).
const MOCK_PAGE_BYTES = 480 * 1024;
const PAGE_WRAPPER_RESERVE_BYTES = 512;
const EVENTS_PER_SCOPE = 25_000;
const UNARCHIVED_PER_SCOPE = 500;
const CUTOVER = '15200000-0000-4000-8000-000000000111';
const TIME = '2026-01-01T00:00:00.000000Z';
const uuid = (prefix: string, n: number) => `${prefix}-0000-4000-8000-${String(n).padStart(12, '0')}`;
const organizations = [null, ...[1, 2, 3].map(n => uuid('22222222', n))];
const headId = '00000000-0000-0000-0000-000000000000';
const cursorOf = (item: Item): NonNullable<Cursor> =>
  [item.kind, item.scope, item.sequence, item.kind === 'head' ? headId : item.id];

function prepare() {
  const positions = new Map<string, { sequence: string; hash: string }>();
  const inventory = new Map<string, string>();
  const heads: Head[] = [];
  const events: Item[] = [];
  for (const [index, organization] of organizations.entries()) {
    const scope = organization ? `org:${organization}` : 'global';
    let previousHash = `GENESIS:v2:${CUTOVER}:${scope}`;
    for (let n = 1; n <= EVENTS_PER_SCOPE; n++) {
      const sequence = String(n);
      const rowNumber = index * EVENTS_PER_SCOPE + n;
      const id = uuid('15200000', rowNumber);
      const eventId = uuid('15300000', rowNumber);
      const metadata = { fixture: 'snapshot-pages', category: 'ordinary', partition: index };
      const canonical = encode([2, CUTOVER, scope, sequence, id, eventId, organization, null, 'synthetic',
        'test', null, 'success', null, null, null, TIME, metadata, null, null, previousHash]);
      const hash = sha256(canonical);
      const inventoryRow = encode(['audit-inventory:2', id, eventId, organization, null, 'synthetic', 'test', null,
        'success', null, null, null, TIME, metadata, null, null, previousHash, hash, 2, scope, sequence, CUTOVER]);
      events.push({ kind: 'v2', version: 2, scope, sequence, id, eventId, hash, previousHash, cutoverId: CUTOVER,
        inventory: inventoryRow.toString('base64'), canonical: canonical.toString('base64') });
      if (n <= EVENTS_PER_SCOPE - UNARCHIVED_PER_SCOPE) {
        inventory.set(`${scope}/${sequence}`, sha256(inventoryRow));
        if (n === EVENTS_PER_SCOPE - UNARCHIVED_PER_SCOPE) positions.set(scope, { sequence, hash });
      }
      previousHash = hash;
    }
    heads.push({ kind: 'head', scope, sequence: String(EVENTS_PER_SCOPE), hash: previousHash, cutoverId: CUTOVER });
  }
  const rows: Item[] = [...heads, ...events];
  const pages: Array<{ body: string; previous: Cursor }> = [];
  let previous: Cursor = null;
  let totalJsonBytes = 0;
  let maxPageBytes = 0;
  let maxPageRows = 0;
  for (let start = 0; start < rows.length;) {
    let end = start;
    let itemBytes = 0;
    while (end < rows.length && end - start < MAX_PAGE_ROWS) {
      const bytes = Buffer.byteLength(JSON.stringify(rows[end]), 'utf8') + 1;
      if (itemBytes + bytes + PAGE_WRAPPER_RESERVE_BYTES > MOCK_PAGE_BYTES) break;
      itemBytes += bytes;
      end++;
    }
    assert.ok(end > start, 'one fixture row exceeds the mock-page budget');
    const items = rows.slice(start, end);
    const cursor = cursorOf(items[items.length - 1]);
    const body = JSON.stringify({ items, cursor, more: end < rows.length });
    const size = Buffer.byteLength(body, 'utf8');
    assert.ok(size <= MOCK_PAGE_BYTES);
    totalJsonBytes += size;
    maxPageBytes = Math.max(maxPageBytes, size);
    maxPageRows = Math.max(maxPageRows, items.length);
    pages.push({ body, previous });
    previous = cursor;
    start = end;
  }
  const ref = { name: 'synthetic', generation: '1', size: '1', digest: 'a'.repeat(64) };
  const externalEvidence: Parameters<typeof comparePreservation>[1] = {
    cutoverId: CUTOVER, baselineRef: ref, v1Count: '0', v1Digest: sha256(Buffer.alloc(0)),
    positions, inventory, latestComplete: TIME, ordinal: '1', manifestDigest: ref.digest, manifestRef: ref,
  };
  return { pages, rows: rows.length, scopes: heads.length, maxPageRows, maxPageBytes, totalJsonBytes, externalEvidence };
}

function round(value: number) { return Math.round(value * 10) / 10; }
async function main() {
  const fixtureStart = performance.now();
  const fixture = prepare();
  const fixtureMs = performance.now() - fixtureStart;

  // Samples 1..3 are measured, with a separate first warm-up to reduce cold
  // initialization noise. The caller still sees each unaggregated sample.
  const samples = [];
  let peaks = 0;
  for (let attempt = 0; attempt < 4; attempt++) {
    let next = 0;
    let mockReadDecodeMs = 0;
    const allStart = performance.now();
    const result = await readSnapshotPages(async cursor => {
      const start = performance.now();
      const page = fixture.pages[next++];
      assert.ok(page, 'snapshot consumer requested a page beyond fixture');
      assert.deepEqual(cursor, page.previous, 'consumer must use preceding page cursor');
      const read: unknown = JSON.parse(page.body);
      mockReadDecodeMs += performance.now() - start;
      return read;
    }, Date.now() + 60_000);
    const pagingAndDecodeMs = performance.now() - allStart;
    const compareStart = performance.now();
    const comparison = comparePreservation(result.snapshot, fixture.externalEvidence);
    const compareMs = performance.now() - compareStart;

    assert.equal(result.pages, fixture.pages.length);
    assert.equal(result.snapshot.heads.size, fixture.scopes);
    assert.equal(result.snapshot.inventory.size, EVENTS_PER_SCOPE * fixture.scopes);
    assert.equal(comparison.archivedRows, String(fixture.scopes * (EVENTS_PER_SCOPE - UNARCHIVED_PER_SCOPE)));
    assert.equal(comparison.newerRows, String(fixture.scopes * UNARCHIVED_PER_SCOPE));
    assert.equal(comparison.v1Count, '0');
    peaks = Math.max(peaks, process.resourceUsage().maxRSS);
    if (attempt !== 0) samples.push({
      pagingAndDecodeMs: round(pagingAndDecodeMs), mockReadDecodeMs: round(mockReadDecodeMs),
      pagingConsumerApproxMs: round(pagingAndDecodeMs - mockReadDecodeMs), comparisonMs: round(compareMs),
      elapsedMs: round(pagingAndDecodeMs + compareMs),
      eventsPerSecond: round(fixture.scopes * EVENTS_PER_SCOPE * 1000 / (pagingAndDecodeMs + compareMs)),
    });
  }

  const summary = {
    kind: 'offline_v2_pages_and_comparison_only', node: process.version, arch: process.arch,
    rowsIncludingHeads: fixture.rows, scopes: fixture.scopes, pages: fixture.pages.length,
    maxPageRows: fixture.maxPageRows, maxPageBytes: fixture.maxPageBytes, totalJsonBytes: fixture.totalJsonBytes,
    archivedRows: fixture.externalEvidence.inventory.size, newerRows: fixture.scopes * UNARCHIVED_PER_SCOPE,
    fixtureMs: round(fixtureMs), processPeakRssKiB: peaks, samples,
  };
  console.log(JSON.stringify(summary, null, 2));
}

main().catch(error => { console.error(error); process.exitCode = 1; });
