import type { Metadata } from 'next';
import {notFound} from 'next/navigation';
import {allocationValuePolicyEnabled,allocationValueReader} from '../allocationValuePorts';
import {AllocationValuePolicyScreen} from '../AllocationValuePolicyScreen';
export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function AllocationValuePolicyCase({params}:Readonly<{params:Promise<{caseId:string}>}>){
 if(!allocationValuePolicyEnabled())notFound();
 const found=await allocationValueReader.loadPolicy((await params).caseId);if(!found||!allocationValuePolicyEnabled())notFound();
 const pin=found.pin;
 if(!pin)return <AllocationValuePolicyScreen view={found.view}/>;
 async function act(form:FormData){'use server';if(!pin)return {status:'held' as const};return allocationValueReader.submitPolicy(pin,form);}
 return <AllocationValuePolicyScreen view={found.view} action={act}/>;
}
