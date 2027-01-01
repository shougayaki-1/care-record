import { AttendanceDirectory } from '@/features/attendance/AttendanceSettingsPanel';
import { sourceReturnHref } from '@/features/attendance/work/sourceLocation';

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (typeof value === 'string') params.set(key, value);
    else value?.forEach(item => params.append(key, item));
  }
  const back = params.get('fromWork') === 'work' ? sourceReturnHref(params) : null;
  return <AttendanceDirectory section="staff" initialStaff={typeof query.staff === 'string' ? query.staff : undefined}
    returnToWork={back ?? undefined} />;
}
