import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
import {payrollSourceEnabled,payrollSourceReader} from '../payrollSourcePorts';
import {PayrollSourceScreen,type PayrollSourceAction} from '../PayrollSourceScreen';

export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function PayrollSourceCasePage({params}:Readonly<{params:Promise<{caseId:string}>}>){
  if(!payrollSourceEnabled())notFound();
  const result=await payrollSourceReader.load((await params).caseId);
  if(!result||!payrollSourceEnabled())notFound();
  if(!result.view.canConfirm)return <PayrollSourceScreen view={result.view}/>;
  const pin=result.pin;
  const action:PayrollSourceAction=async form=>{
    'use server';
    return payrollSourceReader.submit(pin,form);
  };
  return <PayrollSourceScreen view={result.view} action={action}/>;
}
