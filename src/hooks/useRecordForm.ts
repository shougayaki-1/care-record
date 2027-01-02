'use client';

import { shiftReturnQuery } from '@/features/shifts/rulesNavigation';
import { recordEntryId, returnToRecordEntry } from './recordForm/recordSwitchHistory';
import { readActionResult } from '@/utils/actionResult';

import { useAsyncRecordAction } from '@/hooks/useAsyncRecordAction';
import { createElement, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useTransition } from 'react';
import type { ChangeEvent } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';

import {
  getReportImageUploadReviewCount, reconcileReportImageUpload, uploadReportImage,
} from '@/app/actions/reports';
import { getLinkedShifts, getShiftSuggestions } from '@/app/actions/reportShifts';
import { useConfirm } from '@/components/ui/ConfirmProvider';
import { RecordMcpReceipt } from '@/components/record/RecordMcpReceipt';
import { useToast } from '@/components/ui/ToastProvider';
import { linkPersonalShiftDraft, personalShiftPosition } from '@/features/shifts/personalShiftReturn';
import { useWorkspace } from '@/context/WorkspaceContext';
import { supabase } from '@/lib/supabase';
import type { ExtractionResult } from '@/lib/ai/extractSchema';
import { checkRecordPermission } from '@/utils/permissions';

import type {
  ActualStaffInput, FormAnswers, FormItem, LinkedShift, ReportStatus,
  ShiftSegmentData, ShiftSuggestion, TravelExpense,
  RecordFormState as FormState, RecordUiState as UiState, RecordShiftState as ShiftState,
} from './recordForm/types';
import { readRecordPrefill } from '../../supabase/functions/_shared/record-prefill-candidate';
import { useRecordAutosave, type RecordAutosaveValues } from './recordForm/useRecordAutosave';
import { useRecordImages } from './recordForm/useRecordImages';
import { useReportImageAttempt } from './recordForm/useReportImageAttempt';
import { monthPartPath, resolveMonthReport, type MonthPart } from './recordForm/recordMonthPart';
import { useRecordInitialization } from './recordForm/useRecordInitialization';
import { useRecordReadbackReturn } from './recordForm/useRecordReadbackReturn';
import { needsTransitionReadback, transitionAccessBlocked, type ReportTransitionError } from '@/utils/reportTransitionRecovery';
import { useRecordActions } from './recordForm/useRecordActions';
import { useRecordSegmentSwitch } from './recordForm/useRecordSegmentSwitch';
import { getRecordDateErrors, isServiceTimeEntered, isValidTravelExpenseAmount, parseTravelExpenseAmount } from './recordForm/recordFieldValidation';
import { getActualStaffNames, getLinkedStaffNames, getStaffNamesById, getUnresolvedHelperNames, mergeUnresolvedHelperNames, selectRecordStaff } from './recordForm/recordStaffIdentity';

export type {
  ActualStaffInput, FormAnswers, FormItem, HelperProfile, LinkedShift,
  ServiceTypeOption, ShiftSegmentData, ShiftSuggestion, StaffRoleOption, TravelExpense,
} from './recordForm/types';

type SetStateValue<T> = T | ((prev: T) => T);

type FormAction =
  | { type: 'PATCH'; patch: Partial<FormState> }
  | { type: 'SET_FIELD'; field: keyof FormState; value: SetStateValue<unknown> }
  | { type: 'SET_ANSWER'; id: string; value: FormAnswers[string] }
  | { type: 'SET_ANSWERS'; value: SetStateValue<FormAnswers> }
  | { type: 'RESTORE_STAFF'; payload: Partial<RecordAutosaveValues> }
  | { type: 'SELECT_STAFF'; ids: string[] }
  | { type: 'CONFIRM_STAFF' }
  | { type: 'RESET' }
  | { type: 'CLEAR_ANSWERS' }
  | { type: 'AI_FILL'; answers: FormAnswers; fields: Set<string> };

type UiAction =
  | { type: 'PATCH'; patch: Partial<UiState> }
  | { type: 'SET_FIELD'; field: keyof UiState; value: SetStateValue<unknown> }
  | { type: 'RESET'; currentReportId: string | null }
  | { type: 'MARK_DIRTY'; dirty?: boolean }
  | { type: 'CLEAR_ERROR'; id: string };

type ShiftAction =
  | { type: 'PATCH'; patch: Partial<ShiftState> }
  | { type: 'SET_FIELD'; field: keyof ShiftState; value: SetStateValue<unknown> }
  | { type: 'RESET'; selectedSegmentId: string | null }
  | { type: 'DISMISS_SUGGESTION'; id: string };

const resolveStateValue = <T,>(value: SetStateValue<T>, prev: T): T => (
  typeof value === 'function' ? (value as (prev: T) => T)(prev) : value
);

const formInitialState: FormState = {
  clientName: '',
  template: [],
  answers: {},
  selectableStaffs: [],
  staffRoles: [],
  serviceTypes: [],
  linkedStaffNames: new Map(),
  unresolvedHelperNames: [],
  actualStaffs: [],
  actualServiceTypeId: '',
  startDateTime: '',
  endDateTime: '',
  serviceTime: '',
  travelTime: '0',
  travelExpenses: {},
  aiFilledFields: new Set(),
  hasAiDraftSource: false,
  isSpanningMonth: false,
  selectedPart: 'part1',
  originalShiftTimes: null,
};

const createUiInitialState = (currentReportId: string | null): UiState => ({
  currentReportId,
  currentStatus: null,
  isDirty: false,
  openCloseDialog: false,
  loading: true,
  errors: {},
  submitting: false,
});

const createShiftInitialState = (selectedSegmentId: string | null): ShiftState => ({
  shiftSuggestions: [],
  linkedShifts: [],
  dismissedSuggestions: new Set(),
  shiftSegments: [],
  selectedSegmentId,
});

function formReducer(state: FormState, action: FormAction): FormState {
  switch (action.type) {
    case 'PATCH':
      return { ...state, ...action.patch };
    case 'SET_FIELD':
      return { ...state, [action.field]: resolveStateValue(action.value, state[action.field]) };
    case 'SET_ANSWER':
      return { ...state, answers: { ...state.answers, [action.id]: action.value } };
    case 'RESTORE_STAFF': {
      const { payload } = action;
      const actualStaffs = payload.actualStaffs ?? state.actualStaffs;
      const namesById = getStaffNamesById(state.linkedStaffNames, state.selectableStaffs);
      // Older autosaves without explicit unresolved names cannot confirm away
      // hints from the stored record; defaults are not proof of an autosave ID.
      const recordedLabels = getActualStaffNames(payload.actualStaffs ?? [], namesById);
      const unresolvedHelperNames = payload.unresolvedHelperNames ?? mergeUnresolvedHelperNames(
        state.unresolvedHelperNames,
        getUnresolvedHelperNames(payload.selectedHelpers ?? [], recordedLabels),
      );
      return { ...state, actualStaffs, unresolvedHelperNames };
    }
    case 'SELECT_STAFF':
      return { ...state, actualStaffs: selectRecordStaff(action.ids, state.selectableStaffs, state.actualStaffs) };
    case 'CONFIRM_STAFF':
      return state.actualStaffs.length > 0 ? { ...state, unresolvedHelperNames: [] } : state;
    case 'RESET':
      return formInitialState;
    case 'SET_ANSWERS':
      return { ...state, answers: resolveStateValue(action.value, state.answers) };
    case 'CLEAR_ANSWERS':
      return { ...state, answers: {}, travelExpenses: {} };
    case 'AI_FILL':
      return {
        ...state,
        answers: { ...state.answers, ...action.answers },
        aiFilledFields: action.fields,
        hasAiDraftSource: true,
      };
    default:
      return state;
  }
}

