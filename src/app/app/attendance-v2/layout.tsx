import { AttendanceLayout } from '@/features/attendance/AttendanceNavigation';

export default function Layout({ children }: { children: React.ReactNode }) {
  return <AttendanceLayout>{children}</AttendanceLayout>;
}
