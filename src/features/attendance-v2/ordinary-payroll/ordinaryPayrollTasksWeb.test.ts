import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only',()=>({}));
import { ordinaryPayrollTaskWeb } from './ordinaryPayrollTasksWeb';

const org='10000000-0000-4000-8000-000000000000', actor='20000000-0000-4000-8000-000000000000';
const caseId='30000000-0000-4000-8000-000000000000', period='2026-06-01';
const workspace={organizationId:org,actorId:actor,sessionId:'verified-session'};
const row={caseId,workerLabel:'合成職員',periodStart:period,stage:'issue',expiresAt:null};
function build(value:unknown={status:'ready',tasks:[row]}) {
  const p={enabled:vi.fn(()=>true),workspace:vi.fn(async()=>workspace),list:vi.fn(async()=>value)};
  return {p,web:ordinaryPayrollTaskWeb(p)};
}
describe('ordinary payroll task list - native scoped cards only',()=>{
  it('pins the same workspace, month and exact native result twice',async()=>{
    const {p,web}=build();
    expect(await web.read(period)).toEqual({periodStart:period,tasks:[row],workspace});
    expect(p.list.mock.calls).toEqual([[org,period],[org,period]]);
  });
  it('never calls native when the flag is off or month invalid',async()=>{
    const {p,web}=build();p.enabled.mockReturnValueOnce(false);
    expect(await web.read(period)).toBeNull();
    expect(await web.read('2026-06-15')).toBeNull();expect(p.list).not.toHaveBeenCalled();
  });
  it('denies a changed session or organization',async()=>{
    const {p,web}=build();p.workspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce({...workspace,sessionId:'new'});
    expect(await web.read(period)).toBeNull();expect(p.list).toHaveBeenCalledTimes(1);
  });
  it('denies changed native result at reread',async()=>{
    const {p,web}=build();p.list.mockResolvedValueOnce({status:'ready',tasks:[row]}).mockResolvedValueOnce({status:'denied'});
    expect(await web.read(period)).toBeNull();
  });
  it.each([
    {status:'ready',tasks:[{...row,grossYen:1234}]}, // no amounts
    {status:'ready',tasks:[{...row,periodStart:'2026-07-01'}]},
    {status:'ready',tasks:[row,row]},
    {status:'ready',tasks:Array(41).fill(row)},
    {status:'ready',tasks:[{...row,stage:'review',expiresAt:null}]},
    {status:'ready',tasks:[{...row,stage:'review',expiresAt:'2000-01-01T00:00:00+09:00'}]},
    {status:'ready',tasks:[{...row,stage:'issue',expiresAt:'2099-01-01T00:00:00+09:00'}]},
    {status:'ready',tasks:[{...row,workerLabel:'\u0000'}]},
    {status:'denied'},
  ])('holds malformed, expired, nonminimal or denied response',async value=>{
    const {web}=build(value);
    expect(await web.read(period)).toBeNull();
  });
  it('denies a workspace change during the last native result',async()=>{
    const {web,p}=build();
    p.workspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce(workspace).mockResolvedValueOnce({...workspace,sessionId:'switched-after-last-rpc'});
    expect(await web.read(period)).toBeNull();
    expect(p.list).toHaveBeenCalledTimes(2);
  });

});
