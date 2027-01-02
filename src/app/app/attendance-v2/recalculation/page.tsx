import { payrollLocation, payrollReturnQuery } from '@/features/attendance/payroll/location';
import { validMonth } from '@/features/attendance/payroll/presentation';
import { sourceReturnHref } from '@/features/attendance/work/sourceLocation';
import Recalculation from './Recalculation';

type Query = Record<string, string | string[] | undefined>;

export default async function RecalculationPage({ searchParams }: { searchParams: Promise<Query> }) {
  const params = await searchParams;
  const { staff, kind, day, month } = params;
  const coordinates = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === 'string') coordinates.set(key, value);
    else value?.forEach(item => coordinates.append(key, item));
  }
  // A work-origin request has a distinct return from a direct payroll
  // request, even when the original work view was opened from payroll.
  const workReturn = kind !== 'payroll' && !Array.isArray(kind) && coordinates.get('fromWork') === 'work'
    ? sourceReturnHref(coordinates) ?? undefined : undefined;
  // Preserve only the payroll list filters. A different detail date or staff
  // must not replace the selected list page or the all-staff filter.
  const payrollList = !coordinates.has('fromWork') && coordinates.getAll('payrollMonth').length === 1
    && validMonth(coordinates.get('payrollMonth') ?? undefined)
    ? payrollReturnQuery(payrollLocation(coordinates)) : '';
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(new Date());
  return <Recalculation
    initial={{
      staff: typeof staff === 'string' && staff ? staff : null,
      day: typeof day === 'string' && day ? day : today,
      effect: kind === 'payroll' ? 'payroll' : 'time',
    }}
    originalMonth={typeof month === 'string' && validMonth(month) ? month : null}
    payrollList={payrollList}
    workReturn={workReturn}
  />;
}
