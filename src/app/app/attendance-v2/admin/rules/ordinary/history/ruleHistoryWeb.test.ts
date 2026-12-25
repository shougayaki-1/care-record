import {describe,it,expect,vi} from 'vitest';
import {parseHistoryQuery,readRuleHistoryScopes,readOrdinaryRuleHistoryEntry,readRuleHistoryList,readRuleHistoryVersion} from './ruleHistoryWeb';
import {pinWorkspace} from '../../../identity/additional/additionalIdentityWeb';
vi.mock('server-only',()=>({}));
const org='59000000-0000-4000-8000-000000000001',actor='59000000-0000-4000-8000-000000000002',session='59000000-0000-4000-8000-000000000003';
const w={organizationId:org,actorId:actor,sessionId:session};
const expiresAt='2999-01-01T00:00:00Z',sc={grantVersion:4,workerLabel:'合成職員',officeLabel:'合成事業所',from:'2026-07-01',until:'2026-09-01',expiresAt};
const q={grantVersion:4,from:'2026-07-01',until:'2026-08-01',asOf:null,after:null};
const make=()=>({permitted:vi.fn(()=>true),readWorkspace:vi.fn(async()=>w),scopes:vi.fn(async():Promise<unknown>=>({status:'ready',scopes:[sc],next:null})),
 versions:vi.fn(async():Promise<unknown>=>({status:'ready',state:'unconfigured',versions:[],next:null,expiresAt,workerLabel:sc.workerLabel,officeLabel:sc.officeLabel,scopeFrom:sc.from,scopeUntil:sc.until,asOf:null})),
 version:vi.fn(async():Promise<unknown>=>null)});
describe('dedicated rule history',()=>{
 it('scope proof uses actual canonical workspace and no guessed role',async()=>{const p=make();expect(await readOrdinaryRuleHistoryEntry(p)).toEqual({workspace:pinWorkspace(w),expiresAt:Date.parse(expiresAt)});p.scopes.mockResolvedValue(null);expect(await readRuleHistoryScopes(p)).toBeNull();});
 it('fails closed when role or session changes across native reads',async()=>{const p=make();p.scopes.mockImplementationOnce(async()=>{p.readWorkspace.mockResolvedValue({...w,sessionId:'59000000-0000-4000-8000-000000000004'});return {status:'ready',scopes:[sc],next:null};});expect(await readRuleHistoryScopes(p)).toBeNull();});
 it('scope cursor cannot point back to itself',async()=>{const p=make();expect(await readRuleHistoryScopes(p,4)).toBeNull();});
 it('unconfigured is actual native state, missing response is not unconfigured',async()=>{const p=make();expect((await readRuleHistoryList(p,q))?.data.state).toBe('unconfigured');p.versions.mockResolvedValue(null);expect(await readRuleHistoryList(p,q)).toBeNull();});
 it('past query is explicit JST, bad date/unsafe integer held',()=>{expect(parseHistoryQuery({grant:'4',from:q.from,until:q.until,asOf:'2020-01-01T10:00'})?.asOf).toBe('2020-01-01T10:00:00+09:00');expect(parseHistoryQuery({grant:'9007199254740992',from:q.from,until:q.until})).toBeNull();expect(parseHistoryQuery({grant:'4',from:'2026-02-31',until:q.until})).toBeNull();});
 it('direct old version does not infer reader from known id',async()=>{const p=make();expect(await readRuleHistoryVersion(p,4,11)).toBeNull();expect(p.version).toHaveBeenCalledWith(org,4,11);});
});
