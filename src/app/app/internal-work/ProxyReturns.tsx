'use client';

import { useCallback } from 'react';
import { getInternalWorkProxyReturns, type ProxyReturn } from '@/app/actions/internalWork';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { AppButton, MonthField, PageSection } from '@/components/ui';
import { Alert, Divider, Stack, Typography } from '@/components/ui/mui';
import { InternalReviewForm } from '@/features/attendance/work/InternalReviewForm';
import { useWorkOperations, WorkNotice } from '@/features/attendance/work/WorkOperations';
import { timestamp } from '@/features/attendance/work/format';
import { useRecordQuery } from '@/hooks/useRecordQuery';
import { getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';

const empty: ProxyReturn[] = [];
const showReadErrorInline = () => {};

type Props = { organizationId: string; month: string; selectMonth?: (month: string) => void };

export default function ProxyReturns({ organizationId, month, selectMonth }: Props) {
  const operations = useWorkOperations(organizationId);
  const load = useCallback(() => readActionResult(getInternalWorkProxyReturns(organizationId, month)), [organizationId, month]);
  const { data, loading, error, refresh } = useRecordQuery({
    organizationId, queryKey: 'proxy-internal-' + month, load, empty, onError: showReadErrorInline,
  });

  return <PageSection>
    <Stack spacing={2} divider={<Divider />}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1}>
        <Typography component="h2" variant="h6">代理で記録した内勤の差戻し</Typography>
        {selectMonth && <MonthField size="small" value={month} onChange={e => selectMonth(e.target.value)} />}
      </Stack>
      <WorkNotice operations={operations} />
      {loading ? <Typography>読み込み中...</Typography> : error ? (
        <Alert severity="error" action={needsActionRecovery(error) ? <RecoveryLogoutButton /> :
          <AppButton variant="text" intent="secondary" onClick={() => void refresh()}>再試行</AppButton>}>
          {getActionErrorMessage(error)}
        </Alert>
      ) : data.length === 0 ? <Typography>この月の代理入力に差戻しはありません。</Typography> :
        data.map(({ reason, ...record }) => (
          <Stack key={record.pin} spacing={1} data-testid="proxy-internal-return">
            <Typography fontWeight="bold" sx={{ overflowWrap: 'anywhere' }}>
              {record.name}（{record.staffId.slice(-8)}）
            </Typography>
            <Typography>{timestamp(record.startAt)} 〜 {timestamp(record.endAt)}（{record.hours}時間）</Typography>
            {reason && <Typography sx={{ overflowWrap: 'anywhere' }}>差戻し理由　{reason}</Typography>}
            <InternalReviewForm operations={operations} review={{
              ...record, status: 'remanded', resubmit: true, review: false, history: [],
            }} />
          </Stack>
        ))}
    </Stack>
  </PageSection>;
}
