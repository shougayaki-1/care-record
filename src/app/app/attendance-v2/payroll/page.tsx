import { PayrollRegisterPage } from './PayrollRegisterPage';

export const dynamic = 'force-dynamic';
export const metadata = { title: '給与管理', robots: { index: false, follow: false }, referrer: 'no-referrer' } as const;

export default async function Page({ searchParams }: { searchParams: Promise<{ month?: string; staff?: string }> }) {
  const { month, staff } = await searchParams;
  return <PayrollRegisterPage month={month} staff={staff} />;
}
