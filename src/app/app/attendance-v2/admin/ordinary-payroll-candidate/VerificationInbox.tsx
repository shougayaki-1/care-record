import { AppButton, PageBody, PageHeader, PageLayout, PageSection } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import type { DirectoryQuery, VerificationInbox, VerificationSource } from '@/features/attendance-v2/ordinary-payroll-candidate/payrollVerificationInbox';
import { ORDINARY_PAYROLL_CANDIDATE_PATH as path, directorySearch } from './candidateNavigation';

const names = { internal: '内部算定', external: '外部算定' };
const steps = {
  review: '根拠の独立確認', finalize: '検証結果の確定', release: '発行の承認', issue: '検証結果の発行', retrieve: '検証結果の取得',
};
const kinds = { initial: '初回', replacement: '未発行分の置き換え', adjustment: '発行済み分の差額', external: '外部結果の照合' };

export function VerificationLinks({ query }: Readonly<{ query: DirectoryQuery }>) {
  return <Stack component="nav" aria-label="検証の担当を探す" spacing={1}>
    <Typography variant="body2">締め済みの候補から、自分が担当する検証手続きを算定元ごとに確認できます。</Typography>
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
      {(['internal', 'external'] as const).map(source =>
        <AppButton key={source} href={path + directorySearch({ ...query, verification: source })} variant="outlined" intent="secondary">
          {names[source]}の担当
        </AppButton>)}
    </Stack>
  </Stack>;
}

type Props = Readonly<{
  inbox: Omit<VerificationInbox, 'tasks'> & {
    tasks: readonly (VerificationInbox['tasks'][number] & { reference: string })[];
  };
  query: DirectoryQuery & { verification: VerificationSource };
}>;

export function VerificationInboxScreen({ inbox, query }: Props) {
  const { verification } = query;
  const { tasks, previousCaseId, nextCaseId } = inbox;
  return <PageLayout><PageBody maxWidth={860}>
    <PageHeader title={names[verification] + 'の検証担当'} description="この範囲で現在確認できる自分の手続きです。詳細を開くと、最新の締め版と算定根拠を照合します。"/>
    <Stack spacing={2}>
      {query.unavailable && <Alert severity="warning">担当手続きを開けませんでした。算定元を変えずに一覧を読み直しました。担当や期限、最新の算定根拠を確認してください。</Alert>}
      <Alert severity="info">検証専用です。給与の支払や外部送信は行いません。候補を順に調べるため、担当の表示がない範囲もあります。表示が消えても完了とは限りません。</Alert>
      {!tasks.length && <Typography role="status">この範囲で表示できる担当手続きはありません。</Typography>}
      {tasks.map(t => {
        const { reference } = t;
        const state = t.progress === 'completed' ? '担当分は完了'
          : t.progress === 'waiting' ? '前の手続きの完了待ち'
            : t.stage === 'retrieve' ? '取得時に再照合' : '対応待ち';
        return <PageSection key={t.caseId} component="section" tabIndex={-1} id={'task-' + reference}>
          <Stack spacing={1}>
            <Typography component="h2" variant="subtitle1" sx={{ overflowWrap: 'anywhere' }}>{t.workerLabel}</Typography>
            <Typography variant="body2">{t.periodStart} から {t.periodEndExclusive} の前日まで（日本時間）</Typography>
            <Typography variant="body2">対象の照合番号 {reference}</Typography>
            <Typography>{kinds[t.kind]} ／ {steps[t.stage]}（{state}）</Typography>
            <AppButton href={path + '/' + t.caseId + directorySearch(query)}
              variant={t.progress === 'pending' ? 'contained' : 'outlined'}
              aria-label={'担当の詳細へ ' + reference + ' ' + steps[t.stage]}>担当の詳細へ</AppButton>
          </Stack>
        </PageSection>;
      })}
      <Stack component="nav" aria-label="検証対象の移動" spacing={1}>
        {previousCaseId && <AppButton href={path + directorySearch({ verification, before: previousCaseId })} variant="outlined" intent="secondary">前の候補へ</AppButton>}
        {nextCaseId && <AppButton href={path + directorySearch({ verification, after: nextCaseId })} variant="outlined" intent="secondary">次の候補へ</AppButton>}
        <AppButton href={path + directorySearch(query)} variant="outlined" intent="secondary">一覧を読み直す</AppButton>
        <AppButton href={path + directorySearch({ after: query.after, before: query.before })} variant="text" intent="secondary">支給額候補へ戻る</AppButton>
      </Stack>
    </Stack>
  </PageBody></PageLayout>;
}
