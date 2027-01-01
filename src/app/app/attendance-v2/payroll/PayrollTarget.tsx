import RefreshIcon from '@mui/icons-material/Refresh';
import EditIcon from '@mui/icons-material/Edit';
import { useCallback, useEffect, useRef, useState, type FormEvent, type SyntheticEvent } from 'react';
import { AppButton, AppTextField } from '@/components/ui';
import { Alert, Divider, IconButton, Stack, Tooltip, Typography } from '@/components/ui/mui';
import { applyPayrollOperation, downloadPayrollStatement, getPayrollTarget, savePayrollMaterials } from '@/app/actions/normalPayroll';
import { useRecordQuery } from '@/hooks/useRecordQuery';
import { ActionResultError, readActionResult } from '@/utils/actionResult';
import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import { payrollHref, payrollReturnQuery, type PayrollLocation } from '@/features/attendance/payroll/location';
import { PayrollSources } from './PayrollSources';
import { StatementBreakdown } from '@/features/attendance/payroll/StatementBreakdown';
import type { Adoption, Materials, PayrollOutcome, Revision, Row, Target } from '@/features/attendance/payroll/schema';
import {
  dateRange, difference, heldMessage, periodOf, resultNotice, rowKey, stateLabel, timeLabel, unknownNotice, yen, type Notice,
} from '@/features/attendance/payroll/presentation';
import { LoadState, renderQueryError } from '@/features/attendance/payroll/workspace';

type Props = {
  org: string; row: Row; viewerReload?: number; label: string; contractLabel: string; scope: PayrollLocation; receipt?: string;
  locked: boolean; setBusy: (busy: boolean) => void; close: () => void; onChanged: (receipt?: string) => Promise<void>;
};
type Result = PayrollOutcome | { status: 'download'; csv: string; recordId: string };
const verbs = { review: '計算結果を確認', finalize: '給与を確定', release: '本人に公開' };

