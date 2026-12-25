import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
import {payrollSourceEnabled,payrollSourceReader} from './payrollSourcePorts';
import {PayrollSourceList} from './PayrollSourceScreen';

export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function PayrollSourcePage(){
  if(!payrollSourceEnabled())notFound();
  const result=await payrollSourceReader.list();
  if(!result||!payrollSourceEnabled())notFound();
  return <PayrollSourceList tasks={result.tasks}/>;
}
