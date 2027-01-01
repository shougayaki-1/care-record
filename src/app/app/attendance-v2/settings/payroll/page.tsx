import { PayrollSettingsPage } from './PayrollSettingsPage';

export const dynamic = 'force-dynamic';
export const metadata = { title: '給与設定', robots: { index: false, follow: false }, referrer: 'no-referrer' } as const;

export default async function Page({ searchParams }: {
  searchParams: Promise<{ month?: string; staff?: string; contract?: string }>;
}) {
  const { month, staff, contract } = await searchParams;
  return <PayrollSettingsPage month={month} staff={staff} contract={contract} />;
}
