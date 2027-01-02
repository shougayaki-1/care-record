import type { WorkDay } from './contract';

export function jstInput(value: string | number) {
  const utc = typeof value === 'number' ? value : Date.parse(value);
  return new Date(utc + 9 * 3600_000).toISOString().slice(0,19);
}
export const todayJst = () => jstInput(Date.now()).slice(0,10);
export const timestamp = (value: string) => jstInput(value).replace('T',' ');
export const dateShift = (date: string, days: number) =>
  new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0,10);
export const monthOf = (date: string) => date.slice(0,7);
export function monthRange(month: string, offset = 0) {
  const first = new Date(month + '-01T00:00:00Z');
  first.setUTCMonth(first.getUTCMonth() + offset);
  const start = first.toISOString().slice(0,10);
  first.setUTCMonth(first.getUTCMonth() + 1);
  return { start, end: first.toISOString().slice(0,10) };
}
export const weekLabels = ['日','月','火','水','木','金','土'];
export function shortDate(date: string) {
  return date.slice(5).replace('-','/') + '（' + weekLabels[new Date(date).getUTCDay()] + '）';
}
export function duration(seconds: number | null | undefined) {
  if (seconds == null) return '未確認';
  const n = Math.abs(seconds);
  const values = [Math.floor(n/3600), Math.floor(n/60)%60, n%60];
  const result = values.map((v,i) => v ? v+['時間','分','秒'][i] : '').join('');
  return (seconds < 0 ? '−' : '') + (result || '0分');
}
export function clock(second: number | null) {
  if (second == null || second < 0 || second > 86400) return '—';
  const hhmm = [Math.floor(second/3600), Math.floor(second/60)%60];
  if (second%60) hhmm.push(second%60);
  return hhmm.map(n => String(n).padStart(2,'0')).join(':');
}
export function clockSeconds(time: string) {
  if (time === '24:00' || time === '24:00:00') return 86400;
  if (!/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(time)) return NaN;
  const [h,m,s = 0] = time.split(':').map(Number);
  return h*3600 + m*60 + s;
}

export const holidayLabels = {
  designation:'日付ごとに指定',
  predesignated_substitute:'事前の振替休日',
  retroactive_rest:'勤務後の代休',
  restore:'振替・代休を取り消す',
};

