// Disposable local E2E only. One outstanding synthetic event per session.
import { restorePendingPunch } from '@/features/attendance-v2/punch-sync/restorePendingPunch';

export type Punch = { eventId: string; kind: 'clock_in' | 'clock_out' | 'break_start' | 'break_end'; occurredAtMs: number };
type Envelope = { iv: Uint8Array<ArrayBuffer>; ciphertext: ArrayBuffer; expires: number; key: CryptoKey };

async function store(scope: string, change?: Envelope | null): Promise<Envelope | undefined> {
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
      if (change === null) table.delete(scope);
      else if (change) table.add(change, scope);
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
}

export async function resume(scope: string) {
  const entry = await store(scope);
  if (!entry) return null;
  if (!(entry.expires > Date.now())) {
    await clearPending(scope);
    return null;
  }
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: entry.iv,
    additionalData: new TextEncoder().encode(scope) }, entry.key, entry.ciphertext);
  const binding = { workspaceId: scope, workerId: scope };
  const ledger = restorePendingPunch(binding, { scope: binding,
    entries: [{ punch: JSON.parse(new TextDecoder().decode(plain)), phase: 'queued', attempt: 0 }] });
  if (!ledger) throw new Error('Invalid journal');
  return ledger.entries[0].punch;
}

export async function clearPending(scope: string) {
  await store(scope, null);
}
