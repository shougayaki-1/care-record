import RefreshIcon from '@mui/icons-material/Refresh';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type SyntheticEvent } from 'react';
import { AppButton, AppTextField } from '@/components/ui';
import { Alert, Box, IconButton, Stack, Tooltip, Typography } from '@/components/ui/mui';
import { useConfirm, type ConfirmOptions } from '@/components/ui/ConfirmProvider';
import { applyPayrollOperation, downloadPayrollStatement, getPayrollTarget, savePayrollMaterials, previewPayrollHourlyRate } from '@/app/actions/normalPayroll';
import { useRecordQuery } from '@/hooks/useRecordQuery';
import { ActionResultError, readActionResult } from '@/utils/actionResult';
import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import { payrollHref, payrollReturnQuery, type PayrollLocation } from '@/features/attendance/payroll/location';
import { PayrollSources } from './PayrollSources';
import { StatementBreakdown } from '@/features/attendance/payroll/StatementBreakdown';
import type { Adoption, Materials, PayrollOutcome, Revision, Row, Target, Period } from '@/features/attendance/payroll/schema';
import {
  dateRange, difference, heldMessage, payrollResolution, periodOf, resultNotice, rowKey, stateLabel, timeLabel, unknownNotice, yen, type Notice,
} from '@/features/attendance/payroll/presentation';
import { LoadState, renderQueryError } from '@/features/attendance/payroll/workspace';
import { useWorkspace } from '@/context/WorkspaceContext';
import { useAttendanceMenu } from '@/features/attendance/AttendanceNavigation';
import { CopyMcpCoordinate } from '@/features/attendance/payroll/CopyMcpCoordinate';
import { payrollConsentHref, payrollCoordinate, type PayrollOperationCoordinate } from '@/features/attendance/payroll/mcpContext';
import { destinations } from '@/features/attendance/navigation';

