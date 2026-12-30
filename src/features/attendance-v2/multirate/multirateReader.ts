import {createHash} from 'node:crypto';
import {z} from 'zod';
import {pinWorkspace,workspaceSchema} from '@/app/app/attendance-v2/admin/identity/additional/additionalIdentityWeb';
import type {ClaimScopeGuard} from '@/app/app/attendance-v2/admin/allocation-value-policy/allocationValueWeb';
import {readVisitReview,type VisitReviewRequest} from './visitReview';

const id=z.uuid();
const date=z.iso.date();
const pin=z.string().regex(/^[a-f0-9]{64}$/u);
const integer=z.string().regex(/^(0|[1-9][0-9]{0,60})$/u);
const exact=z.strictObject({numerator:integer,denominator:integer.refine(x=>x!=='0')});
const quantity=z.number().int().safe().nonnegative().nullable();
const rule=z.strictObject({ruleRef:pin,ruleVersion:pin});
const baseLine=z.strictObject({
 factId:pin,itemId:pin,kind:z.enum(['base-pay','allowance','statutory-premium','expense']),label:z.string().min(1).max(120),
 sourceKind:z.enum(['calculated','supplied']),sourceOrigin:z.enum(['attested-material','native-interval','native-visit-claim','native-duty-occurrence']),
 sourceRef:pin,sourceVersion:pin,date,unit:z.enum(['month','day','hour','visit','shift','fixed']),quantity,
 rateYen:z.string().regex(/^(0|[1-9][0-9]{0,17})(\.[0-9]{1,18})?$/u).nullable(),rateLayer:z.number().int().min(-1).max(3),ratePriority:z.number().int().min(-1).max(999),
 rules:z.array(rule).max(256),
 selected:z.boolean(),decision:z.enum(['selected','high-rate','duty-priority','base-plus-allowance','manager-review']),exactYen:exact,
});
const nativeLine=baseLine.extend({closedDayPin:pin,quantityOrigin:z.enum(['native-interval-and-material','confirmed-native-visit-claim','native-duty-and-material','independently-attested-material'])});
const totals={status:z.literal('candidate'),formalPayroll:z.literal(false),overlapMode:z.enum(['manager-review','high-rate','duty-priority','base-plus-allowance']),roundingMode:z.enum(['none','confirmed-final-yen-ceiling']),exactGross:exact,exactExpenses:exact,finalYen:integer.nullable()};
const baseline=z.strictObject({date,scheduleVersion:z.number().int().safe().positive(),scheduledSeconds:z.number().int().safe().nonnegative(),workedSeconds:z.number().int().safe().nonnegative(),contractExcessSeconds:z.number().int().safe().nonnegative(),dailyStatutoryExcessSeconds:z.number().int().safe().nonnegative().nullable().optional()});
const expiry=z.iso.datetime({offset:true});
const card=z.strictObject({caseId:id,stage:z.enum(['propose','confirm']),expiresAt:expiry,periodFrom:date,periodUntil:date});
const listSchema=z.strictObject({status:z.literal('ready'),tasks:z.array(card).max(20)});
const offerSchema=card.extend({status:z.literal('ready'),actionId:id,basisPin:pin,canReauthenticateWithPassword:z.boolean(),candidate:z.strictObject({...totals,lines:z.array(baseLine).min(1).max(256)}),contractBaselines:z.array(baseline).max(31)});
const resultSchema=z.strictObject({status:z.literal('ready'),caseId:id,expiresAt:expiry,periodFrom:date,periodUntil:date,valuePin:pin,sourceKind:z.literal('internal'),formalPayroll:z.literal(false),closeVersion:z.number().int().safe().positive(),masterVersion:pin,sourceSelectionVersion:pin,candidate:z.strictObject({...totals,lines:z.array(nativeLine).min(1).max(256)}),contractBaselines:z.array(baseline).max(31)});
const heldOfferSchema=z.strictObject({status:z.literal('held')});
const token=z.string().regex(/^[A-Za-z0-9_-]{43}$/u);
type Workspace=z.infer<typeof workspaceSchema>;
type Offer=z.infer<typeof offerSchema>;
export type MultirateCandidate=z.infer<typeof resultSchema>;
const reconciliation = z.strictObject({
 status: z.literal('ready'), caseId: id, expiresAt: expiry, valuePin: pin, comparisonPin: pin,
 closeVersion: z.number().int().safe().positive(), formalPayroll: z.literal(false),
 totals: z.strictObject({
  visits: z.number().int().min(1).max(256), otherIncluded: exact, visitIncluded: exact,
  included: exact, excluded: exact, expenses: exact,
 }),
});
export type MonthlyVisitBasis = z.infer<typeof reconciliation>['totals'];
type ExactMoney = z.infer<typeof exact>;

