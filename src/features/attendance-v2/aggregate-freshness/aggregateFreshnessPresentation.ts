import type { assessRecalculationReadiness } from '@/lib/attendance/recalculation/contract';

type Readiness = ReturnType<typeof assessRecalculationReadiness>;
type Reason = Extract<Readiness, { state: 'held' }>['reasons'][number];
export type SourceFreshnessState = 'unchanged' | 'changed' | 'unavailable';
export type AggregateFreshnessPresentation = Readonly<{
  domain: 'source' | 'calculation';
  severity: 'info' | 'warning';
  message: string;
  detail: readonly string[];
  limitation: string;
}>;
const sourceMessages: Record<SourceFreshnessState, { severity: 'info' | 'warning'; message: string; detail: readonly string[] }> = {
  unchanged: { severity: 'info', message: '確認中に表示元の変更はありませんでした。', detail: ['今回の照合範囲だけの結果です。集計の最新性は確認していません。'] },
  changed: { severity: 'warning', message: '確認中に表示元が更新されました。再読み込みして確認してください。', detail: ['以前に表示した結果を最新値として使わないでください。再計算の進行状況は未確認です。'] },
  unavailable: { severity: 'warning', message: '現在、表示元の状態を確認できません。', detail: ['未取得の情報は0件とみなさず、欠損・再計算の失敗のどちらかも判断できません。'] },
};

/** Present the existing three-state source check exactly as observed; it is not a job status. */
export function sourceFreshnessPresentation(state: SourceFreshnessState): AggregateFreshnessPresentation {
  return { domain: 'source', ...sourceMessages[state], limitation: '実働の承認状況や給与の確定を示すものではありません。' };
}

const labels: Record<Reason, string> = {
  'mode-blocked': '現在の状態を確認できません。',
  'scope-unavailable': '現在の状態を確認できません。',
  missing: '必要な入力が欠損しています。0件・0時間として扱いません。',
  contradictory: '入力の内容が一致していません。',
  'read-failed': '必要な情報の取得に失敗しました。0件・0時間として扱いません。',
  'coverage-unproved': '必要期間や入力の網羅性を確認できません。',
  'result-unavailable': '今回の算定候補は確認できません。',
  stale: '版が一致していません。以前の結果は最新値ではありません。',
  'recalculation-failed': '再計算に失敗しています。',
  'recalculation-in-progress': '再計算の待機・処理中です。',
};
const reasonOrder: readonly Reason[] = [
  'stale', 'recalculation-in-progress', 'recalculation-failed', 'missing', 'read-failed', 'contradictory', 'coverage-unproved', 'result-unavailable',
];
const calculationLimitation = 'これは算定候補の照合結果です。実働の承認・勤怠締め・給与確定・支払の状態は変更しません。';

/** The existing readiness result supplies explicit reasons. This projection adds no computation,
 * identity, source values, permission or gate. Use only after an existing trusted scoped read. */
export function calculationFreshnessPresentation(readiness: Readiness): AggregateFreshnessPresentation {
  const base = { domain: 'calculation' as const, limitation: calculationLimitation };
  if (readiness.state === 'comparison-only') return { ...base, severity: 'info', message: '比較結果のみ', detail: ['正式結果には使用できません。'] };
  if (readiness.state === 'ready-for-finalization-review') return { ...base, severity: 'info', message: '算定候補の根拠を照合済み', detail: ['確定・承認・発行の完了ではありません。'] };
  // If a scope or mode is unavailable, the rest of the input is not an appropriate display basis.
  if (readiness.reasons.includes('mode-blocked') || readiness.reasons.includes('scope-unavailable')) {
    return { ...base, severity: 'warning', message: '現在の状態を確認できません。', detail: [] };
  }
  return { ...base, severity: 'warning', message: '算定候補を保留しています。',
    detail: reasonOrder.filter(reason => readiness.reasons.includes(reason)).map(reason => labels[reason]) };
}
