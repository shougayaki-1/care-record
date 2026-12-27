import { AppButton,PageBody,PageHeader,PageLayout,PageSection } from '@/components/ui';
import { Alert,Box,Stack,Typography } from '@/components/ui/mui';
import type { OrdinaryCalculationView } from '@/features/attendance-v2/ordinary-calculation/ordinaryCalculationWeb';

export const ORDINARY_CALCULATION_PATH='/app/attendance-v2/admin/ordinary-calculation';
type Card=Readonly<{caseId:string;workerLabel:string;periodStart:string;periodEndExclusive:string}>;
type Candidate=Extract<OrdinaryCalculationView,{status:'candidate'}>;
type Held=Extract<OrdinaryCalculationView,{status:'held'}>;
type Measure=Candidate['worked'];
type MeasureName='worked'|'daily'|'additionalWeekly'|'ordinaryOvertime'|'statutoryHoliday'|'night'|'overtimeNight'|'holidayNight'|'monthlyOver60';

const heldReasons={
  actual:'対象月の確認済み実働と明示された休憩区間を確認できません。',
  coverage:'対象期間と必要な境界週の実働・休業区分を網羅していることを確認できません。',
  external:'他の使用者での勤務が未確認、または勤務ありの場合の法的集計・帰属を確定できません。',
  rule:'対象の職員、雇用関係、期間に適用する確認済み通常勤務規則版を確定できません。',
  calendar:'対象期間の人間が確定した個人休日暦を確認できません。',
  schedule:'必要な勤務予定の確定版、または休日暦の確定時の勤務表との照合を確認できません。',
  boundary:'日・週または給与期間の境界をまたぐ配分について、確認済み根拠が不足しています。',
  period:'対象月または計算に必要な期間の一致を確認できません。',
  versions:'確認済みの実働・暦・規則・予定等の必要な版の一致を確認できません。',
} satisfies Record<Held['reason'],string>;
const names:Readonly<Record<MeasureName,string>>={
  worked:'確認済み実働',
  daily:'日次超過',
  additionalWeekly:'追加週次超過（日次超過と重複しない部分）',
  ordinaryOvertime:'通常の時間外候補（日次と追加週次の和集合）',
  statutoryHoliday:'法定休日勤務候補',
  night:'深夜勤務候補',
  overtimeNight:'時間外と深夜の重複候補',
  holidayNight:'法定休日と深夜の重複候補',
  monthlyOver60:'月60時間超の対象候補',
};
const time=new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',
  minute:'2-digit',second:'2-digit',hourCycle:'h23'});
function duration(seconds:number){
  const h=Math.floor(seconds/3600),m=Math.floor(seconds%3600/60),s=seconds%60;
  return `${h}時間${m}分${s}秒`;
}
const exact=new Intl.NumberFormat('ja-JP',{maximumFractionDigits:0});
function Period({from,until}:Readonly<{from:string;until:string}>){
  return <Typography variant="body2">対象期間（日本時間）：{from} から {until} の前日まで</Typography>;
}
function MeasureEvidence({kind,measure}:Readonly<{kind:MeasureName;measure:Measure}>){
  const title=names[kind];
  return <Box component="section" aria-label={title} sx={{minWidth:0,overflowWrap:'anywhere'}}>
    <Typography component="h3" variant="subtitle2">{title}</Typography>
    <Typography data-measure={kind}>{duration(measure.seconds)}（{exact.format(measure.seconds)} 秒）</Typography>
    {measure.intervals.length?<Box component="details" sx={{mt:0.5}}>
      <Box component="summary" sx={{cursor:'pointer'}}>対象区間を確認（日本時間）</Box>
      <Stack component="ul" spacing={0.5} sx={{pl:2.5,mt:0.5,mb:0}}>
        {measure.intervals.map(({startSecond,endSecond})=><Typography component="li" variant="body2" key={`${startSecond}-${endSecond}`}>
          <time dateTime={new Date(startSecond*1000).toISOString()}>{time.format(startSecond*1000)}</time>
          〜<time dateTime={new Date(endSecond*1000).toISOString()}>{time.format(endSecond*1000)}</time>
        </Typography>)}
      </Stack>
    </Box>:<Typography color="text.secondary" variant="body2">確認済みの範囲に該当する区間はありません。</Typography>}
  </Box>;
}
function OvertimeTimeline({view}:Readonly<{view:Candidate}>){
  const rows = (['daily','additionalWeekly'] as const)
    .flatMap(kind => view[kind].intervals.map(interval => ({kind,...interval})))
    .sort((a,b) => a.startSecond - b.startSecond);
  if (!rows.length) return null;

  return <Box component="details">
    <Box component="summary" sx={{cursor:'pointer',py:1.5}}>
      時間外の内訳を時刻順に確認（日本時間・{rows.length}区間）
    </Box>
    <Stack component="ol" spacing={1.5} sx={{pl:3,my:1}}>
      {rows.map(({kind,startSecond,endSecond}) =>
        <Box component="li" key={kind+'-'+startSecond+'-'+endSecond}>
          <Typography variant="subtitle2">
            {kind==='daily'?'日次超過':'追加週次超過'}（{duration(endSecond-startSecond)}）
          </Typography>
          <Typography variant="body2">
            <time dateTime={new Date(startSecond*1000).toISOString()}>{time.format(startSecond*1000)}</time>
            〜<time dateTime={new Date(endSecond*1000).toISOString()}>{time.format(endSecond*1000)}</time>
          </Typography>
        </Box>)}
    </Stack>
  </Box>;
}