const reasons: Record<string,string> = {
  holiday_pair:'対象の職員と元の法定休日、法定休日以外の振替先を確認してください。取消は登録した日付の組を指定します。',
  holiday_overlap:'対応する日の振替・代休を取り消してから変更してください。',
  holiday_plan:'振替先に勤務予定がありません。対象の職員と勤務予定を確認してください。',
  holiday_work:'元の休日に終了を確認できる実働が必要です。勤務内容を確認してください。',
  holiday_timing:'振替は両日より前、代休は勤務終了後であることを確認してください。',
  pending:'申請や原本の承認待ちです。未承認の内容を確認してください。',
  planned:'予定のみです。実績を確認してください。',
  unconfirmed:'実績を確認し、勤務がなかった場合は非勤務にしてください。',
  external:'他社勤務の通算について確認が必要です。申告内容と契約順を確認し、担当者に連絡してください。',
  external_conflict:'他社勤務と自事業所の時間の重複、契約順、所定内外の未確認項目を確認してください。',
  limit_scope:'シフトの確定を保留する場合は、時間外の上限か時間外・休日勤務の合算を設定してください。',
  limit_overlap:'同じ職員に期間が重なる勤務上限があります。訂正する場合は同じ期間を指定してください。',
  correction_changed:'調整対象の実績が変わりました。調整履歴を確認し、必要なら取り消して入力し直してください。',
  claim_conflict:'提供記録と登録した請求時間の照合が必要です。原本の承認担当者に確認してください。',
  interrupted_break:'内勤の休憩と別の勤務が重なっています。原本と補完を確認し、誤りのある記録を訂正してください。',
  source_conflict:'原本の日時や申告時間が一致しません。正しい休憩を指定するか、原本を差し戻して訂正してください。',
  duplicate:'すでに勤務として反映された時間です。追加できる区間がありません。',
  leave_coverage:'休暇の残数と単位、所定勤務の予定、休日設定、実績との重複を確認してください。',
  leave_overlap:'同じ時期に同名の休暇が登録済みです。付与期間を確認してください。',
  leave_conflict:'休暇と現在の勤務が一致しません。休日区分・予定・実績を確認し、必要なら休暇を取り消してください。',
  schedule_changed:'予定または休日区分が変わりました。現在の内容を確認し、申請をやり直してください。',
  nonwork_conflict:'非勤務や休暇と実績が重なります。勤務日と訂正履歴を確認してください。',
  employer_conflict:'通算する事業所の勤務や規則に確認が必要です。担当者に確認してください。',
  outside:'対象期間外です。入退職日や職員の設定を確認してください。',
  week_boundary:'週をまたぐ勤務をどちらの週に含めるかで時間外が変わるため、締めを保留しています。勤務の続き方と週の起算日を確認してください。',
  prior_week:'週の時間外計算に必要な前の勤務を確認してください。',
  prior_month:'月60時間超の計算に必要な前の勤務を確認してください。',
  continuation:'前日の勤務や原本が変わっています。継続している補完を確認し、承認待ちなら差戻し、確認済みなら取り消して入力し直してください。',
  continuation_choice:'前日の勤務に続く補完か、別の勤務かを選んでください。',
  rules:'この日の通常勤務の規則と法定休日を設定してください。',
  range:'期間は1日から62日以内で指定してください。',
  future:'勤務期間が終わってから操作してください。',
  state:'現在の申請状態では操作できません。最新の履歴を確認してください。',
  stopped:'勤怠・給与の利用が停止中です。既存の記録は引き続き確認できます。',
  interval:'開始と終了の順序や、休憩の重なりを確認してください。',
  reason:'訂正や差戻しの理由を入力してください。',
  punch:'打刻を確認してください。打刻がある日の非勤務確定には理由が必要です。',
};
export function workReason(value: string | null | undefined) {
  return (value && reasons[value]) || '該当する日の勤務と設定を確認してください。';
}
export function hasPendingApproval(day: WorkDay) {
  return day.reason === 'pending' || day.sources.some(s => s.state === 'pending') || day.pending.length > 0
    || day.history.some(event => event.active && event.state === 'pending');
}
// Today's unfinished work and an ordinary future plan are not daily tasks.
// Never use this presentation distinction for payroll or period closing.
export function workDayPresentation(day: WorkDay, today: string) {
  const pending = day.status !== 'excluded' && hasPendingApproval(day);
  const ordinary = day.status === 'held' && ['planned','unconfirmed'].includes(day.reason ?? '')
    && !pending && day.workedSeconds === null;
  const routine = ordinary && day.workDate >= today
    ? day.workDate === today ? 'today' : 'future' : null;
  const attention = day.status !== 'excluded' && (pending || day.status === 'held' && !routine);
  return {pending, routine, attention};
}

export function dayLabel(d: WorkDay, today?: string) {
  if (d.status === 'excluded') return '対象外';
  if (d.status === 'ready') {
    if (d.fullLeave) return '休暇';
    if (d.nonwork) return '非勤務';
    return '確認済み';
  }
  const presentation = today ? workDayPresentation(d,today) : null;
  if (presentation?.routine === 'today') return '今日・進行中';
  if (presentation?.routine === 'future') return d.plans.length || d.plannedSeconds ? '予定あり' : '予定なし';
  if (d.reason === 'pending' || presentation?.pending && ['planned','unconfirmed'].includes(d.reason ?? '')) return '承認待ち';
  if (d.reason === 'planned') return '予定のみ';
  if (d.reason === 'unconfirmed') return '未確認';
  return '要確認';
}
export function nonworkCandidate(day: WorkDay, today: string) {
  return day.workDate < today && day.status === 'held' && (day.reason === 'planned' || day.reason === 'unconfirmed')
    && day.pin && !day.nonwork;
}
