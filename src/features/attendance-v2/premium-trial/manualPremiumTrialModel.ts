export const manualPremiumChoices = {
  all: 'A・B・Cをすべて加算',
  'max-ab': 'AとBは高い方だけ。Cは別に加算',
} as const;
export const manualPremiumAmounts = {
  a: '固定加算A（円）', b: '固定加算B（円）', c: '固定加算C（円）',
} as const;

export type PremiumTrialResult =
  | Readonly<{ state: 'idle' | 'unavailable' }>
  | Readonly<{ state: 'held'; reason: 'confirm' | 'invalid' | 'tie' }>
  | Readonly<{ state: 'trial'; choice: keyof typeof manualPremiumChoices; entries:
    readonly Readonly<{ item: keyof typeof manualPremiumAmounts; yen: number; included: boolean }>[];
    totalYen: number }>;
