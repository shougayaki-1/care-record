import {allocationValueDeadlineLive} from './allocationValueWeb';
import type { Metadata } from 'next';
import {notFound} from 'next/navigation';
import {allocationValuePolicyEnabled,allocationValueReader} from './allocationValuePorts';
import {AllocationValuePolicyList} from './AllocationValuePolicyScreen';
export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function AllocationValuePolicyPage({searchParams}:Readonly<{searchParams:Promise<{after?:string|string[]}>}>){
 if(!allocationValuePolicyEnabled())notFound();
 const after=(await searchParams).after;if(after!==undefined&&typeof after!=='string')notFound();
 const found=await allocationValueReader.readPolicyInbox(after??null);
 if(!found||!allocationValuePolicyEnabled()||!allocationValueDeadlineLive(found.deadline))notFound();
 return <AllocationValuePolicyList tasks={found.tasks} nextCursor={found.nextCursor}/>;
}
