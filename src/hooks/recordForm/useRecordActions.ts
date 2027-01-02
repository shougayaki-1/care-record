'use client';

import { useContext, useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { RecordMenuGuardContext, type RecordMenuGuard, type RecordMenuTarget } from '@/context/RecordMenuGuard';
import { useRouter } from 'next/navigation';
import { saveReport as saveReportAction, softDeleteReports, transitionReports } from '@/app/actions/reports';
import { useConfirm } from '@/components/ui/ConfirmProvider';
import { useToast } from '@/components/ui/ToastProvider';
import type { Workspace } from '@/context/WorkspaceContext';
import type { useAsyncRecordAction } from '@/hooks/useAsyncRecordAction';
import { ActionResultError, readActionResult } from '@/utils/actionResult';
import { commitRecordChange } from '@/utils/recordFeedUpdates';
import { readTransitionReceipt, transitionFailure, type ReportTransitionError } from '@/utils/reportTransitionRecovery';
import { prepareHistoryReturn } from './historyReturn';
import { reportSourceReturn } from '@/features/attendance/work/sourceLocation';
import { completeReportListReturn } from '@/utils/reportListRecordReturn';
import { completeStatisticsRecordReturn } from '@/utils/statisticsRecordReturn';
import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import { hasRecordListPredecessor } from './recordSwitchHistory';
import { monthPartPath, reportMonthPart } from './recordMonthPart';
import { getRecordDateErrors, isServiceTimeEntered, isValidTravelExpenseAmount, parseTravelExpenseAmount } from './recordFieldValidation';
import type { RecordFormState, RecordUiState, ReportStatus, TravelExpense } from './types';

type RecordActionsOptions = {
  recordScopeKey: string;
  autosaveAcknowledged: boolean;
  formVisible: boolean;
  shiftReturnPath?: string;
  onNewDraftSaved?: (reportId: string) => void;
  onPrefillSavedReceipt?: (receipt:{reportId:string;revisionId:string;version:number;replayed:boolean;status:ReportStatus})=>Promise<void>|undefined;
  reviewClose?: () => void;
  reviewTransitionSuccess?: (reportId: string, action: 'approve' | 'remand') => void;
  currentOrg: Workspace | null;
  userId?: string | null;
  clientId: string;
  shiftId: string | null;
  segmentId: string | null;
  draftKey: string;
  selectedSegmentId: string | null;
  shiftSegmentCount: number;
  form: RecordFormState;
  selectedHelpers: string[];
  ui: RecordUiState;
  actions: ReturnType<typeof useAsyncRecordAction>;
  externalPending: RefObject<boolean>;
  contentVersionRef: RefObject<number>;
  applyForm: (patch: Partial<RecordFormState>) => void;
  applyUi: (patch: Partial<RecordUiState>) => void;
  discardCommittedAutosave: () => void;
  hasHeldDraft: () => boolean;
  transitionBlocked?: boolean;
  onTransitionBegin: (reportId: string) => void;
  onTransitionSettled: (reportId: string, error: ReportTransitionError | null) => void;
};

function recordOrigin(scope: Parameters<typeof completeReportListReturn>[0], reports: boolean) {
  if (reports) {
    const list = completeStatisticsRecordReturn(scope) ?? completeReportListReturn(scope);
    if (list) return list;
  }
  // Self attendance is independent of the office-wide reports permission.
  return prepareHistoryReturn(scope)?.() ?? reportSourceReturn(scope);
}

/** Share the existing operation lock across all writes and navigate only after success. */
export function useRecordActions({
  recordScopeKey, autosaveAcknowledged, formVisible, shiftReturnPath, onNewDraftSaved, onPrefillSavedReceipt, reviewClose, reviewTransitionSuccess,
  currentOrg, userId, clientId, shiftId, segmentId, draftKey, selectedSegmentId, shiftSegmentCount,
  form, selectedHelpers, ui, actions, externalPending, contentVersionRef, applyForm, applyUi, discardCommittedAutosave, hasHeldDraft, transitionBlocked, onTransitionBegin, onTransitionSettled,
}: RecordActionsOptions) {
  const router = useRouter();
  const sessionLifetime = useRef(captureWorkspaceSession());
  const menuTarget = useRef<RecordMenuTarget | null>(null);
  const confirm = useConfirm();
  // A permission refresh can remove the return path during a confirmation or write.
  const currentShiftPath = useRef(shiftReturnPath);
  const reportsAllowed = currentOrg?.effectivePermissions?.management?.reports === true;
  const currentReportsAllowed = useRef(reportsAllowed);
  useLayoutEffect(() => {
    currentReportsAllowed.current = reportsAllowed;
    return () => { currentReportsAllowed.current = false; };
  }, [reportsAllowed]);
  useLayoutEffect(() => {
    currentShiftPath.current = shiftReturnPath;
    return () => { currentShiftPath.current = undefined; };
  }, [shiftReturnPath]);
  const { showToast } = useToast();
  const [invalidSubmission, setInvalidSubmission] = useState(0);
  const { run, isRunning, attemptKey, finishAttempt } = actions;
  const { currentReportId, currentStatus, isDirty, openCloseDialog, submitting: imageSubmitting } = ui;
  const {
    answers, unresolvedHelperNames, actualStaffs, actualServiceTypeId, startDateTime, endDateTime,
    serviceTime, travelTime, travelExpenses, hasAiDraftSource, selectableStaffs, template, isSpanningMonth, selectedPart, originalShiftTimes,
  } = form;

  const returnToRecords = useCallback(() => {
    if (sessionLifetime.current.aborted) return;
    const reports = currentReportsAllowed.current;
    if (currentOrg && currentReportId && userId) {
      const scope = { userId, organizationId: currentOrg.id, clientId, reportId: currentReportId, draftKey };
      const origin = recordOrigin(scope, reports);
      if (origin) { router.replace(origin); return; }
    }
    if (hasRecordListPredecessor(clientId, draftKey, reports)) { router.back(); return; }
    router.replace(!currentReportId ? '/app/record' : reports ? '/app/reports' : '/app/history');
  }, [clientId, currentOrg, currentReportId, draftKey, router, userId]);

  const handleDeleteReport = useCallback(async () => {
    if (externalPending.current) return;
    if (currentStatus === 'approved') { showToast('承認済みの記録は削除できません', 'error'); return; }
    const outcome = await run(async () => {
      if (!currentReportId || !currentOrg) throw new Error('削除対象が不正です');
      await commitRecordChange(currentOrg.id, () => readActionResult(softDeleteReports(currentOrg.id, [currentReportId], '記録編集画面から削除')));
    }, {
      confirm: () => confirm({ title: '記録の削除', message: '本当に削除しますか？', confirmText: '削除する', confirmColor: 'error' }),
      successMessage: '削除しました', errorMessage: '削除に失敗しました。もう一度操作してください。',
    });
    if (outcome.ok) returnToRecords();
  }, [confirm, currentOrg, currentReportId, currentStatus, returnToRecords, run, showToast, externalPending]);

  const getTravelExpense = useCallback((staffId: string): TravelExpense => {
    const configured = travelExpenses[staffId];
    if (configured) return configured;
    if (currentReportId) return { method: 'car', amountYen: '' };
    const defaultYen = selectableStaffs.find((staff) => staff.id === staffId)?.defaultTravelCostYen;
    return { method: 'car', amountYen: defaultYen == null ? '' : String(defaultYen) };
  }, [currentReportId, selectableStaffs, travelExpenses]);

  const travelExpenseRows = useMemo(() => actualStaffs.map((staff) => {
    const expense = getTravelExpense(staff.staff_id);
    return {
      staff_id: staff.staff_id,
      staff_name: selectableStaffs.find((candidate) => candidate.id === staff.staff_id)?.name ?? '',
      method: expense.method,
      amount_yen: parseTravelExpenseAmount(expense.amountYen),
    };
  }), [actualStaffs, getTravelExpense, selectableStaffs]);

  const validate = useCallback((dateErrors: ReturnType<typeof getRecordDateErrors>) => {
    const ne: Record<string, string> = { ...dateErrors };
    if (!isServiceTimeEntered(serviceTime)) ne['serviceTime'] = '必須項目です';
    if (actualStaffs.length === 0) ne['helpers'] = '担当スタッフを選択してください';
    if (unresolvedHelperNames.length > 0 && actualStaffs.length > 0) {
      ne['helpers'] = '未確認の氏名を確認し、選択した担当スタッフで確定してください';
    }
    for (const expense of travelExpenseRows) {
      if (!isValidTravelExpenseAmount(expense.amount_yen)) {
        ne[`travel_${expense.staff_id}`] = '交通費を0〜100000円で入力してください';
      }
    }
    template.forEach(item => {
      if (!item.required) return;
      const val = answers[item.id];
      // A restored number is as complete as the string typed into the input.
      const isEnteredZero = item.type === 'number' && val === 0;
      if ((!val && !isEnteredZero) || (Array.isArray(val) && val.length === 0)) ne[item.id] = '必須項目です';
    });
    applyUi({ errors: ne });
    return Object.keys(ne).length === 0;
  }, [actualStaffs.length, answers, unresolvedHelperNames.length, serviceTime, applyUi, template, travelExpenseRows]);

  const saveReport = useCallback(async (status: ReportStatus, skipValidation: boolean, feedback: { message: string; confirm?: () => Promise<boolean>; leaving?: boolean }) => {
    if (externalPending.current) return false;
    let savedUrl: string | null = null;
    let createdDraftId: string | null = null;
    const outcome = await run(async (isCurrent) => {
      const finalData = {
        ...answers,
        _helpers: selectedHelpers,
        service_time: serviceTime,
        travel_time: travelTime,
        travel_expenses: travelExpenseRows,
        travel_cost_yen: travelExpenseRows.reduce((sum, expense) => sum + (expense.amount_yen ?? 0), 0),
      };
      if (!currentOrg) throw new Error('事業所が選択されていません');
      const payload = {
        organizationId: currentOrg.id,
        reportId: currentReportId,
        clientId: clientId as string,
        startAt: new Date(startDateTime).toISOString(),
        endAt: new Date(endDateTime).toISOString(),
        status,
        shiftId: shiftId || null,
        segmentId: selectedSegmentId || segmentId || null,
        actualServiceTypeId: actualServiceTypeId || null,
        actualStaffs,
        values: finalData,
        expectedVersion: contentVersionRef.current,
        ...(status === 'draft' && hasAiDraftSource
          ? { auditSource: 'ai_import' as const, auditFileCount: 1 }
          : {}),
      } satisfies Omit<Parameters<typeof saveReportAction>[0], 'idempotencyKey'>;
      const result = await commitRecordChange(currentOrg.id, () => readActionResult(saveReportAction({ ...payload, idempotencyKey: attemptKey('report', payload) })));
      finishAttempt('report');
      if (!isCurrent()) return false;
      const targetReportId = result.reportId;
      try {
        const receiptAck=onPrefillSavedReceipt?.({reportId:result.reportId,revisionId:result.revisionId,version:result.version,replayed:result.replayed,status});
        if(receiptAck)await receiptAck;
      } catch { /* receipt display failure is not a failed committed save */ }
      if(!isCurrent())return false;
      contentVersionRef.current = result.version;
      applyForm({ travelExpenses: Object.fromEntries(travelExpenseRows.map((expense) => [expense.staff_id, { method: expense.method, amountYen: expense.amount_yen == null ? '' : String(expense.amount_yen) }])) });
      if (!currentReportId) applyUi({ currentReportId: targetReportId });
      if (status === 'draft') applyForm({ hasAiDraftSource: false });
      applyUi({ isDirty: false });
      discardCommittedAutosave();

      // On exit the caller owns the only navigation. Reopening the saved
      // portion here would race the close dialog's back or the list push.
      const monthShift = isSpanningMonth && originalShiftTimes && !segmentId && !selectedSegmentId ? shiftId : null;
      if (feedback.leaving) return true;

      if (currentReportId && targetReportId === currentReportId && monthShift && originalShiftTimes) {
          const part = reportMonthPart(originalShiftTimes, payload.startAt);
          if (part !== selectedPart) {
              savedUrl = monthPartPath({ clientId, shiftId: monthShift, reportId: targetReportId, part, draftKey });
          }
      } else if (!currentReportId && targetReportId) {
          // A corrected start can cross the boundary. Reopen the saved ID
          // and let its persisted start determine the displayed portion.
          const newUrl = monthShift
            ? monthPartPath({ clientId, shiftId: monthShift, reportId: targetReportId, draftKey })
            : `/app/record/${clientId}?reportId=${targetReportId}&draftKey=${encodeURIComponent(draftKey)}`;
          savedUrl = newUrl;
          if (status === 'draft' && !feedback.leaving) createdDraftId = targetReportId;
      }

      return true;
    }, {
      preflight: () => {
        if (shiftId && shiftSegmentCount > 0 && !selectedSegmentId) {
          showToast('記録を作成する前にサービス区間を選択してください', 'warning');
          return false;
        }
        const dateErrors = getRecordDateErrors(startDateTime, endDateTime);
        const invalidDraftDates = skipValidation && Object.keys(dateErrors).length > 0;
        if (invalidDraftDates) {
          // Return to the annotated form instead of trapping the user in the close dialog.
          applyUi({ errors: dateErrors, ...(openCloseDialog ? { openCloseDialog: false } : {}) });
        }
        if (invalidDraftDates || (!skipValidation && !validate(dateErrors))) {
          setInvalidSubmission((previous) => previous + 1);
          showToast('入力不備があります', 'error');
          return false;
        }
        return true;
      },
      confirm: feedback.confirm,
      successMessage: (saved) => saved ? feedback.message : null,
      errorMessage: (error) => error instanceof ActionResultError && error.code === 'VERSION_CONFLICT'
        ? '他の利用者がこの記録を更新しました。入力内容は保持しています。再読み込みして差分を確認してください。'
        : '保存に失敗しました。入力内容は保持しています。もう一度操作してください。',
    });
    if (outcome.ok && outcome.value && savedUrl) {
      if (createdDraftId && shiftReturnPath && currentShiftPath.current === shiftReturnPath) onNewDraftSaved?.(createdDraftId);
      router.replace(savedUrl);
    }
    return outcome.ok && outcome.value;
  }, [shiftReturnPath, onNewDraftSaved, onPrefillSavedReceipt, isSpanningMonth, originalShiftTimes, selectedPart, actualServiceTypeId, actualStaffs, answers, clientId, currentOrg, currentReportId, draftKey, discardCommittedAutosave, endDateTime, hasAiDraftSource, attemptKey, finishAttempt, openCloseDialog, router, run, segmentId, selectedHelpers, selectedSegmentId, serviceTime, applyUi, applyForm, shiftId, shiftSegmentCount, showToast, startDateTime, travelExpenseRows, travelTime, validate, externalPending, contentVersionRef]);

  const handleDraftSave = useCallback(() => saveReport('draft', true, { message: '下書きを保存しました' }), [saveReport]);
  // The dialog closes while the submit button is still disabled. Restore it
  // after the existing operation lock releases, only for this mounted form.
  const submitFocus = useRef<{ button: HTMLButtonElement; cancelled: boolean } | null>(null);
  useLayoutEffect(() => () => { submitFocus.current = null; }, [recordScopeKey, currentReportId, formVisible]);
  useLayoutEffect(() => {
    if (actions.pending) return;
    const target = submitFocus.current;
    submitFocus.current = null;
    if (target?.cancelled && !sessionLifetime.current.aborted && target.button.isConnected
        && !target.button.disabled && document.activeElement === document.body) {
      target.button.focus();
    }
  }, [actions.pending]);

  const handleSubmit = useCallback(async (button?: HTMLButtonElement) => {
    if (await saveReport('pending', false, {
      message: '記録を送信しました', leaving: true,
      confirm: async () => {
        const target = button ? { button, cancelled: false } : null;
        submitFocus.current = target;
        const accepted = await confirm({ title: '送信の確認', message: '記録を送信しますか？', confirmText: '送信する' });
        if (target) target.cancelled = !accepted;
        return accepted;
      },
    })) {
      if (sessionLifetime.current.aborted) return;
      if (shiftReturnPath && currentShiftPath.current === shiftReturnPath) router.replace(shiftReturnPath);
      else {
        const source = currentReportId ? reportSourceReturn({ clientId, reportId: currentReportId, draftKey }) : null;
        router.push(source ?? '/app/record');
      }
    }
  }, [clientId, confirm, currentReportId, draftKey, router, saveReport, shiftReturnPath]);
  const handlePendingSave = useCallback(() => saveReport('pending', false, { message: '承認待ちのまま変更を保存しました' }), [saveReport]);
  const returnAfterTransition = useCallback((action: 'approve' | 'remand') => {
    if (sessionLifetime.current.aborted) return;
    if (reviewTransitionSuccess && currentReportId) {
      reviewTransitionSuccess(currentReportId, action);
      return;
    }
    const reports = currentReportsAllowed.current;
    const scope = userId && currentOrg && currentReportId
      ? { userId, organizationId: currentOrg.id, clientId, reportId: currentReportId, draftKey } : null;
    const returnPath = scope ? recordOrigin(scope, reports) : null;
    router.push(returnPath ?? (reports ? '/app/reports' : '/app/history'));
  }, [clientId, currentOrg, currentReportId, draftKey, router, userId, reviewTransitionSuccess]);

  const handleApprove = useCallback(async () => {
    if (externalPending.current || transitionBlocked || isDirty) return;
    if (!currentOrg || !currentReportId) return;
    const held = new Error('Draft received during operation');
    const outcome = await run((isCurrent) => commitRecordChange(currentOrg.id, async () => {
      sessionLifetime.current.throwIfAborted();
      // The draft can arrive while the confirmation dialog is open.
      if (hasHeldDraft()) throw held;
      onTransitionBegin(currentReportId);
      try {
        const ids = [currentReportId];
        const result = await readTransitionReceipt(transitionReports(currentOrg.id, ids, 'approve'), ids);
        // A canonical URL handoff may have invalidated the old action scope.
        // Do not release the form against an earlier read in that case.
        if (!sessionLifetime.current.aborted) onTransitionSettled(currentReportId, isCurrent() ? null : transitionFailure(null, currentReportId));
        return result;
      } catch (error) {
        const failure = transitionFailure(error, currentReportId);
        if (!sessionLifetime.current.aborted) onTransitionSettled(currentReportId, failure);
        throw failure;
      }
    }), {
      confirm: () => confirm({ title: '承認の確認', message: 'この記録を承認しますか？', confirmText: '承認する', confirmColor: 'primary' }),
      successMessage: '承認しました',
      errorMessage: cause => cause === held
        ? '未確認の下書きがあるため承認しませんでした。入力内容を保全し、記録を開き直して確認してください。'
        : '操作を完了できませんでした。現在の記録を確認してください。',
    });
    if (outcome.ok) returnAfterTransition('approve');
  }, [hasHeldDraft, isDirty, confirm, currentOrg, currentReportId, returnAfterTransition, run, externalPending, transitionBlocked, onTransitionBegin, onTransitionSettled]);
  const handleRemand = useCallback(async () => {
    if (externalPending.current || transitionBlocked) return;
    if (!currentOrg || !currentReportId) return;
    const outcome = await run((isCurrent) => commitRecordChange(currentOrg.id, async () => {
      sessionLifetime.current.throwIfAborted();
      onTransitionBegin(currentReportId);
      try {
        const ids = [currentReportId];
        const result = await readTransitionReceipt(transitionReports(currentOrg.id, ids, 'remand'), ids);
        // A canonical URL handoff may have invalidated the old action scope.
        // Do not release the form against an earlier read in that case.
        if (!sessionLifetime.current.aborted) onTransitionSettled(currentReportId, isCurrent() ? null : transitionFailure(null, currentReportId));
        return result;
      } catch (error) {
        const failure = transitionFailure(error, currentReportId);
        if (!sessionLifetime.current.aborted) onTransitionSettled(currentReportId, failure);
        throw failure;
      }
    }), {
      confirm: () => confirm({ title: currentStatus === 'approved' ? '承認取消の確認' : '差戻しの確認', message: currentStatus === 'approved' ? '承認を取り消し、差し戻しますか？' : 'この記録を差し戻しますか？', confirmText: '差し戻す', confirmColor: 'warning' }),
      successMessage: '記録を差し戻しました', successSeverity: 'info', errorMessage: '操作を完了できませんでした。現在の記録を確認してください。',
    });
    if (outcome.ok) returnAfterTransition('remand');
  }, [confirm, currentOrg, currentReportId, currentStatus, returnAfterTransition, run, externalPending, transitionBlocked, onTransitionBegin, onTransitionSettled]);

  const menuGuard = useContext(RecordMenuGuardContext);
  useLayoutEffect(() => {
    if (!openCloseDialog) menuTarget.current = null;
  }, [openCloseDialog]);
  useLayoutEffect(() => () => { menuTarget.current = null; }, [recordScopeKey]);

  useLayoutEffect(() => {
    if (!menuGuard) return;
    // A workspace refresh can hide the form before its write and exit finish.
    // Keep the operation lock without consulting stale edits or destinations.
    if (!formVisible) return menuGuard.register(isRunning, isRunning);
    const busy = () => openCloseDialog || isRunning() || imageSubmitting || externalPending.current;
    const guard: RecordMenuGuard = target => {
      if (busy()) return true;
      if (!isDirty || autosaveAcknowledged || transitionBlocked) return false;
      menuTarget.current = target;
      applyUi({ openCloseDialog: true });
      return true;
    };
    return menuGuard.register(guard, () => busy() || (isDirty && !autosaveAcknowledged));
  }, [menuGuard, formVisible, openCloseDialog, isRunning, imageSubmitting, externalPending, isDirty, autosaveAcknowledged, transitionBlocked, applyUi]);

  const leaveForm = useCallback(() => {
    const target = menuTarget.current;
    menuTarget.current = null;
    if (typeof target === 'function') { target(); return; }
    if (target) { router.push(target); return; }
    if (reviewClose) { reviewClose(); return; }
    if (shiftReturnPath && currentShiftPath.current === shiftReturnPath) router.replace(shiftReturnPath);
    else returnToRecords();
  }, [router, shiftReturnPath, returnToRecords, reviewClose]);
  const handleClose = useCallback(() => { if (isRunning() || externalPending.current || imageSubmitting) return; if (isDirty) applyUi({ openCloseDialog: true }); else leaveForm(); }, [imageSubmitting, isDirty, isRunning, leaveForm, applyUi, externalPending]);
  const handleDialogDiscard = useCallback(() => { if (isRunning()) return; applyUi({ openCloseDialog: false }); leaveForm(); }, [isRunning, leaveForm, applyUi]);
  const handleDialogSaveDraft = useCallback(async () => {
    if (await saveReport('draft', true, { message: '下書きを保存しました', leaving: true })) {
      applyUi({ openCloseDialog: false });
      leaveForm();
    }
  }, [leaveForm, saveReport, applyUi]);

  return {
    invalidSubmission, handleDeleteReport, handleDraftSave, handleSubmit, handlePendingSave,
    handleApprove, handleRemand, handleClose, handleDialogDiscard, handleDialogSaveDraft,
  };
}
