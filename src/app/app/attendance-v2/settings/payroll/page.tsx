import { PayrollSettingsPage } from './PayrollSettingsPage';

export const dynamic = 'force-dynamic';
export const metadata = { title: '給与設定', robots: { index: false, follow: false }, referrer: 'no-referrer' } as const;

export default async function Page({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { month, staff, contract } = await searchParams;
  // Duplicate explicit selectors are invalid, not permission to fall back.
  return <PayrollSettingsPage month={typeof month === 'string' ? month : undefined}
    staff={Array.isArray(staff) ? '' : staff} contract={Array.isArray(contract) ? '' : contract} />;
}
