'use client';

import EventAvailableIcon from '@mui/icons-material/EventAvailable';
import { FormPageSkeleton, InnerPageHeader, PageBody, PageLayout } from '@/components/ui';
import { useWorkspace } from '@/context/WorkspaceContext';
import { WorkSettingsEditor } from './WorkSettingsEditor';

export default function WorkSettingsPage() {
  const {currentOrg,loading} = useWorkspace();
  if (loading || !currentOrg) return <FormPageSkeleton/>;
  return <PageLayout>
    <InnerPageHeader icon={<EventAvailableIcon/>} title="勤務規則・休日"/>
    <PageBody maxWidth={840}><WorkSettingsEditor org={currentOrg.id} key={currentOrg.id}/></PageBody>
  </PageLayout>;
}
