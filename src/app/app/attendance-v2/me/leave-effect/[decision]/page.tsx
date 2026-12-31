import { leaveEvidence } from './basis';
import { publishedComparison } from '../../publishedComparison';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' } as const;

export default async function Page({ params }: { params: Promise<{ decision: string }> }) {
  const { decision } = await params;
  const basis = await leaveEvidence(decision);
  return publishedComparison(decision, 'leave_effect', '全日休暇の反映候補',
    '承認日の予定と給与の比較用です。実際の支給額は確定していません。', [
      ['休暇残数', 'half-days'],
      ['実働', 'seconds'],
      ['休暇で充てる予定時間', 'seconds'],
      ['給与の対象時間', 'seconds'],
    ], ([, worked, planned, paid]) => worked === 0 && planned > 0 && planned <= 86400 && paid <= 86400, () => basis);
}
