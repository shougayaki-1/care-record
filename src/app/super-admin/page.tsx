// app/super-admin/page.tsx
'use client';

import { getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';

import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { useCallback, useEffect, useState } from 'react';
import { AppButton, AppTextField, PageHeader, SectionCard } from '@/components/ui';
import {
    Box, Table, TableBody, TableCell,
    TableContainer, TableHead, TableRow,
    CircularProgress, Alert, Stack, Typography
} from '@/components/ui/mui';
import RefreshIcon from '@mui/icons-material/Refresh';
import { getAllOrganizations } from '@/app/actions/super-admin';

type Organization = {
    id: string;
    name: string;
    createdAt: string;
    staffCount: number | null;
    clientCount: number;
};

export default function SuperAdminDashboard() {
    const [orgs, setOrgs] = useState<Organization[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [errorCause, setErrorCause] = useState<unknown>(null);
    const [search, setSearch] = useState('');
    const query = search.normalize('NFKC').trim().toLocaleLowerCase();
    const visibleOrgs = orgs.filter(org => org.name.normalize('NFKC').toLocaleLowerCase().includes(query));

    const fetchData = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const data = await readActionResult(getAllOrganizations());
            setOrgs(data);
        } catch (error: unknown) {
            console.error(error);
            setErrorCause(error);
            setError(getActionErrorMessage(error, 'データの取得に失敗しました。管理者権限や環境変数を確認してください。'));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        queueMicrotask(() => void fetchData());
    }, [fetchData]);

    return (
        <Box>
            <PageHeader
                title="事業所管理"
                actions={
                    <AppButton variant="outlined" intent="secondary" startIcon={<RefreshIcon />} onClick={fetchData} disabled={loading}>
                        更新
                    </AppButton>
                }
            />

            {error && <Alert severity="error" sx={{ mb: 2 }} action={needsActionRecovery(errorCause) ? <RecoveryLogoutButton /> : undefined}>{error}</Alert>}

            {loading ? (
                <Box display="flex" justifyContent="center" p={5}><CircularProgress /></Box>
            ) : !error && (
                <SectionCard sx={{ minWidth: 0, p: 0 }}>
                    {orgs.length > 0 && <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ alignItems: { xs: 'stretch', sm: 'center' }, p: 2 }}>
                        <AppTextField type="search" label="事業所名で検索" value={search} onChange={event => setSearch(event.target.value)} size="small" />
                        <Typography variant="body2" color="text.secondary" role="status">{visibleOrgs.length}件 / {orgs.length}件</Typography>
                    </Stack>}
                    <TableContainer role="region" aria-label="事業所一覧" tabIndex={0}>
                        <Table>
                            <TableHead>
                                <TableRow>
                                    <TableCell>事業所名</TableCell>
                                    <TableCell>登録日</TableCell>
                                    <TableCell align="center">最終選択先のプロフィール数</TableCell>
                                    <TableCell align="center">利用者数</TableCell>
                                    <TableCell align="center">状態</TableCell>
                                    <TableCell align="center">顧客データ</TableCell>
                                </TableRow>
                            </TableHead>
                            <TableBody>
                                {visibleOrgs.length === 0 ? (
                                    <TableRow>
                                        <TableCell colSpan={6} align="center" sx={{ py: 5, color: 'text.secondary' }}>
                                            {orgs.length === 0 ? '登録されている事業所はありません' : '検索条件に一致する事業所がありません'}
                                        </TableCell>
                                    </TableRow>
                                ) : !error && (
                                    visibleOrgs.map((org) => (
                                        <TableRow key={org.id} hover>
                                            <TableCell sx={{ overflowWrap: 'anywhere', minWidth: '8em' }}>{org.name}</TableCell>
                                            <TableCell>{new Date(org.createdAt).toLocaleDateString()}</TableCell>
                                            <TableCell align="center">
                                                {org.staffCount === null ? '不明' : `${org.staffCount} 件`}
                                            </TableCell>
                                            <TableCell align="center">
                                                {`${org.clientCount} 名`}
                                            </TableCell>
                                            <TableCell align="center">
                                                稼働中
                                            </TableCell>
                                            <TableCell align="center">
                                                アクセス不可
                                            </TableCell>
                                        </TableRow>
                                    ))
                                )}
                            </TableBody>
                        </Table>
                    </TableContainer>
                </SectionCard>
            )}
        </Box>
    );
}
