import { z } from 'zod';
import { normalizeDuty, type DutyEvidence } from '../comparison-service/kernels/normalizeDuty';

const hours = 3600;
const valid = (n: number) => Number.isSafeInteger(n) && n >= 0;
type Month = { month: string; overtimeSeconds: number; holidaySeconds: number };
function monthStart(month: string, offset: number) {
  const d = new Date(month + '-01T00:00:00Z');
  d.setUTCMonth(d.getUTCMonth() + offset);
  return d;
}

// #281 R08 general-rule indicators only. A missing month does not erase a known violation.
export function checkMonthlyLimits(month: string, history: readonly Month[]) {
  if (!z.iso.date().safeParse(month + '-01').success) return null;
  const values = Array.from({ length: 6 }, (_, i) => {
    const start = monthStart(month, -i);
    const rows = history.filter(r => r.month === start.toISOString().slice(0, 7));
    if (rows.length !== 1) return null;
    const { overtimeSeconds: ot, holidaySeconds: holiday } = rows[0];
    if (!valid(ot) || !valid(holiday) || ot + holiday > (monthStart(month, 1-i).getTime() - start.getTime()) / 1000) return null;
    return { overtimeOnlySeconds: ot, combinedSeconds: ot + holiday };
  });
  const current = values[0];
  const rolling = values.slice(1).map((_, i) => {
    const months = i + 2;
    const window = values.slice(0, months);
    const seconds = window.includes(null) ? null : window.reduce((n, row) => n + (row?.combinedSeconds ?? 0), 0);
    return { months, seconds, exceeded: seconds === null ? null : seconds > months * 80 * hours };
  });
  return { current, singleExceeded: current ? current.combinedSeconds >= 100 * hours : null, rolling };
}

type Span = { id: string; startSecond: number; endSecond: number };
type Forecast = {
  employer: string; worker: string; month: string; targetRevision: string; targetSeconds: number;
  coverage: 'complete' | 'incomplete'; actuals: readonly Span[]; outstandingPlans: readonly Span[];
  thresholds: readonly number[]; notifiedKeys: readonly string[];
};

// Only already-scoped, outstanding schedule segments enter the projection.
// The consumer persists each notification key uniquely; no actual-write gate.
export function forecastWork(input: Forecast) {
  const held = { status: 'held', actualEntry: 'allowed' } as const;
  const { employer, worker, month, targetRevision, targetSeconds, thresholds } = input;
  if (input.coverage !== 'complete' || ![employer, worker, targetRevision].every(x => x.trim())
    || !z.iso.date().safeParse(month + '-01').success || !valid(targetSeconds) || !targetSeconds
    || thresholds.some(t => !valid(t) || !t || t > 100)) return held;
  const startSecond = monthStart(month, 0).getTime() / 1000 - 9 * hours;
  const endSecond = monthStart(month, 1).getTime() / 1000 - 9 * hours;
  const evidence: DutyEvidence[] = [];
  for (const [kind, spans] of [['confirmed-task', input.actuals], ['confirmed-attendance', input.outstandingPlans]] as const) {
    for (const span of spans) {
      if (!span.id.trim()) return held;
      evidence.push({ ...span, reference: kind + ':' + span.id, kind });
    }
  }
  const union = normalizeDuty({ startSecond, endSecond, dutyId: month, coverage: 'complete', evidence });
  if (union.status !== 'comparison-only') return held;
  const actualSeconds = union.parts.reduce((n, p) => n + (p.activeReferences.length ? p.endSecond - p.startSecond : 0), 0);
  const reached = [...new Set(thresholds)].filter(t => BigInt(union.workedSeconds) * BigInt(100) >= BigInt(targetSeconds) * BigInt(t));
  const notifications = reached.map(percent => ({ percent, key: JSON.stringify([employer, worker, month, targetRevision, percent]) }))
    .filter(n => !input.notifiedKeys.includes(n.key));
  return { status: 'forecast', actualEntry: 'allowed', actualSeconds, remainingPlanSeconds: union.workedSeconds - actualSeconds,
    projectedSeconds: union.workedSeconds, overTarget: union.workedSeconds > targetSeconds, notifications } as const;
}
