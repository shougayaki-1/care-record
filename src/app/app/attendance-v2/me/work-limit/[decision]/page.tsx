import { monthlyEvidence } from './basis';
import { publishedComparison } from '../../publishedComparison';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' } as const;

export default async function Page({ params }: { params: Promise<{ decision: string }> }) {
  const { decision } = await params;
  const basis = await monthlyEvidence(decision);
  return publishedComparison(decision, 'work_limit', '勤務目標のお知らせ',
    '実績と重なる予定を除いています。目標を超えても勤務実績の入力は続けられます。', [
      ['確認済みの実働', 'seconds'],
      ['残りの予定', 'seconds'],
      ['勤務見込み', 'seconds'],
      ['目標', 'seconds'],
      ['到達した通知基準', 'percent'],
    ], ([worked, plan, total, target, threshold]) => worked + plan === total && total <= 31 * 86400 && target > 0 && threshold > 0 && threshold <= 100 && BigInt(total) * BigInt(100) >= BigInt(target) * BigInt(threshold), () => basis);
}
