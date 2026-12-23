import { useId } from 'react';

import { Alert, Box, Card, CardContent, Stack, Typography } from '@/components/ui/mui';

import type { ClosingPreflightView } from './projectClosingPreflight';

const operationLabels = {
  attendance: '勤怠の締め',
  payroll: '給与の締め',
  billing: '請求の締め',
} as const;

const exclusionLabels = {
  unavailable: '現在の条件では対象にできません',
  approval_required: '現在の版の承認が必要です',
  dependency_pending: '関連する記録・集計の確認が必要です',
  separate_review_required: '現在の確認とは別の手続が必要です',
  closed_review_required: '締め済み：解除の承認と再計算は別の手続です。',
  paid_adjustment_required: '支給済み：元の確定版と出力を残し、承認済みの差額だけを別の手続で精算します。',
  processed_billing_review_required: '処理済み：元の確定版を残し、請求の担当者に確認してください。',
  changed: '確認後に変更されました。再確認が必要です',
} as const;

export function ClosingPreflightPanel({ view }: { view: ClosingPreflightView }) {
  const titleId = useId();
  return (
    <Stack component="section" aria-labelledby={titleId} spacing={2}>
      <Typography component="h2" variant="h5" id={titleId}>締め前の確認</Typography>
      {view.state === 'unavailable' ? (
        <Typography role="status">締めの確認結果は表示できません。</Typography>
      ) : (
        <>
          <Typography>{operationLabels[view.selection.kind]} ／ 対象月：{view.selection.month}</Typography>
          <Typography component="p" variant="body2" color="text.secondary">
            これは事前確認です。正式な確定や、ほかの締め・支払・出力の処理は行われません。
          </Typography>
          {view.excluded.length > 0 && (
            <Alert severity="warning">
              {view.selection.kind === 'billing'
                ? '保留の理由を確認し、解消できない場合は請求の担当者に引き継いでください。'
                : '保留のまま期日が近づいた場合は、代わりの確認・支払手続について責任者に引き継いでください。支払期限は自動では変わりません。'}
            </Alert>
          )}
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'repeat(2, minmax(0, 1fr))' } }}>
            <Card component="section" aria-labelledby={`${titleId}-ready`} variant="outlined">
              <CardContent>
                <Typography component="h3" variant="h6" id={`${titleId}-ready`}>
                  確定候補：{view.ready.length}件
                </Typography>
                {view.ready.length === 0 ? <Typography>今回の確認対象に候補はありません。</Typography> : (
                  <Stack component="ul" spacing={1} sx={{ pl: 3, overflowWrap: 'anywhere' }}>
                    {view.ready.map(({ label }, index) => <Typography component="li" key={index}>{label}</Typography>)}
                  </Stack>
                )}
              </CardContent>
            </Card>
            <Card component="section" aria-labelledby={`${titleId}-excluded`} variant="outlined">
              <CardContent>
                <Typography component="h3" variant="h6" id={`${titleId}-excluded`}>
                  保留：{view.excluded.length}件
                </Typography>
                {view.excluded.length === 0 ? <Typography>今回の確認対象に保留はありません。</Typography> : (
                  <Stack component="ul" spacing={2} sx={{ pl: 3, overflowWrap: 'anywhere' }}>
                    {view.excluded.map(({ label, reason }, index) => (
                      <li key={index}>
                        <Typography>{label}</Typography>
                        <Typography variant="body2" color="text.secondary">{exclusionLabels[reason]}</Typography>
                      </li>
                    ))}
                  </Stack>
                )}
              </CardContent>
            </Card>
          </Box>
        </>
      )}
    </Stack>
  );
}
