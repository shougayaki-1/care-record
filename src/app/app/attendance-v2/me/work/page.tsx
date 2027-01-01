import { Suspense } from 'react';
import { FormPageSkeleton } from '@/components/ui';
import { MyAttendance } from '../MyAttendance';

export default function Page() {
  return <Suspense fallback={<FormPageSkeleton/>}>
    <MyAttendance />
  </Suspense>;
}
