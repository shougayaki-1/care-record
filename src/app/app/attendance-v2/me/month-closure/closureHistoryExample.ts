// A display-only, fictional trace. No actual snapshot IDs, dates, staff, money,
// claim data or decision inputs enter it. Each step is an independent snapshot.
export const exampleMonth = '2028年4月';
export const firstClosed = { label: '初回の締め（第1版）', seconds: 28_800 } as const;
const laterClosed = { label: '再締め（第2版）', seconds: 30_600 } as const;
export const closureHistory = [
  { id: 'initial', label: '初回の締め', current: firstClosed, previous: null,
    comparedSeconds: null, status: '現在の締めを確認済み', change: '訂正前の勤務です。' },
  { id: 'corrected', label: '訂正承認後・照合待ち', current: null, previous: firstClosed,
    comparedSeconds: 30_600, status: '現在の締めは未確認', change: '訂正後の実働と締め記録はまだ照合していません。' },
  { id: 'reopened', label: '締め解除後', current: null, previous: firstClosed,
    comparedSeconds: 30_600, status: '再締め待ち', change: '旧版は残っています。訂正後の実働は、まだ再締めされていません。' },
  { id: 'unverified', label: '訂正後の実働を確認できない', current: null, previous: firstClosed,
    comparedSeconds: null, status: '現在の実働・締めともに未確認', change: '旧版は残っています。最新実働や差分は未確認のままです。' },
  { id: 'reclosed', label: '再締め完了', current: laterClosed, previous: firstClosed,
    comparedSeconds: 30_600, status: '現在の締めを確認済み', change: '第2版は別の締め記録です。第1版は過去の履歴です。' },
] as const;
export type ClosureHistoryId = typeof closureHistory[number]['id'];

export function closureHistoryExample(id: ClosureHistoryId) {
  const example = closureHistory.find(row => row.id === id) ?? closureHistory[0];
  // This subtraction is purely a difference of two explicitly supplied fictional
  // quantities, not a payment calculation or a decision to reopen or reseal.
  const differenceSeconds = example.previous !== null && example.comparedSeconds !== null
    ? example.comparedSeconds - example.previous.seconds : null;
  return { ...example, differenceSeconds };
}
