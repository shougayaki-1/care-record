import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
import {multirate,multirateEnabled,multirateDeadlineLive} from '@/features/attendance-v2/multirate/multirateWeb';
import {currentVisitReview,visitReviewQuery} from '@/features/attendance-v2/multirate/visitReview';
import {allocationValueCandidateEnabled,allocationValueReader} from '../../../allocation-value-policy/allocationValuePorts';
import {ALLOCATION_VALUE_CLAIMS_PATH} from '../../../allocation-value-policy/allocationValueWeb';
import {MultirateScreen} from '../../../multirate-offers/MultirateScreen';
export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function MultirateCandidatePage({params,searchParams}:Readonly<{
 params:Promise<{caseId:string}>;searchParams?:Promise<{coverage?:string|string[];after?:string|string[];visit?:string|string[]}>;
}>){
 if(!multirateEnabled())notFound();
 const {caseId}=await params;
 const query=visitReviewQuery.safeParse((await searchParams)??{});
 if(!query.success||!multirateEnabled())notFound();
 const visits=allocationValueCandidateEnabled()
  ?{query:query.data,enabled:allocationValueCandidateEnabled,reader:allocationValueReader}:undefined;
 const found=await multirate.candidate(caseId,visits);
 if(!found||!multirateEnabled()||!multirateDeadlineLive(found.deadline))notFound();
 const review=allocationValueCandidateEnabled()?currentVisitReview(found.visitReview):null;
 const requested=Boolean(visits&&allocationValueCandidateEnabled()&&(query.data.after||query.data.visit||query.data.coverage));
 const month=review&&found.monthly&&multirateDeadlineLive(found.monthly.deadline)?found.monthly.totals:null;
 return <MultirateScreen view={found.view} periodFrom={found.periodFrom} periodUntil={found.periodUntil}
  closeVersion={found.closeVersion} masterReference={found.masterReference} sourceReference={found.sourceReference}
  visits={review||requested?{casePath:ALLOCATION_VALUE_CLAIMS_PATH+'/'+caseId,review,selected:!!query.data.visit,
   monthly:query.data.coverage?month:undefined}:undefined}/>;
}
