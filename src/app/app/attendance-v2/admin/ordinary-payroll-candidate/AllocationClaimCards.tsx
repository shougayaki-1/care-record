'use client';

import { useId, useState } from 'react';
import { AppButton, AppTextField, PageSection } from '@/components/ui';
import { Box, Stack, Typography } from '@/components/ui/mui';
import type { ClaimCard } from '../allocation-value-policy/allocationValueWeb';

const unitLabels = { visit: '訪問件数', distance: '距離', 'actual-cost': '実費' };

export function AllocationClaimCards({ tasks, listPath, currentCursor }: Readonly<{
  tasks: readonly ClaimCard[];
  listPath: string;
  currentCursor: string | null;
}>) {
  const fieldId = useId();
  const [receipt, setReceipt] = useState('');
  // Never build a destination from the typed number or probe a different page.
  const visible = receipt ? tasks.filter(task => task.claimId === receipt) : tasks;
  const query = currentCursor ? '?returnAfter=' + encodeURIComponent(currentCursor) : '';
  return <>
    <Stack spacing={1}>
      <AppTextField id={fieldId} label="受付照合番号で絞り込む（任意）" value={receipt} autoComplete="off"
        onChange={event => setReceipt(event.target.value)}
        slotProps={{ htmlInput: { spellCheck: false, autoCapitalize: 'none' } }}
        helperText="このページ内で番号が完全に一致する候補だけを表示します。原本や支払の確認を行う操作ではありません。" />
      {receipt && <>
        <Typography role="status" variant="body2">
          {visible.length ? 'このページで受付照合番号が一致した候補です。'
            : 'このページに一致する候補はありません。番号と表示中のページを確認してください。'}
        </Typography>
        <AppButton type="button" variant="outlined" onClick={() => { setReceipt(''); document.getElementById(fieldId)?.focus(); }}>絞り込みを解除</AppButton>
      </>}
    </Stack>
    {visible.map(task => (
      <PageSection component="section" key={task.claimId}>
        <Stack spacing={1}>
          <Typography component="h2" variant="subtitle1">
            {task.workDate}：{task.itemLabel}（{task.kind === 'expense' ? '経費' : '賃金・手当'}）
          </Typography>
          <Typography variant="body2">対象：{unitLabels[task.unit]}</Typography>
          <Typography variant="body2">受付照合番号：<Box component="code" sx={{ overflowWrap: 'anywhere', userSelect: 'all' }}>{task.claimId}</Box></Typography>
          <AppButton href={listPath + '/' + task.claimId + query}>個別の金額候補と根拠を確認</AppButton>
        </Stack>
      </PageSection>
    ))}
  </>;
}
