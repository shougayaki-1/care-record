import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { payrollConsentHref, payrollTargetReturn } from '@/features/attendance/payroll/mcpContext';
import { AppButton } from '@/components/ui/AppButton';
import { PageBody, PageHeader, PageLayout, SectionCard } from '@/components/ui/Layout';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import { readConnectorChoices, recordConnectorChoice } from './choices';
import { readMyOverviewChoices, recordMyOverviewChoice, readAdminOverviewChoices, recordAdminOverviewChoice, readPayrollStatusChoices, readCurrentPayrollStatusChoices, recordPayrollStatusChoice } from './overviewChoices';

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

async function decideOverview(form: FormData) {
  'use server';
  const ok = await recordMyOverviewChoice({
    session: form.get('session'), purpose: form.get('purpose'), choice: form.get('choice'),
  }).catch(() => false);
  redirect(ok ? path : path + '?retry=1');
}

async function decideAdminOverview(form: FormData) {
  'use server';
  const ok = await recordAdminOverviewChoice({session:form.get('session'),choice:form.get('choice')}).catch(()=>false);
  redirect(ok ? path : path + '?retry=1');
}

async function decidePayrollOverview(form:FormData){
  'use server';
  const ok=await recordPayrollStatusChoice({session:form.get('session'),staff:form.get('staff'),contract:form.get('contract'),
    start:form.get('start'),end:form.get('end'),choice:form.get('choice')}).catch(()=>false);
  const selection=z.object({staffId:z.uuid(),contractId:z.uuid(),periodStart:z.iso.date(),periodEnd:z.iso.date()}).safeParse({
    staffId:form.get('staff'),contractId:form.get('contract'),periodStart:form.get('start'),periodEnd:form.get('end'),
  });
  const statement=z.uuid().safeParse(form.get('statement'));
  const href=selection.success && selection.data.periodStart<selection.data.periodEnd
    ? payrollConsentHref(selection.data,statement.success?statement.data:undefined):path;
  redirect(ok?href:href+(href.includes('?')?'&':'?')+'retry=1');
}

