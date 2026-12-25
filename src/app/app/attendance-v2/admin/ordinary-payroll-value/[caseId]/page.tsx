import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { payrollValueEvidenceEnabled,payrollValueReader } from '../payrollValuePorts';
import { PayrollValueScreen } from '../PayrollValueScreen';

export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function PayrollValueCasePage({params}:Readonly<{params:Promise<{caseId:string}>}>){
  if(!payrollValueEvidenceEnabled())notFound();
  const found=await payrollValueReader.load((await params).caseId);
  if(!found||!payrollValueEvidenceEnabled())notFound();
  const pin=found.pin;
  if(!pin)return <PayrollValueScreen view={found.view}/>;
  async function act(form:FormData){
    'use server';
    if(!pin)return {status:'held' as const};
    return payrollValueReader.submit(pin,form);
  }
  return <PayrollValueScreen view={found.view} action={act}/>;
}
