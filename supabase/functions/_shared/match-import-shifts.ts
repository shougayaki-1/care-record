export type ImportShift = { id: string; start_at: string; end_at: string; status: string | null };

type ImportShiftInstant = Readonly<{ wholeSecondMs: number; fraction: string }>;

/** For offset-aware ISO strings already validated by the MCP schema. */
export function parseImportShiftInstant(value: string): ImportShiftInstant | null {
  // Date.parse resolves the calendar/offset, but truncates subseconds. Keep
  // those digits separately so distinct PostgreSQL microseconds stay ordered.
  const fractional = /\.(\d+)(?=Z$|[+-]\d{2}:\d{2}$)/.exec(value);
  const wholeSecondMs = Date.parse(fractional ? value.replace(fractional[0], '') : value);
  if (!Number.isFinite(wholeSecondMs)) return null;
  const raw = fractional?.[1] ?? '';
  let length = raw.length;
  while (length > 0 && raw.charAt(length - 1) === '0') length -= 1;
  return { wholeSecondMs, fraction: raw.slice(0, length) };
}

// With insignificant trailing zeros removed, lexical order of the decimal
// digits agrees with numeric order, including when one is a prefix of another.
function compareFraction(a: ImportShiftInstant, b: ImportShiftInstant): number {
  return a.fraction < b.fraction ? -1 : a.fraction > b.fraction ? 1 : 0;
}

function compareInstant(a: ImportShiftInstant, b: ImportShiftInstant): number {
  return a.wholeSecondMs === b.wholeSecondMs ? compareFraction(a, b) : a.wholeSecondMs - b.wholeSecondMs;
}

export function isImportShiftWindow(start: ImportShiftInstant, end: ImportShiftInstant): boolean {
  const wholeDuration = end.wholeSecondMs - start.wholeSecondMs;
  const maxMs = 86_400_000;
  return compareInstant(end, start) > 0
    && (wholeDuration < maxMs || (wholeDuration === maxMs && compareFraction(end, start) <= 0));
}

/** Reject an invalid visible row rather than silently returning a partial or empty page. */
export function matchImportShifts(shifts: readonly ImportShift[], start: ImportShiftInstant, end: ImportShiftInstant): ImportShift[] | null {
  const matches: ImportShift[] = [];
  for (const shift of shifts) {
    const from = parseImportShiftInstant(shift.start_at);
    const to = parseImportShiftInstant(shift.end_at);
    if (!from || !to || compareInstant(to, from) <= 0) return null;
    if (shift.status !== 'cancelled' && compareInstant(from, end) < 0 && compareInstant(to, start) > 0) {
      matches.push({ id: shift.id, start_at: shift.start_at, end_at: shift.end_at, status: shift.status });
    }
  }
  return matches;
}

/** Explain only the already filtered page, without implying a match or permission. */
export function importShiftReadGuidance(count: number, hasMore: boolean, nextOffset: number | null): string {
  const result = count === 0 ? 'このページに照合候補はありません。'
    : count === 1 ? 'このページに照合候補が1件あります。' : 'このページに照合候補が複数あります。';
  const next = !hasMore ? '' : nextOffset === null
    ? '検索上限に達しました。期間を絞って検索し直してください。'
    : '続きのページがあります。';
  return result + next + '利用者と日時を原本で確認してください。候補の自動選択、記録への紐付け、送信権限の確認は行っていません。担当制のAI候補送信は現在利用できません。通常の記録画面で原本と対象を確認してください。';
}

export function japanBusinessDate(value: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value));
}


/** A link to the existing ordinary Web entry, never a submission or assignment proof.
 *  Only call for a returned candidate after the read RPC's organization/client binding checks.
 */
export function normalImportRecordUrl(appOrigin: string | undefined, clientId: string, shift: ImportShift): string | null {
  const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
  if (shift.status !== 'published' || !uuid.test(clientId) || !uuid.test(shift.id)) return null;
  try {
    const origin = new URL(appOrigin ?? '');
    if (origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) return null;
    const url = new URL('/app/record/' + clientId, origin);
    url.searchParams.set('shiftId', shift.id);
    return url.href;
  } catch { return null; }
}