function saveFile(csv: string, recordId: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'care-record-statement-' + recordId + '.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function PayrollTarget({ org, row, viewerReload, label, contractLabel, scope, receipt, locked: registerLocked, setBusy, close, onChanged }: Props) {
  const { month } = scope;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView?.({ block: 'nearest' });
  }, []);
  const [notice, setNotice] = useState<Notice>();
  const { staffId, contractId, periodStart, periodEnd } = row;
  // Preserve the open panel on ordinary reloads. A changed calculation or
  // authorization must drop the old detail before its actions become usable.
  const load = useCallback(() => {
    if (!contractId || !periodStart || !periodEnd) throw new Error('Missing period');
    return readActionResult(getPayrollTarget(org, { staffId, contractId, periodStart, periodEnd }));
  }, [org, staffId, contractId, periodStart, periodEnd]);
  const query = useRecordQuery<Target | null>({
    organizationId: org, queryKey: [rowKey(row), row.canManage ? row.pin : viewerReload, row.state, row.canManage, row.canOpenWork].join('/'),
    empty: null, load, onError: renderQueryError,
  });
  const latest = query.data?.history[0];
  // An applied finalize returns the event ID. A replay returns the statement
  // ID. Advance only after both authorized reads agree on that exact version.
  const sameVersion = (row.statementId ?? undefined) === latest?.id;
  const justFinalized = latest && receipt && (latest.recordId === receipt || latest.id === receipt);
  const stale = query.data && (!sameVersion || (scope.statement !== latest?.id && !justFinalized));
  const target = stale ? null : query.data;
  // The target is keyed by employee, contract and period. Keep only open
  // disclosures while the amounts and sources are removed for verification.
  const register = [row.statementId, row.revision, row.canManage, row.canOpenWork].join('/');
  const [view, setView] = useState<{ register: string; verified: string; open: Record<string, boolean> }>({
    register, verified: '', open: {},
  });
  const verified = target
    ? [latest?.revision, target.canManage, target.canOpenWork, target.actualStart, target.actualEnd].join('/')
    : query.loading && !stale && view.register === register ? view.verified : 'unavailable';
  if (view.register !== register || view.verified !== verified) {
    // Honor a return to an original only on entry, never after access was lost.
    const day = !view.verified && view.register === register && scope.day;
    const work = !!(day && target?.actualStart && target.actualEnd && target.actualStart <= day && day < target.actualEnd
      && row.canOpenWork && target.canOpenWork);
    setView({ register, verified, open: { work } });
  }
  function expand(key: string, open: boolean) {
    setView(previous => previous.register !== register || previous.verified !== verified || !!previous.open[key] === open
      ? previous : { ...previous, open: { ...previous.open, [key]: open } });
  }
  function disclosure(key: string) {
    return {
      open: !!view.open[key],
      onToggle: (event: SyntheticEvent<HTMLDetailsElement>) => expand(key, event.currentTarget.open),
    };
  }
  const location = { ...scope, statement: row.statementId ?? undefined };
  const confirmedHref = sameVersion && justFinalized ? payrollHref(location) : undefined;
  useEffect(() => {
    if (confirmedHref) window.history.replaceState(null, '', confirmedHref);
  }, [confirmedHref]);
  const period = periodOf(row);
  if (!period) return null;
  const back = payrollReturnQuery(location);
  const baseline = target?.history.find(d => !!d.issueId);
  const canManage = row.canManage && target?.canManage;
  const canOpenWork = row.canOpenWork && target?.canOpenWork;
  const canIssue = latest && !latest.issueId && (target?.state === 'finalized' || target?.state === 'published');
  const locked = registerLocked || query.loading;
  const start = target?.actualStart ?? period.periodStart;
  const end = target?.actualEnd ?? period.periodEnd;
  const workLink = '/app/attendance-v2/work?staff=' + staffId + '&start=' + start + '&end=' + end + '&' + back;
  const conditions = '/app/attendance-v2/settings/payroll?staff=' + staffId + '&contract=' + period.contractId + '&month=' + month + '&' + back;
  const recalculate = '/app/attendance-v2/recalculation?staff=' + staffId + '&day=' + start + '&kind=payroll&month=' + month + '&' + back;
  const stage = target?.state === 'candidate' ? 'review' : target?.state === 'reviewed' ? 'finalize'
    : target?.canPublish ? 'release' : null;

  async function mutate(action: () => Promise<Result>, success: string, finalize = false) {
    if (locked || !canManage) return;
    let finalized: string | undefined;
    const lifetime = captureWorkspaceSession();
    setBusy(true);
    setNotice(undefined);
    try {
      const result = await action();
      if (lifetime.aborted) return;
      if (result.status === 'download') {
        saveFile(result.csv, result.recordId);
        setNotice({ severity: 'success', text: success });
      } else {
        if (finalize && result.status !== 'held') finalized = result.id;
        setNotice(resultNotice(result, success));
      }
    } catch (error) {
      if (!lifetime.aborted) setNotice(error instanceof ActionResultError
        && ['FORBIDDEN', 'VALIDATION_ERROR', 'VERSION_CONFLICT'].includes(error.code)
        ? { severity: 'warning', text: error.message } : unknownNotice);
    } finally {
      if (!lifetime.aborted) {
        // A timeout is not a failed write. Resolve the exact version via
        // authoritative history before exposing another operation.
        await query.refresh();
        await onChanged(finalized);
        setBusy(false);
      }
    }
  }
  function apply(stage: Adoption['stage']) {
    const pin = target?.pin;
    if (!period || !pin) return;
    return mutate(() => readActionResult(applyPayrollOperation(org, {
      ...period, stage, pin, statementId: latest?.id ?? null, request: crypto.randomUUID(),
    })), verbs[stage] + 'しました。', stage === 'finalize');
  }
  function download(doc: Revision, issue: boolean) {
    return mutate(() => readActionResult(downloadPayrollStatement(org, {
      staffId, statementId: doc.id, prior: issue ? baseline?.issueId ?? null : doc.issueId, issue, request: crypto.randomUUID(),
    })), issue ? '確定CSVを発行しました。' : '発行済みのCSVを再取得しました。');
  }
  function saveMaterials(facts: Materials['facts']) {
    const basis = target?.basisPin;
    if (!period || !basis) return;
    return mutate(() => readActionResult(savePayrollMaterials(org, {
      ...period, basis, facts, previous: target.previousInput ?? null, request: crypto.randomUUID(),
    })), '根拠を保存し、給与を再計算しました。');
  }
  return <Stack id="payroll-detail" component="section" aria-label={label + 'の給与'} spacing={1.5}
    sx={{ minWidth: 0, overflowWrap: 'anywhere', fontVariantNumeric: 'tabular-nums' }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={1}>
        <Typography component="h2" variant="h6" tabIndex={-1} ref={heading}>{label}の給与</Typography>
        <AppButton variant="text" disabled={registerLocked} onClick={close}>一覧へ戻る</AppButton>
      </Stack>
      {contractLabel && <Typography>{contractLabel}</Typography>}
      <Typography>給与期間　{dateRange(period.periodStart, period.periodEnd)}</Typography>
      {(start !== period.periodStart || end !== period.periodEnd) &&
        <Typography>在籍・適用期間　{dateRange(start, end)}</Typography>}
      {notice && <Alert severity={notice.severity}>{notice.text}</Alert>}
      {stale && !registerLocked ? <Alert severity="warning">一覧と確定版が変わりました。一覧を再読して対象を選び直してください。</Alert>
        : !target ? <LoadState error={query.error} retry={query.refresh} /> : <>
        <Stack direction="row" alignItems="center" gap={1.5} flexWrap="wrap">
          <Typography>{stateLabel[target.state]}</Typography>
          {latest && <Typography>第{latest.revision}版
            {!['finalized', 'published'].includes(target.state) && (latest.publishedAt ? ' 公開済み' : ' 非公開')}
          </Typography>}
          <Tooltip title="この給与を更新"><span><IconButton aria-label="この給与を更新" disabled={locked} onClick={query.refresh}><RefreshIcon /></IconButton></span></Tooltip>
        </Stack>
        {target.reason && <Alert severity={target.reason === 'archive' ? 'info' : 'warning'}>
          {heldMessage(target.reason)}
          {target.dependency && target.checkDate && '　' + target.checkDate + ' ' + heldMessage(target.dependency)}
        </Alert>}
        {target.detail && <>
          {latest && ['candidate', 'reviewed'].includes(target.state) && <Alert severity="info">
            訂正候補です。第{latest.revision}版との差額　{difference(target.detail.gross - latest.detail.gross)}
          </Alert>}
          <StatementBreakdown detail={target.detail} disclosure={disclosure} />
        </>}
        {canOpenWork && target.actualStart && target.actualEnd
          && period.periodStart <= target.actualStart && target.actualStart < target.actualEnd
          && target.actualEnd <= period.periodEnd && <PayrollSources
            key={target.actualStart + '/' + target.actualEnd} org={org} staffId={staffId}
            expanded={!!view.open.work} setExpanded={open => expand('work', open)}
            start={target.actualStart} end={target.actualEnd} scope={location} disabled={locked} />}
        <Stack direction="row" gap={1} flexWrap="wrap">
          {canOpenWork && <AppButton disabled={locked} variant="outlined" href={workLink}>勤怠・締めを確認</AppButton>}
          {canManage && <AppButton disabled={locked} variant="outlined" href={conditions} startIcon={<EditIcon />}>給与条件</AppButton>}
          {canManage && <AppButton disabled={locked} variant="text" href={recalculate}>再計算・処理状況</AppButton>}
        </Stack>
        {canManage && <>
          {target.state === 'finalized' && !target.canPublish && <Alert severity="warning">{heldMessage('recipient')}</Alert>}
          {target.state === 'reviewed' && <Typography>確定すると非公開の明細を作成します。</Typography>}
          {target.canPublish && <Typography>公開すると本人がこの版を閲覧できます。</Typography>}
          {stage && <AppButton disabled={locked} onClick={() => apply(stage)}>{verbs[stage]}</AppButton>}
          {canIssue && <Stack spacing={1}>
            <Typography variant="body2">{baseline
              ? '最終発行の第' + baseline.revision + '版との差額　' + difference(latest.detail.gross - baseline.detail.gross)
              : '初回の発行には総額を記載します。'}支払い・振込は行いません。</Typography>
            <AppButton variant="outlined" disabled={locked}
              onClick={() => download(latest, true)}>{baseline ? '差額CSVを取得' : '確定CSVを取得'}</AppButton>
          </Stack>}
          {(target.requests?.length || target.external) ? <MaterialsForm key={target.basisPin + '/' + target.previousInput}
            target={target} disabled={locked} save={saveMaterials} /> : null}
        </>}
        {!!target.history.length && <>
          <Divider />
          <Typography variant="h6" component="h3">確定・公開・発行履歴</Typography>
          {target.history.map(doc => <Stack key={doc.id} spacing={1} data-testid={'salary-version-' + doc.revision}>
            <Typography fontWeight={500}>第{doc.revision}版　{yen(doc.detail.gross)}
              {doc.difference !== null && '（前版比 ' + difference(doc.difference) + '）'}</Typography>
            <Typography variant="body2">確定　{timeLabel(doc.at)}　{doc.publishedAt ? '公開　' + timeLabel(doc.publishedAt) : '非公開'}</Typography>
            {doc.issuedAt && <Typography variant="body2">CSV発行　{timeLabel(doc.issuedAt)}</Typography>}
            {doc.issueId && canManage && <AppButton disabled={locked} variant="outlined" onClick={() => download(doc, false)}>
              第{doc.revision}版のCSVを再取得
            </AppButton>}
            <details {...disclosure(doc.id)}>
              <summary>第{doc.revision}版の内訳</summary>
              <Typography variant="body2">{dateRange(doc.detail.start, doc.detail.end)}</Typography>
              {doc.issuedAt && <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>文書ID：{doc.recordId}</Typography>}
              <StatementBreakdown detail={doc.detail} summarized disclosure={key => disclosure(doc.id + '/' + key)} />
            </details>
          </Stack>)}
        </>}
      </>}
  </Stack>;
}

