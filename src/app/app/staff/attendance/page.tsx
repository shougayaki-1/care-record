import { AttendanceDirectory } from '@/features/attendance/AttendanceSettingsPanel';
import { sourceReturnHref } from '@/features/attendance/work/sourceLocation';
import { payrollHref, payrollLocation } from '@/features/attendance/payroll/location';

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (typeof value === 'string') params.set(key, value);
    else value?.forEach(item => params.append(key, item));
  }
  const staff = typeof query.staff === 'string' ? query.staff : undefined;
  const back = params.get('fromWork') === 'work' ? sourceReturnHref(params) : null;
  const payroll = payrollLocation(params);
  // A return link contains display coordinates only. The detail will obtain
  // its current authorization and statement version again on return.
  const payrollBack = !back && staff && payroll.row?.split('/')[0] === staff
    && params.getAll('payrollMonth').length === 1 ? payrollHref(payroll) : undefined;
  return <AttendanceDirectory section="staff" initialStaff={staff}
    returnToWork={back ?? undefined} returnToPayroll={payrollBack} />;
}
