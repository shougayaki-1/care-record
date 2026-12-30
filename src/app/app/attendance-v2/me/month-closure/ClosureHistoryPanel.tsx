'use client';

import { useId, useState } from 'react';
import { AppButton } from '@/components/ui/AppButton';
import { RadioGroupField } from '@/components/ui/SelectionFields';
import { Box, Stack, Typography } from '@/components/ui/mui';
import { formatVerifiedSeconds } from '@/features/attendance-v2/self-actuals/selfVerifiedActuals';
import { closureHistory, closureHistoryExample, exampleMonth, type ClosureHistoryId } from './closureHistoryExample';

function ExampleHistory() {
  const [stage, setStage] = useState<ClosureHistoryId>('initial');
  const example = closureHistoryExample(stage);
  const duration = (seconds: number | null) => seconds === null ? '未確認' : formatVerifiedSeconds(seconds);
  const previous = example.previous;
  const current = example.current;
  const difference = example.differenceSeconds;
  const differenceLabel = difference === null ? (previous === null ? '比較する旧版なし' : '未確認') :
    difference === 0 ? '増減なし' : duration(Math.abs(difference)) + (difference > 0 ? '増加' : '減少');
  const rows = [
    ['現在の締め', current ? current.label + '：' + duration(current.seconds) : '確定版を確認できません'],
    ['以前の締め記録', previous ? previous.label + '：' + duration(previous.seconds) : '前版なし'],
    ['訂正後の実働', stage === 'initial' ? '訂正なし' : duration(example.comparedSeconds)],
    ['旧確定との差', differenceLabel],
  ];
  return <Stack spacing={1.5}>
    <Typography component="h4" variant="subtitle2">{exampleMonth}の架空履歴</Typography>
    <Typography variant="body2">表示中の本人・対象月の記録ではありません。</Typography>
    <RadioGroupField label="履歴の例を選ぶ" options={closureHistory} value={stage}
      getOptionLabel={row => row.label} getOptionValue={row => row.id}
      onChange={value => { const selected = closureHistory.find(row => row.id === value); if (selected) setStage(selected.id); }} row={false} />
    <Stack role="status" spacing={1}>
      <Typography component="p" fontWeight="bold">{example.status}</Typography>
      <Typography variant="body2">{example.change}</Typography>
      <Box component="dl" sx={{ m: 0 }}>
        {rows.map(([label, value]) => <Box key={label} sx={{ py: 0.75, borderTop: 1, borderColor: 'divider' }}>
          <Typography component="dt" variant="body2" color="text.secondary">{label}</Typography>
          <Typography component="dd" sx={{ m: 0 }}>{value}</Typography>
        </Box>)}
      </Box>
    </Stack>
    <Typography variant="body2" color="text.secondary">どの例も勤怠だけの状態です。給与・請求の締めや差額精算の結果は示しません。</Typography>
  </Stack>;
}

export function ClosureHistoryExample() {
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  return <Stack spacing={1}>
    <AppButton type="button" variant="text" intent="secondary" aria-expanded={expanded} aria-controls={panelId}
      sx={{ alignSelf: { xs: 'stretch', sm: 'flex-start' }, minHeight: 44 }} onClick={() => setExpanded(!expanded)}>
      {expanded ? '架空履歴を閉じる' : '締め後の訂正と旧版の違いを架空例で見る'}
    </AppButton>
    <Box hidden={!expanded} id={panelId}>{expanded && <ExampleHistory />}</Box>
  </Stack>;
}
