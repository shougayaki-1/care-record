import type { ReactNode } from 'react';
import { AttendanceMenuBoundary } from '@/features/attendance-v2/AttendanceMenuBoundary';

export default function ManualMenuTemplate({ children }: { children: ReactNode }) {
  return <AttendanceMenuBoundary subject="勤務の手入力・訂正">{children}</AttendanceMenuBoundary>;
}
