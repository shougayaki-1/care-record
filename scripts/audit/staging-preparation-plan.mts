import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { controlSchema } from '../../src/utils/auditArchive/contracts';
import { inspectArchiveEvidence } from './archive-evidence.mjs';

const repository = 'shougayaki-1/care-record';
const workflow = '.github/workflows/audit-archive-staging-once.yml';
const sha = z.string().regex(/^[a-f0-9]{40}$/);
const id = z.string().regex(/^[1-9][0-9]{0,19}$/);
const projectId = z.string().regex(/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/);
const bucket = z.string().regex(/^[a-z0-9-]{1,22}-staging-[a-f0-9]{8}-audit-archive-10y$/);
const databaseHost = z.string().regex(/^[a-z]{20}\.supabase\.co$/);
const workflowTarget = z.strictObject({
  ref: z.string().regex(/^refs\/heads\/dots\/staging-audit-[a-z0-9-]{1,48}$/),
  head: sha, workflowSha: sha, runNumber: id,
});
const destination = z.strictObject({ projectId, bucket, databaseHost });
const packetSchema = z.strictObject({
  schema: z.literal('audit-staging-preparation-plan:1'),
  reviewed: z.strictObject({ workflow: workflowTarget, destination, monitoringStartedAt: z.iso.datetime({ precision: 3 }) }),
  supplied: z.strictObject({
    workflow: workflowTarget.extend({
      repository: z.literal(repository), repositoryId: z.literal('1124644137'), ownerId: z.literal('110275428'),
      path: z.literal(workflow), event: z.literal('workflow_dispatch'), attempt: z.literal('1'),
      actorId: z.literal('110275428'), triggeringActorId: z.literal('110275428'), environment: z.literal('staging'),
    }),
    destination: destination.extend({ environment: z.literal('staging'), mode: z.literal('inventory'),
      auth: z.literal('gcp_workload_identity_federation'), writerAccount: z.string().max(120), controlAccount: z.string().max(120) }),
  }),
  evidence: z.unknown(),
});

const maxPacketBytes = 16 * 1024;
const invalid = { status: 'invalid_staging_preparation_plan' } as const;

/** Offline proposal only. This cannot authenticate input or attest runtime identity,
 * real permissions, readback, operational readiness, dispatch or once semantics. */
export function planStagingPreparation(input: unknown, now = Date.now()) {
  const checked = packetSchema.safeParse(input);
  if (!checked.success || !Number.isFinite(now)) return invalid;
  const { reviewed, supplied, evidence } = checked.data;
  const actual = supplied.destination;
  const candidate = supplied.workflow;
  if (candidate.ref !== reviewed.workflow.ref || candidate.head !== reviewed.workflow.head
    || candidate.workflowSha !== reviewed.workflow.workflowSha || candidate.runNumber !== reviewed.workflow.runNumber
    || candidate.workflowSha !== candidate.head
    || actual.projectId !== reviewed.destination.projectId || actual.bucket !== reviewed.destination.bucket
    || actual.databaseHost !== reviewed.destination.databaseHost
    || actual.writerAccount !== `cr-audit-writer-staging@${actual.projectId}.iam.gserviceaccount.com`
    || actual.controlAccount !== `cr-audit-control-staging@${actual.projectId}.iam.gserviceaccount.com`) return invalid;

  // Do not mint or infer an object generation/pin. Only draft pre-cutover control
  // under the existing B schema; a distinct operator still must publish and read it back.
  const t = Date.parse(reviewed.monitoringStartedAt);
  if (!Number.isFinite(t) || new Date(t).toISOString() !== reviewed.monitoringStartedAt || t > now) return invalid;
  const refs = inspectArchiveEvidence(evidence, { environment: 'staging', stage: 'preparation', now });
  if (refs.status === 'invalid_evidence_packet' || !('missing' in refs)) return invalid;
  if (refs.status !== 'evidence_references_complete') {
    return { status: 'staging_preparation_references_incomplete', missing: refs.missing, failed: refs.failed } as const;
  }
  return { status: 'staging_preparation_draft_only', draft: { name: 'control/staging/preparation.json', control: controlSchema.parse({
    schema: 'audit-control:1', environment: 'staging', cutoverId: 'pre-cutover',
    baselineFinalized: false, baseline: null, monitoringStartedAt: reviewed.monitoringStartedAt,
  }) } } as const;
}

async function readInput(input: AsyncIterable<Uint8Array>) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of input) {
    size += chunk.byteLength;
    if (size > maxPacketBytes) throw new Error();
    chunks.push(Buffer.from(chunk));
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let result: ReturnType<typeof planStagingPreparation> = invalid;
  try {
    if (process.argv.length !== 2) throw new Error();
    result = planStagingPreparation(await readInput(process.stdin));
  } catch { /* Do not echo packet input or errors. */ }
  // CLI prints only fixed labels, never submitted IDs, settings, draft bytes or evidence.
  const { status } = result;
  const summary = status === 'staging_preparation_references_incomplete'
    ? { status, missing: result.missing, failed: result.failed } : { status };
  process.stdout.write(`${JSON.stringify(summary)}\n`);
  if (status !== 'staging_preparation_draft_only') process.exitCode = 1;
}
