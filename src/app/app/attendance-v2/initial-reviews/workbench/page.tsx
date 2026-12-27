import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppButton, AppTextField, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { pendingReviewPath, readPendingReviewWorkbench } from './pendingReviewWeb';
import { reviewContext } from './reviewContext';
import { INITIAL_REVIEW_PATH } from '../reviewPresentation';
import { reviewReturnQuery } from './reviewReturn';

export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function InitialPendingWorkbench({searchParams}:Readonly<{
  searchParams:Promise<{month?:string|string[];workDate?:string|string[];after?:string|string[]}>;
}>){
  const {ports:pendingReviewPorts,closing}=await reviewContext(await searchParams);
  if(!isAttendanceV2RuntimePermitted())notFound();
  const {month,workDate,after}=await searchParams;
  const state=await readPendingReviewWorkbench(pendingReviewPorts,{month,workDate,after});
  if(!state||!isAttendanceV2RuntimePermitted())notFound();
  const {query,found,valid}=state;
  const href=pendingReviewPath+'?month='+query.month+(query.workDate?'&workDate='+query.workDate:'');
  const returnQuery=reviewReturnQuery(query);
  return <PageLayout><InnerPageHeader title="本人提出・訂正の担当案件" titleComponent="h1" /><PageBody maxWidth="sm">
    <Stack spacing={2}>
      {found&&closing&&query.workDate===closing.day&&
        <AppButton href={closing.href} variant="outlined" sx={{minHeight:44}}>
          {closing.day} の確認元の月締めに戻る
        </AppButton>}
      <Typography>現在の専用権限で審査できる勤務を、初回提出と訂正に分けて確認します。承認・差戻しは各確認画面で行います。</Typography>
      <Stack component="form" action={pendingReviewPath} method="get" spacing={1.5}>
        <AppTextField name="month" type="month" label="対象月（日本時間）" required defaultValue={query.month}
          slotProps={{inputLabel:{shrink:true}}} />
        <AppTextField name="workDate" type="date" label="勤務日で絞り込む（任意）" defaultValue={query.workDate??''}
          slotProps={{inputLabel:{shrink:true}}} />
        <AppButton type="submit">担当案件を確認</AppButton>
      </Stack>
      {found?.cases.length ? <Stack component="ul" spacing={1.5} sx={{m:0,p:0,listStyle:'none'}}>
        {found.cases.map(item=><li key={item.caseId}><SectionCard><Stack spacing={1}>
          <Typography component="h2" variant="subtitle1">{item.kind==='initial'?'初回提出の審査待ち':'訂正の審査待ち'}</Typography>
          <Typography>{item.workerLabel} / <time dateTime={item.workDate}>{item.workDate}</time></Typography>
          <AppButton href={INITIAL_REVIEW_PATH+'/'+item.caseId+(item.kind==='correction'?'/revision':'')+returnQuery}>
            {item.kind==='initial'?'本人提出を確認':'訂正申請を確認'}
          </AppButton>
        </Stack></SectionCard></li>)}
      </Stack> : <Alert severity="info" role="status">
        {found?.nextCaseId?'このページには現在審査できる案件がありません。続きを確認できます。'
          :found?'現在審査できる担当案件はありません。'
          :!valid?'対象月に含まれる勤務日を指定してください。': '担当案件を確認できません。勤務日で絞り込み、現在の権限と状態を確認してください。'}
      </Alert>}
      <Stack direction={{xs:'column',sm:'row'}} spacing={1}>
        {after!==undefined&&<AppButton href={href} variant="text">最初のページへ</AppButton>}
        {found?.nextCaseId&&<AppButton href={href+'&after='+encodeURIComponent(found.nextCaseId)} variant="outlined">続きの担当案件を確認</AppButton>}
      </Stack>
      {found&&query.workDate&&<AppButton href={INITIAL_REVIEW_PATH+'?workDate='+query.workDate} variant="outlined">日別の提出履歴を確認</AppButton>}
      <AppButton href="/app/attendance-v2" variant="text">勤怠V2へ戻る</AppButton>
    </Stack>
  </PageBody></PageLayout>;
}
