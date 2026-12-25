import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ordinaryRuleEnabled,ordinaryRuleReader } from '../ordinaryRulePorts';
import { OrdinaryRuleScreen,type OrdinaryRuleAction } from '../OrdinaryRuleScreen';
export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};

export default async function OrdinaryRuleCasePage({params}:Readonly<{params:Promise<{caseId:string}>}>){
  if(!ordinaryRuleEnabled())notFound();
  const result=await ordinaryRuleReader.load((await params).caseId);
  if(!result||!ordinaryRuleEnabled())notFound();
  if(!result.view.canReauthenticateWithPassword)return <OrdinaryRuleScreen task={result.view}/>;
  const pin=result.pin;
  const action:OrdinaryRuleAction=async form=>{
    'use server';
    return ordinaryRuleReader.submit(pin,form);
  };
  return <OrdinaryRuleScreen task={result.view} action={action}/>;
}
