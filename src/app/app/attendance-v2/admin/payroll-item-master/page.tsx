import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
import {payrollItemMasterEnabled,payrollItemMasterReader} from './payrollItemMasterPorts';
import {PayrollItemMasterList} from './PayrollItemMasterScreen';

export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function PayrollItemMasterPage(){
  if(!payrollItemMasterEnabled())notFound();
  const result=await payrollItemMasterReader.list();
  if(!result||!payrollItemMasterEnabled())notFound();
  return <PayrollItemMasterList tasks={result.tasks}/>;
}
