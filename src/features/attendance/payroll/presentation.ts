import type { KnownTerms, PayrollOutcome, Period, Row, Target } from './schema';

const money = new Intl.NumberFormat('ja-JP');
const dayInJapan = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' });
const timestamp = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'medium', timeStyle: 'short' });

export const yen = (value: number) => money.format(value) + '円';
export const difference = (value: number) => (value > 0 ? '+' : '') + yen(value);
export const timeLabel = (value: string) => timestamp.format(new Date(value));
export const validMonth = (value: string | undefined) => !!value && /^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/u.test(value);
export const currentMonth = () => dayInJapan.format(new Date()).slice(0, 7);

export function shiftDay(day: string, offset: number) {
  const date = new Date(day + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

export function approvedForMonth(entries: KnownTerms[] | undefined | null, month: string) {
  const matching = entries?.filter(t => shiftDay(t.until, -1).slice(0, 7) === month);
  return matching?.length === 1 && !matching[0].covered ? matching[0] : undefined;
}

export function dateRange(start: string, end: string) {
  return start + ' ～ ' + shiftDay(end, -1);
}

export function contractRange(row: Row) {
  if (!row.contractStart || !row.contractEnd
    || (row.contractStart === row.periodStart && row.contractEnd === row.periodEnd)) return '';
  return '契約の適用　' + dateRange(row.contractStart, row.contractEnd);
}

export const stateLabel: Record<Target['state'], string> = {
  held: '要確認', pending: '未計算', candidate: '確認待ち',
  reviewed: '確認済み', finalized: '確定・非公開', published: '本人公開済み',
};

export function periodOf(row: Row): Period | null {
  const { staffId, contractId, periodStart, periodEnd } = row;
  return contractId && periodStart && periodEnd ? { staffId, contractId, periodStart, periodEnd } : null;
}

export const rowKey = (row: Row) => [row.staffId, row.contractId, row.periodStart, row.periodEnd].join('/');

type Person = Pick<Row, 'name' | 'staffId'>;
export function personLabel(person: Person, roster: Person[]) {
  return roster.some(p => p.staffId !== person.staffId && p.name === person.name)
    ? person.name + '（' + person.staffId.slice(-8) + '）' : person.name;
}

const reasons: Record<string, string> = {
  paused: '利用停止中です。過去の明細は引き続き確認できます。',
  invalid: '期間と入力内容を確認してください。',
  terms: '期間未設定・未計算です。給与条件を設定してください。',
  employer: '雇用主または所属が未確認です。事業所の設定と名簿を確認してください。',
  allocation: '同じ雇用で重なる契約または算定元があります。所属と契約期間を確認してください。',
  excluded: '勤務または給与の対象から外れています。職員の対象設定を確認してください。',
  outside: '在籍期間と契約の適用日を確認してください。',
  partial: '途中入退職や月額の変更に適用する規則を確認してください。',
  period: '締日と短い月の扱いを確認してください。',
  transition: '締日の変更によって期間の重なりまたは空白があります。',
  gap: '期間中の給与条件に空白があります。適用期間と算定元を確認してください。',
  'fixed-period': '確定済みの給与期間と重なるため保存できません。適用開始日と締日・算定元を確認してください。',
  future: '締日の翌日から給与を確定できます。',
  unsealed: 'この期間の勤怠を締めてください。',
  attendance: '勤怠の確認または再締めが必要です。',
  week_boundary: '週をまたぐ勤務の扱いによって割増が変わります。勤怠管理で勤務の続き方と週の起算日を確認してください。',
  prior_week: '週の時間外判定に必要な直前の勤務を確認してください。',
  interrupted_break: '内勤の休憩と別の勤務が重なっています。勤怠管理で原本と補完を確認してください。',
  prior_month: '月60時間超の判定に必要な直前の勤務を確認してください。',
  continuation: '日をまたぐ勤務の開始日を確認してください。',
  rules: '適用中の勤務規則と休日を確認してください。',
  rate: '実績に該当する単価を確認してください。',
  premium: '実績に該当する割増率と割増基礎時給を確認してください。',
  leave: '有給休暇の給与への反映方法を確認してください。',
  rounding: '円未満の金額があります。最終額の端数規則を確認してください。',
  precision: '単価の桁数・金額・明細項目数を確認してください。',
  materials: '実績から算出できない項目を確認してください。',
  reconcile: '外部の確定結果と実績・計算額が一致しません。対象期間と根拠を確認してください。',
  recipient: '本人が閲覧できる状態ではありません。名簿の紐付け、契約期間、退職後の閲覧期限を確認してください。',
  stale: '根拠または状態が変わりました。最新の内容を確認してください。',
  review: '現在の計算結果を確認してから確定してください。',
  history: '確定履歴との照合ができません。明細と発行履歴を確認してください。',
  archive: '以前の確定履歴です。発行済みのCSVは再取得できます。',
  frequency: 'CSVの取得は1分間に3回までです。少し待ってからやり直してください。',
  failed: '再計算に失敗しました。処理状況を確認してください。',
};

export const heldMessage = (reason?: string | null) =>
  (reason && Object.hasOwn(reasons, reason) && reasons[reason]) || '計算の根拠と処理状況を確認してください。';

// Display-only guidance. A reason describes what needs attention, not a
// permission, a new workflow stage or evidence that an action is eligible.
export type PayrollResolution =
  | 'conditions' | 'employer' | 'employment' | 'work' | 'rules' | 'materials'
  | 'recalculate' | 'recipient' | 'wait' | 'reload' | 'history' | 'unknown';
const resolutions: Record<string, PayrollResolution> = {
  terms: 'conditions', allocation: 'conditions', partial: 'conditions',
  period: 'conditions', transition: 'conditions', gap: 'conditions',
  'fixed-period': 'conditions', rate: 'conditions', premium: 'conditions',
  leave: 'conditions', rounding: 'conditions', precision: 'conditions',
  employer: 'employer', excluded: 'employment', outside: 'employment',
  unsealed: 'work', attendance: 'work', week_boundary: 'work', prior_week: 'work',
  interrupted_break: 'work', prior_month: 'work', continuation: 'work',
  rules: 'rules', materials: 'materials', reconcile: 'materials',
  failed: 'recalculate', recipient: 'recipient',
  future: 'wait', paused: 'wait', frequency: 'wait',
  stale: 'reload', review: 'reload', invalid: 'reload',
  history: 'history', archive: 'history',
};
export function payrollResolution(reason?: string | null): PayrollResolution {
  return reason && Object.hasOwn(resolutions, reason) ? resolutions[reason] : 'unknown';
}

export type Notice = { severity: 'warning' | 'success' | 'info'; text: string };
export function resultNotice(result: PayrollOutcome, success: string): Notice {
  if (result.status === 'held') return { severity: 'warning', text: heldMessage(result.reason) };
  if (result.status === 'unchanged') return { severity: 'info', text: '同じ内容が記録済みです。最新の状態を確認しました。' };
  return { severity: 'success', text: success };
}

export const unknownNotice: Notice = {
  severity: 'warning', text: '操作の結果を確認できませんでした。履歴を再読し、反映されていない操作だけをやり直してください。',
};
