'use client';

import { useState } from 'react';
import { AppButton } from '@/components/ui/AppButton';
import { SectionCard } from '@/components/ui/Layout';
import { Stack, Typography } from '@/components/ui/mui';
import { calculateHourlyBaseTrial, type HourlyBaseTrialInput } from './hourlyBaseTrial';

// Deliberately a closed set of fictional values: no user-entered rates, time,
// identity, month, selected staff, storage, service, or further requests.
const examples = [
  { label: '時給差 +100円・残り予定あり', baseline: 1500, proposal: 1600, actual: 36000, remainder: 7200 },
  { label: '時給差 +100円・残り予定不明', baseline: 1500, proposal: 1600, actual: 36000 },
  { label: '1秒分の円未満', baseline: 1500, proposal: 1501, actual: 1 },
] as const;
const scope = { workspaceId: 'demo-workspace', officeId: 'demo-office', workerId: 'demo-worker', jstMonth: '2031-09' };
const cutoff = Date.parse('2031-09-15T09:00:00+09:00') / 1000;
const formatInteger = new Intl.NumberFormat('ja-JP');

function exampleInput(example: typeof examples[number]): HourlyBaseTrialInput {
  return {
    scope,
    confirmedActual: {
      scope, revision: 'demo-actual', kind: 'confirmed_actual', coverage: 'complete',
      paidSeconds: example.actual, asOfEpochSecond: cutoff,
    },
    baseline: { scope, revision: 'demo-baseline', hourlyYen: example.baseline },
    proposal: { scope, revision: 'demo-proposal', hourlyYen: example.proposal },
    ...('remainder' in example && { scheduledRemainder: {
      scope, revision: 'demo-schedule', kind: 'scheduled_remainder' as const, coverage: 'complete' as const,
      paidSeconds: example.remainder, startsAtEpochSecond: cutoff, actualRevision: 'demo-actual',
    } }),
  };
}

function signedYen(numerator: bigint, denominator: number): string {
  const zero = BigInt(0);
  if (numerator === zero) return '0円';
  const divisor = BigInt(denominator);
  const amount = numerator < zero ? -numerator : numerator;
  const whole = amount / divisor;
  const remainder = amount % divisor;
  const magnitude = remainder === zero ? `${formatInteger.format(whole)}円`
    : whole === zero ? `${remainder}/${denominator}円`
      : `${formatInteger.format(whole)}円と${remainder}/${denominator}円`;
  return `${numerator < zero ? '−' : '+'}${magnitude}`;
}

/** Browser-only illustration. Never pass the selected staff or any business source. */
export function SyntheticPayrollTrialExamples() {
  const [selected, setSelected] = useState<number | null>(null);
  const example = selected === null ? undefined : examples[selected];
  const result = example && calculateHourlyBaseTrial(exampleInput(example), 'synthetic_trial');

  return (
    <SectionCard role="region" aria-label="架空データの基本給試算デモ">
      <Stack spacing={1.5}>
        <Typography component="h2" variant="h6">架空データの基本給試算デモ</Typography>
        <Typography variant="body2">
          固定例だけを使います。選択した職員・年月や実際の記録・単価とは無関係です。正式な給与・最低賃金・割増の判定、保存、出力、送信は行いません。
        </Typography>
        <Stack role="group" aria-label="架空の試算例" direction={{ xs: 'column', sm: 'row' }} spacing={1} useFlexGap flexWrap="wrap">
          {examples.map((preset, index) => (
            <AppButton key={preset.label} type="button" variant={selected === index ? 'contained' : 'outlined'}
              aria-pressed={selected === index} onClick={() => setSelected(index)} sx={{ minHeight: 44 }}>
              {preset.label}
            </AppButton>
          ))}
        </Stack>
        {example && result?.status === 'trial_only' ? (
          <Stack role="status" aria-label="架空の試算結果" spacing={0.5}>
            <Typography variant="body2">架空時給：{formatInteger.format(example.baseline)}円 → {formatInteger.format(example.proposal)}円</Typography>
            <Typography variant="body2">架空の実働分：{signedYen(result.actual.differenceNumeratorYenSeconds, result.exactAmountDenominatorSeconds)}</Typography>
            {result.projection.status === 'estimated' ? (
              <>
                <Typography variant="body2">架空の残り予定分：{signedYen(result.projection.remainder.differenceNumeratorYenSeconds, result.exactAmountDenominatorSeconds)}</Typography>
                <Typography variant="body2">架空の月見込み：{signedYen(result.projection.combined.differenceNumeratorYenSeconds, result.exactAmountDenominatorSeconds)}</Typography>
              </>
            ) : <Typography variant="body2">架空の月見込み：残り予定が不明のため保留</Typography>}
          </Stack>
        ) : example ? <Typography variant="body2" role="status">架空の試算結果は表示できません。</Typography> : null}
      </Stack>
    </SectionCard>
  );
}
