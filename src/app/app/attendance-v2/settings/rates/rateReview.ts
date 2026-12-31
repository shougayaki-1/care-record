import 'server-only';
import { z } from 'zod';
import { createSessionClient } from '@/utils/supabase/auth';
import { sanitizeDbError, withSafeError } from '@/utils/errors';
import { reviewPolicyDiff } from '@/lib/attendance/policy-review/reviewPolicyDiff';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readSelfAttendanceActiveWorkspace } from '../../me/readSelfAttendanceWorkspace';

const opaque = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/);
const selection = z.strictObject({ resource: z.uuid(), settingsVersion: z.int().positive(), pin: z.string().regex(/^[0-9a-f]{64}$/) });
const amount = z.int().min(1).max(1_000_000);
const rule = selection.extend({
  office: z.uuid(), document: z.uuid(), documentRevision: opaque, clause: opaque, sampleHours: z.int().min(1).max(24),
  status: z.enum(['preview', 'clarify', 'reconfirm']), effectiveOn: z.iso.date(), until: z.iso.date(),
  currentYen: amount, proposedYen: amount.nullable(), trialYen: z.int().positive().nullable(), canApply: z.boolean(),
});

function consistent(org: string, row: z.infer<typeof rule>) {
  if (row.effectiveOn >= row.until || (row.canApply && (row.status !== 'preview' || row.currentYen === row.proposedYen))) return false;
  const scope = { level: 'office', workspaceId: org, scopeId: row.office } as const;
  const settingsVersion = String(row.settingsVersion);
  const diff = reviewPolicyDiff({
    scope, settingsVersion, effectiveOn: row.effectiveOn, coverage: 'complete',
    fields: [{ key: 'hourly', type: { kind: 'number', canonicalUnit: 'yen' }, current: { kind: 'set', value: row.currentYen } }],
  }, {
    scope, expectedSettingsVersion: settingsVersion, effectiveOn: row.effectiveOn, documentId: row.document,
    documentVersion: row.documentRevision,
    entries: [row.proposedYen === null ? { key: 'hourly', clause: row.clause, kind: 'unresolved' }
      : { key: 'hourly', clause: row.clause, kind: 'reviewed', candidate: row.proposedYen }],
  });
  if (row.proposedYen === null) return diff.kind === 'needs-clarification' && row.status === 'clarify' && row.trialYen === null;
  return row.status !== 'clarify' && diff.kind === 'preview' && row.trialYen === row.proposedYen * row.sampleHours;
}

export async function readRateProposals() {
  return withSafeError('readRateProposals', async () => {
    if (!isAttendanceV2RuntimePermitted()) return null;
    const workspace = await readSelfAttendanceActiveWorkspace();
    if (!workspace) return null;
    const session = await createSessionClient();
    const { data, error } = await session.rpc('review_attendance_v2_rate_documents', {
      p_org: workspace.organizationId, p_resources: [], p_heads: [], p_pins: [], p_action: 'list',
    });
    if (error) throw sanitizeDbError(error, 'attendance.rate.review');
    const rows = z.array(rule).safeParse(data);
    if (!rows.success || !isAttendanceV2RuntimePermitted()
      || !rows.data.every(row => consistent(workspace.organizationId, row))) return null;
    return rows.data;
  });
}

export async function applyRateProposals(input: unknown) {
  return withSafeError('applyRateProposals', async () => {
    if (!isAttendanceV2RuntimePermitted()) return false;
    const workspace = await readSelfAttendanceActiveWorkspace();
    if (!workspace) return false;
    const selected = z.array(selection).min(1).max(20).safeParse(input);
    if (!selected.success || new Set(selected.data.map(r => r.resource)).size !== selected.data.length) return false;
    const session = await createSessionClient();
    // The RPC locks each current version and writes all setting and audit rows in one transaction.
    const { data, error } = await session.rpc('review_attendance_v2_rate_documents', {
      p_org: workspace.organizationId, p_action: 'apply',
      p_resources: selected.data.map(r => r.resource), p_heads: selected.data.map(r => r.settingsVersion),
      p_pins: selected.data.map(r => r.pin),
    });
    if (error) throw sanitizeDbError(error, 'attendance.rate.apply');
    return z.strictObject({ state: z.literal('applied'), count: z.literal(selected.data.length) }).safeParse(data).success;
  });
}
