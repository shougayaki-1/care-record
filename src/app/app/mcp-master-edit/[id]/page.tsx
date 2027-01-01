'use client';

import { use } from 'react';
import { ProposalScope, useProposalReview } from '@/features/mcp/useProposalReview';
import Link from 'next/link';
import { Alert, Box, CircularProgress, Stack, Typography } from '@/components/ui/mui';
import { AppButton, PageBody, PageLayout } from '@/components/ui';
import { confirmMcpMasterEdit, getMcpMasterEditReview } from '@/app/actions/mcpMasterEdit';
import { readActionResult } from '@/utils/actionResult';

async function readReview(id: string) { return readActionResult(getMcpMasterEditReview(id)); }
type Review = Awaited<ReturnType<typeof readReview>>;
const dateTime = (value: string) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'full', timeStyle: 'short' }).format(new Date(value));

async function confirm(id: string) { return readActionResult(confirmMcpMasterEdit(id)); }
type Result = Awaited<ReturnType<typeof confirm>>;
function matches(original: Review, response: Review | Result) {
  return original.status === 'confirmation_required' && response.status === 'updated';
}

function ReviewContent({ id }: { id: string }) {
  const { review, result: updated, loading, saving, notice, submit } = useProposalReview(id, readReview, confirm, matches);
  return <PageLayout><PageBody maxWidth={false}><Stack spacing={2} sx={{ maxWidth: '68rem', mx: 'auto', minWidth: 0 }}>
    <Typography component="h1" variant="h5" sx={{ fontSize: '1.125rem', fontWeight: 500 }}>AI からのマスタ変更案を確認</Typography>
    {notice}
    {loading ? <CircularProgress aria-label="読み込み中" /> : review?.status === 'confirmation_required' ? <>
      <Typography>事業所: {review.organization_name}</Typography>
      <Typography>対象: {review.kind === 'client' ? '利用者' : 'スタッフ'}（ID: {review.target_id}）</Typography>
      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'repeat(2, minmax(0, 1fr))' } }}>
        <Box component="section" aria-label="変更前" sx={{ minWidth: 0, overflowWrap: 'anywhere', p: 2, border: 1, borderColor: 'divider' }}>
          <Typography variant="h6" component="h2" sx={{ mb: 1 }}>変更前</Typography>
          <Typography>変更前の名前: {review.before.name}</Typography>
          {review.kind === 'staff' && <Typography>変更前の雇用形態: {review.before.employment_type ?? '未設定'}／勤務形態: {review.before.work_style ?? '未設定'}</Typography>}
        </Box>
        <Box component="section" aria-label="変更後" sx={{ minWidth: 0, overflowWrap: 'anywhere', p: 2, border: 1, borderColor: 'divider' }}>
          <Typography variant="h6" component="h2" sx={{ mb: 1 }}>変更後</Typography>
          <Typography>変更後の名前: {review.proposal.name}</Typography>
          {review.kind === 'staff' && <Typography>変更後の雇用形態: {review.proposal.employment_type ?? '未設定'}／勤務形態: {review.proposal.work_style ?? '未設定'}</Typography>}
        </Box>
      </Box>
      <Typography>確認期限: {dateTime(review.expires_at)}（日本時間）</Typography>
      {updated ? <Alert severity="success">{updated.newly_updated ? 'マスタを変更しました。' : '変更済みです。'}</Alert> : <AppButton onClick={() => void submit()} loading={saving}>この内容でマスタを変更</AppButton>}
    </> : review?.status === 'updated' ? <Alert severity="success">変更済みです。</Alert>
      : review?.status === 'expired' ? <Alert severity="warning">確認期限が切れました。新しい案を作成してください。</Alert>
      : review?.status === 'changed' ? <Alert severity="warning">対象が変更されました。新しい案を作成してください。</Alert> : null}
    <AppButton component={Link} href="/app" variant="text" intent="secondary">アプリのホームへ</AppButton>
  </Stack></PageBody></PageLayout>;
}
export default function McpMasterEditPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <ProposalScope id={id}><ReviewContent id={id} /></ProposalScope>;
}
