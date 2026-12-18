import 'server-only';

import { createHash } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database.generated';
import { getReportImageMachineToken } from './reportImageMachineToken';
import {
  reconcileAuthorizedReportImage, writeAuthorizedReportImage, type ImageRecoveryPorts, type ImageWriterPrototypePorts,
} from './reportImageWriterPrototype';

const SHA256 = /^[0-9a-f]{64}$/;
const SESSION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
type Input = {
  actor: SupabaseClient<Database>;
  organizationId: string;
  reportId: string;
  reservationId: string;
  actorId: string;
  actorSessionId: string;
  file: File;
};
function machineSession(token: string): string {
  const decoded = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) as { session_id?: unknown };
  if (typeof decoded.session_id !== 'string' || !SESSION.test(decoded.session_id)) {
    throw new Error('Report image machine session unavailable');
  }
  return decoded.session_id;
}
function machineClient(token: string) {
  const origin = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!origin || !anon) throw new Error('Report image machine configuration unavailable');
  return createClient<Database>(origin, anon, {
    accessToken: async () => token,
    global: {
      fetch: (input, init) => fetch(input, { ...init, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(7500) }),
    },
  });
}
// Emit only coarse, fixed diagnostics. Never log provider messages, paths,
// image bytes, Auth headers, signed URLs, or arbitrary error codes.
export function readbackFailureClass(text: string): string {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return 'unclassified'; }
  if (!parsed || typeof parsed !== 'object') return 'unclassified';
  const { code, error, message } = parsed as Record<string, unknown>;
  const tag = [code, error].find(x => typeof x === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(x));
  const lower = typeof message === 'string' ? message.toLowerCase() : '';
  if (lower.includes('permission denied for table buckets')) return 'bucket_permission';
  if (lower.includes('permission denied for schema auth')) return 'auth_schema_permission';
  if (lower.includes('permission denied') || lower.includes('row-level security')) return 'database_permission';
  if (tag === 'NoSuchKey' || tag === 'not_found' || lower === 'object not found') return 'object_not_visible';
  if (tag === 'InvalidJWT' || tag === 'invalid_jwt') return 'invalid_token';
  if (tag === 'AccessDenied' || tag === 'access_denied') return 'access_denied';
  return 'unclassified';
}

async function readSmallProviderError(response: Response): Promise<string> {
  if (!response.body) return '';
  const read = response.body.getReader();
  try {
    const limit = 1024;
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    while (bytes < limit) {
      const next = await read.read();
      if (next.done) return Buffer.concat(chunks, bytes).toString('utf8');
      if (bytes + next.value.byteLength > limit) return '';
      chunks.push(next.value);
      bytes += next.value.byteLength;
    }
    return '';
  } catch { return ''; }
  finally { try { await read.cancel(); } finally { read.releaseLock(); } }
}

// Managed Storage distinguishes the authenticated object route from the
// storage-js download() alias. Do not loosen the route-scoped SQL policy.
export async function downloadBoundWebp(token: string, key: string, expectedSize: number): Promise<Buffer | null> {
  const origin = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const parts = key.split('/');
  if (!origin || !anon || parts.length !== 3 || !SESSION.test(parts[0]) || !SESSION.test(parts[1])
    || !parts[2].endsWith('.webp') || !SESSION.test(parts[2].slice(0, -5))
    || !Number.isSafeInteger(expectedSize) || expectedSize < 1 || expectedSize > 10 * 1024 * 1024) return null;
  const root = origin.replace(/\/$/, '');
  const url = root + '/storage/v1/object/authenticated/report-images/' + parts.map(encodeURIComponent).join('/');
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const response = await fetch(url, {
      headers: { apikey: anon, authorization: `Bearer ${token}` },
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(7500),
    });
    if (!response.ok) {
      const failure = readbackFailureClass(await readSmallProviderError(response));
      console.warn(JSON.stringify({ severity: 'WARNING', message: 'report_image_readback_rejected', status: response.status, failure }));
      return null;
    }
    if (response.headers.get('content-type')?.split(';', 1)[0].trim() !== 'image/webp' || !response.body) {
      await response.body?.cancel();
      return null;
    }
    reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > expectedSize) { await reader.cancel(); return null; }
      chunks.push(value);
    }
    return size === expectedSize ? Buffer.concat(chunks, size) : null;
  } catch {
    return null;
  } finally {
    reader?.releaseLock();
  }
}

