'use server';

import { rrulestr } from 'rrule';

import { ExpectedActionError, sanitizeDbError, withActionResult } from '@/utils/errors';
import { buildFloatingDate, buildJstIsoString } from '@/utils/googleSync';
import { logError, serializeError } from '@/utils/log';
import {
  buildPatternRuleString,
  computeOccurrenceDateTimes,
  isOvernightShift,
  jstDateStrFromOccurrence,
  jstDateStrFromStartAt,
  patternDateKey,
} from '@/utils/shiftRecurrence';
import { assertShiftPermission, createSessionClient } from '@/utils/supabase/auth';

import {
  saveGeneratedShiftAtomic,
  type PatternSegmentRow,
} from './internal';

/**
 * ひな形から1ヶ月分のシフトをプレビュー表示用に計算する (DB書き込みは行わない)
 */
export async function previewShiftsForMonth(organizationId: string, yearMonth: string) {
  return withActionResult('previewShiftsForMonth', async () => {
      await assertShiftPermission(organizationId, 'view', { requireAllScope: true });
      const supabase = await createSessionClient();
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(yearMonth)) throw new ExpectedActionError('VALIDATION_ERROR', '対象月が不正です');
      const [year, month] = yearMonth.split('-').map(Number);
      const lastDayNum = new Date(year, month, 0).getDate();

      const startDateJST = buildFloatingDate(year, month, 1, 0, 0);
      const endDateJST = buildFloatingDate(year, month, lastDayNum, 23, 59);

      try {
          const { data: patterns, error: patternsError } = await supabase.from('shift_patterns').select(`
              *,
              shift_pattern_staffs(staff_id),
              shift_pattern_segments(
                  id,
                  pattern_id,
                  service_type_id,
                  start_time,
                  end_time,
                  sort_order,
                  shift_pattern_segment_staffs(staff_id, staff_role_id)
              )
          `).eq('organization_id', organizationId).is('deleted_at', null);

          if (patternsError) throw sanitizeDbError(patternsError, 'action.shift-generation.patterns');
          if (!patterns || patterns.length === 0) return { total: 0, details: [], occurrences: [] };

          let totalNewCount = 0;
          const details: { title: string; count: number; isOvernight: boolean }[] = [];
          // A preview identifies a pattern occurrence, not a saved shift.
          // Use the recurrence and date/time computation already used by the formal generator.
          const previewOccurrences: {
              key: string; day: string; title: string; startAt: string; endAt: string; isOvernight: boolean;
          }[] = [];

          for (const p of patterns) {
              const ruleStr = buildPatternRuleString(year, month, p.start_time, p.rrule);
              const rule = rrulestr(ruleStr);
              const occurrences = rule.between(startDateJST, endDateJST, true);

              const isOvernight = isOvernightShift(p.start_time, p.end_time);

              let patternCount = 0;
              occurrences.forEach((dateJST) => {
                  const baseJstDateStr = jstDateStrFromOccurrence(dateJST);
                  if ((p.effective_from && baseJstDateStr < p.effective_from)
                      || (p.effective_until && baseJstDateStr > p.effective_until)) {
                      return;
                  }
                  const { startAt, endAt } = computeOccurrenceDateTimes(
                      dateJST.getUTCFullYear(), dateJST.getUTCMonth() + 1, dateJST.getUTCDate(), p.start_time, p.end_time,
                  );
                  previewOccurrences.push({
                      key: patternDateKey(p.id, baseJstDateStr),
                      day: baseJstDateStr,
                      title: p.title ?? '',
                      startAt, endAt, isOvernight,
                  });
                  totalNewCount += 1;
                  patternCount += 1;
              });

              details.push({
                  title: p.title ?? '',
                  count: patternCount,
                  isOvernight
              });
          }

          return {
              total: totalNewCount,
              details,
              occurrences: previewOccurrences.sort((a, b) => a.startAt.localeCompare(b.startAt) || a.key.localeCompare(b.key)),
          };
      } catch (e) {
          logError('Preview Calculation Error', { organizationId, error: serializeError(e) });
          throw e;
      }
  });
}

/**
 * ひな形から対象月のシフトを一括生成する
 */