function MaterialsForm({ target, disabled, save }: {
  target: Target; disabled: boolean; save: (facts: Materials['facts']) => void;
}) {
  const facts = target.facts;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    save({
      reference: String(data.get('reference') ?? '').trim(),
      quantities: Object.fromEntries((target.requests ?? []).map(r => [r.key, Number(data.get(r.key))])),
      grossYen: target.external ? Number(data.get('grossYen')) : null,
      workedSeconds: target.external ? Number(data.get('workedSeconds')) : null,
    });
  }
  const numeric = { htmlInput: { inputMode: 'numeric' as const, pattern: '[0-9]+', maxLength: 16 } };
  return <details open={!facts}>
    <summary>期間ごとの算定根拠</summary>
    <form onSubmit={submit}><Stack spacing={2} mt={2}>
      {(target.requests ?? []).map(r => <AppTextField key={r.key} name={r.key} required disabled={disabled}
        label={r.label + (r.unit === 'km' ? '（m）' : r.unit === 'actual' ? '（円）' : '（回）')}
        helperText={r.from + ' 適用分'} defaultValue={facts?.quantities[r.key] ?? ''} slotProps={numeric} />)}
      {target.external && <>
        <AppTextField name="grossYen" required label="外部の控除前総額（円）" disabled={disabled}
          defaultValue={facts?.grossYen ?? ''} slotProps={numeric} />
        <AppTextField name="workedSeconds" required label="外部の実働（秒）" disabled={disabled}
          defaultValue={facts?.workedSeconds ?? ''} slotProps={numeric} />
      </>}
      <AppTextField name="reference" label="確認した根拠の参照番号" required disabled={disabled}
        defaultValue={facts?.reference ?? ''} slotProps={{ htmlInput: { maxLength: 120 } }} />
      <AppButton type="submit" disabled={disabled}>根拠を保存して計算</AppButton>
    </Stack></form>
  </details>;
}