function uiReducer(state: UiState, action: UiAction): UiState {
  switch (action.type) {
    case 'PATCH':
      return { ...state, ...action.patch };
    case 'SET_FIELD':
      return { ...state, [action.field]: resolveStateValue(action.value, state[action.field]) };
    case 'RESET':
      return createUiInitialState(action.currentReportId);
    case 'MARK_DIRTY':
      return { ...state, isDirty: action.dirty ?? true };
    case 'CLEAR_ERROR': {
      if (!state.errors[action.id]) return state;
      const nextErrors = { ...state.errors };
      delete nextErrors[action.id];
      return { ...state, errors: nextErrors };
    }
    default:
      return state;
  }
}

function shiftReducer(state: ShiftState, action: ShiftAction): ShiftState {
  switch (action.type) {
    case 'PATCH':
      return { ...state, ...action.patch };
    case 'SET_FIELD':
      return { ...state, [action.field]: resolveStateValue(action.value, state[action.field]) };
    case 'RESET':
      return createShiftInitialState(action.selectedSegmentId);
    case 'DISMISS_SUGGESTION':
      return { ...state, dismissedSuggestions: new Set([...state.dismissedSuggestions, action.id]) };
    default:
      return state;
  }
}

/** An explicitly selected existing record, shown inside the authorized reports workbench.
 * Formal reads/writes continue through precisely the same form and action hooks.
 */
export type RecordReviewSurface = {
  clientId: string;
  reportId: string;
  close: () => void;
  onTransitionBegin: (reportId: string) => boolean;
  onTransitionSettled: (reportId: string, error: ReportTransitionError | null) => void;
  onTransitionSuccess: (reportId: string, action: 'approve' | 'remand') => void;
  onReadbackComplete: () => void;
};

