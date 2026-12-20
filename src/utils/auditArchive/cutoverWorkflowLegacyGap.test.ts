import { describe, expect, it, vi } from 'vitest';
import { issueControl, verifyRestoredDatabase } from '../../../scripts/audit/cutover-control.mjs';
import { inventorySummary, readInventory } from '../../../scripts/audit/cutover-inventory.mjs';
import { compareLegacy } from '../../../scripts/audit/legacy-compare.mjs';
import { archiveHealth, archivePrefix, loadControl, readExactArchiveObject, readPreservedArchive, runArchive, type Manifest } from './publisher';
import { encode, sha256, type Cursor, type Event, type Head, type Item, type ObjectRef, type Source, type Store } from './contracts';

const fixtureTime = '2026-10-25T01:30:00.123456Z';
const cutoverId = '15100000-0000-4000-8000-000000000001';
const organization = '15100000-0000-4000-8000-000000000002';
const uuid = (value: number) => `15100000-0000-4000-8000-${String(value).padStart(12, '0')}`;
const emptyCursorId = '00000000-0000-0000-0000-000000000000';

type Stored = { ref: ObjectRef; bytes: Buffer };

class FixtureObjectStore implements Store {
  private readonly objects = new Map<string, Stored>();
  private generation = BigInt(Number.MAX_SAFE_INTEGER);
  readonly creates: string[] = [];
  readonly pinnedReads: ObjectRef[] = [];

  async list(prefix: string) {
    return { names: [...this.objects.keys()].filter((name) => name.startsWith(prefix)).sort() };
  }

  async read(name: string, generation?: string) {
    const found = this.objects.get(name);
    if (!found || (generation !== undefined && found.ref.generation !== generation)) return null;
    if (generation !== undefined) this.pinnedReads.push({ ...found.ref });
    return { ref: { ...found.ref }, bytes: Buffer.from(found.bytes) };
  }

  async create(name: string, bytes: Buffer) {
    const existing = this.objects.get(name);
    if (existing) {
      expect(existing.bytes.equals(bytes)).toBe(true);
      return { ref: { ...existing.ref }, bytes: Buffer.from(existing.bytes) };
    }
    const ref = { name, generation: String(++this.generation), digest: sha256(bytes), size: String(bytes.length) };
    this.creates.push(name);
    this.objects.set(name, { ref: { ...ref }, bytes: Buffer.from(bytes) });
    return { ref, bytes: Buffer.from(bytes) };
  }
}

function fixtureSource(run: string, rows: Item[], initialPositions: Record<string, string>, includeV1: boolean) {
  function key(item: Item): Cursor {
    return [item.kind, item.scope, item.sequence, item.kind === 'head' ? emptyCursorId : item.id];
  }
  const record = vi.fn<Source['record']>(async () => {});
  const cache = vi.fn<Source['cache']>(async () => {});
  const source: Source = {
    async begin(positions, withV1) {
      expect(positions).toEqual(initialPositions);
      expect(withV1).toBe(includeV1);
      return run;
    },
    async page(id, after) {
      expect(id).toBe(run);
      const previous = rows.findIndex((row) => JSON.stringify(key(row)) === JSON.stringify(after));
      if (after !== null) expect(previous).toBeGreaterThanOrEqual(0);
      const offset = previous + 1;
      const items = rows.slice(offset, offset + 200);
      const tail = items.at(-1);
      return { items, more: offset + items.length < rows.length, cursor: tail ? key(tail) : after };
    },
    record,
    cache,
  };
  return { source, record, cache };
}

function legacyRow(index: number) {
  return {
    id: uuid(1_000 + index), event_id: uuid(10_000 + index), organization_id: index <= 501 ? null : organization,
    actor_id: null, action_type: 'fixture.archive.workflow', resource_type: 'test', resource_id: null,
    outcome: 'success', request_id: null, session_id: null, reason: '合成', created_at: fixtureTime,
    details: { counter: index }, ip_hash: null, user_agent: null, previous_hash: null, event_hash: null, integrity_version: 1,
  };
}

