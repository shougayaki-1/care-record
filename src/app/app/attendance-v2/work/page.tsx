import { Suspense } from 'react';
import { FormPageSkeleton } from '@/components/ui';
import { WorkExplorer } from './WorkExplorer';

export default function Page() {
  return <Suspense fallback={<FormPageSkeleton/>}>
    <WorkExplorer employee={false}/>
  </Suspense>;
}
