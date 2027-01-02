import { describe, expect, it } from 'vitest';
import { japanBusinessDate, matchImportShifts, parseImportShiftInstant, normalImportRecordUrl, importShiftReadGuidance } from '../../../supabase/functions/_shared/match-import-shifts';
describe('MCP取込のシフト照合', () => {
  it('JSTの日付で検索し、重なりだけを候補として返す', () => {
    const start = parseImportShiftInstant('2026-11-10T15:00:00Z'), end = parseImportShiftInstant('2026-11-10T16:00:00Z');
    if (!start || !end) throw new Error('invalid synthetic window');
    expect(japanBusinessDate(start.wholeSecondMs)).toBe('2026-11-11');
    const shifts = [
      { id: 'overlap', start_at: '2026-11-10T15:30:00Z', end_at: '2026-11-10T16:30:00Z', status: 'published', secret: 'not returned' },
      { id: 'adjacent', start_at: '2026-11-10T16:00:00Z', end_at: '2026-11-10T17:00:00Z', status: 'published' },
      { id: 'cancelled', start_at: '2026-11-10T15:00:00Z', end_at: '2026-11-10T16:00:00Z', status: 'cancelled' },
    ];
    expect(matchImportShifts(shifts, start, end)).toEqual([{ id: 'overlap', start_at: '2026-11-10T15:30:00Z', end_at: '2026-11-10T16:30:00Z', status: 'published' }]);
  });
});


it('uses a confirmed published row only for an ordinary Web entry, not an authorization result', () => {
  const client = '00000000-0000-4000-8000-000000000001';
  const shift = { id:'00000000-0000-4000-8000-000000000002', start_at:'2027-01-01T00:00:00Z',end_at:'2027-01-01T01:00:00Z',status:'published' };
  expect(normalImportRecordUrl('https://fixture.invalid',client,shift)).toBe('https://fixture.invalid/app/record/'+client+'?shiftId='+shift.id);
  expect(normalImportRecordUrl('https://fixture.invalid',client,{...shift,status:'draft'})).toBeNull();
  expect(normalImportRecordUrl('https://fixture.invalid',client,{...shift,status:'cancelled'})).toBeNull();
  expect(normalImportRecordUrl('https://fixture.invalid','../other',shift)).toBeNull();
  expect(normalImportRecordUrl('https://fixture.invalid/path',client,shift)).toBeNull();
  expect(importShiftReadGuidance(1,false,null)).toContain('担当制のAI候補送信は現在利用できません');
});