function legacyEvent(row: ReturnType<typeof legacyRow>): Event {
  const inventory = ['audit-inventory:2', ...Object.values(row), null, null, null];
  return {
    kind: 'v1', version: 1, id: row.id, eventId: row.event_id, scope: row.organization_id ? `org:${row.organization_id}` : 'global',
    sequence: '0', hash: null, previousHash: null, cutoverId: null, canonical: null, inventory: encode(inventory).toString('base64'),
  };
}

function currentEvent(index: number, sequence: string, previousHash: string): Event {
  const row = { ...legacyRow(600 + index), organization_id: null, previous_hash: previousHash, integrity_version: 2 };
  const values = Object.values(row);
  const canonical = encode([2, cutoverId, 'global', sequence, row.id, row.event_id, ...values.slice(2, 15), previousHash]);
  const hash = sha256(canonical);
  const inventory = ['audit-inventory:2', ...values.slice(0, 16), hash, 2, 'global', sequence, cutoverId];
  return {
    kind: 'v2', version: 2, id: row.id, eventId: row.event_id, scope: 'global', sequence, hash,
    previousHash, cutoverId, canonical: canonical.toString('base64'), inventory: encode(inventory).toString('base64'),
  };
}

function head(event: Event): Head {
  return { kind: 'head', scope: event.scope, sequence: event.sequence, hash: event.hash!, cutoverId };
}

