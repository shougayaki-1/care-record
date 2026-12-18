import 'server-only';

import { createHash } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database.generated';
import { getReportImageMachineToken } from './reportImageMachineToken';
import { writeAuthorizedReportImage, type ImageWriterPrototypePorts } from './reportImageWriterPrototype';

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
async function downloadBoundWebp(client: SupabaseClient<Database>, key: string, expectedSize: number): Promise<Buffer | null> {
  // Do not request image transforms: only the original immutable stored bytes are evidence.
  const { data, error } = await client.storage.from('report-images').download(key);
  if (error || !data || data.type !== 'image/webp' || data.size !== expectedSize) return null;
  return Buffer.from(await data.arrayBuffer());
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
      const bytes = await downloadBoundWebp(verifier, object.key, object.byteLength);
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
