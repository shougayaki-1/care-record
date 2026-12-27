import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { allocationClaimEnabled,allocationClaimReader } from '../allocationClaimPorts';
import { AllocationClaimScreen } from '../AllocationClaimScreen';

export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function AllocationClaimCasePage({params,searchParams}:Readonly<{params:Promise<{caseId:string}>;searchParams?:Promise<{after?:string|string[]}>}>){
 if(!allocationClaimEnabled())notFound();
 const found=await allocationClaimReader.load((await params).caseId,(await searchParams)?.after);
 if(!found||!allocationClaimEnabled())notFound();
 const pin=found.pin;
 if(!pin)return <AllocationClaimScreen key={randomUUID()} returnAfter={found.returnAfter} view={found.view}/>;
 async function act(form:FormData){
  'use server';
  if(!pin)return {status:'held' as const};
  const result=await allocationClaimReader.submit(pin,form);
  if(result.status!=='confirmed'&&result.status!=='returned')return result;
  // A decision can remove both this case and its page from the reviewer's scope.
  // Never replace the recorded outcome with a failed navigation probe.
  const inbox=allocationClaimEnabled()
    ?await allocationClaimReader.readInbox(null,undefined,pin.workspace).catch(()=>null):null;
  return {...result,inboxAvailable:!!inbox&&inbox.workspace===pin.workspace&&allocationClaimEnabled()};
 }
 return <AllocationClaimScreen key={randomUUID()} returnAfter={found.returnAfter} view={found.view} action={act}/>;
}
