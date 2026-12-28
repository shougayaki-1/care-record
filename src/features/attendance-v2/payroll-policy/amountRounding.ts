// Only the explicitly selected policy can produce a terminal yen amount.
// A policy reference alone continues to hold the calculation.
export const priorAmountModes = ['none', 'documented-final-held'] as const;
export const confirmedFinalYenCeiling = 'confirmed-final-yen-ceiling';
export const payrollAmountModes = [...priorAmountModes, confirmedFinalYenCeiling] as const;

export const finalYenCeilingDescription =
  '内部算定の検証で不足額がない場合に、月の総支給額（経費を除く）の1円未満の端数を最後に1回だけ切り上げます。勤務時間は丸めません。外部算定額や実際の支払いには適用しません。';
