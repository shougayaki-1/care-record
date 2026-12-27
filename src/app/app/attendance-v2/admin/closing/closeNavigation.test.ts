import { describe,it,expect } from 'vitest';
import { closeNavigation, requestedMissingDay, closeReturnQuery } from './closeNavigation';
import type { CloseCaseView } from './closeCaseWeb';

const id='00000000-0000-4000-8000-000000000001',cursor='00000000-0000-4000-8000-000000000002';
const month='2026-06',day='2026-06-03',workspace='scope',now=100;
const incomplete:CloseCaseView={status:'incomplete',workerLabel:'合成職員',officeLabel:'合成事業所',expiresAt:'2099-07-01',
  periodStart:'2026-06-01',periodEndExclusive:'2026-07-01',missingDays:1,confirmedWorkedSeconds:null,
  canReauthenticateWithPassword:true,days:[{day,state:'unconfirmed',confirmedWorkedSeconds:null},{day:'2026-06-04',state:'work',confirmedWorkedSeconds:100}]};
const receipt={workspace,deadline:200,view:{periodStart:'2026-06-01',periodEndExclusive:'2026-07-01'}};
describe('closing navigation is a hint, not authority',()=>{
  it('preserves only the admitted month and validated cursor',()=>{
    expect(closeReturnQuery({month,after:cursor},month)).toBe('?month=2026-06&after='+cursor);
    expect(closeReturnQuery({month:'2026-05',after:cursor},month)).toBe('');
    expect(closeReturnQuery({month,after:'//example.com'},month)).toBe('?month=2026-06');
    expect(closeReturnQuery({month,after:cursor},undefined)).toBe('');
  });
  it('checks just an actual selected missing day and no confirmed, arbitrary or repeated day',()=>{
    expect(requestedMissingDay(incomplete,{checkDay:day})).toBe(day);
    for(const checkDay of ['2026-06-04','2026-07-01',[day,day]])expect(requestedMissingDay(incomplete,{checkDay})).toBeUndefined();
    const nav=closeNavigation(id,incomplete,{month,after:cursor,checkDay:day},workspace,null,null,undefined,now);
    expect(nav.dayReview).toEqual({day,href:undefined});
    expect(Object.keys(nav.missingDayLinks!)).toEqual([day]);
    expect(nav.missingDayLinks![day]).toContain('after='+cursor+'&checkDay='+day);
    expect(nav.listHref).toContain('after='+cursor);
    expect(closeNavigation(id,incomplete,{checkDay:day},workspace,null,null,{day,initial:1,correction:0,hasMore:false},now).dayReview?.href).toContain('month=2026-06&workDate='+day);
  });
  it('never offers candidates before current receipt of finalization, or from a different workspace or stale receipt',()=>{
    expect(closeNavigation(id,incomplete,{month},workspace,receipt,receipt,undefined,now).timeHref).toBeUndefined();
    const final:CloseCaseView={status:'finalized'};
    const nav=closeNavigation(id,final,{month,after:cursor},workspace,receipt,{...receipt,workspace:'other'},undefined,now);
    expect(nav.timeHref).toBe('/app/attendance-v2/admin/ordinary-calculation/'+id);
    expect(nav.amountHref).toBeUndefined();
    expect(nav.listHref).toContain('after='+cursor);
    const stale=closeNavigation(id,final,{month,after:cursor},workspace,{...receipt,deadline:now},null,undefined,now);
    expect(stale.timeHref).toBeUndefined();
    expect(stale.listHref).not.toContain('month=');
    expect(closeNavigation(id,final,{month},workspace,receipt,{...receipt,view:{...receipt.view,periodStart:'2026-05-01'}},undefined,now).timeHref).toBeUndefined();
  });
});
