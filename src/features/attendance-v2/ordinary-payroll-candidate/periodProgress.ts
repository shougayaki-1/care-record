import { z } from 'zod';

const messages = {
  current: '集計の根拠は最新です。給与の確定状況は明細で確認できます。',
  'check-close': '実働を集計しました。対象月の勤怠締めを確認してください。',
  incomplete: '勤務・休暇の確認、予定または規程が不足しています。未確認の時間は未確定です。',
  allocation: '複数の勤務先にまたがる時間の配賦を確認してください。',
  pending: '初回集計または変更後の再集計を待っています。',
  retry: '集計を自動で再試行します。',
  reopen: '締め後に実績が変わりました。対象月の訂正と再締めが必要です。',
  difference: '確定後に根拠が変わりました。確定済みの明細を保持しています。差額を確認してください。',
};
const progress = z.strictObject({
  status: z.enum(['current', 'check-close', 'incomplete', 'allocation', 'pending', 'retry', 'reopen', 'difference']),
  updatedAt: z.iso.datetime({ offset: true }).nullable(),
});
const localTime = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
});

export function periodProgress(value: unknown, now: number) {
  const result = progress.safeParse(value);
  if (!result.success) return;
  const { status, updatedAt } = result.data;
  if (updatedAt === null && !['pending', 'retry', 'incomplete'].includes(status)) return;
  if (updatedAt && Date.parse(updatedAt) > now) return;
  const previous = updatedAt ? '　前回の集計 ' + localTime.format(Date.parse(updatedAt)) + '（日本時間）' : '';
  return messages[status] + previous;
}
