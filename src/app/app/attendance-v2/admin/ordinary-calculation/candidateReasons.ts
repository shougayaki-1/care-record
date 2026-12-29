import type { OrdinaryCalculationReason } from '@/features/attendance-v2/ordinary-calculation/ordinaryCalculationWeb';

export const heldReasons={
  actual:'実働や休憩の根拠を確認できません。対象月のほか、月をまたぐ週や割増の判定期間に含まれる前後の勤務日も確認してください。',
  coverage:'対象期間と必要な境界週の実働・休業区分を網羅していることを確認できません。',
  external:'他の使用者での勤務が未確認、または勤務ありの場合の法的集計・帰属を確定できません。',
  rule:'対象の職員、雇用関係、期間に適用する確認済み通常勤務規則版を確定できません。',
  calendar:'対象期間の人間が確定した個人休日暦を確認できません。',
  schedule:'必要な勤務予定の確定版、または休日暦の確定時の勤務表との照合を確認できません。',
  boundary:'日・週または給与期間の境界をまたぐ配分について、確認済み根拠が不足しています。',
  period:'対象月または計算に必要な期間の一致を確認できません。',
  versions:'確認済みの実働・暦・規則・予定等の必要な版の一致を確認できません。',
} satisfies Record<OrdinaryCalculationReason,string>;
