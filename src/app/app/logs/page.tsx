'use client';
import { getActionErrorMessage, readActionResult } from '@/utils/actionResult';

import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Box, Button, Chip, Divider, MenuItem, Stack, Tab, Table, TableBody, TableCell, TableHead, TableRow, TableSortLabel, Tabs, TextField,
} from '@/components/ui/mui';
import ListAltIcon from '@mui/icons-material/ListAlt';
import CloudQueueIcon from '@mui/icons-material/CloudQueue';
import { InnerPageHeader, PageBody, PageLayout, PageSection, TablePageSkeleton } from '@/components/ui';
import { useWorkspace } from '@/context/WorkspaceContext';
import { exportAuditLogsCsv, getAuditLogs, listCloudLogEntries, type CloudLogEntry, type CloudLogFilters } from '@/app/actions/organization';
import { checkManagementPermission } from '@/utils/permissions';

type AuditLog = {
  id: string;
  created_at: string;
  action_type: string;
  resource_id: string | null;
  resource_type?: string | null;
  outcome?: string | null;
  profiles: { name: string } | null;
};

type AuditSortColumn = 'created_at' | 'actor' | 'action_type' | 'resource' | 'outcome';

function formatTokyoDate(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

function todayInTokyo(): string {
  return formatTokyoDate(new Date());
}

function daysAgoInTokyo(days: number): string {
  return formatTokyoDate(new Date(Date.now() - days * 24 * 60 * 60 * 1000));
}

export default function LogsPage() {
  const { currentOrg, loading, userId } = useWorkspace();
  if (loading || !currentOrg || !userId) return <TablePageSkeleton />;
  if (!checkManagementPermission(currentOrg.effectivePermissions, 'auditLogs')) {
    return <Box p={3}><Alert severity="warning">操作ログを閲覧する権限がありません。</Alert></Box>;
  }
  return <WorkspaceLogs key={`${currentOrg.id}:${userId}`} orgId={currentOrg.id} />;
}

function period(from: string, to: string) {
  return {
    from: from ? new Date(`${from}T00:00:00+09:00`).toISOString() : null,
    to: to ? new Date(`${to}T23:59:59+09:00`).toISOString() : null,
  };
}

function WorkspaceLogs({ orgId }: { orgId: string }) {
  const [tab, setTab] = useState<'audit' | 'cloud'>('audit');

  // 監査ログ(Supabase)は実質的に本日分しか残らないため、初期値は「本日」に固定。ピッカー自体は残し、必要なら過去日にも変更可能にする。
  const [auditFrom, setAuditFrom] = useState(() => todayInTokyo());
  const [auditTo, setAuditTo] = useState(() => todayInTokyo());
  // GCPログはCloud Loggingの反映遅延があるため、初期値は「昨日以前」（昨日〜7日前）にする。
  const [cloudFrom, setCloudFrom] = useState(() => daysAgoInTokyo(7));
  const [cloudTo, setCloudTo] = useState(() => daysAgoInTokyo(1));
  const [cloudSeverity, setCloudSeverity] = useState<CloudLogFilters['severity']>(null);
  const cloudRequest = useRef(0);

  const auditRequest = useRef(0);
  const [applied, setApplied] = useState<{ from: string; to: string; rows: AuditLog[] } | null>(null);
  const [status, setStatus] = useState<'pending' | 'ready' | 'failed'>('pending');
  const reversed = Boolean(auditFrom && auditTo && auditFrom > auditTo);
  const blocked = reversed ? '開始日を終了日以前にしてください。'
    : status === 'pending' ? '取得中です。'
    : status === 'failed' ? '取得に失敗しました。もう一度絞り込んでください。'
    : !applied || applied.from !== auditFrom || applied.to !== auditTo ? '期間が未適用です。絞り込んでください。'
    : null;
  const [cloudResult, setCloudResult] = useState<{ orgId: string; entries: CloudLogEntry[] } | null>(null);
  const cloudLogs = cloudResult && cloudResult.orgId === orgId ? cloudResult.entries : [];
  const [message, setMessage] = useState<string | null>(null);

  const [auditOrder, setAuditOrder] = useState<'asc' | 'desc'>('desc');
  const [auditOrderBy, setAuditOrderBy] = useState<AuditSortColumn>('created_at');

  useLayoutEffect(() => () => {
    auditRequest.current++;
    cloudRequest.current++;
  }, [tab]);

  const fetchAudit = async () => {
    if (reversed) return;
    const request = ++auditRequest.current;
    setStatus('pending');
    setMessage(null);
    try {
      const data = await readActionResult(getAuditLogs(orgId, period(auditFrom, auditTo)));
      if (request !== auditRequest.current) return;
      setApplied({ from: auditFrom, to: auditTo, rows: (data as unknown as AuditLog[]) || [] });
      setStatus('ready');
    } catch (e) {
      if (request !== auditRequest.current) return;
      setStatus('failed');
      setMessage(getActionErrorMessage(e, '監査ログを取得できませんでした'));
    }
  };

  const fetchCloud = async () => {
    const requestId = ++cloudRequest.current;
    setMessage(null);
    setCloudResult(null);
    try {
      const data = await readActionResult(listCloudLogEntries(orgId, {
        from: cloudFrom ? new Date(`${cloudFrom}T00:00:00+09:00`).toISOString() : null,
        to: cloudTo ? new Date(`${cloudTo}T23:59:59+09:00`).toISOString() : null,
        severity: cloudSeverity,
      }));
      if (requestId === cloudRequest.current) setCloudResult({ orgId, entries: data });
    } catch (e) {
      if (requestId === cloudRequest.current) setMessage(getActionErrorMessage(e, 'GCPログを取得できませんでした'));
    }
  };

  const fetchActiveTab = useEffectEvent(() => {
    if (tab === 'audit') return fetchAudit();
    return fetchCloud();
  });

  // タブが開かれたタイミングで自動的に絞り込みボタンを押した状態にする(手動クリック不要)
  useEffect(() => {
    let active = true;
    queueMicrotask(() => { if (active) void fetchActiveTab(); });
    return () => { active = false; };
  }, [tab]);

  const handleExport = async () => {
    if (blocked || !applied) return;
    const request = auditRequest.current;
    setMessage(null);
    try {
      const { filename, csv } = await readActionResult(exportAuditLogsCsv(orgId, period(applied.from, applied.to)));
      if (request !== auditRequest.current) return;
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
      try {
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.click();
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch (e) {
      if (request === auditRequest.current) setMessage(getActionErrorMessage(e, 'CSVを出力できませんでした'));
    }
  };

  const handleAuditSort = (column: AuditSortColumn) => {
    if (auditOrderBy === column) {
      setAuditOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setAuditOrderBy(column);
      setAuditOrder('asc');
    }
  };

  const sortedAuditLogs = useMemo(() => {
    const getValue = (log: AuditLog): string => {
      switch (auditOrderBy) {
        case 'actor': return log.profiles?.name || '不明';
        case 'action_type': return log.action_type || '';
        case 'resource': return `${log.resource_type || ''}/${log.resource_id || ''}`;
        case 'outcome': return log.outcome || 'success';
        default: return log.created_at;
      }
    };
    const sorted = [...(applied?.rows ?? [])].sort((a, b) => {
      const va = getValue(a);
      const vb = getValue(b);
      if (va < vb) return -1;
      if (va > vb) return 1;
      return 0;
    });
    return auditOrder === 'asc' ? sorted : sorted.reverse();
  }, [applied, auditOrder, auditOrderBy]);

  return (
    <PageLayout>
      <InnerPageHeader icon={<ListAltIcon />} title="ログ" />
      <PageBody>
        <Stack spacing={2}>
          {message && <Alert severity="error">{message}</Alert>}
          <PageSection sx={{ py: 0 }}>
            <Tabs value={tab} onChange={(_, value) => setTab(value)} variant="scrollable" allowScrollButtonsMobile>
              <Tab value="audit" label="監査ログ" icon={<ListAltIcon fontSize="small" />} iconPosition="start" />
              <Tab value="cloud" label="GCPログ" icon={<CloudQueueIcon fontSize="small" />} iconPosition="start" />
            </Tabs>
            <Divider />
            {tab === 'audit' ? (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} sx={{ p: 2 }}>
                <TextField label="開始日" type="date" size="small" value={auditFrom} onChange={(e) => setAuditFrom(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
                <TextField label="終了日" type="date" size="small" value={auditTo} onChange={(e) => setAuditTo(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
                <Button variant="outlined" disabled={reversed} onClick={fetchAudit}>絞り込み</Button>
                <Box sx={{ flexGrow: 1 }} />
                <Button variant="contained" disabled={Boolean(blocked)} onClick={handleExport}>CSVエクスポート</Button>
              </Stack>
            ) : (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} sx={{ p: 2 }}>
                <TextField label="開始日" type="date" size="small" value={cloudFrom} onChange={(e) => setCloudFrom(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
                <TextField label="終了日" type="date" size="small" value={cloudTo} onChange={(e) => setCloudTo(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
                <TextField select label="最低重大度" size="small" value={cloudSeverity ?? ''}
                  onChange={(e) => setCloudSeverity((['INFO', 'WARNING', 'ERROR', 'CRITICAL'] as const).find((value) => value === e.target.value) ?? null)}>
                  <MenuItem value="">すべて</MenuItem>
                  <MenuItem value="INFO">INFO</MenuItem>
                  <MenuItem value="WARNING">WARNING</MenuItem>
                  <MenuItem value="ERROR">ERROR</MenuItem>
                  <MenuItem value="CRITICAL">CRITICAL</MenuItem>
                </TextField>
                <Button variant="outlined" onClick={fetchCloud}>絞り込み</Button>
              </Stack>
            )}
            {tab === 'audit' && (
              <Box role="status" sx={{ px: 2, pb: 1 }}>
                {applied && <div>適用済み期間：{applied.from || '指定なし'} 〜 {applied.to || '指定なし'}</div>}
                {blocked && <div>CSV出力不可：{blocked}</div>}
              </Box>
            )}
            <Divider />
            {tab === 'audit' ? (
              <Table>
                <TableHead>
                  <TableRow>
                    <TableCell sortDirection={auditOrderBy === 'created_at' ? auditOrder : false}>
                      <TableSortLabel active={auditOrderBy === 'created_at'} direction={auditOrderBy === 'created_at' ? auditOrder : 'asc'} onClick={() => handleAuditSort('created_at')}>日時</TableSortLabel>
                    </TableCell>
                    <TableCell sortDirection={auditOrderBy === 'actor' ? auditOrder : false}>
                      <TableSortLabel active={auditOrderBy === 'actor'} direction={auditOrderBy === 'actor' ? auditOrder : 'asc'} onClick={() => handleAuditSort('actor')}>操作者</TableSortLabel>
                    </TableCell>
                    <TableCell sortDirection={auditOrderBy === 'action_type' ? auditOrder : false}>
                      <TableSortLabel active={auditOrderBy === 'action_type'} direction={auditOrderBy === 'action_type' ? auditOrder : 'asc'} onClick={() => handleAuditSort('action_type')}>操作内容</TableSortLabel>
                    </TableCell>
                    <TableCell sortDirection={auditOrderBy === 'resource' ? auditOrder : false}>
                      <TableSortLabel active={auditOrderBy === 'resource'} direction={auditOrderBy === 'resource' ? auditOrder : 'asc'} onClick={() => handleAuditSort('resource')}>対象</TableSortLabel>
                    </TableCell>
                    <TableCell sortDirection={auditOrderBy === 'outcome' ? auditOrder : false}>
                      <TableSortLabel active={auditOrderBy === 'outcome'} direction={auditOrderBy === 'outcome' ? auditOrder : 'asc'} onClick={() => handleAuditSort('outcome')}>結果</TableSortLabel>
                    </TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {sortedAuditLogs.length === 0 ? (
                    <TableRow><TableCell colSpan={5} align="center">{applied ? 'ログはありません' : '未取得'}</TableCell></TableRow>
                  ) : sortedAuditLogs.map((log) => (
                    <TableRow key={log.id}>
                      <TableCell>{new Date(log.created_at).toLocaleString()}</TableCell>
                      <TableCell>{log.profiles?.name || '不明'}</TableCell>
                      <TableCell>{log.action_type}</TableCell>
                      <TableCell>{log.resource_type || '-'} / {log.resource_id || '-'}</TableCell>
                      <TableCell><Chip label={log.outcome || 'success'} size="small" /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <Table>
                <caption>GCPログの本文は表示しません。この事業所の日時・重大度を最大100件表示します。</caption>
                <TableHead>
                  <TableRow>
                    <TableCell>日時</TableCell>
                    <TableCell>重大度</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {cloudLogs.length === 0 ? (
                    <TableRow><TableCell colSpan={2} align="center">GCPログはありません</TableCell></TableRow>
                  ) : cloudLogs.map((log, index) => (
                    <TableRow key={`${log.timestamp}-${index}`}>
                      <TableCell>{log.timestamp ? new Date(log.timestamp).toLocaleString() : '-'}</TableCell>
                      <TableCell><Chip label={log.severity} size="small" /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </PageSection>
        </Stack>
      </PageBody>
    </PageLayout>
  );
}
