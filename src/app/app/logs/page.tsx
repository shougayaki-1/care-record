'use client';
import { getActionErrorMessage, readActionResult } from '@/utils/actionResult';

import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Box, Button, Divider, MenuItem, Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TableSortLabel, Tabs, TextField, Typography,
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

// Display labels only; raw audit event values and CSV output are unchanged.
// The keys below correspond to existing server audit writers.
const auditActions: Record<string, string> = {
  'account.email_change_request': 'メールアドレス変更申請', 'account.invitation_create': 'アカウント招待',
  'account.password_change': 'パスワード変更', 'account.password_reset': 'パスワード再設定',
  'account.role_update': 'アカウント権限変更', 'account.roles_update': 'アカウントロール変更',
  'account.self_delete_request': '退会申請', 'ai_draft.created': 'AI下書き作成',
  'audit.archive': '監査ログ保全', 'audit.export': '監査ログ出力',
  'auth.login': 'ログイン', 'auth.logout': 'ログアウト', 'auth.register': '登録',
  'backup.cron_run': '自動バックアップ', 'backup.manual_trigger': '手動バックアップ', 'backup.view': 'バックアップ閲覧',
  'client.assignments_update': '利用者の担当者変更', 'client.create': '利用者登録', 'client.form_update': '記録様式変更',
  'client.google_link_update': '利用者のGoogle連携変更', 'client.rename': '利用者名変更', 'client.soft_delete': '利用者の削除',
  'deletion_request.approve': '削除申請の承認', 'deletion_request.create': '削除申請', 'deletion_request.reject': '削除申請の却下',
  'integration.calendar.disconnect': 'Googleカレンダー連携解除', 'integration.calendar.sync': 'Googleカレンダー同期',
  'organization.update': '事業所設定変更', 'report.save': '提供記録保存', 'report.view': '提供記録閲覧',
  'report_image.upload': '記録画像の添付', 'report_image.view': '記録画像の閲覧',
  'role.create': 'ロール作成', 'role.delete': 'ロール削除', 'role.preset_reset': '既定ロールの復元', 'role.update': 'ロール変更',
  'shift.bulk_soft_delete': 'シフト一括削除', 'shift.create': 'シフト作成',
  'shift.time_update': 'シフト時間変更', 'shift.update': 'シフト変更',
  'shift_pattern.create': 'シフトひな形作成', 'shift_pattern.soft_delete': 'シフトひな形削除', 'shift_pattern.update': 'シフトひな形変更',
  'staff.reorder': 'スタッフ並び替え', 'staff.soft_delete': 'スタッフのアーカイブ',
  'staff_position_preset.create': 'スタッフ役職プリセット作成', 'staff_position_preset.delete': 'スタッフ役職プリセット削除',
};
const auditResources: Record<string, string> = {
  account: 'アカウント', auth: '認証', organization: '事業所', report: '提供記録', report_image: '記録画像',
  client: '利用者', shift: 'シフト', shift_pattern: 'シフトひな形', staff: 'スタッフ', role: 'ロール',
  backup: 'バックアップ', audit: '監査ログ', deletion_request: '削除申請',
};
const outcomes: Record<string, string> = { success: '成功', failure: '失敗' };
const cloudSeverityLabels: Record<string, string> = {
  DEFAULT: '既定', DEBUG: 'デバッグ', INFO: '情報', NOTICE: '通知', WARNING: '警告',
  ERROR: 'エラー', CRITICAL: '重大', ALERT: '緊急警告', EMERGENCY: '緊急',
};
function labelFor(labels: Record<string, string>, value: string) {
  return Object.hasOwn(labels, value) ? labels[value] : value;
}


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

  // 操作履歴は本日を初期値にし、必要に応じて過去の期間を選べる。閲覧範囲は既存の監査履歴に従う。
  const [auditFrom, setAuditFrom] = useState(() => todayInTokyo());
  const [auditTo, setAuditTo] = useState(() => todayInTokyo());
  // GCPログはCloud Loggingの反映遅延があるため、初期値は「昨日以前」（昨日〜7日前）にする。
  const [cloudFrom, setCloudFrom] = useState(() => daysAgoInTokyo(7));
  const [cloudTo, setCloudTo] = useState(() => daysAgoInTokyo(1));
  const [cloudSeverity, setCloudSeverity] = useState<CloudLogFilters['severity']>(null);
  const cloudRequest = useRef(0);
  const [cloudStatus, setCloudStatus] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  const cloudReversed = Boolean(cloudFrom && cloudTo && cloudFrom > cloudTo);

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
    if (cloudReversed) return;
    const requestId = ++cloudRequest.current;
    setMessage(null);
    setCloudResult(null);
    setCloudStatus('loading');
    try {
      const data = await readActionResult(listCloudLogEntries(orgId, {
        from: cloudFrom ? new Date(`${cloudFrom}T00:00:00+09:00`).toISOString() : null,
        to: cloudTo ? new Date(`${cloudTo}T23:59:59+09:00`).toISOString() : null,
        severity: cloudSeverity,
      }));
      if (requestId === cloudRequest.current) { setCloudResult({ orgId, entries: data }); setCloudStatus('ready'); }
    } catch (e) {
      if (requestId === cloudRequest.current) { setCloudStatus('failed'); setMessage(getActionErrorMessage(e, 'システム稼働ログを取得できませんでした')); }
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
      <InnerPageHeader icon={<ListAltIcon />} title={tab === 'audit' ? '操作履歴' : 'システム稼働ログ'} />
      <PageBody maxWidth={false}>
        <Stack spacing={2}>
          {message && <Alert severity="error">{message}</Alert>}
          <PageSection sx={{ py: 0 }}>
            <Tabs aria-label="ログの種類" value={tab} onChange={(_, value) => setTab(value)} variant="scrollable" allowScrollButtonsMobile>
              <Tab value="audit" label="操作履歴" id="audit-log-tab" aria-controls="audit-log-panel" icon={<ListAltIcon fontSize="small" />} iconPosition="start" />
              <Tab value="cloud" label="システム稼働ログ" id="cloud-log-tab" aria-controls="cloud-log-panel" icon={<CloudQueueIcon fontSize="small" />} iconPosition="start" />
            </Tabs>
            <Divider />
            <Box role="tabpanel" id={tab + '-log-panel'} aria-labelledby={tab + '-log-tab'} sx={{ minWidth: 0 }}>
            {tab === 'cloud' && <Typography color="text.secondary" variant="body2" sx={{ pt: 2, px: 2 }}>
              運用確認用です。業務上の操作履歴とは別の記録を表示します。
            </Typography>}
            {tab === 'audit' ? (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap flexWrap="wrap" alignItems={{ sm: 'center' }} sx={{ p: 2 }}>
                <TextField label="開始日" type="date" size="small" value={auditFrom} onChange={(e) => setAuditFrom(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
                <TextField label="終了日" type="date" size="small" value={auditTo} onChange={(e) => setAuditTo(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
                <Button variant="outlined" disabled={reversed} onClick={fetchAudit}>絞り込み</Button>
                <Button variant="contained" disabled={Boolean(blocked)} onClick={handleExport}>CSVエクスポート</Button>
              </Stack>
            ) : (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap flexWrap="wrap" alignItems={{ sm: 'center' }} sx={{ p: 2 }}>
                <TextField label="開始日" type="date" size="small" value={cloudFrom} onChange={(e) => setCloudFrom(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
                <TextField label="終了日" type="date" size="small" value={cloudTo} onChange={(e) => setCloudTo(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
                <TextField select label="重大度（以上）" size="small" value={cloudSeverity ?? ''}
                  onChange={(e) => setCloudSeverity((['INFO', 'WARNING', 'ERROR', 'CRITICAL'] as const).find((value) => value === e.target.value) ?? null)}>
                  <MenuItem value="">すべて</MenuItem>
                  <MenuItem value="INFO">情報</MenuItem>
                  <MenuItem value="WARNING">警告</MenuItem>
                  <MenuItem value="ERROR">エラー</MenuItem>
                  <MenuItem value="CRITICAL">重大</MenuItem>
                </TextField>
                <Button variant="outlined" disabled={cloudReversed || cloudStatus === 'loading'} onClick={fetchCloud}>絞り込み</Button>
                {cloudReversed && <Typography role="status" color="error.main" variant="body2">開始日を終了日以前にしてください。</Typography>}
              </Stack>
            )}
            {tab === 'audit' && (
              <Box role="status" sx={{ px: 2, pb: 1 }}>
                {applied && <div>適用済み期間：{applied.from || '指定なし'} 〜 {applied.to || '指定なし'}</div>}
                {applied && blocked && <div>一覧は前回取得した期間の結果です。</div>}
                {blocked && <div>CSV出力不可：{blocked}</div>}
              </Box>
            )}
            <Divider />
            {tab === 'audit' ? (
              <TableContainer tabIndex={0} aria-label="操作履歴一覧">
              <Table aria-label="操作履歴一覧" sx={{ minWidth: '40rem' }}>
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
                    <TableRow><TableCell colSpan={5} align="center">{applied ? 'ログはありません'
                      : status === 'pending' ? '操作履歴を取得中です' : status === 'failed' ? '取得できませんでした' : '未取得'}</TableCell></TableRow>
                  ) : sortedAuditLogs.map((log) => (
                    <TableRow key={log.id}>
                      <TableCell>{new Date(log.created_at).toLocaleString()}</TableCell>
                      <TableCell>{log.profiles?.name || '不明'}</TableCell>
                      <TableCell>{labelFor(auditActions, log.action_type)}</TableCell>
                      <TableCell>
                        {labelFor(auditResources, log.resource_type || '-')}
                        <Box component="details" sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>
                          <Typography component="summary" variant="body2" color="text.secondary" sx={{ cursor: 'pointer' }}>監査詳細</Typography>
                          {Object.hasOwn(auditActions, log.action_type) && <Typography variant="body2">操作コード：{log.action_type}</Typography>}
                          <Typography variant="body2">対象種別：{log.resource_type || '-'}</Typography>
                          <Typography variant="body2">対象ID：{log.resource_id || '-'}</Typography>
                          <Typography variant="body2">結果コード：{log.outcome ?? '記録なし'}</Typography>
                        </Box>
                      </TableCell>
                      <TableCell>{log.outcome ? labelFor(outcomes, log.outcome) : '記録なし'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              </TableContainer>
            ) : (
              <TableContainer tabIndex={0} aria-label="システム稼働ログ一覧" sx={{ maxWidth: '44rem' }}>
              <Table aria-label="システム稼働ログ一覧">
                <caption>この事業所の日時と重大度のみ、最大100件を表示します。</caption>
                <TableHead>
                  <TableRow>
                    <TableCell>日時</TableCell>
                    <TableCell>重大度</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {cloudStatus !== 'ready' ? (
                    <TableRow><TableCell colSpan={2} align="center" role="status">{cloudStatus === 'loading' ? '稼働ログを取得中です' : cloudStatus === 'failed' ? '取得できませんでした' : '未取得'}</TableCell></TableRow>
                  ) : cloudLogs.length === 0 ? (
                    <TableRow><TableCell colSpan={2} align="center">該当する稼働ログはありません</TableCell></TableRow>
                  ) : cloudLogs.map((log, index) => (
                    <TableRow key={`${log.timestamp}-${index}`}>
                      <TableCell>{log.timestamp ? new Date(log.timestamp).toLocaleString() : '-'}</TableCell>
                      <TableCell title={log.severity}>{labelFor(cloudSeverityLabels, log.severity)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              </TableContainer>
            )}
            {tab === 'cloud' && cloudStatus === 'failed' && <Typography variant="body2" color="text.secondary" sx={{ py: 1.5, px: 2 }}>
              もう一度絞り込んでください。操作履歴の取得状況とは別です。
            </Typography>}
            </Box>
            <Box role="tabpanel" hidden id={tab === 'audit' ? 'cloud-log-panel' : 'audit-log-panel'}
              aria-labelledby={tab === 'audit' ? 'cloud-log-tab' : 'audit-log-tab'} />
          </PageSection>
        </Stack>
      </PageBody>
    </PageLayout>
  );
}
