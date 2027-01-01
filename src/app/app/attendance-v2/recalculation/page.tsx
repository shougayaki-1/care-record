import { payrollLocation, payrollReturnQuery } from '@/features/attendance/payroll/location';
import { validMonth } from '@/features/attendance/payroll/presentation';
import Recalculation from './Recalculation';

type Query = Record<string, string | string[] | undefined>;

export default async function RecalculationPage({ searchParams }: { searchParams: Promise<Query> }) {
  const params = await searchParams;
  const { staff, kind, day, month } = params;
  const get = (key: string) => typeof params[key] === 'string' ? params[key] : null;
  // Preserve only the payroll list filters. A different detail date or staff
  // must not replace the selected list page or the all-staff filter.
  const payrollList = validMonth(get('payrollMonth') ?? undefined)
    ? payrollReturnQuery(payrollLocation({ get })) : '';
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(new Date());
  return <Recalculation
    initial={{
      staff: typeof staff === 'string' && staff ? staff : null,
      day: typeof day === 'string' && day ? day : today,
      effect: kind === 'payroll' ? 'payroll' : 'time',
    }}
    originalMonth={typeof month === 'string' && validMonth(month) ? month : null}
    payrollList={payrollList}
  />;
}
