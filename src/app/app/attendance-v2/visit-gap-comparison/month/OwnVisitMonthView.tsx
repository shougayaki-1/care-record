import { AppButton, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import { formatVerifiedSeconds as duration } from '@/features/attendance-v2/self-actuals/selfVerifiedActuals';
import { VisitAllowanceExamplePanel } from '@/features/attendance-v2/support-capacity/VisitAllowanceExamplePanel';
import { visitComparisonCoverage } from './visitComparisonCoverage';
import type { SelfAttendanceMonth } from '../../me/selfAttendanceMonth';
import { visitMonthPath, type VisitMonthDay, type parseVisitMonth } from './visitMonth';

const labels: Record<VisitMonthDay['state'], string> = {
  confirmed: '勤務を独立確認済み',
  nonwork: '非勤務を独立確認済み',
  pending: '独立確認待ち',
  returned: '差し戻し',
  stale: '出典が変更されました',
  recheck: '現在の確認版を再照合できません',
  incomplete: '提供記録または申告内容の確認が必要です',
  undeclared: '未申告',
  unavailable: '訪問勤務を確認できません',
  'not-ended': 'まだ終了していません',
};

function VisitDay({ row }: { row: VisitMonthDay }) {
  if (!('workSeconds' in row)) return null;
  const change = row.workSeconds !== null && row.previousConfirmedSeconds !== null
    ? row.workSeconds - row.previousConfirmedSeconds : null;
  return (
    <Stack component="li" spacing={0.75} sx={{ py: 1.5, borderTop: 1, borderColor: 'divider' }}>
      <Typography component="h3" variant="subtitle1">
        <time dateTime={row.date}>{row.date}</time>　{labels[row.state]}
      </Typography>
      {row.state === 'pending' && (
        <Typography>{row.workSeconds === null ? '非勤務を申告中です。' : '最新の申告　' + duration(row.workSeconds)}</Typography>
      )}
      {(row.state === 'confirmed' || row.state === 'nonwork') &&
        <Typography>確認済み実働　{duration(row.workSeconds)}</Typography>}
      {row.previousConfirmedSeconds !== null && (
        <Typography variant="body2" color="text.secondary">以前の確認版　{duration(row.previousConfirmedSeconds)}（小計には含みません）</Typography>
      )}
      {change !== null && (
        <Typography variant="body2">
          {row.state === 'pending' ? '訂正による増減（暫定）' : '訂正による増減（独立確認済み）'}　
          {change === 0 ? '実働時間の増減なし' : duration(Math.abs(change)) + (change > 0 ? '増加' : '減少')}
        </Typography>
      )}
      {row.visitSeconds !== null && (
        <Typography variant="body2">
          提供時間　{duration(row.visitSeconds)}
          {row.state === 'confirmed' && <>　提供時間帯以外の勤務　{duration(row.workSeconds - row.visitSeconds)}</>}
        </Typography>
      )}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
        <AppButton href={'/app/attendance-v2/me/visit-duty?date=' + row.date} variant="outlined"
          sx={{ minHeight: 44 }} aria-label={row.date + 'の訪問勤務の内容を確認'}>
          勤務内容を確認
        </AppButton>
        {row.visitSeconds !== null && (
          <AppButton href={'/app/attendance-v2/visit-gap-comparison?month=' + row.date.slice(0, 7) + '&date=' + row.date}
            variant="outlined" intent="secondary" sx={{ minHeight: 44 }} aria-label={row.date + 'の提供時間帯を照合'}>
            提供時間帯を照合
          </AppButton>
        )}
      </Stack>
    </Stack>
  );
}

export function OwnVisitMonthView({ month, result }: Readonly<{
  month: SelfAttendanceMonth; result: ReturnType<typeof parseVisitMonth>;
}>) {
  const confirmed = result?.confirmed;
  const provisional = result?.provisional;
  const compared = result?.compared;
  const coverage = result && visitComparisonCoverage(result.days);
  const groups = [
    { label: '申告や確認が必要な日', rows: result?.days.filter(r =>
      ['undeclared', 'incomplete', 'returned', 'stale', 'recheck'].includes(r.state)) },
    { label: '独立確認待ちの日', rows: result?.days.filter(r => r.state === 'pending') },
    { label: '独立確認済みの日', rows: result?.days.filter(r => r.state === 'confirmed' || r.state === 'nonwork') },
  ];
  const unavailable = result?.days.filter(r => r.state === 'unavailable') ?? [];
  const upcoming = result?.days.filter(r => r.state === 'not-ended') ?? [];
  return (
    <PageLayout>
      <InnerPageHeader title={month.label + 'の訪問勤務'} titleComponent="h1" />
      <PageBody maxWidth={760}>
        <Stack spacing={2}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <AppButton variant="outlined" href={visitMonthPath + '?month=' + month.month}>申告と確認結果を読み直す</AppButton>
            <AppButton variant="text" intent="secondary" href={'/app/attendance-v2/me/actuals?month=' + month.month}>
              同じ月の実働に戻る
            </AppButton>
          </Stack>
          {!result ? <Alert severity="warning">この月の訪問勤務を取得できません。時間や申告状況は未確認です。</Alert> : <>
            <SectionCard component="section" aria-label="訪問勤務の小計">
              <Stack spacing={1}>
                <Typography component="h2" variant="h6">訪問勤務の小計</Typography>
                <Typography>{confirmed ? '確認済み実働　' + duration(confirmed.seconds) + '（' + confirmed.days + '日）' :
                  '確認済みの実働はまだ集計できません。'}</Typography>
                {provisional && (
                  <Typography>確認済みと確認待ちの勤務を合わせた暫定値　{duration(provisional.seconds)}（{provisional.days}日）</Typography>
                )}
                {compared && <>
                  <Typography component="h3" variant="subtitle2">提供記録と勤務を照合できた{compared.days}日</Typography>
                  <Typography>重複を除いた提供時間　{duration(compared.visitSeconds)}</Typography>
                  <Typography>提供時間帯以外の確認済み勤務　{duration(compared.outsideSeconds)}</Typography>
                </>}
                {coverage && coverage.elapsed > 0 && (
                  <Box>
                    <Typography component="h3" variant="subtitle2">終了した{coverage.elapsed}日の照合状況</Typography>
                    <Typography variant="body2">
                      提供時間帯以外の勤務あり {coverage.outside.length}日・時間差なし {coverage.aligned}日・非勤務を確認 {coverage.nonwork}日・照合できない日 {coverage.unpaired}日
                    </Typography>
                    {coverage.outside.length > 0 && (
                      <Box component="details">
                        <Box component="summary" sx={{ py: 1, cursor: 'pointer', minHeight: 44 }}>
                          提供時間帯以外に勤務した日を見る
                        </Box>
                        <Stack component="ul" spacing={0.5} sx={{ m: 0, pl: 3 }}>
                          {coverage.outside.map(({ date, seconds }) => <li key={date}>
                            <AppButton variant="text" intent="secondary" href={'/app/attendance-v2/visit-gap-comparison?month=' + month.month + '&date=' + date}
                              sx={{ minHeight: 44 }}>{date}：{duration(seconds)}の内訳を見る</AppButton>
                          </li>)}
                        </Stack>
                      </Box>
                    )}
                  </Box>
                )}
                <Typography variant="body2" color="text.secondary">
                  申告を訂正した日は最新の版だけを使います。未確認の日や休憩を実働に足しません。暫定値には、確認待ちのうち全区間がそろい提供記録と照合できた勤務を含めます。月締めや請求・給与の確定は別の手続きです。
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  この月報には請求時間・利用者の支給枠・事業所負担の確定値はありません。
                </Typography>
                <VisitAllowanceExamplePanel key={month.month} />
              </Stack>
            </SectionCard>
            {groups.map(({ label, rows }) => rows && rows.length > 0 && (
              <SectionCard component="section" aria-label={label} key={label}>
                <Typography component="h2" variant="h6">{label}（{rows.length}日）</Typography>
                <Stack component="ul" sx={{ p: 0, mb: 0, listStyle: 'none' }}>
                  {rows.map(row => <VisitDay key={row.date} row={row} />)}
                </Stack>
              </SectionCard>
            ))}
            {unavailable.length > 0 && (
              <Box>
                <Typography component="h2" variant="subtitle1">訪問勤務を確認できない日</Typography>
                <Typography>{unavailable.map(r => Number(r.date.slice(8)) + '日').join('、')}</Typography>
                <Typography color="text.secondary" variant="body2">
                  出典や現在の権限・資料の状況により、表示できない場合があります。未申告や非勤務とは判断できません。
                </Typography>
              </Box>
            )}
            {upcoming.length > 0 && <Typography>{upcoming[0].date}以降はまだ終了していないため、照合の対象外です。</Typography>}
          </>}
        </Stack>
      </PageBody>
    </PageLayout>
  );
}
