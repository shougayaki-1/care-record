import { notFound } from 'next/navigation';
import { AppButton, DateTimeField, PageBody, PageHeader, PageLayout, PageSection } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { isAttendanceCivilDate } from '@/features/attendance-v2/settings-resolution/resolveAttendanceSetting';
import { readSettingComparisonPage } from './readSettingComparisonPage';

export const dynamic = 'force-dynamic';

const pathname = '/app/attendance-v2/settings';

function adjacentDate(date: string, offset: -1 | 1): string | null {
  const civilDay = new Date(`${date}T00:00:00.000Z`);
  civilDay.setUTCDate(civilDay.getUTCDate() + offset);
  const next = civilDay.toISOString().slice(0, 10);
  return isAttendanceCivilDate(next) ? next : null;
}

export default async function AttendanceV2SettingComparisonPage(
  props: { searchParams: Promise<{ date?: string | string[] }> },
) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const view = await readSettingComparisonPage((await props.searchParams).date);
  if (view.kind === 'hidden') notFound();
  const before = adjacentDate(view.date, -1);
  const after = adjacentDate(view.date, 1);
  const visible = view.kind === 'ready' ? view.rows.filter(row=>!row.held).length : 0;
  const noApplicableValue = view.kind === 'ready' ? view.rows.filter(row=>row.noApplicableValue).length : 0;

  return (
    <PageLayout>
      <PageBody maxWidth={760}>
        <PageHeader title="勤怠V2 設定照会" description="比較用の読み取り専用画面です。設定変更、正式計算、給与には反映しません。" />
        <Stack spacing={2}>
          <PageSection>
            <Box component="form" method="get" aria-label="適用日で検索"
              sx={{ display:'flex',gap:2,alignItems:{ xs:'stretch',sm:'flex-start' },flexDirection:{ xs:'column',sm:'row' } }}>
              <DateTimeField key={view.date} kind="date" label="適用日（日本時間）" name="date" defaultValue={view.date} required
                sx={{ '& .MuiInputBase-input':{ minHeight:{ xs:44,sm:40 },boxSizing:'border-box' } }}
                slotProps={{ htmlInput:{ min:'0001-01-01',max:'9999-12-31' } }} />
              <AppButton type="submit" sx={{ flexShrink:0,minHeight:{ xs:44,sm:40 } }}>表示する</AppButton>
            </Box>
            <Stack component="nav" aria-label="適用日を移動" direction="row" spacing={1} mt={1}
              useFlexGap sx={{ flexWrap:'wrap' }}>
              {before && <AppButton variant="text" href={`${pathname}?date=${before}`} sx={{ minHeight:{ xs:44,sm:40 } }}>前日</AppButton>}
              <AppButton variant="text" href={pathname} sx={{ minHeight:{ xs:44,sm:40 } }}>今日</AppButton>
              {after && <AppButton variant="text" href={`${pathname}?date=${after}`} sx={{ minHeight:{ xs:44,sm:40 } }}>翌日</AppButton>}
            </Stack>
          </PageSection>
          {view.kind === 'invalid-date' && <Alert severity="warning">有効な日付を選んでください。</Alert>}
          {view.kind === 'held' && <Alert severity="warning">表示対象を確定できませんでした。もう一度読み込んでください。</Alert>}
          {view.kind === 'ready' && (
            <Typography variant="body2" role="status">
              適用日：<time dateTime={view.date}>{view.date}</time>。値を表示：{visible}件／比較値なし：{noApplicableValue}件／保留：{view.rows.length-visible-noApplicableValue}件
            </Typography>
          )}
          {view.kind === 'ready' && noApplicableValue > 0 && (
            <Alert severity="info">
              比較値がない項目は、担当者に適用日と比較用の設定を確認してください。この照会では正式な設定の有無は判断できません。
            </Alert>
          )}
          {view.kind === 'ready' && view.rows.map(row => (
            <PageSection key={`${row.axisLabel}:${row.key}`} component="section">
              <Typography component="h2" variant="subtitle1" sx={{ overflowWrap:'anywhere' }}>{row.key}</Typography>
              <Typography color="text.secondary" variant="body2">適用軸：{row.axisLabel}</Typography>
              {row.held ? <Typography component="p" mt={1}>{row.held}</Typography> : (
                <>
                  <Typography fontWeight="bold" mt={1}>比較値：{row.value}</Typography>
                  <Box component="ul" sx={{ pl:3 }}>
                    {row.source?.map(source => (
                      <Typography component="li" variant="body2" key={`${source.layer}:${source.from}:${source.until}`}>
                        {source.layer}（<time dateTime={source.from}>{source.from}</time> から
                        {source.until ? <> <time dateTime={source.until}>{source.until}</time> の前日まで</> : '。終了日なし'}）
                      </Typography>
                    ))}
                  </Box>
                </>
              )}
            </PageSection>
          ))}
        </Stack>
      </PageBody>
    </PageLayout>
  );
}
