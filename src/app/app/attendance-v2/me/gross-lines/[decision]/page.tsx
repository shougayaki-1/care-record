import { publishedComparison } from '../../publishedComparison';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' } as const;

export default async function Page({ params }: { params: Promise<{ decision: string }> }) {
  return publishedComparison((await params).decision, 'gross_lines', '自分の支給明細（比較用）',
    '控除前の比較額です。支給の確定や振込には使用しません。', [
      ['基本給', 'yen'],
      ['資格手当', 'yen'],
      ['訪問回数', 'visits'],
      ['訪問手当', 'yen'],
      ['時間外勤務', 'seconds'],
      ['時間外手当', 'yen'],
      ['夜勤回数', 'shifts'],
      ['夜勤手当', 'yen'],
      ['交通費', 'yen'],
      ['支給合計', 'yen'],
    ], ([base, qualification, , visit, , overtime, , night, travel, total]) => base + qualification + visit + overtime + night + travel === total);
}
