import 'server-only';

import { createHash } from 'node:crypto';
import { sanitizeUploadedImage } from '@/utils/uploadSecurity';

/**
 * Report-image intent orchestration. Storage and credentials are owned by
 * the injected server adapters; caller-provided bytes are normalized here.
 */
const BUCKET = 'report-images';
const CONTENT_TYPE = 'image/webp';
const MAX_BYTES = 10 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256 = /^[0-9a-f]{64}$/;

type ReservationBinding = Readonly<{
  reservationId: string;
  organizationId: string;
  reportId: string;
  actorId: string;
  actorSessionId: string;
  writerGrantId: string; // Authoritative identity/epoch, not a credential.
}>;
type StoredObject = Readonly<{
  bucket: typeof BUCKET;
  key: string;
  contentType: typeof CONTENT_TYPE;
  byteLength: number;
  sha256: string;
}>;
export type ImageWriteIntent = Readonly<{ binding: ReservationBinding; object: StoredObject }>;

type VerifiedObject = Readonly<{
  kind: 'provider_checksum' | 'scoped_readback';
  algorithm: 'sha256';
  object: StoredObject;
}>;
type StorageVerification = VerifiedObject | Readonly<{
  kind: 'unconfirmed';
  reason: 'unavailable' | 'request_echo' | 'caller_metadata' | 'unsupported_checksum';
}>;

type AuthorizedOperation = { kind: 'reserved'; binding: ReservationBinding }
  | { kind: 'pending'; intent: ImageWriteIntent }
  | { kind: 'complete'; intent: ImageWriteIntent; imageId: string }
  | { kind: 'unavailable' };

export type ImageWriterPrototypePorts = {
  /** Bound to the verified caller, active session, and exact org/report/reservation
   * and writer grant. A reservation UUID alone is not authentication. */
  lookupAuthorized(reservationId: string): Promise<AuthorizedOperation>;
  /** After decode, the authoritative transaction must recheck the same actor and
   * active session, current edit privilege, exact org/report, unapproved and not
   * deleted, reservation not expired/revoked, and exact grant still active for the
   * target. It must compare-and-set the exact intent in that same transaction.
   * 'same_intent' never grants another write attempt. */
  claim(intent: ImageWriteIntent): Promise<'first_attempt' | 'same_intent' | 'rejected'>;
  /** Exact-object create only. The deployed adapter must enforce the exact grant,
   * scope, expiry, and revocation at use; an acknowledgement/rejection does not
   * prove the stored bytes. */
  createObject(intent: ImageWriteIntent, processedBytes: Buffer): Promise<void>;
  /** Only an authenticated provider-issued stored-bytes SHA-256 or SHA-256
   * recomputed over a separately authorized exact-object read qualifies.
   * Echoed checksums, caller-set metadata or weaker algorithms are unconfirmed. */
  verifyStoredObject(intent: ImageWriteIntent): Promise<StorageVerification>;
  /** In the same DB transaction, recheck the same actor and active session,
   * current edit privilege, exact org/report, unapproved and not deleted,
   * reservation not expired/revoked, exact grant not expired/revoked for that
   * target and the durable claim/evidence. Only then may it complete the
   * reservation, expose metadata and append a single success audit together.
   * On refusal, mutate none of those; a replay rechecks the binding and rights. */
  finalize(intent: ImageWriteIntent, evidence: VerifiedObject): Promise<{ imageId: string } | null>;
};

export type ImageRecoveryPorts = Pick<ImageWriterPrototypePorts, 'lookupAuthorized' | 'verifyStoredObject' | 'finalize'>;

type ImageWriterResult = { kind: 'complete'; imageId: string }
  | { kind: 'pending' }
  | { kind: 'rejected' };

function validBinding(requestedReservation: string, binding: ReservationBinding): boolean {
  return UUID.test(requestedReservation)
    && binding.reservationId === requestedReservation
    && UUID.test(binding.organizationId)
    && UUID.test(binding.reportId)
    && UUID.test(binding.actorId)
    && UUID.test(binding.actorSessionId)
    && UUID.test(binding.writerGrantId);
}

function objectKey(binding: ReservationBinding): string {
  return `${binding.organizationId}/${binding.reportId}/${binding.reservationId}.webp`;
}

function validIntent(reservationId: string, intent: ImageWriteIntent): boolean {
  return validBinding(reservationId, intent.binding)
    && intent.object.bucket === BUCKET
    && intent.object.key === objectKey(intent.binding)
    && intent.object.contentType === CONTENT_TYPE
    && Number.isSafeInteger(intent.object.byteLength)
    && intent.object.byteLength > 0
    && intent.object.byteLength <= MAX_BYTES
    && SHA256.test(intent.object.sha256);
}

function sameObject(left: StoredObject, right: StoredObject): boolean {
  return left.bucket === right.bucket && left.key === right.key
    && left.contentType === right.contentType
    && left.byteLength === right.byteLength && left.sha256 === right.sha256;
}

function recordWithOwnFields(value: unknown, required: readonly string[]): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && required.every(field => Object.hasOwn(value, field));
}

/** Validate a trusted port's return schema on arrival. The tag is not proof
 * of source on its own: the deployed adapter must actually establish it. */