function addsUp(lines: readonly ExactMoney[], total: ExactMoney) {
 // Same exact sub-yen units as the confirmed multirate packet. Reject any
 // denominator that cannot be represented instead of rounding it here.
 const scale = BigInt('3600000000000000000000');
 const units = (amount: ExactMoney) => {
  const n = BigInt(amount.numerator) * scale;
  const d = BigInt(amount.denominator);
  return n % d === BigInt(0) ? n / d : null;
 };
 let sum = BigInt(0);
 for (const line of lines) {
  const n = units(line);
  if (n === null) return false;
  sum += n;
 }
 return sum === units(total);
}

function matchBasis(input: unknown, current: MultirateCandidate) {
 const parsed = reconciliation.safeParse(input);
 if (!parsed.success) return null;
 const data = parsed.data;
 if (!live(data) || data.caseId !== current.caseId || data.closeVersion !== current.closeVersion
  || data.valuePin !== current.valuePin) return null;
 const v = data.totals;
 const lines = current.candidate.lines.filter(line => line.unit === 'visit');
 if (v.visits !== lines.length || lines.some(line => line.sourceOrigin !== 'native-visit-claim'
  || line.quantityOrigin !== 'confirmed-native-visit-claim' || !line.selected || line.quantity !== 1
  || line.kind !== 'allowance' || line.sourceKind !== 'calculated')
  || new Set(lines.map(line => line.sourceRef)).size !== lines.length
  || !addsUp(lines.map(line => line.exactYen), v.visitIncluded)
  || !addsUp([v.otherIncluded, v.visitIncluded], v.included)
  || !addsUp([v.included, v.excluded], current.candidate.exactGross)
  || !addsUp([v.expenses], current.candidate.exactExpenses)) return null;
 return data;
}

