'use client';

import RefreshIcon from '@mui/icons-material/Refresh';
import { useEffect, useState } from 'react';
import { getOwnClosureHistory, type ClosureHistory } from '@/app/actions/attendanceClosures';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { AppButton, SectionCard } from '@/components/ui';
import { Alert, Box, IconButton, LinearProgress, Stack, Tooltip, Typography } from '@/components/ui/mui';
import { useWorkspace } from '@/context/WorkspaceContext';
import { useFetchData } from '@/hooks/useFetchData';
import { getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';
import { dateShift, duration, monthOf, timestamp } from './work/format';

function ClosurePage({ organizationId, before, open }: {
  organizationId: string;
  before: string | null;
  open: (value: string | null) => void;
}) {
  const { data, loading, error, refetch } = useFetchData<ClosureHistory | null>(
    () => readActionResult(getOwnClosureHistory(organizationId, before)), null, true,
  );
  useEffect(() => {
    function resume() { if (document.visibilityState === 'visible') void refetch(); }
    function restore(event: PageTransitionEvent) { if (event.persisted) void refetch(); }
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('pageshow', restore);
    return () => {
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('pageshow', restore);
    };
  }, [refetch]);

  if (loading) return <LinearProgress aria-label="締め履歴を確認中" />;
  if (error || !data) return <Alert severity="error" action={needsActionRecovery(error) ? <RecoveryLogoutButton /> :
    <AppButton variant="text" onClick={() => void refetch()}>再試行</AppButton>}>
    {getActionErrorMessage(error, '締め履歴を確認できませんでした。')}
  </Alert>;

  return <>
    {data.entries.length === 0
      ? <Typography color="text.secondary">表示できる締め履歴はありません。</Typography>
      : <Stack spacing={1} component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
        {data.entries.map(item => 'month' in item
          ? <Box key={item.month} component="li">
            <Typography>{monthOf(item.month)} 月締め</Typography>
            <Typography color="text.secondary">{item.reopened ? '締め解除済み' : '締め記録あり'}</Typography>
          </Box>
          : <Box key={[item.start, item.end, item.revision].join('/')} component="li">
            <Typography>{item.start} 〜 {dateShift(item.end, -1)}（第{item.revision}版）</Typography>
            <Typography>この事業所の実働 {duration(item.workedSeconds)}</Typography>
            <Typography color="text.secondary" variant="body2">締め日時 {timestamp(item.sealedAt)}</Typography>
          </Box>)}
      </Stack>}
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
      {data.before && <AppButton variant="outlined" onClick={() => open(data.before)}>以前の締め履歴</AppButton>}
      {before && <AppButton variant="outlined" onClick={() => open(null)}>最新の締め履歴</AppButton>}
      <Tooltip title="締め履歴を更新"><IconButton aria-label="締め履歴を更新" onClick={() => void refetch()}><RefreshIcon /></IconButton></Tooltip>
    </Stack>
  </>;
}

export function OwnClosureHistory() {
  const { currentOrg } = useWorkspace();
  const [before, setBefore] = useState<string | null>(null);
  if (!currentOrg) return null;
  return <SectionCard>
    <Stack spacing={2}>
      <Typography component="h2" variant="h6">自分の締め履歴</Typography>
      <Typography color="text.secondary">締めた時点の勤務実績です。訂正は再度締めると新しい版に残ります。</Typography>
      <ClosurePage key={before ?? 'latest'} organizationId={currentOrg.id} before={before} open={setBefore} />
    </Stack>
  </SectionCard>;
}
