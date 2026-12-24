import { AppButton, AppTextField, PageBody, PageHeader, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import { INITIAL_REVIEW_PATH } from './reviewPresentation';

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
          <Stack component="form" action={INITIAL_REVIEW_PATH} method="get" direction={{ xs: 'column', sm: 'row' }}
            spacing={1} alignItems={{ xs: 'stretch', sm: 'center' }}>
            <AppTextField type="date" label="勤務日（日本時間）" name="workDate" required size="small"
              defaultValue={selectedDate} slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: '1000-01-01', max: today } }} />
            <AppButton type="submit">対象日を表示</AppButton>
          </Stack>
          {view.state === 'held' && <Alert severity="info" role="status">
            この日の提出を安全に一覧にできないため、表示を保留しています。件数の一部だけを表示することはありません。
          </Alert>}
          {view.state === 'ready' && (view.cases.length > 0 ? (
            <Stack component="ul" spacing={1.5} sx={{ m: 0, p: 0, listStyle: 'none' }}>
              {view.cases.map(item => (
                <li key={item.caseId}>
                  <SectionCard>
                    <Stack spacing={1} direction={{ xs: 'column', sm: 'row' }}
                      sx={{ alignItems: { xs: 'stretch', sm: 'center' }, justifyContent: 'space-between' }}>
                      <Typography sx={{ overflowWrap: 'anywhere' }}>{item.workerLabel}</Typography>
                      <AppButton href={`${INITIAL_REVIEW_PATH}/${item.caseId}`} variant="outlined">審査を開く</AppButton>
                    </Stack>
                  </SectionCard>
                </li>
              ))}
            </Stack>
          ) : <Typography color="text.secondary" role="status">この日の担当範囲に表示できる提出はありません。</Typography>)}
          <Box><AppButton href="/app/attendance-v2" variant="text">勤怠V2へ戻る</AppButton></Box>
        </Stack>
      </PageBody>
    </PageLayout>
  );
}