type Line=z.infer<typeof baseLine>|z.infer<typeof nativeLine>;
type Gross=Offer['candidate']|z.infer<typeof resultSchema>['candidate'];
export type MultirateActionOutcome={status:'held'|'unknown'|'proposed'|'confirmed'};
export type MultiratePin=Readonly<{workspace:string;offerId:string;actionId:string;stage:'propose'|'confirm';snapshot:string}>;
function digest(v:unknown) {return createHash('sha256').update(JSON.stringify(v)).digest('hex');}
function shortRef(v:unknown){return digest(v).slice(0,12).toUpperCase();}
function live(v:{expiresAt:string}){return Date.parse(v.expiresAt)>Date.now();}
function view(g:Gross,baselines:Offer['contractBaselines']) {
 const {lines,...summary}=g;
 return {...summary,contractBaselines:baselines,lines:lines.map((l:Line)=>({label:l.label,kind:l.kind,date:l.date,unit:l.unit,quantity:l.quantity,rateYen:l.rateYen,selected:l.selected,decision:l.decision,exactYen:l.exactYen,sourceKind:l.sourceKind,sourceOrigin:l.sourceOrigin,rateLayer:l.rateLayer,ratePriority:l.ratePriority,
   sourceReference:shortRef([l.sourceRef,l.sourceVersion]),ruleReferences:l.rules.map(r=>shortRef([r.ruleRef,r.ruleVersion])),
   factReference:shortRef(l.factId),quantityOrigin:'quantityOrigin'in l?l.quantityOrigin:null,closeReference:'closedDayPin'in l?shortRef(l.closedDayPin):null}))};
}
export type MultirateView=ReturnType<typeof view>;
export type MultiratePorts=Readonly<{
 permitted:()=>boolean;workspace:()=>Promise<unknown>;
 visitBasis?:(organizationId:string,caseId:string)=>Promise<unknown>;
 list:(organizationId:string)=>Promise<unknown>;offer:(organizationId:string,offerId:string)=>Promise<unknown>;candidate:(organizationId:string,caseId:string)=>Promise<unknown>;probe:(organizationId:string,caseId:string)=>Promise<unknown>;
 proof:(password:string,scope:{organizationId:string;decisionId:string;reviewId:string})=>Promise<{token:string}>;
 submit:(organizationId:string,offerId:string,actionId:string,stage:'propose'|'confirm',proof:string)=>Promise<unknown>;
}>;
export function multirateReader(p:MultiratePorts){
 async function workspace(){if(!p.permitted())return null;const w=workspaceSchema.safeParse(await p.workspace());return w.success&&p.permitted()?w.data:null;}
 async function same(w:Workspace){const fresh=await workspace();return fresh!==null&&pinWorkspace(fresh)===pinWorkspace(w);}
 async function readOfferReply(w:Workspace,offerId:string){if(!p.permitted())return null;const raw=await p.offer(w.organizationId,offerId);if(heldOfferSchema.safeParse(raw).success)return await same(w)&&p.permitted()?'held' as const:null;const r=offerSchema.safeParse(raw);return r.success&&r.data.caseId===offerId&&live(r.data)&&await same(w)&&live(r.data)?r.data:null;}
 async function readOffer(w:Workspace,offerId:string){const r=await readOfferReply(w,offerId);return r==='held'?null:r;}
 async function listReceipt(){try{const w=await workspace();if(!w)return null;const a=listSchema.safeParse(await p.list(w.organizationId));if(!a.success||!a.data.tasks.every(live)||!await same(w))return null;const b=listSchema.safeParse(await p.list(w.organizationId));return b.success&&digest(a.data)===digest(b.data)&&await same(w)&&b.data.tasks.every(live)?{tasks:b.data.tasks,workspace:pinWorkspace(w),deadline:b.data.tasks.length?Math.min(...b.data.tasks.map(t=>Date.parse(t.expiresAt))):0}:null;}catch{return null;}}
 async function list(){return (await listReceipt())?.tasks??null;}
 async function offer(offerId:string){try{if(!id.safeParse(offerId).success)return null;const w=await workspace();if(!w)return null;const a=await readOfferReply(w,offerId);const b=a&&await readOfferReply(w,offerId);if(!a||!b||digest(a)!==digest(b))return null;
   if(a==='held'||b==='held')return a==='held'&&b==='held'?{status:'held' as const,actionPin:null}:null;
   const actionPin:MultiratePin|null=b.canReauthenticateWithPassword?{workspace:pinWorkspace(w),offerId,actionId:b.actionId,stage:b.stage,snapshot:digest(b)}:null;
   return {status:'ready' as const,view:view(b.candidate,b.contractBaselines),periodFrom:b.periodFrom,periodUntil:b.periodUntil,stage:b.stage,actionPin,deadline:Date.parse(b.expiresAt)};
 }catch{return null;}}
 async function probe(caseId:string){try{if(!id.safeParse(caseId).success)return null;const w=await workspace();if(!w)return null;const schema=z.strictObject({status:z.literal('ready'),caseId:id,expiresAt:expiry});const a=schema.safeParse(await p.probe(w.organizationId,caseId));if(!a.success||a.data.caseId!==caseId||!live(a.data)||!await same(w))return null;const b=schema.safeParse(await p.probe(w.organizationId,caseId));return b.success&&digest(a.data)===digest(b.data)&&await same(w)&&live(b.data)?{workspace:pinWorkspace(w),deadline:Date.parse(b.data.expiresAt)}:null;}catch{return null;}}
 async function candidate(caseId:string,visits?:VisitReviewRequest){
  try{
   if(!id.safeParse(caseId).success)return null;
   const w=await workspace();if(!w)return null;
   const a=resultSchema.safeParse(await p.candidate(w.organizationId,caseId));
   if(!a.success||a.data.caseId!==caseId||!live(a.data)||!await same(w))return null;
   const guard:ClaimScopeGuard={expectedWorkspace:pinWorkspace(w),lost:null,primaryEnabled:p.permitted};
   const checked=visits?await readVisitReview(a.data,visits,guard):null;
   let basis: z.infer<typeof reconciliation> | null = null;
   if (visits?.query.coverage === 'month' && checked && !guard.lost && p.visitBasis
    && checked.deadline > Date.now() && visits.enabled() && p.permitted()) {
    if (!await same(w)) return null;
    try {
     const first = matchBasis(await p.visitBasis(w.organizationId,caseId),a.data);
     if (!await same(w)) return null;
     if (first && visits.enabled() && p.permitted() && live(first)) {
      const last = matchBasis(await p.visitBasis(w.organizationId,caseId),a.data);
      if (last && digest(first) === digest(last)) basis = last;
     }
    } catch { basis = null; }
   }
   // Losing the independent #303 read must not suppress the confirmed
   // #301 candidate. A changed principal always invalidates both reads.
   if(guard.lost==='scope'||!live(a.data)||!p.permitted()||(visits&&!await same(w)))return null;
   const b=resultSchema.safeParse(await p.candidate(w.organizationId,caseId));
   if(!b.success||digest(a.data)!==digest(b.data)||!await same(w)||!p.permitted()||!live(b.data))return null;
   const visitReview=checked&&!guard.lost&&visits?.enabled()&&checked.deadline>Date.now()?checked:null;
   return {view:view(b.data.candidate,b.data.contractBaselines),periodFrom:b.data.periodFrom,periodUntil:b.data.periodUntil,
    closeVersion:b.data.closeVersion,masterReference:shortRef(b.data.masterVersion),sourceReference:shortRef(b.data.sourceSelectionVersion),
    workspace:pinWorkspace(w),deadline:Date.parse(b.data.expiresAt),visitReview,
    monthly:visitReview&&basis&&live(basis)?{totals:basis.totals,deadline:Date.parse(basis.expiresAt)}:null};
  }catch{return null;}
 }
 async function submit(action:MultiratePin,form:FormData):Promise<MultirateActionOutcome>{
  if(!p.permitted()||form.getAll('password').length!==1)return {status:'held'};
  const password=form.get('password');if(typeof password!=='string'||password.length===0||password.length>1024)return {status:'held'};
  let dispatched=false;try{const w=await workspace();if(!w||pinWorkspace(w)!==action.workspace)return {status:'held'};
    const a=await readOffer(w,action.offerId);if(!a||!a.canReauthenticateWithPassword||a.actionId!==action.actionId||a.stage!==action.stage||digest(a)!==action.snapshot)return {status:'held'};
    const proof=token.safeParse((await p.proof(password,{organizationId:w.organizationId,decisionId:action.offerId,reviewId:action.actionId})).token);
    if(!proof.success||!p.permitted())return {status:'held'};
    const b=await readOffer(w,action.offerId);if(!b||digest(b)!==action.snapshot||!p.permitted())return {status:'held'};
    dispatched=true;const r=z.strictObject({status:z.enum(['held','proposed','confirmed'])}).safeParse(await p.submit(w.organizationId,action.offerId,action.actionId,action.stage,proof.data));
    if(!r.success||!await same(w)||!p.permitted()||!live(b))return {status:'unknown'};
    return r.data.status==='held'||r.data.status===(action.stage==='propose'?'proposed':'confirmed')?r.data:{status:'unknown'};
  }catch{return {status:dispatched?'unknown':'held'};}
 }
 return {list,listReceipt,offer,probe,candidate,submit};
}
