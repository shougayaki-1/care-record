import { z } from 'zod';
import type { CloseCaseView } from './closeCaseWeb';

export type CloseNavigationQuery = Readonly<{month?:string|string[];after?:string|string[];checkDay?:string|string[]}>;
type ReviewSummary = Readonly<{day:string;initial:number;correction:number;hasMore:boolean}>;
type CandidateReceipt = Readonly<{workspace:string;deadline:number;view:Readonly<{periodStart:string;periodEndExclusive:string}>}>;
const root='/app/attendance-v2/admin/closing';
const revisionPath=root+'/revisions';
const monthPattern=/^[1-9]\d{3}-(0[1-9]|1[0-2])$/;
const cursor=z.uuid();

/** Return parameters are navigation only. The destination independently
 * checks its authorized month and cursor. Never accept an arbitrary URL. */
export function closeReturnQuery(input:CloseNavigationQuery, expectedMonth:string|undefined){
  if(!expectedMonth||input.month!==expectedMonth||!monthPattern.test(expectedMonth))return '';
  const params=new URLSearchParams({month:expectedMonth});
  if(typeof input.after==='string'&&cursor.safeParse(input.after).success)params.set('after',input.after);
  return '?'+params.toString();
}
export function requestedMissingDay(view:CloseCaseView,query:CloseNavigationQuery){
  return view.status==='incomplete'&&typeof query.checkDay==='string'&&view.days.some(d=>d.day===query.checkDay&&d.state==='unconfirmed')
    ?query.checkDay:undefined;
}
export function candidateMonth(receipt:CandidateReceipt|null,workspace:string,now=Date.now()){
  return receipt?.workspace===workspace&&receipt.deadline>now&&receipt.view.periodStart.endsWith('-01')
    ?receipt.view.periodStart.slice(0,7):undefined;
}
export function closeNavigation(caseId:string,view:CloseCaseView,query:CloseNavigationQuery,workspace:string,
  time:CandidateReceipt|null,amount:CandidateReceipt|null,review:ReviewSummary|undefined,now=Date.now(),visitDay?:string){
  const timeMonth=view.status==='finalized'?candidateMonth(time,workspace,now):undefined;
  const amountMonth=view.status==='finalized'?candidateMonth(amount,workspace,now):undefined;
  const conflicting=timeMonth&&amountMonth&&(timeMonth!==amountMonth||time?.view.periodEndExclusive!==amount?.view.periodEndExclusive);
  const knownMonth='periodStart' in view?view.periodStart.slice(0,7):conflicting?undefined:(timeMonth??amountMonth);
  const context=closeReturnQuery(query,knownMonth);
  const detail=root+'/approved-month/'+caseId;
  const reviewDay=review?.day;
  const reviewQuery=reviewDay?new URLSearchParams({month:reviewDay.slice(0,7),workDate:reviewDay,closing:caseId}):undefined;
  const closingAfter=new URLSearchParams(context).get('after');
  if(closingAfter)reviewQuery?.set('closingAfter',closingAfter);
  const missingDay=requestedMissingDay(view,query);
  return {
    readbackHref:detail+context,
    listHref:revisionPath+(context||(knownMonth?'?month='+knownMonth:'')),
    dayReview: missingDay?{
      day:missingDay,
      summary:reviewDay===missingDay?review:undefined,
      href:reviewDay===missingDay&&reviewQuery?'/app/attendance-v2/initial-reviews/workbench?'+reviewQuery:undefined,
      visitHref:visitDay===missingDay?'/app/attendance-v2/admin/visit-duty?date='+missingDay:undefined,
    }:undefined,
    missingDayLinks: view.status==='incomplete'?Object.fromEntries(view.days.filter(d=>d.state==='unconfirmed').map(d=>{
      const params=new URLSearchParams(context.slice(1));params.set('checkDay',d.day);
      return [d.day,detail+'?'+params.toString()+'#closing-day-review'];
    })):undefined,
    timeHref:timeMonth&&!conflicting?'/app/attendance-v2/admin/ordinary-calculation/'+caseId:undefined,
    amountHref:amountMonth&&!conflicting?'/app/attendance-v2/admin/ordinary-payroll-candidate/'+caseId:undefined,
  };
}
export type CloseNavigation=ReturnType<typeof closeNavigation>;
