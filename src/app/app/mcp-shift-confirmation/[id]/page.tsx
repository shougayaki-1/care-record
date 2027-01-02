'use client';

import { use } from 'react';
import { ProposalScope, useProposalReview } from '@/features/mcp/useProposalReview';
import Link from 'next/link';
import { Alert, Box, CircularProgress, Stack, Typography } from '@/components/ui/mui';
import { AppButton, PageBody, PageLayout } from '@/components/ui';
import { getMcpShiftCreateProposal, confirmMcpShiftCreate } from '@/app/actions/mcpShiftCreate';
import { readActionResult } from '@/utils/actionResult';

type Proposal = Awaited<ReturnType<typeof readProposal>>;
async function readProposal(id: string) {
  const proposal = await readActionResult(getMcpShiftCreateProposal(id));
  if ((proposal.status === 'created') !== Boolean(proposal.shift_id)) {
    throw new Error('Inconsistent proposal result');
  }
  return proposal;
}
const dateTime = (value: string) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'full', timeStyle: 'short' }).format(new Date(value));
const syncLabel = (status: string | null) => ({ synced: '同期済み', pending_upsert: '未同期', pending_delete: '削除待ち', failed: '同期失敗' }[status ?? ''] ?? '未確認');

export default function McpShiftConfirmationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <ProposalScope id={id}><ReviewContent id={id} /></ProposalScope>;
}

async function confirm(id: string) { return readActionResult(confirmMcpShiftCreate(id)); }
type Result = Awaited<ReturnType<typeof confirm>>;
function matches(original: Proposal, response: Proposal | Result) {
  if ('shiftId' in response) return response.proposalId === original.proposal_id && Boolean(response.shiftId);
  const { status, shift_id } = response;
  return status === 'created' && Boolean(shift_id)
    && JSON.stringify({ ...response, status: original.status, shift_id: original.shift_id }) === JSON.stringify(original);
}

function ReviewContent({ id }: { id: string }) {
  const { review: proposal, result, loading, saving, notice, submit } = useProposalReview(id, readProposal, confirm, matches);
  return <PageLayout><PageBody maxWidth={false}><Stack spacing={2} sx={{ maxWidth: 760, mx: 'auto', minWidth: 0 }}>
    <Typography component="h1" variant="h5" sx={{ fontSize: '1.125rem', fontWeight: 500 }}>AIからのシフト作成を確認</Typography>
    <Typography>表示された内容を確認し、登録する場合だけボタンを押してください。勤務予定、移動時間、資格やサービス要件も確認してください。区間・担当・サービス種別を確認してください。登録後に Google カレンダーとの同期を試みます。</Typography>
    {notice}
    {loading ? <CircularProgress aria-label="読み込み中" /> : proposal && <>
      <Box component="dl" sx={{ display: 'grid', rowGap: 1.25, columnGap: 2, gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'minmax(7rem, max-content) minmax(0, 1fr)' }, m: 0, p: 2, border: 1, borderColor: 'divider', '& dt': { color: 'text.secondary' }, '& dd': { m: 0, minWidth: 0, overflowWrap: 'anywhere' } }}><Typography component="dt">事業所</Typography><Typography component="dd">{proposal.organization_name}</Typography>
        <Typography component="dt">利用者</Typography><Typography component="dd">{proposal.client_name}</Typography>
        {!proposal.segment_references&&<><Typography component="dt">担当スタッフ</Typography><Typography component="dd">{proposal.staff_name}</Typography></>}
        <Typography component="dt">開始（日本時間）</Typography><Typography component="dd">{dateTime(proposal.start_at)}</Typography>
        <Typography component="dt">終了（日本時間）</Typography><Typography component="dd">{dateTime(proposal.end_at)}</Typography>
        <Typography component="dt">確認期限</Typography><Typography component="dd">{dateTime(proposal.expires_at)}</Typography></Box>
      {proposal.segment_references&&<Stack spacing={1}>
        <Typography component="h2" variant="subtitle1">サービス区間（{proposal.segment_references.length}件）</Typography>
        {proposal.segment_references.map((seg,i)=><Box key={i} sx={{ borderTop:1,borderColor:'divider',pt:1 }}>
          <Typography>{dateTime(seg.start_at)} 〜 {dateTime(seg.end_at)}</Typography>
          <Typography>サービス：{seg.service_name??'未設定'}{seg.service_active===false?'（無効）':''}</Typography>
          {seg.staffs.map(st=><Typography key={st.staff_id}>担当：{st.staff_name}／役割：{st.role_name??'未設定'}{st.role_active===false?'（無効）':''}</Typography>)}
        </Box>)}
      </Stack>}
      {result ? <Alert severity="success">シフトを登録しました。Google同期状態: {syncLabel(result.googleSyncStatus)}。</Alert>
        : proposal.status === 'created' ? <Alert severity="success">この案は登録済みです。AIアプリで同期状態を確認できます。</Alert>
        : proposal.status === 'expired' ? <Alert severity="warning">確認期限が切れています。AIアプリで新しい案を作成してください。</Alert>
        : <AppButton onClick={() => void submit()} loading={saving}>この内容でシフトを登録</AppButton>}
    </>}
    <AppButton component={Link} href="/app" variant="text" intent="secondary">アプリのホームへ</AppButton>
  </Stack></PageBody></PageLayout>;
}
