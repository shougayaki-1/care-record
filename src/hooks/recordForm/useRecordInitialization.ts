'use client';

import { useCallback, useEffect, useEffectEvent, useRef, useState, type RefObject } from 'react';
import { useRouter } from 'next/navigation';
import type { Workspace } from '@/context/WorkspaceContext';
import { useToast } from '@/components/ui/ToastProvider';
import { supabase } from '@/lib/supabase';
import { useRequestGeneration } from '@/hooks/useRequestGeneration';
import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import { measureRecordLoad } from '@/utils/recordLoadTiming';
import { hasMonthParts, monthPartPath, resolveMonthReport } from './recordMonthPart';
import { loadExistingRecord, loadRecordBaseData } from './loadRecordData';
import { getActualStaffNames, getLinkedStaffNames, getStaffNamesById, getUnresolvedHelperNames } from './recordStaffIdentity';
import type { RecordFormState, RecordUiState, RecordShiftState, ShiftSegmentData, ShiftStaffData } from './types';

type RecordInitializationOptions = {
  recordScopeKey: string;
  currentOrg: Workspace | null;
  wsLoading: boolean;
  userId: string | null;
  clientId: string | string[] | undefined;
  paramReportId: string | null;
  requestedPart?: string | null;
  shiftId: string | null;
  segmentId: string | null;
  draftKey: string;
  shiftQuery?: string;
  uiLoading: boolean;
  contentVersionRef: RefObject<number>;
  applyForm: (patch: Partial<RecordFormState>) => void;
  applyUi: (patch: Partial<RecordUiState>) => void;
  applyShift: (patch: Partial<RecordShiftState>) => void;
  reset: () => void;
  formatDatetimeLocal: (date: Date) => string;
  setupTimeForPart: (part: 'part1' | 'part2', startIso: string, endIso: string) => void;
  applySegmentDefaults: (segment: ShiftSegmentData) => void;
};

type SingleSegmentHandoff = {
  organization: Workspace;
  userId: string | null;
  clientId: string;
  shiftId: string;
  draftKey: string;
  attempt: number;
  segment: ShiftSegmentData;
};

