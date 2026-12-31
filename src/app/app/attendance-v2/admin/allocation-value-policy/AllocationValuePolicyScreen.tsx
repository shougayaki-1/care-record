'use client';
import {useActionState} from 'react';
import {AppButton,AppTextField,PageBody,PageHeader,PageLayout,PageSection} from '@/components/ui';
import {Alert,Box,Stack,Typography} from '@/components/ui/mui';
import type {PolicyCard,PolicyView,PolicyReply} from './allocationValueWeb';
const path='/app/attendance-v2/admin/allocation-value-policy';
const stages={propose:'根拠提案待ち',pending:'独立確認待ち',confirm:'独立確認の対象',confirmed:'根拠確認済み'};
const units={visit:'訪問1件',distance:'距離1km','actual-cost':'実費'};
function Summary({card}:Readonly<{card:PolicyCard}>){return <Stack spacing={0.5}>
 <Typography component="h2" variant="subtitle1">{card.workerLabel}：{stages[card.stage]}</Typography>
 <Typography>{card.itemLabel}（{card.kind==='expense'?'経費':'賃金・手当'}／{units[card.unit]}）</Typography>
 <Typography variant="body2">対象月：{card.periodFrom} から {card.periodUntil} の前日</Typography>
 <Typography variant="body2">単価根拠の受付照合番号：<Box component="code" sx={{overflowWrap:'anywhere',userSelect:'all'}}>{card.caseId}</Box></Typography>
 {card.replacesPrior&&<Typography variant="body2">旧版は保全し、この受付の現在性を別に確認します。</Typography>}
</Stack>;}
const explanation='保護済みの明示単価・法的分類・併給/充当規程を別担当者と確認します。本人の数量、領収書や給与総額・支払額はこの画面で確認・確定しません。';
export function AllocationValuePolicyList({tasks,nextCursor}:Readonly<{tasks:readonly PolicyCard[];nextCursor:string|null}>){
 return <PageLayout><PageBody maxWidth={820}><PageHeader title="変動項目の単価・実費規程" description="明示適用権限のある保護受付だけを表示します。"/>
 <Stack spacing={2}><Alert severity="info">{explanation}</Alert>
 {tasks.map(card=><PageSection component="section" key={card.caseId}><Stack spacing={1}><Summary card={card}/><AppButton href={path+'/'+card.caseId}>根拠を開く</AppButton></Stack></PageSection>)}
 {nextCursor&&<AppButton href={path+'?after='+nextCursor} variant="outlined">次の担当案件</AppButton>}
 <AppButton href={path} variant="text">最初の一覧</AppButton><AppButton href="/app/attendance-v2" variant="text">勤怠・給与に戻る</AppButton>
 </Stack></PageBody></PageLayout>;
}
type Action=(form:FormData)=>Promise<PolicyReply>;
export function AllocationValuePolicyScreen({view,action}:Readonly<{view:PolicyView;action?:Action}>){
 const [response,submit,pending]=useActionState<PolicyReply|null,FormData>(async(prev,form)=>prev??(action?await action(form).catch(()=>({status:'unknown'} as const)):{status:'held'}),null);
 return <PageLayout><PageBody maxWidth={820}><PageHeader title="変動項目の金額根拠の確認"/>
 <Stack spacing={2}><Alert severity="info">{explanation}</Alert><PageSection component="section"><Stack spacing={1.5}>
 {!response&&<><Summary card={view}/>
 <Typography>{view.method==='actual-cost-in-full'?'保護原本により、対象実費の全額を原精度のまま扱う規程':`${units[view.unit]}あたり ${view.unitYen} 円（確認対象の原精度）`}</Typography>
 <Typography variant="body2">{view.basisTreatment==='include'?'賃金・割増基礎に算入することを確認対象とします。法定額、月総額の算定は別工程です。':'経費として賃金・割増基礎とは分離します。'}</Typography>
 <Typography variant="body2">保護された単価原本・規程に記録された受付番号が完全に一致する場合だけ提案・独立確認してください。本人の申告値は表示しません。</Typography></>}
 {response?<><Alert severity={response.status==='held'||response.status==='unknown'?'warning':'success'} role="status">
 {response.status==='proposed'?'根拠の提案を記録しました。独立確認待ちです。':response.status==='confirmed'?'単価・実費規程の確認を記録しました。支払額は未確定です。':response.status==='held'?'処理は保留されました。受付資料・権限を確認してください。':'結果不明です。同じ操作を再送せず、最新状態を読み戻してください。'}
 </Alert><AppButton href={path+'/'+view.caseId} variant="outlined">この受付の最新状態を読み戻す</AppButton></>
 :action&&view.canAct?<Box component="form" action={submit} aria-busy={pending}><Stack spacing={1.5}>
 <AppTextField name="sourceReceipt" label="保護された単価原本の受付照合番号" required disabled={pending} slotProps={{htmlInput:{maxLength:36,autoComplete:'off'}}}/>
 <AppTextField name="password" label="現在のパスワード" type="password" required disabled={pending} autoComplete="current-password" slotProps={{htmlInput:{maxLength:1024}}}/>
 <AppButton type="submit" loading={pending}>{view.stage==='propose'?'原本照合して提案':'別人が原本照合して独立確認'}</AppButton>
 </Stack></Box>:<Typography variant="body2">閲覧専用または独立確認待ちです。</Typography>}
 </Stack></PageSection><AppButton href={path} variant="outlined">担当一覧へ戻る</AppButton></Stack></PageBody></PageLayout>;
}
