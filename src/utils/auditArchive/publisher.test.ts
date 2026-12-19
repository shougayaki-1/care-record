import { randomUUID } from 'node:crypto';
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
  async function fixture() {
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
    const run = { environment:'staging',runId:'1234',attempt:'1',createdAt:new Date().toISOString() };
    await runArchive(writer,sourceFor(chain),control);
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
    const check = (override: {
      context?:unknown; receipt?:ObjectRef; source?:ReturnType<typeof snap>; effectiveReader?:string;
      creation?:Record<string,unknown>;
    } = {}) => inspectVerificationSuccessReadback(override.context ?? context,override.receipt ?? receipt.ref,{
      archive:writer,source:override.source ?? snap(rows),
      async verifyFreshCreation() { return { provider:'gcs',disposition:'created',ifGenerationMatch:'0',
        responseStatus:200,bucket,issuerPrincipal,createdAt:completedAt,ref:receipt.ref,...override.creation }; },
      async connectIndependentReader() {
        return { principal:override.effectiveReader ?? readerPrincipal, bucket, archive:independentArchive, receipts:independentReceipts };
      },
    },settingsPin,10000);
    return { check, context, receipt, rows, snap, independentArchive, independentReceipts,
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
