import { requireCondition } from '@/utils/auditArchive/contracts';
import { prepareScheduledSuccessReadback } from './scheduleFinishEvidence';
import { inspectVerificationSuccessReadback, verificationSuccessContextSchema } from './successReceipt';

const maxEvidenceAgeMs = 8 * 24 * 60 * 60 * 1000;

// This deliberately has no default connector, worker or schedule. The
// caller must supply independently authenticated schedule and storage
// evidence. None of this function's statuses authorize activation.
export async function inspectScheduledSuccessEvidence({
  windowProof, historyProof, expectedEnvironment, context, settingsPin, inputs, now = Date.now(), budgetMs,
}: {
  windowProof: unknown;
  historyProof: unknown;
  expectedEnvironment: 'staging' | 'production';
  context: unknown;
  settingsPin: Parameters<typeof inspectVerificationSuccessReadback>[3];
  inputs: Parameters<typeof inspectVerificationSuccessReadback>[2];
  now?: number;
  budgetMs?: number;
}) {
  const scheduled = prepareScheduledSuccessReadback(windowProof, historyProof, expectedEnvironment, now);
  const activation = 'not_authorized' as const;
  if (scheduled.status !== 'success_pointer_only') {
    return { status: 'no_verified_success_evidence' as const, schedule: scheduled.status, activation };
  }

  const parsed = verificationSuccessContextSchema.safeParse(context);
  requireCondition(parsed.success);
  const { run, cutoverId, completedAt } = parsed.data;
  const completed = Date.parse(completedAt);
  requireCondition(
    run.environment === scheduled.environment && cutoverId === scheduled.cutoverId
    && run.runId === scheduled.runId && run.attempt === scheduled.attempt
    && Date.parse(run.createdAt) === scheduled.attemptStarted
    && completed >= scheduled.stepStarted && completed <= scheduled.stepFinished,
  );

  const readback = await inspectVerificationSuccessReadback(
    parsed.data, scheduled.ref, inputs, settingsPin, budgetMs, scheduled.stepFinished,
  );
  requireCondition(readback.status === 'success_contract_evidence_only');
  return {
    status: now - completed > maxEvidenceAgeMs ? 'verified_candidate_overdue' as const : 'verified_candidate_within_window' as const,
    activation,
  };
}
