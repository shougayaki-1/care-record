import type { Metadata } from 'next';
import { renderPayrollSetup } from './ordinaryPayrollSetupPorts';

export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function PayrollSetupPage({params}:Readonly<{params:Promise<{decisionId:string}>}>) {
  return renderPayrollSetup((await params).decisionId,'register');
}
