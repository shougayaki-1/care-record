import 'server-only';
import { z } from 'zod';

import { yenScale } from '@/features/attendance/payroll/money';
export { yenScale };
const seconds = z.number().int().min(0).max(31 * 86400);
const label = z.string().min(1).max(120).regex(/^[^\p{Cc}\p{Cf}\p{Cs}]+$/u);
const item = z.strictObject({
  label, kind: z.enum(['base-pay', 'allowance', 'statutory-premium', 'expense']),
  day: z.iso.date().nullable(), until: z.iso.date().optional(), unit: z.enum(['month', 'day', 'hour', 'visit', 'shift', 'fixed', 'metre']),
  quantity: z.number().int().nonnegative().nullable(),
  rate: z.string().regex(/^(0|[1-9][0-9]{0,17})(\.[0-9]{1,18})?$/u).nullable(),
  supplied: z.boolean(), units: z.string().regex(/^(0|[1-9][0-9]{0,60})$/u),
});

export const statementDetail = z.strictObject({
  archived: z.literal(true).optional(),
  start: z.iso.date(), end: z.iso.date(), seal: z.number().int().positive(),
  calculation: z.enum(['ordinary', 'multirate']), rounding: z.enum(['none', 'confirmed-final-yen-ceiling']),
  worked: seconds, leave: seconds, daily: seconds, weekly: seconds, over60: seconds,
  gross: z.number().int().nonnegative(), lines: z.array(item).min(1).max(256),
}).refine(v => {
  const days = (Date.parse(v.end) - Date.parse(v.start)) / 86400000;
  if (days < 1 || days > 31 || v.worked + v.leave > days * 86400
    || v.daily + v.weekly > v.worked || v.over60 > v.daily + v.weekly
    || !v.lines.some(x => x.kind === 'base-pay')) return false;
  let sum = BigInt(0);
  for (const line of v.lines) {
    if (line.day !== null && (line.day < v.start || line.day >= v.end)) return false;
    if (line.until !== undefined && (line.day === null || line.until <= line.day || line.until > v.end)) return false;
    if (line.supplied && (line.rate !== null || line.quantity !== null || line.unit !== 'fixed')) return false;
    if (!line.supplied) {
      if (line.quantity === null) return false;
      if (line.rate === null) {
        if (v.calculation !== 'ordinary' || line.kind !== 'statutory-premium') return false;
      } else {
        const [whole, decimal = ''] = line.rate.split('.');
        const units = BigInt(whole + decimal.padEnd(18, '0')) * BigInt(line.quantity)
          * BigInt(line.unit === 'hour' ? 1 : 3600);
        if (units !== BigInt(line.units)) return false;
      }
    }
    if (line.kind !== 'expense') sum += BigInt(line.units);
  }
  const remainder = sum % yenScale;
  if (v.rounding === 'none' && remainder) return false;
  return sum / yenScale + BigInt(remainder ? 1 : 0) === BigInt(v.gross);
});
export type StatementDetail = z.infer<typeof statementDetail>;

const pin = z.string().regex(/^[a-f0-9]{64}$/u);
export const statementStage = z.enum(['prepare', 'review', 'finalize', 'release', 'issue', 'retrieve']);
export const statementCard = z.strictObject({
  caseId: z.uuid(), stage: statementStage, progress: z.enum(['pending', 'waiting', 'completed']),
  worker: label, detail: statementDetail, deadline: z.iso.datetime({ offset: true }),
  pin, outputPin: pin.nullable(), decisionId: z.uuid().nullable(), reviewId: z.uuid().nullable(),
  canReauthenticateWithPassword: z.boolean(), publish: z.boolean(),
  correction: z.strictObject({
    kind: z.enum(['replacement','adjustment']),
    review: z.strictObject({
      previousGross: z.number().int().nonnegative(), previousSeconds: seconds,
      baselineGross: z.number().int().nonnegative(), baselineSeconds: seconds,
      days: z.array(z.iso.date()).max(160),
    }).optional(),
  }).optional(),
  summary: z.strictObject({ documentKind: z.literal('ordinary-calculation-nonpayment-v2'),
    sealVersion: z.number().int().positive(), overtimeSeconds: seconds }).nullable(),
}).refine(c => {
  const pending = c.progress === 'pending';
  const proof = pending && ['review', 'finalize', 'release'].includes(c.stage);
  if (c.detail.archived || (c.correction && !!c.correction.review !== !['issue','retrieve'].includes(c.stage))) return false;
  return proof === !!c.decisionId && proof === !!c.reviewId && (!proof || c.decisionId !== c.reviewId)
    && (proof || !c.canReauthenticateWithPassword)
    && (pending && c.stage === 'retrieve') === !!c.outputPin
    && (!c.publish || (pending && c.stage === 'release'))
    && (c.correction?.kind === 'adjustment' ? c.summary === null :
      c.summary?.sealVersion === c.detail.seal && c.summary.overtimeSeconds === c.detail.daily + c.detail.weekly);
});
export type StatementCard = z.infer<typeof statementCard>;
export type StatementAction = Pick<StatementCard, 'stage' | 'progress' | 'publish' | 'canReauthenticateWithPassword' | 'correction'>;
export type StatementResult =
  | { status: 'held' | 'unknown' }
  | { status: 'recorded'; stage: StatementCard['stage']; published: boolean }
  | { status: 'download'; csv: string; recordId: string };
