'use client';

import { Box, Divider, Stack, Typography } from '@/components/ui/mui';
import { AppButton } from '@/components/ui';
import ExitToAppIcon from '@mui/icons-material/ExitToApp';

type OrganizationDangerSettingsProps = {
  canDeleteOrganization: boolean;
  onLeave: () => void;
  onDelete: () => void;
};

export function OrganizationDangerSettings({ canDeleteOrganization, onLeave, onDelete }: OrganizationDangerSettingsProps) {
  return (
    <Stack spacing={3}>
        <Box>
            <Typography component="h2" variant="h6" mb={2}>事業所への所属</Typography>
            <Stack spacing={2}>
                <Box display="flex" justifyContent="space-between" alignItems={{ xs: 'stretch', sm: 'center' }} flexDirection={{ xs: 'column', sm: 'row' }} gap={1.5}>
                    <Box sx={{ minWidth: 0 }}>
                        <Typography variant="subtitle1" component="h3">事業所から脱退</Typography>
                        <Typography variant="body2" color="text.secondary">この事業所のメンバーから外れます</Typography>
                    </Box>
                    <AppButton variant="outlined" intent="warning" startIcon={<ExitToAppIcon />} onClick={onLeave}>
                        脱退する
                    </AppButton>
                </Box>
                {canDeleteOrganization && (
                    <>
                        <Divider />
                        <Box display="flex" justifyContent="space-between" alignItems={{ xs: 'stretch', sm: 'center' }} flexDirection={{ xs: 'column', sm: 'row' }} gap={1.5}>
                            <Box sx={{ minWidth: 0 }}>
                                <Typography variant="subtitle1" component="h3" color="error">事業所を削除</Typography>
                                <Typography variant="body2" color="text.secondary">
                                    事業所を利用不能な削除保留状態にします。記録は保持方針に従い保全されます。
                                </Typography>
                            </Box>
                            <AppButton intent="danger" variant="outlined" onClick={onDelete}>
                                削除する
                            </AppButton>
                        </Box>
                    </>
                )}
            </Stack>
        </Box>
    </Stack>
  );
}
