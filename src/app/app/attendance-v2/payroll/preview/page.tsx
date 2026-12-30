import { AppButton } from '@/components/ui/AppButton';
import { Stack, Typography } from '@/components/ui/mui';
import { PayrollCsvHeaderWorkspace } from '@/features/attendance-v2/payroll-export/PayrollCsvHeaderWorkspace';
import { SyntheticPayrollEvidencePanel } from '@/features/attendance-v2/payroll-evidence/SyntheticPayrollEvidencePanel';
import { PayrollTrialContent } from '@/features/attendance-v2/payroll-trial/PayrollTrialWorkspace';
import { PayrollTrialTargetPicker, payrollTrialPath } from '@/features/attendance-v2/payroll-trial/PayrollTrialTargetPicker';
import { SyntheticPayrollTrialExamples } from '@/features/attendance-v2/payroll-trial/SyntheticPayrollTrialExamples';
import { readPayrollTrialRouteContext, readPayrollTrialTargets } from '@/features/attendance-v2/payroll-trial/readPayrollTrialRouteContext';

export const dynamic = 'force-dynamic';

export default async function PayrollTrialPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const search = await searchParams;
  if (Object.keys(search).length === 0) {
    const options = await readPayrollTrialTargets();
    return options?.length ? <PayrollTrialTargetPicker options={options} />
      : <PayrollTrialContent view={{ state: 'unavailable' }} />;
  }

  const context = await readPayrollTrialRouteContext(search);
  // The selector is not a grant. This fresh, exact RLS read gates the page.
  // No business source is connected here; all admitted targets see one hold state.
  return (
    <Stack spacing={2}>
      <PayrollTrialContent view={{ state: context.state === 'admitted' ? 'held' : 'unavailable' }} />
      {context.state === 'admitted' && <>
        <Typography variant="body2">入力した対象月（日本時間）：{context.selectedInputMonth}</Typography>
        <AppButton href={payrollTrialPath} intent="secondary" sx={{ alignSelf: 'flex-start' }}>別の対象・月を選ぶ</AppButton>
        <SyntheticPayrollTrialExamples />
        <SyntheticPayrollEvidencePanel />
        <PayrollCsvHeaderWorkspace />
      </>}
    </Stack>
  );
}
