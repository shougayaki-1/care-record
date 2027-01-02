'use client';

import { use } from 'react';
import { ProposalScope, useProposalReview } from '@/features/mcp/useProposalReview';
import Link from 'next/link';
import { Alert, CircularProgress, Stack, Typography } from '@/components/ui/mui';
import { AppButton, PageBody, PageLayout } from '@/components/ui';
import { useConfirm } from '@/components/ui/ConfirmProvider';
import { confirmMcpShiftCancel, getMcpShiftCancelReview } from '@/app/actions/mcpShiftCancelReview';
import { readActionResult } from '@/utils/actionResult';

async function readReview(id: string) { return readActionResult(getMcpShiftCancelReview(id)); }
type Review = Awaited<ReturnType<typeof readReview>>;
const dateTime = (value: string) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'full', timeStyle: 'short' }).format(new Date(value));
const syncLabel = (status: string | null) => ({ synced: '同期済み', pending_upsert: '未同期', pending_delete: '削除待ち', failed: '同期失敗' }[status ?? ''] ?? '未確認');
const verb = (operation: 'cancel' | 'soft_delete' | 'restore') => operation === 'cancel' ? '取消' : operation === 'restore' ? '復元' : '論理削除';

async function confirm(id: string) { return readActionResult(confirmMcpShiftCancel(id)); }
type Result = Awaited<ReturnType<typeof confirm>>;
function matches(original: Review, response: Review | Result) {
  return original.status === 'confirmation_required' && 'operation' in response
    && response.operation === original.operation
    && ('googleSyncStatus' in response ? response.shiftId === original.before.id : (response.status === 'updated' && response.shift_id === original.before.id));
}

function ReviewContent({ id }: { id: string }) {
  const { review, result, loading, saving, notice, submit } = useProposalReview(id, readReview, confirm, matches);
  const ask = useConfirm();
  async function execute() {
    if (review?.status !== 'confirmation_required') return;
    const operation = verb(review.operation);
    await submit(() => ask({ title: `シフトを${operation}`, message: `表示されたシフトを${operation}します。よろしいですか？`, confirmText: operation, confirmColor: 'error' }));
  }
  const identitiesKnown = review?.status === 'confirmation_required' && Boolean(review.references.organization.name && review.references.client.name && review.references.staffs.every(person => person.name));
  return <PageLayout><PageBody maxWidth={false}><Stack spacing={2} sx={{ maxWidth: 760, mx: 'auto', minWidth: 0 }}>
    <Typography component="h1" variant="h5" sx={{ fontSize: '1.125rem', fontWeight: 500 }}>AI からのシフト取消・復元・削除案を確認</Typography>
    {notice}
    {loading ? <CircularProgress aria-label="読み込み中" /> : review?.status === 'confirmation_required' ? <>
      <Typography>操作: {verb(review.operation)}</Typography>
      <Typography>事業所: {review.references.organization.name ?? '確認できません'}</Typography>
      <Typography>利用者: {review.references.client.name ?? '確認できません'}</Typography>
      <Typography>シフト名: {review.before.title ?? '未設定'}</Typography>
      <Typography>開始: {dateTime(review.before.start_at)}／終了: {dateTime(review.before.end_at)}（日本時間）</Typography>
      <Typography>担当: {review.references.staffs.length ? review.references.staffs.map(person => person.name ?? '確認できません').join('、') : '未設定'}</Typography>
      <Typography>理由: {review.reason || '指定なし'}</Typography>
      <Typography>関連する記録: {review.before.linked_report_count} 件（記録との関連は保持されます）</Typography>
      <Typography>確認期限: {dateTime(review.expires_at)}（日本時間）</Typography>
      <Alert severity="warning">{review.operation === 'cancel' ? 'シフトを取消状態にします。' : review.operation === 'restore' ? '取消済みのシフトを公開済みに戻します。重複を再確認し、関連記録・区間は変更しません。' : 'シフトを論理削除し、承認済みの保持方針に従って保持します。'} Google カレンダーにも同期します。</Alert>
      {result ? <Alert severity="success">シフトを{verb(result.operation)}しました。Google 同期状態: {syncLabel(result.googleSyncStatus)}。</Alert>
        : !identitiesKnown ? <Alert severity="warning">対象の名前を確認できないため、この案は確定できません。</Alert>
        : <AppButton intent="danger" onClick={() => void execute()} loading={saving}>この内容で{verb(review.operation)}</AppButton>}
    </> : review?.status === 'expired' ? <Alert severity="warning">確認期限が切れました。新しい案を作成してください。</Alert>
      : review?.status === 'changed' ? <Alert severity="warning">対象が変更されました。新しい案を作成してください。</Alert>
      : review?.status === 'updated' ? <Alert severity="success">{verb(review.operation)}済みです。Google 同期状態: {syncLabel(review.google_sync_status)}。</Alert> : null}
    <AppButton component={Link} href="/app" variant="text" intent="secondary">アプリのホームへ</AppButton>
  </Stack></PageBody></PageLayout>;
}

export default function McpShiftCancelPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <ProposalScope id={id}><ReviewContent id={id} /></ProposalScope>;
}
