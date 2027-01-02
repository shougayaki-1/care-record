'use client';

import { use, useRef, useState } from 'react';
import { useWorkspace } from '@/context/WorkspaceContext';
import { useToast } from '@/components/ui/ToastProvider';
import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import { ProposalScope, useProposalReview } from '@/features/mcp/useProposalReview';
import Link from 'next/link';
import { Alert, CircularProgress, Stack, Typography } from '@/components/ui/mui';
import { AppButton, PageBody, PageLayout } from '@/components/ui';
import { confirmMcpReportTransition, getMcpReportTransitionReview } from '@/app/actions/mcpReportTransition';
import { readActionResult } from '@/utils/actionResult';

async function readReview(id: string) { return readActionResult(getMcpReportTransitionReview(id)); }
async function confirm(id: string) { return readActionResult(confirmMcpReportTransition(id)); }
type Review = Awaited<ReturnType<typeof readReview>>;
type Result = Awaited<ReturnType<typeof confirm>>;
const dateTime = (value: string) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'full', timeStyle: 'short' }).format(new Date(value));

function matches(original: Review, response: Review | Result) {
  return original.status === 'confirmation_required' && 'report_id' in response
    && response.report_id === original.references.report.id
    && response.status === (original.transition === 'approve' ? 'approved' : 'remanded');
}

function TargetRecord({ references, saving }: {
  references: Extract<Review, { status: 'confirmation_required' }>['references'];
  saving: boolean;
}) {
  const { currentOrg, userId, selectWorkspaceForNotification } = useWorkspace();
  const { showToast } = useToast();
  const [opening, setOpening] = useState(false);
  const lock = useRef(false);
  const link = `/app/record/${references.client.id}?reportId=${references.report.id}`;
  const organization = references.organization;
  if (organization.id === currentOrg?.id) {
    return <AppButton component={Link} href={link} variant="outlined">対象記録を確認</AppButton>;
  }

  async function openRecord() {
    if (!userId || lock.current || saving) return;
    lock.current = true;
    setOpening(true);
    // AppLayout temporarily unmounts the protected body during selection.
    const session = captureWorkspaceSession();
    const source = window.location.href;
    const isActive = () => !session.aborted && window.location.href === source;
    try {
      if (await selectWorkspaceForNotification?.({ userId, organizationId: organization.id, link, isActive })) return;
    } catch {
      // The selector owns navigation. Never fall back to the previous workspace.
    }
    if (isActive()) showToast('事業所の切替を確認できなかったため、記録を開けませんでした。', 'error');
    lock.current = false;
    setOpening(false);
  }
  return <AppButton variant="outlined" disabled={saving} loading={opening} onClick={() => void openRecord()}>
    {organization.name} に切り替えて対象記録を確認
  </AppButton>;
}

function ReviewContent({ id }: { id: string }) {
  const { review, previous, result, loading, saving, notice, submit } = useProposalReview(id, readReview, confirm, matches);
  const details = review?.status === 'confirmation_required' ? review : null;
  const linked = details ?? (previous?.status === 'confirmation_required' ? previous : null);
  const recordLink = linked && <TargetRecord references={linked.references} saving={saving} />;
  const completed = result ?? (review?.status === 'approved' || review?.status === 'remanded' ? review : null);
  return <PageLayout><PageBody><Stack spacing={2}>
    <Typography component="h1" variant="h5" sx={{ fontSize: '1.125rem', fontWeight: 500 }}>AIからの承認・差戻し案を確認</Typography>
    {notice}
    {loading ? <CircularProgress aria-label="読み込み中" /> : details ? <>
      <Typography>事業所: {details.references.organization.name}</Typography>
      <Typography>利用者: {details.references.client.name}</Typography>
      <Typography>対象: 1件</Typography>
      <Typography>記録日: {details.references.report.service_date ?? '未設定'}</Typography><details><summary>記録の識別情報</summary><Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>記録ID: {details.references.report.id} ／ 版: {details.expected_version}</Typography></details>
      <Typography>開始: {details.references.report.start_at ? dateTime(details.references.report.start_at) : '未設定'} ／ 終了: {details.references.report.end_at ? dateTime(details.references.report.end_at) : '未設定'}（日本時間）</Typography>
      <Typography>現在の状態: {details.references.report.status === 'approved' ? '承認済み' : details.references.report.status === 'pending' ? '承認待ち' : '差戻し'}</Typography>
      <Typography>操作: {details.transition === 'approve' ? '承認' : '差戻し'}</Typography>
      {details.reason && <Typography sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>差戻し理由: {details.reason}</Typography>}
      <Typography>確認期限: {dateTime(details.expires_at)}（日本時間）</Typography>
      {recordLink}
      {completed ? <Alert severity="success">{completed.replayed
        ? (completed.status === 'approved' ? '記録は承認済みです。' : '記録は差戻し済みです。')
        : (completed.status === 'approved' ? '記録を承認しました。' : '記録を差戻しました。')}</Alert>
        : <AppButton loading={saving} onClick={() => void submit()}>{details.transition === 'approve' ? 'この記録を承認' : 'この記録を差戻し'}</AppButton>}
    </> : completed ? <Alert severity="success">{completed.status === 'approved' ? '記録は承認済みです。' : '記録は差戻し済みです。'}</Alert>
      : review?.status === 'expired' ? <Alert severity="warning">確認期限が切れました。新しい案を作成してください。</Alert>
      : review?.status === 'changed' ? <Alert severity="warning">対象が変更されました。新しい案を作成してください。</Alert> : null}
    {!details && recordLink}
    <AppButton component={Link} href="/app" variant="outlined">ホームへ戻る</AppButton>
  </Stack></PageBody></PageLayout>;
}

export default function McpRecordTransitionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <ProposalScope id={id}><ReviewContent id={id} /></ProposalScope>;
}
