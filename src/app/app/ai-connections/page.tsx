'use client';

import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Stack, Typography } from '@/components/ui/mui';
import { AppButton, PageBody, PageLayout } from '@/components/ui';
import { designTokens } from '@/theme';
import { useConfirm } from '@/components/ui/ConfirmProvider';
import { supabase } from '@/lib/supabase';
import Link from 'next/link';

type Grant = { client: { id: string; name: string; uri: string }; scopes: string[]; granted_at: string };

export default function AiConnectionsPage() {
  const confirm = useConfirm();
  const [grants, setGrants] = useState<Grant[]>([]);
  const [listStatus, setListStatus] = useState<'loading' | 'ready' | 'error' | 'revoke-unknown'>('loading');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [revoking, setRevoking] = useState(false);
  const revokeInFlight = useRef(false);

  useEffect(() => {
    let active = true;
    async function loadList() {
      try {
        const result = await supabase.auth.oauth.listGrants();
        if (!active) return;
        if (result.error || !Array.isArray(result.data)) {
          setListStatus('error');
          return;
        }
        setGrants(result.data as Grant[]);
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
    if (revokeInFlight.current) return;
    revokeInFlight.current = true;
    try {
      const approved = await confirm({ message: `${grant.client.name} との接続を解除しますか？` });
      if (!approved) return;
      setRevoking(true);
      try {
        const result = await supabase.auth.oauth.revokeGrant({ clientId: grant.client.id });
        if (result.error) {
          setListStatus('revoke-unknown');
          return;
        }
        retryList();
      } catch {
        // The request might already have reached the server. Resolve the
        // displayed state with a read, never by resending the revocation.
        setListStatus('revoke-unknown');
      }
    } finally {
      setRevoking(false);
      revokeInFlight.current = false;
    }
  };

  return <PageLayout><PageBody maxWidth={false}>
    <Stack spacing={2} sx={{ maxWidth: 760, minWidth: 0 }}>
      <Typography component="h1" variant="h5" sx={{ fontSize: '1.125rem', fontWeight: 500 }}>AIアプリとの接続</Typography>
      <Button component={Link} href="/app/profile" variant="text" sx={{ alignSelf: 'flex-start' }}>アカウント設定に戻る</Button>
      {(listStatus === 'error' || listStatus === 'revoke-unknown') && (
        <Alert severity="error" action={
          <AppButton intent="secondary" variant="text" onClick={retryList}>
            {listStatus === 'revoke-unknown' ? '接続一覧を再取得' : '再試行'}
          </AppButton>
        }>
          {listStatus === 'revoke-unknown'
            ? '解除結果を確認できませんでした。接続一覧を再取得して状態を確認してください。'
            : '接続一覧を取得できませんでした'}
        </Alert>
      )}
      {listStatus === 'loading' && <CircularProgress aria-label="接続一覧を読み込み中" />}
      {listStatus === 'ready' && (grants.length === 0 ? <Alert severity="info">接続中のAIアプリはありません。</Alert> : grants.map((grant) => (
        <Box key={grant.client.id} sx={{ border: 1, borderColor: 'divider', borderRadius: designTokens.radius.independent, p: 2 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'stretch', sm: 'center' }} spacing={2}>
            <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
              <Typography fontWeight={500}>{grant.client.name}</Typography>
              <Typography variant="body2" color="text.secondary">接続日: {new Date(grant.granted_at).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo' })}</Typography>
            </Box>
            <Button color="error" variant="outlined" disabled={revoking} onClick={() => void revoke(grant)}>接続を解除</Button>
          </Stack>
        </Box>
      )))}
      <Typography variant="body2" color="text.secondary">
        紙やPDFをAIアプリに添付すると、接続先のAIサービスへ渡されます。
        解除は選んだAIアプリの接続が対象です。もう一度使うには、AIアプリ側からCareRecordへの接続を開始してください。
        CareRecordで本人確認を行い、接続を許可してください。
        発行済みアクセストークンの有効・無効は、この画面では確認できません。
      </Typography>
      <Box component="section" aria-labelledby="ai-connection-setup-heading">
        <Box component="details" open={listStatus === 'ready' && grants.length === 0}>
          <Typography id="ai-connection-setup-heading" component="summary" variant="subtitle1" fontWeight={500} sx={{ cursor: 'pointer', py: 1 }}>AIアプリとの接続手順</Typography>
        <Box component="ol" sx={{ pl: 3, my: 1 }}>
          <Typography component="li" variant="body2">利用するAIアプリの連携設定に、CareRecordの接続先を登録して接続を開始します。</Typography>
          <Typography component="li" variant="body2">CareRecordで本人確認を行い、そのAIアプリへの接続を許可します。</Typography>
          <Typography component="li" variant="body2">この画面に許可したAIアプリが表示されることを確認します。</Typography>
        </Box>
        <Typography variant="body2" color="text.secondary">接続先が分からない場合は、事業所の管理者に確認してください。この画面は接続の確認・解除用です。接続済みでも、使える機能は事業所の設定と本人の権限によって異なります。</Typography>
        </Box>
      </Box>
    </Stack>
  </PageBody></PageLayout>;
}
