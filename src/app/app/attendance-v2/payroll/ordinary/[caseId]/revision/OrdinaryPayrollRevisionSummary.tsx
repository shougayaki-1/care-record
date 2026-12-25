import { SectionCard } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import type { OrdinaryPayrollRevisionView } from '@/features/attendance-v2/ordinary-payroll/ordinaryPayrollRevisionWeb';

const jp = new Intl.NumberFormat('ja-JP');
const signed = new Intl.NumberFormat('ja-JP', { signDisplay:'exceptZero' });

export function OrdinaryPayrollRevisionSummary({view}:Readonly<{view:OrdinaryPayrollRevisionView}>) {
  return <SectionCard>
    <Stack spacing={1.5}>
      <Typography component="h2" variant="h6">締め直し後の給与差額</Typography>
      <Alert severity="info">この差額は検証用です。旧版は保存されます。発行済みは支給済みを意味せず、支給や相殺は行いません。</Alert>
      <Typography variant="body2">{view.status==='finalized'?'改定版を確定済み':'改定版は未確定'} · 訂正日 {view.correctedWorkDate}（日本時間）</Typography>
      <Box component="dl" sx={{display:'grid',gridTemplateColumns:{xs:'1fr',sm:'auto minmax(0,1fr)'},columnGap:2,rowGap:1,m:0,'& dd':{m:0,overflowWrap:'anywhere'}}}>
        <Typography component="dt">旧確定版の控除前総支給</Typography><Typography component="dd">{jp.format(view.priorGrossYen)} 円</Typography>
        <Typography component="dt">改定版の控除前総支給</Typography><Typography component="dd">{jp.format(view.grossYen)} 円</Typography>
        <Typography component="dt">差額（改定版 − 旧版）</Typography><Typography component="dd">{signed.format(view.grossYenDifference)} 円</Typography>
        <Typography component="dt">確定実働の差</Typography><Typography component="dd">{signed.format(view.workedSecondsDifference)} 秒</Typography>
        <Typography component="dt">勤怠締め版</Typography><Typography component="dd">{view.priorCloseVersion} → {view.attendanceCloseVersion}</Typography>
      </Box>
    </Stack>
  </SectionCard>;
}
