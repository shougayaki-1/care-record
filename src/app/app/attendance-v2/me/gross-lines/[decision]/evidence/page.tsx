import { notFound } from 'next/navigation';
import { z } from 'zod';
import { InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
import { readEvidence } from '../../../evidence';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' } as const;
const schema = z.strictObject({
  close: z.number().int().positive(), rate: z.number().int().positive(),
  records: z.array(z.strictObject({ category: z.enum(['visit','night']), day: z.iso.date(), no: z.number().int().positive() })).max(2000),
});

export default async function Page({ params }: { params: Promise<{ decision: string }> }) {
  const data = await readEvidence((await params).decision, 'gross_lines', schema).catch(() => null);
  if (!data) notFound();
  const { close, rate, records } = data.evidence;
  const m = data.comparison.measures;
  if (m.length !== 13 || records.filter(x => x.category === 'visit').length !== m[2]
    || records.filter(x => x.category === 'night').length !== m[8]) notFound();
  return <PageLayout>
    <InnerPageHeader title="明細の出典" titleComponent="h1" />
    <PageBody maxWidth="sm"><SectionCard><Stack spacing={2}>
      <Typography>締め第{close}版・単価第{rate}版</Typography>
      <Typography>承認額　基本給 {m[0].toLocaleString('ja-JP')}円、資格手当 {m[1].toLocaleString('ja-JP')}円、交通費 {m[11].toLocaleString('ja-JP')}円</Typography>
      <Typography>時間外　{m[5]}秒 × {m[6]}円 ÷ 3,600 ＝ {m[7].toLocaleString('ja-JP')}円</Typography>
      {(['visit','night'] as const).map(kind => <Stack key={kind} spacing={1}>
        <Typography component="h2" variant="h6">{kind === 'visit' ? '訪問' : '夜勤'}の算定対象</Typography>
        {records.filter(x => x.category === kind).map(x =>
          <Typography key={x.no}>{x.day}　{kind === 'visit' ? '訪問' : '夜勤'} {x.no}　{kind === 'visit' ? m[3] : m[9]}円</Typography>)}
      </Stack>)}
    </Stack></SectionCard></PageBody>
  </PageLayout>;
}
