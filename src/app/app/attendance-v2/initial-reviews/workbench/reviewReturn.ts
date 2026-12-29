import { parsePendingSearch, pendingReviewPath } from './pendingReviewWeb';

type Query = NonNullable<ReturnType<typeof parsePendingSearch>>;
export type ReviewKind = 'initial' | 'correction';
export function isReviewKind(value: unknown): value is ReviewKind {
  return value === 'initial' || value === 'correction';
}

// `kind` is a display filter on the current page, never a new RPC selector.
export function reviewListHref(query: Query, kind?: ReviewKind,
  destination: 'list' | 'approval' | 'correction-approval' = 'list',
  closing?: { day: string; caseId: string; after?: string }) {
  const list = new URLSearchParams({ month: query.month });
  if (query.workDate) list.set('workDate', query.workDate);
  if (query.after) list.set('after', query.after);
  if (kind) list.set('kind', kind);
  if (closing && query.workDate === closing.day) {
    list.set('closing', closing.caseId);
    if (closing.after) list.set('closingAfter', closing.after);
  }
  return pendingReviewPath + (destination === 'list' ? '' : '/' + destination) + '?' + list.toString();
}

export type ReviewReturnParams = Readonly<{
  returnMonth?:string|string[];returnDay?:string|string[];returnAfter?:string|string[];returnKind?:string|string[];
}>;

export function reviewReturnQuery(query:Query, kind?:ReviewKind):string{
  const params=new URLSearchParams({returnMonth:query.month});
  if(query.workDate)params.set('returnDay',query.workDate);
  if(query.after)params.set('returnAfter',query.after);
  if(kind)params.set('returnKind',kind);
  return '?'+params.toString();
}

/** Fixed internal navigation only. No submitted URL, role or record pin;
 * the destination independently re-evaluates the same current grant scope. */
export function reviewReturn(params:ReviewReturnParams|undefined,actualDay?:string,now=new Date()){
  if(!params?.returnMonth)return null;
  const kind = params.returnKind;
  if (kind !== undefined && !isReviewKind(kind)) return null;
  const query=parsePendingSearch({month:params.returnMonth,workDate:params.returnDay,after:params.returnAfter},now);
  if(!query||(actualDay!==undefined&&(!actualDay.startsWith(query.month+'-')||
    (query.workDate!==undefined&&actualDay!==query.workDate))))return null;
  return {href:reviewListHref(query,kind),query:reviewReturnQuery(query,kind)};
}
