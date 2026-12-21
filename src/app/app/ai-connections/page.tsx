'use client';

import { useEffect, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Stack, Typography } from '@/components/ui/mui';
import { AppButton } from '@/components/ui';
import { useConfirm } from '@/components/ui/ConfirmProvider';
import { supabase } from '@/lib/supabase';
import Link from 'next/link';

type Grant = { client: { id: string; name: string; uri: string }; scopes: string[]; granted_at: string };

export default function AiConnectionsPage() {
  const confirm = useConfirm();
  const [grants, setGrants] = useState<Grant[]>([]);
  const [listStatus, setListStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [busyClient, setBusyClient] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function loadList() {
      try {
        const result = await supabase.auth.oauth.listGrants();
        if (!active) return;
        if (result.error) {
          setListStatus('error');
          return;
        }
        setGrants((result.data ?? []) as Grant[]);
        setListStatus('ready');
      } catch {
        if (active) setListStatus('error');
      }
    }
    void loadList();
    return () => { active = false; };
  }, [loadAttempt]);

  function retryList() {
    setListStatus('loading');
    setLoadAttempt(attempt => attempt + 1);
  }

  const revoke = async (grant: Grant) => {
    const approved = await confirm({ message: `${grant.client.name} との接続を解除しますか？` });
    if (!approved) return;
    setBusyClient(grant.client.id);
    const result = await supabase.auth.oauth.revokeGrant({ clientId: grant.client.id });
    if (result.error) setError('接続を解除できませんでした');
    else {
      const refreshed = await supabase.auth.oauth.listGrants();
      setError(refreshed.error ? '接続一覧を更新できませんでした' : null);
      if (!refreshed.error) setGrants((refreshed.data ?? []) as Grant[]);
    }
    setBusyClient(null);
  };

  return <Box sx={{ p: { xs: 2, md: 3 }, maxWidth: 760 }}>
    <Stack spacing={2}>
      <Typography variant="h5" fontWeight="bold">AIアプリとの接続</Typography>
      <Button component={Link} href="/app/profile" variant="text" sx={{ alignSelf: 'flex-start' }}>アカウント設定に戻る</Button>
      <Box component="section" aria-labelledby="ai-connection-setup-heading">
        <Typography id="ai-connection-setup-heading" component="h2" variant="subtitle1" fontWeight="bold">AIアプリとの接続手順</Typography>
        <Box component="ol" sx={{ pl: 3, my: 1 }}>
          <Typography component="li" variant="body2">利用するAIアプリの連携設定に、CareRecordの接続先を登録して接続を開始します。</Typography>
          <Typography component="li" variant="body2">CareRecordで本人確認を行い、そのAIアプリへの接続を許可します。</Typography>
          <Typography component="li" variant="body2">この画面に許可したAIアプリが表示されることを確認します。</Typography>
        </Box>
        <Typography variant="body2" color="text.secondary">接続先が分からない場合は、事業所の管理者に確認してください。この画面は接続の確認・解除用です。接続済みでも、使える機能は事業所の設定と本人の権限によって異なります。</Typography>
      </Box>
      <Alert severity="info">
        紙やPDFをAIアプリに添付すると、接続先のAIサービスへ渡されます。
        解除は選んだAIアプリの接続が対象です。もう一度使うには、AIアプリ側からCareRecordへの接続を開始してください。
        CareRecordで本人確認を行い、接続を許可してください。
        発行済みアクセストークンの有効・無効は、この画面では確認できません。
      </Alert>
      {error && <Alert severity="error">{error}</Alert>}
      {listStatus === 'error' && <Alert severity="error" action={<AppButton intent="secondary" variant="text" onClick={retryList}>再試行</AppButton>}>接続一覧を取得できませんでした</Alert>}
      {listStatus === 'loading' && <CircularProgress aria-label="接続一覧を読み込み中" />}
      {listStatus === 'ready' && (grants.length === 0 ? <Alert severity="info">接続中のAIアプリはありません。</Alert> : grants.map((grant) => (
        <Box key={grant.client.id} sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 2 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={2}>
            <Box>
              <Typography fontWeight="bold">{grant.client.name}</Typography>
              <Typography variant="body2" color="text.secondary">接続日: {new Date(grant.granted_at).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo' })}</Typography>
            </Box>
            <Button color="error" variant="outlined" disabled={busyClient === grant.client.id} onClick={() => void revoke(grant)}>接続を解除</Button>
          </Stack>
        </Box>
      )))}
    </Stack>
  </Box>;
}
