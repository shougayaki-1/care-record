import { PendingReviewPeriod } from './PendingReviewPeriod';
import { manualReviewTodayJst } from '../manualInitialReviewWeb';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppButton, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { pendingReviewPath, readPendingReviewWorkbench } from './pendingReviewWeb';
import { reviewContext } from './reviewContext';
import { INITIAL_REVIEW_PATH } from '../reviewPresentation';
import { isReviewKind, reviewListHref, reviewReturnQuery } from './reviewReturn';

export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function InitialPendingWorkbench({searchParams}:Readonly<{
  searchParams:Promise<{month?:string|string[];workDate?:string|string[];after?:string|string[];kind?:string|string[]}>;
}>){
  const {ports:pendingReviewPorts,closing}=await reviewContext(await searchParams);
  if(!isAttendanceV2RuntimePermitted())notFound();
  const {month,workDate,after,kind}=await searchParams;
  if (kind !== undefined && !isReviewKind(kind)) notFound();
  const state=await readPendingReviewWorkbench(pendingReviewPorts,{month,workDate,after});
  if(!state||!isAttendanceV2RuntimePermitted())notFound();
  const {query,found,valid}=state;
  const returnQuery=reviewReturnQuery(query,kind);
  const cases = found?.cases.filter(item => !kind || item.kind === kind);
  const labels = { initial: '初回提出', correction: '訂正' };
  return <PageLayout><InnerPageHeader title="本人提出・訂正の担当案件" titleComponent="h1" /><PageBody maxWidth="sm">
    <Stack spacing={2}>
      {found&&closing&&query.workDate===closing.day&&
        <AppButton href={closing.href} variant="outlined" sx={{minHeight:44}}>
          {closing.day} の確認元の月締めに戻る
        </AppButton>}
      <Typography>現在の専用権限で審査できる勤務を、初回提出と訂正に分けて確認します。承認・差戻しは各確認画面で行います。</Typography>
      <PendingReviewPeriod key={[query.month,query.workDate,query.after,kind].join('/')}
        month={query.month} workDate={query.workDate} kind={kind} today={manualReviewTodayJst()} action={pendingReviewPath}>
        {found && <Stack component="nav" aria-label="このページの案件種別" spacing={1}>
          <Typography component="h2" variant="subtitle1">このページの表示：{kind ? labels[kind] : 'すべて'}</Typography>
          <Typography variant="body2" color="text.secondary">
            件数はこのページの審査待ちのみです。ページを移動しても絞り込みは続きます。
          </Typography>
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
            {([undefined, 'initial', 'correction'] as const).map(option => {
              const count = option ? found.cases.filter(item => item.kind === option).length : found.cases.length;
              return <AppButton key={option ?? 'all'} href={reviewListHref(query, option)}
                aria-current={kind === option ? 'page' : undefined} variant={kind === option ? 'contained' : 'outlined'}
                sx={{ minHeight: 44 }}>
                {option ? labels[option] : 'すべて'}（{count}件）
              </AppButton>;
            })}
          </Stack>
        </Stack>}
        {cases?.some(item => item.kind === 'initial') && !query.workDate && (
          <AppButton variant="outlined" href={reviewListHref(query, kind, 'approval')}>
            このページの初回提出をまとめて確認
          </AppButton>
        )}
        {cases?.some(item => item.kind === 'correction') && (
          <AppButton variant="outlined" sx={{ minHeight: 44 }}
            href={reviewListHref(query, kind, 'correction-approval', closing)}>
            訂正をまとめて確認
          </AppButton>
        )}
        {cases?.length ? <Stack component="ul" spacing={1.5} sx={{m:0,p:0,listStyle:'none'}}>
          {cases.map(item=><li key={item.caseId}><SectionCard><Stack spacing={1}>
            <Typography component="h2" variant="subtitle1">{item.kind==='initial'?'初回提出の審査待ち':'訂正の審査待ち'}</Typography>
            <Typography>{item.workerLabel} / <time dateTime={item.workDate}>{item.workDate}</time></Typography>
            <AppButton href={INITIAL_REVIEW_PATH+'/'+item.caseId+(item.kind==='correction'?'/revision':'')+returnQuery}>
              {item.kind==='initial'?'本人提出を確認':'訂正申請を確認'}
            </AppButton>
          </Stack></SectionCard></li>)}
        </Stack> : <Alert severity="info" role="status">
          {found
            ? `このページには${kind ? labels[kind] + 'の' : ''}審査待ち案件がありません。${found.nextCaseId ? '続きのページを確認できます。' : ''}`
            : !valid ? '対象月に含まれる勤務日を指定してください。' : '担当案件を確認できません。勤務日で絞り込み、現在の権限と状態を確認してください。'}
        </Alert>}
        <Stack direction={{xs:'column',sm:'row'}} spacing={1}>
          {after!==undefined&&<AppButton href={reviewListHref({...query, after:undefined}, kind)} variant="text">最初のページへ</AppButton>}
          {found?.nextCaseId&&<AppButton href={reviewListHref({...query, after:found.nextCaseId}, kind)} variant="outlined">続きの担当案件を確認</AppButton>}
        </Stack>
        {found&&query.workDate&&<AppButton href={INITIAL_REVIEW_PATH+'?workDate='+query.workDate} variant="outlined">日別の提出履歴を確認</AppButton>}
      </PendingReviewPeriod>
      <AppButton href="/app/attendance-v2" variant="text">勤怠・給与に戻る</AppButton>
    </Stack>
  </PageBody></PageLayout>;
}
