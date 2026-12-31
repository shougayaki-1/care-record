import { z } from 'zod';

const dimensions = ['client', 'duty', 'employment', 'experience', 'office', 'qualification',
  'role', 'tenure', 'timeBand', 'weekday'] as const;
export const labels: Record<typeof dimensions[number], string> = {
  client: '利用者', duty: '勤務区分', employment: '雇用区分', experience: '経験', office: '所属',
  qualification: '資格', role: '役割', tenure: '勤続', timeBand: '時間帯', weekday: '曜日',
};
const id = z.int().min(1).max(256);
const amount = z.int().nonnegative();
const entry = z.strictObject({
  item: z.int().min(1).max(6), sourceNo: id, no: id.nullable(), day: z.iso.date(), supplied: z.boolean(),
  seconds: z.int().min(1).max(86400).nullable(), yen: amount, priority: z.int().min(0).max(999).nullable(),
  layer: z.int().min(0).max(3).nullable(), candidates: z.int().min(0).max(256),
  rules: z.array(id).max(256), conditions: z.array(z.enum(dimensions)).max(dimensions.length),
}).refine(e => {
  if (e.supplied !== [2, 6].includes(e.item) || (e.no !== null) !== [3, 5].includes(e.item)
    || (e.seconds !== null) !== (e.item === 4) || new Set(e.conditions).size !== e.conditions.length
    || new Set(e.rules).size !== e.rules.length) return false;
  return e.supplied ? e.layer === null && e.priority === null && !e.rules.length && !e.conditions.length
    : e.layer !== null && e.priority !== null && e.rules.length > 0 && e.candidates >= e.rules.length;
});
export const selection = z.strictObject({
  master: z.int().positive(), mode: z.enum(['high-rate', 'duty-priority', 'manager-review', 'base-plus-allowance']),
  wages: amount, expenses: amount, discarded: z.int().min(0).max(256),
  rounding: z.enum(['none', 'confirmed-final-yen-ceiling']), entries: z.array(entry).min(1).max(256),
});
export type Selection = z.infer<typeof selection>;

export function reconciles(s: Selection, m: readonly number[],
  records: readonly { category: 'visit' | 'night'; no: number; day: string }[]) {
  if (s.wages + s.expenses !== m[12] || s.entries.length + s.discarded > 256
    || new Set(s.entries.map(e => e.sourceNo)).size !== s.entries.length
    || (s.discarded && s.mode !== 'high-rate' && s.mode !== 'duty-priority')) return false;
  const lineAmounts = [m[0], m[1], m[4], m[7], m[10], m[11]];
  return lineAmounts.every((value, i) => {
    const entries = s.entries.filter(e => e.item === i + 1);
    if (entries.reduce((sum, e) => sum + e.yen, 0) !== value) return false;
    if (i === 2 || i === 4) {
      const kind = i === 2 ? 'visit' : 'night';
      const sources = records.filter(r => r.category === kind);
      return entries.length === sources.length && sources.every(r =>
        entries.some(e => e.no === r.no && e.day === r.day && e.yen === m[i === 2 ? 3 : 9]));
    }
    if (i === 3) return entries.reduce((sum, e) => sum + (e.seconds ?? 0), 0) === m[5]
      && entries.every(e => BigInt(e.yen) * BigInt(3600) === BigInt(e.seconds ?? 0) * BigInt(m[6]));
    return entries.length === 1;
  });
}
