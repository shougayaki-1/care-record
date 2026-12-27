import { describe,expect,it } from 'vitest';
import { reviewReturn,reviewReturnQuery } from './reviewReturn';
const now=new Date('2026-07-01T00:00:00+09:00');
const after='31100000-0000-4000-8000-000000000001';
describe('safe review workbench return',()=>{
  it('preserves exact month, day, and current page independently of approval action',()=>{
    const query={month:'2026-06',workDate:'2026-06-30',after};
    expect(reviewReturnQuery(query)).toBe('?returnMonth=2026-06&returnDay=2026-06-30&returnAfter='+after);
    expect(reviewReturn({returnMonth:query.month,returnDay:query.workDate,returnAfter:after},query.workDate,now)).toEqual({
      href:'/app/attendance-v2/initial-reviews/workbench?month=2026-06&workDate=2026-06-30&after='+after,
      query:reviewReturnQuery(query),
    });
  });
  it('rejects mismatched source dates, malformed or external input and repeated values',()=>{
    for(const p of [{returnMonth:'https://example.com'},{returnMonth:['2026-06','2026-07']},
      {returnMonth:'2026-06',returnKind:'//example.com'},{returnMonth:'2026-06',returnKind:['initial','initial']},
      {returnMonth:'2026-05'},{returnMonth:'2026-06',returnDay:'2026-06-29'},
      {returnMonth:'2026-06',returnAfter:'//example.com'}])expect(reviewReturn(p,'2026-06-30',now)).toBeNull();
    expect(reviewReturn(undefined,'2026-06-30',now)).toBeNull();
  });
});
