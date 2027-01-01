'use client';

import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { SelectField } from '@/components/ui/Fields';
import { Box } from '@/components/ui/mui';

type Props = { source: 'reports' | 'ai'; canViewReports: boolean; children?: ReactNode };

export function RecordListFilterBar({ source, canViewReports, children }: Props) {
  const router = useRouter();
  return <Box role="group" aria-label="絞り込み" sx={{
    display: 'grid', alignItems: 'start', gap: 1.5, py: 1.5,
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 10rem), 1fr))',
  }}>
    <SelectField native label="表示対象" value={source}
      onChange={value => router.push(value === 'ai' ? '/app/ai-candidates' : '/app/reports')}
      options={[...(canViewReports ? [{ value: 'reports', label: '全件表示' }] : []),
        { value: 'ai', label: 'AIのみ・要確認' }]} />
    {children}
  </Box>;
}
