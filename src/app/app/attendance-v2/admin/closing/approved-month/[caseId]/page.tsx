import type { Metadata } from 'next';
import { renderCloseCase } from '../../closeCasesRoute';
import type { CloseNavigationQuery } from '../../closeNavigation';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function Page({ params,searchParams }: Readonly<{ params: Promise<{ caseId: string }>; searchParams?:Promise<CloseNavigationQuery> }>) {
  return renderCloseCase('month', (await params).caseId,await searchParams);
}
