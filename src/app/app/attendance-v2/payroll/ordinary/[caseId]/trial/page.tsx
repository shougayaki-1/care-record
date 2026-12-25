import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
import {ordinaryTrialHandler,ordinaryTrialPermitted} from './ordinaryTrialPorts';
import {OrdinaryPayrollTrialScreen} from './OrdinaryPayrollTrialScreen';
export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function OrdinaryPayrollTrialPage({params}:Readonly<{params:Promise<{caseId:string}>}>){
 if(!ordinaryTrialPermitted())notFound();
 const {caseId}=await params;
 const pin=await ordinaryTrialHandler.read(caseId);
 if(!pin||!ordinaryTrialPermitted())notFound();
 const compare=async(form:FormData)=>{
  'use server';
  return ordinaryTrialHandler.compare(pin,form);
 };
 return <OrdinaryPayrollTrialScreen context={pin.context} action={compare} back={'/app/attendance-v2/payroll/ordinary/'+encodeURIComponent(pin.context.caseId)}/>;
}
