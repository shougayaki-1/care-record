import 'server-only';
import { z } from 'zod';
import { pinWorkspace, workspaceSchema } from '@/app/app/attendance-v2/admin/identity/additional/additionalIdentityWeb';
import type { CheckPayrollAssignments, OrdinaryPayrollCandidateCase, PayrollCandidatePage } from './ordinaryPayrollCandidateReader';
import type { PayrollVerificationView } from './payrollVerification';

const anchor = z.uuid().regex(/^[0-9a-f-]+$/u);
const verification = z.enum(['internal', 'external']);
export const payrollDirectoryQuery = z.strictObject({
  verification: verification.optional(), after: anchor.optional(), before: anchor.optional(),
  unavailable: z.literal('1').optional(), periods: z.literal('1').optional(),
}).refine(q => !(q.before && q.after) && (!q.unavailable || !!q.verification) && !(q.periods && q.verification));
export type VerificationSource = z.infer<typeof verification>;
export type DirectoryQuery = z.infer<typeof payrollDirectoryQuery>;
export type DirectorySearch = Partial<Record<keyof DirectoryQuery, string | string[]>>;

export type AssignmentGuard = (observed: string | null) => boolean;

// One assignment may require several workspace reads. A different observed
// session invalidates the whole page, even if the next read would match.
export async function verificationWorkspace(
  p: { permitted(): boolean; workspace(): Promise<unknown> }, guard?: AssignmentGuard,
) {
  try {
    const observed = p.permitted() ? workspaceSchema.safeParse(await p.workspace()) : null;
    if (observed?.success && p.permitted()) {
      const key = pinWorkspace(observed.data);
      if (guard && !guard(key)) return null;
      return { key, organizationId: observed.data.organizationId };
    }
  } catch {
    // An unavailable session is not evidence of an empty assignment.
  }
  guard?.(null);
  return null;
}

type Step = Pick<PayrollVerificationView, 'stage' | 'progress'>;
type Assignment = Step & Readonly<{
  pin: { caseId: string; workspace: string; deadline: number };
  kind: PayrollVerificationView['kind'] | 'external';
}>;
type Directory = Readonly<{
  cases: readonly OrdinaryPayrollCandidateCase[]; previousCaseId: string | null; nextCaseId: string | null;
}>;
type Ports = Readonly<{
  enabled(): boolean;
  list(page: PayrollCandidatePage, check: CheckPayrollAssignments): Promise<Directory | null>;
  assigned(caseId: string, source: VerificationSource, guard: AssignmentGuard): Promise<Assignment | null>;
}>;
type Task = OrdinaryPayrollCandidateCase & Pick<Assignment, 'stage' | 'progress' | 'kind'>;
export type VerificationInbox = Omit<Directory, 'cases'> & Readonly<{ tasks: readonly Task[] }>;

// A native verification read checks the entire dependency window twice.
// Never run that work on the landing page, or across the whole directory.
const limit = 4;
function windowOf<T>(rows: readonly T[], backwards: boolean) {
  return backwards ? rows.slice(-limit) : rows.slice(0, limit);
}

export async function readVerificationInbox(
  p: Ports, page: PayrollCandidatePage, source: VerificationSource,
): Promise<VerificationInbox | null> {
  if (!p.enabled() || page.direction === 'entry') return null;
  const backwards = page.direction === 'before';
  const steps = new Map<string, Assignment>();
  let checked = false;
  try {
    const directory = await p.list(page, async ({ caseIds, workspace, deadline }) => {
      let active = true;
      const guard: AssignmentGuard = observed => {
        if (observed !== workspace || !(deadline > Date.now()) || !p.enabled()) active = false;
        return active;
      };
      const ids = windowOf(caseIds, backwards);
      for (let i = 0; i < ids.length; i += 2) {
        if (!guard(workspace)) return;
        const batch = ids.slice(i, i + 2);
        const found = await Promise.all(batch.map(id => p.assigned(id, source, guard)));
        if (!guard(workspace)) return;
        for (const [index, item] of found.entries()) {
          if (!item) continue;
          if (item.pin.workspace !== workspace || item.pin.caseId !== batch[index]
            || (item.kind === 'external') !== (source === 'external')) return;
          steps.set(batch[index], item);
        }
      }
      checked = guard(workspace);
    });
    if (!checked || !directory || !p.enabled()) return null;
    const cards = windowOf(directory.cases, backwards);
    if (!cards.length) return null;
    const tasks: Task[] = [];
    for (const card of cards) {
      const item = steps.get(card.caseId);
      if (!item || !(item.pin.deadline > Date.now())) continue;
      const { stage, progress, kind } = item;
      tasks.push({ ...card, stage, progress, kind });
    }
    // Edges belong to visible salary candidates, not the filtered matches.
    // An empty set of assignments must not strand the next candidate.
    const truncated = directory.cases.length > limit;
    return {
      tasks,
      previousCaseId: (backwards && truncated) || directory.previousCaseId ? cards[0].caseId : null,
      nextCaseId: (!backwards && truncated) || directory.nextCaseId ? cards[cards.length - 1].caseId : null,
    };
  } catch {
    return null;
  }
}
