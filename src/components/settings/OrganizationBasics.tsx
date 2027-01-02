'use client';

import { Stack, Typography } from '@/components/ui/mui';
import { AppButton, AppTextField } from '@/components/ui';

type OrganizationBasicsProps = {
  orgName: string;
  setOrgName: (value: string) => void;
  canEditOrganization: boolean;
  saving: boolean;
  handleSave: () => void | Promise<void>;
};

export function OrganizationBasics({ orgName, setOrgName, canEditOrganization, saving, handleSave }: OrganizationBasicsProps) {
  return (
    <Stack spacing={2.5} sx={{ maxWidth: '36rem' }}>
      <Typography component="h2" variant="h6">基本情報</Typography>
      <AppTextField id="organization-name" label="事業所名" value={orgName}
        onChange={event => setOrgName(event.target.value)} disabled={!canEditOrganization || saving} />
      {canEditOrganization && <AppButton onClick={handleSave} loading={saving} disabled={!orgName.trim()}
        sx={{ alignSelf: { sm: 'flex-start' } }}>変更を保存</AppButton>}
    </Stack>
  );
}
