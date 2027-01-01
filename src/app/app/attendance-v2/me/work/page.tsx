import { Suspense } from 'react';
import { FormPageSkeleton } from '@/components/ui';
import { WorkExplorer } from '../../work/WorkExplorer';

export default function Page() {
  return <Suspense fallback={<FormPageSkeleton/>}>
    <WorkExplorer employee={true}/>
  </Suspense>;
}
