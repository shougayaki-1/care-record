import { publishedComparison } from '../../publishedComparison';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' } as const;

export default async function Page({ params }: { params: Promise<{ decision: string }> }) {
  return publishedComparison((await params).decision, 'visit_comparison', '自分の訪問時間の照合',
    '事業所負担は確認済みの時間です。提供記録、請求、実働の原本は変更しません。', [
      ['提供時間', 'seconds'],
      ['承認済み請求時間', 'seconds'],
      ['確認済み事業所負担', 'seconds'],
      ['付随業務', 'seconds'],
      ['実働', 'seconds'],
    ], ([provided, billed, burden, ancillary, worked]) => provided === billed + burden && provided + ancillary === worked && worked > 0 && worked <= 86400);
}
