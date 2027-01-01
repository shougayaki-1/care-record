// src/components/auth/TermsAgreementModal.tsx
'use client';

import { getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';

import { useState, useEffect } from 'react';
import { usePathname } from 'next/navigation';
import {
    Alert, Typography, Box, Stack, FormControlLabel, Checkbox
} from '@/components/ui/mui';
import { supabase } from '@/lib/supabase';
import LaunchIcon from '@mui/icons-material/Launch';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { AppButton, AppDialog } from '@/components/ui';
import { acceptCurrentTerms } from '@/app/actions/user';

export const TermsAgreementModal = () => {
    const pathname = usePathname();
    const [actionError, setActionError] = useState<unknown>(null);
    const [open, setOpen] = useState(false);
    const [checked, setChecked] = useState(false);
    const [userId, setUserId] = useState<string | null>(null);

    useEffect(() => {
        if (pathname.startsWith('/auth/')) return;
        const checkAgreement = async () => {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) return;
            setUserId(user.id);

            const { data } = await supabase
                .from('profiles')
                .select('is_agreed')
                .eq('id', user.id)
                .maybeSingle();

            if (data && !data.is_agreed) setOpen(true);
        };
        void checkAgreement();
    }, [pathname]);

    const handleAgree = async () => {
        if (!userId) return;
        setActionError(null);
        try {
            await readActionResult(acceptCurrentTerms());
            setOpen(false);
        } catch (error) {
            setActionError(error);
        }
    };

    return (
        <AppDialog
            open={open && !pathname.startsWith('/auth/')}
            disableEscapeKeyDown
            maxWidth="sm"
            title="利用規約への同意"
            dividers={false}
            actions={<AppButton size="large" fullWidth disabled={!checked} onClick={handleAgree}>同意してサービスを利用する</AppButton>}
        >
                {actionError != null && <Alert severity="error" action={needsActionRecovery(actionError) ? <RecoveryLogoutButton /> : undefined}>{getActionErrorMessage(actionError)}</Alert>}
                <Box textAlign="center" py={2}>
                    <Typography variant="body1" paragraph>
                        サービスを利用開始する前に、<br />
                        利用規約とプライバシーポリシーへの同意が必要です。
                    </Typography>

                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} justifyContent="center" my={2}>
                        <AppButton variant="outlined" intent="secondary" endIcon={<LaunchIcon />}
                            href="/terms.html" target="_blank" rel="noopener noreferrer">
                            利用規約を確認
                        </AppButton>
                        <AppButton variant="outlined" intent="secondary" endIcon={<LaunchIcon />}
                            href="/privacy.html" target="_blank" rel="noopener noreferrer">
                            プライバシーポリシーを確認
                        </AppButton>
                    </Stack>

                    <Box mt={3} p={2} bgcolor="background.muted" borderRadius={2} textAlign="left">
                        <FormControlLabel
                            control={
                                <Checkbox
                                    checked={checked}
                                    onChange={(e) => setChecked(e.target.checked)}
                                />
                            }
                            label={
                                <Typography variant="body2">
                                    上記リンク先の利用規約およびプライバシーポリシーの内容を確認し、これに同意します。
                                </Typography>
                            }
                        />
                    </Box>
                </Box>
        </AppDialog>
    );
};
