'use client';

import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import RefreshIcon from '@mui/icons-material/Refresh';
import { monthOf, monthRange } from '@/features/attendance/work/format';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useWorkspace } from '@/context/WorkspaceContext';
import { checkManagementPermission } from '@/utils/permissions';
import { staffRelatedQuery, staffReturnHref } from '@/features/people/staffLocation';
import {
  AppButton, AppTextField, CheckboxGroupField, DataTable, MonthField, PageBody, PageHeader, PageLayout, SelectField,
} from '@/components/ui';
import { Alert, Autocomplete, Box, IconButton, LinearProgress, Stack, Tooltip, Typography } from '@/components/ui/mui';
import { useConfirm } from '@/components/ui/ConfirmProvider';
import { useRecordQuery } from '@/hooks/useRecordQuery';
import { applyPayrollOperation, getPayrollRegister, getPayrollTarget } from '@/app/actions/normalPayroll';
import { ActionResultError, readActionResult } from '@/utils/actionResult';
import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import {
  contractRange, heldMessage, periodOf, personLabel, resultNotice, rowKey, unknownNotice, validMonth,
  yen, type Notice,
} from '@/features/attendance/payroll/presentation';
import {
  payrollHref, payrollLocation, payrollReturnQuery, payrollRowMatches, periodKey, periodLabel, type PayrollLocation,
} from '@/features/attendance/payroll/location';
import {
  batchSelectionKind, matchesRegisterStatus, registerDetailLabel, registerStatusLabel, registerProgress,
  registerTask, registerTaskLabels, registerJobs, registerPhaseLabels, type RegisterPhase, type RegisterStatus,
} from '@/features/attendance/payroll/registerPresentation';
import type { Adoption, PayrollRegister, Row } from '@/features/attendance/payroll/schema';
import { LoadState, renderQueryError, usePayrollWorkspace } from '@/features/attendance/payroll/workspace';
import type { PayrollOperationCoordinate } from '@/features/attendance/payroll/mcpContext';
import { PayrollTarget, PayrollReceiptCoordinate } from './PayrollTarget';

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
  const params = useSearchParams();
  const scope = payrollLocation(params);
  const { currentOrg } = useWorkspace();
  const { month, staff, filter } = scope;
  const statusFilter = scope.status;
  const [finalized, setFinalized] = useState<{ row: string; previous?: string; receipt: string }>();
  // A document-local receipt is a lookup coordinate, not a successful
  // operation. Preserve unresolved attempts across list navigation, but
  // never across a different authenticated workspace/session lifetime.
  const lifetime = captureWorkspaceSession();
  const [receiptState, setReceiptState] = useState<{lifetime:AbortSignal; entries:Record<string,PayrollOperationCoordinate>}>(
    {lifetime,entries:{}});
  const attempts=receiptState.lifetime===lifetime&&!lifetime.aborted?receiptState.entries:{};
  useEffect(()=>{
    const clear=()=>setReceiptState(previous=>previous.lifetime===lifetime?{lifetime,entries:{}}:previous);
    lifetime.addEventListener('abort',clear,{once:true});
    return ()=>lifetime.removeEventListener('abort',clear);
  },[lifetime]);
  if(receiptState.lifetime!==lifetime)setReceiptState({lifetime,entries:{}});
  function rememberAttempts(entries:Record<string,PayrollOperationCoordinate>){
    if(lifetime.aborted)return;
    setReceiptState(previous=>({lifetime,entries:{...(previous.lifetime===lifetime?previous.entries:{}),...entries}}));
  }
  function clearResolvedAttempts(){
    if(lifetime.aborted)return;
    setReceiptState(previous=>previous.lifetime!==lifetime?previous:{lifetime,
      entries:Object.fromEntries(Object.entries(previous.entries).filter(([,value])=>value.unknown))});
  }
  const attemptedRow=scope.row?attempts[scope.row]:undefined;
  const listPosition = useRef(0);
  const body = useRef<HTMLDivElement>(null);
  const viewFocus = useRef<'overview' | 'list' | null>(null);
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
  const progress = registerProgress(scoped);
  const workCount = registerJobs.reduce((sum, job) => sum + progress.phases[job], 0);
  // A legacy link to a row, filter or a later page still opens its exact list.
  const compare = statusFilter === 'all' || statusFilter === 'done'
    || (!statusFilter && (staff !== noStaff || filter !== 'all' || scope.page > 0 || !!scope.row));
  const showList = compare || !!statusFilter;
  const jobList = !!statusFilter && [...registerJobs, 'waiting'].some(job => job === statusFilter);
  const listTitle = statusFilter === 'done' ? registerPhaseLabels.done
    : jobList ? registerPhaseLabels[statusFilter as RegisterPhase] : '給与一覧';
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
    const pending = viewFocus.current;
    if (!query.data || !pending || (pending === 'list') !== showList) return;
    viewFocus.current = null;
    const heading = document.getElementById(pending === 'list' ? 'payroll-list' : 'payroll-overview');
    if (heading) {
      if (body.current) body.current.scrollTop = 0;
      heading.focus({ preventScroll: true });
    }
  }, [query.data, showList]);
  useEffect(() => {
    // A replacement statement can have the same row key as the lost one.
    if (listReturn) focusRow(canFocusMissing ? listReturn : undefined);
  }, [listReturn, canFocusMissing]);
  const chosen = visible.filter(row => {
    const choice = selected[rowKey(row)];
    return query.data?.enabled && choice && matchesChoice(row, choice) && !attempts[rowKey(row)]?.unknown;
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
  // The origin is just navigation metadata. Require the normal roster
  // permission AND the currently authorized register's exact employee.
  const originStaff = !query.loading && !query.error && currentOrg?.effectivePermissions
    && checkManagementPermission(currentOrg.effectivePermissions, 'staffs')
    ? rows.find(row => row.staffId === params.get('originStaff'))?.staffId : undefined;
  const returnToStaff = staffReturnHref(params, originStaff);

  function registerHref(location: PayrollLocation) {
    const href = payrollHref(location);
    const month = params.get('originMonth');
    return returnToStaff && originStaff && month ? href + '&' + staffRelatedQuery(originStaff, month) : href;
  }

  function changeScope(changes: Partial<PayrollLocation>) {
    // Legacy staff/period/page links open a list without an explicit status.
    // Once in that list, removing its last filter must not return to overview.
    // Only an explicit status change (e.g. 給与管理へ戻る) changes that view.
    window.history.replaceState(null, '', registerHref({
      ...scope, status: showList ? statusFilter ?? 'all' : undefined,
      page: 0, row: undefined, statement: undefined, day: undefined, ...changes,
    }));
    setFinalized(undefined);
    clearResolvedAttempts();
    setSelected({});
    setSelectionChanged(false);
    setResults({});
  }

  function open(row: Row) {
    if (!active) listPosition.current = body.current?.scrollTop ?? 0;
    setFinalized(undefined);
    if (scope.row !== rowKey(row)) clearResolvedAttempts();
    window.history.replaceState(null, '', registerHref(rowLocation({ ...scope, page }, row)));
  }

  function close() {
    const key = current ? scope.row : undefined;
    const origin = document.activeElement;
    setFinalized(undefined);
    clearResolvedAttempts();
    window.history.replaceState(null, '', registerHref({ ...scope, page, status: statusFilter ?? 'all', row: undefined, statement: undefined, day: undefined }));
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
    if (locked || attempts[key]?.unknown || !period || !row.canManage || !query.data?.enabled || (!selected[key] && !batchSelectionKind(row))) return;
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
    const targets = chosen.filter(row => selected[rowKey(row)].adoption.stage === stage && !attempts[rowKey(row)]?.unknown);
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
      const unresolved:Record<string,PayrollOperationCoordinate>={};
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
        } catch (error) {
          if(error instanceof ActionResultError && ['FORBIDDEN','VALIDATION_ERROR','VERSION_CONFLICT'].includes(error.code)){
            next[key]={severity:'warning',text:error.message};
          }else{
            const {staffId,contractId,periodStart,periodEnd,request,stage:operation}=selected[key].adoption;
            unresolved[key]={staffId,contractId,periodStart,periodEnd,request,operation,unknown:true};
            next[key]=unknownNotice;
          }
        }
      }
      if (lifetime.aborted || !Object.keys(next).length) return;
      if(Object.keys(unresolved).length)rememberAttempts(unresolved);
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
      {row.reason && !['terms', 'unsealed', 'attendance'].includes(row.reason) && <Typography variant="body2" color="text.secondary">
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
    const task = registerTask(row);
    const complete = task === 'finalized' || task === 'published';
    return <Stack sx={{ fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>
      {row.calculated != null && (row.calculated !== row.confirmed || !complete)
        && amount('計算', row.calculated)}
      {row.calculated == null && !complete && task !== 'archive' && <Typography variant="body2" color="text.secondary">未計算</Typography>}
      {row.confirmed != null && amount(complete ? '確定' : '過去の確定', row.confirmed)}
      {complete && row.confirmed == null && <Typography variant="body2" color="text.secondary">確定額未取得</Typography>}
      {task === 'archive' && row.confirmed == null && <Typography variant="body2" color="text.secondary">—</Typography>}
    </Stack>;
  }
  function controls(row: Row) {
    const key = rowKey(row);
    const choice = Object.hasOwn(selected, key) ? selected[key] : undefined;
    const notice = row.canManage && results[key];
    const id = 'payroll-row-' + key;
    const back = payrollReturnQuery(rowLocation({ ...scope, page }, row));
    const kind = query.data?.enabled && !attempts[key]?.unknown ? choice?.adoption.stage ?? batchSelectionKind(row) : null;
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

  function overviewLink(label: string, status: RegisterStatus, count?: number, description?: string, disabled = false) {
    return <AppButton key={status} fullWidth variant="text" aria-label={[label, count != null ? count + '件' : '', description].filter(Boolean).join(' ')} disabled={locked || disabled}
      sx={{
        color: 'text.primary', justifyContent: 'flex-start', textAlign: 'left',
        borderRadius: 0, borderBottom: 1, borderColor: 'divider', py: 1.5, px: 1.5, minHeight: 56,
      }}
      onClick={() => {
        viewFocus.current = 'list';
        changeScope({ status });
      }}>
      <Box component="span" sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
        <Typography component="span" display="block">{label}</Typography>
        {description && <Typography component="span" display="block" variant="body2" color="text.secondary">{description}</Typography>}
      </Box>
      {count != null && <Typography component="span" sx={{ ml: 1, flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>{count}件</Typography>}
      <ChevronRightIcon aria-hidden sx={{ ml: 1, flexShrink: 0 }} />
    </AppButton>;
  }

  const preparationDescription = [
    progress.preparation.missing ? '給与条件未設定 ' + progress.preparation.missing + '件' : '',
    progress.preparation.closing ? '勤怠の締め・再確認 ' + progress.preparation.closing + '件' : '',
    progress.preparation.other ? 'その他の確認 ' + progress.preparation.other + '件' : '',
  ].filter(Boolean).join('・');
  const staffOptions = [
    { value: noStaff, label: '担当する全職員' },
    ...people.map(p => ({ value: p.staffId, label: personLabel(p, people) })),
    ...(staff !== noStaff && !people.some(p => p.staffId === staff) ? [{ value: staff, label: '指定した職員' }] : []),
  ];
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
      <Tooltip title="給与一覧を更新" disableInteractive><span><IconButton disabled={busy} aria-disabled={locked} aria-label="給与一覧を更新"
        sx={{ '&[aria-disabled="true"]': { color: 'text.secondary', cursor: 'progress' } }} onClick={() => {
        if (locked) return;
        if (active && !active.canManage) viewerReload.current++;
        void query.refresh();
      }}><RefreshIcon /></IconButton></span></Tooltip>
    </Stack>} />
    {returnToStaff && <Box sx={{ mb: 1 }}><AppButton variant="text" disabled={busy} LinkComponent={Link} href={returnToStaff}
      startIcon={<ChevronLeftIcon />}>職員情報に戻る</AppButton></Box>}
    <Box sx={{ display: 'grid', minWidth: 0, gap: 2, gridTemplateColumns: 'minmax(0,1fr)',
      ...(active && { [parallel]: { gridTemplateColumns: 'minmax(0, 1.15fr) minmax(0, 1fr)' } }) }}>
      <Stack spacing={2} sx={{ minWidth: 0, ...(active && { display: 'none', [parallel]: { display: 'flex' } }) }}>
        {query.data && <Stack spacing={2}>
          {showList ? <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={1}>
            <AppButton variant="text" disabled={locked} startIcon={<ChevronLeftIcon />}
              onClick={() => {
                viewFocus.current = 'overview';
                changeScope({ status: undefined, staff: noStaff, filter: 'all' });
              }}>給与管理へ戻る</AppButton>
            {compare ? <AppButton variant="text" disabled={locked}
              onClick={() => changeScope({ status: statusFilter === 'done' ? 'all' : 'done' })}>
              {statusFilter === 'done' ? 'すべての給与を表示' : '確定済みを表示'}
            </AppButton> : query.data.enabled && progress.total > 0 && <Typography variant="body2" color="text.secondary">
              絞込範囲の給与確定状況 {progress.phases.done} / {progress.total}件
            </Typography>}
          </Stack> : <Stack spacing={2} sx={{ maxWidth: '60rem' }}>
            <Stack spacing={1}>
              <Typography component="h2" id="payroll-overview" tabIndex={-1} variant="h6">給与確定状況</Typography>
              {progress.total > 0 && query.data.enabled ? <>
                <Stack direction="row" alignItems="baseline" gap={1} flexWrap="wrap">
                  <Typography sx={{ fontSize: '1.75rem', lineHeight: 1.3, fontWeight: 500, fontVariantNumeric: 'tabular-nums' }}>
                    {progress.phases.done} / {progress.total}件
                  </Typography>
                  <Typography color="text.secondary">給与確定済み</Typography>
                </Stack>
                <LinearProgress variant="determinate" aria-label="給与確定状況" value={progress.phases.done / progress.total * 100}
                  sx={{ height: 6, borderRadius: '3px', bgcolor: 'action.selected' }} />
              </> : <Typography>{query.data.enabled ? 'この締め月には給与対象がありません。' : '給与機能は利用停止中です。'}</Typography>}
              <Typography variant="body2" color="text.secondary">
                対象の給与期間・条件未設定を含む件数
                {progress.phases.archive > 0 && '（停止・対象外・過去版 ' + progress.phases.archive + '件を除く）'}
              </Typography>
            </Stack>
            {query.data.enabled && progress.total > 0 && <Stack spacing={0.5}>
              <Typography component="h2" variant="h6">{canEdit ? '残りの作業' : '給与の処理状況（閲覧のみ）'}</Typography>
              <Stack role="group" aria-label={canEdit ? '残りの作業' : '給与の処理状況（閲覧のみ）'}>
                {registerJobs.map(job => overviewLink(registerPhaseLabels[job], job, progress.phases[job], [
                  job === 'prepare' && preparationDescription,
                  progress.phases[job] > progress.manageable[job] && 'うち閲覧のみ ' + (progress.phases[job] - progress.manageable[job]) + '件',
                ].filter(Boolean).join('・'), !progress.phases[job] && statusFilter !== job))}
              </Stack>
              {workCount === 0 && <Typography variant="body2" color="text.secondary">今行う必要のある給与処理はありません。</Typography>}
              {canEdit && workCount > 0 && registerJobs.every(job => !progress.manageable[job])
                && <Typography variant="body2" color="text.secondary">担当する管理対象に行う必要のある給与処理はありません。</Typography>}
            </Stack>}
            {progress.phases.waiting > 0 && overviewLink(registerPhaseLabels.waiting, 'waiting', progress.phases.waiting, '通常は操作不要')}
            {allFuture && <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1}>
              <Typography variant="body2">この範囲の給与は締日前です。</Typography>
              {canGoPrevious && <AppButton variant="text" disabled={locked} onClick={() =>
                changeScope({ month: monthOf(monthRange(month, -1).start), filter: 'all', status: undefined })}>前の締め月を見る</AppButton>}
            </Stack>}
            <Stack role="group" aria-label="給与の閲覧・検索">
              {overviewLink('給与一覧・職員検索', 'all')}
              {overviewLink(registerPhaseLabels.done, 'done', progress.phases.done)}
              {progress.phases.archive > 0 && overviewLink(registerPhaseLabels.archive, 'archive', progress.phases.archive)}
            </Stack>
          </Stack>}
        </Stack>}
        {query.data && showList && <>
          {!compare && !jobList && <Typography variant="body2" color="text.secondary">{
            statusFilter === 'held' ? '保留（全件）'
              : statusFilter === 'pending' ? '未計算（全件）'
                : statusFilter && Object.hasOwn(registerTaskLabels, statusFilter)
                  ? registerTaskLabels[statusFilter as keyof typeof registerTaskLabels] : ''
          }</Typography>}
          {allFuture && <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1}>
            <Typography variant="body2">この範囲の給与は締日前です。</Typography>
            {canGoPrevious && <AppButton variant="text" disabled={locked} onClick={() =>
              changeScope({ month: monthOf(monthRange(month, -1).start), filter: 'all', status: 'all' })}>前の締め月を見る</AppButton>}
          </Stack>}
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 13rem), 1fr))' }}>
            <Autocomplete options={staffOptions} getOptionLabel={option => option.label}
              isOptionEqualToValue={(option, current) => option.value === current.value}
              value={staffOptions.find(option => option.value === staff) ?? staffOptions[0]}
              disableClearable disabled={locked}
              onChange={(_, value) => changeScope({ staff: value.value })}
              renderInput={params => <AppTextField {...params} label="職員" placeholder="職員名で検索" />} />
            <SelectField label="給与期間" value={filter} disabled={locked} onChange={v => changeScope({ filter: v })}
              options={[{ value: 'all', label: 'すべての期間' }, ...periods.map(p => ({ value: p, label: periodLabel(p) }))]} />
          </Box>
        </>}
        {query.data && !query.data.enabled && <Alert severity="info">{heldMessage('paused')}</Alert>}
        {query.data && scope.row && !current && <Alert severity="info"
          action={<AppButton variant="text" disabled={busy} onClick={close}>解除</AppButton>}>
          選択した契約・期間または確定版が変わりました。対象を選び直してください。
        </Alert>}
        {!query.loading&&!query.error&&scoped.filter(row=>row.canManage&&rowKey(row)!==(active&&rowKey(active))
          &&(attempts[rowKey(row)]?.unknown||scope.row===rowKey(row)&&attempts[rowKey(row)])).map(row=>{
          const key=rowKey(row),value=attempts[key];
          return <Stack key={key} spacing={0.5}>
            <Typography variant="body2">{[personLabel(row,rows),contractLabel(row),periodLabel(periodKey(row))].filter(Boolean).join('　')}</Typography>
            <PayrollReceiptCoordinate org={org} value={value} busy={locked} onResolved={()=>rememberAttempts({[key]:{...value,unknown:false}})}/>
          </Stack>;
        })}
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
        {!query.data ? <LoadState error={query.error} retry={query.refresh} /> : showList && <Box>
          <Typography component="h2" id="payroll-list" tabIndex={-1} variant="h6" mb={1}>{listTitle}　{filtered.length}件</Typography>
          {jobList ? <Stack component="ul" role="list" aria-label={listTitle} sx={{ p: 0, m: 0, listStyle: 'none' }}>
            {visible.length === 0 && <Typography component="li" variant="body2" color="text.secondary" py={2}>この条件に一致する給与はありません。</Typography>}
            {visible.map(row => <Stack component="li" key={rowKey(row)} spacing={1} sx={{ borderBottom: 1, borderColor: 'divider', py: 1.5, px: 1, bgcolor: row === current ? 'action.selected' : undefined }}>
              <Stack direction="row" alignItems="baseline" justifyContent="space-between" gap={1} flexWrap="wrap">
                {name(row)}{amounts(row)}
              </Stack>
              {!active && dates(row)}
              {status(row)}{controls(row)}
            </Stack>)}
          </Stack> : <DataTable rows={visible} getRowKey={rowKey} emptyTitle={rows.length ? '条件に一致する給与はありません' : '対象の職員がいません'}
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
            </Stack>} />}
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
          attempted={attemptedRow} reportAttempt={value => rememberAttempts({[rowKey(active)]:value})}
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
