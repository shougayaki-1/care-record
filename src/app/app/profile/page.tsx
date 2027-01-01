'use client';

import { getActionErrorMessage, readActionResult } from '@/utils/actionResult';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
    Box, Typography, TextField, Button, Alert, Stack, Divider,
    CircularProgress, Avatar, IconButton
} from '@/components/ui/mui';
import SaveIcon from '@mui/icons-material/Save';
import LockIcon from '@mui/icons-material/Lock';
import PersonIcon from '@mui/icons-material/Person';
import LinkIcon from '@mui/icons-material/Link';
import AccountCircleIcon from '@mui/icons-material/AccountCircle';
import DeleteForeverIcon from '@mui/icons-material/DeleteForever';
import PhotoCamera from '@mui/icons-material/PhotoCamera';
import { supabase } from '@/lib/supabase';
import { validatePassword, PASSWORD_POLICY_HINT } from '@/utils/passwordPolicy';
import { useWorkspace } from '@/context/WorkspaceContext';
import { useToast } from '@/components/ui/ToastProvider';
import { useConfirm } from '@/components/ui/ConfirmProvider';
import { deleteUserAccount, updateOwnProfile, uploadOwnAvatar } from '@/app/actions/user';
import { AppButton, InnerPageHeader, PageBody, PageLayout, PageSection } from '@/components/ui';
import { BusinessAlertSettings } from '@/components/profile/BusinessAlertSettings';
import { logoutCurrentUser } from '@/utils/clientLogout';
import Link from 'next/link';
import { useReauth } from '@/hooks/useReauth';
import { changeAccountEmail, changeAccountPassword, takeProviderReauthGrant } from '@/app/actions/authSecurity';
import type { ReauthPurpose } from '@/utils/reauthTypes';

const withdrawalNotice = '本人確認後に退会申請を受け付け、アカウントを利用停止にします。ログアウト後はログインできません。確定済みの提供記録は事業所に残ります。個人情報の消去は、必要な記録を保全したうえで別途承認を経て行います。';

const GoogleLogo = () => (
    <svg width="20" height="20" viewBox="0 0 24 24"><path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" /><path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" /><path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" /><path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" /></svg>
);
const MicrosoftLogo = () => (
    <svg width="20" height="20" viewBox="0 0 23 23"><path fill="#f35325" d="M1 1h10v10H1z" /><path fill="#81bc06" d="M12 1h10v10H12z" /><path fill="#05a6f0" d="M1 12h10v10H1z" /><path fill="#ffba08" d="M12 12h10v10H12z" /></svg>
);

type UserIdentity = { provider: string; };

