'use client';

import { useCallback, useState } from 'react';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { monthOf, monthRange } from '@/features/attendance/work/format';
import RefreshIcon from '@mui/icons-material/Refresh';
import { AppButton, MonthField } from '@/components/ui';
import { IconButton, Stack, Tooltip, Typography } from '@/components/ui/mui';
import { getMyPayrollStatements } from '@/app/actions/normalPayroll';
import { useRecordQuery } from '@/hooks/useRecordQuery';
import { readActionResult } from '@/utils/actionResult';
import { PublishedStatements } from '@/features/attendance/payroll/PublishedStatements';
import { validMonth } from '@/features/attendance/payroll/presentation';
import type { Statements } from '@/features/attendance/payroll/schema';
import { LoadState, renderQueryError, usePayrollWorkspace } from '@/features/attendance/payroll/workspace';

export function MyStatements({ month }: { month?: string }) {
  const workspace = usePayrollWorkspace();
  if (!workspace) return null;
  return <StatementList key={workspace.key} org={workspace.org} initial={validMonth(month) ? month : undefined} />;
}

function StatementList({ org, initial }: { org: string; initial?: string }) {
  const [month, setMonth] = useState(initial ?? '');
  const [fromUrl, setFromUrl] = useState(initial);
  if (fromUrl !== initial) {
    setFromUrl(initial);
    setMonth(initial ?? '');
  }
  function choose(value: string) {
    setMonth(value);
    const url = new URL(window.location.href);
    url.searchParams.set('month', value || 'all');
    window.history.replaceState(null, '', url.pathname + url.search);
  }
  // A stable loader keeps useRecordQuery subscribed to this period only.
  const load = useCallback(() => readActionResult(getMyPayrollStatements(org, month || null)), [org, month]);
  const query = useRecordQuery<Statements | null>({
    organizationId: org, queryKey: 'my-statements-' + month, empty: null, load, onError: renderQueryError,
  });
  return <Stack spacing={2} sx={{ maxWidth: '58rem' }}>
    <Typography variant="body2" color="text.secondary">本人に公開された給与明細です。振込や支給の状況は含みません。</Typography>
    <Stack direction="row" useFlexGap flexWrap="wrap" alignItems="center" spacing={1}>
      {month && <Tooltip title="前の締め月"><IconButton aria-label="前の締め月" onClick={() => {
        const previous = monthOf(monthRange(month, -1).start); if (validMonth(previous)) choose(previous);
      }}><ChevronLeftIcon /></IconButton></Tooltip>}
      <MonthField label="締め月で絞り込む" value={month} onChange={e => {
        if (!e.target.value || validMonth(e.target.value)) choose(e.target.value);
      }} />
      {month && <Tooltip title="次の締め月"><IconButton aria-label="次の締め月" onClick={() => {
        const next = monthOf(monthRange(month, 1).start); if (validMonth(next)) choose(next);
      }}><ChevronRightIcon /></IconButton></Tooltip>}
      <AppButton variant="outlined" onClick={() => choose('')} disabled={!month}>全期間</AppButton>
      <Tooltip title="給与明細を更新"><span><IconButton aria-label="給与明細を更新" onClick={query.refresh} disabled={query.loading}><RefreshIcon /></IconButton></span></Tooltip>
    </Stack>
    {query.data ? <PublishedStatements statements={query.data} /> : <LoadState error={query.error} retry={query.refresh} />}
  </Stack>;
}
