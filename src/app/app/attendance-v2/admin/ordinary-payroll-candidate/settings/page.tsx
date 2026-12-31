import { notFound } from 'next/navigation';
import { AppButton, PageBody, PageHeader, PageLayout, PageSection } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { withActionResult } from '@/utils/errors';
import { applyStatementSetup, readStatementSetup, setupEnabled } from './statementSetup';
import { ApplyButton } from './ApplyButton';

export const dynamic = 'force-dynamic';
export const metadata = { robots:{ index:false,follow:false },referrer:'no-referrer' } as const;
const roles = ['確認','確定','公開承認','発行','取得'];
const leave = { 'included-monthly':'月給に含む',item:'承認済み休暇手当',hold:'有給扱いの日がある期間は保留' };
export default async function StatementSetupPage() {
  const result = await readStatementSetup();
  if (!result || !setupEnabled()) notFound();
  const { actor:{ key },options } = result;
  return <PageLayout><PageBody maxWidth={760}>
    <PageHeader title="給与契約と初回期間" description="承認済みの設定から選択します。支給、外部送信、本人への公開は行いません。"/>
    <Stack spacing={2}>
      {options.map(option => {
        async function applyAction(data:FormData) {
          'use server';
          return withActionResult('applyStatementSetup',() => applyStatementSetup(key,option,data));
        }
        return <PageSection key={option.id} component="section"><Stack spacing={1.5} sx={{overflowWrap:'anywhere'}}>
          <Typography component="h2" variant="h6">{option.worker}　{option.office}</Typography>
          <Typography>初回は {option.start} から {option.end} の前日まで</Typography>
          <Typography>{option.calculation === 'ordinary' ? '単一時給' : '複数単価'}　{option.rounding === 'none' ? '端数処理なし' : '合計後のみ円未満を切り上げ'}</Typography>
          {option.rates && <Typography>割増の算定基礎は時給換算 {option.basis} 円。時間外、月60時間超、法定休日、深夜の順に {option.rates.join(' / ')} 円毎時。</Typography>}
          <Typography>休暇は{leave[option.leave]}{option.leaveRate && '（毎時 ' + option.leaveRate + ' 円）'}</Typography>
          <Typography>{option.disclosure ? '本人への公開には本人給与設定と公開承認が必要です。' : 'この契約では本人への公開は行いません。'}</Typography>
          <Typography>{option.actors.map((name,i) => roles[i] + ' ' + name).join(' ／ ')}</Typography>
          {option.accepted ? <Alert severity="success">反映済み</Alert>
            : !option.canReauthenticateWithPassword ? <Alert severity="warning">パスワードによる本人確認が必要です。</Alert>
            : <ApplyButton applyAction={applyAction}/>}
        </Stack></PageSection>;
      })}
      <AppButton href="/app/attendance-v2" variant="outlined">勤怠へ戻る</AppButton>
    </Stack>
  </PageBody></PageLayout>;
}
