import 'server-only';

import { AppButton } from '@/components/ui/AppButton';
import { AppTextField, DateTimeField } from '@/components/ui/Fields';
import { SectionCard } from '@/components/ui/Layout';
import { Stack, Typography } from '@/components/ui/mui';
import type { PayrollTrialTargetOption } from './readPayrollTrialRouteContext';

export const payrollTrialPath = '/app/attendance-v2/payroll/preview';

export function PayrollTrialTargetPicker({ options }: { options: readonly PayrollTrialTargetOption[] }) {
  return (
    <SectionCard>
      <Stack component="form" action={payrollTrialPath} method="get" spacing={2}>
        <Typography component="h2" variant="h6">給与試算の対象</Typography>
        <Typography variant="body2">試算の権限がある職員だけを表示しています。</Typography>
        <AppTextField
          select required name="target" id="payroll-trial-target" label="対象職員" defaultValue=""
          slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}
        >
          <option value="" disabled>対象職員を選択</option>
          {options.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
        </AppTextField>
        <DateTimeField
          required name="month" id="payroll-trial-month" label="対象月（日本時間）" kind="month"
          slotProps={{ htmlInput: { min: '1000-01', max: '9999-12' } }}
        />
        <AppButton type="submit" sx={{ alignSelf: 'flex-start' }}>試算条件を確認</AppButton>
      </Stack>
    </SectionCard>
  );
}
