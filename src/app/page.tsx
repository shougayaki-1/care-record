'use client';

import { useEffect, useState } from 'react';
import { Box, Paper, LinearProgress, Typography, Container, Alert, Stack } from '@/components/ui/mui'; // Alert追加
import { useRouter, useSearchParams } from 'next/navigation'; // useSearchParams追加
import { AuthForm } from '@/components/auth/AuthForm';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { AppButton } from '@/components/ui';
import { designTokens } from '@/theme';
import { supabase } from '@/lib/supabase';
import { logoutCurrentUser } from '@/utils/clientLogout';

export default function LoginPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [checking, setChecking] = useState(true);
  const [checkFailed, setCheckFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const errorParam = searchParams.get('error');
  const detailsParam = searchParams.get('details');
  const reasonParam = searchParams.get('reason');
  const timedOut = reasonParam === 'idle_timeout';
  const notice = timedOut
    ? 'しばらく操作がなかったためログアウトしました。もう一度ログインしてください。'
    : errorParam === 'auth_callback_failed'
      ? null // AuthForm already explains this case.
      : errorParam || detailsParam
        ? 'ログイン状態を確認できませんでした。もう一度ログインしてください。'
        : null;

  useEffect(() => {
    let active = true;
    const checkSession = async () => {
      try {
        // Keep the existing logout-before-login contract on a timeout or auth error.
        if (timedOut || errorParam) {
          await logoutCurrentUser();
          if (active) { setCheckFailed(false); setChecking(false); }
          return;
        }
        const { data: { session }, error } = await supabase.auth.getSession();
        if (!active) return;
        if (error) throw error;
        setCheckFailed(false);
        if (session) {
          // Keep the existing in-app destination behavior.
          const nextParam = searchParams.get('next');
          const dest = nextParam?.startsWith('/') && !nextParam.startsWith('//') ? nextParam : '/app';
          router.replace(dest);
        } else {
          setChecking(false);
        }
      } catch {
        if (!active) return;
        setCheckFailed(true);
        setChecking(false);
      }
    };
    void checkSession();
    return () => { active = false; };
  }, [router, searchParams, timedOut, errorParam, attempt]);

  if (checking) {
    return (
      <Box height="100vh" display="flex" flexDirection="column" justifyContent="center" alignItems="center" bgcolor="background.default">
        <LinearProgress aria-label="ログイン状態を確認中" sx={{ width: 'min(12rem, 80%)' }} />
        <Typography variant="body2" color="text.secondary" mt={1.5}>ログイン状態を確認中</Typography>
      </Box>
    );
  }

  return (
    <Box 
      sx={{ 
        height: '100dvh',
        overflowY: 'auto',
        display: 'flex', 
        alignItems: 'safe center',
        justifyContent: 'center', 
        bgcolor: 'background.default',
        py: 4
      }}
    >
      <Container maxWidth="xs">
        {notice && <Alert severity={timedOut ? 'info' : 'error'} sx={{ mb: 2 }}>{notice}</Alert>}
        {checkFailed ? (
          <Stack spacing={2}>
            <Alert severity="error">ログイン状態を取得できませんでした。再試行してください。</Alert>
            <AppButton onClick={() => {
              setChecking(true);
              setCheckFailed(false);
              setAttempt(value => value + 1);
            }}>もう一度確認</AppButton>
            <RecoveryLogoutButton label="ログアウトしてやり直す" />
          </Stack>
        ) : (
        <Paper 
          elevation={0} 
          sx={{ 
            p: { xs: 2, sm: 4 },
            border: '1px solid', borderColor: 'divider',
            width: '100%',
            bgcolor: 'background.paper',
            borderRadius: designTokens.radius.independent
          }}
        >
          <AuthForm />
        </Paper>
        )}
      </Container>
    </Box>
  );
}