describe('audit #150/#151: isolated publisher/operator/restore contracts', () => {
  it('records a legacy export gap without dropping a recoverable v1 row or post-cutover coverage', async () => {
    // Only database IO and the store are fixtures. The manual SQL, real job
    // drain, logical pg_restore and deployed IAM are not exercised here.
    const store = new FixtureObjectStore();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline fixture: network is not allowed'));
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-25T02:00:00Z'));
    try {
      const oldRows = Array.from({ length: 502 }, (_, index) => legacyRow(index + 1));
      // One known row was absent from both historical exports but is still
      // present in the fixed v1 source. These are read-only historical fixtures.
      const historicalExports = [oldRows.slice(0, 500), oldRows.slice(501)];
      const fixedRows = oldRows.map(legacyEvent);
      const summary = inventorySummary(readInventory(fixedRows));
      const prepared = {
        schema: 'audit-control:1', environment: 'local', cutoverId: 'pre-cutover', baselineFinalized: false,
        baseline: null, monitoringStartedAt: '2026-10-25T00:00:00Z',
      } as const;
      const prePin = await store.create('control/local/preparation.json', encode(prepared));
      const provisionalControl = await loadControl(store, prePin.ref, 'local');
      expect(provisionalControl.baselineFinalized).toBe(false);

      const inventoryRun = uuid(901);
      const inventory = fixtureSource(inventoryRun, fixedRows, {}, true);
      await expect(runArchive(store, inventory.source, provisionalControl)).resolves.toEqual({ status: 'inventory', archived: '502' });
      expect(inventory.record).toHaveBeenCalledExactlyOnceWith('inventory', '502');
      const listed = await store.list(`${archivePrefix(provisionalControl)}manifests/`);
      expect(listed.names).toHaveLength(4);
      const receipts = await Promise.all(listed.names.map(async (name) => (await store.read(name))!.ref));
      const inventories: Item[] = [];
      for (const ref of receipts.slice(0, -1)) {
        const receipt = JSON.parse((await readExactArchiveObject(store, ref)).bytes.toString()) as Manifest;
        expect(receipt).toMatchObject({ kind: 'chunk', run: inventoryRun });
        const chunk = await readExactArchiveObject(store, receipt.chunk!);
        inventories.push(...JSON.parse(chunk.bytes.toString()).items);
      }
      expect(new Set(inventories.map((item) => item.kind === 'head' ? '' : item.id)).size).toBe(502);
      // Two per-generation comparisons keep missing-from-one and missing-from-all distinct.
      const matched = historicalExports.map((events) => compareLegacy(
        JSON.stringify({ schema: 'audit-chunk:1', items: inventories }),
        JSON.stringify({ schemaVersion: 1, events }),
      ));
      expect(matched).toEqual([
        expect.objectContaining({ matched: '500', differences: '0', missingColumns: '0', unknownRows: '0', duplicateRows: '0', absentFromThisExport: '2' }),
        expect.objectContaining({ matched: '1', differences: '0', missingColumns: '0', unknownRows: '0', duplicateRows: '0', absentFromThisExport: '501' }),
      ]);
      const legacyIds = new Set(historicalExports.flatMap((events) => events.map((event) => event.id)));
      expect(legacyIds.size).toBe(501);
      expect(inventories.flatMap(item => item.kind === 'v1' && !legacyIds.has(item.id) ? [item.id] : []))
        .toEqual([oldRows[500].id]);

      // This boundary is explicitly a local fixture, not a real drain/migration record.
      const evidence = Object.fromEntries(['aDeployment','bDeployment','backupFreshness','oldJobsDrained','legacyExportsReviewed','migrationApplied','approval']
        .map((gate) => [gate, sha256(encode({ scope: 'test-fixture-only', gate }))]));
      const pins = await issueControl(store, {
        schema: 'audit-cutover-plan:1', environment: 'local', cutoverId, evidenceDigest: sha256(encode(evidence)), evidence,
        boundary: { cutoverId, ...summary, at: '2026-10-25T01:40:00Z' },
        snapshotStartedAt: '2026-10-25T01:50:00Z', monitoringStartedAt: '2026-10-25T02:00:00Z',
        inventoryRun, inventoryReceipts: receipts, previousControl: prePin.ref,
      });
      expect(pins).toMatchObject({ enabled: false, historicalVerdict: 'unresolved' });
      expect(BigInt(pins.control.generation)).toBeGreaterThan(BigInt(Number.MAX_SAFE_INTEGER));
      const baseline = JSON.parse((await readExactArchiveObject(store, pins.baseline)).bytes.toString());
      expect(baseline).toMatchObject({ v1Count: '502', v1Digest: summary.v1Digest,
        inventoryReceipt: receipts.at(-1), historicalVerdict: 'unresolved' });
      const classified = JSON.parse((await readExactArchiveObject(store, baseline.classification)).bytes.toString());
      expect(classified.scopes).toEqual(expect.arrayContaining([
        expect.objectContaining({ scope: 'global', count: '501' }),
        expect.objectContaining({ scope: `org:${organization}`, count: '1' }),
      ]));
      expect(store.pinnedReads).toContainEqual(pins.control);
      const writer = await loadControl(store, pins.control, 'local');

      const first = currentEvent(51, '1', `GENESIS:v2:${cutoverId}:global`);
      const firstRun = fixtureSource(uuid(902), [head(first), first], {}, false);
      await expect(runArchive(store, firstRun.source, writer)).resolves.toEqual({ status: 'complete', archived: '1' });
      expect(firstRun.record).toHaveBeenCalledExactlyOnceWith('complete', '1');
      const confirmed = await readPreservedArchive(store, pins.control, 'local');
      expect(confirmed.positions.get('global')).toEqual({ sequence: '1', hash: first.hash });
      expect(confirmed.baselineRef).toEqual(pins.baseline);
      await expect(archiveHealth(store, writer)).resolves.toEqual({ critical: false, category: 'archive_current' });

      // Fresh source has no cached state and must take the last committed position from object storage.
      const second = currentEvent(52, '2', first.hash!);
      const secondRun = fixtureSource(uuid(903), [head(second), second], { global: '1' }, false);
      await expect(runArchive(store, secondRun.source, writer)).resolves.toEqual({ status: 'complete', archived: '1' });
      const final = await readPreservedArchive(store, pins.control, 'local');
      expect(final).toMatchObject({ v1Count: summary.v1Count, v1Digest: summary.v1Digest, baselineRef: pins.baseline, ordinal: '4' });
      expect(final.positions.get('global')).toEqual({ sequence: '2', hash: second.hash });
      expect([...final.inventory.keys()]).toEqual(['global/1', 'global/2']);
      expect(store.pinnedReads).toContainEqual(final.manifestRef);
      const external = { cutoverId, ordinal: final.ordinal, v1Count: final.v1Count, v1Digest: final.v1Digest,
        heads: [...final.positions].map(([scope, position]) => ({ scope, ...position, cutoverId })) };
      const restoredFixture = { cutoverId, ...summary, heads: [head(second)] };
      expect(verifyRestoredDatabase(external, restoredFixture)).toEqual({ status: 'consistent', ordinal: '4', automaticReset: false });
      expect(new Set(store.creates).size).toBe(store.creates.length);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      fetchSpy.mockRestore();
    }
  });
});
