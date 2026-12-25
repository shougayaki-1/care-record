export const grossUnits = {
  hour: { label: '時給', quantity: '勤務秒数', rate: '円/時間' },
  day: { label: '日給', quantity: '日数', rate: '円/日' },
  month: { label: '月給', quantity: '月数', rate: '円/月' },
  visit: { label: '訪問単価', quantity: '訪問回数', rate: '円/回' },
  shift: { label: '勤務1回の単価', quantity: '勤務回数', rate: '円/勤務' },
  supplied: { label: '入力した固定額', quantity: '', rate: '円' },
} as const;

export const previewRounding = { none: '丸めなし', floor: '切り捨て（試算合計のみ）',
  ceiling: '切り上げ（試算合計のみ）', 'half-up': '四捨五入（試算合計のみ）' } as const;

export type GrossTrialLine = Readonly<{ unit: keyof typeof grossUnits; quantity: string; rate: string }>;
export type TrialAmount = Readonly<{ numerator: string; denominator: string }>;
export type GrossTrialResult =
  | Readonly<{ state: 'idle' | 'unavailable' }>
  | Readonly<{ state: 'held'; reason: 'confirm' | 'invalid' | 'incomplete' | 'empty' }>
  | Readonly<{ state: 'trial'; amounts: readonly (GrossTrialLine & { exactYen: TrialAmount })[];
    exactTotalYen: TrialAmount; rounding: keyof typeof previewRounding; roundedTotalYen: string | null }>;
