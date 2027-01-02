'use client';

import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import RefreshIcon from '@mui/icons-material/Refresh';
import { monthOf, monthRange } from '@/features/attendance/work/format';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  AppButton, CheckboxGroupField, DataTable, MonthField, PageBody, PageHeader, PageLayout, SelectField,
} from '@/components/ui';
import { Alert, Box, IconButton, Stack, Tooltip, Typography } from '@/components/ui/mui';
import { useConfirm } from '@/components/ui/ConfirmProvider';
import { useRecordQuery } from '@/hooks/useRecordQuery';
import { applyPayrollOperation, getPayrollRegister, getPayrollTarget } from '@/app/actions/normalPayroll';
import { readActionResult } from '@/utils/actionResult';
import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import {
  contractRange, heldMessage, periodOf, personLabel, resultNotice, rowKey, unknownNotice, validMonth,
  yen, type Notice,
} from '@/features/attendance/payroll/presentation';
import {
  payrollHref, payrollLocation, payrollReturnQuery, payrollRowMatches, periodKey, periodLabel, type PayrollLocation,
} from '@/features/attendance/payroll/location';
import {
  batchSelectionKind, matchesRegisterStatus, preparationTasks, registerDetailLabel, registerStatusLabel,
  registerTask, registerTaskLabels, remainingTasks, type RegisterTask,
} from '@/features/attendance/payroll/registerPresentation';
import type { Adoption, PayrollRegister, Row } from '@/features/attendance/payroll/schema';
import { LoadState, renderQueryError, usePayrollWorkspace } from '@/features/attendance/payroll/workspace';
import { PayrollTarget } from './PayrollTarget';

type Choice = { adoption: Adoption; gross: number; revision: Row['revision']; unpinned?: Row };

function matchesChoice(row: Row, choice: Choice) {
  const { adoption, gross, revision } = choice;
  if (!row.canManage || (row.statementId ?? null) !== adoption.statementId || row.revision !== revision) return false;
  if (adoption.stage === 'release' && (!adoption.statementId || row.confirmed !== gross)) return false;
  // The register may still be waiting for its calculation. A direct target read
  // authorizes that selection only for the current snapshot. Never carry it
  // across a re-read without the matching evidence and amount.
  if (row.pin ? row.pin !== adoption.pin : choice.unpinned !== row) return false;
  if (!row.pin && row.state === 'pending' && row.calculated == null) return true;
  return adoption.stage === 'finalize' ? row.state === 'reviewed' && row.calculated === gross
    : row.state === 'finalized' && (row.calculated == null || row.calculated === gross);
}

const pageSize = 12;
const noStaff = 'all';

function rowLocation(scope: PayrollLocation, row: Row): PayrollLocation {
  return { ...scope, row: rowKey(row), statement: row.statementId ?? undefined, day: undefined };
}

