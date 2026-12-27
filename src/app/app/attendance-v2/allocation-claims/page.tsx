import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { allocationClaimEnabled,allocationClaimReader } from './allocationClaimPorts';
import { AllocationClaimList } from './AllocationClaimScreen';
import { allocationClaimCardForDisplay } from './allocationClaimWeb';

export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function AllocationClaimPage({searchParams}:Readonly<{searchParams:Promise<{after?:string|string[]}>}>){
 if(!allocationClaimEnabled())notFound();
 const after=(await searchParams).after;
 if(after!==undefined&&typeof after!=='string')notFound();
 const found=await allocationClaimReader.readInbox(after??null);
 if(!found||!allocationClaimEnabled())notFound();
 return <AllocationClaimList after={after} tasks={found.tasks.map(allocationClaimCardForDisplay)} nextCursor={found.nextCursor}/>;
}
