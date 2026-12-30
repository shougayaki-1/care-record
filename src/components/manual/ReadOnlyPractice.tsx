'use client';

import { useState } from 'react';
import { AppButton } from '@/components/ui/AppButton';
import { Box, Paper, Stack, Typography } from '@/components/ui/mui';
import { getReadOnlyDrillStep } from '@/lib/manual/readOnlyDrills';

export function ReadOnlyPractice({ guideId, stepId, nextHref, restartHref }: {
  guideId: string; stepId: number; nextHref?: string; restartHref: string;
}) {
  const [selected, setSelected] = useState<number>();
  const step = getReadOnlyDrillStep(guideId, stepId);
  if (!step) return null;
  const current = selected === undefined ? undefined : step.choices[selected];
  const rows = current?.after ?? step.before;
  return (
    <Paper component="section" aria-label="読み取りの練習" variant="outlined" sx={{ bgcolor: 'background.subtle', p: 2 }}>
      <Stack spacing={1.5}>
        <Typography fontWeight={700}>表示されているのは架空の例です。選択しても実際の記録は変わりません。</Typography>
        <Box component="ul" sx={{ my: 0, pl: 3 }}>{rows.map(row => <Typography key={row} component="li">{row}</Typography>)}</Box>
        <Typography>{step.prompt}</Typography>
        <Stack role="group" aria-label={step.prompt} direction="row" useFlexGap flexWrap="wrap" gap={1}>
          {step.choices.map((choice, index) => (
            <AppButton type="button" key={choice.label} variant="outlined" intent="secondary" aria-pressed={selected === index}
              sx={{ minHeight: 44 }} onClick={() => setSelected(index)}>{choice.label}</AppButton>
          ))}
        </Stack>
        <Typography role="status" variant="body2">{current?.feedback ?? ''}</Typography>
        <Stack direction="row" useFlexGap flexWrap="wrap" gap={1}>
          {current?.complete && nextHref && <AppButton href={nextHref} variant="outlined" intent="secondary">次の練習</AppButton>}
          <AppButton href={restartHref} variant="text" intent="secondary" onClick={() => setSelected(undefined)}>最初から</AppButton>
        </Stack>
      </Stack>
    </Paper>
  );
}
