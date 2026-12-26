import {AppButton,PageBody,PageHeader,PageLayout,PageSection} from '@/components/ui';
import {Alert,Stack,Typography} from '@/components/ui/mui';
import type {AllocationValueLineView,ClaimCard} from '../allocation-value-policy/allocationValueWeb';
import {ORDINARY_PAYROLL_CANDIDATE_PATH,exactYenText} from './OrdinaryPayrollCandidateScreen';
const units={visit:'件',distance:'km','actual-cost':'円'};
const reason={
 'source-version':'確認済み勤怠締めの実働出典と現在の根拠が一致しません。',
 'source-selection':'現在の内部算定元が確認されていません。',
 policy:'対象項目の変動単価・実費規程の独立確認済み現在版を確認できません。',
};
const notice='確認済み原本1件の金額候補です。月全体の原本の網羅、給与の総額、法定額の充足、正式給与・支払は確定していません。ここでの項目額を既存給与候補へ足してはいけません。';
function path(closeCaseId:string){return ORDINARY_PAYROLL_CANDIDATE_PATH+'/'+closeCaseId+'/allocation-values';}
export function AllocationValueClaimList({closeCaseId,periodFrom,periodUntil,tasks,nextCursor,currentCursor=null}:Readonly<{
 closeCaseId:string;periodFrom:string;periodUntil:string;tasks:readonly ClaimCard[];nextCursor:string|null;currentCursor?:string|null;
}>){
 return <PageLayout><PageBody maxWidth={820}><PageHeader title="確認済み変動項目の個別候補" description="現在の専用権限と保護された変動項目の閲覧適用範囲が一致する案件のみを表示します。"/>
 <Stack spacing={2}><Alert severity="info">{notice}</Alert><Typography variant="body2">対象月：{periodFrom} から {periodUntil} の前日</Typography>
 {tasks.map(t=><PageSection component="section" key={t.claimId}><Stack spacing={1}>
 <Typography component="h2" variant="subtitle1">{t.workDate}：{t.itemLabel}（{t.kind==='expense'?'経費':'賃金・手当'}）</Typography>
 <Typography variant="body2">受付照合番号：{t.claimId}</Typography>
 <AppButton href={path(closeCaseId)+'/'+t.claimId+(currentCursor?'?returnAfter='+encodeURIComponent(currentCursor):'')}>個別の金額候補と根拠を確認</AppButton>
 </Stack></PageSection>)}
 {nextCursor&&<AppButton href={path(closeCaseId)+'?after='+nextCursor} variant="outlined">次の担当案件</AppButton>}
 <AppButton href={path(closeCaseId)} variant="text">最初の一覧</AppButton><AppButton href={ORDINARY_PAYROLL_CANDIDATE_PATH+'/'+closeCaseId} variant="outlined">通常勤務候補へ戻る</AppButton>
 </Stack></PageBody></PageLayout>;
}
export function AllocationValueLineScreen({view,returnAfter=null}:Readonly<{view:AllocationValueLineView;returnAfter?:string|null}>){
 return <PageLayout><PageBody maxWidth={820}><PageHeader title="変動項目の原本1件の金額候補"/>
 <Stack spacing={2}><Alert severity="info">{notice}</Alert><PageSection component="section"><Stack spacing={1.5}>
 <Typography component="h2" variant="h6">{view.itemLabel}（{view.kind==='expense'?'経費':'賃金・手当'}）</Typography>
 <Typography variant="body2">対象日：{view.workDate}／対象月：{view.periodFrom} から {view.periodUntil} の前日</Typography>
 {view.status==='held'?<Alert severity="warning" role="status">{reason[view.reason]}未算定を0円として扱いません。</Alert>:<>
 <Typography>確認済み数量・実費：{view.operand} {units[view.unit]}（原精度）</Typography>
 <Typography>{view.method==='actual-cost-in-full'?'独立確認済み規程：実費全額を原精度のまま扱う':`独立確認済み単価：${view.unitYen} 円 / ${units[view.unit]}（原精度）`}</Typography>
 <Typography component="h3" variant="subtitle1">個別の金額候補：{exactYenText(view.amount)}</Typography>
 <Alert severity="info">{view.basisTreatment==='include'?'賃金・割増基礎への算入を確認された項目です。割増基礎額への計算接続・月全体の割増・総額は未算定です。':'経費の候補です。賃金と混ぜません。経費精算・正式支払は行っていません。'}</Alert>
 </>}
 </Stack></PageSection><AppButton href={path(view.closeCaseId)+(returnAfter?'?after='+encodeURIComponent(returnAfter):'')} variant="outlined">個別候補一覧に戻る</AppButton></Stack></PageBody></PageLayout>;
}
