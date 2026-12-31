import { AppButton, PageBody, PageHeader, PageLayout, PageSection } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import type { DirectoryQuery } from '@/features/attendance-v2/ordinary-payroll-candidate/payrollVerificationInbox';
import type { PayrollPeriodDirectory, PeriodRow } from '@/features/attendance-v2/ordinary-payroll-candidate/payrollPeriodDirectory';
import { directorySearch, ORDINARY_PAYROLL_CANDIDATE_PATH as path } from './candidateNavigation';
import { heldReasons, payrollCaseReference } from './OrdinaryPayrollCandidateScreen';

const stageNames = {
  prepare: '明細の作成', review: '算定根拠の確認', finalize: '総支給額の確定',
  release: '公開・発行の承認', issue: 'CSVの発行', retrieve: '発行済みCSVの取得',
};
const progressNames = { pending: '対応待ち', waiting: '前の操作待ち', completed: '担当分完了' };
const reviewAreas = {
  source: '給与契約・正式算定元', master: '給与項目マスター', value: '単価・金額根拠',
  actual: '勤怠実績・締め', rule: '勤務規則・算定条件', scope: '雇用契約・閲覧権限',
  boundary: '日・週・給与期間の境界', rounding: '端数処理の規程',
  basis: '支給項目の算定基礎', credit: '法定割増への充当', eligibility: '手当・割増の適用条件',
  overlap: '割増・手当の併給条件', versions: '算定根拠の現在版',
};
const label = {
  calculated: '単一時給の計算根拠を取得済み（給与確定を示しません）',
  comparison: '外部算定元との内部比較（正式給与額ではありません）',
  shortfall: '単一時給の候補に法定必要額への不足があり、確認が必要です。',
  fractional: '単一時給の候補に円未満端数があり、整数円確定の確認が必要です。',
  unavailable: '現在の算定根拠を表示できません。詳細から読み直してください。',
};

function groupRows(rows: readonly PeriodRow[]) {
  const grouped = new Map<string, PeriodRow[]>();
  for (const row of rows) {
    const key = row.statement ? row.statement.start + ' から ' + row.statement.end + ' の前日まで' : '給与期間未確認';
    const group = grouped.get(key) ?? [];
    group.push(row);
    grouped.set(key, group);
  }
  return Array.from(grouped);
}

export function PayrollPeriodDirectoryScreen({ directory, query }: {
  directory: PayrollPeriodDirectory; query: DirectoryQuery;
}) {
  const { previousCaseId, nextCaseId, rows } = directory;
  const search = directorySearch({ periods: '1' });
  return <PageLayout><PageBody maxWidth={860}>
    <PageHeader title="給与期間と保留状況" description="現在確認できる給与候補を4件ずつ表示します。給与期間は明細情報で確認できた実際の契約期間です。"/>
    <Stack spacing={2}>
      <Alert severity="info">給与期間未確認や個別保留は給与が0円であることを意味しません。ここでは確定・公開・支払を実行せず、詳細の現在の操作に進みます。</Alert>
      {groupRows(rows).map(([period, members]) => <PageSection key={period} component="section">
        <Stack spacing={2}>
          <Typography component="h2" variant="h6">{period === '給与期間未確認' ? period : '給与期間：' + period + '（日本時間）'}</Typography>
          {members.map(row => {
            const ref = payrollCaseReference(row.caseId);
            const detail = path + '/' + row.caseId;
            const evidence = row.evidence;
            return <Box key={row.caseId} component="section" tabIndex={-1} id={'candidate-' + ref}>
              <Stack spacing={1}>
                <Typography component="h3" variant="subtitle1" sx={{ overflowWrap: 'anywhere' }}>{row.workerLabel}</Typography>
                <Typography variant="body2">対象の照合番号 {ref}</Typography>
                <Typography variant="body2">勤怠算定の対象期間：{row.periodStart} から {row.periodEndExclusive} の前日まで</Typography>
                {evidence.kind === 'held'
                  ? <Alert severity="warning">単一時給の候補を保留：{heldReasons[evidence.reason]} 確認する箇所：{reviewAreas[evidence.reason]}</Alert>
                  : <Typography variant="body2">{label[evidence.kind]}</Typography>}
                {row.statement && <Typography variant="body2">現在の担当操作：{stageNames[row.statement.stage]}（{progressNames[row.statement.progress]}）</Typography>}
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                  <AppButton href={detail + search} variant="outlined" aria-label={'候補と根拠を確認 ' + ref}>候補と根拠を確認</AppButton>
                  {row.statement && <AppButton href={detail + '/statement' + search} aria-label={'給与明細 ' + ref}>給与明細へ</AppButton>}
                </Stack>
              </Stack>
            </Box>;
          })}
        </Stack>
      </PageSection>)}
      <Stack component="nav" aria-label="給与期間一覧のページ移動" spacing={1}>
        {previousCaseId && <AppButton href={path + directorySearch({ periods: '1', before: previousCaseId })} variant="outlined">前の候補</AppButton>}
        {nextCaseId && <AppButton href={path + directorySearch({ periods: '1', after: nextCaseId })} variant="outlined">次の候補</AppButton>}
        <AppButton href={path + directorySearch(query)} variant="outlined">一覧を読み直す</AppButton>
        <AppButton href={path} variant="text">支給額候補に戻る</AppButton>
      </Stack>
    </Stack>
  </PageBody></PageLayout>;
}