export async function generateShiftsForMonth(organizationId: string, yearMonth: string) {
  return withActionResult('generateShiftsForMonth', async () => {
      await assertShiftPermission(organizationId, 'create', { requireAllScope: true });
      const supabase = await createSessionClient();
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(yearMonth)) throw new ExpectedActionError('VALIDATION_ERROR', '対象月が不正です');
      const [year, month] = yearMonth.split('-').map(Number);
      const lastDayNum = new Date(year, month, 0).getDate();

      const startDateJST = buildFloatingDate(year, month, 1, 0, 0);
      const endDateJST = buildFloatingDate(year, month, lastDayNum, 23, 59);

      try {
          const startSearchISO = new Date(buildJstIsoString(year, month, 1, "00:00")).toISOString();
          const endSearchDate = new Date(buildJstIsoString(year, month, lastDayNum, "23:59"));
          endSearchDate.setDate(endSearchDate.getDate() + 2);
          const endSearchISO = endSearchDate.toISOString();

          const { data: existingShifts, error: existingError } = await supabase.from('shifts')
              .select('id, pattern_id, start_at, is_modified')
              .eq('organization_id', organizationId)
              .is('deleted_at', null)
              .not('pattern_id', 'is', null)
              .gte('start_at', startSearchISO)
              .lte('start_at', endSearchISO);

          if (existingError) throw sanitizeDbError(existingError, 'action.shift-generation.existing');
          const existingMap = new Map<string, { id: string, is_modified: boolean }>();
          existingShifts?.forEach(s => {
              const key = patternDateKey(s.pattern_id, jstDateStrFromStartAt(s.start_at));
              existingMap.set(key, { id: s.id, is_modified: s.is_modified || false });
          });

          const { data: patterns, error: patternsError } = await supabase.from('shift_patterns').select(`
              *,
              shift_pattern_staffs(staff_id),
              shift_pattern_segments(
                  id,
                  pattern_id,
                  service_type_id,
                  start_time,
                  end_time,
                  sort_order,
                  shift_pattern_segment_staffs(staff_id, staff_role_id)
              )
          `).eq('organization_id', organizationId).is('deleted_at', null);

          if (patternsError) throw sanitizeDbError(patternsError, 'action.shift-generation.patterns');
          if (!patterns || patterns.length === 0) {
              return { success: true, count: 0, updated: 0, skipped: 0, failed: 0, failureReasons: [] as string[], failureDetails: [] as { reason: string; dates: string[] }[] };
          }

          let skippedCount = 0;
          const tasks: Array<{ day: string; save: () => Promise<{ kind: 'created' | 'updated' }> }> = [];

          for (const p of patterns) {
              const ruleStr = buildPatternRuleString(year, month, p.start_time, p.rrule);
              const rule = rrulestr(ruleStr);
              const occurrences = rule.between(startDateJST, endDateJST, true);

              for (const dateJST of occurrences) {
                  const yy = dateJST.getUTCFullYear();
                  const mm = dateJST.getUTCMonth() + 1;
                  const dd = dateJST.getUTCDate();

                  const patternSegments = ((p.shift_pattern_segments ?? []) as PatternSegmentRow[])
                      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
                  const fallbackStaffIds = (p.shift_pattern_staffs ?? [])
                      .map((staff: { staff_id: string | null }) => staff.staff_id)
                      .filter((staffId: string | null): staffId is string => Boolean(staffId));
                  const baseJstDateStr = jstDateStrFromOccurrence(dateJST);

                  // Pattern versions are effective on JST calendar dates. This
                  // prevents a future staff change from being regenerated into
                  // prior months.
                  if ((p.effective_from && baseJstDateStr < p.effective_from)
                      || (p.effective_until && baseJstDateStr > p.effective_until)) {
                      continue;
                  }

                  const { startAt, endAt } = computeOccurrenceDateTimes(yy, mm, dd, p.start_time, p.end_time);

                  const keyNormal = patternDateKey(p.id, baseJstDateStr);
                  const payload = {
                      organizationId,
                      clientId: p.client_id,
                      title: p.title ?? '',
                      startAt,
                      endAt,
                      status: 'published' as const,
                      isModified: false
                  };

                  const existNormal = existingMap.get(keyNormal);
                  if (existNormal) {
                      if (!existNormal.is_modified) {
                          // org は冒頭で検証済みのため内部実装を直接呼ぶ（多数回の getUser を回避）
                          tasks.push({ day: baseJstDateStr, save: async () => {
                              await saveGeneratedShiftAtomic(
                                  existNormal.id, payload,
                                  patternSegments,
                                  { year: yy, month: mm, day: dd, parentStartTime: p.start_time, parentEndTime: p.end_time },
                                  fallbackStaffIds,
                              );
                              return { kind: 'updated' };
                          } });
                      } else {
                          skippedCount++;
                      }
                  } else {
                      tasks.push({ day: baseJstDateStr, save: async () => {
                          await saveGeneratedShiftAtomic(
                              null, { ...payload, patternId: p.id },
                              patternSegments,
                              { year: yy, month: mm, day: dd, parentStartTime: p.start_time, parentEndTime: p.end_time },
                              fallbackStaffIds,
                          );
                          return { kind: 'created' };
                      } });
                  }
              }
          }

          // 部分失敗を握りつぶさず集計する（DB挿入のみ。Google同期は後続のバッチ処理に委ねる）
          const results: PromiseSettledResult<{ kind: 'created' | 'updated' }>[] = [];
          const CHUNK_SIZE = 10;
          for (let i = 0; i < tasks.length; i += CHUNK_SIZE) {
              const chunk = tasks.slice(i, i + CHUNK_SIZE).map((task) => task.save());
              results.push(...await Promise.allSettled(chunk));
          }
          const failedCount = results.filter(r => r.status === 'rejected').length;
          const succeeded = results.filter(
              (result): result is PromiseFulfilledResult<{ kind: 'created' | 'updated' }> => result.status === 'fulfilled',
          );
          const createdCount = succeeded.filter((result) => result.value.kind === 'created').length;
          const updatedCount = succeeded.filter((result) => result.value.kind === 'updated').length;
          // allSettled keeps task order. Group repeated issues by their JST
          // service date without sending names, record contents or DB details.
          const datesByReason = new Map<string, Set<string>>();
          results.forEach((result, index) => {
              if (result.status !== 'rejected') return;
              const expected = result.reason instanceof ExpectedActionError;
              if (!expected) logError('Generate Shift DB Error', { organizationId, reason: serializeError(result.reason) });
              const reason: string = expected ? result.reason.message : '処理に失敗しました。時間をおいて再度お試しください。';
              const days = datesByReason.get(reason) ?? new Set<string>();
              days.add(tasks[index].day);
              datesByReason.set(reason, days);
          });
          const failureDetails = Array.from(datesByReason, ([reason, days]) => ({ reason, dates: [...days].sort() }));

          return {
              success: true,
              count: createdCount,
              updated: updatedCount,
              skipped: skippedCount,
              failed: failedCount,
              failureReasons: [...datesByReason.keys()].slice(0, 3),
              failureDetails,
          };
      } catch (error) {
          logError('Generate Shifts Error', { organizationId, error: serializeError(error) });
          throw error;
      }
  });
}
