'use client';

import { useCallback, useState } from 'react';
import { AppButton, MonthField } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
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
  return <StatementList key={workspace.key + month} org={workspace.org} initial={validMonth(month) ? month : undefined} />;
}

function StatementList({ org, initial }: { org: string; initial?: string }) {
  const [month, setMonth] = useState(initial ?? '');
  // A stable loader keeps useRecordQuery subscribed to this period only.
  const load = useCallback(() => readActionResult(getMyPayrollStatements(org, month || null)), [org, month]);
  const query = useRecordQuery<Statements | null>({
    organizationId: org, queryKey: 'my-statements-' + month, empty: null, load, onError: renderQueryError,
  });
  return <Stack spacing={2} sx={{ maxWidth: '58rem' }}>
    <Typography component="h2" variant="h6">自分の給与明細</Typography>
    <Typography variant="body2" color="text.secondary">本人に公開された給与明細です。振込や支給の状況は含みません。</Typography>
    <Stack direction="row" useFlexGap flexWrap="wrap" alignItems="center" spacing={1}>
      <MonthField label="締め月で絞り込む" value={month} onChange={e => {
        if (!e.target.value || validMonth(e.target.value)) setMonth(e.target.value);
      }} />
      <AppButton variant="outlined" onClick={() => setMonth('')} disabled={!month}>全期間</AppButton>
      <AppButton variant="outlined" onClick={query.refresh} disabled={query.loading}>公開明細を再読</AppButton>
    </Stack>
    {query.data ? <PublishedStatements statements={query.data} /> : <LoadState error={query.error} retry={query.refresh} />}
  </Stack>;
}
