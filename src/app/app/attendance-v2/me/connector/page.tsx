import { notFound, redirect } from 'next/navigation';
import { AppButton } from '@/components/ui/AppButton';
import { PageBody, PageHeader, PageLayout, SectionCard } from '@/components/ui/Layout';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { readConnectorChoices, recordConnectorChoice } from './choices';

export const dynamic = 'force-dynamic';

const labels = {
  'own-payroll': '本人に公開済みの控除前総額',
  'rate-proposal': '単価改定の根拠と試算',
  aggregate: '公開対象グループの総労働時間',
  'leave-plan': '本人の休暇残数と取得案',
  'shift-alternative': '代替勤務案の候補番号',
};
const path = '/app/attendance-v2/me/connector';
const jst = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Asia/Tokyo' });

async function decide(form: FormData) {
  'use server';
  const ok = await recordConnectorChoice({ id: form.get('permit'), choice: form.get('choice') }).catch(() => false);
  redirect(ok ? path : path + '?retry=1');
}

export default async function ConnectorChoices({ searchParams }: { searchParams: Promise<{ retry?: string }> }) {
  const choices = await readConnectorChoices().catch(() => null);
  if (!choices) notFound();
  const retry = (await searchParams).retry === '1';
  return (
    <PageLayout>
      <PageBody>
        <PageHeader title="勤怠・給与データの照会許可" description="この事業所の資料ごとに、外部サービスからの照会を管理します。" />
        <Stack spacing={2}>
          <Stack direction="row" useFlexGap flexWrap="wrap" gap={1}><AppButton variant="text" href="/app/profile">アカウント設定に戻る</AppButton><AppButton variant="text" href="/app/attendance-v2">勤怠・給与に戻る</AppButton></Stack>
          {retry && <Alert severity="warning">変更結果を確認できませんでした。現在の許可状況を確認してください。</Alert>}
          {choices.length === 0 ? <Typography>現在、照会できる資料や確認待ちの許可はありません。</Typography> : (
            <Alert severity="info">
              {choices.every(row => row.stopOnly)
                ? '現在、外部から照会できる資料はありません。以前に許可した照会を停止できます。'
                : '接続先と資料が一致することを確かめてください。許可すると期限内は繰り返し照会できます。'}
              停止後に再開するには新しい許可が必要です。
            </Alert>
          )}
          {choices.map(row => (
            <SectionCard key={row.id} component="section">
              <Stack component="form" action={decide} spacing={1} sx={{ overflowWrap: 'anywhere' }}>
                <Typography variant="h6" component="h2">{labels[row.purpose]}</Typography>
                <Typography>{row.stopOnly ? '照会不可（許可の停止のみ可能）' : row.confirmed ? '許可済み' : '未許可'}　期限（日本時間） {jst.format(new Date(row.expires))}</Typography>
                <Typography variant="body2">接続先ID　{row.connector}</Typography>
                <Typography variant="body2">資料ID　{row.resource}</Typography>
                <input type="hidden" name="permit" value={row.id} />
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                  {!row.confirmed && !row.stopOnly && <AppButton type="submit" name="choice" value="confirm">この資料の照会を許可する</AppButton>}
                  <AppButton type="submit" name="choice" value="stop" variant="outlined">
                    {row.confirmed ? '照会を停止する' : '許可しない'}
                  </AppButton>
                </Stack>
              </Stack>
            </SectionCard>
          ))}
        </Stack>
      </PageBody>
    </PageLayout>
  );
}