type Props = {
  org: string; row: Row; viewerReload?: number; label: string; contractLabel: string; scope: PayrollLocation; receipt?: string;
  attempted?: PayrollOperationCoordinate; reportAttempt?: (value: PayrollOperationCoordinate) => void;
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

export function PayrollTarget({ org, row, viewerReload, label, contractLabel, scope, receipt, attempted, reportAttempt, locked: registerLocked, setBusy, close, onChanged }: Props) {
  const { month } = scope;
  const { currentOrg } = useWorkspace();
  const menu = useAttendanceMenu();
  const owner = currentOrg?.id === org && currentOrg.role === 'owner';
  const canSetRules = owner || Boolean(menu?.paths.has(destinations.workSettings));
  const confirm = useConfirm();
  const historyHeading = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView?.({ block: 'nearest' });
  }, []);
  const [notice, setNotice] = useState<Notice>();
  const [localReceipt, setLocalReceipt] = useState<PayrollOperationCoordinate>();
  const operationReceipt = reportAttempt ? attempted : localReceipt;
  const setOperationReceipt = reportAttempt ?? setLocalReceipt;
  const submitting = useRef(false);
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
  // Confirm the exact visible calculation or confirmed revision, never a
  // replacement read that arrived while the dialog was open.
  const adoptionView = !query.loading && row.canManage && target?.canManage && target.pin
    ? [org, rowKey(row), scope.month, scope.row, scope.statement, row.pin,
      target.pin, target.state, target.canPublish, target.detail?.gross, latest?.id, latest?.detail.gross,
      target.actualStart, target.actualEnd].join('/')
    : null;
  const liveAdoption = useRef<string | null>(null);
  useLayoutEffect(() => {
    liveAdoption.current = adoptionView;
    return () => { liveAdoption.current = null; };
  }, [adoptionView]);
  const period = periodOf(row);
  if (!period) return null;
  const back = payrollReturnQuery(location);
  const baseline = target?.history.find(d => !!d.issueId);
  const canManage = row.canManage && target?.canManage;
  const canOpenWork = row.canOpenWork && target?.canOpenWork;
  const canIssue = latest && !latest.issueId && (target?.state === 'finalized' || target?.state === 'published');
  const locked = registerLocked || query.loading || Boolean(operationReceipt?.unknown);
  const start = target?.actualStart ?? period.periodStart;
  const end = target?.actualEnd ?? period.periodEnd;
  const workLink = '/app/attendance-v2/work?staff=' + staffId + '&start=' + start + '&end=' + end + '&' + back;
  const conditions = '/app/attendance-v2/settings/payroll?staff=' + staffId + '&contract=' + period.contractId + '&month=' + month + '&' + back;
  const recalculate = '/app/attendance-v2/recalculation?staff=' + staffId + '&day=' + start + '&kind=payroll&month=' + month + '&' + back;
  const stage = target?.state === 'candidate' ? 'review' : target?.state === 'reviewed' ? 'finalize'
    : target?.canPublish ? 'release' : null;
  // Select guidance only from the fresh authorized target. A query reason is
  // not a new workflow state, and never gives a caller a permission.
  const reason = target?.reason ?? (target?.state === 'finalized' && !target.canPublish && canManage ? 'recipient' : null);
  const issue = reason === 'attendance' && target?.dependency === 'rules' ? 'rules' : reason;
  const resolution = payrollResolution(issue);
  const waitLabel = reason === 'future' ? '締め日前' : reason === 'paused' ? '利用停止中'
    : reason === 'archive' ? '以前の確定履歴' : !reason && target?.state === 'pending'
      ? row.queue === 'queued' ? '再計算待ち' : row.queue === 'retry' ? '再試行中' : null : null;
  const ruleLink = destinations.workSettings + '?settingsPane=rules&staff=' + staffId + '&ruleDate=' + (target?.checkDate ?? start) + '&' + back;
  const employerLink = destinations.settings + '?settingsPane=office&' + back;
  const employmentLink = '/app/staff/attendance?staff=' + staffId + '&' + back;
  const canEditOffice = !!(canManage && owner);
  const hasMaterials = !!(canManage && (target?.requests?.length || target?.external));
  const materialsPrimary = !stage && resolution === 'materials' && hasMaterials;
  const primaryConditions = !stage && resolution === 'conditions' && canManage;
  const primaryWork = !stage && (resolution === 'work' || (resolution === 'rules' && !canSetRules)) && canOpenWork;
  const primaryRecalculate = !stage && resolution === 'recalculate' && canManage;
  const primaryRules = !stage && resolution === 'rules' && canSetRules;
  const isConfirmed = target?.state === 'finalized' || target?.state === 'published';
  // Delivery is optional. A recipient who cannot receive this already
  // confirmed version is not a blocker to completing the payroll itself.
  const publicationNeedsRecipient = isConfirmed && resolution === 'recipient';

  async function mutate(action: () => Promise<Result>, success: string, operation: string, request: string, finalize = false, confirmation?: ConfirmOptions) {
    if (!period || locked || !canManage || submitting.current || operationReceipt?.unknown) return;
    submitting.current = true;
    let finalized: string | undefined;
    let attempted = false;
    const lifetime = captureWorkspaceSession();
    setBusy(true);
    setNotice(undefined);
    try {
      if (confirmation) {
        if (!await confirm(confirmation) || lifetime.aborted) return;
        if (!adoptionView || liveAdoption.current !== adoptionView) {
          if (liveAdoption.current) setNotice({ severity: 'warning', text: '対象または計算結果が変わりました。最新の内容を確認してください。' });
          return;
        }
      }
      attempted = true;
      // The UUID belongs to the genuine existing Web action. It is only a
      // lookup coordinate, not evidence that the action succeeded.
      const coordinate = { ...period, operation, request };
      setOperationReceipt(coordinate);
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
      if (!lifetime.aborted && attempted && !(error instanceof ActionResultError
        && ['FORBIDDEN', 'VALIDATION_ERROR', 'VERSION_CONFLICT'].includes(error.code))) {
        setOperationReceipt({ ...period, operation, request, unknown: true });
      }
      if (!lifetime.aborted) setNotice(error instanceof ActionResultError
        && ['FORBIDDEN', 'VALIDATION_ERROR', 'VERSION_CONFLICT'].includes(error.code)
        ? { severity: 'warning', text: error.message } : unknownNotice);
    } finally {
      if (!lifetime.aborted) {
        // A timeout is not a failed write. Resolve the exact version via
        // authoritative history before exposing another operation.
        if (attempted) {
          await query.refresh();
          await onChanged(finalized);
        }
        submitting.current = false;
        setBusy(false);
      }
    }
  }
  function apply(stage: Adoption['stage']) {
    const pin = target?.pin;
    if (!period || !pin) return;
    const gross = stage === 'release' ? latest?.detail.gross : target?.detail?.gross;
    const confirmation = stage === 'review' ? undefined : {
      title: verbs[stage] + 'しますか',
      confirmText: stage === 'finalize' ? '確定する' : '公開する',
      message: <>{label}{contractLabel && '　' + contractLabel}<br />
        給与期間　{dateRange(period.periodStart, period.periodEnd)}<br />
        {(start !== period.periodStart || end !== period.periodEnd) && <>在籍・適用期間　{dateRange(start, end)}<br /></>}
        控除前総額　{gross == null ? '未計算' : yen(gross)}<br />
        {stage === 'finalize' ? '非公開の給与明細を作成します。' : 'この確定版を本人に公開します。'}</>,
    };
    const request = crypto.randomUUID();
    return mutate(() => readActionResult(applyPayrollOperation(org, {
      ...period, stage, pin, statementId: latest?.id ?? null, request,
    })), verbs[stage] + 'しました。', stage, request, stage === 'finalize', confirmation);
  }
  function download(doc: Revision, issue: boolean) {
    const request = crypto.randomUUID();
    return mutate(() => readActionResult(downloadPayrollStatement(org, {
      staffId, statementId: doc.id, prior: issue ? baseline?.issueId ?? null : doc.issueId, issue, request,
    })), issue ? '確定CSVを発行しました。' : '発行済みのCSVを再取得しました。', issue ? 'csv_issue' : 'csv_retrieve', request);
  }
  function saveMaterials(facts: Materials['facts']) {
    const basis = target?.basisPin;
    if (!period || !basis) return;
    const request = crypto.randomUUID();
    return mutate(() => readActionResult(savePayrollMaterials(org, {
      ...period, basis, facts, previous: target.previousInput ?? null, request,
    })), '根拠を保存し、給与を再計算しました。', 'materials', request);
  }
  const stageAction = canManage && stage && stage !== 'release' && <Stack spacing={0.5} alignItems={{ xs: 'stretch', sm: 'flex-start' }}>
    <Typography variant="body2" color="text.secondary">
      {stage === 'review' ? '対象期間、金額と内訳を確認してから進めてください。'
        : '確定すると非公開の明細を作成します。'}
    </Typography>
    <AppButton disabled={locked || !target?.pin} onClick={() => apply(stage)}>{verbs[stage]}</AppButton>
    {!target?.pin && <Typography variant="body2" color="text.secondary">最新の計算根拠を確認してください。</Typography>}
  </Stack>;
  return <Stack id="payroll-detail" component="section" aria-label={label + 'の給与'} spacing={1.5}
    sx={{ minWidth: 0, overflowWrap: 'anywhere', fontVariantNumeric: 'tabular-nums', bgcolor: 'background.paper' }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" useFlexGap flexWrap="wrap" gap={1}>
        <Typography component="h2" variant="h6" tabIndex={-1} ref={heading}>{label}の給与</Typography>
        <AppButton variant="text" intent="secondary" disabled={registerLocked} onClick={close}>一覧へ戻る</AppButton>
      </Stack>
      <Typography>給与期間　{dateRange(period.periodStart, period.periodEnd)}</Typography>
      {(contractLabel || start !== period.periodStart || end !== period.periodEnd) &&
        <Stack spacing={0.25}>
          {contractLabel && <Typography variant="body2" color="text.secondary">{contractLabel}</Typography>}
          {(start !== period.periodStart || end !== period.periodEnd) &&
            <Typography variant="body2" color="text.secondary">在籍・適用期間　{dateRange(start, end)}</Typography>}
        </Stack>}
      {notice && <Alert severity={notice.severity}>{notice.text}</Alert>}
      {operationReceipt && canManage && <PayrollReceiptCoordinate org={org} value={operationReceipt} busy={registerLocked || query.loading} onResolved={() => setOperationReceipt({...operationReceipt,unknown:false})} />}
      {stale && !registerLocked ? <Alert severity="warning">一覧と確定版が変わりました。一覧を再読して対象を選び直してください。</Alert>
        : !target ? <LoadState error={query.error} retry={query.refresh} /> : <>
        <Stack direction="row" alignItems="center" gap={1} useFlexGap flexWrap="wrap">
          <Typography fontWeight={500}>{waitLabel ?? stateLabel[target.state]}</Typography>
          {latest && isConfirmed && <Typography variant="body2">第{latest.revision}版</Typography>}
          <Tooltip title="この給与を更新"><span><IconButton aria-label="この給与を更新" disabled={locked} onClick={query.refresh}><RefreshIcon /></IconButton></span></Tooltip>
        </Stack>
        <Box>
          <Typography component="h3" variant="body2" color="text.secondary"
            aria-label={'控除前の総支給額　' + (target.detail ? yen(target.detail.gross) : '未計算')}>
            控除前の総支給額
            <Box component="span" sx={{ display: 'block', fontSize: { xs: '1.5rem', sm: '1.875rem' },
              fontWeight: 500, lineHeight: 1.3, color: 'text.primary' }}>{target.detail ? yen(target.detail.gross) : '未計算'}</Box>
          </Typography>
          {target.detail && <Typography variant="body2" color="text.secondary">手取り・支払い額ではありません</Typography>}
          {latest && !isConfirmed && <Typography variant="body2">
            前回確定額 {yen(latest.detail.gross)}（第{latest.revision}版・{latest.publishedAt ? '公開済み' : '非公開'}）
            {target.detail && '／訂正候補との差額 ' + difference(target.detail.gross - latest.detail.gross)}
          </Typography>}
        </Box>
        {reason && !publicationNeedsRecipient && <Stack spacing={1}>
          {(['wait', 'history'].includes(resolution) && reason !== 'history')
            ? <Typography variant="body2" role="status" color="text.secondary">{heldMessage(reason)}</Typography>
            : <Alert severity="warning">
              {heldMessage(reason)}
              {target.dependency && target.checkDate && '　' + target.checkDate + ' ' + heldMessage(target.dependency)}
            </Alert>}
          {/* Keep the reason beside its available, existing remedy. Do not
              infer a permission or make payment/publishing prerequisites. */}
          <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ xs: 'stretch', sm: 'center' }} gap={1} useFlexGap flexWrap="wrap">
            {primaryConditions && <AppButton disabled={locked} href={conditions}>給与条件</AppButton>}
            {primaryWork && <AppButton disabled={locked} href={workLink}>勤怠・締めを確認</AppButton>}
            {primaryRules
              && <AppButton disabled={locked} href={ruleLink}>勤務規則を確認</AppButton>}
            {!stage && resolution === 'employer' && canEditOffice
              && <AppButton disabled={locked} href={employerLink}>雇用主を確認</AppButton>}
            {!stage && (resolution === 'employment' || resolution === 'recipient') && canEditOffice
              && <AppButton disabled={locked} href={employmentLink}>職員の所属・在籍を確認</AppButton>}
            {primaryRecalculate && <AppButton disabled={locked} href={recalculate}>再計算・処理状況</AppButton>}
            {!stage && resolution === 'reload' && <AppButton intent="secondary" disabled={locked} onClick={query.refresh}>最新の内容を確認</AppButton>}
            {resolution === 'history' && target.history.length > 0 && <AppButton intent="secondary" onClick={() => {
              expand('history', true);
              historyHeading.current?.focus({ preventScroll: true });
              historyHeading.current?.scrollIntoView?.({ block: 'nearest' });
            }}>履歴を確認</AppButton>}
          </Stack>
          {resolution === 'conditions' && !canManage && <Typography variant="body2" color="text.secondary">給与条件を編集できる担当者に確認してください。</Typography>}
          {resolution === 'work' && !canOpenWork && <Typography variant="body2" color="text.secondary">勤怠担当者にこの期間の勤務を確認してもらってください。</Typography>}
          {resolution === 'rules' && !canSetRules && <Typography variant="body2" color="text.secondary">勤務規則の設定担当者に確認してください。</Typography>}
          {['employer', 'employment', 'recipient'].includes(resolution) && !canEditOffice &&
            <Typography variant="body2" color="text.secondary">事業所オーナーに確認してください。</Typography>}
          {resolution === 'materials' && !hasMaterials && <Typography variant="body2" color="text.secondary">給与管理の担当者に算定根拠を確認してください。</Typography>}
          {resolution === 'recalculate' && !canManage && <Typography variant="body2" color="text.secondary">給与管理の担当者に処理状況を確認してください。</Typography>}
        </Stack>}
        {!reason && target.state === 'pending' &&
          <Typography variant="body2" color="text.secondary">計算結果を待っています。通常は自動で更新されます。</Typography>}
        {materialsPrimary && <MaterialsForm key={target.basisPin + '/' + target.previousInput}
          target={target} disabled={locked || !target.basisPin} save={saveMaterials} priority />}
        {target.detail && <StatementBreakdown detail={target.detail} summarized compact
          showPeriod={target.detail.start !== start || target.detail.end !== end}
          disclosure={disclosure} />}
        {stageAction}
        {canManage && isConfirmed && (stage === 'release' || canIssue || latest?.issueId || publicationNeedsRecipient) &&
          <Stack component="section" spacing={1} sx={{ pt: 1, borderTop: 1, borderColor: 'divider' }}>
            <Typography component="h3" variant="subtitle1">必要な場合だけ行うこと</Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ xs: 'stretch', sm: 'center' }} useFlexGap flexWrap="wrap" gap={1}>
              {stage === 'release' && <AppButton variant="outlined" intent="secondary" disabled={locked || !target.pin}
                onClick={() => apply('release')}>{verbs.release}</AppButton>}
              {canIssue && <AppButton variant="outlined" intent="secondary" disabled={locked}
                onClick={() => download(latest, true)}>{baseline ? '差額CSVを取得' : '確定CSVを取得'}</AppButton>}
              {latest?.issueId && <AppButton variant="outlined" intent="secondary" disabled={locked}
                onClick={() => download(latest, false)}>発行済みCSVを再取得</AppButton>}
            </Stack>
            {publicationNeedsRecipient && <Stack spacing={0.5} alignItems={{ xs: 'stretch', sm: 'flex-start' }}>
              <Typography variant="body2">本人に公開する場合：{heldMessage('recipient')}</Typography>
              {canEditOffice
                ? <AppButton disabled={locked} variant="text" intent="secondary" href={employmentLink}>職員の所属・在籍を確認</AppButton>
                : <Typography variant="body2" color="text.secondary">事業所オーナーに確認してください。</Typography>}
            </Stack>}
            {canIssue && <Typography variant="body2" color="text.secondary">{baseline
              ? '最終発行の第' + baseline.revision + '版との差額　' + difference(latest.detail.gross - baseline.detail.gross)
              : '初回の発行には総額を記載します。'}</Typography>}
            <Typography variant="body2" color="text.secondary">本人への公開とCSVは別の操作です。支払い・振込は行いません。</Typography>
          </Stack>}
        {hasMaterials && !materialsPrimary && <MaterialsForm key={target.basisPin + '/' + target.previousInput}
          target={target} disabled={locked || !target.basisPin} save={saveMaterials} />}
        {canManage && target.pin && target.detail && <RateComparison key={target.pin} org={org} period={period}
          pin={target.pin} disabled={locked} />}
        {(canOpenWork || canManage) && <Stack component="section" spacing={1} sx={{ pt: 1, borderTop: 1, borderColor: 'divider' }}>
          <Typography component="h3" variant="subtitle1">関連情報・設定</Typography>
          <Stack direction="row" useFlexGap gap={1} flexWrap="wrap">
            {canOpenWork && !primaryWork && <AppButton disabled={locked} variant="text" intent="secondary" href={workLink}>勤怠・締めを確認</AppButton>}
            {canManage && !primaryConditions && <AppButton disabled={locked} variant="text" intent="secondary" href={conditions}>給与条件</AppButton>}
            {owner && canManage && <AppButton disabled={registerLocked || query.loading} variant="text" intent="secondary"
              href={payrollConsentHref(period, row.statementId ?? undefined)}>AIで給与状況を照会</AppButton>}
            {canManage && !primaryRecalculate && <AppButton disabled={locked} variant="text" intent="secondary" href={recalculate}>再計算・処理状況</AppButton>}
          </Stack>
          {owner && canManage && <CopyMcpCoordinate text={JSON.stringify(payrollCoordinate(org, period))} label="AI照会用の対象をコピー" />}
          {canOpenWork && target.actualStart && target.actualEnd
            && period.periodStart <= target.actualStart && target.actualStart < target.actualEnd
            && target.actualEnd <= period.periodEnd && <PayrollSources
              key={target.actualStart + '/' + target.actualEnd} org={org} staffId={staffId}
              expanded={!!view.open.work} setExpanded={open => expand('work', open)}
              start={target.actualStart} end={target.actualEnd} scope={location} disabled={locked} />}
        </Stack>}
        {!!target.history.length && <Box component="details" {...disclosure('history')}
          sx={{ pt: 1, borderTop: 1, borderColor: 'divider', '& > summary': { cursor: 'pointer', py: 1 } }}>
          <summary ref={historyHeading}>確定・公開・発行履歴（{target.history.length}版）</summary>
          {target.history.map(doc => <Stack key={doc.id} spacing={1} data-testid={'salary-version-' + doc.revision}
            sx={{ py: 1.5, borderBottom: 1, borderColor: 'divider' }}>
            <Typography fontWeight={500}>第{doc.revision}版　{yen(doc.detail.gross)}
              {doc.difference !== null && '（前版比 ' + difference(doc.difference) + '）'}</Typography>
            <Typography variant="body2">確定　{timeLabel(doc.at)}　{doc.publishedAt ? '公開　' + timeLabel(doc.publishedAt) : '非公開'}</Typography>
            {doc.issuedAt && <Typography variant="body2">CSV発行　{timeLabel(doc.issuedAt)}</Typography>}
            {doc.issueId && canManage && <AppButton disabled={locked} variant="outlined" intent="secondary" sx={{ alignSelf: 'flex-start' }} onClick={() => download(doc, false)}>
              第{doc.revision}版のCSVを再取得
            </AppButton>}
            <details {...disclosure(doc.id)}>
              <summary>第{doc.revision}版の内訳</summary>
              <Typography variant="body2">{dateRange(doc.detail.start, doc.detail.end)}</Typography>
              {doc.issuedAt && <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>文書ID：{doc.recordId}</Typography>}
              <StatementBreakdown detail={doc.detail} summarized disclosure={key => disclosure(doc.id + '/' + key)} />
            </details>
          </Stack>)}
        </Box>}
      </>}
  </Stack>;
}

