'use client';

import { useCallback, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  AppButton, CheckboxGroupField, DataTable, MonthField, PageBody, PageHeader, PageLayout, SectionCard,
  SelectField, StatusChip,
} from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { useConfirm } from '@/components/ui/ConfirmProvider';
import { useRecordQuery } from '@/hooks/useRecordQuery';
import { applyPayrollOperation, getPayrollRegister, getPayrollTarget } from '@/app/actions/normalPayroll';
import { readActionResult } from '@/utils/actionResult';
import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import {
  contractRange, heldMessage, periodOf, personLabel, resultNotice, rowKey, stateLabel, unknownNotice, validMonth,
  yen, type Notice,
} from '@/features/attendance/payroll/presentation';
import {
  payrollHref, payrollLocation, payrollReturnQuery, periodKey, periodLabel, type PayrollLocation,
} from '@/features/attendance/payroll/location';
import type { Adoption, PayrollRegister, Row } from '@/features/attendance/payroll/schema';
import { LoadState, renderQueryError, usePayrollWorkspace } from '@/features/attendance/payroll/workspace';
import { PayrollTarget } from './PayrollTarget';

type Choice = { adoption: Adoption; gross: number };
const pageSize = 12;
const noStaff = 'all';

export function PayrollRegisterPage() {
  const workspace = usePayrollWorkspace();
  if (!workspace) return null;
  return <Register key={workspace.key} org={workspace.org} />;
}

