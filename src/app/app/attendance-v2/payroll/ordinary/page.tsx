import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppButton, PageBody, PageHeader, PageLayout, PageSection } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
import { ORDINARY_PAYROLL_TASK_PATH } from '@/features/attendance-v2/ordinary-payroll/ordinaryPayrollTasksWeb';
import { previousPayrollMonth } from '@/features/attendance-v2/ordinary-payroll/ordinaryPayrollWorkbenchWeb';
import { StartPayrollOffer, type StartPayrollOfferAction } from './StartPayrollOffer';
import { ordinaryPayrollWorkbenchEnabled as enabled, readOrdinaryPayrollWorkbench, startOrdinaryPayrollOffer } from './ordinaryPayrollWorkbenchPorts';

export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
const order={review:'独立確認',finalize:'給与検証結果の確定',release:'検証用CSVの発行承認',
  issue:'検証用CSVの発行',retrieve:'発行済みの検証用CSV取得',adjustment:'訂正と差額の確認',view:'算定明細の確認'} as const;
const timeFmt=new Intl.DateTimeFormat('ja-JP',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Tokyo'});
export default async function OrdinaryPayrollTasksPage({searchParams}:Readonly<{searchParams:Promise<{month?:string|string[]}>}>) {
  if(!enabled())notFound();
  const {month}=await searchParams;
  const period=month===undefined?previousPayrollMonth():typeof month==='string'&&/^\d{4}-\d{2}$/u.test(month)?month+'-01':null;
  const result=await readOrdinaryPayrollWorkbench(period);
  if(!result||!enabled())notFound();
  const {page,offerPage}=result;
  return <PageLayout><PageBody maxWidth={760}>
    <PageHeader title="通常勤務の給与検証" description="現在の作業先で、あなたの権限で確認できる案件です。正式給与や支払処理ではありません。" />
    <PageSection component="section">
      <form method="get" action={ORDINARY_PAYROLL_TASK_PATH}>
        <Stack direction={{xs:'column',sm:'row'}} spacing={1.5}>
          <label>対象月（日本時間） <input type="month" name="month" defaultValue={result.periodStart.slice(0,7)} required/></label>
          <AppButton type="submit">対象月を表示</AppButton>
        </Stack>
      </form>
    </PageSection>
    <Stack spacing={2}>{(offerPage?.offers??[]).map(offer=>{
      const pin={scope:result.workspace,card:offer};
      const correction=offer.offerKind==='issued-adjustment'
        ? {title:'再締め後の差額検証の受付',detail:'旧検証用CSVの発行履歴を保全し、訂正差額だけを別途確認します。旧総額の再発行や実際の支払いを示すものではありません。'}
        : offer.offerKind==='unissued-replacement'
          ? {title:'再締め後の給与検証の受付',detail:'旧検証結果を保全し、新しい締めで最初の検証用CSVを確認します。旧CSV未発行は実際の支払いの有無を示しません。'}
          : {title:'給与検証の受付',detail:'保護された確認資料に基づく通常勤務の検証です。確定・CSV発行とは別の操作です。'};
      const start:StartPayrollOfferAction=async(prior,form)=>{
        'use server';
        return startOrdinaryPayrollOffer(pin,prior,form);
      };
      return <PageSection component="section" key={offer.offerId}>
        <Stack spacing={1}>
          <Typography component="h2" variant="subtitle1">{offer.workerLabel}：{correction.title}</Typography>
          <Typography variant="body2">対象月：{offer.periodStart.slice(0,7)}</Typography>
          <Typography variant="body2">{correction.detail}</Typography>
          <Typography color="text.secondary" variant="body2">受付期限：<time dateTime={offer.expiresAt}>{timeFmt.format(new Date(offer.expiresAt))}</time></Typography>
          <StartPayrollOffer action={start}/>
        </Stack>
      </PageSection>;
    })}{(page?.tasks??[]).map(task=><PageSection component="section" key={task.caseId}>
      <Stack spacing={1}>
        <Typography component="h2" variant="subtitle1">{task.workerLabel}：{order[task.stage]}</Typography>
        <Typography variant="body2">対象月：{task.periodStart.slice(0,7)}</Typography>
        {task.expiresAt&&<Typography color="text.secondary" variant="body2">確認期限：<time dateTime={task.expiresAt}>{timeFmt.format(new Date(task.expiresAt))}</time></Typography>}
        <AppButton href={ORDINARY_PAYROLL_TASK_PATH+'/'+encodeURIComponent(task.caseId)+(task.stage==='adjustment'?'/revision/adjustment':'')}
          sx={{minHeight:{xs:44,sm:40}}}>案件を開く</AppButton>
      </Stack>
    </PageSection>)}</Stack>
  </PageBody></PageLayout>;
}
