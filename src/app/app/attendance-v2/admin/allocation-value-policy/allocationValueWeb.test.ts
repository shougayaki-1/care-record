import {describe,expect,it,vi} from 'vitest';
import {allocationValueWeb,exactAllocationValueAmount,type AllocationValuePorts} from './allocationValueWeb';
const ids=(n:number)=>'46000000-0000-4000-8000-'+String(n).padStart(12,'0');
const workspace={organizationId:ids(1),actorId:ids(2),sessionId:ids(3)};
const caseId=ids(4),actionId=ids(5),closeCaseId=ids(6),claimId=ids(7);
const token='a'.repeat(43),expiresAt='9999-01-01T00:00:00Z';
const shape={kind:'expense' as const,unit:'distance' as const,method:'per-unit' as const,basisTreatment:'not-applicable' as const};
const card={...shape,caseId,stage:'propose',workerLabel:'合成担当',periodFrom:'2026-09-01',periodUntil:'2026-10-01',
 itemLabel:'確認済み合成交通費',replacesPrior:false,expiresAt};
const detail={...card,status:'ready',unitYen:'20.2500',actionId,canReauthenticateWithPassword:true};
const lineBase={closeCaseId,claimId,workDate:'2026-09-15',periodFrom:'2026-09-01',periodUntil:'2026-10-01',
 itemLabel:'合成交通費',kind:'expense',unit:'distance',expiresAt,formalPayroll:false,wholeMonthTotalReady:false};
