import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { allocationClaimEnabled,allocationClaimReader } from '../allocationClaimPorts';
import { AllocationClaimScreen } from '../AllocationClaimScreen';

export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function AllocationClaimCasePage({params}:Readonly<{params:Promise<{caseId:string}>}>){
 if(!allocationClaimEnabled())notFound();
 const found=await allocationClaimReader.load((await params).caseId);
 if(!found||!allocationClaimEnabled())notFound();
 const pin=found.pin;
 if(!pin)return <AllocationClaimScreen key={randomUUID()} view={found.view}/>;
 async function act(form:FormData){
  'use server';
  if(!pin)return {status:'held' as const};
  return allocationClaimReader.submit(pin,form);
 }
 return <AllocationClaimScreen key={randomUUID()} view={found.view} action={act}/>;
}
