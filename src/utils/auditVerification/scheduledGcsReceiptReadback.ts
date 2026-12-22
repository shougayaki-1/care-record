import 'server-only';
import { z } from 'zod';
import { ArchiveFailure, digest, encode, refSchema, requireActive, requireCondition, sha256, type ObjectRef } from '@/utils/auditArchive/contracts';
import { createArchiveStore } from '@/utils/auditArchive/gcs';
import {
  reviewScheduledVerificationReceipt, scheduledReceiptReviewApprovalSchema,
  type ScheduledReceiptReviewOptions, type ScheduledReceiptReviewSources,
} from './scheduledReceiptService';

const maxProofBytes = 16 * 1024;
const principal = z.string().regex(/^[a-z][a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/);
const ref = refSchema.strict();
const bindingSchema = z.strictObject({
  environment: z.enum(['staging', 'production']),
  cutoverId: z.uuid(),
  runId: z.string().regex(/^[1-9][0-9]{0,19}$/),
  attempt: z.string().regex(/^[1-9][0-9]{0,5}$/),
  bucket: z.string().regex(/^[a-z0-9-]{3,63}$/),
  issuerPrincipal: principal,
  readerPrincipal: principal,
  approvedCreateEvidenceDigest: digest,
});
const combinedApprovalSchema = scheduledReceiptReviewApprovalSchema.extend({
  ...bindingSchema.shape,
  version: z.literal('audit-scheduled-gcs-receipt-review:1'),
});
const evidenceSchema = bindingSchema.omit({ readerPrincipal: true, approvedCreateEvidenceDigest: true }).extend({
  schema: z.literal('audit-gcs-fresh-create-evidence:1'),
  provider: z.literal('gcs'),
  request: z.strictObject({ method: z.literal('POST'), ifGenerationMatch: z.literal('0'), object: z.string() }),
  response: z.strictObject({ status: z.union([z.literal(200), z.literal(201)]), createdAt: z.iso.datetime(), ref }),
});

type ReadAuthorization = (url: URL, signal?: AbortSignal) => Promise<HeadersInit>;
interface ReadbackAuthorities {
  // An independent authenticated record of the exact upload exchange. A GET,
  // ordinary create/reconcile, or a configured sender name cannot produce this.
  readApprovedCreateEvidence(signal: AbortSignal): Promise<Buffer | null>;
  // The host must establish the effective identity and bind the returned request
  // authorizer to it. This adapter never infers a principal from configuration.
  openAttestedReader(signal: AbortSignal): Promise<{
    effectivePrincipal: string; bucket: string; authorizeRead: ReadAuthorization;
  }>;
}
type Ports = Pick<ScheduledReceiptReviewSources, 'verifyFreshCreation' | 'connectIndependentReader'>;

function sameRef(a: ObjectRef, b: ObjectRef) {
  return a.name === b.name && a.generation === b.generation && a.size === b.size && a.digest === b.digest;
}

function unambiguousName(name: string): boolean {
  return name.length <= 512 && /^[A-Za-z0-9_./-]+$/.test(name)
    && name.split('/').every(part => part && part !== '.' && part !== '..');
}

/** Adapts an approved exact attempt's receipt and a separately attested GCS
 * reader to the readback service. Only reading is exposed. No default ADC,
 * token exchange, filesystem credential access, upload or log/API lookup. */
export function createScheduledGcsReceiptReadback(bindingInput: unknown, authorities: ReadbackAuthorities): Ports {
  const parsed = bindingSchema.safeParse(bindingInput);
  if (!parsed.success || parsed.data.readerPrincipal === parsed.data.issuerPrincipal
    || !parsed.data.bucket.includes(`-${parsed.data.environment}-`)) {
    throw new ArchiveFailure('not_configured');
  }
  const bound = parsed.data;
  const object = `verification/${bound.environment}/runs/${bound.runId}/${bound.attempt}.json`;
  const currentArchive = `archive/${bound.environment}/${bound.cutoverId}/`;
  const predecessor = `archive/${bound.environment}/pre-cutover/`;
  const control = `control/${bound.environment}/`;
  return {
    async verifyFreshCreation(expect, signal) {
      requireActive(signal);
      requireCondition(expect.name === object && ref.safeParse(expect).success);
      const raw = await authorities.readApprovedCreateEvidence(signal);
      requireActive(signal);
      if (raw === null) throw new ArchiveFailure('incomplete');
      requireCondition(Buffer.isBuffer(raw) && raw.length > 0 && raw.length <= maxProofBytes);
      const bytes = Buffer.from(raw);
      requireCondition(sha256(bytes) === bound.approvedCreateEvidenceDigest);
      let data: unknown;
      try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
      catch { throw new ArchiveFailure('mismatch'); }
      const parsedEvidence = evidenceSchema.safeParse(data);
      requireCondition(parsedEvidence.success);
      const proof = parsedEvidence.data;
      requireCondition(bytes.equals(encode(proof)) && proof.environment === bound.environment
        && proof.cutoverId === bound.cutoverId && proof.runId === bound.runId && proof.attempt === bound.attempt
        && proof.bucket === bound.bucket && proof.issuerPrincipal === bound.issuerPrincipal
        && proof.request.object === object && sameRef(proof.response.ref, expect));
      return {
        provider: 'gcs', disposition: 'created', ifGenerationMatch: '0', responseStatus: proof.response.status,
        bucket: bound.bucket, issuerPrincipal: bound.issuerPrincipal, createdAt: proof.response.createdAt, ref: proof.response.ref,
      };
    },
    async connectIndependentReader(signal) {
      requireActive(signal);
      const reader = await authorities.openAttestedReader(signal);
      requireActive(signal);
      requireCondition(reader.effectivePrincipal === bound.readerPrincipal && reader.bucket === bound.bucket
        && typeof reader.authorizeRead === 'function');
      // The acquisition deadline is closed as soon as the connector returns.
      // Subsequent reads get the enclosing review's signal from its caller.
      const store = createArchiveStore(bound.bucket, null, reader.authorizeRead.bind(reader));
      return {
        principal: bound.readerPrincipal, bucket: bound.bucket,
        archive: {
          list(prefix, cursor, local) {
            requireCondition(prefix === `${currentArchive}manifests/` || prefix === `${predecessor}manifests/`);
            return store.list(prefix, cursor, local);
          },
          read(name, generation, local) {
            requireCondition(unambiguousName(name) && (name.startsWith(currentArchive)
              || name.startsWith(predecessor) || name.startsWith(control)));
            return store.read(name, generation, local);
          },
        },
        receipts: {
          read(name, generation, local) {
            requireCondition(name === object);
            return store.read(name, generation, local);
          },
        },
      };
    },
  };
}

type ReviewInputs = Omit<ScheduledReceiptReviewSources, keyof Ports>;

/** Scoped review for a host which already authenticates the complete approval,
 * the create-only evidence provider, and the independent reader. Bind both halves
 * of the review to a single approval and an exact attempt; never infer identity or
 * a successful verification run, provision credentials, or activate an operation. */
export async function reviewScheduledGcsVerificationReceipt(
  approvalInput: unknown,
  inputs: ReviewInputs | undefined,
  authorities: ReadbackAuthorities | undefined,
  options?: Pick<ScheduledReceiptReviewOptions, 'signal' | 'budgetMs'>,
) {
  const approval = combinedApprovalSchema.safeParse(approvalInput);
  const notConfigured = { status: 'not_configured', activation: 'not_authorized' } as const;
  if (!approval.success || !inputs || !authorities) return notConfigured;

  const {
    environment, cutoverId, bucket, issuerPrincipal, readerPrincipal, runId, attempt, approvedCreateEvidenceDigest,
    control, recomputeSettings, approvedWindowDigest, approvedHistoryDigest, approvedContextDigest,
  } = approval.data;
  if (issuerPrincipal === readerPrincipal || !bucket.includes(`-${environment}-`)) return notConfigured;

  const ports = createScheduledGcsReceiptReadback({
    environment, cutoverId, bucket, issuerPrincipal, readerPrincipal, runId, attempt, approvedCreateEvidenceDigest,
  }, authorities);

  return reviewScheduledVerificationReceipt({
    version: 'audit-scheduled-receipt-review:1',
    environment, cutoverId, bucket, issuerPrincipal, readerPrincipal, control, recomputeSettings,
    approvedWindowDigest, approvedHistoryDigest, approvedContextDigest,
  }, {
    fetchProof: (kind, signal) => inputs.fetchProof(kind, signal),
    archive: inputs.archive,
    snapshot: inputs.snapshot,
    verifyFreshCreation: ports.verifyFreshCreation,
    connectIndependentReader: ports.connectIndependentReader,
  }, { ...options, expectedAttempt: { runId, attempt } });
}
