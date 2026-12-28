import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { archiveHealth, archivePrefix, loadControl, readPreservedArchive, runArchive, type Manifest } from './publisher';
import { encode, sha256, type Control, type Cursor, type Event, type Head, type Item, type ObjectRef, type Source, type Store } from './contracts';

const cutover = '15000000-0000-4000-8000-000000000001';
class MemoryStore implements Store {
  objects = new Map<string, { ref: ObjectRef; bytes: Buffer }>();
  generations = BigInt('9007199254740993');
  beforeCreate?: (name: string) => Promise<void>;
  async list(prefix: string) { return { names: [...this.objects.keys()].filter(name => name.startsWith(prefix)) }; }
  async read(name: string, generation?: string) {
    const item = this.objects.get(name);
    return item && (!generation || item.ref.generation === generation) ? item : null;
  }
  async create(name: string, bytes: Buffer) {
    await this.beforeCreate?.(name);
    if (!this.objects.has(name)) this.objects.set(name, { bytes, ref: { name, generation: (++this.generations).toString(), digest: sha256(bytes), size: String(bytes.length) } });
    return this.objects.get(name)!;
  }
}
function v1(overrides: Partial<Event> = {}): Event {
  const event: Event = {
    kind: 'v1', version: 1, scope: 'global', sequence: '0', id: randomUUID(), eventId: randomUUID(), hash: null,
    previousHash: null, cutoverId: null, canonical: null, inventory: '', ...overrides,
  };
  const inventory = ['audit-inventory:2', event.id, event.eventId, null, null, 'fixture', 'audit', null, 'success', null, null,
    null, '2026-10-24T00:00:00.123456Z', { text: '改行\n日本語', empty: '', nil: null }, null, null, event.previousHash, event.hash, event.version, null, null, null];
  event.inventory = encode(inventory).toString('base64');
  return event;
}
function v2(sequence: string, previousHash: string): Event {
  const event = v1({ kind: 'v2', version: 2, sequence, cutoverId: cutover, previousHash });
  const inv = JSON.parse(Buffer.from(event.inventory, 'base64').toString());
  inv[19] = 'global'; inv[20] = sequence; inv[21] = cutover;
  const bytes = encode([2, cutover, 'global', sequence, event.id, event.eventId, ...inv.slice(3, 16), previousHash]);
  event.canonical = bytes.toString('base64'); event.hash = sha256(bytes); inv[17] = event.hash;
  event.inventory = encode(inv).toString('base64');
  return event;
}
const provisional = (): Control => ({ schema: 'audit-control:1', environment: 'local', cutoverId: 'pre-cutover', baselineFinalized: false, baseline: null, monitoringStartedAt: new Date().toISOString() });
async function enabled(store: MemoryStore, recomputationSettingsEvidence: string | null = null,
  environment: Control['environment'] = 'local', legacy?: Event): Promise<Control> {
  const preparation = { ...provisional(), environment };
  await runArchive(store, sourceFor(legacy ? [legacy] : []), preparation);
  const receipts = manifests(store, preparation);
  const receipt = receipts.at(-1)!;
  const saved = (await store.read(`archive/${environment}/pre-cutover/manifests/${receipt.ordinal}.json`))!;
  const count = receipt.v1Count!;
  const scopes = legacy ? [{scope:legacy.scope,count}] : [];
  const prefix = `control/${environment}/${cutover}/`;
  const classification = await store.create(`${prefix}classification.json`,encode({ schema:'audit-v1-classification:1',historicalVerdict:'unresolved',v1Count:count,v1Digest:receipt.v1Digest,scopes,counts:{},anomalyParts:[],evidenceDigest:'b'.repeat(64),recomputationSettingsEvidence }));
  const baseline = await store.create(`${prefix}baseline.json`, encode({ schema: 'audit-baseline:1', environment, cutoverId: cutover, v1Count:count, v1Digest: receipt.v1Digest, inventoryReceipt: saved.ref, historicalVerdict: 'unresolved',classification:classification.ref,evidenceDigest:'b'.repeat(64),boundary:{cutoverId:cutover,v1Count:count,v1Digest:receipt.v1Digest,at:'2026-01-01T00:00:00.000000Z'} }));
  return { ...preparation, cutoverId: cutover, baselineFinalized: true, baseline: baseline.ref };
}
function sourceFor(items: Item[], failCache = false): Source & { caches: string[]; begins: number } {
  let index = 0;
  return {
    caches: [], begins: 0, async record() {},
    async begin() { this.begins++; index = 0; return randomUUID(); },
    async page(run, cursor) {
      expect(run).toMatch(/^[0-9a-f-]{36}$/);
      if (cursor) {
        const found = items.findIndex(item => item.kind === cursor[0] && item.scope === cursor[1] && item.sequence === cursor[2] && (item.kind === 'head' || item.id === cursor[3]));
        if (found >= 0) index = found + 1;
      }
      const pageItems = items.slice(index, index + 200); index += pageItems.length;
      const last = pageItems.at(-1);
      const nextCursor: Cursor = last ? [last.kind, last.scope, last.sequence, last.kind === 'head' ? '00000000-0000-0000-0000-000000000000' : last.id] : cursor;
      return { items: pageItems, cursor: nextCursor, more: index < items.length };
    },
    async cache(ordinal) { if (failCache) throw new Error('private DB failure'); this.caches.push(ordinal); },
  };
}
function events(count: number): Item[] {
  let previous = `GENESIS:v2:${cutover}:global`;
  const rows: Event[] = [];
  for (let i = 1; i <= count; i++) { const event = v2(String(i), previous); rows.push(event); previous = event.hash!; }
  const head: Head = { kind: 'head', scope: 'global', sequence: String(count), hash: previous, cutoverId: cutover };
  return [head, ...rows];
}
function manifests(store: MemoryStore, control: Control) {
  return [...store.objects.entries()].filter(([name]) => name.startsWith(`${archivePrefix(control)}manifests/`)).map(([, value]) => JSON.parse(value.bytes.toString()) as Manifest);
}

