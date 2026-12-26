// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { downloadShiftPdf, type DownloadShiftPdfOptions } from './shiftPdfExport';

const pdf = vi.hoisted(() => vi.fn(() => ({ toBlob: async () => new Blob() })));
vi.mock('@react-pdf/renderer', () => ({ pdf }));
vi.mock('@/components/pdf/ShiftScheduleDocument', () => ({ ShiftScheduleDocument: () => null }));
vi.mock('@/components/pdf/ShiftCalendarDocument', () => ({ ShiftCalendarDocument: () => null }));
vi.mock('@/lib/supabase', () => {
  const query = { select: () => query, eq: () => query, is: () => query, order: () => query, data: [] };
  return { supabase: { from: () => query } };
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it.each([
  ['byClient', 'listMonth', '利用者別', '利用/者様'],
  ['byStaff', 'dayGridMonth', '職員別', '職員名様'],
  ['byStaff', 'listMonth', '全スタッフ', '全スタッフ'],
  ['byClient', 'dayGridMonth', '全利用者', '全利用者'],
  ['myShift', 'listMonth', '私のシフト', '私のシフト'],
  ['fullCalendar', 'dayGridMonth', '全体シフト', '全体シフト'],
] as const)('uses only a fixed scope and calendar dates for %s, retaining PDF headings', async (activeTab, type, scope, title) => {
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:test', revokeObjectURL: vi.fn() });
  let filename = '';
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    filename = this.download;
  });
  const view = {
    type, title: '../自由入力',
    currentStart: new Date(2026, 11, 1), currentEnd: new Date(2027, 0, 1),
    activeStart: new Date(2026, 10, 29), activeEnd: new Date(2027, 0, 3),
  };
  await downloadShiftPdf({
    calendarApi: { view, getEvents: () => [] } as unknown as DownloadShiftPdfOptions['calendarApi'],
    currentOrg: { id: 'org-id', name: '法人名' }, activeTab,
    selectedClientId: scope === '全利用者' ? 'all' : 'client-id', clients: [{ id: 'client-id', name: '利用/者' }],
    selectedStaffId: scope === '全スタッフ' ? 'all' : 'staff-id', staffs: [{ id: 'staff-id', name: '職員名' }],
  });
  expect(pdf).toHaveBeenCalledWith(expect.objectContaining({
    props: expect.objectContaining({ title: `${title} シフト表`, monthStr: view.title }),
  }));
  expect(click).toHaveBeenCalledOnce();
  expect(filename).toBe(`${scope}_シフト表_20261201-20261231.pdf`);
});
