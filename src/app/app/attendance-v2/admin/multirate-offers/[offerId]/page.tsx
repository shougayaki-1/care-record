import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
import {multirate,multirateEnabled,multirateDeadlineLive} from '@/features/attendance-v2/multirate/multirateWeb';
import {MultirateScreen} from '../MultirateScreen';
export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function MultirateOfferPage({params}:Readonly<{params:Promise<{offerId:string}>}>){
 if(!multirateEnabled())notFound();const found=await multirate.offer((await params).offerId);
 if(!found||!multirateEnabled()||!multirateDeadlineLive(found.deadline))notFound();const pin=found.actionPin;
 async function act(form:FormData){'use server';return pin?multirate.submit(pin,form):{status:'held' as const};}
 return <MultirateScreen view={found.view} periodFrom={found.periodFrom} periodUntil={found.periodUntil} stage={found.stage} action={pin?act:undefined}/>;
}
