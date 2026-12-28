import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
import {multirate,multirateEnabled,multirateDeadlineLive} from '@/features/attendance-v2/multirate/multirateWeb';
import {MultirateScreen} from '../../../multirate-offers/MultirateScreen';
export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function MultirateCandidatePage({params}:Readonly<{params:Promise<{caseId:string}>}>){
 if(!multirateEnabled())notFound();const found=await multirate.candidate((await params).caseId);
 if(!found||!multirateEnabled()||!multirateDeadlineLive(found.deadline))notFound();
 return <MultirateScreen view={found.view} periodFrom={found.periodFrom} periodUntil={found.periodUntil} closeVersion={found.closeVersion} masterReference={found.masterReference} sourceReference={found.sourceReference}/>;
}
