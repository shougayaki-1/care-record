import { notFound, redirect } from 'next/navigation';
import { AppButton, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
import { classifySyntheticExtension } from '@/features/attendance-v2/synthetic/recordWorkReconciliation';
import { withSafeError } from '@/utils/errors';
import { secondsLabel } from '../../../admin/closing/closePresentation';
import { visitExtension } from '../extensionWeb';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' } as const;

const labels = { ancillary_candidate: '付随業務の候補', record_correction_candidate: '提供記録の訂正案', manual_review: '確認待ち' };
export default async function Page({ params }: { params: Promise<{ decision: string }> }) {
  const { decision } = await params;
  const row = await visitExtension(decision).catch(() => null);
  if (!row) notFound();
  const expected = row.pin;
  async function save(form: FormData) {
    'use server';
    const values = form.getAll('reason');
    const result = await withSafeError('visitExtension', () =>
      visitExtension(decision, { expected, value: values.length === 1 ? values[0] : null }));
    if (!result?.reason) notFound();
    redirect('/app/attendance-v2/me/visit-extension/' + decision);
  }
  return <PageLayout>
    <InnerPageHeader title="勤務延長の確認" titleComponent="h1" />
    <PageBody maxWidth="sm"><SectionCard><Stack spacing={2}>
      <Typography>提供時間 {secondsLabel(row.provided)}</Typography>
      <Typography>延長時間 {secondsLabel(row.extra)}</Typography>
      <Typography>提供記録の原本は変更しません。理由が未確認でも提出できます。</Typography>
      {row.reason ? <Stack spacing={1}>
        <Typography role="status">{labels[classifySyntheticExtension(row.reason)]}</Typography>
        {row.reason !== 'ancillary_work' && <Typography>
          {row.reason === 'service_extension_or_error' ? '提供記録の訂正が必要か審査します。' : '延長理由の確認が必要です。'}
          確認が終わるまで勤怠の確定を保留します。延長分は付随業務に加算していません。
        </Typography>}
      </Stack>
        : <form action={save}><Stack spacing={1}>
          <Typography>延長した理由を選んでください。選択した内容を確認用に保存します。</Typography>
          <AppButton type="submit" name="reason" value="ancillary_work">記録作成</AppButton>
          <AppButton type="submit" name="reason" value="service_extension_or_error">サービス延長・記録の誤り</AppButton>
          <AppButton type="submit" name="reason" value="other" variant="outlined">理由を確認中</AppButton>
        </Stack></form>}
    </Stack></SectionCard></PageBody>
  </PageLayout>;
}
