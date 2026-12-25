import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
import {allocationValueCandidateEnabled,allocationValueReader} from '../../../../allocation-value-policy/allocationValuePorts';
import {AllocationValueLineScreen} from '../../../AllocationValueCandidateScreen';
export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function AllocationValueLinePage({params}:Readonly<{params:Promise<{caseId:string;claimId:string}>}>){
 if(!allocationValueCandidateEnabled())notFound();
 const {caseId,claimId}=await params;
 const found=await allocationValueReader.loadLine(caseId,claimId);
 if(!found||!allocationValueCandidateEnabled())notFound();
 return <AllocationValueLineScreen view={found}/>;
}