/** Own the initialization lane; publish only responses belonging to its current generation. */
export function useRecordInitialization({
  recordScopeKey, currentOrg, wsLoading, userId, clientId, paramReportId, requestedPart = null, shiftId,
  segmentId, draftKey, shiftQuery, uiLoading, contentVersionRef, applyForm, applyUi, applyShift,
  reset, formatDatetimeLocal, setupTimeForPart, applySegmentDefaults,
}: RecordInitializationOptions) {
  const router = useRouter();
  const sessionLifetime = useRef(captureWorkspaceSession());
  // Display-only navigation changes must never restart form initialization.
  const shiftSuffix = useEffectEvent(() => shiftQuery ? '&' + shiftQuery : '');
  const { showToast } = useToast();
  const [loadFailure, setLoadFailure] = useState<{ scope: string; attempt: number; cause: unknown } | null>(null);
  const [loadReload, setLoadReload] = useState(0);
  const [readyLoad, setReadyLoad] = useState<{ scope: string; generation: number; reportId: string | null; shiftId: string | null } | null>(null);
  const [pinnedRead, setPinnedRead] = useState<{ scope: string; reportId: string } | null>(null);
  const singleSegmentHandoff = useRef<SingleSegmentHandoff | null>(null);
  const { next: nextLoadGeneration, invalidate: invalidateLoadGeneration, isCurrent: isCurrentLoadGeneration } = useRequestGeneration();
  const retryLoad = useCallback(() => setLoadReload(value => value + 1), []);
  const retryTransitionLoad = useCallback((reportId: string) => {
    setPinnedRead({ scope: recordScopeKey, reportId });
    setLoadReload(value => value + 1);
  }, [recordScopeKey]);

  const fetchBaseData = useCallback(async (isCurrent: () => boolean, hasExistingReport: boolean) => {
    if (!currentOrg || typeof clientId !== 'string') return;
    const data = await loadRecordBaseData(currentOrg.id, clientId);
    if (!isCurrent()) return;
    applyForm(data);
    if (!hasExistingReport && !shiftId && userId) {
      const matches = data.selectableStaffs.filter(candidate => candidate.user_id === userId);
      if (matches.length === 1) applyForm({ actualStaffs: [{ staff_id: matches[0].id, staff_role_id: null }] });
    }
    return data.selectableStaffs;
  }, [currentOrg, clientId, applyForm, shiftId, userId]);

  const loadExistingData = useCallback(async (reportId: string, isCurrent: () => boolean) => {
    if (!reportId || !currentOrg) return;
    return loadExistingRecord({ organizationId: currentOrg.id, clientId: clientId as string, reportId, isCurrent, formatDatetimeLocal });
  }, [currentOrg, clientId, formatDatetimeLocal]);

  useEffect(() => {
    contentVersionRef.current = 0;
  }, [recordScopeKey, contentVersionRef]);

  useEffect(() => {
    const generation = nextLoadGeneration();
    const isCurrent = () => !sessionLifetime.current.aborted && isCurrentLoadGeneration(generation);
    // The same mounted form receives the canonical URL after replace. Reuse
    // only this immediate, same-scope result; retries and other URLs start fresh.
    const handoff = singleSegmentHandoff.current;
    singleSegmentHandoff.current = null;
    const init = async () => {
      if (requestedPart !== null && ((!shiftId || segmentId) || (requestedPart !== 'part1' && requestedPart !== 'part2'))) {
        throw new Error('月ごとの記録の指定が不正です');
      }
      const part = requestedPart ?? 'part1';
      const pinnedId = pinnedRead?.scope === recordScopeKey ? pinnedRead.reportId : null;
      let targetId = pinnedId ?? paramReportId;
      // An explicit report URL can omit the segment. A shift lookup, however,
      // must still agree with the segment (including no segment) on the report.
      let expectedSegment: string | null | undefined = segmentId ?? undefined;
      if (segmentId && !shiftId && !targetId) throw new Error('区間のシフトを確認できませんでした');
      applyShift({ selectedSegmentId: segmentId });

      if (!pinnedId && handoff && !paramReportId && handoff.organization === currentOrg
        && handoff.userId === userId && handoff.clientId === clientId && handoff.shiftId === shiftId
        && handoff.draftKey === draftKey && handoff.attempt === loadReload && handoff.segment.id === segmentId) {
          applyShift({ shiftSegments: [handoff.segment] });
          applySegmentDefaults(handoff.segment);
      } else if (!pinnedId && shiftId && !paramReportId && currentOrg) {
          const { data: shiftData, error: shiftError } = await supabase
              .from('shifts')
              .select(`
                  client_id, start_at, end_at,
                  shift_staffs (
                      staff_id,
                      staffs (name)
                  ),
                  shift_segments (
                      id,
                      service_type_id,
                      start_at,
                      end_at,
                      sort_order,
                      service_type:service_types ( id, name ),
                      shift_segment_staffs (
                          staff_id,
                          staff_role_id,
                          staff:staffs ( name )
                      )
                  )
              `)
              .eq('id', shiftId)
              .single();

          if (!isCurrent()) return;

          if (shiftError || !shiftData) throw new Error('シフトを確認できませんでした');
          if (typeof clientId !== 'string' || shiftData.client_id !== clientId) {
              throw new Error('シフトの利用者を確認できませんでした');
          }
          const isCrossMonth = hasMonthParts(shiftData);
          if (!Array.isArray(shiftData.shift_segments)) throw new Error('シフトの区間を確認できませんでした');
          const typedSegments = (shiftData.shift_segments as unknown as ShiftSegmentData[])
              .sort((a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime());
          const effectiveSegmentId = segmentId ?? (typedSegments.length === 1 ? typedSegments[0].id : null);
          const targetSegment = typedSegments.find(segment => segment.id === effectiveSegmentId);
          if (effectiveSegmentId !== null && !targetSegment) throw new Error('シフトの区間を確認できませんでした');
          expectedSegment = effectiveSegmentId;
          applyShift({ shiftSegments: typedSegments });

          if (requestedPart && (!isCrossMonth || typedSegments.length)) {
            throw new Error('月ごとの記録を特定できませんでした');
          }
          if (targetSegment) {
              const { data: existingReport, error: existingReportError } = await supabase
                  .from('reports')
                  .select('id')
                  .eq('shift_id', shiftId)
                  .eq('segment_id', targetSegment.id)
                  .is('deleted_at', null)
                  .maybeSingle();

              if (!isCurrent()) return;
              if (existingReportError || (existingReport !== null && !existingReport?.id)) throw new Error('区間の記録を確認できませんでした');

              if (existingReport) {
                  targetId = existingReport.id;
                  applyUi({ currentReportId: targetId });
                  router.replace(`/app/record/${clientId}?reportId=${targetId}&shiftId=${shiftId}&segmentId=${effectiveSegmentId}&draftKey=${encodeURIComponent(draftKey)}`);
                  showToast('この区間にはすでに記録が存在します。該当する記録を開きました。', 'info');
              } else {
                  if (typedSegments.length === 1 && !segmentId) {
                      singleSegmentHandoff.current = {
                          organization: currentOrg, userId, clientId, shiftId, draftKey,
                          attempt: loadReload, segment: targetSegment,
                      };
                      router.replace(`/app/record/${clientId}?shiftId=${shiftId}&segmentId=${targetSegment.id}&draftKey=${encodeURIComponent(draftKey)}` + shiftSuffix());
                      return; // Let the canonical route load the form masters once.
                  }
                  applySegmentDefaults(targetSegment);
              }
          } else if (typedSegments.length > 1) {
              applyUi({ currentStatus: 'draft' });
          } else {
              if (isCrossMonth) {
                  const { data: rows, error } = await supabase.from('reports')
                      .select('id,start_at,segment_id')
                      .eq('client_id', clientId)
                      .eq('shift_id', shiftId)
                      .is('deleted_at', null)
                      .limit(3);
                  if (!isCurrent()) return;
                  if (error || !rows) throw new Error('月ごとの記録を確認できませんでした');
                  const reportId = resolveMonthReport(rows, shiftData, part);
                  if (reportId) {
                      router.replace(monthPartPath({ clientId, reportId, shiftId, part, draftKey }));
                      showToast('このシフトにはすでに記録が存在します。該当する記録を開きました。', 'info');
                      return; // Only the canonical URL should load the body and audit it.
                  }
              } else {
                  const { data: existingReport, error } = await supabase
                      .from('reports')
                      .select('id')
                      .eq('shift_id', shiftId)
                      .is('segment_id', null)
                      .is('deleted_at', null)
                      .maybeSingle();
                  if (!isCurrent()) return;
                  if (error || (existingReport !== null && !existingReport?.id)) throw new Error('シフトの記録を確認できませんでした');
                  if (existingReport) {
                      targetId = existingReport.id;
                      applyUi({ currentReportId: targetId });
                      router.replace(`/app/record/${clientId}?reportId=${targetId}&shiftId=${shiftId}&draftKey=${encodeURIComponent(draftKey)}`);
                      showToast('このシフトにはすでに記録が存在します。該当する記録を開きました。', 'info');
                  }
              }
              if (!targetId) {
                  const s = new Date(shiftData.start_at);
                  const e = new Date(shiftData.end_at);
                  applyForm({ isSpanningMonth: isCrossMonth });
                  applyForm({ originalShiftTimes: { start_at: shiftData.start_at, end_at: shiftData.end_at } });

                  if (isCrossMonth) {
                      applyForm({ selectedPart: part });
                      setupTimeForPart(part, shiftData.start_at, shiftData.end_at);
                  } else {
                      applyForm({ startDateTime: formatDatetimeLocal(s) });
                      applyForm({ endDateTime: formatDatetimeLocal(e) });
                      const diffHours = (e.getTime() - s.getTime()) / (1000 * 60 * 60);
                      applyForm({ serviceTime: diffHours.toString() });
                  }

                  const typedShiftStaffs = (shiftData.shift_staffs as unknown as ShiftStaffData[]) || [];
                  applyForm({
                    linkedStaffNames: getLinkedStaffNames(typedShiftStaffs.map(row => ({ staff_id: row.staff_id, staff: row.staffs }))),
                    actualStaffs: typedShiftStaffs.map(staff => ({ staff_id: staff.staff_id, staff_role_id: null })),
                  });
                  applyUi({ currentStatus: 'draft' });
              }
          }
      }

      if (!targetId && !shiftId) {
        const now = new Date();
        applyForm({ startDateTime: formatDatetimeLocal(now) });
        applyForm({ endDateTime: formatDatetimeLocal(new Date(now.getTime() + 3600000)) });
        applyUi({ currentStatus: 'draft' });
      }

      const [roster, existing] = await Promise.all([
        measureRecordLoad('base', () => fetchBaseData(isCurrent, Boolean(targetId))),
        targetId ? loadExistingData(targetId, isCurrent) : Promise.resolve(),
      ]);
      if (!isCurrent()) return;
      if (existing) {
        const { form, legacyNames, status, segmentId, version } = existing;
        if (shiftId && existing.shiftId !== shiftId) {
          throw new Error('指定したシフトと記録が一致しません');
        }
        if (expectedSegment !== undefined && existing.segmentId !== expectedSegment) {
          throw new Error('指定した区間と記録が一致しません');
        }
        if (requestedPart && (segmentId || !form.isSpanningMonth || form.selectedPart !== part)) {
          throw new Error('指定した月の記録と一致しません');
        }
        const staffNames = getStaffNamesById(form.linkedStaffNames ?? new Map(), roster ?? []);
        const knownNames = getActualStaffNames(form.actualStaffs ?? [], staffNames);
        applyForm({ ...form, unresolvedHelperNames: getUnresolvedHelperNames(legacyNames, knownNames) });
        applyUi({ currentReportId: existing.reportId, currentStatus: status, isDirty: false });
        applyShift({ selectedSegmentId: segmentId });
        contentVersionRef.current = version;
      }
      setReadyLoad({ scope: recordScopeKey, generation, reportId: existing?.reportId ?? null, shiftId: existing ? existing.shiftId : shiftId });
      applyUi({ loading: false });
    };

    reset();
    if (!wsLoading && currentOrg) {
      void measureRecordLoad('ready', init).catch((cause: unknown) => {
        if (isCurrent()) setLoadFailure({ scope: recordScopeKey, attempt: loadReload, cause });
      });
    }
    return () => {
      if (isCurrent()) invalidateLoadGeneration();
    };
  }, [recordScopeKey, loadReload, pinnedRead, wsLoading, currentOrg, userId, paramReportId, requestedPart, shiftId, segmentId, clientId, draftKey, router, showToast, fetchBaseData, loadExistingData, formatDatetimeLocal, setupTimeForPart, applySegmentDefaults, invalidateLoadGeneration, isCurrentLoadGeneration, nextLoadGeneration, applyForm, applyUi, applyShift, reset, contentVersionRef]);

  return {
    loading: uiLoading || readyLoad?.scope !== recordScopeKey,
    readyLoad,
    loadError: loadFailure?.scope === recordScopeKey && loadFailure.attempt === loadReload ? loadFailure.cause : null,
    retryLoad, retryTransitionLoad,
  };
}
