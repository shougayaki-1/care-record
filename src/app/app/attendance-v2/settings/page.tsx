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

function latestStartAndNextEnd(
  origins: readonly { from: string; until: string | null }[],
): { beforeStart: string | null; nextEnd: string | null } {
  // All these periods have already been checked to contain the chosen date.
  // The nearest boundaries are destinations for fresh reads, not proofs of a change.
  const sortedStarts = origins.map(origin => origin.from).toSorted();
  const nearestStart = sortedStarts.at(-1);
  const ends = origins.flatMap(origin => origin.until ? [origin.until] : []).toSorted();
  return { beforeStart: nearestStart ? adjacentDate(nearestStart, -1) : null, nextEnd: ends[0] ?? null };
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
            <>
              <Typography variant="body2" role="status">
                適用日：<time dateTime={view.date}>{view.date}</time>。値を表示：{visible}件／比較値なし：{noApplicableValue}件／保留：{view.rows.length-visible-noApplicableValue}件
              </Typography>
              <Box component="details" sx={{ fontSize:'body2.fontSize' }}>
                <Box component="summary" sx={{ cursor:'pointer' }}>比較結果の見方</Box>
                <Typography variant="body2" color="text.secondary" mt={1}>
                  設定は項目の適用階層に応じ、法人共通・事業所・グループ・職員へ継承されます。表示元は、この日の比較で確認できた適用元です。
                  0と無効は設定値、比較値なしはこの日の比較で適用値がない状態です。保留は未確認・競合・表示対象外などを意味し、値の有無は判断できません。
                  適用元の直近の開始前日・終了日に移動できます。他の日付は現在確認できる範囲で再照会し、同じ値が続く場合もあります。過去の正式な設定版や規程の改定履歴を照会するものではありません。
                </Typography>
              </Box>
            </>
          )}
          {view.kind === 'ready' && noApplicableValue > 0 && (
            <Alert severity="info">
              比較値がない項目は、担当者に適用日と比較用の設定を確認してください。この照会では正式な設定の有無は判断できません。
            </Alert>
          )}
          {view.kind === 'ready' && view.rows.map(row => {
            const { beforeStart, nextEnd } = latestStartAndNextEnd(row.source ?? []);
            return <PageSection key={`${row.axisLabel}:${row.key}`} component="section">
              <Typography component="h2" variant="subtitle1" sx={{ overflowWrap:'anywhere' }}>{row.key}</Typography>
              <Typography color="text.secondary" variant="body2">適用軸：{row.axisLabel}</Typography>
              {row.held ? <Typography component="p" mt={1}>{row.held}</Typography> : (
                <>
                  <Typography fontWeight="bold" mt={1}>比較値：{row.value}</Typography>
                  {!!row.source?.length && (
                    <>
                      <Typography variant="body2" mt={1}>適用元と有効期間</Typography>
                      <Box component="ul" sx={{ pl:3,my:1 }}>
                        {row.source.map(source => (
                          <Typography component="li" variant="body2" key={`${source.layer}:${source.from}:${source.until}`}>
                            {source.layer}（<time dateTime={source.from}>{source.from}</time> から
                            {source.until ? <> <time dateTime={source.until}>{source.until}</time> の前日まで</> : '。終了日なし'}）
                          </Typography>
                        ))}
                      </Box>
                      {(beforeStart || nextEnd) && (
                        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap:'wrap' }}>
                          {beforeStart && <AppButton variant="text" intent="secondary"
                            aria-label={`${row.key}・${row.axisLabel}：直近の開始前日 ${beforeStart} を照会`}
                            href={`${pathname}?date=${beforeStart}`} sx={{ minHeight:{ xs:44,sm:40 } }}>開始前日 {beforeStart}</AppButton>}
                          {nextEnd && <AppButton variant="text" intent="secondary"
                            aria-label={`${row.key}・${row.axisLabel}：直近の適用終了日 ${nextEnd} を照会`}
                            href={`${pathname}?date=${nextEnd}`} sx={{ minHeight:{ xs:44,sm:40 } }}>終了日 {nextEnd}</AppButton>}
                        </Stack>
                      )}
                    </>
                  )}
                </>
              )}
            </PageSection>;
          })}
        </Stack>
      </PageBody>
    </PageLayout>
  );
}
