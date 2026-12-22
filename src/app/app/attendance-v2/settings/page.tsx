import { notFound } from 'next/navigation';
import { AppButton, DateTimeField, PageBody, PageHeader, PageLayout, PageSection } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readSettingComparisonPage } from './readSettingComparisonPage';

export const dynamic = 'force-dynamic';

export default async function AttendanceV2SettingComparisonPage(
  { searchParams }: { searchParams: Promise<{ date?: string | string[] }> },
) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const view = await readSettingComparisonPage((await searchParams).date);
  if (view.kind === 'hidden') notFound();

  return (
    <PageLayout>
      <PageBody maxWidth={760}>
        <PageHeader title="勤怠V2 設定照会" description="比較用の読み取り専用画面です。設定変更、正式計算、給与には反映しません。" />
        <Stack spacing={2}>
          <PageSection>
            <Box component="form" method="get" aria-label="適用日で検索"
              sx={{ display:'flex',gap:2,alignItems:{ xs:'stretch',sm:'flex-start' },flexDirection:{ xs:'column',sm:'row' } }}>
              <DateTimeField kind="date" label="適用日（日本時間）" name="date" defaultValue={view.date} required
                sx={{ '& .MuiInputBase-input':{ minHeight:{ xs:44,sm:40 },boxSizing:'border-box' } }}
                slotProps={{ htmlInput:{ min:'0001-01-01',max:'9999-12-31' } }} />
              <AppButton type="submit" sx={{ flexShrink:0,minHeight:{ xs:44,sm:40 } }}>表示する</AppButton>
            </Box>
          </PageSection>
          {view.kind === 'invalid-date' && <Alert severity="warning">有効な日付を選んでください。</Alert>}
          {view.kind === 'held' && <Alert severity="warning">表示対象を確定できませんでした。もう一度読み込んでください。</Alert>}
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
                        {source.layer}（{source.from} から{source.until ? ` ${source.until} の前日まで` : '。終了日なし'}）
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
