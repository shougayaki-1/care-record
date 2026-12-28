import 'server-only';
import { createPublicKey, verify } from 'node:crypto';
import { z } from 'zod';
import { ArchiveFailure, decodeBase64, digest, encode, requireActive, requireCondition, sha256 } from '@/utils/auditArchive/contracts';
import { createArchiveStore } from '@/utils/auditArchive/gcs';
import { createRemoteVerificationSource } from './remoteSource';
import { verificationRequestId } from './worker';
import { reviewScheduledGcsVerificationReceipt } from './scheduledGcsReceiptReadback';
import { scheduledReceiptReviewApprovalSchema } from './scheduledReceiptService';

type Env = Readonly<Record<string, string | undefined>>;
const maxPacket = 120 * 1024;
const maxDocument = 16 * 1024;
const maxAttestationMs = 10 * 60_000;
const maxHistoryLagMs = 30 * 60_000;
const principal = z.string().regex(/^[a-z][a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/);
const id = z.string().regex(/^[1-9][0-9]{0,19}$/);
const attempt = z.string().regex(/^[1-9][0-9]{0,5}$/);
const bearer = /^[A-Za-z0-9._~-]{1,8192}$/;
const approvalSchema = scheduledReceiptReviewApprovalSchema.extend({
  version: z.literal('audit-scheduled-gcs-receipt-review:1'),
  runId: id, attempt, approvedCreateEvidenceDigest: digest,
});
const proof = z.string().min(1).max(4 * Math.ceil(maxDocument / 3));
const capabilitySchema = z.strictObject({
  effectivePrincipal: principal,
  accessTokenDigest: digest,
  disposition: z.literal('read_only'),
});
const payloadSchema = z.strictObject({
  schema: z.literal('audit-protected-scheduled-review:1'),
  issuedAt: z.iso.datetime(), expiresAt: z.iso.datetime(),
  origin: z.string().max(256),
  approval: approvalSchema,
  archiveReader: capabilitySchema,
  independentReader: capabilitySchema,
  window: proof, history: proof, context: proof, freshCreation: proof,
});
const envelopeSchema = z.strictObject({
  payload: z.string().min(1).max(maxPacket),
  signature: z.string().length(88),
});
function parse<T>(schema: z.ZodType<T>, bytes: Buffer): T {
  let raw: unknown;
  try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new ArchiveFailure('mismatch'); }
  const parsed = schema.safeParse(raw);
  requireCondition(parsed.success && bytes.equals(encode(parsed.data)));
  return parsed.data;
}
function document(value: string, expected: string) {
  const bytes = decodeBase64(value);
  requireCondition(bytes.length > 0 && bytes.length <= maxDocument && sha256(bytes) === expected);
  return bytes;
}

export function protectedScheduledReviewEnabled(env: Env) {
  return env.AUDIT_SCHEDULED_REVIEW_ENABLED === 'true'
    && (env.APP_ENV === 'staging' || (env.APP_ENV === 'production' && env.AUDIT_SCHEDULED_REVIEW_PRODUCTION_APPROVED === 'true'));
}

// The independently provisioned operator/observer must authenticate the actual
// provider exchange and each short-lived read-only access token before signing.
// A signature proves that trust anchor's attestation, not Google IAM itself.
// Nothing here obtains credentials, trusts a claimed email alone, or writes.
export function validateProtectedScheduledReview(raw: Buffer, env: Env, now = Date.now()) {
  if (!protectedScheduledReviewEnabled(env) || !digest.safeParse(env.AUDIT_SCHEDULED_REVIEW_APPROVAL_SHA256).success
    || !digest.safeParse(env.AUDIT_SCHEDULED_REVIEW_SIGNER_SHA256).success
    || !env.AUDIT_SCHEDULED_REVIEW_SIGNER_SPKI || env.AUDIT_SCHEDULED_REVIEW_SIGNER_SPKI.length > 256
    || !env.AUDIT_VERIFIER_ORIGIN || !env.CRON_SECRET || /[\r\n]/.test(env.CRON_SECRET)
    || !env.AUDIT_REVIEW_ARCHIVE_READ_TOKEN || !bearer.test(env.AUDIT_REVIEW_ARCHIVE_READ_TOKEN)
    || !env.AUDIT_REVIEW_INDEPENDENT_READ_TOKEN || !bearer.test(env.AUDIT_REVIEW_INDEPENDENT_READ_TOKEN)
    || env.AUDIT_REVIEW_ARCHIVE_READ_TOKEN === env.AUDIT_REVIEW_INDEPENDENT_READ_TOKEN
    || !Number.isFinite(now)) throw new ArchiveFailure('not_configured');
  requireCondition(Buffer.isBuffer(raw) && raw.length > 0 && raw.length <= maxPacket);
  const envelope = parse(envelopeSchema, raw);
  const payload = decodeBase64(envelope.payload);
  const signature = decodeBase64(envelope.signature);
  const spki = decodeBase64(env.AUDIT_SCHEDULED_REVIEW_SIGNER_SPKI);
  requireCondition(signature.length === 64 && sha256(spki) === env.AUDIT_SCHEDULED_REVIEW_SIGNER_SHA256);
  let authentic = false;
  try {
    const key = createPublicKey({ key: spki, format: 'der', type: 'spki' });
    authentic = key.asymmetricKeyType === 'ed25519' && verify(null, payload, key, signature);
  } catch { throw new ArchiveFailure('mismatch'); }
  requireCondition(authentic);
  const packet = parse(payloadSchema, payload);
  const approved = packet.approval;
  const issued = Date.parse(packet.issuedAt), expires = Date.parse(packet.expiresAt);
  requireCondition(issued <= now && now < expires && expires - issued <= maxAttestationMs
    && approved.environment === env.APP_ENV && packet.origin === env.AUDIT_VERIFIER_ORIGIN
    && sha256(encode(approved)) === env.AUDIT_SCHEDULED_REVIEW_APPROVAL_SHA256
    && approved.issuerPrincipal !== approved.readerPrincipal
    && packet.independentReader.effectivePrincipal === approved.readerPrincipal
    && packet.archiveReader.effectivePrincipal !== approved.readerPrincipal
    && packet.archiveReader.accessTokenDigest === sha256(Buffer.from(env.AUDIT_REVIEW_ARCHIVE_READ_TOKEN))
    && packet.independentReader.accessTokenDigest === sha256(Buffer.from(env.AUDIT_REVIEW_INDEPENDENT_READ_TOKEN))
    && packet.archiveReader.accessTokenDigest !== packet.independentReader.accessTokenDigest);
  const origin = new URL(packet.origin);
  requireCondition(origin.protocol === 'https:' && origin.origin === packet.origin && !origin.username && !origin.password);
  const proofs = {
    window: document(packet.window, approved.approvedWindowDigest),
    history: document(packet.history, approved.approvedHistoryDigest),
    context: document(packet.context, approved.approvedContextDigest),
    freshCreation: document(packet.freshCreation, approved.approvedCreateEvidenceDigest),
  };
  // A freshly signed packet is insufficient if its observation was old.
  let observed: unknown;
  try { observed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(proofs.history)); }
  catch { throw new ArchiveFailure('mismatch'); }
  const history = z.object({ coversThrough: z.iso.datetime() }).safeParse(observed);
  requireCondition(history.success);
  const through = Date.parse(history.data.coversThrough);
  requireCondition(through <= issued && issued - through <= maxHistoryLagMs);
  return { packet, proofs, expires };
}

