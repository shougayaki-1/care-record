import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ordinaryRuleEnabled,ordinaryRuleReader } from './ordinaryRulePorts';
import { parseOrdinaryRuleCursor } from './ordinaryRuleWeb';
import { OrdinaryRuleList } from './OrdinaryRuleScreen';
export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};

export default async function OrdinaryRulePage({searchParams}:Readonly<{searchParams:Promise<{after?:string|string[]}>}>){
  if(!ordinaryRuleEnabled())notFound();
  const after=parseOrdinaryRuleCursor((await searchParams).after);
  if(after===undefined||!ordinaryRuleEnabled())notFound();
  const result=await ordinaryRuleReader.list(after);
  if(!result||!ordinaryRuleEnabled())notFound();
  return <OrdinaryRuleList tasks={result.tasks} next={result.next} continued={after!==null}/>;
}
