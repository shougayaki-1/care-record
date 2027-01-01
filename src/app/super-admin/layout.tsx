// app/super-admin/layout.tsx
'use client';

import { useEffect, useState } from 'react';
import { Box, AppBar, Toolbar, Typography, Button, CircularProgress, Container } from '@/components/ui/mui';
import LogoutIcon from '@mui/icons-material/Logout';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { useToast } from '@/components/ui/ToastProvider';
import { logoutCurrentUser } from '@/utils/clientLogout';

export default function SuperAdminLayout({ children }: { children: React.ReactNode }) {
    const router = useRouter();
    const { showToast } = useToast();
    const [loading, setLoading] = useState(true);
    const [isSuperAdmin, setIsSuperAdmin] = useState(false);

    useEffect(() => {
        const checkRole = async () => {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) {
                router.push('/');
                return;
            }

            const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single();
            if (profile?.role !== 'super_admin') {
                showToast('権限がありません', 'error');
                router.push('/');
            } else {
                setIsSuperAdmin(true);
            }
            setLoading(false);
        };
        void checkRole();
    }, [router, showToast]);

    const handleLogout = async () => {
        await logoutCurrentUser();
        router.push('/');
    };

    if (loading || !isSuperAdmin) {
        return (
            <Box height="100dvh" display="flex" justifyContent="center" alignItems="center" bgcolor="background.paper">
                <CircularProgress />
            </Box>
        );
    }

    return (
        <Box sx={{ height: '100dvh', overflowY: 'auto', bgcolor: 'background.paper' }}>
            {/* --- ヘッダー --- */}
            <AppBar position="sticky" elevation={0} sx={{ bgcolor: 'background.paper', color: 'text.primary', borderBottom: 1, borderColor: 'divider' }}>
                <Toolbar sx={{ flexWrap: 'wrap', gap: 1, py: 1 }}>
                    <Typography variant="h6" sx={{ flex: '1 1 12rem', minWidth: 0, overflowWrap: 'anywhere', fontSize: '1.125rem', fontWeight: 500 }}>
                        SUPER ADMIN CONSOLE
                    </Typography>
                    <Button color="inherit" onClick={handleLogout} startIcon={<LogoutIcon />}>
                        ログアウト
                    </Button>
                </Toolbar>
            </AppBar>

            {/* --- 中身（page.tsxの内容）が表示される場所 --- */}
            <Container maxWidth="lg" sx={{ mt: 4, pb: 4 }}>
                {children}
            </Container>
        </Box>
    );
}