export function useRecordForm({ imageRecoveryEnabled = false, review }: {
  imageRecoveryEnabled?: boolean; review?: RecordReviewSurface;
} = {}) {
  const router = useRouter();
  const { clientId: routeClientId } = useParams();
  const clientId = review?.clientId ?? routeClientId;
  const searchParams = useSearchParams();
  const { showToast } = useToast();
  const confirm = useConfirm();
  const { currentOrg, loading: wsLoading, userId } = useWorkspace();
  
  const paramReportId = review?.reportId ?? searchParams.get('reportId');
  const shiftId = review ? null : searchParams.get('shiftId');
  const segmentId = review ? null : searchParams.get('segmentId');
  // Only a new shift entry may return to management. Existing reports retain
  // their independent approval/readback destinations. Never accept a return URL.
  const shiftQuery = shiftId && searchParams.getAll('shiftId').length === 1 && !searchParams.has('reportId')
    && currentOrg?.effectivePermissions.shifts?.view === 'all' ? shiftReturnQuery(searchParams) : undefined;

  const parts = review ? [] : searchParams.getAll('part');
  const requestedPart = parts.length > 1 ? '' : parts[0] ?? null;
  const incomingDraftKey = review ? null : searchParams.get('draftKey');
  const recordIdentityKey = JSON.stringify([userId, currentOrg?.id, clientId, paramReportId, shiftId, segmentId, requestedPart]);
  const draftScope = useMemo(
    () => ({ identity: recordIdentityKey, key: incomingDraftKey || crypto.randomUUID() }),
    [incomingDraftKey, recordIdentityKey],
  );
  const draftKey = draftScope.key;
  const actions = useAsyncRecordAction(`${recordIdentityKey}:${draftKey}`);
  const { pending: actionPending, error: actionError, errorCause: actionErrorCause, run, isRunning } = actions;
  const recordScopeKey = `${recordIdentityKey}:${draftKey}`;
  const [linksFailure, setLinksFailure] = useState<{ scope: string; cause: unknown } | null>(null);
  const [linksReload, setLinksReload] = useState(0);
  const linkedLoadError = linksFailure?.scope === recordScopeKey ? linksFailure.cause : null;
  const retryLinkedShifts = () => { setLinksFailure(null); setLinksReload(value => value + 1); };

  const contentVersionRef = useRef(0);

  const [formState, formDispatch] = useReducer(formReducer, formInitialState);
  const [uiState, uiDispatch] = useReducer(uiReducer, paramReportId, createUiInitialState);
  const [shiftState, shiftDispatch] = useReducer(shiftReducer, segmentId, createShiftInitialState);

  const {
    clientName,
    template,
    answers,
    selectableStaffs,
    staffRoles,
    serviceTypes,
    linkedStaffNames,
    unresolvedHelperNames,
    actualStaffs,
    actualServiceTypeId,
    startDateTime,
    endDateTime,
    serviceTime,
    travelTime,
    travelExpenses,
    aiFilledFields,
    isSpanningMonth,
    selectedPart,
    originalShiftTimes,
  } = formState;
  const { currentReportId, currentStatus, isDirty, openCloseDialog, loading: uiLoading, errors, submitting: imageSubmitting } = uiState;
  const [switchingRecord, startSwitch] = useTransition();
  const submitting = imageSubmitting || actionPending || switchingRecord;
  const { shiftSuggestions, linkedShifts, dismissedSuggestions, shiftSegments, selectedSegmentId } = shiftState;

  const setFormField = useCallback(<K extends keyof FormState>(field: K, value: SetStateValue<FormState[K]>) => {
    formDispatch({ type: 'SET_FIELD', field, value });
  }, []);
  const setUiField = useCallback(<K extends keyof UiState>(field: K, value: SetStateValue<UiState[K]>) => {
    uiDispatch({ type: 'SET_FIELD', field, value });
  }, []);
  const setShiftField = useCallback(<K extends keyof ShiftState>(field: K, value: SetStateValue<ShiftState[K]>) => {
    shiftDispatch({ type: 'SET_FIELD', field, value });
  }, []);

  const setAnswers = useCallback((value: SetStateValue<FormAnswers>) => formDispatch({ type: 'SET_ANSWERS', value }), []);
  const setUnresolvedHelperNames = useCallback((value: SetStateValue<string[]>) => setFormField('unresolvedHelperNames', value), [setFormField]);
  const setActualStaffs = useCallback((value: SetStateValue<ActualStaffInput[]>) => setFormField('actualStaffs', value), [setFormField]);
  const setActualServiceTypeId = useCallback((value: SetStateValue<string>) => setFormField('actualServiceTypeId', value), [setFormField]);
  const setStartDateTime = useCallback((value: SetStateValue<string>) => setFormField('startDateTime', value), [setFormField]);
  const setEndDateTime = useCallback((value: SetStateValue<string>) => setFormField('endDateTime', value), [setFormField]);
  const setServiceTime = useCallback((value: SetStateValue<string>) => setFormField('serviceTime', value), [setFormField]);
  const setTravelTime = useCallback((value: SetStateValue<string>) => setFormField('travelTime', value), [setFormField]);
  const setTravelExpenses = useCallback((value: SetStateValue<Record<string, TravelExpense>>) => setFormField('travelExpenses', value), [setFormField]);
  const setAiFilledFields = useCallback((value: SetStateValue<Set<string>>) => setFormField('aiFilledFields', value), [setFormField]);
  const setHasAiDraftSource = useCallback((value: SetStateValue<boolean>) => setFormField('hasAiDraftSource', value), [setFormField]);
  const setIsSpanningMonth = useCallback((value: SetStateValue<boolean>) => setFormField('isSpanningMonth', value), [setFormField]);
  const setOriginalShiftTimes = useCallback((value: SetStateValue<{ start_at: string; end_at: string } | null>) => setFormField('originalShiftTimes', value), [setFormField]);

  const setCurrentStatus = useCallback((value: SetStateValue<ReportStatus | null>) => setUiField('currentStatus', value), [setUiField]);
  const setIsDirty = useCallback((value: SetStateValue<boolean>) => setUiField('isDirty', value), [setUiField]);
  const setOpenCloseDialog = useCallback((value: SetStateValue<boolean>) => setUiField('openCloseDialog', value), [setUiField]);
  const externalPending = useRef(false);
  const setSubmitting = useCallback((value: boolean) => { externalPending.current = value; setUiField('submitting', value); }, [setUiField]);

  const setShiftSuggestions = useCallback((value: SetStateValue<ShiftSuggestion[]>) => setShiftField('shiftSuggestions', value), [setShiftField]);
  const setLinkedShifts = useCallback((value: SetStateValue<LinkedShift[]>) => setShiftField('linkedShifts', value), [setShiftField]);
  const setSelectedSegmentId = useCallback((value: SetStateValue<string | null>) => setShiftField('selectedSegmentId', value), [setShiftField]);

  const restoreAutosave = useCallback((payload: Partial<RecordAutosaveValues>) => {
    if (payload.answers) setAnswers(payload.answers);
    // A saved draft may still highlight fields after its source was already audited.
    if (payload.aiFilledFields) setAiFilledFields(new Set(payload.aiFilledFields));
    if (payload.hasAiDraftSource) setHasAiDraftSource(true);
    formDispatch({ type: 'RESTORE_STAFF', payload });
    if (payload.actualServiceTypeId !== undefined) setActualServiceTypeId(payload.actualServiceTypeId);
    // An explicitly cleared date is an edit; an omitted legacy field keeps its default.
    if (typeof payload.startDateTime === 'string') setStartDateTime(payload.startDateTime);
    if (typeof payload.endDateTime === 'string') setEndDateTime(payload.endDateTime);
    if (payload.serviceTime !== undefined) setServiceTime(payload.serviceTime);
    if (payload.travelTime !== undefined) setTravelTime(payload.travelTime);
    if (payload.travelExpenses) setTravelExpenses(payload.travelExpenses);
    setIsDirty(true);
  }, [setActualServiceTypeId, setAiFilledFields, setAnswers, setEndDateTime, setHasAiDraftSource, setIsDirty, setServiceTime, setStartDateTime, setTravelExpenses, setTravelTime]);

  const formatDatetimeLocal = useCallback((date: Date) => {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }, []);

  useEffect(() => {
    // Fallback for direct/deep-link loads that reach this page without a
    // draftKey (e.g. a typed URL or bookmark) — every in-app navigation to
    // this page goes through buildRecordPath() (src/utils/recordNavigation.ts),
    // which already includes draftKey, so this replace() never races a
    // pending router.push for those paths.
    if (review || searchParams.get('draftKey')) return;
    const next = new URLSearchParams(searchParams.toString());
    next.set('draftKey', draftKey);
    router.replace(`/app/record/${clientId}?${next.toString()}`);
  }, [clientId, draftKey, router, searchParams, review]);

  const formatTimeForLabel = (dateStr?: string) => {
      if (!dateStr) return '';
      const d = new Date(dateStr);
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };

  const formatSegmentLabel = (segment: ShiftSegmentData, index: number) => {
      const serviceName = segment.service_type?.name || `区間 ${index + 1}`;
      return `${serviceName} ${formatTimeForLabel(segment.start_at)}〜${formatTimeForLabel(segment.end_at)}`;
  };

  const applySegmentDefaults = useCallback((segment: ShiftSegmentData) => {
      const s = new Date(segment.start_at);
      const e = new Date(segment.end_at);
      setIsSpanningMonth(false);
      setOriginalShiftTimes({ start_at: segment.start_at, end_at: segment.end_at });
      setStartDateTime(formatDatetimeLocal(s));
      setEndDateTime(formatDatetimeLocal(e));
      setServiceTime(((e.getTime() - s.getTime()) / (1000 * 60 * 60)).toString());
      const segmentStaff = segment.shift_segment_staffs ?? [];
      setActualServiceTypeId(segment.service_type_id ?? '');
      setActualStaffs(segmentStaff.map((staff) => ({
          staff_id: staff.staff_id,
          staff_role_id: staff.staff_role_id ?? null,
      })));
      setFormField('linkedStaffNames', getLinkedStaffNames(segmentStaff.map(row => ({ staff_id: row.staff_id, staff: row.staff }))));
      setSelectedSegmentId(segment.id);
      setCurrentStatus('draft');
  }, [formatDatetimeLocal, setActualServiceTypeId, setActualStaffs, setCurrentStatus, setEndDateTime, setFormField, setIsSpanningMonth, setOriginalShiftTimes, setSelectedSegmentId, setServiceTime, setStartDateTime]);

  const setupTimeForPart = useCallback((part: 'part1' | 'part2', startIso: string, endIso: string) => {
      const s = new Date(startIso);
      const e = new Date(endIso);
      
      if (part === 'part1') {
          // 前半: 開始時刻 〜 月末23:59:59 (00:00)
          setStartDateTime(formatDatetimeLocal(s));
          const midnight = new Date(s.getFullYear(), s.getMonth() + 1, 1, 0, 0, 0);
          setEndDateTime(formatDatetimeLocal(midnight));
          const diff = (midnight.getTime() - s.getTime()) / (1000 * 60 * 60);
          setServiceTime(diff.toString());
      } else {
          // 後半: 翌月00:00 〜 終了時刻
          const midnight = new Date(s.getFullYear(), s.getMonth() + 1, 1, 0, 0, 0);
          setStartDateTime(formatDatetimeLocal(midnight));
          setEndDateTime(formatDatetimeLocal(e));
          const diff = (e.getTime() - midnight.getTime()) / (1000 * 60 * 60);
          setServiceTime(diff.toString());
      }
  }, [formatDatetimeLocal, setEndDateTime, setServiceTime, setStartDateTime]);

  const applyForm = useCallback((patch: Partial<FormState>) => formDispatch({ type: 'PATCH', patch }), []);
  const applyUi = useCallback((patch: Partial<UiState>) => uiDispatch({ type: 'PATCH', patch }), []);
  const applyShift = useCallback((patch: Partial<ShiftState>) => shiftDispatch({ type: 'PATCH', patch }), []);
  const reset = useCallback(() => {
    formDispatch({ type: 'RESET' });
    uiDispatch({ type: 'RESET', currentReportId: paramReportId });
    shiftDispatch({ type: 'RESET', selectedSegmentId: segmentId });
  }, [paramReportId, segmentId]);
  const { loading, readyLoad, loadError, retryLoad, retryTransitionLoad } = useRecordInitialization({
    shiftQuery,
    recordScopeKey, currentOrg, wsLoading, userId, clientId, paramReportId, shiftId, requestedPart,
    segmentId, draftKey, uiLoading, contentVersionRef, applyForm, applyUi, applyShift,
    reset, formatDatetimeLocal, setupTimeForPart, applySegmentDefaults,
  });

  // A record opened via reportId alone still has its own authenticated shift.
  const monthShiftId = !loading && !loadError && isSpanningMonth && !selectedSegmentId
    && readyLoad?.scope === recordScopeKey && readyLoad.reportId === currentReportId
    ? readyLoad.shiftId : null;

  // Preserve recovery across the canonical shift -> report URL handoff.
  // This identity is still bounded by actor, workspace, client and draft.
  const transitionScope = JSON.stringify([userId, currentOrg?.id, clientId, draftKey]);
  const [transitionEntry, setTransitionEntry] = useState<{ scope: string; reportId: string; shiftId: string | null; segmentId: string | null; error: ReportTransitionError | null } | null>(null);
  const [transitionRead, setTransitionRead] = useState<{ scope: string; generation: number; cause: unknown } | null>(null);
  const onTransitionBegin = useCallback((reportId: string) => {
    if (review && !review.onTransitionBegin(reportId)) throw new Error('操作結果の確認待ちです');
    setTransitionEntry({ scope: transitionScope, reportId, shiftId, segmentId, error: null });
  }, [transitionScope, shiftId, segmentId, review]);
  const onTransitionSettled = useCallback((reportId: string, error: ReportTransitionError | null) => {
    review?.onTransitionSettled(reportId, error);
    setTransitionEntry(previous => previous?.scope === transitionScope && previous.reportId === reportId
      ? error && (needsTransitionReadback(error) || transitionAccessBlocked(error)) ? { ...previous, error } : null
      : previous);
  }, [transitionScope, review]);
  const transition = transitionEntry?.scope === transitionScope ? transitionEntry : null;
  const transitionError = transition?.error ?? null;
  const transitionUnknown = needsTransitionReadback(transitionError);
  const transitionTargetMatches = !!transition && (paramReportId
    ? paramReportId === transition.reportId
    : !!shiftId && shiftId === transition.shiftId && (!transition.segmentId || segmentId === transition.segmentId));
  const transitionReadComplete = transitionUnknown && transitionTargetMatches &&
    transitionRead?.scope === transitionScope && transitionRead.cause === transitionError &&
    readyLoad?.scope === recordScopeKey && readyLoad.generation !== transitionRead.generation &&
    readyLoad.reportId === transition.reportId && currentReportId === transition.reportId &&
    !loading && loadError == null;
  const transitionBlocked = !!transition && (!transition.error || !transitionReadComplete);
  const readTransitionState = () => {
    if (!transitionUnknown || !transitionTargetMatches || !transition || !readyLoad || loading || isRunning()) return;
    setTransitionRead({ scope: transitionScope, generation: readyLoad.generation, cause: transitionError });
    retryTransitionLoad(transition.reportId);
  };
  const { pending: returningFromReadback, navigate } = useRecordReadbackReturn(
    JSON.stringify([transitionScope, currentReportId]), router,
  );
  const returnFromReadback = () => {
    // Completing a return consumes its one-time destination. Check synchronous
    // locks too, before the pending state reaches the button.
    if (!transitionReadComplete || !currentOrg || !currentReportId ||
        isDirty || submitting || isRunning() || externalPending.current) return;
    const scope = userId ? { userId, organizationId: currentOrg.id, clientId: clientId as string, reportId: currentReportId, draftKey } : null;
    if (review) review.onReadbackComplete();
    else navigate(scope);
  };

  const linkPreviewKey = !loading && currentReportId && readyLoad
    ? JSON.stringify([recordScopeKey, currentReportId, readyLoad.generation, linksReload])
    : null;
  const [linkPreview, setLinkPreview] = useState<{ key: string; rows: LinkedShift[] } | null>(null);
  const linkedShiftsPreview = linkedLoadError == null && linkPreview?.key === linkPreviewKey ? linkPreview.rows : null;

  // Report values and older autosaves still have their display-name array.
  // Only actualStaffs (roster/linked IDs) determines selection or attribution.
  const staffNamesById = useMemo(() => getStaffNamesById(linkedStaffNames, selectableStaffs), [linkedStaffNames, selectableStaffs]);
  const selectedHelpers = useMemo(() => [
    ...getActualStaffNames(actualStaffs, staffNamesById),
    ...unresolvedHelperNames,
  ], [actualStaffs, staffNamesById, unresolvedHelperNames]);

  const requiresSegmentSelection = Boolean(shiftId && shiftSegments.length > 1 && !selectedSegmentId && !currentReportId);
  // Keep the serialized field list stable across renders so it cannot restart the debounce.
  const draftAiFields = useMemo(() => aiFilledFields.size ? [...aiFilledFields] : undefined, [aiFilledFields]);
  const isOperationRunning = useCallback(() => isRunning() || externalPending.current, [isRunning]);
  const { autosaveState, discardCommittedAutosave, preserveDraft, hasHeldDraft, canAcceptExternalPrefill } = useRecordAutosave({
    isOperationRunning,
    scopeKey: JSON.stringify([recordScopeKey, readyLoad?.generation]),
    organizationId: requiresSegmentSelection ? undefined : currentOrg?.id,
    clientId: clientId as string,
    reportId: currentReportId,
    contentVersionRef,
    draftKey,
    shiftTarget: !currentReportId && shiftId
      ? `${shiftId}:${selectedSegmentId ? `segment:${selectedSegmentId}` : isSpanningMonth ? selectedPart : 'whole'}`
      : undefined,
    loading: loading || transitionBlocked,
    readback: transitionReadComplete,
    isDirty,
    submitting,
    status: currentStatus,
    values: {
      answers, selectedHelpers, unresolvedHelperNames, actualStaffs, actualServiceTypeId,
      startDateTime, endDateTime, serviceTime, travelTime, travelExpenses,
      hasAiDraftSource: formState.hasAiDraftSource, aiFilledFields: draftAiFields,
    },
    restore: restoreAutosave,
  });
  const { handleSegmentChange } = useRecordSegmentSwitch({
    shiftQuery,
    userId, organizationId: currentOrg?.id, clientId: clientId as string, shiftId,
    segmentId: selectedSegmentId, draftKey, currentReportId, shiftSegments, isDirty,
    loading: loading || loadError != null || transitionBlocked,
    submitting, formState, run, externalPending, router, preserveDraft, startSwitch,
  });
  const { images, imagesLoading, imagesError, retryImages } = useRecordImages({
    scopeKey: recordScopeKey,
    organizationId: currentOrg?.id,
    reportId: currentReportId,
    loading,
    generation: readyLoad?.generation,
  });

  const [uploadReview, setUploadReview] = useState<{
    scope: string;
    reportId: string;
    count: number | null;
    galleryRequested: boolean;
  } | null>(null);
  const imageUploadReview = uploadReview?.scope === recordScopeKey && uploadReview.reportId === currentReportId
    ? uploadReview
    : null;
  const imageAttempt = useReportImageAttempt(userId, currentOrg?.id, currentReportId);
  const imageUploadBlocked = Boolean(imageAttempt.entry || (imageRecoveryEnabled && (!imageAttempt.ready || !imageAttempt.available))
    || (imageUploadReview && (!imageUploadReview.galleryRequested || imagesLoading || imagesError != null)));
  const confirmImageUpload = useCallback(async () => {
    if (!imageRecoveryEnabled || !imageAttempt.entry || !currentOrg || !currentReportId || isRunning() || externalPending.current) return;
    const attempt = imageAttempt.recheck(imageAttempt.entry);
    if (!attempt) return;
    await run(async (isCurrent) => {
      const outcome = await readActionResult(reconcileReportImageUpload(currentOrg.id, currentReportId, attempt.id))
        .catch(() => ({ status: 'unverified' as const }));
      imageAttempt.update(attempt, outcome.status === 'published' ? 'clear' : outcome.status);
      if (outcome.status === 'published' && isCurrent()) retryImages();
      return outcome.status;
    }, {
      successMessage: state => state === 'published' ? '保存された画像を確認しました'
        : state === 'waiting' ? '画像はまだ確定していません。少し待ってからもう一度確認してください。'
          : '画像は確認できませんでした。同じ画像は再送しないでください。',
      successSeverity: state => state === 'published' ? 'success' : 'warning',
      errorMessage: '画像の保存結果を確認できませんでした。',
    });
  }, [imageRecoveryEnabled, imageAttempt, currentOrg, currentReportId, isRunning, run, retryImages]);
  const dismissImageUploadAttempt = useCallback(async () => {
    const entry = imageAttempt.entry;
    if (!entry || entry.state === 'waiting' || isRunning() || externalPending.current) return;
    if (await confirm({
      message: 'この確認を閉じても、未確認の画像は確定・削除されません。同じ画像を再送せず、別の画像を追加する場合だけ進んでください。',
      confirmText: '同じ画像は再送しない',
    })) imageAttempt.update(entry, 'clear');
  }, [imageAttempt, isRunning, confirm]);
  const reviewUploadedImages = useCallback(() => {
    if (!imageUploadReview || imagesLoading || isRunning()) return;
    setUploadReview({ ...imageUploadReview, galleryRequested: true });
    // Only the user's explicit request can refresh the audited image gallery.
    retryImages();
  }, [imageUploadReview, imagesLoading, isRunning, retryImages]);

  // A new draft is reopened at its canonical report URL for e.g. image attachments.
  // Keep its origin only in this mounted form, never in a report URL or storage.
  const [savedShift, setSavedShift] = useState<{
    scope: string; source: string; reportId: string; shiftId: string; segmentId: string | null; query: string;
  } | null>(null);
  const onNewDraftSaved = (reportId: string) => {
    if (!shiftQuery || !shiftId || !userId || !currentOrg || currentReportId) return;
    setSavedShift({ scope: transitionScope, source: recordScopeKey, reportId, shiftId, segmentId: selectedSegmentId, query: shiftQuery });
  };
  let returnQuery = shiftQuery;
  if (savedShift) {
    const source = savedShift.source === recordScopeKey && shiftQuery === savedShift.query;
    const destination = paramReportId === savedShift.reportId && searchParams.getAll('reportId').length === 1
      && searchParams.getAll('draftKey').length === 1
      && (!searchParams.has('shiftId') || (searchParams.getAll('shiftId').length === 1 && shiftId === savedShift.shiftId));
    const matchesRead = readyLoad?.scope === recordScopeKey && readyLoad.reportId === savedShift.reportId
      && currentReportId === savedShift.reportId && currentStatus === 'draft'
      && readyLoad.shiftId === savedShift.shiftId && selectedSegmentId === savedShift.segmentId;
    if (savedShift.scope !== transitionScope || wsLoading || currentOrg?.effectivePermissions.shifts?.view !== 'all'
        || loadError || transitionBlocked || (!source && (!destination || (!loading && !matchesRead)))) {
      setSavedShift(null);
    } else if (destination && !loading && matchesRead) {
      returnQuery = savedShift.query;
    }
  }

  const personal = personalShiftPosition(userId, currentOrg?.id);
  const personalReturn = personal && personal.draftKeys.has(draftKey) && personal.clientId === clientId
    && personal.shiftId === (readyLoad?.shiftId ?? shiftId) ? '/app/shifts/my' : undefined;

  const prefillReceiptTarget=useRef<{org:string;user:string;client:string;record:string|null}|null>(null);
  const onPrefillSavedReceipt=useCallback((receipt:{reportId:string;revisionId:string;version:number;replayed:boolean;status:'draft'|'pending'|'approved'|'remanded'})=>{
    const target=prefillReceiptTarget.current;
    if(!target||target.org!==currentOrg?.id||target.user!==userId||target.client!==clientId||target.record!==(currentReportId??null))return;
    target.record=receipt.reportId;
    // This is an informational result after existing formal save succeeds,
    // not an extra approval. Both closing options leave the save intact.
    return confirm({title:'記録の保存結果',message:createElement(RecordMcpReceipt,{receipt:{record_id:receipt.reportId,revision_id:receipt.revisionId,current_version:receipt.version,requested_status:receipt.status,replayed:receipt.replayed}}),
      confirmText:'閉じる',cancelText:'後で確認'}).then(()=>undefined);
  },[confirm,currentOrg?.id,userId,clientId,currentReportId]);
  const {
    invalidSubmission, handleDeleteReport, handleDraftSave, handleSubmit, handlePendingSave,
    handleApprove, handleRemand, handleClose, handleDialogDiscard, handleDialogSaveDraft,
  } = useRecordActions({
    recordScopeKey, autosaveAcknowledged: autosaveState === 'saved', formVisible: !loading && loadError == null && !transitionBlocked,
    shiftReturnPath: returnQuery ? `/app/shifts/manage?${returnQuery}` : personalReturn,
    onNewDraftSaved, onPrefillSavedReceipt, reviewClose: review?.close, reviewTransitionSuccess: review?.onTransitionSuccess,
    currentOrg, userId, clientId: clientId as string, shiftId: monthShiftId ?? shiftId, segmentId, draftKey, selectedSegmentId,
    shiftSegmentCount: shiftSegments.length, form: formState, selectedHelpers, ui: uiState, actions,
    externalPending, contentVersionRef, applyForm, applyUi, discardCommittedAutosave, hasHeldDraft, transitionBlocked, onTransitionBegin, onTransitionSettled,
  });

  // An edit or autosave restoration can replace an already dirty form while
  // confirmation or lookup is pending. Only switch from the reviewed snapshot.
  const partRevision = useRef(0);
  // Retain just the previous side in memory. Never put its draft key in the new URL.
  const previousPart = useRef<{
    sourceId?: string; scope: string; part: MonthPart; reportId: string | null; key: string; destinationKey: string;
  } | null>(null);
  useLayoutEffect(() => {
    partRevision.current += 1;
  }, [recordScopeKey, formState, isDirty, currentReportId, currentStatus]);

  const handlePartChange = async (part: MonthPart) => {
    if (!monthShiftId || !originalShiftTimes || !currentOrg || !userId || typeof clientId !== 'string' ||
        part === selectedPart || switchingRecord || transitionBlocked || externalPending.current) return;
    const revision = partRevision.current;
    const preservationError = new Error('Draft preservation failed');
    await run(async isCurrent => {
      const unchanged = () => isCurrent() && revision === partRevision.current && !externalPending.current;
      if (!unchanged()) return;
      const { data: rows, error } = await supabase.from('reports')
        .select('id,start_at,segment_id')
        .eq('client_id', clientId)
        .eq('shift_id', monthShiftId)
        .is('deleted_at', null)
        .limit(3);
      if (!unchanged()) return;
      if (error || !rows) throw new Error('Month portion lookup failed');
      const reportId = resolveMonthReport(rows, originalShiftTimes, part);
      if (isDirty) {
        const preserved = await preserveDraft();
        if (!unchanged()) return;
        if (!preserved) throw preservationError;
      }
      const scope = JSON.stringify([userId, currentOrg.id, clientId, monthShiftId,
        originalShiftTimes.start_at, originalShiftTimes.end_at]);
      const previous = previousPart.current;
      const returning = previous?.scope === scope && previous.part === part && previous.reportId === reportId
        && previous.destinationKey === draftKey && previous.key !== draftKey;
      const key = returning ? previous.key : crypto.randomUUID();
      linkPersonalShiftDraft({ userId, organizationId: currentOrg.id, clientId, shiftId: monthShiftId }, draftKey, key);
      const destination = monthPartPath({ clientId, shiftId: monthShiftId, part, reportId, draftKey: key });
      const path = !reportId && shiftQuery ? destination + '&' + shiftQuery : destination;
      // Keep this record intact until the new URL owns the form and its initialization.
      // Back must still find the preserved draft if the destination reloads
      // and the in-memory pairing below is lost.
      const sourceId = isDirty ? recordEntryId(clientId, draftKey) : undefined;
      const traversal = !isDirty && returning && returnToRecordEntry(previous.sourceId, clientId, draftKey, key);
      if (traversal) await traversal;
      else startSwitch(() => {
        if (isDirty) router.push(path);
        else router.replace(path);
      });
      previousPart.current = { sourceId, scope, part: selectedPart, reportId: currentReportId, key: draftKey, destinationKey: key };
    }, {
      confirm: isDirty ? () => confirm({ message: '入力中の内容を自動保存して、別の月に切り替えますか？' }) : undefined,
      errorMessage: cause => cause === preservationError
        ? '自動保存を確認できないため、月を切り替えませんでした。入力はこの画面に残っています。'
        : '切り替え先の記録を確認できませんでした。もう一度お試しください。',
    });
  };

  useEffect(() => {
    if (currentReportId || selectableStaffs.length === 0 || actualStaffs.length === 0) return;
    const selectedIds = new Set(actualStaffs.map(staff => staff.staff_id));
    setTravelExpenses((previous) => {
      const missing = selectableStaffs.filter(staff => selectedIds.has(staff.id) && !previous[staff.id]);
      if (!missing.length) return previous;
      const next = { ...previous };
      for (const staff of missing) {
        next[staff.id] = { method: 'car', amountYen: staff.defaultTravelCostYen == null ? '' : String(staff.defaultTravelCostYen) };
      }
      return next;
    });
  }, [actualStaffs, currentReportId, selectableStaffs, setTravelExpenses]);

  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
        if (isDirty) {
            e.preventDefault();
            e.returnValue = '';
        }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  useEffect(() => {
    if (!linkPreviewKey || !currentReportId || !currentOrg) return;
    let cancelled = false;
    let failed = false;
    const linkedRequest = readActionResult(getLinkedShifts(currentReportId)).then((linked) => {
      if (!cancelled && !failed) setLinkPreview({ key: linkPreviewKey, rows: linked as LinkedShift[] });
      return linked;
    });
    // Display confirmed links read-only while suggestions finish. The
    // existing joint success gate still controls suggestion and link edits.
    void Promise.all([
      linkedRequest,
      readActionResult(getShiftSuggestions(currentOrg.id, currentReportId)),
    ]).then(([linked, suggestions]) => {
      if (cancelled) return;
      setLinkPreview(null);
      setLinksFailure(previous => previous?.scope === recordScopeKey ? null : previous);
      setLinkedShifts(linked as LinkedShift[]);
      setShiftSuggestions(suggestions);
    }).catch((error) => {
      failed = true;
      if (!cancelled) {
        setLinkPreview(null);
        console.error('Failed to load linked shifts or suggestions', error);
        setLinksFailure({ scope: recordScopeKey, cause: error });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [linkPreviewKey, currentReportId, currentOrg, recordScopeKey, setLinkedShifts, setShiftSuggestions]);

  const handleChange = useCallback((setter: (val: string) => void, val: string) => {
    setter(val);
    uiDispatch({ type: 'MARK_DIRTY' });
  }, []);

  const handleServiceTimeChange = useCallback((value: string) => {
    handleChange(setServiceTime, value);
    if (isServiceTimeEntered(value)) uiDispatch({ type: 'CLEAR_ERROR', id: 'serviceTime' });
  }, [handleChange, setServiceTime]);

  const handleTravelExpenseChange = useCallback((staffId: string, expense: TravelExpense) => {
    setTravelExpenses((previous) => ({ ...previous, [staffId]: expense }));
    uiDispatch({ type: 'MARK_DIRTY' });
    if (isValidTravelExpenseAmount(parseTravelExpenseAmount(expense.amountYen))) {
      uiDispatch({ type: 'CLEAR_ERROR', id: `travel_${staffId}` });
    }
  }, [setTravelExpenses]);

  const handleAnswerChange = useCallback((id: string, value: FormAnswers[string]) => {
    formDispatch({ type: 'SET_ANSWER', id, value });
    uiDispatch({ type: 'MARK_DIRTY' });
    uiDispatch({ type: 'CLEAR_ERROR', id });
  }, []);

  const handleImageUpload = useCallback(async (e: ChangeEvent<HTMLInputElement>) => {
    if (!currentReportId || !e.target.files?.length || imageUploadBlocked || isRunning() || externalPending.current) return;
    const file = e.target.files[0];
    e.target.value = '';
    await run(async (isCurrent) => {
      if (!currentOrg) throw new Error('事業所が選択されていません');
      setUploadReview(null);
      const formData = new FormData();
      formData.set('organizationId', currentOrg.id);
      formData.set('reportId', currentReportId);
      formData.set('file', file);
      const attempt = imageRecoveryEnabled ? imageAttempt.begin() : null;
      if (imageRecoveryEnabled && !attempt) throw new Error('このタブでは保存結果を引き継げないため、画像を送信していません。');
      if (attempt) formData.set('imageAttemptId', attempt.id);
      // A dropped Action response does not establish that the upload did not run.
      const result = await uploadReportImage(formData).catch(() => null);
      if (attempt) {
        // Only definitive success or a known rejection before a write clears the
        // tab marker. Other replies/transport errors leave it available to check.
        if (result?.ok || (result && !result.ok
          && ['VALIDATION_ERROR', 'RATE_LIMITED', 'FORBIDDEN', 'NOT_FOUND', 'UNAUTHENTICATED', 'SESSION_EXPIRED'].includes(result.error.code))) {
          imageAttempt.update(attempt, 'clear');
          await readActionResult(Promise.resolve(result));
          if (isCurrent()) retryImages();
          return 'uploaded' as const;
        }
        return 'unknown' as const;
      }
      if (result !== null && (result.ok || result.error.code !== 'UPLOAD_OUTCOME_UNKNOWN')) {
        await readActionResult(Promise.resolve(result));
        if (isCurrent()) retryImages();
        return 'uploaded' as const;
      }
      if (!isCurrent()) return 'unknown' as const;
      // Refresh only the current attachment count. Never resend or automatically
      // open the gallery (which signs URLs and appends a normal image-view audit).
      const reviewCount = await readActionResult(getReportImageUploadReviewCount(currentOrg.id, currentReportId)).catch(() => null);
      if (isCurrent()) {
        setUploadReview({
          scope: recordScopeKey,
          reportId: currentReportId,
          count: reviewCount?.count ?? null,
          galleryRequested: false,
        });
      }
      return 'unknown' as const;
    }, {
      successMessage: outcome => outcome === 'uploaded'
        ? '画像をアップロードしました'
        : imageRecoveryEnabled ? '画像の保存結果が未確定です。同じ画像を再送せず、保存結果を確認してください。'
          : '画像の保存結果を確認できませんでした。再送の前に画像一覧を確認してください。',
      successSeverity: outcome => outcome === 'uploaded' ? 'success' : 'warning',
      errorMessage: 'アップロード失敗',
    });
  }, [currentOrg, currentReportId, imageUploadBlocked, imageRecoveryEnabled, imageAttempt, isRunning, recordScopeKey, retryImages, run]);

  const handleAiExtracted = useCallback((result: ExtractionResult) => {
    const filled = new Set(Object.keys(result.values));
    setAnswers(prev => ({ ...prev, ...result.values }));

    const { date, start_at: startAt, end_at: endAt, helper_names: helperNames } = result.meta;
    const startDate = date && startAt ? new Date(`${date}T${startAt}:00`) : null;
    const endDate = date && endAt ? new Date(`${date}T${endAt}:00`) : null;
    if (startDate && Number.isFinite(startDate.getTime())) {
      setStartDateTime(formatDatetimeLocal(startDate));
      filled.add('startDateTime');
    }
    if (endDate && Number.isFinite(endDate.getTime())) {
      setEndDateTime(formatDatetimeLocal(endDate));
      filled.add('endDateTime');
    }
    if (
      startDate &&
      endDate &&
      Number.isFinite(startDate.getTime()) &&
      Number.isFinite(endDate.getTime()) &&
      endDate > startDate
    ) {
      const diffHours = (endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60);
      setServiceTime(String(diffHours));
      filled.add('serviceTime');
    }

    // Extraction returns names, not verified staff IDs. Keep them as
    // operator-visible candidates and leave the existing ID selection alone.
    const candidateNames = Array.from(new Set(helperNames.map(name => name.trim()).filter(Boolean)));
    if (candidateNames.length > 0) {
      setUnresolvedHelperNames(previous => mergeUnresolvedHelperNames(previous, candidateNames));
      filled.add('_helpers');
    }

    setAiFilledFields(filled);
    setHasAiDraftSource(true);
    setIsDirty(true);
  }, [formatDatetimeLocal, setAiFilledFields, setAnswers, setEndDateTime, setHasAiDraftSource, setIsDirty, setServiceTime, setStartDateTime, setUnresolvedHelperNames]);

  const groupedSections = useMemo(() => {
    const sections: { title: string; items: FormItem[] }[] = [];
    let currentSection = { title: '基本項目', items: [] as FormItem[] };
    template.forEach(item => {
      if (item.type === 'section') { if (currentSection.items.length > 0) sections.push(currentSection); currentSection = { title: item.label, items: [] }; } 
      else currentSection.items.push(item);
    });
    if (currentSection.items.length > 0 || currentSection.title !== '基本項目') sections.push(currentSection);
    return sections;
  }, [template]);

  const isAdmin = Boolean(currentOrg && checkRecordPermission(currentOrg.effectivePermissions, 'approve', true));
  const isReadOnly = currentStatus === 'approved';
  const canDeleteRecord = Boolean(currentOrg && checkRecordPermission(currentOrg.effectivePermissions, 'delete', true));
  const aiClients = useMemo(() => [{ id: clientId as string, name: clientName }], [clientId, clientName]);
  const aiHelpers = useMemo(() => selectableStaffs.map(s => ({ id: s.id, name: s.name })), [selectableStaffs]);

  const handleStaffChange = useCallback((ids: string[]) => {
    formDispatch({ type: 'SELECT_STAFF', ids });
    uiDispatch({ type: 'MARK_DIRTY' });
    uiDispatch({ type: 'CLEAR_ERROR', id: 'helpers' });
  }, []);

  const handleConfirmStaff = useCallback(() => {
    if (isReadOnly || submitting || !actualStaffs.length || !unresolvedHelperNames.length) return;
    formDispatch({ type: 'CONFIRM_STAFF' });
    uiDispatch({ type: 'MARK_DIRTY' });
    uiDispatch({ type: 'CLEAR_ERROR', id: 'helpers' });
  }, [actualStaffs.length, isReadOnly, submitting, unresolvedHelperNames.length]);

  // Pasted JSON is ordinary user-reviewed input, not an authenticated
  // instruction from an AI. Revalidate against this live form before adoption.
  const mcpPrefillRequested = searchParams.get('mcpPrefill') === '1';
  const reviewMcpPrefill = (raw: unknown) => {
    if (!mcpPrefillRequested || review || !currentOrg || !clientId || loading || loadError || submitting || isDirty || transitionBlocked || requiresSegmentSelection
      || isOperationRunning() || isReadOnly || !canAcceptExternalPrefill()
      || !checkRecordPermission(currentOrg.effectivePermissions, currentReportId ? 'edit' : 'create', true)) {
      throw new Error('対象を開き直し、本人の下書きや編集中の入力がないことを確認してください。');
    }
    const candidate=readRecordPrefill(raw, {
      organization_id: currentOrg.id, client_id: String(clientId), record_id: currentReportId ?? null,
      expected_version: contentVersionRef.current, status: currentReportId ? currentStatus??'' : 'new',
      ...(!currentReportId && shiftId ? {target_shift_id:shiftId,target_segment_id:selectedSegmentId||segmentId||null} : {}),
    }, template);
    const meta=candidate.meta;
    if(meta){
      if(meta.start_at && meta.end_at){
        const start=formatDatetimeLocal(new Date(meta.start_at)), end=formatDatetimeLocal(new Date(meta.end_at));
        if(Object.keys(getRecordDateErrors(start,end)).length||Date.parse(start)!==Date.parse(meta.start_at)||Date.parse(end)!==Date.parse(meta.end_at))
          throw new Error('日時を現在の記録入力形式に変換できません。');
      }
      if(meta.actual_service_type_id && !serviceTypes.some(s=>s.id===meta.actual_service_type_id) && actualServiceTypeId!==meta.actual_service_type_id)
        throw new Error('提供サービスを現在の選択肢から確認してください。');
      const targetStaffs=meta.actual_staffs??actualStaffs;
      if(meta.actual_staffs?.some(staff=>{
        const old=actualStaffs.find(s=>s.staff_id===staff.staff_id);
        return (!selectableStaffs.some(s=>s.id===staff.staff_id)&&!old) ||
          (!!staff.staff_role_id&&!staffRoles.some(s=>s.id===staff.staff_role_id)&&old?.staff_role_id!==staff.staff_role_id);
      }))throw new Error('担当スタッフ・役割を現在の名簿から確認してください。');
      if(meta.travel_expenses?.some(row=>!targetStaffs.some(s=>s.staff_id===row.staff_id) || (row.amount_yen!==null&&!isValidTravelExpenseAmount(row.amount_yen))))
        throw new Error('選択した担当スタッフの交通費を確認してください。');
    }
    return candidate;
  };
  const applyMcpPrefill = (raw: unknown) => {
    const candidate = reviewMcpPrefill(raw);
    // Keep every omitted answer, metadata field and linked identity untouched.
    setAnswers(previous => ({ ...previous, ...candidate.answers }));
    const meta=candidate.meta;
    if(meta){
      if(meta.start_at&&meta.end_at){setStartDateTime(formatDatetimeLocal(new Date(meta.start_at)));setEndDateTime(formatDatetimeLocal(new Date(meta.end_at)));}
      if(meta.service_time_hours!==undefined)setServiceTime(String(meta.service_time_hours));
      if(meta.travel_time_hours!==undefined)setTravelTime(String(meta.travel_time_hours));
      if(meta.actual_service_type_id!==undefined)setActualServiceTypeId(meta.actual_service_type_id??'');
      if(meta.actual_staffs)setActualStaffs(meta.actual_staffs);
      if(meta.travel_expenses)setTravelExpenses(previous=>({...previous,...Object.fromEntries(meta.travel_expenses!.map(row=>[row.staff_id,{method:row.method,amountYen:row.amount_yen===null?'':String(row.amount_yen)}]))}));
    }
    if(currentOrg&&clientId&&userId)prefillReceiptTarget.current={org:currentOrg.id,user:userId,client:String(clientId),record:currentReportId??null};
    setIsDirty(true);
    showToast('入力候補を反映しました。まだ記録は保存されていません。', 'info');
  };

  const dismissShiftSuggestion = useCallback((id: string) => {
    shiftDispatch({ type: 'DISMISS_SUGGESTION', id });
  }, []);


  return {
    router, showToast, currentOrg, clientId, shiftId, segmentId,
    autosaveState, clientName, template, answers, selectableStaffs, staffRoles, serviceTypes,
    selectedHelpers, unresolvedHelperNames, staffNamesById, actualStaffs, actualServiceTypeId, startDateTime, endDateTime,
    serviceTime, travelTime, travelExpenses, images, imagesLoading, imagesError, retryImages, loadError, retryLoad,
    aiFilledFields, isSpanningMonth, selectedPart, originalShiftTimes,
    currentReportId, currentStatus, isDirty, openCloseDialog, loading, errors, submitting: submitting || returningFromReadback, actionError, actionErrorCause,
    transitionBlocked, transitionReadComplete, transitionError, transitionTargetMatches, readTransitionState, returnFromReadback,
    shiftSuggestions, linkedShifts, linkedShiftsPreview, linkedLoadError, retryLinkedShifts, dismissedSuggestions, shiftSegments, selectedSegmentId,
    setShiftSuggestions, setLinkedShifts, setSelectedSegmentId, dismissShiftSuggestion,
    setActualServiceTypeId, setActualStaffs, setStartDateTime, setEndDateTime,
    setServiceTime, setTravelTime, setTravelExpenses,
    setIsDirty, setOpenCloseDialog,
    formatTimeForLabel, formatSegmentLabel, handlePartChange, handleSegmentChange, handleChange, handleAnswerChange,
    handleServiceTimeChange, handleTravelExpenseChange,
    handleImageUpload, imageUploadReview, imageUploadBlocked, reviewUploadedImages,
    imagePendingAttempt: imageAttempt.entry, confirmImageUpload, dismissImageUploadAttempt,
    imageRecoveryStorageUnavailable: imageRecoveryEnabled && !!currentReportId && imageAttempt.ready && !imageAttempt.available,
    invalidSubmission, handleDeleteReport, handleDraftSave, handleSubmit, handlePendingSave,
    handleApprove, handleRemand, handleClose, handleDialogDiscard, handleDialogSaveDraft,
    handleAiExtracted, handleAiProcessingChange: setSubmitting, groupedSections, isAdmin, isReadOnly, canDeleteRecord,
    requiresSegmentSelection, aiClients, aiHelpers, handleStaffChange, handleConfirmStaff,
    mcpPrefillRequested, reviewMcpPrefill, applyMcpPrefill,
  };
}
