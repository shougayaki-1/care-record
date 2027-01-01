'use client';

import { useEffect, useState } from 'react';
import { Box, Paper, LinearProgress, Typography, Container, Alert } from '@/components/ui/mui'; // Alert追加
import { useRouter, useSearchParams } from 'next/navigation'; // useSearchParams追加
import { AuthForm } from '@/components/auth/AuthForm';
import { supabase } from '@/lib/supabase';
import { logoutCurrentUser } from '@/utils/clientLogout';

export default function LoginPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [checking, setChecking] = useState(true);

  // URLパラメータのエラーを表示
  const errorParam = searchParams.get('error');
  const detailsParam = searchParams.get('details');
  const reasonParam = searchParams.get('reason');

  useEffect(() => {
    const checkSession = async () => {
      console.log('[LoginPage] Checking session...');

      // サーバー側セッション検証で失敗・タイムアウトと判定された場合は
      // Supabase セッションも破棄してログイン画面を表示する（リダイレクトループ防止）
      // errorParam がある場合も同様にログアウト必須: セッションが残ったまま /app へ
      // リダイレクトするとミドルウェアが再度エラーを返しループする。
      if (reasonParam === 'idle_timeout' || errorParam) {
        await logoutCurrentUser();
        setChecking(false);
        return;
      }

      const { data: { session }, error } = await supabase.auth.getSession();

      if (error) {
          console.error('[LoginPage] GetSession Error:', error);
      }

      if (session) {
        // next パラメータがあればそちらへ、なければ /app へ
        const nextParam = searchParams.get('next');
        const dest = nextParam?.startsWith('/') && !nextParam.startsWith('//') ? nextParam : '/app';
        console.log('[LoginPage] Session found. Redirecting to', dest, session.user.id);
        router.replace(dest);
      } else {
        console.log('[LoginPage] No session found.');
        setChecking(false);
      }
    };
    checkSession();
  }, [router, searchParams, reasonParam, errorParam]);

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
        {/* エラーがあれば表示 */}
        {(errorParam || detailsParam) && (
             <Alert severity="error" sx={{ mb: 2 }}>
                 Login Error: {errorParam} <br/>
                 {detailsParam}
             </Alert>
        )}
        
        <Paper 
          elevation={0} 
          sx={{ 
            p: { xs: 2, sm: 4 },
            border: '1px solid', borderColor: 'divider',
            width: '100%',
            bgcolor: 'background.paper'
          }}
        >
          <AuthForm />
        </Paper>
      </Container>
    </Box>
  );
}
