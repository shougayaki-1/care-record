import { notFound } from 'next/navigation';
import { PageBody, PageHeader, PageLayout } from '@/components/ui/Layout';
import { canReadGroupTotal, readGroupTotal } from './readGroupTotal';
import { GroupLookup } from './GroupLookup';

export const dynamic = 'force-dynamic';

async function lookup(release: string) {
  'use server';
  return readGroupTotal({ release, operation: 'web' }).catch(() => null);
}

export default async function GroupTotalPage() {
  if (!await canReadGroupTotal()) notFound();
  return <PageLayout><PageBody maxWidth={680}>
    <PageHeader title="労働時間の集計" description="指定された集計の確定実働だけを照会します。個人別の内訳や人数は表示しません。" />
    <GroupLookup lookup={lookup} />
  </PageBody></PageLayout>;
}
