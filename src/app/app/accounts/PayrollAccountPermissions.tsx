'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Box, CircularProgress, Stack, Typography } from '@/components/ui/mui';
import { AppButton, SectionCard } from '@/components/ui';
import { listPayrollAccountPermissions, savePayrollAccountPermission } from '@/app/actions/payrollAccountPermissions';
import { payrollAccessLevel, type PayrollAccessLevel, type PayrollAccountPermission } from '@/features/attendance-payroll/accountPermission';
import { getActionErrorMessage, readActionResult } from '@/utils/actionResult';
import type { AccountProfile } from './types';

const LABEL: Record<PayrollAccessLevel, string> = { none: '権限なし', read: '給与閲覧', manage: '給与管理（閲覧を含む）' };

export function PayrollAccountPermissions({ orgId, accounts }: { orgId: string; accounts: AccountProfile[] }) {
  const [rows, setRows] = useState<PayrollAccountPermission[] | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [targetId, setTargetId] = useState('');
  const [next, setNext] = useState<PayrollAccessLevel>('none');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const mounted = useRef(false);
  const accountById = new Map(accounts.filter(a => a.status === 'active').map(a => [a.id, a]));
  const target = rows?.find(row => row.membership_id === targetId);
  const read = useCallback(async () => readActionResult(listPayrollAccountPermissions(orgId)), [orgId]);
  const reload = useCallback(async () => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setRows(null);
    setStatus('');
    setError('');
    try {
      const result = await read();
      if (mounted.current) {
        setRows(result);
        setTargetId('');
      }
    } catch (err) {
      if (mounted.current) setError(getActionErrorMessage(err));
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }, [read]);
  useEffect(() => {
    mounted.current = true;
    void Promise.resolve().then(() => { if (mounted.current) return reload(); });
    return () => { mounted.current = false; };
  }, [reload]);

  const save = async () => {
    if (pending.current || !target || target.is_owner || !accountById.has(target.user_id)
      || (!target.is_available && next !== 'none') || next === target.access_level) return;
    pending.current = true;
    setBusy(true);
    setError('');
    setStatus('');
    let resultError = '';
    try {
      await readActionResult(savePayrollAccountPermission(orgId, target.membership_id, target.access_level, next));
    } catch (err) {
      resultError = getActionErrorMessage(err);
    }
    // Always refresh, including a failed/uncertain request; never resend blindly.
    try {
      const actual = await read();
      if (!mounted.current) return;
      setRows(actual);
      const current = actual.find(row => row.membership_id === target.membership_id);
      setTargetId(current ? target.membership_id : '');
      setNext(current?.access_level ?? 'none');
      if (resultError) setError(resultError);
      else if (current?.access_level === next) setStatus('給与権限を保存しました');
      else setError('保存後の権限が変更されています。現在の設定を確認してください');
    } catch {
      if (mounted.current) {
        setRows(null);
        setError('現在の給与権限を確認できません。再読み込みしてから確認してください');
      }
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  return <SectionCard sx={{ p: 2, mt: 2 }}>
    <Stack spacing={2}>
      <Box>
        <Typography variant="h6">給与権限</Typography>
        <Typography variant="body2">オーナーは給与管理権限を持ちます。他の参加済みアカウントには必要な権限のみ設定してください。</Typography>
      </Box>
      <Alert severity="info">ここでの設定は新しい給与機能の準備用です。現在の勤怠V2の利用権限や給与データに対するアクセスは変更しません。</Alert>
      {error && <Alert severity="error">{error}</Alert>}
      {status && <Alert severity="success">{status}</Alert>}
      {busy && !rows && <CircularProgress size={24} />}
      {rows && <>
        <label htmlFor="payroll-permission-account">アカウント</label>
        <Box component="select" id="payroll-permission-account" value={targetId}
          disabled={busy} sx={{ p: 1, font: 'inherit', minWidth: 0, width: '100%' }}
          onChange={e => {
            const row = rows.find(row => row.membership_id === e.target.value);
            setTargetId(row?.membership_id ?? '');
            setNext(row?.access_level ?? 'none');
            setStatus('');
            setError('');
          }}>
          <option value="">アカウントを選択</option>
          {rows.filter(row => accountById.has(row.user_id)).map(row => {
            const account = accountById.get(row.user_id)!;
            return <option key={row.membership_id} value={row.membership_id}>{account.name}{account.email ? `（${account.email}）` : account.staffName ? `（${account.staffName}）` : ''}：{LABEL[row.access_level]}</option>;
          })}
        </Box>
        {target && target.is_owner && <Typography variant="body2">オーナーの給与管理権限は事業所の所属状態から決まります。</Typography>}
        {target && !target.is_owner && <>
          {!target.is_available && <Alert severity="warning">現在利用できないアカウントです。既存権限の解除のみ可能です。</Alert>}
          <label htmlFor="payroll-permission-level">給与権限の種類</label>
          <Box component="select" id="payroll-permission-level" value={next}
            disabled={busy} sx={{ p: 1, font: 'inherit', width: '100%' }}
            onChange={e => {
              const parsed = payrollAccessLevel.safeParse(e.target.value);
              if (parsed.success) setNext(parsed.data);
            }}>
            {Object.entries(LABEL).map(([value, label]) => <option key={value} value={value} disabled={!target.is_available && value !== 'none'}>{label}</option>)}
          </Box>
          <AppButton disabled={busy || next === target.access_level || (!target.is_available && next !== 'none')} onClick={() => void save()}>給与権限を保存</AppButton>
        </>}
      </>}
      <AppButton intent="secondary" variant="text" disabled={busy} onClick={() => void reload()}>給与権限を再読み込み</AppButton>
    </Stack>
  </SectionCard>;
}
