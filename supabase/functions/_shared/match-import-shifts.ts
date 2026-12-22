export type ImportShift = { id: string; start_at: string; end_at: string; status: string | null };

/** Filter only visible shifts returned by the authorized DB RPC; never choose a match. */
export function matchImportShifts(shifts: ImportShift[], start: number, end: number): ImportShift[] {
  return shifts.filter(shift => shift.status !== 'cancelled' && Date.parse(shift.start_at) < end && Date.parse(shift.end_at) > start)
    .map(shift => ({ id: shift.id, start_at: shift.start_at, end_at: shift.end_at, status: shift.status }));
}

/** Explain only the already filtered page, without implying a match or permission. */
export function importShiftReadGuidance(count: number, hasMore: boolean, nextOffset: number | null): string {
  const result = count === 0 ? 'このページに照合候補はありません。'
    : count === 1 ? 'このページに照合候補が1件あります。' : 'このページに照合候補が複数あります。';
  const next = !hasMore ? '' : nextOffset === null
    ? '検索上限に達しました。期間を絞って検索し直してください。'
    : '続きのページがあります。';
  return result + next + '利用者と日時を原本で確認してください。候補の自動選択、記録への紐付け、送信権限の確認は行っていません。';
}

export function japanBusinessDate(value: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value));
}
