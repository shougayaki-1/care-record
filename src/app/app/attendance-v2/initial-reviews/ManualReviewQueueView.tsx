import { ManualWorkDateResults } from '../ManualWorkDateResults';
import { AppButton, PageBody, PageHeader, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import { INITIAL_REVIEW_PATH } from './reviewPresentation';
import { dailyReviewQuery } from './dailyReviewReturn';
import { pendingReviewPath } from './workbench/pendingReviewWeb';

type ReviewCase = Readonly<{ caseId: string; workDate: string; workerLabel: string }>;
export type AuthorizedReviewQueueView = Readonly<{ state: 'choose' | 'held' }>
  | Readonly<{ state: 'ready'; cases: readonly ReviewCase[] }>;

export function ManualReviewQueueView({ selectedDate, today, view }: Readonly<{
  selectedDate: string; today: string; view: AuthorizedReviewQueueView;
}>) {
  return (
    <PageLayout>
      <PageBody maxWidth="sm">
        <PageHeader title="本人提出の審査" description="勤務日を指定して、担当範囲の本人提出を確認します。" />
        <Stack spacing={2}>
          <AppButton href={INITIAL_REVIEW_PATH + '/deadlines'} variant="outlined">確認期限と代替確認</AppButton>
          <ManualWorkDateResults selectedDate={selectedDate} action={INITIAL_REVIEW_PATH} mode="review" max={today}>
            {view.state !== 'choose' && <Typography variant="subtitle1">審査対象日：{selectedDate}（日本時間）</Typography>}
            {view.state === 'held' && <Alert severity="info" role="status">
              この日の提出を安全に一覧にできないため、表示を保留しています。件数の一部だけを表示することはありません。
            </Alert>}
            {view.state === 'ready' && view.cases.length > 1 && (
              <AppButton variant="outlined" href={INITIAL_REVIEW_PATH + '?workDate=' + selectedDate + '&preview=approve'}>
                初回提出の一括承認を確認
              </AppButton>
            )}
            {view.state === 'ready' && (view.cases.length > 0 ? (
              <Stack component="ul" spacing={1.5} sx={{ m: 0, p: 0, listStyle: 'none' }}>
                {view.cases.map(item => (
                  <li key={item.caseId}>
                    <SectionCard>
                      <Stack spacing={1} direction={{ xs: 'column', sm: 'row' }}
                        sx={{ alignItems: { xs: 'stretch', sm: 'center' }, justifyContent: 'space-between' }}>
                        <Typography sx={{ overflowWrap: 'anywhere' }}>{item.workerLabel}</Typography>
                        <AppButton href={`${INITIAL_REVIEW_PATH}/${item.caseId}${dailyReviewQuery(item.workDate)}`} variant="outlined">審査を開く</AppButton>
                      </Stack>
                    </SectionCard>
                  </li>
                ))}
              </Stack>
            ) : <Typography color="text.secondary" role="status">この日の担当範囲に表示できる提出はありません。</Typography>)}
            {view.state !== 'choose' && (
              <SectionCard component="section" aria-labelledby="daily-review-workbench">
                <Stack spacing={1.5}>
                  <Typography component="h2" variant="subtitle1" id="daily-review-workbench">この日の担当案件</Typography>
                  <Typography variant="body2" color="text.secondary">
                    初回提出と訂正の審査待ちを、現在の専用権限でページごとに確認します。
                    この日の表示が保留の場合も、次の画面で対象日と現在の権限を改めて確認します。
                  </Typography>
                  <AppButton variant="outlined" sx={{ minHeight: 44 }}
                    href={`${pendingReviewPath}?${new URLSearchParams({ month: selectedDate.slice(0, 7), workDate: selectedDate }).toString()}`}>
                    この日の審査待ち・訂正を確認
                  </AppButton>
                </Stack>
              </SectionCard>
            )}
          </ManualWorkDateResults>
          <Box><AppButton href="/app/attendance-v2" variant="text">勤怠・給与に戻る</AppButton></Box>
        </Stack>
      </PageBody>
    </PageLayout>
  );
}
