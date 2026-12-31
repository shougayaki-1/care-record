import { notFound } from 'next/navigation';
import { AppButton, DateTimeField, PageBody, PageHeader, PageLayout, PageSection } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import { readAttendanceV2OfficeSourceSelection } from '@/app/actions/attendanceV2OfficeSourceSelection';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { formatOfficeSettingTime, sourceNames, todayInJst } from './presentation';

export const dynamic = 'force-dynamic';

type Query = Readonly<{ organizationId?: string | string[]; officeId?: string | string[]; date?: string | string[] }>;
export default async function AttendanceV2FormalOfficeSettingsPage({ searchParams }: { searchParams: Promise<Query> }) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const { organizationId, officeId, date = todayInJst() } = await searchParams;
  const result = await readAttendanceV2OfficeSourceSelection({ organizationId, officeId, onDate: date });
  if (result.status === 'denied' || !isAttendanceV2RuntimePermitted()) notFound();
  const shown = result.status === 'configured' || result.status === 'unconfigured' ? result : null;
  return <PageLayout><PageBody maxWidth={760}>
    <PageHeader title="勤怠V2 正式事業所設定" description="勤務実績の出典を、選んだ適用日で確認できます。実績や給与はこの画面では確定しません。" />
    <Stack spacing={2}>
      {shown && <AppButton href="/app/attendance-v2/settings/rates" variant="outlined">基本時給の改定案を確認</AppButton>}
      {shown && <PageSection>
        <Box component="form" method="get" aria-label="正式設定を適用日で検索" sx={{ display: 'flex', gap: 2,
          flexDirection: { xs: 'column', sm: 'row' }, alignItems: { xs: 'stretch', sm: 'flex-start' } }}>
          <input type="hidden" name="organizationId" value={shown.organizationId} />
          <input type="hidden" name="officeId" value={shown.officeId} />
          <DateTimeField key={shown.onDate} kind="date" name="date" label="適用日（日本時間）" defaultValue={shown.onDate} required />
          <AppButton type="submit" sx={{ minHeight: 44 }}>表示する</AppButton>
        </Box>
      </PageSection>}
      {result.status === 'held' && <Alert severity="warning">この日の正式設定を確認できません。担当者に対象と設定版を確認してください。</Alert>}
      {result.status === 'unconfigured' && <Alert severity="info">この日に適用される正式な出典設定は未登録です。既存の比較値や勤務記録で補いません。</Alert>}
      {result.status === 'configured' && <>
        <PageSection component="section">
          <Typography component="h2" variant="h6">{result.officeLabel}</Typography>
          <Typography>出典：{sourceNames[result.sourceSelection]}</Typography>
          <Typography>適用期間：{result.from} から {result.until} の前日まで</Typography>
          <Typography>適用版：{result.selectionRevision}</Typography>
        </PageSection>
        <PageSection component="section">
          <Typography component="h2" variant="h6">指定日の変更履歴（最新25件まで）</Typography>
          <Box component="ol" sx={{ pl: 3 }}>
            {result.history.map(row => <Box component="li" key={row.revision} sx={{ mb: 1 }}>
              <Typography>版 {row.revision}：{sourceNames[row.sourceSelection]}（{row.from} から {row.until} の前日まで）</Typography>
              <Typography variant="body2">承認：{formatOfficeSettingTime(row.approvedAt)}／登録：{formatOfficeSettingTime(row.recordedAt)}（日本時間）</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>規程版参照：{row.ruleRevisionId}</Typography>
            </Box>)}
          </Box>
        </PageSection>
      </>}
    </Stack>
  </PageBody></PageLayout>;
}
