import 'server-only';
import { z } from 'zod';
import {
  ArchiveFailure, digest, encode, refSchema, requireActive, requireCondition, sha256, type ObjectRef, type Store,
} from '@/utils/auditArchive/contracts';
import { withinDeadline } from './deadline';
import { inspectScheduledSuccessEvidence } from './scheduledSuccessEvidence';
import { verificationSuccessContextSchema } from './successReceipt';

const maxProofBytes = 16 * 1024;
const maxBudgetMs = 30_000;
const pin = refSchema.strict();
const principal = z.string().regex(/^[a-z][a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/);
export const scheduledReceiptReviewApprovalSchema = z.strictObject({
  version: z.literal('audit-scheduled-receipt-review:1'),
  environment: z.enum(['staging', 'production']),
  cutoverId: z.uuid(),
  bucket: z.string(),
  issuerPrincipal: principal,
  readerPrincipal: principal,
  control: pin,
  recomputeSettings: pin,
  approvedWindowDigest: digest,
  approvedHistoryDigest: digest,
  approvedContextDigest: digest,
});

type ArchiveReader = Pick<Store, 'read' | 'list'>;
type ReceiptReader = Pick<Store, 'read'>;
type InspectedInputs = Parameters<typeof inspectScheduledSuccessEvidence>[0]['inputs'];

export interface ScheduledReceiptReviewSources {
  fetchProof(kind: 'window' | 'history' | 'context', signal: AbortSignal): Promise<Buffer | null>;
  archive: ArchiveReader;
  snapshot: InspectedInputs['source'];
  verifyFreshCreation: InspectedInputs['verifyFreshCreation'];
  connectIndependentReader(signal: AbortSignal): Promise<{
    principal: string; bucket: string; archive: ArchiveReader; receipts: ReceiptReader;
  }>;
}

const never = async () => { throw new ArchiveFailure('mismatch'); };

function archiveReader(reader: ArchiveReader, parent: AbortSignal): Store {
  return {
    async list(prefix, cursor, local) { return reader.list(prefix, cursor, activeSignal(parent, local)); },
    async read(name, generation, local) { return reader.read(name, generation, activeSignal(parent, local)); },
    create: never,
  };
}

function receiptReader(reader: ReceiptReader, parent: AbortSignal): Store {
  return {
    async read(name, generation, local) { return reader.read(name, generation, activeSignal(parent, local)); },
    list: never,
    create: never,
  };
}

function activeSignal(parent: AbortSignal, child?: AbortSignal) {
  const signal = child ? AbortSignal.any([parent, child]) : parent;
  requireActive(signal);
  return signal;
}

function samePin(left: ObjectRef, right: ObjectRef) {
  return left.name === right.name && left.generation === right.generation
    && left.size === right.size && left.digest === right.digest;
}

export type ScheduledReceiptReviewOptions = {
  signal?: AbortSignal;
  budgetMs?: number;
  expectedAttempt?: Readonly<{ runId: string; attempt: string }>;
};

const noActivation = { activation: 'not_authorized' } as const;
const incomplete = { status: 'incomplete', ...noActivation } as const;

/** Internal readback entry for a separately provisioned reviewer. The approval
 * (including pins) and connector identities must be independently authenticated
 * by the host, not populated from an attempt, request body or process claims.
 * This service does not authorize activation, provision clients or write data. */
export async function reviewScheduledVerificationReceipt(
  approvalInput: unknown, sources: ScheduledReceiptReviewSources | undefined,
  { signal: parent, budgetMs = maxBudgetMs, expectedAttempt }: ScheduledReceiptReviewOptions = {},
) {
  const approval = scheduledReceiptReviewApprovalSchema.safeParse(approvalInput);
  if (!approval.success || !sources || !Number.isInteger(budgetMs) || budgetMs < 2 || budgetMs > maxBudgetMs) {
    return { status: 'not_configured', ...noActivation } as const;
  }
  const approved = approval.data;
  const attemptPin = expectedAttempt ? { ...expectedAttempt } : undefined;
  const deadline = Date.now() + budgetMs;
  try {
    const result = await withinDeadline(async signal => {
      const fetchProof = sources.fetchProof.bind(sources);
      const recompute = sources.snapshot.recompute?.bind(sources.snapshot);
      if (approved.issuerPrincipal === approved.readerPrincipal
        || !approved.bucket.includes(`-${approved.environment}-`)
        || approved.control.name !== `control/${approved.environment}/${approved.cutoverId}/control.json`
        || !approved.recomputeSettings.name.startsWith(`control/${approved.environment}/`)) {
        throw new ArchiveFailure('mismatch');
      }
      async function readProof(kind: 'window' | 'history' | 'context', independentPinSha256: string) {
        const provided = await fetchProof(kind, activeSignal(signal));
        requireActive(signal);
        if (provided === null) throw new ArchiveFailure('incomplete');
        requireCondition(Buffer.isBuffer(provided) && provided.length > 0 && provided.length <= maxProofBytes);
        const bytes = Buffer.from(provided);
        requireCondition(sha256(bytes) === independentPinSha256);
        return { bytes, independentPinSha256 };
      }

      const windowProof = await readProof('window', approved.approvedWindowDigest);
      const historyProof = await readProof('history', approved.approvedHistoryDigest);
      const { bytes } = await readProof('context', approved.approvedContextDigest);
      let decoded: unknown;
      try { decoded = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
      catch { throw new ArchiveFailure('mismatch'); }
      const context = verificationSuccessContextSchema.parse(decoded);
      requireCondition(bytes.equals(encode(context)) && context.run.environment === approved.environment
        && context.cutoverId === approved.cutoverId && samePin(context.control, approved.control)
        && context.bucket === approved.bucket && context.issuerPrincipal === approved.issuerPrincipal
        && context.readerPrincipal === approved.readerPrincipal
        && (!attemptPin || (context.run.runId === attemptPin.runId && context.run.attempt === attemptPin.attempt)));

      const checked = await inspectScheduledSuccessEvidence({
        windowProof, historyProof, context, expectedEnvironment: approved.environment, settingsPin: approved.recomputeSettings,
        budgetMs: deadline - Date.now(),
        inputs: {
          archive: archiveReader(sources.archive, signal),
          source: {
            page: (run, cursor, local) => sources.snapshot.page(run, cursor, activeSignal(signal, local)),
            ...(recompute ? {
              recompute: (run, ids, timeZone, dateStyle, local) =>
                recompute(run, ids, timeZone, dateStyle, activeSignal(signal, local)),
            } : {}),
          },
          verifyFreshCreation: (ref, local) => sources.verifyFreshCreation(ref, activeSignal(signal, local)),
          async connectIndependentReader(local) {
            const reader = await sources.connectIndependentReader(activeSignal(signal, local));
            requireActive(signal);
            return {
              principal: reader.principal, bucket: reader.bucket,
              archive: archiveReader(reader.archive, signal), receipts: receiptReader(reader.receipts, signal),
            };
          },
        },
      });
      requireActive(signal);
      return checked.status === 'verified_candidate_within_window'
        ? { status: 'verified_current_receipt', ...noActivation } as const
        : incomplete;
    }, deadline, parent);
    return Date.now() < deadline && !parent?.aborted ? result : incomplete;
  } catch (error) {
    if (error instanceof z.ZodError || (error instanceof ArchiveFailure && error.category === 'mismatch')) {
      return { status: 'mismatch', ...noActivation } as const;
    }
    if (error instanceof ArchiveFailure && error.category === 'incomplete') return incomplete;
    return { status: 'unavailable', ...noActivation } as const;
  }
}
