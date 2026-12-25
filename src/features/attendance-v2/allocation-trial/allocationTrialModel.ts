export const allocationTrialFieldLabels = {
  qualificationYen: '資格手当（円）',
  visitCount: '訪問回数',
  visitRateYen: '訪問1回あたりの手当（円）',
  distanceKm: '訪問間の距離（km）',
  distanceRateYen: '距離の単価（円/km）',
  parkingYen: '駐車料（円）',
} as const;

export type TrialLine = Readonly<{ kind: 'qualification' | 'visit' | 'distance' | 'parking'; yen: string }>;
export type AllocationTrialResult =
  | Readonly<{ state: 'idle' | 'unavailable' }>
  | Readonly<{ state: 'held'; reason: 'manual-only' | 'invalid' | 'partial-pair' | 'empty' }>
  | Readonly<{
      state: 'trial';
      wages: readonly TrialLine[];
      wageTotalYen: string | null;
      expenses: readonly TrialLine[];
      expenseTotalYen: string | null;
    }>;