export function OrdinaryCalculationList({cases}:Readonly<{cases:readonly Card[]}>){
  return <PageLayout><PageBody maxWidth={860}>
    <PageHeader title="通常勤務の算定候補" description="現在の専用閲覧権限に基づき、確認済み勤怠締め版の算定根拠を開きます。"/>
    <Stack spacing={2}>
      <Alert severity="info">正式算定に用いる根拠の確認用です。給与確定・支払ではなく、従来集計との匿名比較や仮条件による試算とも別の画面です。</Alert>
      {cases.length===0?<Alert severity="info">現在表示できる対象はありません。未確定の実働や設定を0時間とみなしません。</Alert>:cases.map(c=>
        <PageSection component="section" key={c.caseId}><Stack spacing={1.5}>
          <Typography component="h2" variant="subtitle1">{c.workerLabel}</Typography>
          <Period from={c.periodStart} until={c.periodEndExclusive}/>
          <AppButton href={ORDINARY_CALCULATION_PATH+'/'+c.caseId}>算定候補と根拠を確認する</AppButton>
        </Stack></PageSection>)}
      <AppButton href="/app/attendance-v2" variant="text">勤怠V2へ戻る</AppButton>
    </Stack>
  </PageBody></PageLayout>;
}
export function OrdinaryCalculationScreen({view}:Readonly<{view:OrdinaryCalculationView}>){
  return <PageLayout><PageBody maxWidth={860}>
    <PageHeader title="通常勤務の算定候補の根拠" description="確認済みの勤務区間、暦、規則版などを対象にした読み取り専用の候補です。"/>
    <Stack spacing={2}>
      <Alert severity="info">給与確定・支払は行いません。従来集計との比較や仮条件による試算は、正式算定の候補とは別です。</Alert>
      <Period from={view.periodStart} until={view.periodEndExclusive}/>
      {view.status==='held'?<PageSection component="section"><Stack spacing={1}>
        <Typography component="h2" variant="h6">算定を保留しています</Typography>
        <Alert severity="warning" role="status">{heldReasons[view.reason]}確認できない値を0時間として表示しません。</Alert>
        <Typography variant="body2">対象の担当者が正本の状態を確認してから、担当一覧から再確認してください。</Typography>
      </Stack></PageSection>:<>
        <PageSection component="section"><Stack spacing={2}>
          <Typography component="h2" variant="h6">確認済み実働と通常の時間外候補</Typography>
          <Typography variant="body2" color="text.secondary">日次超過と、日次超過を除いた追加週次超過を区別します。通常の時間外候補はこの二つを重複なく集計した範囲です。</Typography>
          <OvertimeTimeline view={view}/>
          {(['worked','daily','additionalWeekly','ordinaryOvertime'] as const).map(k=><MeasureEvidence key={k} kind={k} measure={view[k]}/>)}
        </Stack></PageSection>
        <PageSection component="section"><Stack spacing={2}>
          <Typography component="h2" variant="h6">休日・深夜・重複の候補</Typography>
          <Typography variant="body2" color="text.secondary">各候補が重なる区間を表示しています。区分の時間をすべて足すことはできません。</Typography>
          {(['statutoryHoliday','night','overtimeNight','holidayNight','monthlyOver60'] as const).map(k=><MeasureEvidence key={k} kind={k} measure={view[k]}/>)}
        </Stack></PageSection>
        <Alert severity="info">時間は元の秒単位で表示しています。支給項目・割増率の適用、金額の丸め、給与額の確定と出力は別の工程です。</Alert>
      </>}
      <AppButton href={ORDINARY_CALCULATION_PATH} variant="outlined">担当一覧へ戻る</AppButton>
    </Stack>
  </PageBody></PageLayout>;
}