function Register({ org }: { org: string }) {
  const scope = payrollLocation(useSearchParams());
  const { month, staff, filter } = scope;
  const [open, setOpen] = useState('');
  const [selected, setSelected] = useState<Record<string, Choice>>({});
  const [results, setResults] = useState<Record<string, Notice>>({});
  const [busy, setBusy] = useState(false);
  const confirm = useConfirm();
  // useRecordQuery subscribes by loader identity.
  const load = useCallback(() => readActionResult(getPayrollRegister(org, month)), [org, month]);
  const query = useRecordQuery<PayrollRegister | null>({
    organizationId: org, queryKey: 'payroll-' + month, empty: null, load, onError: renderQueryError,
  });
  const rows = query.data?.rows ?? [];
  const people = Array.from(new Map(rows.map(row => [row.staffId, row])).values());
  const periods = Array.from(new Set(rows.map(periodKey)));
  if (filter !== 'all' && !periods.includes(filter)) periods.push(filter);
  const filtered = rows.filter(row => (staff === noStaff || row.staffId === staff)
    && (filter === 'all' || periodKey(row) === filter));
  const page = Math.min(scope.page, Math.max(0, Math.ceil(filtered.length / pageSize) - 1));
  const back = payrollReturnQuery({ ...scope, page });
  const visible = filtered.slice(page * pageSize, (page + 1) * pageSize);
  const active = visible.find(row => rowKey(row) === open);
  const chosen = visible.filter(row => row.canManage && selected[rowKey(row)]);
  const canEdit = rows.some(row => row.canManage);
  const locked = busy || query.loading;

  function changeScope(changes: Partial<PayrollLocation>) {
    window.history.replaceState(null, '', payrollHref({ ...scope, page: 0, ...changes }));
    setOpen('');
    setSelected({});
    setResults({});
  }

  async function check(row: Row) {
    const key = rowKey(row);
    const period = periodOf(row);
    if (busy || !period) return;
    if (selected[key]) {
      const next = { ...selected };
      delete next[key];
      setSelected(next);
      return;
    }
    const lifetime = captureWorkspaceSession();
    setBusy(true);
    try {
      // Resolve *one* checked row, then pin exactly that viewed version for the
      // batch. Never silently replace a stale choice with a newer calculation.
      const item = await readActionResult(getPayrollTarget(org, period));
      if (lifetime.aborted) return;
      const stage = item.state === 'reviewed' ? 'finalize' : item.canPublish ? 'release' : null;
      if (!stage || !item.canManage || !item.pin || !item.detail) {
        const text = item.reason ? heldMessage(item.reason)
          : item.state === 'published' ? '公開済みです。'
          : item.state === 'finalized' ? heldMessage('recipient') : '計算・履歴から給与を確認してください。';
        setResults({ ...results, [key]: { severity: 'info', text } });
        return;
      }
      const adoption = { ...period, stage, pin: item.pin, statementId: item.history[0]?.id ?? null,
        request: crypto.randomUUID() } satisfies Adoption;
      setSelected({ ...selected, [key]: { adoption, gross: item.detail.gross } });
      setResults({ ...results, [key]: { severity: 'info',
        text: (stage === 'finalize' ? '確定対象　' : '公開対象　') + yen(item.detail.gross) } });
    } catch {
      if (!lifetime.aborted) setResults({ ...results, [key]: { severity: 'warning', text: '対象を確認できません。再読してください。' } });
    } finally {
      if (!lifetime.aborted) setBusy(false);
    }
  }

  async function batch(stage: 'finalize' | 'release') {
    const targets = chosen.filter(row => selected[rowKey(row)].adoption.stage === stage);
    if (locked || !targets.length) return;
    const lifetime = captureWorkspaceSession();
    const verb = stage === 'finalize' ? '確定' : '本人に公開';
    setBusy(true);
    try {
      const proceed = await confirm({
        title: targets.length + '件を' + verb + 'しますか',
        confirmText: verb + 'する',
        message: targets.map(row => [personLabel(row, rows), periodLabel(periodKey(row)), contractRange(row),
          yen(selected[rowKey(row)].gross)].filter(Boolean).join('　')).join('\n'),
      });
      if (!proceed || lifetime.aborted) return;
      const next = { ...results };
      const remaining = { ...selected };
      for (const row of targets) {
        if (lifetime.aborted) return;
        const key = rowKey(row);
        try {
          const outcome = await readActionResult(applyPayrollOperation(org, selected[key].adoption));
          next[key] = resultNotice(outcome, verb + 'しました。');
        } catch {
          next[key] = unknownNotice;
        }
        delete remaining[key];
      }
      if (lifetime.aborted) return;
      setResults(next);
      setSelected(remaining);
      await query.refresh();
    } finally {
      if (!lifetime.aborted) setBusy(false);
    }
  }

  function dates(row: Row) {
    const activePeriod = contractRange(row);
    return <Stack>
      <Typography variant="body2">{periodLabel(periodKey(row))}</Typography>
      {activePeriod && <Typography variant="body2" color="text.secondary">{activePeriod}</Typography>}
    </Stack>;
  }
  function status(row: Row) {
    const label = row.queue === 'queued' ? '再計算待ち' : row.queue === 'retry' ? '再試行中'
      : row.state === 'pending' && row.confirmed != null ? '確定履歴あり' : stateLabel[row.state];
    return <Stack spacing={0.5} alignItems="flex-start">
      <StatusChip label={label} tone={row.state === 'held' ? 'warning' : row.state === 'published' ? 'success' : 'default'} />
      {row.reason && <Typography variant="body2">{heldMessage(row.reason)}</Typography>}
    </Stack>;
  }
  function amounts(row: Row) {
    return <Stack>
      {row.calculated != null && row.calculated !== row.confirmed && <Typography>計算 {yen(row.calculated)}</Typography>}
      {row.confirmed != null && <Typography>確定 {yen(row.confirmed)}</Typography>}
      {row.calculated == null && row.confirmed == null && <Typography variant="body2">未計算</Typography>}
    </Stack>;
  }
  function controls(row: Row) {
    const key = rowKey(row);
    const notice = results[key];
    return <Stack spacing={1}>
      <Stack direction="row" alignItems="center" spacing={0.5} flexWrap="wrap">
        {row.canManage && query.data?.enabled && row.contractId && <CheckboxGroupField
          disabled={locked} options={[row]} getOptionLabel={() => '選択'} getOptionValue={rowKey}
          value={selected[key] ? [key] : []} onChange={() => void check(row)} />}
        {row.contractId ? <AppButton variant="outlined" disabled={locked} sx={{ minHeight: 44 }}
          onClick={() => setOpen(key)}>計算・履歴</AppButton> :
          row.canManage && <AppButton variant="outlined"
            href={'/app/attendance-v2/settings/payroll?staff=' + row.staffId + '&month=' + month + '&' + back}>給与条件を設定</AppButton>}
      </Stack>
      {notice && <Alert severity={notice.severity}>{notice.text}</Alert>}
    </Stack>;
  }
  function name(row: Row) {
    return <Stack sx={{ overflowWrap: 'anywhere' }}>
      <Typography fontWeight="bold">{personLabel(row, rows)}</Typography>
      {row.groupName && <Typography variant="body2">{row.groupName}</Typography>}
    </Stack>;
  }
  const finalCount = chosen.filter(row => selected[rowKey(row)].adoption.stage === 'finalize').length;
  const publicCount = chosen.length - finalCount;
  return <PageLayout><PageBody>
    <PageHeader title="給与管理" description="締日がある月を選びます。金額は控除前の総支給額です。"
      actions={<AppButton variant="outlined" disabled={locked} onClick={query.refresh}>一覧を再読</AppButton>} />
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
        <MonthField label="締め月" value={month} disabled={busy} fullWidth onChange={e => {
          if (validMonth(e.target.value)) changeScope({ month: e.target.value, filter: 'all' });
        }} />
        <SelectField label="給与期間" value={filter} disabled={busy} onChange={v => changeScope({ filter: v })}
          options={[{ value: 'all', label: 'すべての期間' }, ...periods.map(p => ({ value: p, label: periodLabel(p) }))]} />
        <SelectField label="職員" value={staff} disabled={busy} onChange={v => changeScope({ staff: v })}
          options={[{ value: noStaff, label: '担当する全職員' },
            ...people.map(p => ({ value: p.staffId, label: personLabel(p, people) })),
            ...(staff !== noStaff && !people.some(p => p.staffId === staff) ? [{ value: staff, label: '指定した職員' }] : [])]} />
      </Stack>
      {query.data && !query.data.enabled && <Alert severity="info">{heldMessage('paused')}</Alert>}
      {canEdit && query.data?.enabled && <Stack spacing={1}>
        <Typography variant="body2">一括処理では、確認済みの職員を選んで確定、確定済みの職員を選んで公開できます。</Typography>
        {chosen.length > 0 && <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
          {finalCount > 0 && <AppButton disabled={locked} onClick={() => batch('finalize')}>選択した{finalCount}件を確定</AppButton>}
          {publicCount > 0 && <AppButton disabled={locked} onClick={() => batch('release')}>選択した{publicCount}件を公開</AppButton>}
        </Stack>}
      </Stack>}
      {!query.data ? <LoadState error={query.error} retry={query.refresh} /> : <SectionCard>
        <DataTable rows={visible} getRowKey={rowKey} emptyTitle="対象の職員がいません"
          emptyDescription="締め月や職員の絞り込み、担当範囲を確認してください。"
          columns={[
            { key: 'person', header: '職員', render: name },
            { key: 'dates', header: '給与期間', render: dates },
            { key: 'state', header: '状態', render: status },
            { key: 'gross', header: '控除前総額', render: amounts },
            { key: 'actions', header: '操作', render: controls },
          ]}
          mobileCardRender={row => <Stack spacing={1}>
            {name(row)}{dates(row)}{status(row)}{amounts(row)}{controls(row)}
          </Stack>} />
        {filtered.length > pageSize && <Stack direction="row" spacing={1} justifyContent="center" mt={2} alignItems="center">
          <AppButton disabled={locked || page === 0} variant="text" onClick={() => changeScope({ page: page - 1 })}>前へ</AppButton>
          <Typography>{page + 1} / {Math.ceil(filtered.length / pageSize)}</Typography>
          <AppButton disabled={locked || (page + 1) * pageSize >= filtered.length} variant="text"
            onClick={() => changeScope({ page: page + 1 })}>次へ</AppButton>
        </Stack>}
      </SectionCard>}
    </Stack>
    {active && <PayrollTarget org={org} key={open} row={active} label={personLabel(active, rows)} month={month} back={back}
      close={() => setOpen('')} onChanged={async () => {
        setSelected({});
        setResults({});
        await query.refresh();
      }} />}
  </PageBody></PageLayout>;
}
