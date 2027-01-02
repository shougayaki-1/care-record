import { AttendanceDirectory } from '@/features/attendance/AttendanceSettingsPanel';

export default async function Page({ searchParams }: { searchParams: Promise<{ member?: string | string[] }> }) {
  const { member } = await searchParams;
  return <AttendanceDirectory section="member" initialMember={typeof member === 'string' ? member : undefined} />;
}