describe('immutable audit preservation', () => {
  it('preserves JSON and gzip ranges together across resume, weekly read and restore', async () => {
    const { exactChunk, verifyRestoredDatabase } = await import('../../../scripts/audit/cutover-control.mjs');
    const { inspectPreservation } = await import('@/utils/auditVerification/inspect');
    const store = new MemoryStore();
    const control = await enabled(store);
    const root = await store.create('control/local/root.json', encode(control));
    const first = events(80);
    expect(await runArchive(store, sourceFor(first), control)).toEqual({ status: 'complete', archived: '80' });
    const last = first.at(-1) as Event;
    let previous = last.hash!;
    const further: Event[] = [];
    for (let sequence = 81; sequence <= 160; sequence++) {
      const row = v2(String(sequence), previous);
      further.push(row); previous = row.hash!;
    }
    const head: Head = { kind: 'head', cutoverId: cutover, sequence: '160', scope: 'global', hash: previous };
    const added = [head, ...further];
    const before = manifests(store, control).filter(value => value.chunk).map(value => value.chunk!);
    expect(before).toHaveLength(1);
    expect(before[0].name).toMatch(/\.json$/);
    const beforeBytes = Buffer.from((await store.read(before[0].name, before[0].generation))!.bytes);
    expect(await runArchive(store, sourceFor(added), control, undefined, { chunkFormat: 'gzip', gzipApprovedCutoverId: cutover }))
      .toEqual({ status: 'complete', archived: '80' });
    const compressed = manifests(store, control).find(value => value.chunk?.name.endsWith('.json.gz'))!.chunk!;
    const object = (await store.read(compressed.name, compressed.generation))!;
    const uncompressed = new MemoryStore();
    const uncompressedControl = await enabled(uncompressed);
    await runArchive(uncompressed, sourceFor(first), uncompressedControl);
    await runArchive(uncompressed, sourceFor(added), uncompressedControl);
    const rawRef = manifests(uncompressed, uncompressedControl).filter(value => value.chunk).at(-1)!.chunk!;
    const raw = (await uncompressed.read(rawRef.name, rawRef.generation))!.bytes;
    expect(gunzipSync(object.bytes).equals(raw)).toBe(true);
    expect(object.bytes.length).toBeLessThan(raw.length);
    expect(compressed).toEqual({ ...object.ref, digest: sha256(object.bytes), size: String(object.bytes.length) });
    expect((await store.read(before[0].name, before[0].generation))!.bytes).toEqual(beforeBytes);
    expect(await exactChunk(store, archivePrefix(control), compressed)).toEqual(JSON.parse(raw.toString()));
    expect(await exactChunk(store, archivePrefix(control), before[0])).toEqual(JSON.parse(beforeBytes.toString()));

    // The unchanged default writer resumes a mixed series too.
    expect(await runArchive(store, sourceFor([head]), control)).toEqual({ status: 'complete', archived: '0' });
    expect((await archiveHealth(store, control)).critical).toBe(false);
    const proof = await readPreservedArchive(store, root.ref, 'local');
    expect(proof.inventory.size).toBe(160);
    expect(proof.positions.get('global')).toEqual({ sequence: '160', hash: previous });
    const snapshot = sourceFor([head, ...first.slice(1), ...further]);
    await expect(inspectPreservation(store, root.ref, 'local', {
      begin: () => snapshot.begin({}, false), page: (run, cursor) => snapshot.page(run, cursor),
    })).resolves.toMatchObject({ status: 'evidence_only', archivedRows: '160', newerRows: '0' });
    const anchor = { ...proof, heads: [...proof.positions].map(([scope, row]) => ({ scope, ...row, cutoverId: cutover })) };
    expect(verifyRestoredDatabase(anchor, anchor)).toMatchObject({ status: 'consistent', automaticReset: false });
    expect(() => verifyRestoredDatabase(anchor, { ...anchor, heads: [{ ...anchor.heads[0], sequence: '159' }] })).toThrow();

    // A changed stored object is rejected instead of parsing or advancing it.
    const changed = Buffer.from(object.bytes);
    changed[changed.length - 8] ^= 1;
    store.objects.set(compressed.name, { ref: object.ref, bytes: changed });
    await expect(readPreservedArchive(store, root.ref, 'local')).rejects.toMatchObject({ category: 'mismatch' });
  });

  it('requires an approved ID and a recovered complete V2 manifest to start gzip writing', async () => {
    const store = new MemoryStore();
    const control = await enabled(store);
    const source = sourceFor(events(1));
    const opts = { chunkFormat: 'gzip', gzipApprovedCutoverId: cutover } as const;
    const before = store.objects.size;
    await expect(runArchive(store, source, control, undefined, { ...opts, gzipApprovedCutoverId: randomUUID() }))
      .rejects.toMatchObject({ category: 'not_configured' });
    await expect(runArchive(store, source, control, undefined, opts)).rejects.toMatchObject({ category: 'not_configured' });
    expect(source.begins).toBe(0);
    expect(store.objects.size).toBe(before);

    // A verified but empty complete receipt cannot admit gzip, nor can its
    // coexistence with a later committed JSON chunk without its own completion.
    await expect(runArchive(store, sourceFor([]), control)).resolves.toEqual({ status: 'complete', archived: '0' });
    await expect(runArchive(store, source, control, undefined, opts)).rejects.toMatchObject({ category: 'not_configured' });
    expect(source.begins).toBe(0);
    const initial = await runArchive(store, source, control);
    expect(initial).toEqual({ status: 'complete', archived: '1' });
    expect(manifests(store, control).find(value => value.chunk)?.chunk?.name).toMatch(/\.json$/);
    const complete = manifests(store, control).at(-1)!;
    store.objects.delete(`${archivePrefix(control)}manifests/${complete.ordinal}.json`);
    // A flag is not a complete receipt; even an actual committed chunk is not
    // enough to begin compressed publication when no complete was recovered.
    const retry = sourceFor(events(1));
    await expect(runArchive(store, retry, control, undefined, opts)).rejects.toMatchObject({ category: 'not_configured' });
    expect(retry.begins).toBe(0);
  });

  it('does not let a different empty completion bless a pending JSON run, and keeps proven readiness sticky', async () => {
    const store = new MemoryStore();
    const control = await enabled(store);
    const first = events(1);
    await expect(runArchive(store, sourceFor(first, true), control)).rejects.toThrow('private DB failure');
    const pending = manifests(store, control).at(-1)!;
    const pendingRef = (await store.read(`${archivePrefix(control)}manifests/${pending.ordinal}.json`))!.ref;
    expect(pending.kind).toBe('chunk');
    expect(pending.chunk?.name).toMatch(/\.json$/);
    const other: Manifest = {
      ...pending, run: randomUUID(), ordinal: '2', previousDigest: pendingRef.digest,
      kind: 'complete', chunk: null, ranges: [], v1Count: '0', v1Digest: sha256(Buffer.alloc(0)),
      snapshot: { cursor: null, heads: [], requiredScopes: [], v1Count: '0', v1Digest: sha256(Buffer.alloc(0)) },
    };
    await store.create(`${archivePrefix(control)}manifests/2.json`, encode(other));
    const opts = { chunkFormat: 'gzip', gzipApprovedCutoverId: cutover } as const;
    const source = sourceFor([]);
    const create = vi.spyOn(store, 'create');
    await expect(runArchive(store, source, control, undefined, opts)).rejects.toMatchObject({ category: 'not_configured' });
    expect(source.begins).toBe(0);
    expect(create).not.toHaveBeenCalled();
    create.mockRestore();

    const second = v2('2', (first[1] as Event).hash!);
    const head2: Head = { kind: 'head', scope: 'global', sequence: '2', hash: second.hash!, cutoverId: cutover };
    await expect(runArchive(store, sourceFor([head2, second]), control)).resolves.toEqual({ status: 'complete', archived: '1' });
    await expect(runArchive(store, sourceFor([head2]), control)).resolves.toEqual({ status: 'complete', archived: '0' });
    const third = v2('3', second.hash!);
    const head3: Head = { ...head2, sequence: '3', hash: third.hash! };
    await expect(runArchive(store, sourceFor([head3, third]), control, undefined, opts))
      .resolves.toEqual({ status: 'complete', archived: '1' });
    expect(manifests(store, control).at(-2)?.chunk?.name).toMatch(/\.json\.gz$/);
  });

  it('does not upload anything when a gzip page unexpectedly contains V1', async () => {
    const store = new MemoryStore();
    const control = await enabled(store);
    const first = events(1);
    await runArchive(store, sourceFor(first), control);
    const next = v2('2', (first[1] as Event).hash!);
    const head: Head = { kind: 'head', scope: 'global', sequence: '2', hash: next.hash!, cutoverId: cutover };
    const source = sourceFor([head, v1(), next]);
    const before = [...store.objects];
    const create = vi.spyOn(store, 'create');
    const record = vi.spyOn(source, 'record');
    await expect(runArchive(store, source, control, undefined, { chunkFormat: 'gzip', gzipApprovedCutoverId: cutover }))
      .rejects.toMatchObject({ category: 'mismatch' });
    expect(create).not.toHaveBeenCalled();
    expect(source.caches).toHaveLength(0);
    expect(record).not.toHaveBeenCalled();
    expect([...store.objects]).toEqual(before);
  });

  it('does not resume a pending V1 snapshot in gzip mode', async () => {
    const store = new MemoryStore();
    const control = await enabled(store);
    await runArchive(store, sourceFor(events(1)), control);
    await expect(runArchive(store, sourceFor([v1()], true), control)).rejects.toThrow('private DB failure');
    const pending = manifests(store, control).at(-1)!;
    expect(pending.kind).toBe('chunk');
    expect(pending.snapshot.v1Count).toBe('1');
    expect(pending.chunk?.name).toMatch(/\.json$/);
    const before = [...store.objects];
    const create = vi.spyOn(store, 'create');
    const retry = sourceFor([]);
    const page = vi.spyOn(retry, 'page');
    const record = vi.spyOn(retry, 'record');
    await expect(runArchive(store, retry, control, undefined, { chunkFormat: 'gzip', gzipApprovedCutoverId: cutover }))
      .rejects.toMatchObject({ category: 'mismatch' });
    expect(create).not.toHaveBeenCalled();
    expect(retry.begins).toBe(0);
    expect(page).not.toHaveBeenCalled();
    expect(retry.caches).toHaveLength(0);
    expect(record).not.toHaveBeenCalled();
    expect([...store.objects]).toEqual(before);
  });

  it('resumes an interrupted gzip chunk after an earlier complete JSON run', async () => {
    const store = new MemoryStore();
    const control = await enabled(store);
    const first = events(1);
    await runArchive(store, sourceFor(first), control);
    const additional = v2('2', (first[1] as Event).hash!);
    const head: Head = { kind: 'head', scope: 'global', sequence: '2', hash: additional.hash!, cutoverId: cutover };
    const opts = { chunkFormat: 'gzip', gzipApprovedCutoverId: cutover } as const;
    await expect(runArchive(store, sourceFor([head, additional], true), control, undefined, opts))
      .rejects.toThrow('private DB failure');
    expect(manifests(store, control).at(-1)?.chunk?.name).toMatch(/\.json\.gz$/);
    const resume = sourceFor([head, additional]);
    await expect(runArchive(store, resume, control, undefined, opts)).resolves.toEqual({ status: 'complete', archived: '0' });
    expect(resume.begins).toBe(0);
    expect((await archiveHealth(store, control)).critical).toBe(false);
  });

  it('does not make provisional v1 inventory use the compressed writer', async () => {
    const store = new MemoryStore();
    const source = sourceFor([v1()]);
    await expect(runArchive(store, source, provisional(), undefined, { chunkFormat: 'gzip', gzipApprovedCutoverId: cutover }))
      .rejects.toMatchObject({ category: 'not_configured' });
    expect(source.begins).toBe(0);
    expect(store.objects.size).toBe(0);
  });

  it('requires independently pinned settings before evidence-backed recomputation', async () => {
    const { inspectPreservation } = await import('@/utils/auditVerification/inspect');
    const store=new MemoryStore(), evidence='a'.repeat(64), control=await enabled(store,evidence), rows=events(1);
    const pin=await store.create('control/local/root.json',encode(control));
    await runArchive(store,sourceFor(rows),control);
    const snapshot=sourceFor(rows), source={begin:() => snapshot.begin({},false),page:(run:string,cursor:Cursor) => snapshot.page(run,cursor),recompute:async()=>[]};
    await expect(inspectPreservation(store,pin.ref,'local',source)).rejects.toMatchObject({category:'incomplete'});
    const settings=await store.create(`control/local/${cutover}/recompute-settings.json`,encode({schema:'audit-v1-recompute-settings:1',environment:'local',cutoverId:cutover,timeZone:'UTC',dateStyle:'ISO, MDY',settingsEvidenceDigest:evidence}));
    await expect(inspectPreservation(store,pin.ref,'local',source,10000,settings.ref)).resolves.toMatchObject({status:'evidence_only',recomputedRows:'0',historicalVerdict:'unresolved'});
  });
  it('connects pinned archive to all snapshot pages without issuing a success verdict', async () => {
    const { inspectPreservation } = await import('@/utils/auditVerification/inspect');
    const store = new MemoryStore(); const control = await enabled(store); const rows = events(3);
    const pinned = await store.create('control/local/root.json',encode(control));
    await runArchive(store,sourceFor(rows),control);
    const newer = v2('4',(rows.at(-1) as Event).hash!);
    const snapshot = sourceFor([{ ...(rows[0] as Head),sequence:'4',hash:newer.hash! },...rows.slice(1),newer]);
    const source = { begin:() => snapshot.begin({},false), page:(run: string,cursor: Cursor) => snapshot.page(run,cursor) };
    const result=await inspectPreservation(store,pinned.ref,'local',source);
    expect(result).toMatchObject({status:'evidence_only',archivedRows:'3',newerRows:'1',historicalVerdict:'unresolved'});
    expect(result.targetManifest).toEqual((await store.read(`${archivePrefix(control)}manifests/${result.targetOrdinal}.json`))?.ref);
    const missing = sourceFor([]);
    await expect(inspectPreservation(store,pinned.ref,'local',{begin:() => missing.begin({},false),page:(run,cursor) => missing.page(run,cursor)})).rejects.toMatchObject({category:'mismatch'});
    await expect(inspectPreservation(store,pinned.ref,'local',{begin:() => new Promise<string>(() => {}),page:async () => null},100)).rejects.toMatchObject({category:'incomplete'});
  });

  it('runs real evidence checks but records incomplete while historical v1 remains unresolved', async () => {
    const { runVerification } = await import('@/utils/auditVerification/run');
    const archive=new MemoryStore(), receipts=new MemoryStore(), control=await enabled(archive), rows=events(1);
    const pin=await archive.create('control/local/root.json',encode(control));
    await runArchive(archive,sourceFor(rows),control);
    const snapshot=sourceFor(rows), source={begin:() => snapshot.begin({},false),page:(run:string,cursor:Cursor) => snapshot.page(run,cursor)};
    const result=await runVerification({environment:'local',runId:'123',attempt:'1',createdAt:'2026-01-01T00:00:00Z'},archive,receipts,pin.ref,source);
    expect(result.status).toBe('incomplete');
    const recorded=JSON.parse((await receipts.read(result.receipt.name))!.bytes.toString());
    const target=manifests(archive,control).at(-1)!;
    expect(recorded).toMatchObject({status:'incomplete',runId:'123',target:{cutoverId:cutover,ordinal:target.ordinal,ref:(await archive.read(`${archivePrefix(control)}manifests/${target.ordinal}.json`))!.ref}});
    expect(snapshot.begins).toBe(1);
  });

  it('classifies malformed pinned control as mismatch before starting a snapshot', async () => {
    const { inspectPreservation } = await import('@/utils/auditVerification/inspect');
    for (const bytes of [Buffer.from('{'),encode({schema:'audit-control:1'})]) {
      const store=new MemoryStore(), pin=await store.create('control/local/root.json',bytes);
      let begins=0;
      const source={begin:async () => { begins++; return randomUUID(); },page:async () => null};
      await expect(inspectPreservation(store,pin.ref,'local',source)).rejects.toMatchObject({category:'mismatch'});
      expect(begins).toBe(0);
    }
  });

  it('bounds a stalled external archive read before starting a snapshot', async () => {
    const { inspectPreservation } = await import('@/utils/auditVerification/inspect');
    const store=new MemoryStore(), pin={name:'control/local/root.json',generation:'1',size:'1',digest:'a'.repeat(64)};
    store.read=async () => new Promise(() => {});
    let begins=0; const source={begin:async () => { begins++; return randomUUID(); },page:async () => null};
    vi.useFakeTimers();
    try {
      const result=expect(inspectPreservation(store,pin,'local',source)).rejects.toMatchObject({category:'incomplete'});
      await vi.advanceTimersByTimeAsync(40_001);
      await result;
      expect(begins).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it('rejects bytes that do not match the pinned control reference', async () => {
    const store = new MemoryStore(); const control = await enabled(store);
    const pinned = await store.create('control/local/root.json',encode(control));
    store.objects.set(pinned.ref.name,{ ref:pinned.ref,bytes:Buffer.from('{}') });
    await expect(readPreservedArchive(store,pinned.ref,'local')).rejects.toThrow();
  });
  it('replays pinned external evidence and refuses missing or unfinalized references', async () => {
    const store = new MemoryStore(); const control = await enabled(store); const rows = events(3);
    const pinned = await store.create('control/local/root.json', encode(control));
    await runArchive(store, sourceFor(rows), control);
    const evidence = await readPreservedArchive(store, pinned.ref, 'local');
    expect(evidence.positions.get('global')).toEqual({ sequence:'3', hash:(rows.at(-1) as Event).hash });
    expect(evidence.inventory.size).toBe(3);
    const target=await store.read(`${archivePrefix(control)}manifests/${evidence.ordinal}.json`);
    expect(evidence.manifestRef).toEqual(target?.ref);
    expect(BigInt(evidence.manifestRef.generation)).toBeGreaterThan(BigInt(Number.MAX_SAFE_INTEGER));
    expect(evidence.manifestRef.digest).toBe(evidence.manifestDigest);
    await expect(readPreservedArchive(store, { ...pinned.ref, digest:'f'.repeat(64) }, 'local')).rejects.toThrow();
    await expect(readPreservedArchive(store, pinned.ref, 'staging')).rejects.toThrow();
    const provisionalPin = await store.create('control/local/provisional.json', encode(provisional()));
    await expect(readPreservedArchive(store, provisionalPin.ref, 'local')).rejects.toThrow();
    store.objects.delete(`${archivePrefix(control)}manifests/1.json`);
    await expect(readPreservedArchive(store, pinned.ref, 'local')).rejects.toThrow();
  });

  it('refuses to start a snapshot if the recovered manifest generation cannot be re-read', async () => {
    const { inspectPreservation } = await import('@/utils/auditVerification/inspect');
    const store=new MemoryStore(), control=await enabled(store), rows=events(1);
    const pin=await store.create('control/local/root.json',encode(control));
    await runArchive(store,sourceFor(rows),control);
    const target=manifests(store,control).at(-1)!;
    const name=`${archivePrefix(control)}manifests/${target.ordinal}.json`;
    const read=store.read.bind(store);
    store.read=async (key,generation) => key===name && generation ? null : read(key,generation);
    let begins=0;
    const snapshot=sourceFor(rows), source={begin:() => { begins++; return snapshot.begin({},false); },page:(run:string,cursor:Cursor) => snapshot.page(run,cursor)};
    await expect(inspectPreservation(store,pin.ref,'local',source)).rejects.toMatchObject({category:'mismatch'});
    expect(begins).toBe(0);
  });

  it('rejects a manifest that is replaced between recovery and generation recheck', async () => {
    const store=new MemoryStore(), control=await enabled(store), rows=events(1);
    const pin=await store.create('control/local/root.json',encode(control));
    await runArchive(store,sourceFor(rows),control);
    const target=manifests(store,control).at(-1)!;
    const name=`${archivePrefix(control)}manifests/${target.ordinal}.json`;
    const read=store.read.bind(store); let latestReads=0;
    store.read=async (key,generation) => {
      const item=await read(key,generation);
      if (key===name && !generation && ++latestReads===2 && item) return {...item,ref:{...item.ref,generation:(BigInt(item.ref.generation)+BigInt(1)).toString()}};
      return item;
    };
    await expect(readPreservedArchive(store,pin.ref,'local')).rejects.toMatchObject({category:'mismatch'});
  });

  it('records a mismatch and pinned target when the manifest changes during DB reading', async () => {
    const { runVerification } = await import('@/utils/auditVerification/run');
    const store=new MemoryStore(), receipts=new MemoryStore(), control=await enabled(store), rows=events(1);
    const pin=await store.create('control/local/root.json',encode(control));
    await runArchive(store,sourceFor(rows),control);
    const target=manifests(store,control).at(-1)!;
    const name=`${archivePrefix(control)}manifests/${target.ordinal}.json`;
    const original=(await store.read(name))!.ref;
    const snapshot=sourceFor(rows);
    const source={begin:() => snapshot.begin({},false),page:async (run:string,cursor:Cursor) => {
      const item=(await store.read(name))!;
      store.objects.set(name,{...item,ref:{...item.ref,generation:(BigInt(item.ref.generation)+BigInt(1)).toString()}});
      return snapshot.page(run,cursor);
    }};
    const result=await runVerification({environment:'local',runId:'124',attempt:'1',createdAt:'2026-01-01T00:00:00Z'},store,receipts,pin.ref,source);
    expect(result.status).toBe('mismatch');
    expect(JSON.parse((await receipts.read(result.receipt.name))!.bytes.toString())).toMatchObject({status:'mismatch',target:{ref:original}});
  });

  it('preserves an invalid historical v1 hash without accepting it for v2', async () => {
    const store = new MemoryStore(); const control = provisional(); const legacy = v1({hash:'legacy-invalid-hash'});
    const rows = [legacy,v1({hash:'a'.repeat(64)}),v1({hash:null})].sort((a,b) => a.id.localeCompare(b.id));
    expect((await runArchive(store,sourceFor(rows),control)).status).toBe('inventory');
    const receipt = manifests(store,control).find(value => value.chunk !== null)!;
    const chunk = await store.read(receipt.chunk!.name,receipt.chunk!.generation);
    const saved = (JSON.parse(chunk!.bytes.toString()).items as Event[]).find(row => row.id === legacy.id)!;
    expect(saved.hash).toBe('legacy-invalid-hash');
    expect(saved.inventory).toBe(legacy.inventory);
    const invalidV2 = events(1); (invalidV2[1] as Event).hash = 'legacy-invalid-hash';
    const other = new MemoryStore(); const enabledControl = await enabled(other);
    await expect(runArchive(other,sourceFor(invalidV2),enabledControl)).rejects.toThrow();
    expect(manifests(other,enabledControl)).toHaveLength(0);
  });

  it('preserves malformed historical v1 hashes for G classification without granting a chain verdict', async () => {
    const store = new MemoryStore(); const control = provisional();
    const row = v1({ hash: 'legacy-unreproducible-hash' });
    expect(await runArchive(store, sourceFor([row]), control)).toEqual({ status: 'inventory', archived: '1' });
    const chunk = [...store.objects.values()].find(object => object.ref.name.includes('/chunks/'))!;
    expect(JSON.parse(chunk.bytes.toString()).items[0].hash).toBe('legacy-unreproducible-hash');
    expect((await archiveHealth(store, control)).critical).toBe(true);
  });
  it('preserves every null-hash/global v1 row beyond 500 with identical microsecond timestamps; remains provisional', async () => {
    const store = new MemoryStore(); const control = provisional();
    const rows = Array.from({ length: 1001 }, () => v1()).sort((a, b) => a.id.localeCompare(b.id));
    const result = await runArchive(store, sourceFor(rows), control);
    expect(result).toEqual({ status: 'inventory', archived: '1001' });
    const receipts = manifests(store, control);
    expect(receipts.at(-1)?.v1Count).toBe('1001');
    let hash = sha256(Buffer.alloc(0));
    for (const row of rows) hash = sha256(Buffer.concat([Buffer.from(hash, 'hex'), encode([row.id, sha256(Buffer.from(row.inventory, 'base64'))])]));
    expect(receipts.at(-1)?.v1Digest).toBe(hash);
    expect(receipts.every(r => r.kind !== 'complete')).toBe(true);
    expect((await archiveHealth(store, control)).critical).toBe(true);
  });
  it('archives 1001 v2 events to fixed heads and recovers external progress without trusting a DB cache', async () => {
    const store = new MemoryStore(); const control = await enabled(store); const rows = events(1001);
    expect((await runArchive(store, sourceFor(rows), control)).archived).toBe('1001');
    expect((await runArchive(store, sourceFor(rows), control)).archived).toBe('0');
    expect((await archiveHealth(store, control)).critical).toBe(false);
    // A later commit is seen in the next run, without a timestamp lower bound.
    const next = v2('1002', (rows.at(-1) as Event).hash!);
    const updated: Item[] = [{ ...(rows[0] as Head), sequence: '1002', hash: next.hash! }, ...rows.slice(1), next];
    expect((await runArchive(store, sourceFor(updated), control)).archived).toBe('1');
  });
  it('recovers manifest commit followed by DB cache failure; orphan chunks never count as receipts', async () => {
    const store = new MemoryStore(); const control = await enabled(store); const rows = events(3);
    await store.create(`${archivePrefix(control)}chunks/orphan.json`, encode({ secret: 'orphan' }));
    await expect(runArchive(store, sourceFor(rows, true), control)).rejects.toThrow();
    expect(manifests(store, control)).toHaveLength(1);
    expect((await runArchive(store, sourceFor(rows), control)).archived).toBe('0');
    expect(store.objects.has(`${archivePrefix(control)}chunks/orphan.json`)).toBe(true);
  });
  it('resumes a persisted run and v1 digest from its external cursor after interruption', async () => {
    const store = new MemoryStore(); const control = provisional();
    const rows = Array.from({ length: 501 }, () => v1()).sort((a,b) => a.id.localeCompare(b.id));
    const source = sourceFor(rows); const page = source.page.bind(source); let calls = 0;
    source.page = async (run, cursor) => { if (++calls === 2) throw new Error('budget interrupted'); return page(run, cursor); };
    await expect(runArchive(store, source, control)).rejects.toThrow();
    expect(manifests(store, control).at(-1)?.snapshot.v1Count).toBe('200');
    const resumed = sourceFor(rows);
    expect((await runArchive(store, resumed, control)).status).toBe('inventory');
    expect(resumed.begins).toBe(0);
    expect(manifests(store, control).at(-1)?.v1Count).toBe('501');
  });
  it('rejects a repeated saved cursor before publishing on resume', async () => {
    const store = new MemoryStore();
    const control = provisional();
    const rows = Array.from({ length: 201 }, () => v1()).sort((a, b) => a.id.localeCompare(b.id));
    await expect(runArchive(store, sourceFor(rows, true), control)).rejects.toThrow('private DB failure');
    const saved = manifests(store, control)[0];
    expect(saved.snapshot.v1Count).toBe('200');

    const resumed = sourceFor(rows);
    resumed.page = async (run, cursor) => {
      expect(run).toBe(saved.run);
      expect(cursor).toEqual(saved.snapshot.cursor);
      return { items: rows.slice(0, 200), cursor, more: true };
    };
    const writes: string[] = [];
    store.beforeCreate = async name => { writes.push(name); };

    await expect(runArchive(store, resumed, control)).rejects.toMatchObject({ category: 'mismatch' });
    expect(writes).toEqual([]);
    expect(resumed.caches).toEqual([]);
    expect(manifests(store, control)).toEqual([saved]);

    expect(await runArchive(store, sourceFor(rows), control)).toEqual({ status: 'inventory', archived: '1' });
    expect(manifests(store, control).at(-1)?.v1Count).toBe('201');
  });
  it('does not duplicate v1 when two publishers resume the same run', async () => {
    const store = new MemoryStore(); const control = provisional();
    const rows = Array.from({ length: 201 }, () => v1()).sort((a,b) => a.id.localeCompare(b.id));
    const initial = sourceFor(rows); const firstPage = initial.page.bind(initial); let calls = 0;
    initial.page = async (run,cursor) => { if (++calls === 2) throw new Error('interrupted'); return firstPage(run,cursor); };
    await expect(runArchive(store,initial,control)).rejects.toThrow();
    let release!: () => void; const barrier = new Promise<void>(resolve => { release=resolve; }); let arrivals=0;
    store.beforeCreate = async name => { if(name===`${archivePrefix(control)}manifests/2.json`) { if(++arrivals===2) release(); await barrier; } };
    const results = await Promise.all([runArchive(store,sourceFor(rows),control),runArchive(store,sourceFor(rows),control)]);
    expect(results.every(result=>result.status==='inventory')).toBe(true);
    expect(manifests(store,control).at(-1)?.v1Count).toBe('201');
    expect(manifests(store,control)).toHaveLength(3);
  });
  it('keeps two concurrent publishers on one fixed ordinal series and reuses the winner', async () => {
    const store = new MemoryStore(); const control = await enabled(store); const rows = events(4);
    let release!: () => void; const barrier = new Promise<void>(resolve => { release = resolve; }); let arrivals = 0;
    store.beforeCreate = async name => {
      if (name === `${archivePrefix(control)}manifests/1.json`) { arrivals++; if (arrivals === 2) release(); await barrier; }
    };
    const results = await Promise.all([runArchive(store, sourceFor(rows), control), runArchive(store, sourceFor(rows), control)]);
    expect(results.every(r => r.status === 'complete')).toBe(true);
    expect(results.reduce((sum, r) => sum + BigInt(r.archived), BigInt(0))).toBe(BigInt(4));
    const receipts = manifests(store, control);
    expect(receipts.map(m => m.ordinal)).toEqual(receipts.map((_, i) => String(i + 1)));
    expect((await archiveHealth(store, control)).critical).toBe(false);
  });
  it('refuses missing scopes, stale heads, tampered bytes, gaps, or unapproved GENESIS before commit', async () => {
    for (const mutate of [
      (rows: Item[]) => rows.slice(2),
      (rows: Item[]) => [{ ...(rows[0] as Head), cutoverId: randomUUID() }, ...rows.slice(1)],
      (rows: Item[]) => [rows[0], { ...(rows[1] as Event), inventory: 'dGFtcGVy' }, ...rows.slice(2)],
      (rows: Item[]) => [rows[0], ...rows.slice(2)],
    ]) {
      const store = new MemoryStore(); const control = await enabled(store);
      await expect(runArchive(store, sourceFor(mutate(events(3))), control)).rejects.toThrow();
      expect(manifests(store, control)).toHaveLength(0);
    }
    const store = new MemoryStore(); const control = await enabled(store); const rows = events(3);
    await runArchive(store, sourceFor(rows), control);
    await expect(runArchive(store, sourceFor([]), control)).rejects.toThrow();
    await expect(runArchive(store, sourceFor([{ ...(rows[0] as Head), sequence: '2' }, ...rows.slice(1, 3)]), control)).rejects.toThrow();
  });
  it('does not extend a run snapshot to chase a publisher audit event', async () => {
    const store = new MemoryStore(); const control = await enabled(store); const source = sourceFor(events(501));
    await runArchive(store, source, control);
    expect(source.begins).toBe(1);
  });
  it('generates a provisional v1 inventory after G even while unactivated v2 rows exist', async () => {
    const store = new MemoryStore();
    expect(await runArchive(store, sourceFor([...events(2), v1()]), provisional())).toEqual({ status: 'inventory', archived: '1' });
    const chunks = [...store.objects.values()].filter(object => object.ref.name.includes('/chunks/'));
    expect(chunks.flatMap(object => JSON.parse(object.bytes.toString()).items).every((item: Item) => item.kind === 'v1')).toBe(true);
  });
  it('rejects a missing receipt when a later ordinal is still present', async () => {
    const store = new MemoryStore(); const control = await enabled(store);
    await runArchive(store, sourceFor(events(3)), control);
    store.objects.delete(`${archivePrefix(control)}manifests/1.json`);
    await expect(runArchive(store, sourceFor([]), control)).rejects.toThrow();
  });
  it('pins control outside the DB and rejects a different environment/generation/digest', async () => {
    const store = new MemoryStore(); const control = provisional();
    const saved = await store.create('control/local/root.json', encode(control));
    expect(await loadControl(store, saved.ref, 'local')).toEqual(control);
    for (const ref of [{ ...saved.ref, digest: '0'.repeat(64) }, { ...saved.ref, generation: '9007199254740992' }]) {
      await expect(loadControl(store, ref, 'local')).rejects.toThrow();
    }
    await expect(loadControl(store, saved.ref, 'production')).rejects.toThrow();
  });
  it('detects no-success after 26h and budget exhaustion, without claiming completion', async () => {
    const store = new MemoryStore(); const control = provisional();
    control.monitoringStartedAt = new Date(Date.now() - 27 * 60 * 60 * 1000).toISOString();
    expect((await archiveHealth(store, control)).category).toBe('archive_stale');
    await expect(runArchive(store, sourceFor([]), control, -1)).rejects.toMatchObject({ category: 'incomplete' });
  });
  it('retains exact large decimal sequence/generation strings without Number rounding', async () => {
    const store = new MemoryStore(); const control = provisional();
    const saved = await store.create('control/local/root.json', encode(control));
    expect(BigInt(saved.ref.generation)).toBeGreaterThan(BigInt(Number.MAX_SAFE_INTEGER));
    expect((await loadControl(store, saved.ref, 'local')).cutoverId).toBe('pre-cutover');
  });
  it('rejects a nonadvancing or incorrect returned cursor', async () => {
    const store = new MemoryStore(); const source = sourceFor([v1()]);
    source.page = async () => ({ items: [v1()], cursor: null, more: true });
    await expect(runArchive(store, source, provisional())).rejects.toThrow();
  });
});

describe('weekly verifier proposed success receipt contract', () => {
  async function fixture(mixed = false, runCreatedAt = new Date().toISOString()) {
    const { inspectPreservation } = await import('@/utils/auditVerification/inspect');
    const { expectedVerificationSuccess, inspectVerificationSuccessReadback } = await import('@/utils/auditVerification/successReceipt');
    const writer = new MemoryStore(), independentArchive = new MemoryStore(), independentReceipts = new MemoryStore();
    const settingsEvidence = 'c'.repeat(64);
    const legacyCanonical = Buffer.from('synthetic legacy SQL output: global fixture GENESIS');
    const legacy = v1({ previousHash:'GENESIS',hash:sha256(legacyCanonical) });
    const control = await enabled(writer, settingsEvidence, 'staging', legacy);
    const controlRef = (await writer.create(`control/staging/${cutover}/control.json`,encode(control))).ref;
    const settingsPin = (await writer.create(`control/staging/${cutover}/recompute-settings.json`,encode({
      schema:'audit-v1-recompute-settings:1',environment:'staging',cutoverId:cutover,timeZone:'UTC',
      dateStyle:'ISO, MDY',settingsEvidenceDigest:settingsEvidence,
    }))).ref;
    const chain = events(2);
    const rows = [chain[0],legacy,...chain.slice(1)];
    let snapshotBegins = 0;
    let recomputations = 0;
    const snapshotRun = '15200000-0000-4000-8000-000000000008';
    const snap = (values: Item[]) => {
      const snapshot = sourceFor(values);
      return {
        begin:async () => { snapshotBegins++; await snapshot.begin({},false); return snapshotRun; },
        page(run:string,cursor:Cursor) {
          expect(run).toBe(snapshotRun);
          return snapshot.page(run,cursor);
        },
        async recompute(run:string,ids:string[],timeZone:string,dateStyle:string) {
          expect({run,ids,timeZone,dateStyle}).toEqual({run:snapshotRun,ids:[legacy.id],timeZone:'UTC',dateStyle:'ISO, MDY'});
          recomputations++;
          return [{id:legacy.id,hash:sha256(legacyCanonical)}];
        },
      };
    };
    const run = { environment:'staging',runId:'1234',attempt:'1',createdAt:runCreatedAt };
    if (mixed) {
      const first = chain[1] as Event;
      const firstHead: Head = { ...chain[0] as Head,sequence:first.sequence,hash:first.hash! };
      await runArchive(writer,sourceFor([firstHead,first]),control);
      await runArchive(writer,sourceFor([chain[0],chain[2]]),control,undefined,
        { chunkFormat:'gzip', gzipApprovedCutoverId:cutover });
    } else {
      await runArchive(writer,sourceFor(chain),control);
    }
    const completedAt = new Date().toISOString();
    for (const [name,saved] of writer.objects) {
      independentArchive.objects.set(name,{ ref:{...saved.ref},bytes:Buffer.from(saved.bytes) });
    }
    const inspected = await inspectPreservation(writer,controlRef,'staging',snap(rows),10000,settingsPin);
    const archive = await readPreservedArchive(independentArchive,controlRef,'staging');
    const bucket = 'synthetic-staging-audit';
    const issuerPrincipal = 'receipt-writer@synthetic-staging.iam.gserviceaccount.com';
    const readerPrincipal = 'receipt-reader@synthetic-staging.iam.gserviceaccount.com';
    const context = { run, completedAt, cutoverId:cutover, ordinal:archive.ordinal,snapshotRun,
      control:controlRef, baseline:archive.baselineRef, manifest:archive.manifestRef,bucket,issuerPrincipal,readerPrincipal };
    const bytes = expectedVerificationSuccess(context,inspected,archive,Date.now());
    const receipt = await independentReceipts.create('verification/staging/runs/1234/1.json',bytes);
    type Overrides = {
      context?:unknown; receipt?:ObjectRef; source?:ReturnType<typeof snap>; effectiveReader?:string;
      creation?:Record<string,unknown>;
    };
    const ports = (override: Overrides = {}) => ({
      archive:writer,source:override.source ?? snap(rows),
      async verifyFreshCreation() { return { provider:'gcs',disposition:'created',ifGenerationMatch:'0',
        responseStatus:200,bucket,issuerPrincipal,createdAt:completedAt,ref:receipt.ref,...override.creation }; },
      async connectIndependentReader() {
        return { principal:override.effectiveReader ?? readerPrincipal, bucket, archive:independentArchive, receipts:independentReceipts };
      },
    });
    const check = (override: Overrides = {}) => inspectVerificationSuccessReadback(
      override.context ?? context, override.receipt ?? receipt.ref, ports(override),settingsPin,10000);
    return { check, context, settingsPin, receipt, rows, snap, independentArchive, independentReceipts, ports,
      runsChecked:()=>({snapshotBegins,recomputations}) };
  }

  it('independently replays a persisted complete manifest and chunk before accepting evidence only', async () => {
    const { check, receipt, independentArchive, runsChecked } = await fixture();
    const result = JSON.parse(receipt.bytes.toString());
    expect(result).toMatchObject({schema:'audit-verification-success:1',status:'success',environment:'staging',
      runId:'1234',attempt:'1',coverage:{v1Rows:'1',recomputedV1Rows:'1',v2Rows:'2',pages:'1',scopes:'1',finalPage:true,historicalVerdict:'unresolved'}});
    const independentReads = vi.spyOn(independentArchive,'read');
    await expect(check()).resolves.toEqual({status:'success_contract_evidence_only'});
    expect(independentReads.mock.calls.some(([name,generation])=>name.includes('/chunks/') && generation)).toBe(true);
    expect(independentReads.mock.calls.some(([name,generation])=>name===result.manifest.name && !generation)).toBe(true);
    expect(runsChecked()).toEqual({snapshotBegins:1,recomputations:2});
  });

  async function createScheduledReviewFixture() {
    const { verificationSuccessContextSchema } = await import('@/utils/auditVerification/successReceipt');
    const { reviewScheduledVerificationReceipt } = await import('@/utils/auditVerification/scheduledReceiptService');
    const fixtureStart = Date.now() - 25_000;
    const iso = (at: number) => new Date(at).toISOString();
    const f = await fixture(false, iso(fixtureStart));
    const completed = Date.parse(f.context.completedAt);
    const scope = {
      repository: 'shougayaki-1/care-record', workflowPath: '.github/workflows/audit-verification-manual.yml',
      event: 'schedule', branch: 'main', jobName: 'Audit verification (staging)', stepName: 'Verify audit preservation',
    };
    const window = encode({
      schema: 'audit-scheduled-evidence-window:1', environment: 'staging', scope, cutoverId: cutover,
      opensAt: iso(fixtureStart - 1000), latestStartAt: iso(fixtureStart + 1000), closesAt: iso(completed + 1000),
    });
    const { name, generation, size, digest } = f.receipt.ref;
    const history = encode({
      schema: 'audit-scheduled-evidence-history:1', environment: 'staging', scope, windowDigest: sha256(window),
      coversFrom: iso(fixtureStart - 2000), coversThrough: iso(completed),
      allRunPagesCovered: true, allAttemptJobsAndStepsCovered: true,
      latestRelevantAttempt: {
        environment: 'staging', scope, runId: f.context.run.runId, attempt: f.context.run.attempt,
        runLatestAttempt: f.context.run.attempt, runCreatedAt: f.context.run.createdAt,
        attemptStartedAt: f.context.run.createdAt, stepStartedAt: f.context.run.createdAt,
        terminal: { finishedAt: f.context.completedAt, conclusion: 'success' },
        resultReadback: { ref: { name, generation, size, digest }, checkedAt: f.context.completedAt },
      },
    });
    const context = encode(verificationSuccessContextSchema.parse(f.context));
    const docs = { window, history, context };
    const approval = {
      version: 'audit-scheduled-receipt-review:1', environment: 'staging', cutoverId: cutover,
      bucket: f.context.bucket, issuerPrincipal: f.context.issuerPrincipal, readerPrincipal: f.context.readerPrincipal,
      control: f.context.control, recomputeSettings: f.settingsPin, approvedWindowDigest: sha256(window),
      approvedHistoryDigest: sha256(history), approvedContextDigest: sha256(context),
    };
    const sources = () => {
      const port = f.ports();
      return {
        fetchProof: vi.fn(async (kind: keyof typeof docs) => docs[kind]),
        archive: port.archive, snapshot: port.source,
        verifyFreshCreation: vi.fn(port.verifyFreshCreation), connectIndependentReader: vi.fn(port.connectIndependentReader),
      };
    };
    return { ...f, reviewScheduledVerificationReceipt, sources, approval, docs };
  }

  it('reviews an independently pinned current receipt through the read-only service without issuing anything', async () => {
    const f = await createScheduledReviewFixture();
    const sources = f.sources();
    const noArchiveWrite = vi.spyOn(sources.archive,'create');
    const noReceiptWrite = vi.spyOn(f.independentReceipts,'create');
    const receiptRead = vi.spyOn(f.independentReceipts,'read');
    await expect(f.reviewScheduledVerificationReceipt(f.approval, sources)).resolves.toEqual({
      status: 'verified_current_receipt', activation: 'not_authorized',
    });
    expect(sources.verifyFreshCreation).toHaveBeenCalledOnce();
    expect(sources.connectIndependentReader).toHaveBeenCalledOnce();
    expect(receiptRead.mock.calls.some(([name,generation]) => name === f.receipt.ref.name && generation === f.receipt.ref.generation)).toBe(true);
    expect(f.runsChecked()).toEqual({ snapshotBegins:1, recomputations:2 });
    expect(noArchiveWrite).not.toHaveBeenCalled();
    expect(noReceiptWrite).not.toHaveBeenCalled();
  });

  it('reviews a GCS receipt by a single approval which pins the exact attempt and its create exchange', async () => {
    const f = await createScheduledReviewFixture();
    const { reviewScheduledGcsVerificationReceipt } = await import('@/utils/auditVerification/scheduledGcsReceiptReadback');
    const { environment, cutoverId, bucket, issuerPrincipal, readerPrincipal } = f.approval;
    const { runId, attempt } = f.context.run;
    const { name, generation, size, digest } = f.receipt.ref;
    const createEvidence = encode({
      environment, cutoverId, runId, attempt, bucket, issuerPrincipal,
      schema: 'audit-gcs-fresh-create-evidence:1', provider: 'gcs',
      request: { method: 'POST', ifGenerationMatch: '0', object: name },
      response: { status: 200, createdAt: f.context.completedAt, ref: { name, generation, size, digest } },
    });
    const authorizer = vi.fn(async () => ({}));
    const gcsApproval = {
      ...f.approval, version: 'audit-scheduled-gcs-receipt-review:1', runId, attempt,
      approvedCreateEvidenceDigest: sha256(createEvidence),
    };
    const authorities = {
      readApprovedCreateEvidence: vi.fn(async () => createEvidence),
      openAttestedReader: vi.fn(async () => ({ effectivePrincipal:readerPrincipal, bucket, authorizeRead:authorizer })),
    };
    const request = vi.fn(async (input: URL, init: RequestInit) => {
      const url = new URL(input);
      expect(url.origin).toBe('https://storage.googleapis.com');
      expect(init.method ?? 'GET').toBe('GET');
      expect(init.signal?.aborted).toBe(false);
      const prefix = url.searchParams.get('prefix');
      if (prefix) {
        const { names } = await f.independentArchive.list(prefix);
        return Response.json({ items: names.map(item => ({ name: item })) });
      }
      const target = decodeURIComponent(url.pathname.split('/').at(-1)!);
      const source = target === name ? f.independentReceipts : f.independentArchive;
      const item = await source.read(target, url.searchParams.get('generation') ?? undefined);
      if (!item) return new Response(null, { status:404 });
      return url.searchParams.get('alt') === 'media' ? new Response(new Uint8Array(item.bytes))
        : Response.json({ generation: item.ref.generation, size: item.ref.size,
          ...(target.endsWith('.json.gz') ? { contentType:'application/gzip' } : {}) });
    });
    vi.stubGlobal('fetch', request);
    try {
      const sources = f.sources();
      await expect(reviewScheduledGcsVerificationReceipt(gcsApproval,sources,authorities))
        .resolves.toEqual({status:'verified_current_receipt',activation:'not_authorized'});
      expect(f.runsChecked()).toEqual({snapshotBegins:1,recomputations:2});
      expect(sources.verifyFreshCreation).not.toHaveBeenCalled();
      expect(sources.connectIndependentReader).not.toHaveBeenCalled();
      expect(authorities.readApprovedCreateEvidence).toHaveBeenCalledOnce();
      expect(authorities.openAttestedReader).toHaveBeenCalledOnce();
      expect(authorizer).toHaveBeenCalled();
      expect(request.mock.calls.some(([url]) => url.pathname.endsWith(encodeURIComponent(name))
        && url.searchParams.get('generation') === generation)).toBe(true);
    } finally { vi.unstubAllGlobals(); }
  });

  it('does not admit an older approved context for another scheduled attempt', async () => {
    const f = await createScheduledReviewFixture();
    const { reviewScheduledGcsVerificationReceipt } = await import('@/utils/auditVerification/scheduledGcsReceiptReadback');
    const sources = f.sources();
    const page = vi.spyOn(sources.snapshot,'page');
    const archiveRead = vi.spyOn(sources.archive,'read');
    const authorities = { readApprovedCreateEvidence:vi.fn(), openAttestedReader:vi.fn() };
    await expect(reviewScheduledGcsVerificationReceipt({
      ...f.approval, version: 'audit-scheduled-gcs-receipt-review:1',
      runId:f.context.run.runId, attempt:'2', approvedCreateEvidenceDigest:sha256(f.receipt.bytes),
    }, sources, authorities)).resolves.toEqual({status:'mismatch',activation:'not_authorized'});
    expect(sources.fetchProof).toHaveBeenCalledTimes(3);
    expect(page).not.toHaveBeenCalled();
    expect(archiveRead).not.toHaveBeenCalled();
    expect(authorities.readApprovedCreateEvidence).not.toHaveBeenCalled();
    expect(authorities.openAttestedReader).not.toHaveBeenCalled();
  });

  it('does not consult connectors without a complete approved GCS review scope', async () => {
    const f = await createScheduledReviewFixture();
    const { reviewScheduledGcsVerificationReceipt } = await import('@/utils/auditVerification/scheduledGcsReceiptReadback');
    const sources = f.sources();
    const authorities = { readApprovedCreateEvidence:vi.fn(), openAttestedReader:vi.fn() };
    await expect(reviewScheduledGcsVerificationReceipt(f.approval,sources,authorities))
      .resolves.toEqual({status:'not_configured',activation:'not_authorized'});
    expect(sources.fetchProof).not.toHaveBeenCalled();
    expect(authorities.readApprovedCreateEvidence).not.toHaveBeenCalled();
    expect(authorities.openAttestedReader).not.toHaveBeenCalled();
  });

  it('will not make settings, pins, unchecked issuance or an unconfirmed reader count as a success', async () => {
    const f = await createScheduledReviewFixture();
    const sources = f.sources();
    await expect(f.reviewScheduledVerificationReceipt(undefined, sources)).resolves.toMatchObject({status:'not_configured'});
    expect(sources.fetchProof).not.toHaveBeenCalled();
    await expect(f.reviewScheduledVerificationReceipt({ ...f.approval, approvedHistoryDigest:'0'.repeat(64) }, sources))
      .resolves.toMatchObject({status:'mismatch'});
    expect(sources.verifyFreshCreation).not.toHaveBeenCalled();
    const failedCreation = f.ports({ creation: { responseStatus:412 } });
    await expect(f.reviewScheduledVerificationReceipt(f.approval, {
      ...sources, verifyFreshCreation: failedCreation.verifyFreshCreation,
    })).resolves.toMatchObject({status:'mismatch'});
    expect(sources.connectIndependentReader).not.toHaveBeenCalled();
    const wrongReader = f.ports({ effectiveReader:f.context.issuerPrincipal });
    await expect(f.reviewScheduledVerificationReceipt(f.approval, {
      ...sources, connectIndependentReader: wrongReader.connectIndependentReader,
    })).resolves.toMatchObject({status:'mismatch'});
    f.independentReceipts.objects.delete(f.receipt.ref.name);
    const absent = await f.reviewScheduledVerificationReceipt(f.approval, sources);
    expect(absent).not.toMatchObject({status:'verified_current_receipt'});
    expect(absent.activation).toBe('not_authorized');
  });

  it('returns only classified non-success when no proof or budget is available', async () => {
    const f = await createScheduledReviewFixture();
    const sources = f.sources();
    await expect(f.reviewScheduledVerificationReceipt(f.approval,{
      ...sources, async fetchProof() { throw new Error('sensitive fixture text'); },
    })).resolves.toEqual({status:'unavailable',activation:'not_authorized'});
    const controller = new AbortController(); controller.abort();
    await expect(f.reviewScheduledVerificationReceipt(f.approval,sources,{signal:controller.signal}))
      .resolves.toEqual({status:'incomplete',activation:'not_authorized'});
    expect(sources.fetchProof).not.toHaveBeenCalled();
  });

  it('executes the protected scheduled command through signed independent evidence and real read-only adapters', async () => {
    const { runProtectedScheduledReview, validateProtectedScheduledReview } = await import('@/utils/auditVerification/protectedScheduledReview');
    const f = await createScheduledReviewFixture();
    const { environment, cutoverId, bucket, issuerPrincipal, readerPrincipal } = f.approval;
    const { runId, attempt } = f.context.run;
    const createEvidence = encode({ environment, cutoverId, runId, attempt, bucket, issuerPrincipal,
      schema: 'audit-gcs-fresh-create-evidence:1', provider: 'gcs',
      request: { method: 'POST', ifGenerationMatch: '0', object: f.receipt.ref.name },
      response: { status: 200, createdAt: f.context.completedAt, ref: {name:f.receipt.ref.name,generation:f.receipt.ref.generation,size:f.receipt.ref.size,digest:f.receipt.ref.digest} },
    });
    const normalizeRef=({name,generation,size,digest}:ObjectRef)=>({name,generation,size,digest});
    const approval = { ...f.approval, control:normalizeRef(f.approval.control),recomputeSettings:normalizeRef(f.approval.recomputeSettings), version: 'audit-scheduled-gcs-receipt-review:1', runId, attempt,
      approvedCreateEvidenceDigest: sha256(createEvidence) };
    const {publicKey,privateKey}=generateKeyPairSync('ed25519');
    const spki=publicKey.export({type:'spki',format:'der'});
    const origin='https://synthetic.example.test';
    const archiveToken='synthetic-archive-reader', readerToken='synthetic-independent-reader';
    const issuedAt=new Date().toISOString();
    const data = {
      schema:'audit-protected-scheduled-review:1', issuedAt,expiresAt:new Date(Date.now()+60_000).toISOString(),
      origin,approval,
      archiveReader:{effectivePrincipal:issuerPrincipal,accessTokenDigest:sha256(Buffer.from(archiveToken)),disposition:'read_only'},
      independentReader:{effectivePrincipal:readerPrincipal,accessTokenDigest:sha256(Buffer.from(readerToken)),disposition:'read_only'},
      window:f.docs.window.toString('base64'),history:f.docs.history.toString('base64'),
      context:f.docs.context.toString('base64'),freshCreation:createEvidence.toString('base64'),
    };
    const env = {
      APP_ENV:'staging',AUDIT_SCHEDULED_REVIEW_ENABLED:'true',
      AUDIT_SCHEDULED_REVIEW_APPROVAL_SHA256:sha256(encode(approval)),
      AUDIT_SCHEDULED_REVIEW_SIGNER_SHA256:sha256(spki),AUDIT_SCHEDULED_REVIEW_SIGNER_SPKI:spki.toString('base64'),
      AUDIT_VERIFIER_ORIGIN:origin,CRON_SECRET:'synthetic-website-secret',
      AUDIT_REVIEW_ARCHIVE_READ_TOKEN:archiveToken,AUDIT_REVIEW_INDEPENDENT_READ_TOKEN:readerToken,
    };
    const packet = (value:unknown=data) => {
      const bytes=encode(value);return encode({payload:bytes.toString('base64'),signature:sign(null,bytes,privateKey).toString('base64')});
    };
    const ports=f.ports();
    const operations:string[]=[];
    const network=vi.fn(async (url:URL, init:RequestInit) => {
      expect(init.redirect).toBe('error');
      expect(init.cache).toBe('no-store');
      const auth=new Headers(init.headers).get('authorization');
      if(url.origin===origin){
        expect(url.pathname).toBe('/api/cron/verify-audit');
        expect(init.method).toBe('POST');
        expect(auth).toBe('Bearer synthetic-website-secret');
        const body=JSON.parse(String(init.body));
        expect(body.run).toBe(f.context.snapshotRun);
        expect(['page','recompute']).toContain(body.operation);
        operations.push(body.operation);
        const answer=body.operation==='page'
          ? await ports.source.page(body.run,body.cursor)
          : {rows:await ports.source.recompute(body.run,body.ids,body.timeZone,body.dateStyle)};
        return Response.json(answer,{headers:{'cache-control':'private, no-store'}});
      }
      expect(url.origin).toBe('https://storage.googleapis.com');
      expect(init.method??'GET').toBe('GET');
      expect([`Bearer ${archiveToken}`,`Bearer ${readerToken}`]).toContain(auth);
      const source=auth===`Bearer ${archiveToken}`?ports.archive:f.independentArchive;
      const prefix=url.searchParams.get('prefix');
      if(prefix){
        const {names}=await source.list(prefix);
        return Response.json({items:names.map(name=>({name}))});
      }
      const target=decodeURIComponent(url.pathname.split('/').at(-1)!);
      const receipt=target===f.receipt.ref.name;
      if(receipt)expect(auth).toBe(`Bearer ${readerToken}`);
      const item=await (receipt?f.independentReceipts:source).read(target,url.searchParams.get('generation')??undefined);
      if(!item)return new Response(null,{status:404});
      return url.searchParams.get('alt')==='media'?new Response(new Uint8Array(item.bytes))
        :Response.json({generation:item.ref.generation,size:item.ref.size});
    });
    vi.stubGlobal('fetch',network);
    try {
      const invalid=[
        [{...env,AUDIT_SCHEDULED_REVIEW_ENABLED:'false'},packet()],
        [{...env,AUDIT_REVIEW_INDEPENDENT_READ_TOKEN:'different'},packet()],
        [{...env,AUDIT_SCHEDULED_REVIEW_APPROVAL_SHA256:'0'.repeat(64)},packet()],
        [env,packet({...data,independentReader:{...data.independentReader,effectivePrincipal:issuerPrincipal}})],
        [env,packet({...data,expiresAt:issuedAt})],
        [env,encode({payload:encode({...data,origin:'https://wrong.example.test'}).toString('base64'),signature:JSON.parse(packet().toString()).signature})],
      ] as const;
      for(const [config,bytes] of invalid){
        await expect(runProtectedScheduledReview(bytes,config)).resolves.not.toMatchObject({status:'verified_current_receipt'});
      }
      expect(network).not.toHaveBeenCalled();
      validateProtectedScheduledReview(packet(),env);
      await expect(runProtectedScheduledReview(packet(),env)).resolves.toEqual({status:'verified_current_receipt',activation:'not_authorized'});
      expect(operations).toEqual(['page','recompute']);
      expect(f.runsChecked()).toEqual({snapshotBegins:1,recomputations:2});
      expect(network.mock.calls.some(([url,init])=>url.pathname.endsWith(encodeURIComponent(f.receipt.ref.name))
        && new Headers(init.headers).get('authorization')===`Bearer ${readerToken}`)).toBe(true);
    } finally { vi.unstubAllGlobals(); }
  });

  it('replays a complete JSON-to-gzip history through pinned reads', async () => {
    const { check, receipt, independentArchive } = await fixture(true);
    const independentReads = vi.spyOn(independentArchive,'read');
    await expect(check()).resolves.toEqual({status:'success_contract_evidence_only'});
    const saved = JSON.parse(receipt.bytes.toString());
    expect(saved.coverage.v2Rows).toBe('2');
    const used = independentReads.mock.calls
      .filter(([name,generation]) => name.startsWith(`archive/staging/${cutover}/chunks/`) && generation)
      .map(([name]) => name);
    const json = used.find(name => name.endsWith('.json'));
    const gzip = used.find(name => name.endsWith('.json.gz'));
    expect(json).toBeDefined();
    expect(gzip).toBeDefined();
    for (const name of [json!,gzip!]) {
      const original = independentArchive.objects.get(name)!;
      independentArchive.objects.delete(name);
      await expect(check()).rejects.toMatchObject({category:'mismatch'});
      independentArchive.objects.set(name,original);
    }
  });

  it.each(['control','baseline','manifest','settings'] as const)(
    'rejects a changed current %s pin after receipt readback', async key => {
      const { check, context, settingsPin, receipt, independentArchive, independentReceipts } = await fixture();
      const pin = key === 'settings' ? settingsPin : context[key];
      const read = independentReceipts.read.bind(independentReceipts);
      independentReceipts.read = async (name,generation) => {
        const object = await read(name,generation);
        if (name === receipt.ref.name && !generation) {
          const original = independentArchive.objects.get(pin.name)!;
          independentArchive.objects.set(pin.name,{...original,ref:{...original.ref,generation:'9999'}});
        }
        return object;
      };
      await expect(check()).rejects.toMatchObject({category:'mismatch'});
    },
  );

  it('does not return evidence after the deadline expires during the last current-pin read', async () => {
    const { check, settingsPin, independentArchive } = await fixture();
    const read = independentArchive.read.bind(independentArchive);
    let expired = false;
    let currentSettingsReads = 0;
    const now = Date.now.bind(Date);
    const clock = vi.spyOn(Date,'now').mockImplementation(() => now() + (expired ? 11_000 : 0));
    independentArchive.read = async (name,generation) => {
      const object = await read(name,generation);
      if (name === settingsPin.name && !generation && ++currentSettingsReads === 2) expired = true;
      return object;
    };
    try {
      await expect(check()).rejects.toMatchObject({category:'incomplete'});
      expect(currentSettingsReads).toBe(2);
    } finally {
      clock.mockRestore();
    }
  });

  it('rejects a missing chunk, mismatched generations, environment, attempt, or reference', async () => {
    const { check, context, receipt, independentArchive } = await fixture();
    await expect(check({receipt:{...receipt.ref,generation:'999'}})).rejects.toMatchObject({category:'mismatch'});
    await expect(check({context:{...context,run:{...context.run,attempt:'2'}}})).rejects.toMatchObject({category:'mismatch'});
    await expect(check({context:{...context,run:{...context.run,environment:'production'}}})).rejects.toMatchObject({category:'mismatch'});
    await expect(check({context:{...context,manifest:{...context.manifest,generation:'999'}}})).rejects.toMatchObject({category:'mismatch'});
    const chunks = [...independentArchive.objects.entries()].filter(([name])=>name.includes('/chunks/'));
    expect(chunks).toHaveLength(2);
    for (const [name,object] of chunks) {
      independentArchive.objects.delete(name);
      await expect(check()).rejects.toMatchObject({category:'mismatch'});
      independentArchive.objects.set(name,object);
    }
  });

  it('requires a provider-confirmed fresh create from the issuer and opens the pinned independent principal', async () => {
    const { check, context, receipt, rows, snap } = await fixture();
    for (const creation of [{disposition:'existing'}, {disposition:'unknown'}, {responseStatus:412},
      {ifGenerationMatch:'1'}, {issuerPrincipal:context.readerPrincipal}, {bucket:'different-staging-audit'},
      {ref:{...receipt.ref,generation:'99'}}]) {
      await expect(check({creation})).rejects.toThrow();
    }
    await expect(check({effectiveReader:context.issuerPrincipal})).rejects.toMatchObject({category:'mismatch'});
    await expect(check({context:{ ...context,readerPrincipal:context.issuerPrincipal }})).rejects.toMatchObject({category:'mismatch'});
    const noReplacement = { ...snap(rows), async begin(): Promise<string> { throw new Error('cannot mint a replacement snapshot'); } };
    await expect(check({source:noReplacement})).resolves.toEqual({status:'success_contract_evidence_only'});
    await expect(check({source:noReplacement,context:{...context,snapshotRun:'15200000-0000-4000-8000-000000000099'}})).rejects.toThrow();
  });

  it('does not accept an unarchived tail, partial result, existing candidate, or newer current receipt generation', async () => {
    const { check, receipt, rows, snap, independentReceipts } = await fixture();
    const newer = v2('3',(rows.at(-1) as Event).hash!);
    const ahead = [{...(rows[0] as Head),sequence:'3',hash:newer.hash! },...rows.slice(1),newer];
    await expect(check({source:snap(ahead)})).rejects.toMatchObject({category:'incomplete'});
    const partial = snap(rows);
    const source = { ...partial, page:async (run:string,cursor:Cursor) => ({...await partial.page(run,cursor),more:true}) };
    await expect(check({source})).rejects.toMatchObject({category:'mismatch'});
    independentReceipts.objects.delete(receipt.ref.name);
    const candidate = await independentReceipts.create(receipt.ref.name,encode({
      ...JSON.parse(receipt.bytes.toString()),schema:'audit-verification-candidate:1',status:'evidence_only',
    }));
    await expect(check({receipt:candidate.ref,creation:{ref:candidate.ref}})).rejects.toMatchObject({category:'mismatch'});
    const read = independentReceipts.read.bind(independentReceipts);
    independentReceipts.read = (name,generation) =>
      generation===receipt.ref.generation ? Promise.resolve(receipt) : read(name,generation);
    await expect(check()).rejects.toMatchObject({category:'mismatch'});
  });
});