export async function storeReportImageThroughMachine(input: Input) {
  const { actor, organizationId, reportId, reservationId, actorId, actorSessionId, file } = input;
  const [writerToken, verifierToken] = await Promise.all([
    getReportImageMachineToken('writer'), getReportImageMachineToken('verifier'),
  ]);
  const writerSession = machineSession(writerToken);
  const verifierSession = machineSession(verifierToken);
  if (writerSession === verifierSession) throw new Error('Report image machine sessions are not isolated');
  const writer = machineClient(writerToken);
  const verifier = machineClient(verifierToken);
  const binding = { reservationId, organizationId, reportId, actorId, actorSessionId, writerGrantId: writerSession };
  const ports: ImageWriterPrototypePorts = {
    async lookupAuthorized(id) {
      if (id !== reservationId) return { kind: 'unavailable' };
      // This only supplies an intent to prepare. Claim is authoritative.
      return { kind: 'reserved', binding };
    },
    async claim({ object }) {
      const { data, error } = await actor.rpc('claim_report_image_machine', {
        p_reservation: reservationId, p_organization: organizationId, p_report: reportId,
        p_writer_session: writerSession, p_verifier_session: verifierSession,
        p_sha: object.sha256, p_size: object.byteLength,
      });
      if (error) throw new Error('Report image claim status unknown');
      return data === true ? 'first_attempt' : 'rejected';
    },
    async createObject({ object }, bytes) {
      const { error } = await writer.storage.from(object.bucket).upload(object.key, bytes, {
        contentType: object.contentType, cacheControl: '0', upsert: false,
      });
      if (error) throw new Error('Report image Storage status unknown');
    },
    async verifyStoredObject({ object }) {
      const bytes = await downloadBoundWebp(verifierToken, object.key, object.byteLength);
      if (!bytes || createHash('sha256').update(bytes).digest('hex') !== object.sha256) {
        return { kind: 'unconfirmed', reason: 'unavailable' };
      }
      const { data, error } = await verifier.rpc('attest_report_image_machine', {
        p_reservation: reservationId, p_sha: object.sha256, p_size: object.byteLength,
      });
      if (error || data !== true) return { kind: 'unconfirmed', reason: 'unavailable' };
      return { kind: 'scoped_readback', algorithm: 'sha256', object };
    },
    async finalize() {
      const { data, error } = await actor.rpc('finalize_report_image_machine', { p_reservation: reservationId });
      if (error || typeof data !== 'string' || !SESSION.test(data)) return null;
      return { imageId: data };
    },
  };
  return writeAuthorizedReportImage(ports, reservationId, file);
}

export type ReportImageRecoveryState = 'published' | 'waiting' | 'unverified';
type RecoveryRequest = Pick<Input, 'actor' | 'organizationId' | 'reportId' | 'actorId' | 'actorSessionId'> & {
  attemptId: string;
};

/** Starts at most one verifier-only lease after the original writer lease is
 * expired. The browser never provides a path, checksum, or machine identity.
 * No write/upload/delete port is available in this flow. */
export async function recoverReportImageThroughMachine(input: RecoveryRequest): Promise<ReportImageRecoveryState> {
  const { actor, organizationId, reportId, attemptId, actorId, actorSessionId } = input;
  const args = { p_organization: organizationId, p_report: reportId, p_attempt: attemptId };

  async function status() {
    const { data, error } = await actor.rpc('get_report_image_machine_attempt', args);
    return error ? null : data;
  }
  async function finalize() {
    const { data, error } = await actor.rpc('finalize_report_image_machine_recovery', args);
    return !error && typeof data === 'string' && SESSION.test(data) ? { imageId: data } : null;
  }
  try {
    const state = await status();
    if (state === 'published' || state === 'waiting') return state;
    if (state === 'attested') return await finalize() ? 'published' : 'unverified';
    if (state !== 'recoverable') return 'unverified';

    const token = await getReportImageMachineToken('verifier');
    const verifierSession = machineSession(token);
    const begun = await actor.rpc('begin_report_image_machine_recovery', { ...args, p_verifier_session: verifierSession });
    if (begun.error || begun.data !== true) {
      // Race/lost response: a status read never grants another lease or writes.
      const current = await status();
      return current === 'published' || current === 'waiting' ? current : 'unverified';
    }
    const verifier = machineClient(token);
    const { data, error } = await verifier.rpc('read_report_image_machine_recovery_intent');
    if (error || !data || Array.isArray(data) || typeof data !== 'object') return 'unverified';
    const { reservationId, writerGrantId, sha256, byteLength } = data;
    if (data.organizationId !== organizationId || data.reportId !== reportId
      || data.actorId !== actorId || data.actorSessionId !== actorSessionId
      || typeof reservationId !== 'string' || !SESSION.test(reservationId)
      || typeof writerGrantId !== 'string' || !SESSION.test(writerGrantId) || writerGrantId === verifierSession
      || typeof sha256 !== 'string' || !SHA256.test(sha256)
      || typeof byteLength !== 'number' || !Number.isSafeInteger(byteLength) || byteLength < 1 || byteLength > 10 * 1024 * 1024) {
      return 'unverified';
    }
    const binding = { reservationId, organizationId, reportId, actorId, actorSessionId, writerGrantId };
    const object = {
      bucket: 'report-images' as const, contentType: 'image/webp' as const,
      key: `${organizationId}/${reportId}/${reservationId}.webp`, sha256, byteLength,
    };
    const ports: ImageRecoveryPorts = {
      async lookupAuthorized(id) {
        return id === reservationId ? { kind: 'pending', intent: { binding, object } } : { kind: 'unavailable' };
      },
      async verifyStoredObject() {
        const bytes = await downloadBoundWebp(token, object.key, byteLength);
        if (!bytes || createHash('sha256').update(bytes).digest('hex') !== sha256) {
          return { kind: 'unconfirmed', reason: 'unavailable' };
        }
        const verdict = await verifier.rpc('attest_report_image_machine_recovery', {
          p_reservation: reservationId, p_sha: sha256, p_size: byteLength,
        });
        return !verdict.error && verdict.data === true
          ? { kind: 'scoped_readback', algorithm: 'sha256', object }
          : { kind: 'unconfirmed', reason: 'unavailable' };
      },
      finalize,
    };
    return (await reconcileAuthorizedReportImage(ports, reservationId)).kind === 'complete' ? 'published' : 'unverified';
  } catch {
    // Don't expose provider responses or turn an uncertain operation into a
    // fresh reservation. The same scoped status can be checked again.
    return 'unverified';
  }
}
