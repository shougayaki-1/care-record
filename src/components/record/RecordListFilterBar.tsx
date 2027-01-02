'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { Box } from '@/components/ui/mui';

type Props = { source: 'reports' | 'ai'; canViewReports: boolean; disabled?: boolean; children?: ReactNode };

export function RecordListFilterBar({ source, canViewReports, disabled, children }: Props) {
  const entries = [...(canViewReports ? [{ key: 'reports', label: '提供記録', href: '/app/reports' }] : []),
    { key: 'ai', label: 'AI送信・要確認', href: '/app/ai-candidates' }];
  return <>
    <Box component="nav" aria-label="記録の表示対象" sx={{ display: 'flex', borderBottom: 1, borderColor: 'divider', overflowX: 'auto', minWidth: 0 }}>
      {entries.map(entry => <Box key={entry.key} component={Link} href={entry.href}
        aria-current={source === entry.key ? 'page' : undefined} aria-disabled={disabled || undefined}
        tabIndex={disabled ? -1 : undefined} onClick={event => { if (disabled || entry.key === source) event.preventDefault(); }}
        sx={{ minHeight: 48, flexShrink: 0, display: 'inline-flex', alignItems: 'center', px: 2,
          color: source === entry.key ? 'primary.main' : 'text.secondary', textDecoration: 'none',
          borderBottom: '3px solid', borderColor: source === entry.key ? 'primary.main' : 'transparent',
          fontWeight: 500, '&:focus-visible': { outline: '2px solid', outlineOffset: -3 } }}>{entry.label}</Box>)}
    </Box>
    {children && <Box role="group" aria-label="絞り込み" sx={{
      display: 'grid', alignItems: 'start', gap: 1.5, py: 1.5,
      gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 10rem), 1fr))',
    }}>{children}</Box>}
  </>;
}
