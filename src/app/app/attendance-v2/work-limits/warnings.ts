import { z } from 'zod';

const seconds = z.int().min(0).max(2678400).nullable();
const labels = {
  combined: '単月100時間（休日を含む）',
  average2: '2か月平均80時間', average3: '3か月平均80時間', average4: '4か月平均80時間',
  average5: '5か月平均80時間', average6: '6か月平均80時間',
  monthly: '協定の月上限', annual: '協定の年上限', frequency: '特別条項の回数', procedure: '特別条項の手続き',
};
const issue = { rest: '勤務間隔の不足', run: '連続勤務日数の超過', days: '休日の不足' };
export const warnings = z.array(z.strictObject({
  from: z.iso.date(), until: z.iso.date(), worker: z.string().trim().min(1).max(120).nullable(),
  actual: seconds, plan: seconds, target: seconds, reached: z.int().min(0).max(100).nullable(),
  overtime: seconds, holiday: seconds, missing: z.int().min(0).max(31),
  serious: z.boolean(), hold: z.boolean(), actualExceeded: z.boolean(), incomplete: z.boolean(),
  checks: z.partialRecord(z.enum(Object.keys(labels) as (keyof typeof labels)[]), z.boolean().nullable()),
  risk: z.array(z.enum(['rest','run','days'])),
})).transform(rows => rows.sort((a,b) => priority(b) - priority(a)));

export type Warning = z.output<typeof warnings>[number];
function priority(row: { serious: boolean; reached: number | null }) {
  return row.serious ? 101 : row.reached ?? 0;
}
export function warningReasons(row: Warning) {
  const names = Object.keys(labels) as (keyof typeof labels)[];
  return {
    review: [...names.filter(k => row.checks[k]).map(k => labels[k]), ...row.risk.map(k => issue[k])],
    unknown: names.filter(k => row.checks[k] === null).map(k => labels[k]),
  };
}
export function headline(row: Warning) {
  if (row.actualExceeded) return '承認済み実績に協定上の要確認項目があります';
  if (row.serious) return '勤務予定と勤務間隔を確認してください';
  if (row.reached) return '勤務目標の' + row.reached + '%に到達';
  return row.missing ? '一部の日の実績・予定を確認できません' : '勤務時間の見込み';
}
