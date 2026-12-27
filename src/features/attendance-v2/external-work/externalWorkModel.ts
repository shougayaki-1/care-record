// #572: exact JST-day declaration only; never a legal aggregation result.
import { z } from 'zod';

export const externalWorkDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u).refine(value => {
  const d = new Date(value + 'T00:00:00Z');
  return Number.isFinite(d.valueOf()) && d.toISOString().slice(0, 10) === value &&
    value >= '1000-01-01' && value <= '9999-11-30';
});
export const externalWorkUid = z.uuid();
export const externalWorkVersion = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const externalWorkKind = z.enum(['intervals', 'no-external-work']);
export const contractOrder = z.enum(['earlier', 'later', 'unknown']);
export const scheduledStatus = z.enum(['scheduled', 'unscheduled', 'unknown']);
export const externalWorkRevisionReason = z.enum(['initial', 'time', 'contract-order', 'scheduled-status', 'coverage']);
export const externalWorkReviewReason = z.enum(['details-incomplete', 'overlap', 'source-unclear']);
export const externalWorkInterval = z.strictObject({
  startSecond: z.number().int().min(0).max(86399),
  endSecond: z.number().int().min(1).max(86400),
  contractOrder,
  scheduledStatus,
}).refine(row => row.startSecond < row.endSecond);
export type ExternalWorkInterval = z.infer<typeof externalWorkInterval>;
export type ExternalWorkKind = z.infer<typeof externalWorkKind>;

const clockPattern = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/u;
export function clockSecond(value: string, terminal: boolean): number | null {
  if (terminal && (value === '24:00' || value === '24:00:00')) return 86400;
  if (!clockPattern.test(value)) return null;
  const [hh, mm, ss = 0] = value.split(':').map(Number);
  return hh * 3600 + mm * 60 + ss;
}
export function formatExternalWorkClock(value: number): string {
  const part = (n: number) => String(n).padStart(2, '0');
  const ss = value % 60;
  return part(Math.floor(value / 3600)) + ':' + part(Math.floor(value / 60) % 60) + (ss ? ':' + part(ss) : '');
}
export const externalWorkInput = z.strictObject({
  requestId: externalWorkUid, kind: externalWorkKind, reason: externalWorkRevisionReason,
  attest: z.literal(true),
  intervals: z.array(z.strictObject({
    from: z.string().max(8), until: z.string().max(8), contractOrder, scheduledStatus,
  })).max(32),
});
export const externalWorkReviewInput = z.strictObject({
  requestId: externalWorkUid, action: z.enum(['confirmed', 'returned']), reason: externalWorkReviewReason.nullable(),
}).refine(value => (value.action === 'returned') === (value.reason !== null));

export function checkExternalWorkIntervals(kind: ExternalWorkKind, input: unknown) {
  const parsed = z.array(externalWorkInterval).max(32).safeParse(input);
  if (!parsed.success || (kind === 'no-external-work') !== (parsed.data.length === 0)) return null;
  const rows = [...parsed.data].sort((a, b) => a.startSecond - b.startSecond || a.endSecond - b.endSecond ||
    a.contractOrder.localeCompare(b.contractOrder) || a.scheduledStatus.localeCompare(b.scheduledStatus));
  let lastEnd = 0, overlap = false;
  for (const row of rows) {
    if (row.startSecond < lastEnd) overlap = true;
    lastEnd = Math.max(lastEnd, row.endSecond);
  }
  const unknown = rows.some(row => row.contractOrder === 'unknown' || row.scheduledStatus === 'unknown');
  return { rows, overlap, unknown, complete: !overlap && !unknown };
}

/** Preserve conflicts in the submitted statement. No deduplication or rounding. */
export function prepareExternalWorkInput(input: unknown) {
  const parsed = externalWorkInput.safeParse(input);
  if (!parsed.success) return null;
  const rows = [];
  for (const row of parsed.data.intervals) {
    const startSecond = clockSecond(row.from, false), endSecond = clockSecond(row.until, true);
    if (startSecond === null || endSecond === null) return null;
    rows.push({ startSecond, endSecond, contractOrder: row.contractOrder, scheduledStatus: row.scheduledStatus });
  }
  const checked = checkExternalWorkIntervals(parsed.data.kind, rows);
  return checked ? { ...parsed.data, intervals: checked.rows } : null;
}

export const externalWorkProjection = z.strictObject({
  id: externalWorkUid,
  kind: externalWorkKind,
  intervals: z.array(externalWorkInterval).max(32),
  status: z.enum(['pending', 'confirmed', 'returned']),
  reason: externalWorkReviewReason.nullable(),
}).superRefine((value, ctx) => {
  const check = checkExternalWorkIntervals(value.kind, value.intervals);
  if (!check || (value.status === 'returned') !== (value.reason !== null) || (value.status === 'confirmed' && !check.complete)) {
    ctx.addIssue({ code: 'custom', message: 'invalid employer-local declaration projection' });
  }
});
export type ExternalWorkProjection = z.infer<typeof externalWorkProjection>;
export const externalWorkOwnReply = z.strictObject({
  status: z.literal('ready'), workDate: externalWorkDate,
  viewGrant: externalWorkVersion, submitGrant: externalWorkVersion.nullable(), mode: externalWorkVersion,
  current: externalWorkProjection.nullable(), previousConfirmed: externalWorkProjection.nullable(),
}).superRefine((value, ctx) => {
  if (value.previousConfirmed && (value.previousConfirmed.status !== 'confirmed' || !value.current ||
     value.previousConfirmed.id === value.current.id)) {
    ctx.addIssue({ code: 'custom', message: 'invalid previous version' });
  }
});
export const externalWorkTask = z.strictObject({
  workerLabel: z.string().trim().min(1).max(120).regex(/^[^\p{C}]+$/u),
  grant: externalWorkVersion, mode: externalWorkVersion, declaration: externalWorkProjection,
});
export const externalWorkReviewReply = z.strictObject({
  status: z.literal('ready'), workDate: externalWorkDate, tasks: z.array(externalWorkTask).max(40),
}).refine(value => new Set(value.tasks.map(task => task.declaration.id)).size === value.tasks.length);
