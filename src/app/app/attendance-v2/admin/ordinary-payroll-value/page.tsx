import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { payrollValueEvidenceEnabled,payrollValueReader } from './payrollValuePorts';
import { PayrollValueList } from './PayrollValueScreen';

export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function PayrollValuePage(){
  if(!payrollValueEvidenceEnabled())notFound();
  const found=await payrollValueReader.readInbox();
  if(!found||!payrollValueEvidenceEnabled())notFound();
  return <PayrollValueList tasks={found.tasks}/>;
}
