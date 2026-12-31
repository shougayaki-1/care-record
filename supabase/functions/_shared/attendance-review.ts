import { z } from 'npm:zod@^4.3.6';

// Keep the projection narrow even if a later RPC adds fields. No arbitrary
// selector, target account, action, connector identity or personnel filters.
const amount = z.int().nonnegative();
const ref = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/);
const replies = {
  'own-payroll': z.strictObject({ grossYen: amount }),
  'rate-proposal': z.strictObject({
    status: z.enum(['preview', 'clarify', 'reconfirm']),
    clause: ref, documentRevision: ref, settingsVersion: z.int().positive(), effectiveOn: z.iso.date(),
    currentYen: amount, proposedYen: amount.nullable(), trialYen: amount.nullable(),
  }),
  aggregate: z.strictObject({ totalSeconds: amount }),
  'leave-plan': z.strictObject({ remainingHalfDays: amount, requestedHalfDays: z.int().positive(), feasible: z.boolean() }),
  'shift-alternative': z.strictObject({ candidateIndex: z.int().positive(), proposalOnly: z.literal(true) }),
};
export const attendanceSelector = z.strictObject({
  organization_id: z.uuid(), resource_id: z.uuid(),
  purpose: z.enum(['own-payroll', 'rate-proposal', 'aggregate', 'leave-plan', 'shift-alternative']),
});

export async function readAttendanceReview(input: z.output<typeof attendanceSelector>,
  read: (args: { p_organization_id: string; p_resource_id: string; p_purpose: string }) =>
    PromiseLike<{ data: unknown; error: unknown }>) {
  const unavailable = { state: 'unavailable' } as const;
  try {
    const { organization_id, resource_id, purpose } = attendanceSelector.parse(input);
    const { data, error } = await read({ p_organization_id: organization_id, p_resource_id: resource_id, p_purpose: purpose });
    if (error) return unavailable;
    const result = replies[purpose].safeParse(data);
    if (!result.success) return unavailable;
    if (purpose === 'rate-proposal' && 'status' in result.data) {
      const row = result.data;
      const missing = row.status === 'clarify';
      if (missing !== (row.proposedYen === null) || missing !== (row.trialYen === null)) return unavailable;
      if (missing) return {
        state: 'available', purpose, ...row, question: 'この条項の基本時給は何円ですか。金額を一つに特定できる資料を確認してください。',
      } as const;
    }
    return { state: 'available', purpose, ...result.data } as const;
  } catch { return unavailable; }
}