function focusRow(key?: string) {
  const target = (key ? document.getElementById('payroll-row-' + key) : null) ?? document.getElementById('payroll-list');
  target?.focus({ preventScroll: true });
  target?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

export function PayrollRegisterPage() {
  const workspace = usePayrollWorkspace();
  if (!workspace) return null;
  return <Register key={workspace.key} org={workspace.org} />;
}

function Register({ org }: { org: string }) {
  const scope = payrollLocation(useSearchParams());
  const { month, staff, filter } = scope;
  const statusFilter = scope.status;
  const [finalized, setFinalized] = useState<{ row: string; previous?: string; receipt: string }>();
  const listPosition = useRef(0);
  const body = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<Record<string, Choice>>({});
  const [selectionChanged, setSelectionChanged] = useState(false);
  const [results, setResults] = useState<Record<string, Notice>>({});
  const [busy, setBusy] = useState(false);
  const confirm = useConfirm();
  // Attach the manual reload to the accepted snapshot. Read-only rows lack
  // an evidence pin, and even an unchanged total can have a new breakdown.
  const viewerReload = useRef(0);
  const load = useCallback(async () => {
    const reload = viewerReload.current;
    return { ...await readActionResult(getPayrollRegister(org, month)), reload };
  }, [org, month]);
  const query = useRecordQuery<(PayrollRegister & { reload: number }) | null>({
    organizationId: org, queryKey: 'payroll-' + month, empty: null, load, onError: renderQueryError,
  });
  const rows = query.data?.rows ?? [];
  const people = Array.from(new Map(rows.map(row => [row.staffId, row])).values());
  const periods = Array.from(new Set(rows.map(periodKey)));
  if (filter !== 'all' && !periods.includes(filter)) periods.push(filter);
  const scoped = rows.filter(row => (staff === noStaff || row.staffId === staff)
    && (filter === 'all' || periodKey(row) === filter));
  const matchesStatus = (row: Row) => matchesRegisterStatus(row, statusFilter);
  const filtered = scoped.filter(matchesStatus);
  const taskCounts = new Map<RegisterTask, number>();
  for (const row of scoped) {
    const task = registerTask(row);
    taskCounts.set(task, (taskCounts.get(task) ?? 0) + 1);
  }
  const allFuture = scoped.length > 0 && scoped.every(row => registerTask(row) === 'future');
  // Only the operation performed in this open register can advance its own
  // version. PayrollTarget also checks the receipt against the read-back.
  const receipt = finalized && finalized.row === scope.row && finalized.previous === scope.statement
    ? finalized.receipt : undefined;
  // Completing a review, finalization or release can remove the row from the
  // status filter. Keep its exact authorized detail and the list filter separate.
  const current = scoped.find(row => payrollRowMatches(scope, row) || (!!receipt && rowKey(row) === scope.row));
  const index = current ? filtered.indexOf(current) : -1;
  const page = index >= 0 ? Math.floor(index / pageSize)
    : Math.min(scope.page, Math.max(0, Math.ceil(filtered.length / pageSize) - 1));
  const visible = filtered.slice(page * pageSize, (page + 1) * pageSize);
  const active = current && periodOf(current) ? current : undefined;
  const listReturn = query.data && !active ? scope.row : undefined;
  const canFocusMissing = index >= 0 && current?.canManage;
  useEffect(() => {
    // A replacement statement can have the same row key as the lost one.
    if (listReturn) focusRow(canFocusMissing ? listReturn : undefined);
  }, [listReturn, canFocusMissing]);
  const chosen = visible.filter(row => {
    const choice = selected[rowKey(row)];
    return query.data?.enabled && choice && matchesChoice(row, choice);
  });
  if (chosen.length !== Object.keys(selected).length) {
    setSelected(Object.fromEntries(chosen.map(row => [rowKey(row), selected[rowKey(row)]])));
    setSelectionChanged(true);
  }
  // A visibility refresh can finish while a target read or confirmation is
  // pending. A stale callback must not restore or submit its old selection.
  const live = useRef<{ register: PayrollRegister; selected: typeof selected } | null>(null);
  useLayoutEffect(() => {
    live.current = query.data?.enabled && !query.loading ? { register: query.data, selected } : null;
    return () => { live.current = null; };
  }, [query.data, query.loading, selected]);
  const canEdit = rows.some(row => row.canManage);
  const locked = busy || query.loading;

  function changeScope(changes: Partial<PayrollLocation>) {
    window.history.replaceState(null, '', payrollHref({ ...scope, page: 0, row: undefined, statement: undefined, day: undefined, ...changes }));
    setFinalized(undefined);
    setSelected({});
    setSelectionChanged(false);
    setResults({});
  }

  function open(row: Row) {
    if (!active) listPosition.current = body.current?.scrollTop ?? 0;
    setFinalized(undefined);
    window.history.replaceState(null, '', payrollHref(rowLocation({ ...scope, page }, row)));
  }

  function close() {
    const key = current ? scope.row : undefined;
    const origin = document.activeElement;
    setFinalized(undefined);
    window.history.replaceState(null, '', payrollHref({ ...scope, page, row: undefined, statement: undefined, day: undefined }));
    requestAnimationFrame(() => {
      if (!body.current || (document.activeElement !== document.body && document.activeElement !== origin)) return;
      body.current.scrollTop = listPosition.current;
      focusRow(key);
    });
  }

  function restoreSelectionFocus(key: string, origin: Element | null) {
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body && document.activeElement !== origin) return;
      document.getElementById('payroll-selection-' + key)?.querySelector<HTMLElement>('input,button')?.focus();
    });
  }

  async function check(row: Row) {
    const key = rowKey(row);
    const period = periodOf(row);
    if (locked || !period || !row.canManage || !query.data?.enabled || (!selected[key] && !batchSelectionKind(row))) return;
    setSelectionChanged(false);
    const origin = document.activeElement;
    const checkingPending = batchSelectionKind(row) === 'check';
    if (selected[key]) {
      const next = { ...selected };
      delete next[key];
      setSelected(next);
      if (checkingPending) restoreSelectionFocus(key, origin);
      return;
    }
    const lifetime = captureWorkspaceSession();
    setBusy(true);
    try {
      // Resolve *one* checked row, then pin exactly that viewed version for the
      // batch. Never silently replace a stale choice with a newer calculation.
      const item = await readActionResult(getPayrollTarget(org, period));
      if (lifetime.aborted) return;
      if (live.current?.register !== query.data || live.current.selected !== selected) {
        setSelectionChanged(true);
        return;
      }
      const stage = item.state === 'reviewed' ? 'finalize' : item.state === 'finalized' && item.canPublish ? 'release' : null;
      if (item.history[0]?.id !== (row.statementId ?? undefined)
        || (row.revision != null && item.history[0]?.revision !== row.revision)) {
        setResults({ ...results, [key]: { severity: 'warning', text: heldMessage('stale') } });
        return;
      }
      if (!stage || !item.canManage || !item.pin || !item.detail) {
        const text = item.reason ? heldMessage(item.reason)
          : item.state === 'published' ? '公開済みです。'
          : item.state === 'finalized' ? heldMessage('recipient')
          : item.state === 'candidate' ? '先にこの給与の計算結果を確認してください。'
          : 'この給与の計算状況・確認事項を確認してください。';
        setResults({ ...results, [key]: { severity: 'info', text } });
        return;
      }
      const adoption = { ...period, stage, pin: item.pin, statementId: item.history[0]?.id ?? null,
        request: crypto.randomUUID() } satisfies Adoption;
      const choice: Choice = { adoption, gross: item.detail.gross, revision: row.revision,
        unpinned: row.pin ? undefined : row };
      if (!matchesChoice(row, choice)) {
        setSelectionChanged(true);
        return;
      }
      setSelected({ ...selected, [key]: choice });
      if (checkingPending) restoreSelectionFocus(key, origin);
      const next = { ...results };
      delete next[key];
      setResults(next);
    } catch {
      if (!lifetime.aborted) setResults({ ...results, [key]: { severity: 'warning', text: '対象を確認できません。再読してください。' } });
    } finally {
      if (!lifetime.aborted) setBusy(false);
    }
  }

  function contractLabel(row: Row) {
    if (!row.contractId || !rows.some(other => other.staffId === row.staffId && other.contractId !== row.contractId
      && periodKey(other) === periodKey(row))) return '';
    return '契約 ' + row.contractId.slice(-8);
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
        message: targets.map(row => [personLabel(row, rows), contractLabel(row), periodLabel(periodKey(row)), contractRange(row),
          yen(selected[rowKey(row)].gross)].filter(Boolean).join('　')).join('\n'),
      });
      if (!proceed || lifetime.aborted) return;
      const next: Record<string, Notice> = {};
      for (const row of targets) {
        if (lifetime.aborted) return;
        if (live.current?.selected !== selected) {
          if (!live.current) setSelected({});
          setSelectionChanged(true);
          break;
        }
        const key = rowKey(row);
        try {
          const outcome = await readActionResult(applyPayrollOperation(org, selected[key].adoption));
          next[key] = resultNotice(outcome, verb + 'しました。');
        } catch {
          next[key] = unknownNotice;
        }
      }
      if (lifetime.aborted || !Object.keys(next).length) return;
      setResults(previous => ({ ...previous, ...next }));
      setSelected(previous => {
        const remaining = { ...previous };
        for (const key of Object.keys(next)) delete remaining[key];
        return remaining;
      });
      await query.refresh();
    } finally {
      if (!lifetime.aborted) setBusy(false);
    }
  }

  function dates(row: Row) {
    const activePeriod = contractRange(row);
    return <Stack sx={{ fontVariantNumeric: 'tabular-nums' }}>
      <Typography variant="body2">{periodLabel(periodKey(row))}</Typography>
      {contractLabel(row) && <Typography variant="body2">{contractLabel(row)}</Typography>}
      {activePeriod && <Typography variant="body2" color="text.secondary">{activePeriod}</Typography>}
    </Stack>;
  }
  function status(row: Row) {
    const task = registerTask(row);
    return <Stack spacing={0.25}>
      <Typography>{registerStatusLabel(row)}</Typography>
      {row.reason && row.reason !== 'terms' && <Typography variant="body2" color="text.secondary">
        {task === 'future' && row.periodEnd ? '給与確定は' + row.periodEnd + '以降です。' : heldMessage(row.reason)}
      </Typography>}
      {task === 'wait' && <Typography variant="body2" color="text.secondary">通常は操作不要</Typography>}
      {!row.canManage && <Typography variant="body2" color="text.secondary">閲覧のみ</Typography>}
    </Stack>;
  }
  function amount(label: string, gross: number) {
    return <Typography>{label} <Box component="span" sx={{ display: 'inline-block', maxWidth: '100%' }}>{yen(gross)}</Box></Typography>;
  }
  function amounts(row: Row) {
    return <Stack sx={{ fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>
      {row.calculated != null && (row.calculated !== row.confirmed || row.state === 'candidate' || row.state === 'reviewed')
        && amount('計算', row.calculated)}
      {row.confirmed != null && amount('確定', row.confirmed)}
      {row.calculated == null && row.confirmed == null && <Typography variant="body2" color="text.secondary">未計算</Typography>}
    </Stack>;
  }
  function controls(row: Row) {
    const key = rowKey(row);
    const choice = Object.hasOwn(selected, key) ? selected[key] : undefined;
    const notice = row.canManage && results[key];
    const id = 'payroll-row-' + key;
    const back = payrollReturnQuery(rowLocation({ ...scope, page }, row));
    const kind = query.data?.enabled ? choice?.adoption.stage ?? batchSelectionKind(row) : null;
    return <Stack spacing={0.5} alignItems="flex-start">
      <Stack direction="row" alignItems="center" gap={0.5} useFlexGap flexWrap="wrap">
        {periodOf(row) ? <AppButton id={id} data-testid="payroll-open-detail" variant="text" disabled={locked} onClick={() => open(row)}
        aria-description={[personLabel(row, rows), contractLabel(row), periodLabel(periodKey(row))].filter(Boolean).join('　')}
        aria-expanded={active === row} aria-controls={active === row ? 'payroll-detail' : undefined}>{registerDetailLabel(row)}</AppButton> :
        row.canManage ? <AppButton id={id} disabled={locked} variant="text"
          href={'/app/attendance-v2/settings/payroll?staff=' + row.staffId + '&month=' + month + '&' + back}>給与条件を設定</AppButton>
          : <Typography variant="body2" color="text.secondary">設定担当者に確認</Typography>}
        {kind && <Box id={'payroll-selection-' + key}>
          {(kind === 'finalize' || kind === 'release') && <CheckboxGroupField
            disabled={locked} options={[row]} getOptionLabel={() => kind === 'finalize' ? '一括確定に選択' : '一括公開に選択'}
            getOptionValue={rowKey} value={choice ? [key] : []} onChange={() => void check(row)} />}
          {kind === 'check' && <AppButton variant="text" disabled={locked} onClick={() => void check(row)}>一括対象を確認</AppButton>}
        </Box>}
      </Stack>
      {choice && <Typography variant="body2" fontWeight={500}>{choice.adoption.stage === 'finalize' ? '確定対象　' : '公開対象　'}{yen(choice.gross)}</Typography>}
      {notice && <Alert severity={notice.severity}>{notice.text}</Alert>}
    </Stack>;
  }
  function name(row: Row) {
    return <Stack sx={{ overflowWrap: 'anywhere' }}>
      <Typography>{personLabel(row, rows)}</Typography>
      {row.groupName && <Typography variant="body2" color="text.secondary">{row.groupName}</Typography>}
      {active && dates(row)}
    </Stack>;
  }
  const finalCount = chosen.filter(row => selected[rowKey(row)].adoption.stage === 'finalize').length;
  const publicCount = chosen.length - finalCount;
  const parallel = '@container (min-width: 63rem)';
  const canGoPrevious = validMonth(monthOf(monthRange(month, -1).start));

  function taskFilter(task: RegisterTask) {
    const count = taskCounts.get(task) ?? 0;
    if (!count && statusFilter !== task) return null;
    return <AppButton key={task} variant="text" aria-pressed={statusFilter === task} disabled={locked}
      sx={{ color: statusFilter === task ? 'primary.main' : 'text.primary', justifyContent: 'flex-start',
        bgcolor: statusFilter === task ? 'action.selected' : undefined, minWidth: 0, px: 0.75,
        '&[aria-pressed="true"]:not(.Mui-disabled)': { boxShadow: 'none' } }}
      onClick={() => changeScope({ status: statusFilter === task ? undefined : task })}>
      {registerTaskLabels[task]} {count}件
    </AppButton>;
  }
  return <PageLayout><PageBody maxWidth={false} ref={body} sx={{ containerType: 'inline-size' }}>
    <PageHeader title="給与管理" actions={<Stack direction="row" alignItems="center" gap={1} flexWrap="wrap" sx={{ minWidth: 0, maxWidth: '100%' }}>
      <Tooltip title="前の締め月"><span><IconButton aria-label="前の締め月" disabled={busy} onClick={() => {
        const previous = monthOf(monthRange(month, -1).start);
        if (validMonth(previous)) changeScope({ month: previous, filter: 'all' });
      }}><ChevronLeftIcon /></IconButton></span></Tooltip>
      <MonthField label="締め月" value={month} disabled={busy} helperText={month.replace('-', '年') + '月'}
        sx={{ width: '13rem', maxWidth: '100%', '& .MuiFormHelperText-root': {
          display: 'none', '@container (max-width: 13rem)': { display: 'block' },
        } }} onChange={e => {
          if (validMonth(e.target.value)) changeScope({ month: e.target.value, filter: 'all' });
        }} />
      <Tooltip title="次の締め月"><span><IconButton aria-label="次の締め月" disabled={busy} onClick={() => {
        const next = monthOf(monthRange(month, 1).start);
        if (validMonth(next)) changeScope({ month: next, filter: 'all' });
      }}><ChevronRightIcon /></IconButton></span></Tooltip>
      <Tooltip title="給与一覧を更新"><span><IconButton disabled={busy} aria-disabled={locked} aria-label="給与一覧を更新"
        sx={{ '&[aria-disabled="true"]': { color: 'text.secondary', cursor: 'progress' } }} onClick={() => {
        if (locked) return;
        if (active && !active.canManage) viewerReload.current++;
        void query.refresh();
      }}><RefreshIcon /></IconButton></span></Tooltip>
    </Stack>} />
    <Box sx={{ display: 'grid', minWidth: 0, gap: 2, gridTemplateColumns: 'minmax(0,1fr)',
      ...(active && { [parallel]: { gridTemplateColumns: 'minmax(0, 1.15fr) minmax(0, 1fr)' } }) }}>
      <Stack spacing={2} sx={{ minWidth: 0, ...(active && { display: 'none', [parallel]: { display: 'flex' } }) }}>
        {query.data && <Stack spacing={0.5} sx={{ pb: 1, borderBottom: 1, borderColor: 'divider' }}>
          <Typography variant="body2" color="text.secondary">締め月は給与の締日が属する月です。</Typography>
          <Stack direction="row" alignItems="baseline" justifyContent="space-between" flexWrap="wrap" gap={0.5}>
            <Typography component="h2" variant="h6">{query.data.enabled ? '次にすること・進み具合' : '給与の状態（利用停止中）'}</Typography>
            <Typography variant="body2" color="text.secondary">
              選択した職員・期間の全{scoped.length}件（{new Set(scoped.map(row => row.staffId)).size}人）
            </Typography>
          </Stack>
          <Stack direction="row" flexWrap="wrap" alignItems="center" role="group" aria-label="必要な確認・処理">
            <AppButton variant="text" disabled={locked} aria-pressed={!statusFilter}
              sx={{ color: !statusFilter ? 'primary.main' : 'text.primary',
                bgcolor: !statusFilter ? 'action.selected' : undefined, minWidth: 0, px: 0.75,
                '&[aria-pressed="true"]:not(.Mui-disabled)': { boxShadow: 'none' } }}
              onClick={() => changeScope({ status: undefined })}>すべて {scoped.length}件</AppButton>
            {preparationTasks.map(taskFilter)}
            {(statusFilter === 'held' || statusFilter === 'pending') && <AppButton variant="text"
              aria-pressed disabled={locked} sx={{ bgcolor: 'action.selected', minWidth: 0, px: 0.75,
                '&[aria-pressed="true"]:not(.Mui-disabled)': { boxShadow: 'none' } }}
              onClick={() => changeScope({ status: undefined })}>{statusFilter === 'held' ? '保留（全件）' : '未計算（全件）'} {filtered.length}件</AppButton>}
          </Stack>
          {remainingTasks.some(task => taskCounts.has(task) || statusFilter === task) && <Stack direction="row"
            flexWrap="wrap" alignItems="center" role="group" aria-label="処理待ち・確定後の状態">
            {remainingTasks.map(taskFilter)}
          </Stack>}
          {allFuture && <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1}>
            <Typography variant="body2">この範囲の給与は締日前です。前の締め月も確認できます。</Typography>
            {canGoPrevious && <AppButton variant="text" disabled={locked} onClick={() =>
              changeScope({ month: monthOf(monthRange(month, -1).start), filter: 'all', status: undefined })}>前の締め月を見る</AppButton>}
          </Stack>}
        </Stack>}
        <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 10rem), 1fr))' }}>
          <SelectField label="給与期間" value={filter} disabled={busy} onChange={v => changeScope({ filter: v })}
            options={[{ value: 'all', label: 'すべての期間' }, ...periods.map(p => ({ value: p, label: periodLabel(p) }))]} />
          <SelectField label="職員" value={staff} disabled={busy} onChange={v => changeScope({ staff: v })}
            options={[{ value: noStaff, label: '担当する全職員' },
              ...people.map(p => ({ value: p.staffId, label: personLabel(p, people) })),
              ...(staff !== noStaff && !people.some(p => p.staffId === staff) ? [{ value: staff, label: '指定した職員' }] : [])]} />
        </Box>
        {query.data && !query.data.enabled && <Alert severity="info">{heldMessage('paused')}</Alert>}
        {query.data && scope.row && !current && <Alert severity="info"
          action={<AppButton variant="text" disabled={busy} onClick={close}>解除</AppButton>}>
          選択した契約・期間または確定版が変わりました。対象を選び直してください。
        </Alert>}
        {selectionChanged && <Alert severity="warning" onClose={() => setSelectionChanged(false)}>
          現在の給与情報と照合できない選択があります。対象と金額を確認し、必要な給与を選び直してください。
        </Alert>}
        {statusFilter && scoped.filter(row => row.canManage && !matchesStatus(row) && results[rowKey(row)]
          && !selected[rowKey(row)]).map(row => {
          const result = results[rowKey(row)];
          return <Alert key={rowKey(row)} severity={result.severity}>
            {[personLabel(row, rows), contractLabel(row), periodLabel(periodKey(row)), result.text].filter(Boolean).join('　')}
          </Alert>;
        })}
        {canEdit && query.data?.enabled && chosen.length > 0 && <Stack direction="row" gap={1} flexWrap="wrap">
          {finalCount > 0 && <AppButton disabled={locked} onClick={() => batch('finalize')}>選択した{finalCount}件を確定</AppButton>}
          {publicCount > 0 && <AppButton disabled={locked} onClick={() => batch('release')}>選択した{publicCount}件を公開</AppButton>}
        </Stack>}
        {!query.data ? <LoadState error={query.error} retry={query.refresh} /> : <Box>
          <Typography component="h2" id="payroll-list" tabIndex={-1} variant="h6" mb={1}>給与一覧　{filtered.length}件</Typography>
          <DataTable rows={visible} getRowKey={rowKey} emptyTitle={rows.length ? '条件に一致する給与はありません' : '対象の職員がいません'}
            isRowSelected={row => row === current}
            aria-label="給与一覧"
            minWidth={active ? 520 : 680}
            emptyDescription="締め月や職員の絞り込み、担当範囲を確認してください。"
            columns={[
              { key: 'person', header: active ? '職員・給与期間' : '職員', render: name },
              ...(active ? [] : [{ key: 'dates', header: '給与期間', render: dates }]),
              { key: 'state', header: '状態', render: status },
              { key: 'gross', header: '控除前総額', align: 'right', render: amounts },
              { key: 'actions', header: '次の操作', render: controls },
            ]}
            mobileCardRender={row => <Stack spacing={0.5}>
              {name(row)}{!active && dates(row)}
              <Stack direction="row" justifyContent="space-between" gap={1} flexWrap="wrap">{status(row)}{amounts(row)}</Stack>
              {controls(row)}
            </Stack>} />
          {filtered.length > pageSize && <Stack direction="row" spacing={1} justifyContent="center" mt={2} alignItems="center">
            <Tooltip title="前のページ"><span><IconButton aria-label="前のページ" disabled={locked || page === 0}
              onClick={() => changeScope({ page: page - 1 })}><ChevronLeftIcon /></IconButton></span></Tooltip>
            <Typography>{page + 1} / {Math.ceil(filtered.length / pageSize)}</Typography>
            <Tooltip title="次のページ"><span><IconButton aria-label="次のページ"
              disabled={locked || (page + 1) * pageSize >= filtered.length}
              onClick={() => changeScope({ page: page + 1 })}><ChevronRightIcon /></IconButton></span></Tooltip>
          </Stack>}
        </Box>}
      </Stack>
      {active && <Box sx={{ minWidth: 0, [parallel]: { pl: 2, borderLeft: 1, borderColor: 'divider' } }}>
        {index < 0 && <Alert severity="info" sx={{ mb: 1 }}>選択した給与は、現在の状態の絞り込みに含まれません。</Alert>}
        <PayrollTarget org={org} key={rowKey(active)} row={active} label={personLabel(active, rows)} viewerReload={query.data?.reload}
          scope={{ ...scope, page }} contractLabel={contractLabel(active)} receipt={receipt} locked={locked} setBusy={setBusy} close={close}
          onChanged={async id => {
            if (id) setFinalized({ row: rowKey(active), previous: scope.statement, receipt: id });
            setSelected({});
            setSelectionChanged(false);
            setResults({});
            await query.refresh();
          }} />
      </Box>}
    </Box>
  </PageBody></PageLayout>;
}
