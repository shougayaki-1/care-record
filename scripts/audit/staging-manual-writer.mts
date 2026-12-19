import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { archiveConfig } from '../../src/utils/auditArchive/config';
import {
  decimal, digest, encode, requireCondition, type Source, type Store,
} from '../../src/utils/auditArchive/contracts';
import {
  archivePrefix, loadControl, readCurrentExactArchiveObject, readPreparationInventory, runArchive,
} from '../../src/utils/auditArchive/publisher';
import { stagingDeadline, stagingSource, stagingStore } from './staging-archive-bounds.mjs';
import { planStagingPreparation } from './staging-preparation-plan.mjs';

type Env = Record<string, string | undefined>;
const controlName = 'control/staging/preparation.json';
type ReadStore = Pick<Store, 'list' | 'read'>;

const bindingSchema = z.strictObject({
  projectId: z.string(), bucket: z.string(), databaseHost: z.string(),
  runNumber: z.string(), ref: z.string(), commit: z.string(), workflowSha: z.string(),
  preservation: z.strictObject({ evidence: digest, v1Count: decimal, v1Digest: digest }),
});
type Binding = z.infer<typeof bindingSchema>;
type Role = 'writer' | 'control' | 'verifier';

export interface VerifiedRuntime {
  /** Trusted deployment adapter must authenticate the provider identity and run
   * claims, exact reviewed binding, and underlying preservation evidence.
   * Parsing environment variables or packet fields does not satisfy this contract. */
  authorize(role: Role, binding: Binding): Promise<{
    account: string;
    authentication: 'gcp_workload_identity_federation';
    validUntil: string;
  }>;
}

export function bindingFor(packet: unknown, pinned: unknown) {
  const plan = planStagingPreparation(packet);
  requireCondition(plan.status === 'staging_preparation_draft_only');
  const { reviewed, evidence } = packet as {
    reviewed: { destination: Pick<Binding, 'projectId' | 'bucket' | 'databaseHost'>;
      workflow: Pick<Binding, 'runNumber' | 'ref' | 'workflowSha'> & { head: string } };
    evidence: { checks: { legacy_preservation: { evidenceSha256: string } } };
  };
  const binding = bindingSchema.parse(pinned);
  const { workflow, destination } = reviewed;
  requireCondition(binding.projectId === destination.projectId && binding.bucket === destination.bucket
    && binding.databaseHost === destination.databaseHost && binding.runNumber === workflow.runNumber
    && binding.ref === workflow.ref && binding.commit === workflow.head && binding.workflowSha === workflow.workflowSha
    && binding.preservation.evidence === evidence.checks.legacy_preservation.evidenceSha256);
  return { binding, control: plan.draft.control };
}

async function authorize(runtime: VerifiedRuntime, role: Role, binding: Binding) {
  const actor = await runtime.authorize(role, binding);
  const expiry = Date.parse(actor.validUntil);
  const now = Date.now();
  requireCondition(actor.account === `cr-audit-${role}-staging@${binding.projectId}.iam.gserviceaccount.com`
    && actor.authentication === 'gcp_workload_identity_federation' && expiry > now && expiry - now <= 3_600_000);
  return expiry;
}

/** Control operator entry. Its create permission is scoped to the fixed control name. */
export async function publishStagingPreparationControl(packet: unknown, pin: unknown, runtime: VerifiedRuntime,
  controlStore: Pick<Store, 'create'>, verifier: ReadStore) {
  const { binding, control } = bindingFor(packet, pin);
  const window = stagingDeadline(Math.min(await authorize(runtime, 'control', binding), await authorize(runtime, 'verifier', binding)));
  const bytes = encode(control);
  requireCondition(Date.now() < window);
  const saved = await stagingStore(verifier, window, { writable:controlName, store:controlStore }).create(controlName, bytes);
  requireCondition(saved.ref.name === controlName && saved.bytes.equals(bytes));
  const verified = await readCurrentExactArchiveObject(stagingStore(verifier, window), saved.ref);
  requireCondition(Date.now() < window && verified.bytes.equals(bytes));
  return saved.ref;
}

/** Manual writer entry. The single immutable reservation is intentionally
 * consumed even when publication fails. Resume requires separate review. */
export async function runStagingWriterOnce(packet: unknown, pin: unknown, env: Env, runtime: VerifiedRuntime,
  writer: Store, verifier: ReadStore, source: Source) {
  const { binding, control: draft } = bindingFor(packet, pin);
  const config = archiveConfig(env);
  requireCondition(config.environment === 'staging' && config.mode === 'inventory' && config.bucket === binding.bucket
    && env.GCP_PROJECT_ID === binding.projectId && config.pinned.name === controlName
    && env.NEXT_PUBLIC_SUPABASE_URL === `https://${binding.databaseHost}`
    && !env.GCP_SERVICE_ACCOUNT_KEY_JSON && !env.GCP_SERVICE_ACCOUNT_KEY_PATH);
  const window = stagingDeadline(Math.min(await authorize(runtime, 'writer', binding), await authorize(runtime, 'verifier', binding)));
  const reader = stagingStore(verifier, window);
  await readCurrentExactArchiveObject(reader, config.pinned);
  const control = await loadControl(reader, config.pinned, 'staging');
  requireCondition(encode(control).equals(encode(draft)));
  const prefix = archivePrefix(control);
  const publication = stagingStore(writer, window, { writable:prefix, store:writer });
  const claimName = `${prefix}manual-preparation-claim.json`;
  requireCondition(await reader.read(claimName) === null && Date.now() + 40_000 < window);
  const claim = encode({ schema: 'audit-staging-preparation-claim:1', runNumber: binding.runNumber,
    commit: binding.commit, control: config.pinned, nonce: randomUUID() });
  const saved = await publication.create(claimName, claim);
  requireCondition(saved.ref.name === claimName && saved.bytes.equals(claim));
  const witnessedClaim = await readCurrentExactArchiveObject(reader, saved.ref);
  requireCondition(witnessedClaim.bytes.equals(claim) && Date.now() + 40_000 < window);

  const scoped = stagingSource(source, window, true);
  const result = await runArchive(publication, scoped.scoped, control);
  const run = scoped.currentRun();
  requireCondition(run && result.status === 'inventory');
  const savedInventory = await readPreparationInventory(reader, control, run);
  requireCondition(Date.now() < window && savedInventory.v1Count === binding.preservation.v1Count
    && savedInventory.v1Digest === binding.preservation.v1Digest && result.archived === savedInventory.v1Count);
  return { status: 'staging_inventory_read_back', receipt: savedInventory.receipt } as const;
}
