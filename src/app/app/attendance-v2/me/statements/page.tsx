import { MyStatements } from './MyStatements';

export const dynamic = 'force-dynamic';
export const metadata = { title: '自分の給与明細', robots: { index: false, follow: false }, referrer: 'no-referrer' } as const;

export default async function OwnStatementPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { month } = await searchParams;
  return <MyStatements month={month} />;
}
