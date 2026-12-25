import { parsePendingSearch, pendingReviewPath } from './pendingReviewWeb';

type Query = NonNullable<ReturnType<typeof parsePendingSearch>>;
export type ReviewReturnParams = Readonly<{
  returnMonth?:string|string[];returnDay?:string|string[];returnAfter?:string|string[];
}>;

export function reviewReturnQuery(query:Query):string{
  const params=new URLSearchParams({returnMonth:query.month});
  if(query.workDate)params.set('returnDay',query.workDate);
  if(query.after)params.set('returnAfter',query.after);
  return '?'+params.toString();
}

/** Fixed internal navigation only. No submitted URL, role or record pin;
 * the destination independently re-evaluates the same current grant scope. */
export function reviewReturn(params:ReviewReturnParams|undefined,actualDay?:string,now=new Date()){
  if(!params?.returnMonth)return null;
  const query=parsePendingSearch({month:params.returnMonth,workDate:params.returnDay,after:params.returnAfter},now);
  if(!query||(actualDay!==undefined&&(!actualDay.startsWith(query.month+'-')||
    (query.workDate!==undefined&&actualDay!==query.workDate))))return null;
  const list=new URLSearchParams({month:query.month});
  if(query.workDate)list.set('workDate',query.workDate);
  if(query.after)list.set('after',query.after);
  return {href:pendingReviewPath+'?'+list.toString(),query:reviewReturnQuery(query)};
}
