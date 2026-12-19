import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { archiveConfig } from '../../src/utils/auditArchive/config';
import {
  decimal, digest, encode, refSchema, requireCondition, type Source, type Store,
} from '../../src/utils/auditArchive/contracts';
import {
  archivePrefix, loadControl, readCurrentExactArchiveObject, readPreparationInventory, readPreservedArchive, runArchive,
} from '../../src/utils/auditArchive/publisher';
import { requireWindow, stagingDeadline, stagingSource, stagingStore } from './staging-archive-bounds.mjs';
import { bindingFor } from './staging-manual-writer.mjs';
import { stagingIdentitySchema, type StagingRole } from './staging-wif.mjs';

type Env = Record<string, string | undefined>;
const controlName = 'control/staging/preparation.json';
const preservation = z.strictObject({ evidence: digest, v1Count: decimal, v1Digest: digest });
const pin = refSchema.strict();
const cutoverSchema = z.discriminatedUnion('phase', [
  z.strictObject({ phase: z.literal('preparation'), preservation, control: pin.nullable() }),
  z.strictObject({ phase: z.literal('post_cutover'), control: pin, cutoverId: z.uuid(), approval: digest }),
]);
const policySchema = stagingIdentitySchema.extend({
  bucket: z.string().regex(/^[a-z0-9-]{1,22}-staging-[a-f0-9]{8}-audit-archive-10y$/),
  databaseHost: z.string().regex(/^[a-z]{20}\.supabase\.co$/),
  release: cutoverSchema,
  expectedWriterRunId: z.string().regex(/^[1-9][0-9]{0,19}$/).optional(),
});
type Policy = z.infer<typeof policySchema>;
const submissionSchema = z.strictObject({
  schema: z.literal('audit-staging-archive-submission:1'),
  environment: z.literal('staging'), phase: z.enum(['preparation','post_cutover']),
  runId: z.string(), run: z.uuid(), cutoverId: z.string(), control: pin,
});
const commands = z.enum(['issue-control','publish','read-back']);

interface Adapters {
  connect(role: StagingRole, policy: Policy, writable: string | null): Promise<{ store: Store; expires: number }>;
  source(destination: string, origin: string, deadline: number): Promise<Source>;
}

function draftFor(packet: unknown, policy: Policy) {
  requireCondition(policy.release.phase === 'preparation');
  const { projectId, bucket, databaseHost, ref, commit, runNumber } = policy;
  return bindingFor(packet, { projectId, bucket, databaseHost, ref, commit, workflowSha: commit, runNumber,
    preservation: policy.release.preservation }).control;
}