export function PayrollReceiptCoordinate({ org, value, busy, onResolved }: { org: string; value: PayrollOperationCoordinate; busy?: boolean; onResolved: () => void }) {
  return <Stack spacing={1}>
    {value.unknown && <Alert severity="warning">操作結果が不明です。再送せず、確定・公開・発行履歴と照会用IDで結果を確認してください。確認後に操作を再開できます。</Alert>}
    <Box component="details" open={value.unknown || undefined}>
    <Typography component="summary" variant="body2" sx={{ cursor: 'pointer' }}>AIで操作結果を照会する場合</Typography>
    <Typography variant="body2" color="text.secondary">操作種別：{value.operation}　照会用ID（成功を保証するものではありません）</Typography>
    <AppTextField label="照会用ID" value={value.request} slotProps={{ htmlInput: { readOnly: true } }} />
    <CopyMcpCoordinate text={JSON.stringify({ ...payrollCoordinate(org, value), operation: value.operation, request_id: value.request })}
      label="AI照会用の操作情報をコピー" />
    </Box>
    {value.unknown && <AppButton type="button" variant="outlined" intent="secondary" disabled={busy} onClick={onResolved}
      sx={{alignSelf:{xs:'stretch',sm:'flex-start'}}}>結果を確認したので続ける</AppButton>}
  </Stack>;
}

