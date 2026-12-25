import { describe,expect,it } from 'vitest';
import { checkExternalWorkIntervals,externalWorkProjection,prepareExternalWorkInput,formatExternalWorkClock } from './externalWorkModel';
const interval={from:'09:00:01',until:'10:00',contractOrder:'earlier',scheduledStatus:'scheduled'};
const cmd={requestId:'57200000-0000-4000-8000-000000000001',kind:'intervals',attest:true,reason:'initial',intervals:[interval]};
describe('external work minimum declaration',()=>{
 it('keeps seconds and terminal midnight without rounding',()=>{
  const r=prepareExternalWorkInput({...cmd,intervals:[{...interval,from:'23:59:57',until:'24:00'}]});
  expect(r?.intervals).toEqual([{startSecond:86397,endSecond:86400,contractOrder:'earlier',scheduledStatus:'scheduled'}]);
  expect(formatExternalWorkClock(86397)).toBe('23:59:57');
  expect(formatExternalWorkClock(86400)).toBe('24:00');
 });
 it('holds rather than silently discarding overlap and unknown contract details',()=>{
  const r=prepareExternalWorkInput({...cmd,intervals:[{...interval,from:'09:30',until:'11:00',contractOrder:'unknown'},interval]});
  expect(r?.intervals).toHaveLength(2);
  expect(checkExternalWorkIntervals('intervals',r?.intervals)).toMatchObject({overlap:true,unknown:true,complete:false});
 });
 it('does not conflate explicit empty with missing data',()=>{
  expect(prepareExternalWorkInput({...cmd,intervals:[]})).toBeNull();
  expect(prepareExternalWorkInput({...cmd,kind:'no-external-work',intervals:[]})).not.toBeNull();
  expect(prepareExternalWorkInput({...cmd,kind:'no-external-work'})).toBeNull();
 });
 it('rejects direct external employer / compensation / tenant metadata and false attestation',()=>{
  expect(prepareExternalWorkInput({...cmd,intervals:[{...interval,employerName:'outside'}]})).toBeNull();
  expect(prepareExternalWorkInput({...cmd,workplaceId:'other'})).toBeNull();
  expect(prepareExternalWorkInput({...cmd,attest:false})).toBeNull();
  expect(prepareExternalWorkInput({...cmd,intervals:[{...interval,from:'24:00'}]})).toBeNull();
 });
 it('confirmed projection must be complete and no arbitrary extra payload',()=>{
  const r=prepareExternalWorkInput(cmd)!;
  const d={id:cmd.requestId,kind:'intervals',status:'confirmed',intervals:r.intervals,reason:null};
  expect(externalWorkProjection.safeParse(d).success).toBe(true);
  expect(externalWorkProjection.safeParse({...d,actorId:cmd.requestId}).success).toBe(false);
  expect(externalWorkProjection.safeParse({...d,intervals:[...r.intervals,...r.intervals]}).success).toBe(false);
 });
});
