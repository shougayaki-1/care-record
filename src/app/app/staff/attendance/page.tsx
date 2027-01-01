import { AttendanceDirectory } from '@/features/attendance/AttendanceSettingsPanel';

export default async function Page({ searchParams }: { searchParams: Promise<{ staff?: string | string[] }> }) {
  const { staff } = await searchParams;
  return <AttendanceDirectory section="staff" initialStaff={typeof staff === 'string' ? staff : undefined} />;
}