export default async function ConnectorChoices({ searchParams }: { searchParams: Promise<{ retry?: string; payrollStaff?: string; payrollContract?: string; payrollStart?: string; payrollEnd?: string; payrollStatement?: string }> }) {
  const choices = await readConnectorChoices().catch(() => null);
  if (!choices) notFound();
  const overview = await readMyOverviewChoices().catch(() => null);
  const admin = await readAdminOverviewChoices().catch(() => null);
  const params=await searchParams;
  const payrollRequested=Boolean(params.payrollStaff||params.payrollContract||params.payrollStart||params.payrollEnd);
  const payroll=payrollRequested?await readPayrollStatusChoices({
    staff:params.payrollStaff,contract:params.payrollContract,start:params.payrollStart,end:params.payrollEnd,
  }).catch(()=>null):null;
  const currentPayroll=await readCurrentPayrollStatusChoices().catch(()=>null);
  const retry=params.retry==='1';
  const statement=z.uuid().safeParse(params.payrollStatement);
  const returnHref=payroll && payrollTargetReturn({staffId:payroll.target.staff,contractId:payroll.target.contract,
    periodStart:payroll.target.start,periodEnd:payroll.target.end},statement.success?statement.data:undefined);
  return (
    <PageLayout>
      <PageBody>
        <PageHeader title="勤怠・給与データの照会許可" description="この事業所のAI照会を、用途と接続先ごとに管理します。" />
        <Stack spacing={2}>
          <Stack direction="row" useFlexGap flexWrap="wrap" gap={1}><AppButton variant="text" href="/app/profile">アカウント設定に戻る</AppButton><AppButton variant="text" href="/app/attendance-v2">勤怠・給与に戻る</AppButton></Stack>
          {retry && <Alert severity="warning">変更結果を確認できませんでした。現在の許可状況を確認してください。</Alert>}
          {overview !== null && <SectionCard component="section">
            <Stack spacing={1}>
              <Typography component="h2" variant="h6">本人の勤怠・公開明細一覧</Typography>
              <Typography variant="body2">接続名・接続日・識別番号を確認して選んでください。同じ名前の接続が複数ある場合は推測して許可しないでください。選んだAI接続に限り、本人の情報を最大7日間提供します。勤務時間・休暇・勤怠入力の更新状態と、公開済み給与明細の日付・版は別々に許可できます。給与金額・内訳・支給情報はこの許可には含まれません。</Typography>
              {overview.length === 0 && <Typography>許可の対象となる接続はありません。</Typography>}
              {overview.map(connection => (
                <Stack key={connection.session} spacing={1} sx={{ overflowWrap: 'anywhere' }}>
                  <Typography fontWeight={500}>{connection.name}　接続日 {jst.format(new Date(connection.created))}</Typography>
                  <Typography variant="body2">接続識別　…{connection.session.slice(-8)}</Typography>
                  <Box component="details"><summary>接続の詳細</summary><Typography variant="body2">接続ID　{connection.client}　セッションID　{connection.session}</Typography></Box>
                  {(['attendance', 'statements'] as const).map(purpose => (
                    <Stack key={purpose} component="form" action={decideOverview} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                      <Typography>{purpose === 'attendance' ? '勤務・休暇・勤怠入力の更新状態' : '公開明細の日付・版'}　{connection[purpose] ? '許可済み' : '未許可'}</Typography>
                      <input type="hidden" name="session" value={connection.session} />
                      <input type="hidden" name="purpose" value={purpose} />
                      <AppButton type="submit" name="choice" value={connection[purpose] ? 'stop' : 'allow'} variant={connection[purpose] ? 'outlined' : 'contained'}>
                        {connection[purpose] ? '照会を停止する' : 'この接続に照会を許可する'}
                      </AppButton>
                    </Stack>
                  ))}
                </Stack>
              ))}
            </Stack>
          </SectionCard>}
          {admin !== null && <SectionCard component="section">
            <Stack spacing={1}>
              <Typography component="h2" variant="h6">管理者の勤怠確認（事業所オーナー）</Typography>
              <Typography variant="body2">この事業所の職員を指定し、勤務実績・期間締めの状態・勤怠再計算の状態をAI接続で照会することを最大7日間許可します。原本の内容、給与情報、登録・承認・締め操作は許可しません。</Typography>
              {admin.length===0 && <Typography>許可の対象となる接続はありません。</Typography>}
              {admin.map(connection=><Stack key={connection.session} component="form" action={decideAdminOverview} spacing={1} sx={{overflowWrap:'anywhere'}}>
                <Typography fontWeight={500}>{connection.name}　接続日 {jst.format(new Date(connection.created))}</Typography>
                <Typography variant="body2">接続識別　…{connection.session.slice(-8)}</Typography>
                  <Box component="details"><summary>接続の詳細</summary><Typography variant="body2">接続ID　{connection.client}　セッションID　{connection.session}</Typography></Box>
                <Typography>{connection.allowed?'許可済み':'未許可'}</Typography>
                <input type="hidden" name="session" value={connection.session}/>
                <AppButton sx={{alignSelf:'flex-start'}} type="submit" name="choice" value={connection.allowed?'stop':'allow'} variant={connection.allowed?'outlined':'contained'}>
                  {connection.allowed?'管理者の照会を停止する':'管理者の勤怠照会を許可する'}
                </AppButton>
              </Stack>)}
            </Stack>
          </SectionCard>}
          {payrollRequested && (payroll===null?<Alert severity="warning">指定した給与の職員・対象期間・権限を確認できません。</Alert>:<SectionCard component="section">
            <Stack spacing={1}>
              <Typography component="h2" variant="h6">管理者の給与処理状況</Typography>
              <Typography>{payroll.targetName}　{payroll.target.start}〜{payroll.target.end}（終了日を含まない）</Typography>
              <Typography variant="body2">契約ID　{payroll.target.contract}。この職員・契約・期間の準備・確認・確定・公開状態のみを選んだ接続に最大7日間許可します。給与金額や確定操作は含みません。同じ接続で別の対象を許可すると前の対象の許可は失効します。</Typography>
              {returnHref && <AppButton variant="text" sx={{alignSelf:'flex-start'}} href={returnHref}>対象の給与に戻る</AppButton>}
              {payroll.sessions.length===0&&<Typography>許可の対象となる接続はありません。</Typography>}
              {payroll.sessions.map(connection=><Stack key={connection.session} component="form" action={decidePayrollOverview} spacing={1} sx={{overflowWrap:'anywhere'}}>
                <Typography fontWeight={500}>{connection.name}　接続日 {jst.format(new Date(connection.created))}</Typography>
                <Typography variant="body2">接続識別　…{connection.session.slice(-8)}</Typography>
                  <Box component="details"><summary>接続の詳細</summary><Typography variant="body2">接続ID　{connection.client}　セッションID　{connection.session}</Typography></Box>
                <input type="hidden" name="session" value={connection.session}/>
                <input type="hidden" name="staff" value={payroll.target.staff}/><input type="hidden" name="contract" value={payroll.target.contract}/>
                {statement.success&&<input type="hidden" name="statement" value={statement.data}/>}
                <input type="hidden" name="start" value={payroll.target.start}/><input type="hidden" name="end" value={payroll.target.end}/>
                <AppButton sx={{alignSelf:'flex-start'}} type="submit" name="choice" value={connection.allowed?'stop':'allow'} variant={connection.allowed?'outlined':'contained'}>
                  {connection.allowed?'この給与状況の照会を停止する':'この対象の給与状況の照会を許可する'}
                </AppButton>
              </Stack>)}
            </Stack>
          </SectionCard>)}
          {currentPayroll!==null&&currentPayroll.length>0&&<SectionCard component="section">
            <Stack spacing={1}>
              <Typography component="h2" variant="h6">現在の給与状況照会の許可</Typography>
              {currentPayroll.map(connection=><Stack key={connection.session} component="form" action={decidePayrollOverview} spacing={1} sx={{overflowWrap:'anywhere'}}>
                <Typography>{connection.start}〜{connection.end}（終了日を含まない）　期限 {jst.format(new Date(connection.expires))}</Typography>
                <Typography variant="body2">職員ID {connection.staff}　契約ID {connection.contract}　接続ID {connection.client}　セッションID {connection.session}</Typography>
                <input type="hidden" name="session" value={connection.session}/>
                <input type="hidden" name="staff" value={connection.staff}/><input type="hidden" name="contract" value={connection.contract}/>
                <input type="hidden" name="start" value={connection.start}/><input type="hidden" name="end" value={connection.end}/>
                <AppButton sx={{alignSelf:'flex-start'}} type="submit" name="choice" value="stop" variant="outlined">給与状況の照会を停止する</AppButton>
              </Stack>)}
            </Stack>
          </SectionCard>}
          {choices.length === 0 ? <Typography>個別資料の照会許可や確認待ちはありません。</Typography> : (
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
