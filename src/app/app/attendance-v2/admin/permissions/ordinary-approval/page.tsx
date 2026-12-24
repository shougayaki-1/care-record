import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppButton, PageBody, PageHeader, PageLayout, PageSection } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { ORDINARY_APPROVAL_INBOX_PATH } from './ordinaryApprovalInboxWeb';
import { ordinaryApprovalInboxHandler } from './ordinaryApprovalInboxPorts';
import { ordinaryApprovalOperationLabels } from './ordinaryApprovalPresentation';
import { StartOrdinaryApprovalOffer, type StartOrdinaryApprovalOfferAction } from './StartOrdinaryApprovalOffer';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

const stages = { start: '受付', review: '独立確認', apply: '反映' } as const;
const deadline = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tokyo' });

export default async function OrdinaryApprovalInboxPage() {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const inbox = await ordinaryApprovalInboxHandler.read();
  if (!isAttendanceV2RuntimePermitted() || !inbox) notFound();

  return <PageLayout>
    <PageBody maxWidth={760}>
      <PageHeader title="勤怠の権限・設定の確認" description="現在の作業先で、あなたが対応できる案件です。" />
      <Stack spacing={2}>
        {inbox.tasks.map(card => {
          const pin = ordinaryApprovalInboxHandler.bind(inbox.workspace, card);
          const start: StartOrdinaryApprovalOfferAction = async (prior, form) => {
            'use server';
            return ordinaryApprovalInboxHandler.start(pin, prior, form);
          };
          return <PageSection component="section" key={card.caseId}>
            <Stack spacing={1.5}>
              <Typography component="h2" variant="subtitle1">
                {ordinaryApprovalOperationLabels[card.operation]}{card.action === 'revoke-grant' ? 'の失効' : ''}：{stages[card.stage]}
              </Typography>
              <Typography variant="body2">{card.officeLabel}</Typography>
              <Typography color="text.secondary" variant="body2">
                対象期間：<time dateTime={card.scopeFrom}>{card.scopeFrom}</time> から
                <time dateTime={card.scopeUntil}>{card.scopeUntil}</time> の前日まで
              </Typography>
              <Typography color="text.secondary" variant="body2">
                受付期限：<time dateTime={card.expiresAt}>{deadline.format(new Date(card.expiresAt))}</time>
              </Typography>
              {card.stage === 'start'
                ? <StartOrdinaryApprovalOffer action={start} />
                : <AppButton href={ORDINARY_APPROVAL_INBOX_PATH + '/' + card.caseId}
                    sx={{ minHeight: { xs: 44, sm: 40 } }}>{stages[card.stage]}の内容を開く</AppButton>}
            </Stack>
          </PageSection>;
        })}
      </Stack>
    </PageBody>
  </PageLayout>;
}