function authorizeGcsRead(bucket: string, token: string, expires: number) {
  return async (url: URL, signal?: AbortSignal): Promise<HeadersInit> => {
    requireActive(signal);
    const path = `/storage/v1/b/${encodeURIComponent(bucket)}/o`;
    requireCondition(Date.now() < expires && url.origin === 'https://storage.googleapis.com'
      && !url.username && !url.password && !url.hash
      && (url.pathname === path || url.pathname.startsWith(path + '/')));
    return { authorization: `Bearer ${token}` };
  };
}

type Status = 'verified_current_receipt' | 'incomplete' | 'not_configured' | 'mismatch' | 'unavailable';

/** Exact scheduled-attempt reviewer. The independent host supplies a pinned,
 * signed packet and two independently attested read-only credentials; the
 * existing snapshot entry is used only for page/recompute, never begin.
 * A positive result is preservation evidence, not permission to activate. */
export async function runProtectedScheduledReview(raw: Buffer, env: Env = process.env): Promise<{
  status: Status; activation: 'not_authorized';
}> {
  const activation = 'not_authorized' as const;
  try {
    const { packet, proofs, expires } = validateProtectedScheduledReview(raw, env);
    const approved = packet.approval;
    const remaining = Math.min(30_000, expires - Date.now());
    if (remaining < 2) throw new ArchiveFailure('incomplete');
    const abort = AbortSignal.timeout(remaining);
    const archive = createArchiveStore(approved.bucket, null, authorizeGcsRead(approved.bucket, env.AUDIT_REVIEW_ARCHIVE_READ_TOKEN!, expires));
    const readerAuth = authorizeGcsRead(approved.bucket, env.AUDIT_REVIEW_INDEPENDENT_READ_TOKEN!, expires);
    // All upstream operations remain read-only. The #527 service scopes the
    // independent store; the initial archive store is clipped here as well.
    const current = `archive/${approved.environment}/${approved.cutoverId}/`;
    const previous = `archive/${approved.environment}/pre-cutover/`;
    const control = `control/${approved.environment}/`;
    const source = createRemoteVerificationSource(packet.origin, approved.environment, env.CRON_SECRET!,
      verificationRequestId(approved.environment, approved.runId, approved.attempt));
    const result = await reviewScheduledGcsVerificationReceipt(approved, {
      async fetchProof(kind) { return Buffer.from(proofs[kind]); },
      archive: {
        list(prefix, cursor, signal) {
          requireCondition(prefix === current + 'manifests/' || prefix === previous + 'manifests/');
          return archive.list(prefix, cursor, signal);
        },
        read(name, generation, signal) {
          requireCondition(name.length <= 512 && /^[A-Za-z0-9_./-]+$/.test(name)
            && name.split('/').every(x => x && x !== '.' && x !== '..')
            && (name.startsWith(current) || name.startsWith(previous) || name.startsWith(control)));
          return archive.read(name, generation, signal);
        },
      },
      snapshot: { page: source.page, recompute: source.recompute },
    }, {
      async readApprovedCreateEvidence(signal) { requireActive(signal); return Buffer.from(proofs.freshCreation); },
      async openAttestedReader(signal) {
        requireActive(signal);
        return { effectivePrincipal: packet.independentReader.effectivePrincipal, bucket: approved.bucket, authorizeRead: readerAuth };
      },
    }, { signal: abort, budgetMs: remaining });
    requireActive(abort);
    if (Date.now() >= expires) throw new ArchiveFailure('incomplete');
    return result;
  } catch (error) {
    return { status: error instanceof ArchiveFailure ? error.category : 'unavailable', activation };
  }
}

export async function readProtectedReviewPacket(input: AsyncIterable<Uint8Array | string>, signal?: AbortSignal) {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of input) {
    requireActive(signal);
    const bytes = Buffer.from(part);
    size += bytes.length;
    if (size > maxPacket) throw new ArchiveFailure('mismatch');
    parts.push(bytes);
  }
  requireActive(signal);
  return Buffer.concat(parts);
}
