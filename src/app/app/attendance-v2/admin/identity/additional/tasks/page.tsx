import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppButton, PageBody, PageHeader, PageLayout, PageSection } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
import { createSessionClient } from '@/utils/supabase/auth';
import { prepareCase, type Source, type PrepareOutcome } from '../additionalIdentityWeb';
import { identityInboxPorts } from './identityTaskInboxPorts';
import { identityTaskUrl, readIdentityTaskInbox } from './identityTaskInbox';
import { PrepareIdentityTask, type PrepareIdentityTaskAction } from './PrepareIdentityTask';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };
const titles = { prepare: '署名の準備', sign: '雇用主側の署名', review: '独立確認', apply: '本人情報の反映' } as const;
const deadline = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tokyo' });
const preparePorts = {
  permitted: identityInboxPorts.permitted,
  readWorkspace: identityInboxPorts.readWorkspace,
  async prepareCase(source: Source) {
    const db = await createSessionClient();
    if (!identityInboxPorts.permitted()) return null;
    const { data, error } = await db.rpc('prepare_attendance_v2_additional_identity_case', {
      p_organization_id: source.organizationId, p_source_id: source.sourceId, p_source_version: source.sourceVersion,
    });
    return error || !identityInboxPorts.permitted() ? undefined : data;
  },
};

export default async function IdentityTasksPage() {
  const current = await readIdentityTaskInbox(identityInboxPorts);
  if (!current || !identityInboxPorts.permitted()) notFound();
  return <PageLayout><PageBody maxWidth={760}>
    <PageHeader title="追加職員の担当案件" description="現在の作業先と担当権限に一致する受付済み案件だけを表示します。" />
    <Stack spacing={2}>
      <Typography color="text.secondary">最大20件を確認できます。本人確認・雇用資料そのものはここには表示されません。</Typography>
      {current.tasks.map(card => {
        const workspacePin = current.workspace;
        const action: PrepareIdentityTaskAction = async (previous: PrepareOutcome, data: FormData) => {
          'use server';
          if (card.stage !== 'prepare' || previous.state !== 'idle' || data.getAll('intent').length !== 1 ||
              data.get('intent') !== 'prepare-case') return { state: 'unavailable' };
          const refreshed = await readIdentityTaskInbox(identityInboxPorts);
          if (!refreshed || refreshed.workspace !== workspacePin || !refreshed.tasks.some(t =>
            t.stage === 'prepare' && t.sourceId === card.sourceId && t.sourceVersion === card.sourceVersion)) return { state: 'unavailable' };
          const pinned = new FormData();
          pinned.set('intent', 'prepare-case');
          pinned.set('sourceId', card.sourceId);
          pinned.set('sourceVersion', String(card.sourceVersion));
          return prepareCase(workspacePin, previous, pinned, preparePorts);
        };
        return <PageSection component="section" key={'sourceId' in card ? card.sourceId : card.caseId}>
          <Stack spacing={1.5}>
            <Typography component="h2" variant="subtitle1">{titles[card.stage]}</Typography>
            <Typography>{card.label}</Typography>
            <Typography color="text.secondary" variant="body2">
              適用期間（日本時間）：<time dateTime={card.effectiveFrom}>{card.effectiveFrom}</time> から
              <time dateTime={card.effectiveUntil}>{card.effectiveUntil}</time> の前日まで
            </Typography>
            <Typography color="text.secondary" variant="body2">受付期限：<time dateTime={card.expiresAt}>{deadline.format(new Date(card.expiresAt))}</time></Typography>
            {card.stage === 'prepare' ? <PrepareIdentityTask action={action} /> :
              <AppButton href={identityTaskUrl(card)}>{titles[card.stage]}の内容を開く</AppButton>}
          </Stack>
        </PageSection>;
      })}
      <AppButton variant="text" href="/app/attendance-v2">勤怠V2へ戻る</AppButton>
    </Stack>
  </PageBody></PageLayout>;
}