const line={...lineBase,...shape,status:'ready',operand:'10.2000',unitYen:'20.2500',linePin:'a'.repeat(64)};
function make(){
 return {
  policyPermitted:vi.fn(()=>true),candidatePermitted:vi.fn(()=>true),workspace:vi.fn<()=>Promise<unknown>>().mockResolvedValue(workspace),
  listPolicy:vi.fn<AllocationValuePorts['listPolicy']>().mockResolvedValue({status:'ready',tasks:[card],nextCursor:null}),
  readPolicy:vi.fn<AllocationValuePorts['readPolicy']>().mockResolvedValue(detail),
  reauth:vi.fn<AllocationValuePorts['reauth']>().mockResolvedValue({token}),
  actPolicy:vi.fn<AllocationValuePorts['actPolicy']>().mockResolvedValue({status:'proposed'}),
  listClaims:vi.fn<AllocationValuePorts['listClaims']>().mockResolvedValue({status:'ready',closeCaseId,periodFrom:'2026-09-01',periodUntil:'2026-10-01',expiresAt,
    tasks:[{claimId,workDate:'2026-09-15',itemLabel:'合成交通費',kind:'expense',unit:'distance',expiresAt}],nextCursor:null}),
  readLine:vi.fn<AllocationValuePorts['readLine']>().mockResolvedValue(line),
 } satisfies AllocationValuePorts;
}
function form(receipt=caseId){const f=new FormData();f.set('sourceReceipt',receipt);f.set('password','synthetic-password');return f;}
describe('independently attested allocation valuation (synthetic ports only)',()=>{
 it('computes exact individual rational yen without rounding or aggregate',()=>{
  expect(exactAllocationValueAmount({...shape,operand:'10.2000',unitYen:'20.2500'})).toEqual({numeratorYen:'4131',denominator:'20'});
  expect(exactAllocationValueAmount({...shape,operand:'0.000000',unitYen:'1.000000'})).toEqual({numeratorYen:'0',denominator:'1'});
  expect(exactAllocationValueAmount({...shape,operand:'10.000001',unitYen:'2.500000'})).toEqual({numeratorYen:'10000001',denominator:'400000'});
  expect(exactAllocationValueAmount({kind:'expense',unit:'actual-cost',method:'actual-cost-in-full',basisTreatment:'not-applicable',operand:'500.000100',unitYen:null}))
   .toEqual({numeratorYen:'5000001',denominator:'10000'});
  expect(exactAllocationValueAmount({kind:'allowance',unit:'visit',method:'per-unit',basisTreatment:'include',operand:'1',unitYen:'300'})).toEqual({numeratorYen:'300',denominator:'1'});
  expect(exactAllocationValueAmount({...shape,operand:'10',unitYen:'1000000.000001'})).toBeNull();
  expect(exactAllocationValueAmount({...shape,operand:'10.0000001',unitYen:'20'})).toBeNull();
  expect(exactAllocationValueAmount({kind:'allowance',unit:'distance',method:'per-unit',basisTreatment:'not-applicable',operand:'1',unitYen:'300'})).toBeNull();
  expect(exactAllocationValueAmount({kind:'expense',unit:'actual-cost',method:'actual-cost-in-full',basisTreatment:'not-applicable',operand:'500',unitYen:'1'})).toBeNull();
 });
 it('no source or salary probe when independent feature switches are OFF',async()=>{
  const p=make();p.policyPermitted.mockReturnValue(false);p.candidatePermitted.mockReturnValue(false);const w=allocationValueWeb(p);
  expect(await w.readPolicyInbox()).toBeNull();expect(await w.loadPolicy(caseId)).toBeNull();expect(await w.readClaims(closeCaseId)).toBeNull();expect(await w.loadLine(closeCaseId,claimId)).toBeNull();
  expect(p.workspace).not.toHaveBeenCalled();expect(p.listPolicy).not.toHaveBeenCalled();expect(p.readLine).not.toHaveBeenCalled();
 });
 it('does not expose unit price, raw claim amount, action id, deadline, or internal token in policy inbox',async()=>{
  const p=make(),w=allocationValueWeb(p),v=await w.readPolicyInbox();
  expect(v?.tasks[0]).not.toHaveProperty('unitYen');expect(v?.tasks[0]).not.toHaveProperty('expiresAt');expect(v?.tasks[0]).not.toHaveProperty('actionId');
  const d=await w.loadPolicy(caseId);expect(d?.view.unitYen).toBe('20.2500');expect(d?.view).not.toHaveProperty('actionId');expect(d?.view).not.toHaveProperty('expiresAt');
  p.readPolicy.mockResolvedValue({...detail,rawClaimOperand:'separate'});expect(await w.loadPolicy(caseId)).toBeNull();
 });
 it('requires exact protected rate receipt, independent action pin, and reauth before dispatch',async()=>{
  const p=make(),w=allocationValueWeb(p),v=await w.loadPolicy(caseId),pin=v!.pin!;
  expect(await w.submitPolicy(pin,form(ids(9)))).toEqual({status:'held'});expect(p.reauth).not.toHaveBeenCalled();
  const duplicate=form();duplicate.append('sourceReceipt',caseId);expect(await w.submitPolicy(pin,duplicate)).toEqual({status:'held'});
  expect(await w.submitPolicy(pin,form())).toEqual({status:'proposed'});
  expect(p.actPolicy).toHaveBeenCalledExactlyOnceWith({organizationId:workspace.organizationId,caseId,stage:'propose',actionId,token});
  p.readPolicy.mockResolvedValue({...detail,stage:'confirm'});p.actPolicy.mockResolvedValue({status:'confirmed'});
  const second=(await w.loadPolicy(caseId))!.pin!;
  expect(await w.submitPolicy(second,form())).toEqual({status:'confirmed'});
  expect(p.actPolicy).toHaveBeenLastCalledWith({organizationId:workspace.organizationId,caseId,stage:'confirm',actionId,token});
 });
 it('rechecks protected value policy and workspace after proof; unknown never yields a fabricated success',async()=>{
  const p=make(),w=allocationValueWeb(p),pin=(await w.loadPolicy(caseId))!.pin!;
  p.reauth.mockImplementationOnce(async()=>{p.readPolicy.mockResolvedValueOnce({...detail,unitYen:'100'});return {token};});
  expect(await w.submitPolicy(pin,form())).toEqual({status:'held'});expect(p.actPolicy).not.toHaveBeenCalled();
  p.actPolicy.mockRejectedValueOnce(Error('synthetic transport unknown'));
  expect(await w.submitPolicy(pin,form())).toEqual({status:'unknown'});expect(p.actPolicy).toHaveBeenCalledTimes(1);
 });
 it('candidate list/detail is independent and strips expiry and source pin; rejects stale/wrong case',async()=>{
  const p=make(),w=allocationValueWeb(p);
  const cards=await w.readClaims(closeCaseId);expect(cards?.tasks[0]).not.toHaveProperty('expiresAt');expect(cards?.tasks[0]).not.toHaveProperty('operand');
  expect(p.listClaims).toHaveBeenCalledTimes(2);expect(p.listPolicy).not.toHaveBeenCalled();
  const value=await w.loadLine(closeCaseId,claimId);expect(value).toMatchObject({status:'ready',formalPayroll:false,wholeMonthTotalReady:false,amount:{numeratorYen:'4131',denominator:'20'}});
  expect(value).not.toHaveProperty('linePin');expect(value).not.toHaveProperty('expiresAt');
  p.readLine.mockResolvedValueOnce(line).mockResolvedValueOnce({...line,linePin:'b'.repeat(64)});expect(await w.loadLine(closeCaseId,claimId)).toBeNull();
  p.readLine.mockResolvedValue({...line,claimId:ids(8)});expect(await w.loadLine(closeCaseId,claimId)).toBeNull();
 });
 it('accepts cursor only after a current same-case page includes the identical claim',async()=>{
  const p=make(),w=allocationValueWeb(p),after=ids(5);
  const result=await w.loadLineWithReturn(closeCaseId,claimId,after);
  expect(result?.returnAfter).toBe(after);
  expect(result?.view).toMatchObject({amount:{numeratorYen:'4131',denominator:'20'}});
  expect(result?.view).not.toHaveProperty('linePin');
  expect(p.listClaims).toHaveBeenCalledTimes(2);
  expect(p.listClaims).toHaveBeenCalledWith(workspace.organizationId,closeCaseId,after);
  expect(p.readLine).toHaveBeenCalledTimes(2);
  expect(result).not.toHaveProperty('workspace');
 });
 it('invalid, stale, different-case or different-page hints fall back without changing the line',async()=>{
  const p=make(),w=allocationValueWeb(p),after=ids(5);
  const valid=await p.listClaims(workspace.organizationId,closeCaseId,after) as Record<string,unknown>;
  p.listClaims.mockClear();
  for(const hint of [undefined,'//evil.invalid',[after],claimId,ids(8),after.toUpperCase().replace('4600','ABCD')]){
   const found=await w.loadLineWithReturn(closeCaseId,claimId,hint);
   // Uppercase/non-canonical hints must never survive.
   expect(found?.returnAfter).toBeNull();
  }
  expect(p.listClaims).not.toHaveBeenCalled();
  for(const invalid of [null,{...valid,closeCaseId:ids(8)},{...valid,expiresAt:'2020-01-01T00:00:00Z'},
    {...valid,tasks:[{claimId:ids(9),workDate:'2026-09-15',itemLabel:'合成交通費',kind:'expense',unit:'distance',expiresAt}]}]){
   p.listClaims.mockResolvedValue(invalid);
   expect(await w.loadLineWithReturn(closeCaseId,claimId,after)).toMatchObject({returnAfter:null,view:{status:'ready',amount:{numeratorYen:'4131',denominator:'20'}}});
  }
 });
 it('does not attach return proof or reveal line after workspace or version changes during the extra read',async()=>{
  const p=make(),w=allocationValueWeb(p),after=ids(5);
  p.listClaims.mockImplementationOnce(async()=>{p.workspace.mockResolvedValue({...workspace,sessionId:ids(9)});return null;});
  expect(await w.loadLineWithReturn(closeCaseId,claimId,after)).toBeNull();
  const p2=make(),w2=allocationValueWeb(p2);
  p2.readLine.mockResolvedValueOnce(line).mockResolvedValueOnce({...line,linePin:'b'.repeat(64)});
  expect(await w2.loadLineWithReturn(closeCaseId,claimId,after)).toBeNull();
 });
 it('blocks A→B→A before the return probe without querying an original case under B',async()=>{
  const p=make(),w=allocationValueWeb(p),after=ids(5);
  p.workspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce(workspace)
   .mockResolvedValueOnce({...workspace,organizationId:ids(9)}).mockResolvedValue(workspace);
  expect(await w.loadLineWithReturn(closeCaseId,claimId,after)).toBeNull();
  expect(p.listClaims).not.toHaveBeenCalled();
  expect(p.readLine).toHaveBeenCalledTimes(1);
 });
 it('latches an observed A→B→A drift even when a native return-page read denies',async()=>{
  const p=make(),w=allocationValueWeb(p),after=ids(5);
  p.workspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce(workspace).mockResolvedValueOnce(workspace)
   .mockResolvedValueOnce({...workspace,actorId:ids(9)}).mockResolvedValue(workspace);
  p.listClaims.mockResolvedValue(null);
  expect(await w.loadLineWithReturn(closeCaseId,claimId,after)).toBeNull();
  expect(p.listClaims).toHaveBeenCalledExactlyOnceWith(workspace.organizationId,closeCaseId,after);
  expect(p.readLine).toHaveBeenCalledTimes(1);
 });
 it('does not keep a line when permission is lost during the return probe',async()=>{
  const p=make(),w=allocationValueWeb(p),after=ids(5);
  p.listClaims.mockImplementationOnce(async()=>{p.candidatePermitted.mockReturnValue(false);return null;});
  expect(await w.loadLineWithReturn(closeCaseId,claimId,after)).toBeNull();
  expect(p.readLine).toHaveBeenCalledTimes(1);
 });
 it('explicit HOLD never emits raw unit amount, formal, aggregate, or invented 0',async()=>{
  const p=make(),w=allocationValueWeb(p);
  p.readLine.mockResolvedValue({...lineBase,status:'held',reason:'policy'});
  expect(await w.loadLine(closeCaseId,claimId)).toMatchObject({status:'held',reason:'policy'});
  p.readLine.mockResolvedValue({...lineBase,status:'held',reason:'policy',operand:'0'});
  expect(await w.loadLine(closeCaseId,claimId)).toBeNull();
  p.readLine.mockResolvedValue({...line,formalPayroll:true});expect(await w.loadLine(closeCaseId,claimId)).toBeNull();
  p.readLine.mockResolvedValue({...line,wholeMonthTotalReady:true});expect(await w.loadLine(closeCaseId,claimId)).toBeNull();
  p.readLine.mockResolvedValue({...line,unitYen:'0'});expect(await w.loadLine(closeCaseId,claimId)).toMatchObject({amount:{numeratorYen:'0',denominator:'1'}});
 });
});
