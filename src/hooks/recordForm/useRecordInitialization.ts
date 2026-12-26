'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { useRouter } from 'next/navigation';
import type { Workspace } from '@/context/WorkspaceContext';
import { useToast } from '@/components/ui/ToastProvider';
import { supabase } from '@/lib/supabase';
import { useRequestGeneration } from '@/hooks/useRequestGeneration';
import { measureRecordLoad } from '@/utils/recordLoadTiming';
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
  shiftId: string | null;
  segmentId: string | null;
  draftKey: string;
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
  recordScopeKey, currentOrg, wsLoading, userId, clientId, paramReportId, shiftId,
  segmentId, draftKey, uiLoading, contentVersionRef, applyForm, applyUi, applyShift,
  reset, formatDatetimeLocal, setupTimeForPart, applySegmentDefaults,
}: RecordInitializationOptions) {
  const router = useRouter();
  const { showToast } = useToast();
  const [loadFailure, setLoadFailure] = useState<{ scope: string; attempt: number; cause: unknown } | null>(null);
  const [loadReload, setLoadReload] = useState(0);
  const [readyLoad, setReadyLoad] = useState<{ scope: string; generation: number; reportId: string | null } | null>(null);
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
    const isCurrent = () => isCurrentLoadGeneration(generation);
    // The same mounted form receives the canonical URL after replace. Reuse
    // only this immediate, same-scope result; retries and other URLs start fresh.
    const handoff = singleSegmentHandoff.current;
    singleSegmentHandoff.current = null;
    const init = async () => {
      const pinnedId = pinnedRead?.scope === recordScopeKey ? pinnedRead.reportId : null;
      let targetId = pinnedId ?? paramReportId;
      applyShift({ selectedSegmentId: segmentId });

      if (!pinnedId && handoff && !paramReportId && handoff.organization === currentOrg
        && handoff.userId === userId && handoff.clientId === clientId && handoff.shiftId === shiftId
        && handoff.draftKey === draftKey && handoff.attempt === loadReload && handoff.segment.id === segmentId) {
          applyShift({ shiftSegments: [handoff.segment] });
          applySegmentDefaults(handoff.segment);
      } else if (!pinnedId && shiftId && !paramReportId) {
          const { data: shiftData, error: shiftError } = await supabase
              .from('shifts')
              .select(`
                  start_at, end_at,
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

          const typedSegments = (((shiftData?.shift_segments as unknown as ShiftSegmentData[]) ?? [])
              .sort((a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime()));
          applyShift({ shiftSegments: typedSegments });

          const effectiveSegmentId = segmentId || (typedSegments.length === 1 ? typedSegments[0].id : null);
          if (effectiveSegmentId) {
              const { data: existingReport, error: existingReportError } = await supabase
                  .from('reports')
                  .select('id')
                  .eq('shift_id', shiftId)
                  .eq('segment_id', effectiveSegmentId)
                  .is('deleted_at', null)
                  .maybeSingle();

              if (!isCurrent()) return;

              if (existingReport) {
                  targetId = existingReport.id;
                  applyUi({ currentReportId: targetId });
                  router.replace(`/app/record/${clientId}?reportId=${targetId}&shiftId=${shiftId}&segmentId=${effectiveSegmentId}&draftKey=${encodeURIComponent(draftKey)}`);
                  showToast('この区間にはすでに記録が存在します。該当する記録を開きました。', 'info');
              } else {
                  const targetSegment = typedSegments.find((segment) => segment.id === effectiveSegmentId);
                  if (typedSegments.length === 1 && !segmentId) {
                      const canHandOff = targetSegment && currentOrg && typeof clientId === 'string'
                        && !shiftError && !existingReportError && existingReport === null;
                      if (canHandOff) {
                          singleSegmentHandoff.current = {
                              organization: currentOrg, userId, clientId, shiftId, draftKey,
                              attempt: loadReload, segment: targetSegment,
                          };
                      }
                      router.replace(`/app/record/${clientId}?shiftId=${shiftId}&segmentId=${effectiveSegmentId}&draftKey=${encodeURIComponent(draftKey)}`);
                      if (canHandOff) return; // Let the canonical route load the form masters once.
                  }
                  if (targetSegment) applySegmentDefaults(targetSegment);
              }
          } else if (typedSegments.length > 1) {
              applyUi({ currentStatus: 'draft' });
          } else {
              const { data: existingReport } = await supabase
                  .from('reports')
                  .select('id')
                  .eq('shift_id', shiftId)
                  .is('segment_id', null)
                  .is('deleted_at', null)
                  .maybeSingle();

              if (!isCurrent()) return;

              if (existingReport) {
                  targetId = existingReport.id;
                  applyUi({ currentReportId: targetId });
                  router.replace(`/app/record/${clientId}?reportId=${targetId}&shiftId=${shiftId}&draftKey=${encodeURIComponent(draftKey)}`);
                  showToast('このシフトにはすでに記録が存在します。該当する記録を開きました。', 'info');
              } else if (shiftData) {
                  const s = new Date(shiftData.start_at);
                  const e = new Date(shiftData.end_at);
                  const isCrossMonth = s.getMonth() !== e.getMonth();

                  applyForm({ isSpanningMonth: isCrossMonth });
                  applyForm({ originalShiftTimes: { start_at: shiftData.start_at, end_at: shiftData.end_at } });

                  if (isCrossMonth) {
                      setupTimeForPart('part1', shiftData.start_at, shiftData.end_at);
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
        const staffNames = getStaffNamesById(form.linkedStaffNames ?? new Map(), roster ?? []);
        const knownNames = getActualStaffNames(form.actualStaffs ?? [], staffNames);
        applyForm({ ...form, unresolvedHelperNames: getUnresolvedHelperNames(legacyNames, knownNames) });
        applyUi({ currentReportId: existing.reportId, currentStatus: status, isDirty: false });
        applyShift({ selectedSegmentId: segmentId });
        contentVersionRef.current = version;
      }
      setReadyLoad({ scope: recordScopeKey, generation, reportId: existing?.reportId ?? null });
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
  }, [recordScopeKey, loadReload, pinnedRead, wsLoading, currentOrg, userId, paramReportId, shiftId, segmentId, clientId, draftKey, router, showToast, fetchBaseData, loadExistingData, formatDatetimeLocal, setupTimeForPart, applySegmentDefaults, invalidateLoadGeneration, isCurrentLoadGeneration, nextLoadGeneration, applyForm, applyUi, applyShift, reset, contentVersionRef]);

  return {
    loading: uiLoading || readyLoad?.scope !== recordScopeKey,
    readyLoad,
    loadError: loadFailure?.scope === recordScopeKey && loadFailure.attempt === loadReload ? loadFailure.cause : null,
    retryLoad, retryTransitionLoad,
  };
}
