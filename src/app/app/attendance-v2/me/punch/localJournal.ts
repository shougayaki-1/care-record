// Disposable local E2E only. One outstanding synthetic event per session.
import { restorePendingPunch } from '@/features/attendance-v2/punch-sync/restorePendingPunch';

export type Punch = { eventId: string; kind: 'clock_in' | 'clock_out' | 'break_start' | 'break_end'; occurredAtMs: number };
type Envelope = { iv: Uint8Array<ArrayBuffer>; ciphertext: ArrayBuffer; expires: number; key: CryptoKey };

// Use the opaque bytes already present in the local envelope as its version.
// Never add an event or staff identifier in cleartext.
type Version = Pick<Envelope, 'iv' | 'ciphertext'>;
export type Pending = { punch: Punch; version?: Version };

function sameBytes(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

function matches(stored: Envelope | undefined, version: Version) {
  return !!stored && sameBytes(stored.iv, version.iv)
    && sameBytes(new Uint8Array(stored.ciphertext), new Uint8Array(version.ciphertext));
}

async function store(scope: string, change?: Envelope | { remove: Version }): Promise<Envelope | undefined> {
  if (location.hostname !== '127.0.0.1') throw new Error('Local only');
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('synthetic-punch', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('pending');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  try {
    return await new Promise<Envelope | undefined>((resolve, reject) => {
      const tx = db.transaction('pending', 'readwrite');
      const table = tx.objectStore('pending');
      const read = table.get(scope);
      if (change && 'remove' in change) {
        // Compare and delete inside the SAME IndexedDB transaction. A late
        // receipt from an old tab cannot delete its successor's pending event.
        read.onsuccess = () => { if (matches(read.result, change.remove)) table.delete(scope); };
      } else if (change) table.add(change, scope);
      tx.oncomplete = () => resolve(read.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

export async function save(scope: string, punch: Punch) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const bytes = new TextEncoder();
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bytes.encode(scope) },
    key, bytes.encode(JSON.stringify(punch)));
  await store(scope, { iv, key, ciphertext, expires: Date.now() + 86400000 });
  return { iv, ciphertext };
}

export async function resume(scope: string): Promise<Pending | null> {
  let entry = await store(scope);
  if (!entry) return null;
  if (!(entry.expires > Date.now())) {
    await clearPending(scope, entry);
    entry = await store(scope);
    if (!entry) return null;
    if (!(entry.expires > Date.now())) throw new Error('Journal changed; reload');
  }
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: entry.iv,
    additionalData: new TextEncoder().encode(scope) }, entry.key, entry.ciphertext);
  const binding = { workspaceId: scope, workerId: scope };
  const ledger = restorePendingPunch(binding, { scope: binding,
    entries: [{ punch: JSON.parse(new TextDecoder().decode(plain)), phase: 'queued', attempt: 0 }] });
  if (!ledger) throw new Error('Invalid journal');
  return { punch: ledger.entries[0].punch, version: { iv: entry.iv, ciphertext: entry.ciphertext } };
}

export async function clearPending(scope: string, version: Version) {
  await store(scope, { remove: version });
}
