import { PayrollRegisterPage } from './PayrollRegisterPage';

export const dynamic = 'force-dynamic';
export const metadata = { title: '給与管理', robots: { index: false, follow: false }, referrer: 'no-referrer' } as const;

export default function Page() {
  return <PayrollRegisterPage />;
}