export default function ProfilePage() {
    const { currentOrg, loading: wsLoading } = useWorkspace();
    const { showToast } = useToast();
    const confirm = useConfirm();
    const { requestReauth, reauthDialog } = useReauth();
    const resumedGrant = useRef<{ purpose: ReauthPurpose; token: string } | null>(null);
    const resumeHandled = useRef(false);
    
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [uploading, setUploading] = useState(false);

    const [email, setEmail] = useState('');
    const [newEmail, setNewEmail] = useState('');
    const [name, setName] = useState('');
    const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
    const [linkedProviders, setLinkedProviders] = useState<string[]>([]);
    
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [message, setMessage] = useState<{ type: 'success' | 'error', text: string } | null>(null);

    const fetchProfile = useCallback(async () => {
        try {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) return;
            setEmail(user.email || '');
            if (user.identities) {
                const identities = user.identities as unknown as UserIdentity[];
                setLinkedProviders(identities.map((id) => id.provider));
            }
            const { data: profile } = await supabase.from('profiles').select('name, avatar_url').eq('id', user.id).maybeSingle();
            if (profile) {
                setName(profile.name);
                setAvatarUrl(profile.avatar_url);
            }
        } catch (error) { 
            console.error(error); 
        } finally { 
            setLoading(false); 
        }
    }, []);

    useEffect(() => {
        queueMicrotask(() => void fetchProfile());
    }, [fetchProfile]);

    useEffect(() => {
        if (resumeHandled.current) return;
        const params = new URLSearchParams(window.location.search);
        if (!params.has('stepup') && !params.has('stepupError')) return;
        resumeHandled.current = true;
        window.history.replaceState(null, '', '/app/profile');
        if (params.has('stepupError')) {
            queueMicrotask(() => setMessage({ type: 'error', text: '本人確認に失敗しました。重要な操作は実行していません。' }));
            return;
        }
        const purpose = params.get('reauthPurpose');
        if (!['account_password_change', 'account_email_change', 'account_delete'].includes(purpose || '')) return;
        void readActionResult(takeProviderReauthGrant(purpose as ReauthPurpose)).then(grant => {
            if (!grant) { setMessage({ type: 'error', text: '本人確認の有効期限が切れました。もう一度お試しください。' }); return; }
            resumedGrant.current = { purpose: purpose as ReauthPurpose, token: grant.token };
            setMessage({ type: 'success', text: '本人確認が完了しました。変更内容を再入力し、操作を確定してください。' });
        }).catch(() => setMessage({ type: 'error', text: '本人確認を確認できません。もう一度お試しください。' }));
    }, []);

    const reauthFor = async (purpose: ReauthPurpose) => {
        if (resumedGrant.current?.purpose === purpose) {
            const grant = resumedGrant.current;
            resumedGrant.current = null;
            return grant;
        }
        return requestReauth(purpose, { next: `/app/profile?stepup=1&reauthPurpose=${purpose}` });
    };

    // ★修正: error handlingの型をunknownにし、明示的にキャスト
    const handleUpdateProfile = async () => {
        setMessage(null);
        if (!name.trim()) return setMessage({ type: 'error', text: '名前を入力してください' });
        if ((newPassword || confirmPassword) && newPassword !== confirmPassword) {
            return setMessage({ type: 'error', text: 'パスワードが一致しません' });
        }
        if (newPassword) {
            const policy = validatePassword(newPassword);
            if (!policy.ok) return setMessage({ type: 'error', text: policy.message });
        }
        setSaving(true);
        try {
            if (newPassword) {
                const grant = await reauthFor('account_password_change');
                if (!grant) return;
                await readActionResult(changeAccountPassword(newPassword, confirmPassword, grant.token));
            }
            await readActionResult(updateOwnProfile(name));
            setMessage({ type: 'success', text: '更新しました' });
            setNewPassword(''); setConfirmPassword('');
        } catch (e: unknown) { 
            setMessage({ type: 'error', text: getActionErrorMessage(e) });
        } finally { 
            setSaving(false);
            setNewPassword(''); setConfirmPassword('');
        }
    };

    const handleUpdateEmail = async () => {
        if (!newEmail || saving) return;
        setMessage(null);
        setSaving(true);
        try {
            const grant = await reauthFor('account_email_change');
            if (!grant) return;
            await readActionResult(changeAccountEmail(newEmail, grant.token));
            setMessage({ type: 'success', text: '確認メールを送信しました。新しいメールアドレスを確認してください。' });
            setNewEmail('');
        } catch(e: unknown) {
            setMessage({ type: 'error', text: getActionErrorMessage(e) });
        } finally { setSaving(false); }
    };

    const handleAvatarUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
        if (!event.target.files || event.target.files.length === 0) return;
        setUploading(true);
        try {
            const formData = new FormData();
            formData.set('avatar', event.target.files[0]);
            const { avatarUrl: nextAvatarUrl } = await readActionResult(uploadOwnAvatar(formData));
            setAvatarUrl(nextAvatarUrl);
            showToast('プロフィール画像を更新しました');
        } catch (e: unknown) { 
            console.error(e);
            showToast(getActionErrorMessage(e), 'error');
        } finally { 
            setUploading(false); 
        }
    };

    const handleDeleteAccount = async () => {
        if (!(await confirm({ title: 'アカウントの退会', message: withdrawalNotice, confirmText: '退会する', confirmColor: 'error' }))) return;
        try {
            const grant = await reauthFor('account_delete');
            if (!grant) return;
            await readActionResult(deleteUserAccount(grant.token));
            await logoutCurrentUser();
            window.location.href = '/';
        } catch(e: unknown) { 
            setMessage({ type: 'error', text: getActionErrorMessage(e) });
        }
    };

    const handleLinkIdentity = async (provider: 'google' | 'azure') => {
        const { error } = await supabase.auth.linkIdentity({ provider, options: { redirectTo: `${window.location.origin}/app/profile` } });
        if (error) setMessage({ type: 'error', text: 'ログイン方法を連携できませんでした。時間をおいて再度お試しください。' });
    };

    if (loading || wsLoading) return <Box p={5} textAlign="center"><CircularProgress /></Box>;

    return (
        <PageLayout>
            {reauthDialog}
            <InnerPageHeader icon={<AccountCircleIcon />} title="アカウント設定" />

            <PageBody maxWidth="sm">
                    {message && <Alert severity={message.type} sx={{ mb: 3 }}>{message.text}</Alert>}

                    <Stack spacing={3}>
                        <PageSection component="section">
                            <Box sx={{ textAlign: 'center' }}>
                                <Box position="relative" display="inline-block" mb={2}>
                                    <Avatar
                                        src={avatarUrl || undefined}
                                        sx={{ width: 100, height: 100, mx: 'auto', fontSize: 40, bgcolor: 'primary.main' }}
                                    >
                                        {name[0] || '?'}
                                    </Avatar>
                                    <IconButton
                                        color="primary"
                                        component="label"
                                        aria-label="プロフィール画像を変更"
                                        sx={{ position: 'absolute', bottom: 0, right: -10, bgcolor: 'background.paper', boxShadow: 2, '&:hover': { bgcolor: 'background.muted' } }}
                                    >
                                        <input hidden accept="image/*" type="file" onChange={handleAvatarUpload} />
                                        {uploading ? <CircularProgress size={24} /> : <PhotoCamera />}
                                    </IconButton>
                                </Box>
                            </Box>

                            <Box>
                                <Typography component="h2" variant="h6" gutterBottom display="flex" alignItems="center" gap={1}>
                                    <PersonIcon color="primary" /> 基本情報
                                </Typography>
                                <Stack spacing={2} mt={1}>
                                    <TextField label="氏名" value={name} onChange={(e) => setName(e.target.value)} fullWidth required />
                                    {currentOrg && (
                                        <Typography variant="body2" color="text.secondary">所属事業所：{currentOrg.name}／アカウント：{currentOrg.role === 'owner' ? 'オーナー' : 'メンバー'}</Typography>
                                    )}
                                </Stack>
                            </Box>
                        </PageSection>

                        <PageSection component="section">
                            <Typography component="h2" variant="h6" gutterBottom display="flex" alignItems="center" gap={1}>
                                <LockIcon color="primary" /> ログインとセキュリティ
                            </Typography>
                            
                            <Stack spacing={3} mt={2}>
                                <Box>
                                    <Typography component="h3" variant="subtitle1" gutterBottom>メールアドレス変更</Typography>
                                    <Typography variant="body2" mb={1}>現在のメール: {email}</Typography>
                                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ xs: 'stretch', sm: 'flex-start' }}>
                                        <TextField label="新しいメールアドレス" fullWidth size="small" value={newEmail} onChange={e => setNewEmail(e.target.value)} />
                                        <Button variant="outlined" disabled={saving} onClick={handleUpdateEmail} sx={{ flexShrink: 0 }}>変更確認を送信</Button>
                                    </Stack>
                                </Box>

                                <Divider />

                                <Box>
                                    <Typography component="h3" variant="subtitle1" gutterBottom>パスワード変更</Typography>
                                    <Stack spacing={2}>
                                        <TextField label="新しいパスワード" type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} fullWidth size="small" helperText={newPassword ? PASSWORD_POLICY_HINT : ''} />
                                        <TextField label="確認" type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} fullWidth size="small" />
                                    </Stack>
                                </Box>
                                <Box>
                                    <Button variant="contained" startIcon={<SaveIcon />} onClick={handleUpdateProfile} disabled={saving}>
                                        {saving ? '保存中...' : '基本情報・パスワードを保存'}
                                    </Button>
                                </Box>
                            </Stack>
                        </PageSection>

                        <PageSection component="section">
                            <Box>
                                <Typography component="h2" variant="h6" gutterBottom display="flex" alignItems="center" gap={1}>
                                    <LinkIcon color="primary" /> ログイン方法
                                </Typography>
                                <Stack divider={<Divider />} mt={1}>
                                    {['google', 'azure'].map(p => (
                                        <Box key={p} display="flex" justifyContent="space-between" alignItems="center" py={1.5} gap={1} flexWrap="wrap">
                                            <Box display="flex" alignItems="center" gap={2}>
                                                {p === 'google' ? <GoogleLogo /> : <MicrosoftLogo />}
                                                <Typography textTransform="capitalize">{p === 'azure' ? 'Microsoft' : 'Google'}</Typography>
                                            </Box>
                                            {linkedProviders.includes(p) ? <Typography variant="body2" color="text.secondary">連携済</Typography> :
                                            <Button variant="outlined" size="small" onClick={() => handleLinkIdentity(p as 'google' | 'azure')}>連携</Button>}
                                        </Box>
                                    ))}
                                </Stack>
                            </Box>
                        </PageSection>

                        <PageSection component="section">
                            <Typography component="h2" variant="h6" gutterBottom>外部サービスへのアクセス許可</Typography>
                            <Stack spacing={1} alignItems="flex-start">
                                <Typography variant="body2" color="text.secondary">このアカウントで許可したAIアプリを確認・解除できます。</Typography>
                                <Button component={Link} href="/app/ai-connections" variant="outlined" startIcon={<LinkIcon />}>接続済みAIアプリ</Button>
                                {currentOrg && <AppButton variant="text" href="/app/attendance-v2/me/connector">勤怠・給与データの照会許可</AppButton>}
                            </Stack>
                        </PageSection>
                        <PageSection component="section">
                            <Typography component="h2" variant="h6" gutterBottom>勤怠・給与</Typography>
                            <Stack spacing={1} alignItems="flex-start">
                                {currentOrg && <AppButton variant="text" href="/app/attendance-v2">勤怠・給与を開く</AppButton>}
                                <AppButton variant="text" href="/attendance-v2/former">退職後の給与明細を確認</AppButton>
                            </Stack>
                        </PageSection>
                        {currentOrg && <BusinessAlertSettings organizationId={currentOrg.id} organizationName={currentOrg.name} />}



                        <PageSection component="section">
                            <Typography component="h2" variant="h6" color="error" gutterBottom display="flex" alignItems="center" gap={1}>
                                <DeleteForeverIcon /> アカウントの退会
                            </Typography>
                            <Typography variant="body2" mb={2}>
                                {withdrawalNotice}
                            </Typography>
                            <Button color="error" variant="contained" onClick={handleDeleteAccount}>退会する</Button>
                        </PageSection>
                    </Stack>
            </PageBody>
        </PageLayout>
    );
}
