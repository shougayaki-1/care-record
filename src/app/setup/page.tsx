'use client';

import { getActionErrorMessage, readActionResult } from '@/utils/actionResult';
import { useState, useEffect } from 'react';
import {
    Box, Typography, Paper, TextField, Button, Stack, CircularProgress, Card, CardActionArea, Alert,
} from '@/components/ui/mui';
import { useRouter, useSearchParams } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { acceptInvitation, getInvitationPreview, type InvitationPreview } from '@/app/actions/accounts';
import { User } from '@supabase/supabase-js';
import BusinessIcon from '@mui/icons-material/Business';
import GroupAddIcon from '@mui/icons-material/GroupAdd';
import PersonIcon from '@mui/icons-material/Person';
import { useToast } from '@/components/ui/ToastProvider';
import { createOrganization, updateOwnProfile } from '@/app/actions/user';
import { AppButton } from '@/components/ui';
import { designTokens } from '@/theme';
import { AccountSwitchRecovery } from '@/components/auth/AccountSwitchRecovery';

type Step = 'profile' | 'choice' | 'create' | 'join';

export default function SetupPage() {
    const router = useRouter();
    const { showToast } = useToast();
    const searchParams = useSearchParams();
    const paramInviteCode = searchParams.get('inviteCode');

    const [loading, setLoading] = useState(true);
    const [submitting, setSubmitting] = useState(false);
    const [step, setStep] = useState<Step>('profile');
    const [hasMembership, setHasMembership] = useState(false);
    const [email, setEmail] = useState<string | undefined>();

    // 入力値
    const [userName, setUserName] = useState('');
    const [orgName, setOrgName] = useState('');
    const [inviteCode, setInviteCode] = useState(paramInviteCode ?? '');

    // 招待プレビュー（コードが URL から来た場合に取得）
    const [invitePreview, setInvitePreview] = useState<InvitationPreview | null>(null);
    const [previewError, setPreviewError] = useState<string | null>(null);
    const [previewAttempt, setPreviewAttempt] = useState(0);

    useEffect(() => {
        if (paramInviteCode) {
            queueMicrotask(() => {
                setInviteCode(paramInviteCode);
                setPreviewError(null);
                void readActionResult(getInvitationPreview(paramInviteCode)).then(setInvitePreview).catch(error => setPreviewError(getActionErrorMessage(error)));
            });
        }
    }, [paramInviteCode, previewAttempt]);

    useEffect(() => {
        let mounted = true;
        let initializedUserId: string | null = null;
        let initializationTimer: ReturnType<typeof setTimeout> | undefined;

        const processUser = async (user: User) => {
            if (!mounted) return;

            try {
                const { data: profile, error: profileError } = await supabase.from('profiles').select('name').eq('id', user.id).single();

                if (profileError && profileError.code !== 'PGRST116') {
                    console.error('[SetupPage] Profile fetch error:', profileError);
                }

                const { data: members } = await supabase.from('organization_members').select('id').eq('user_id', user.id);
                const isMember = members && members.length > 0;
                setHasMembership(isMember || false);

                let inviteName: string | undefined;
                if (paramInviteCode) {
                    const preview = await readActionResult(getInvitationPreview(paramInviteCode)).catch(error => { setPreviewError(getActionErrorMessage(error)); return null; });
                    if (preview?.valid) {
                        setInvitePreview(preview);
                        inviteName = preview.targetName;
                    }
                }

                if (profile?.name) {
                    setUserName(profile.name);
                    setStep(paramInviteCode ? 'join' : 'choice');
                } else if (paramInviteCode && inviteName) {
                    setUserName(inviteName);
                    setStep('join');
                } else {
                    setStep('profile');
                }

                if (mounted) setLoading(false);
            } catch (err) {
                console.error('[SetupPage] Setup error:', err);
                if (mounted) setLoading(false);
            }
        };

        const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
            if (mounted) setEmail(session?.user.email);
            if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'INITIAL_SESSION') {
                if (session) {
                    // SIGNED_IN can repeat for the same session. Reinitializing would
                    // overwrite the wizard step and discard the user's progress.
                    if (initializedUserId === session.user.id) return;
                    initializedUserId = session.user.id;
                    clearTimeout(initializationTimer);
                    // Keep Supabase queries outside the auth callback's execution.
                    initializationTimer = setTimeout(() => { void processUser(session.user); }, 0);
                } else if (event === 'INITIAL_SESSION') {
                    console.warn('[SetupPage] INITIAL_SESSION received but no session found. Redirecting to login.');
                    if (mounted) router.replace('/?error=session_missing');
                }
            } else if (event === 'SIGNED_OUT') {
                clearTimeout(initializationTimer);
                if (mounted) router.replace('/');
            }
        });

        return () => {
            mounted = false;
            clearTimeout(initializationTimer);
            subscription.unsubscribe();
        };
    }, [router, paramInviteCode]);

    const getErrorMessage = getActionErrorMessage;

    const handleSaveProfile = async () => {
        if (!userName.trim()) return;
        setSubmitting(true);
        try {
            await readActionResult(updateOwnProfile(userName, true));
            setStep(inviteCode ? 'join' : 'choice');
        } catch (e) {
            showToast(`プロフィールの保存に失敗しました: ${getErrorMessage(e)}`, 'error');
        } finally {
            setSubmitting(false);
        }
    };

    const handleCreateOrg = async () => {
        if (!orgName.trim()) return;
        setSubmitting(true);
        try {
            await readActionResult(createOrganization(orgName));
            window.location.href = '/app';
        } catch (e) {
            showToast(`事業所の作成に失敗しました: ${getErrorMessage(e)}`, 'error');
            setSubmitting(false);
        }
    };

    const handleJoinOrg = async () => {
        if (!inviteCode.trim()) return;
        setSubmitting(true);
        try {
            const res = await readActionResult(acceptInvitation(inviteCode.trim()));
            if (res.alreadyMember) {
                showToast('すでにこの事業所に参加しています。移動します。', 'info');
            }
            window.location.href = '/app';
        } catch (e) {
            showToast(`参加に失敗しました: ${getErrorMessage(e)}`, 'error');
            setSubmitting(false);
        }
    };

    if (loading) {
        return (
            <Box p={5} textAlign="center" sx={{ height: '100dvh', overflowY: 'auto', overflowWrap: 'anywhere' }}>
                <CircularProgress />
                <Typography mt={2}>セットアップ情報を取得中...</Typography>
                <AccountSwitchRecovery email={email} />
            </Box>
        );
    }

    return (
        <Box sx={{ height: '100dvh', overflowY: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'center', bgcolor: 'background.default', p: 2 }}>
            <Paper variant="outlined" sx={{ p: { xs: 2, sm: 4 }, width: '100%', maxWidth: 480, minWidth: 0, my: 'auto', flexShrink: 0, overflowWrap: 'anywhere', borderRadius: designTokens.radius.independent }}>

                {step === 'profile' && (
                    <Stack spacing={3}>
                        <Box textAlign="center">
                            <PersonIcon color="primary" sx={{ fontSize: 40, mb: 1 }} />
                            <Typography component="h1" variant="h5" sx={{ fontSize: '1.125rem', fontWeight: 500 }}>ようこそ！</Typography>
                            <Typography variant="body2" color="text.secondary">
                                はじめに、あなたのお名前を教えてください。<br />
                                (記録や報告書に表示されます)
                            </Typography>
                        </Box>
                        <TextField
                            label="氏名"
                            placeholder="例: 山田 太郎"
                            fullWidth
                            value={userName}
                            onChange={(e) => setUserName(e.target.value)}
                        />
                        <AppButton
                            size="large" fullWidth
                            onClick={handleSaveProfile} loading={submitting} disabled={!userName.trim()}
                        >
                            次へ進む
                        </AppButton>
                    </Stack>
                )}

                {step === 'choice' && (
                    <Stack spacing={3}>
                        <Box textAlign="center">
                            <Typography component="h1" variant="h5" sx={{ fontSize: '1.125rem', fontWeight: 500 }}>事業所の設定</Typography>
                            <Typography variant="body2" color="text.secondary">
                                新しく事業所を立ち上げるか、<br />既存の事業所に参加するか選んでください。
                            </Typography>
                        </Box>

                        <Card variant="outlined" sx={{ borderRadius: designTokens.radius.independent }}>
                            <CardActionArea onClick={() => setStep('create')} sx={{ p: 2, minHeight: 84, textAlign: 'start', '&.Mui-focusVisible': { outlineOffset: -3 } }}>
                                <Stack direction="row" alignItems="center" spacing={2}>
                                    <Box sx={{ p: 1, bgcolor: 'background.tint', borderRadius: '50%', color: 'primary.main' }}>
                                        <BusinessIcon />
                                    </Box>
                                    <Box>
                                        <Typography fontWeight="bold">新しい事業所を作成する</Typography>
                                        <Typography variant="caption" color="text.secondary">管理者として新しく登録します</Typography>
                                    </Box>
                                </Stack>
                            </CardActionArea>
                        </Card>

                        <Card variant="outlined" sx={{ borderRadius: designTokens.radius.independent }}>
                            <CardActionArea onClick={() => setStep('join')} sx={{ p: 2, minHeight: 84, textAlign: 'start', '&.Mui-focusVisible': { outlineOffset: -3 } }}>
                                <Stack direction="row" alignItems="center" spacing={2}>
                                    <Box sx={{ p: 1, bgcolor: 'background.muted', borderRadius: '50%', color: 'secondary.main' }}>
                                        <GroupAddIcon />
                                    </Box>
                                    <Box>
                                        <Typography fontWeight="bold">既存の事業所に参加する</Typography>
                                        <Typography variant="caption" color="text.secondary">招待コードをお持ちの方はこちら</Typography>
                                    </Box>
                                </Stack>
                            </CardActionArea>
                        </Card>

                        <AppButton href="/attendance-v2/former" variant="text" intent="secondary">
                            退職後の給与明細を確認
                        </AppButton>
                        {hasMembership && (
                            <Button color="inherit" onClick={() => router.push('/app')}>
                                キャンセルしてアプリに戻る
                            </Button>
                        )}
                    </Stack>
                )}

                {step === 'create' && (
                    <Stack spacing={3}>
                        <Box textAlign="center">
                            <BusinessIcon color="primary" sx={{ fontSize: 40, mb: 1 }} />
                            <Typography component="h1" variant="h5" sx={{ fontSize: '1.125rem', fontWeight: 500 }}>事業所の作成</Typography>
                            <Typography variant="body2" color="text.secondary">
                                事業所の名称を入力してください。
                            </Typography>
                        </Box>
                        <TextField
                            label="事業所名"
                            placeholder="例: ケアサービス東京"
                            fullWidth
                            value={orgName}
                            onChange={(e) => setOrgName(e.target.value)}
                        />
                        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                            <AppButton variant="text" intent="secondary" fullWidth onClick={() => setStep('choice')} disabled={submitting}>戻る</AppButton>
                            <AppButton
                                fullWidth size="large"
                                onClick={handleCreateOrg} loading={submitting} disabled={!orgName.trim()}
                            >
                                {submitting ? '作成中...' : '作成して開始'}
                            </AppButton>
                        </Stack>
                    </Stack>
                )}

                {step === 'join' && (
                    <Stack spacing={3}>
                        <Box textAlign="center">
                            <GroupAddIcon color="secondary" sx={{ fontSize: 40, mb: 1 }} />
                            <Typography component="h1" variant="h5" sx={{ fontSize: '1.125rem', fontWeight: 500 }}>事業所に参加</Typography>
                        </Box>

                        {/* 招待コードが URL から来た場合は事業所詳細を表示 */}
                        {previewError ? <Alert severity="error" action={<AppButton variant="text" intent="secondary" onClick={() => setPreviewAttempt(value => value + 1)}>再試行</AppButton>}>{previewError}</Alert> : paramInviteCode && invitePreview?.valid ? (
                            <Paper variant="outlined" sx={{ p: 2, bgcolor: 'background.tint', borderRadius: designTokens.radius.independent }}>
                                <Stack spacing={1}>
                                    <Stack direction="row" spacing={1} alignItems="center">
                                        <BusinessIcon color="primary" fontSize="small" />
                                        <Box>
                                            <Typography variant="caption" color="text.secondary">参加先の事業所</Typography>
                                            <Typography variant="subtitle1" fontWeight="bold">
                                                {invitePreview.orgName}
                                            </Typography>
                                        </Box>
                                    </Stack>
                                    {invitePreview.targetName && (
                                        <Stack direction="row" spacing={1} alignItems="center">
                                            <PersonIcon color="primary" fontSize="small" />
                                            <Box>
                                                <Typography variant="caption" color="text.secondary">招待された名前</Typography>
                                                <Typography variant="subtitle2" fontWeight="bold">
                                                    {invitePreview.targetName}
                                                </Typography>
                                            </Box>
                                        </Stack>
                                    )}
                                    {invitePreview.roleNames && invitePreview.roleNames.length > 0 && (
                                        <Box>
                                            <Typography variant="caption" color="text.secondary" display="block" mb={0.5}>
                                                割り当てロール
                                            </Typography>
                                            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                                                {invitePreview.roleNames.map((name) => (
                                                    <Typography key={name} variant="body2" component="span">{name}</Typography>
                                                ))}
                                            </Box>
                                        </Box>
                                    )}
                                </Stack>
                            </Paper>
                        ) : paramInviteCode && invitePreview && !invitePreview.valid ? (
                            <Alert severity="warning">
                                招待コードが無効または期限切れです。管理者に新しいリンクを発行してもらってください。
                            </Alert>
                        ) : !paramInviteCode ? (
                            <>
                                <Typography variant="body2" color="text.secondary" textAlign="center">
                                    管理者から共有された招待コードを入力してください。
                                </Typography>
                                <TextField
                                    label="招待コード"
                                    placeholder="コードを入力"
                                    fullWidth
                                    value={inviteCode}
                                    onChange={(e) => setInviteCode(e.target.value)}
                                />
                            </>
                        ) : (
                            // URL からコードあり、プレビュー取得中
                            <Box textAlign="center" py={1}>
                                <CircularProgress size={20} />
                            </Box>
                        )}

                        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                            <AppButton
                                variant="text" intent="secondary" fullWidth
                                onClick={() => paramInviteCode ? router.push('/app') : setStep('choice')}
                                disabled={submitting}
                            >
                                {paramInviteCode ? 'キャンセル' : '戻る'}
                            </AppButton>
                            <AppButton
                                fullWidth size="large"
                                onClick={handleJoinOrg}
                                loading={submitting}
                                disabled={Boolean(previewError) || !inviteCode.trim() || (paramInviteCode != null && invitePreview != null && !invitePreview.valid)}
                            >
                                {submitting ? '参加中...' : '参加する'}
                            </AppButton>
                        </Stack>
                    </Stack>
                )}

                <Box mt={3} textAlign="center">
                    <AccountSwitchRecovery email={email} />
                </Box>
            </Paper>
        </Box>
    );
}
