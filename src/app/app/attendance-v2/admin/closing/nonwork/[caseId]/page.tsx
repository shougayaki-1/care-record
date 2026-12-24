import type { Metadata } from 'next';
import { renderCloseCase } from '../../closeCasesRoute';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function Page({ params }: Readonly<{ params: Promise<{ caseId: string }> }>) {
  return renderCloseCase('nonwork', (await params).caseId);
}
