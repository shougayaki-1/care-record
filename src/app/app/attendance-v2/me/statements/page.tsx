import { notFound } from 'next/navigation';
import { OwnStatementView } from './OwnStatementView';
import { ownStatement, selfStatementEnabled } from './ownStatement';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' } as const;

export default async function OwnStatementPage({ searchParams }: {
  searchParams: Promise<{ month?: string | string[] }>;
}) {
  if (!selfStatementEnabled()) notFound();
  const { month } = await searchParams;
  if (month !== undefined && (typeof month !== 'string' || !/^\d{4}-\d{2}$/u.test(month))) notFound();
  const detail = await ownStatement(month);
  if (!detail || !selfStatementEnabled()) notFound();
  return <OwnStatementView detail={detail} />;
}
