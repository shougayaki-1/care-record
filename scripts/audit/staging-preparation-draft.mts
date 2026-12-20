import { z } from 'zod';
import { controlSchema } from '../../src/utils/auditArchive/contracts';
import { inspectArchiveEvidence } from './archive-evidence.mjs';

const inputSchema = z.strictObject({
  evidence: z.unknown(),
  monitoringStartedAt: z.iso.datetime({ precision: 3 }),
});

const invalid = { status: 'invalid_staging_preparation_draft' } as const;

/** Builds an unsigned, unpinned candidate from Staging evidence references.
 * It checks shape/completeness only; it does not authorize publication or attest
 * storage, permissions, cutover, or operational readiness. */
export function buildStagingPreparationDraft(input: unknown, now: number) {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success || !Number.isFinite(now)) return invalid;
  const { monitoringStartedAt, evidence } = parsed.data;
  const start = Date.parse(monitoringStartedAt);
  if (!Number.isFinite(start) || new Date(start).toISOString() !== monitoringStartedAt || start > now) return invalid;

  const references = inspectArchiveEvidence(evidence, { environment: 'staging', stage: 'preparation', now });
  if (!('missing' in references)) return invalid;
  if (references.status !== 'evidence_references_complete') {
    return {
      status: 'staging_preparation_references_incomplete', missing: references.missing, failed: references.failed,
    } as const;
  }

  return {
    status: 'staging_preparation_draft_only',
    draft: controlSchema.parse({
      schema: 'audit-control:1', environment: 'staging', cutoverId: 'pre-cutover',
      baselineFinalized: false, baseline: null, monitoringStartedAt,
    }),
  } as const;
}