function MaterialsForm({ target, disabled, save, priority = false }: {
  target: Target; disabled: boolean; save: (facts: Materials['facts']) => void; priority?: boolean;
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
  const form = <form onSubmit={submit}><Stack spacing={1.5} sx={{ pt: 1 }}>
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
      <AppButton type="submit" disabled={disabled} variant={priority ? 'contained' : 'outlined'}
        intent={priority ? 'primary' : 'secondary'} sx={{ alignSelf: { sm: 'flex-start' } }}>根拠を保存して計算</AppButton>
      {!target.basisPin && <Typography variant="body2" color="text.secondary">算定根拠を確認できません。最新の給与を読み直してください。</Typography>}
    </Stack></form>;
  return priority ? <Stack component="section" spacing={0.5} sx={{ pt: 1, borderTop: 1, borderColor: 'divider' }}>
    <Typography component="h3" variant="subtitle1">期間ごとの算定根拠</Typography>
    {form}
  </Stack> : <details>
    <summary>期間ごとの算定根拠</summary>
    {form}
  </details>;
}

function RateComparison({ org, period, pin, disabled }: { org: string; period: Period; pin: string; disabled: boolean }) {
  type Preview = Awaited<ReturnType<typeof previewPayrollHourlyRate>>;
  type Data = Extract<Preview, { ok: true }>['data'];
  const [rate, setRate] = useState('');
  const [result, setResult] = useState<Data>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const sequence = useRef(0);
  const valid = /^[1-9][0-9]{0,8}$/.test(rate) && Number(rate) <= 100000000;
  useEffect(() => () => { sequence.current++; }, []);
  async function compare() {
    if (!valid || disabled || loading) return;
    const request = ++sequence.current;
    const lifetime = captureWorkspaceSession();
    setResult(undefined); setError(''); setLoading(true);
    try {
      const data = await readActionResult(previewPayrollHourlyRate(org, { ...period, pin, candidateRate: rate }));
      if (!lifetime.aborted && request === sequence.current) setResult(data);
    } catch {
      if (!lifetime.aborted && request === sequence.current) setError('比較結果を確認できません。対象と現在の計算を確認してください。');
    } finally {
      if (!lifetime.aborted && request === sequence.current) setLoading(false);
    }
  }
  return <Box component="details">
    <Typography component="summary" variant="body2" sx={{ cursor: 'pointer' }}>未保存の時給比較</Typography>
    <Stack spacing={1} sx={{ mt: 1 }}>
      <Typography variant="body2" color="text.secondary">この締め済み期間の基本時給だけを変えた場合の控除前総額を比較します。設定・勤怠・確定済み給与は変更されません。</Typography>
      <AppTextField label="仮の基本時給（円）" value={rate} slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 9 } }}
        disabled={disabled || loading} onChange={e => { sequence.current++; setRate(e.target.value); setResult(undefined); setError(''); }} />
      <Box><AppButton type="button" variant="outlined" disabled={!valid || disabled} loading={loading}
        onClick={compare}>保存せずに比較</AppButton></Box>
      {error && <Alert severity="warning">{error}</Alert>}
      {result?.state === 'held' && <Alert severity="info">{result.reason === 'unsupported'
        ? '複数の適用期間、異なる給与区分、未確定根拠等があるため、この限定比較では計算できません。'
        : heldMessage(result.reason)} 未計算です。</Alert>}
      {result?.state === 'ready' && <Stack spacing={0.5} role="status">
        <Typography>基本時給：{result.currentRate}円 → {result.candidateRate}円</Typography>
        <Typography>現行の控除前総額：{yen(result.currentGrossYen)}</Typography>
        <Typography>候補の控除前総額：{yen(result.candidateGrossYen)}</Typography>
        <Typography>差額：{difference(result.differenceYen)}</Typography>
        <Typography variant="body2" color="text.secondary">試算結果（未保存）。正式な給与確定・支給額ではありません。</Typography>
      </Stack>}
    </Stack>
  </Box>;
}
