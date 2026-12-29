import 'server-only';
import { z } from 'zod';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { pendingReviewPorts } from './pendingReviewPorts';
import { parsePendingSearch, type PendingReviewPorts } from './pendingReviewWeb';

const hint = z.object({
  month: z.string(), workDate: z.string(), closing: z.uuid(), closingAfter: z.uuid().optional(),
});

export async function reviewContext(raw: unknown): Promise<{
  ports: PendingReviewPorts;
  closing?: { day: string; href: string; caseId: string; after?: string };
}> {
  const ordinary = { ports: pendingReviewPorts };
  if (!isAttendanceV2RuntimePermitted()) return ordinary;
  const parsed = hint.safeParse(raw);
  if (!parsed.success || !parsePendingSearch(parsed.data)) return ordinary;
  const { closing, closingAfter, workDate } = parsed.data;
  const { readClosingReturn } = await import('../../admin/closing/closeCasesRoute');
  const receipt = await readClosingReturn(closing, workDate, closingAfter);
  if (!receipt) return ordinary;
  const { pinWorkspace } = await import('../../admin/identity/additional/additionalIdentityWeb');
  return {
    closing: { day: workDate, href: receipt.href, caseId: closing, after: closingAfter },
    ports: {
      ...pendingReviewPorts,
      async readWorkspace() {
        const current = await pendingReviewPorts.readWorkspace();
        return current && pinWorkspace(current) === receipt.workspace ? current : null;
      },
    },
  };
}
