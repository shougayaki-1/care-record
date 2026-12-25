import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
import {payrollItemMasterEnabled,payrollItemMasterReader} from '../payrollItemMasterPorts';
import {PayrollItemMasterScreen,type PayrollItemMasterAction} from '../PayrollItemMasterScreen';

export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function PayrollItemMasterCasePage({params}:Readonly<{params:Promise<{caseId:string}>}>){
  if(!payrollItemMasterEnabled())notFound();
  const result=await payrollItemMasterReader.load((await params).caseId);
  if(!result||!payrollItemMasterEnabled())notFound();
  if(!result.view.canConfirm)return <PayrollItemMasterScreen view={result.view}/>;
  const pin=result.pin;
  const action:PayrollItemMasterAction=async form=>{
    'use server';
    return payrollItemMasterReader.submit(pin,form);
  };
  return <PayrollItemMasterScreen view={result.view} action={action}/>;
}
