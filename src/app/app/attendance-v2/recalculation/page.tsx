import Recalculation from './Recalculation';

type Query = Record<string, string | string[] | undefined>;

export default async function RecalculationPage({ searchParams }: { searchParams: Promise<Query> }) {
  const { staff, kind, day, month } = await searchParams;
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(new Date());
  return <Recalculation
    initial={{
      staff: typeof staff === 'string' && staff ? staff : null,
      day: typeof day === 'string' && day ? day : today,
      effect: kind === 'payroll' ? 'payroll' : 'time',
    }}
    originalMonth={typeof month === 'string' && /^\d{4}-(0[1-9]|1[012])$/.test(month) ? month : null}
  />;
}