function parseStorageVerification(value: unknown): VerifiedObject | null {
  if (!recordWithOwnFields(value, ['kind', 'algorithm', 'object'])) return null;
  const { kind, algorithm, object } = value;
  if ((kind !== 'provider_checksum' && kind !== 'scoped_readback') || algorithm !== 'sha256') return null;
  if (!recordWithOwnFields(object, ['bucket', 'key', 'contentType', 'byteLength', 'sha256'])) return null;
  const { bucket, key, contentType, byteLength, sha256 } = object;
  if (bucket !== BUCKET || typeof key !== 'string' || contentType !== CONTENT_TYPE
    || typeof byteLength !== 'number' || !Number.isSafeInteger(byteLength) || byteLength < 1 || byteLength > MAX_BYTES
    || typeof sha256 !== 'string' || !SHA256.test(sha256)) return null;
  return { kind, algorithm, object: { bucket, key, contentType, byteLength, sha256 } };
}

async function confirm(
  ports: ImageRecoveryPorts, intent: ImageWriteIntent,
): Promise<ImageWriterResult> {
  try {
    const verified = parseStorageVerification(await ports.verifyStoredObject(intent));
    if (!verified || !sameObject(intent.object, verified.object)) return { kind: 'pending' };
    const committed = await ports.finalize(intent, verified);
    return committed && UUID.test(committed.imageId)
      ? { kind: 'complete', imageId: committed.imageId }
      : { kind: 'pending' };
  } catch {
    return { kind: 'pending' };
  }
}

/** The only operation that can reach createObject. Actual decoder runs inside the
 * reference writer; callers cannot supply a prepared flag/digest. Keep it offline. */
export async function writeAuthorizedReportImage(
  ports: ImageWriterPrototypePorts, reservationId: string, file: File,
): Promise<ImageWriterResult> {
  if (!UUID.test(reservationId)) return { kind: 'rejected' };
  let operation: AuthorizedOperation;
  try {
    operation = await ports.lookupAuthorized(reservationId);
  } catch {
    return { kind: 'pending' };
  }
  if (operation.kind === 'unavailable') return { kind: 'rejected' };
  if (operation.kind !== 'reserved' && !validIntent(reservationId, operation.intent)) return { kind: 'pending' };
  const binding = operation.kind === 'reserved' ? operation.binding : operation.intent.binding;
  if (!validBinding(reservationId, binding)) return { kind: 'rejected' };

  // The existing decoder can call an optional scanner. This offline prototype
  // must not send anything to it even when run with a configured environment.
  if (process.env.MALWARE_SCAN_URL) return { kind: 'rejected' };
  let processed: Buffer;
  try {
    processed = (await sanitizeUploadedImage(file)).bytes;
  } catch {
    return { kind: 'rejected' };
  }
  if (processed.length === 0 || processed.length > MAX_BYTES) return { kind: 'rejected' };

  const intent: ImageWriteIntent = {
    binding,
    object: {
      bucket: BUCKET,
      key: objectKey(binding),
      contentType: CONTENT_TYPE,
      byteLength: processed.length,
      sha256: createHash('sha256').update(processed).digest('hex'),
    },
  };
  if (operation.kind !== 'reserved' && !sameObject(intent.object, operation.intent.object)) {
    return { kind: 'rejected' };
  }
  if (operation.kind === 'complete') {
    return UUID.test(operation.imageId)
      ? { kind: 'complete', imageId: operation.imageId }
      : { kind: 'pending' };
  }
  if (operation.kind === 'pending') return confirm(ports, operation.intent);

  let claim: Awaited<ReturnType<ImageWriterPrototypePorts['claim']>>;
  try {
    claim = await ports.claim(intent);
  } catch {
    // The durable claim itself may have succeeded. Do not create based on doubt.
    return { kind: 'pending' };
  }
  if (claim === 'rejected') return { kind: 'rejected' };
  if (claim !== 'first_attempt' && claim !== 'same_intent') return { kind: 'pending' };
  if (claim === 'first_attempt') {
    try {
      await ports.createObject(intent, processed);
    } catch {
      // The write may have succeeded; reconcile, never overwrite/delete/resend.
    }
  }
  return confirm(ports, intent);
}

/** Resume with no original file and no Storage write. The finalizer may commit
 * exactly the attested intent, but there is no authority to re-create an object. */
export async function reconcileAuthorizedReportImage(
  ports: ImageRecoveryPorts, reservationId: string,
): Promise<ImageWriterResult> {
  if (!UUID.test(reservationId)) return { kind: 'rejected' };
  let operation: AuthorizedOperation;
  try {
    operation = await ports.lookupAuthorized(reservationId);
  } catch {
    return { kind: 'pending' };
  }
  if (operation.kind === 'unavailable') return { kind: 'rejected' };
  if (operation.kind === 'reserved') return { kind: 'pending' };
  if (!validIntent(reservationId, operation.intent)) return { kind: 'pending' };
  if (operation.kind === 'complete') {
    return UUID.test(operation.imageId)
      ? { kind: 'complete', imageId: operation.imageId }
      : { kind: 'pending' };
  }
  return confirm(ports, operation.intent);
}
