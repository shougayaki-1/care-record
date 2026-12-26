import { describe, expect, it } from 'vitest';
import { isRecordAutosavePayload, readRecordAutosavePayload } from './recordAutosavePayload';
import type { RecordAutosaveValues } from './useRecordAutosave';

const draft: RecordAutosaveValues = {
  answers: { note: '入力中', count: 0, checked: false, options: ['選択肢'], detail: '' },
  selectedHelpers: ['合成職員'], unresolvedHelperNames: [],
  actualStaffs: [{ staff_id: 'staff', staff_role_id: null }], actualServiceTypeId: '',
  startDateTime: '2026-10-22T10:00', endDateTime: '', serviceTime: '1.', travelTime: '',
  travelExpenses: { staff: { method: 'public_transport', amountYen: '' } },
};

describe('record autosave payload', () => {
  it('preserves unfinished values and partial legacy staff hints', () => {
    expect(isRecordAutosavePayload(draft)).toBe(true);
    expect(isRecordAutosavePayload({ ...draft, shiftTarget: 'shift:segment:a' })).toBe(true);
    expect(isRecordAutosavePayload({ startDateTime: '', endDateTime: '' })).toBe(true);
    expect(isRecordAutosavePayload({ answers: {} })).toBe(true);
    expect(isRecordAutosavePayload({
      actualStaffs: draft.actualStaffs, selectedHelpers: ['旧担当者', '旧担当者'], answers: { note: '途中' },
    })).toBe(true);
  });

  it('allows saved report metadata alongside editable answers', () => {
    expect(isRecordAutosavePayload({ ...draft, answers: {
      ...draft.answers, _helpers: ['合成職員'], service_time: 1.5, travel_time: '0.5',
      travel_cost_yen: 250, round_trip_distance_km: 2,
      travel_expenses: [
        { staff_id: 'staff', staff_name: '合成職員', method: 'car', amount_yen: 250 },
        { staff_id: 'other', method: 'none', amount_yen: null },
      ],
    } })).toBe(true);
  });

  it('rejects empty or metadata-only envelopes', () => {
    for (const value of [null, false, [], 'text', {}, { unknown: 1 }, { shiftTarget: 'shift:whole' },
      { hasAiDraftSource: true, aiFilledFields: ['note'] }]) {
      expect(isRecordAutosavePayload(value)).toBe(false);
    }
  });

  it('normalizes old finite hour values while preserving unfinished text and the original object', () => {
    const saved = { serviceTime: 0, travelTime: 1.5 };
    expect(readRecordAutosavePayload(saved)).toEqual({ serviceTime: '0', travelTime: '1.5' });
    expect(saved.serviceTime).toBe(0);
    expect(readRecordAutosavePayload({ serviceTime: '1.', travelTime: '' })).toEqual({ serviceTime: '1.', travelTime: '' });
    expect(readRecordAutosavePayload({ serviceTime: Infinity })).toBeNull();
  });

  it.each([
    { aiFilledFields: [null] }, { hasAiDraftSource: 'false' },
    { actualStaffs: {} }, { actualStaffs: [null] }, { actualStaffs: [{ staff_id: '', staff_role_id: null }] },
    { actualStaffs: [{ staff_id: 'staff', staff_role_id: {} }] }, { selectedHelpers: 'name' },
    { unresolvedHelperNames: ['name', null] }, { answers: [] }, { answers: { note: {} } },
    { answers: { _helpers: [{}] } }, { answers: { travel_expenses: [null] } },
    { answers: { travel_expenses: [{ staff_id: 'staff', method: 'car', amount_yen: '1' }] } },
    { travelExpenses: { staff: null } }, { travelExpenses: { staff: { method: 'none', amountYen: 0 } } },
    { travelExpenses: { staff: { method: 'invalid', amountYen: '10' } } },
    { startDateTime: false }, { endDateTime: null }, { actualServiceTypeId: [] },
    { serviceTime: {} }, { travelTime: true }, { shiftTarget: '' }, { shiftTarget: 1 },
  ])('rejects the entire draft on an invalid field %j', invalid => {
    expect(isRecordAutosavePayload({ ...draft, ...invalid })).toBe(false);
  });
});