export async function executeStagingArchiveRole(commandInput: unknown, policyInput: unknown, request: unknown,
  env: Env, adapters: Adapters) {
  const command = commands.parse(commandInput);
  const policy = policySchema.parse(policyInput);
  const release = policy.release;
  requireCondition(env.AUDIT_STAGING_MANUAL_ENABLED === 'true' && env.APP_ENV === 'staging'
    && env.GCP_PROJECT_ID === policy.projectId && env.EXPECTED_GCP_PROJECT_ID === policy.projectId
    && env.GCS_AUDIT_BUCKET === policy.bucket && env.GCS_AUDIT_LEGACY_BUCKET !== policy.bucket);
  if (command === 'issue-control') {
    requireCondition(release.phase === 'preparation' && release.control === null);
    const bytes = encode(draftFor(request, policy));
    const connection = await adapters.connect('control', policy, controlName);
    const store = stagingStore(connection.store, stagingDeadline(connection.expires), { writable: controlName, store:connection.store });
    const saved = await store.create(controlName, bytes);
    requireCondition(saved.ref.name === controlName && saved.bytes.equals(bytes));
    // Deployment must independently inspect this candidate and pin it before use.
    return { status: 'control_submitted', ref: saved.ref } as const;
  }

  requireCondition(release.control);
  const config = archiveConfig(env);
  const cutoverId = release.phase === 'preparation' ? 'pre-cutover' : release.cutoverId;
  requireCondition(config.mode === (release.phase === 'preparation' ? 'inventory' : 'v2')
    && encode(config.pinned).equals(encode(release.control))
    && config.pinned.name === (release.phase === 'preparation' ? controlName : `control/staging/${cutoverId}/control.json`));
  const prefix = `archive/staging/${cutoverId}/`;
  const submissionName = `${prefix}manual-archive-submission.json`;
  const label = command === 'publish' ? 'writer' : 'verifier';
  if (label === 'writer') {
    requireCondition(env.NEXT_PUBLIC_SUPABASE_URL === `https://${policy.databaseHost}`);
  }
  const connection = await adapters.connect(label, policy, command === 'publish' ? prefix : null);
  const expires = stagingDeadline(connection.expires);
  const store = stagingStore(connection.store, expires,
    command === 'publish' ? { writable: prefix, store: connection.store } : undefined);
  await readCurrentExactArchiveObject(store, config.pinned);
  const control = await loadControl(store, config.pinned, 'staging');
  requireCondition(control.cutoverId === cutoverId && control.baselineFinalized === (release.phase === 'post_cutover'));
  if (command === 'read-back') {
    const submission = pin.parse(request);
    requireCondition(submission.name === submissionName);
    const saved = await readCurrentExactArchiveObject(store, submission);
    const info = submissionSchema.parse(JSON.parse(saved.bytes.toString()));
    // A verifier uses its own WIF run, and an operator-pinned writer run.
    const writerRunId = policy.expectedWriterRunId;
    requireCondition(writerRunId && info.runId === writerRunId && info.phase === release.phase
      && info.cutoverId === cutoverId && encode(info.control).equals(encode(config.pinned)));
    if (release.phase === 'preparation') {
      const inventory = await readPreparationInventory(store, control, info.run);
      requireCondition(Date.now() < expires && inventory.v1Count === release.preservation.v1Count
        && inventory.v1Digest === release.preservation.v1Digest);
      return { status: 'staging_inventory_read_back', ref: inventory.receipt } as const;
    }
    const complete = await readPreservedArchive(store, config.pinned, 'staging');
    const manifest = await readCurrentExactArchiveObject(store, complete.manifestRef);
    const final = z.object({ kind: z.literal('complete'), run: z.uuid() }).parse(JSON.parse(manifest.bytes.toString()));
    requireCondition(Date.now() < expires && complete.cutoverId === cutoverId && final.run === info.run);
    return { status: 'staging_complete_archive_read_back', ref: complete.manifestRef } as const;
  }

  if (release.phase === 'preparation') requireCondition(encode(control).equals(encode(draftFor(request, policy))));
  else {
    const approved = z.strictObject({ cutoverApproval: digest }).parse(request);
    requireCondition(approved.cutoverApproval === release.approval);
  }
  const claimName = `${prefix}manual-preparation-claim.json`;
  requireCondition(await store.read(claimName) === null && Date.now() + 50_000 < expires);
  const claim = encode({ schema: 'audit-staging-archive-claim:1', phase: release.phase, runId: policy.runId,
    control: config.pinned, nonce: randomUUID() });
  const claimed = await store.create(claimName, claim);
  requireCondition(claimed.ref.name === claimName && claimed.bytes.equals(claim));
  const current = await readCurrentExactArchiveObject(store, claimed.ref);
  requireCondition(current.bytes.equals(claim) && Date.now() + 50_000 < expires);
  requireWindow(expires);
  const source = await adapters.source(archivePrefix(control), `https://${policy.databaseHost}`, expires);
  const scoped = stagingSource(source, expires, release.phase === 'preparation');
  const outcome = await runArchive(store, scoped.scoped, control);
  const run = scoped.currentRun();
  requireCondition(run && Date.now() < expires && outcome.status === (release.phase === 'preparation' ? 'inventory' : 'complete'));
  const bytes = encode(submissionSchema.parse({ schema:'audit-staging-archive-submission:1', environment:'staging',
    phase:release.phase, runId:policy.runId, run, cutoverId, control:config.pinned }));
  const saved = await store.create(submissionName, bytes);
  requireCondition(saved.ref.name === submissionName && saved.bytes.equals(bytes));
  return { status: 'writer_submitted_for_independent_readback', ref: saved.ref } as const;
}
