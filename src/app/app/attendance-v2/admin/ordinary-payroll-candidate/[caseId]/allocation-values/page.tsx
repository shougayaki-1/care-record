import {allocationValueDeadlineLive} from '../../../allocation-value-policy/allocationValueWeb';
import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
import {allocationValueCandidateEnabled,allocationValueReader} from '../../../allocation-value-policy/allocationValuePorts';
import {AllocationValueClaimList} from '../../AllocationValueCandidateScreen';
export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function AllocationValueClaimsPage({params,searchParams}:Readonly<{params:Promise<{caseId:string}>;searchParams:Promise<{after?:string|string[]}>}>){
 if(!allocationValueCandidateEnabled())notFound();
 const {caseId}=await params;const {after}=await searchParams;if(after!==undefined&&typeof after!=='string')notFound();
 const found=await allocationValueReader.readClaims(caseId,after??null);
 if(!found||!allocationValueCandidateEnabled()||!allocationValueDeadlineLive(found.deadline))notFound();
 return <AllocationValueClaimList closeCaseId={caseId} periodFrom={found.periodFrom} periodUntil={found.periodUntil} tasks={found.tasks} nextCursor={found.nextCursor} currentCursor={after??null}/>;
}
