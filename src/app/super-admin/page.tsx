// app/super-admin/page.tsx
'use client';

import { getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';

import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { useCallback, useEffect, useState } from 'react';
import { AppButton, PageHeader, SectionCard } from '@/components/ui';
import {
    Box, Table, TableBody, TableCell,
    TableContainer, TableHead, TableRow, Chip,
    CircularProgress, Alert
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
                    <TableContainer role="region" aria-label="事業所一覧" tabIndex={0}>
                        <Table>
                            <TableHead sx={{ bgcolor: 'background.muted' }}>
                                <TableRow>
                                    <TableCell sx={{ fontWeight: 'bold' }}>事業所名</TableCell>
                                    <TableCell sx={{ fontWeight: 'bold' }}>登録日</TableCell>
                                    <TableCell align="center" sx={{ fontWeight: 'bold' }}>最終選択先のプロフィール数</TableCell>
                                    <TableCell align="center" sx={{ fontWeight: 'bold' }}>利用者数</TableCell>
                                    <TableCell align="center" sx={{ fontWeight: 'bold' }}>状態</TableCell>
                                    <TableCell align="center" sx={{ fontWeight: 'bold' }}>顧客データ</TableCell>
                                </TableRow>
                            </TableHead>
                            <TableBody>
                                {orgs.length === 0 ? (
                                    <TableRow>
                                        <TableCell colSpan={6} align="center" sx={{ py: 5, color: 'text.secondary' }}>
                                            登録されている事業所はありません
                                        </TableCell>
                                    </TableRow>
                                ) : !error && (
                                    orgs.map((org) => (
                                        <TableRow key={org.id} hover>
                                            <TableCell sx={{ fontWeight: 'bold', fontSize: '1.1rem', overflowWrap: 'anywhere', minWidth: '8em' }}>{org.name}</TableCell>
                                            <TableCell>{new Date(org.createdAt).toLocaleDateString()}</TableCell>
                                            <TableCell align="center">
                                                <Chip label={org.staffCount === null ? '不明' : `${org.staffCount} 件`} size="small" />
                                            </TableCell>
                                            <TableCell align="center">
                                                <Chip label={`${org.clientCount} 名`} size="small" />
                                            </TableCell>
                                            <TableCell align="center">
                                                <Chip label="稼働中" color="success" size="small" variant="outlined" />
                                            </TableCell>
                                            <TableCell align="center">
                                                <Chip label="アクセス不可" size="small" variant="outlined" />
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
