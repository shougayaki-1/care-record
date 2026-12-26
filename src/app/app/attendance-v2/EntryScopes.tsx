'use client';

import { useState, type ReactNode } from 'react';
import { AppButton } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';

type Stage = Readonly<{ title: string; description: string; content: ReactNode }>;

export function EntryScopes({ stages }: Readonly<{ stages: readonly (Stage | null)[] }>) {
  const available = stages.filter(stage => stage !== null);
  // Reset the local filter whenever the server returns a different set of purposes.
  return <ScopeList key={JSON.stringify(available.map(stage => stage.title))} stages={available} />;
}

function ScopeList({ stages }: Readonly<{ stages: readonly Stage[] }>) {
  const [selected, setSelected] = useState<string | null>(null);
  if (!stages.length) return null;
  return <Stack spacing={3}>
    {stages.length > 1 && <Stack spacing={1}>
      <Typography variant="body2">担当する業務を選ぶと、下の一覧を絞り込めます。作業先や権限は変わりません。</Typography>
      <Stack role="group" aria-label="表示する業務" direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
        {[null, ...stages.map(stage => stage.title)].map(title =>
          <AppButton key={title ?? 'all'} type="button" aria-pressed={selected === title}
            variant={selected === title ? 'contained' : 'outlined'} sx={{ minHeight: { xs: 44, sm: 40 } }}
            onClick={() => setSelected(title)}>{title ?? 'すべて'}</AppButton>)}
      </Stack>
    </Stack>}
    {stages.map(stage => selected === null || selected === stage.title ?
      <Stack key={stage.title} component="section" aria-label={stage.title} spacing={1.5}>
        <Typography component="h2" variant="h6">{stage.title}</Typography>
        <Typography color="text.secondary" variant="body2">{stage.description}</Typography>
        {stage.content}
      </Stack> : null)}
  </Stack>;
}
