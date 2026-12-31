import { createHash, randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { statementCard, statementDetail, yenScale, type StatementCard, type StatementDetail } from './statement';
import { statementHandler } from './statementWeb';

const actor = { actorId: randomUUID(), organizationId: randomUUID(), sessionId: randomUUID() };
const caseId = randomUUID(), token = 'a'.repeat(43), recordId = randomUUID();
const units = (yen: number) => String(BigInt(yen) * yenScale);
const detail: StatementDetail = {
  calculation:'multirate', start:'2027-01-01', end:'2027-02-01', seal:17, rounding:'none',
  worked:612000, leave:28800, daily:32400, weekly:3600, over60:0, gross:306150,
  lines:[
    { label:'基本給',kind:'base-pay',day:'2027-01-01',unit:'month',quantity:1,rate:'220000',supplied:false,units:units(220000) },
    { label:'資格',kind:'allowance',day:'2027-01-01',unit:'fixed',quantity:null,rate:null,supplied:true,units:units(10000) },
    { label:'訪問',kind:'allowance',day:'2027-01-01',unit:'visit',quantity:85,rate:'200',supplied:false,units:units(17000) },
    { label:'時間外',kind:'statutory-premium',day:'2027-01-01',unit:'fixed',quantity:null,rate:null,supplied:true,units:units(18750) },
    { label:'夜勤',kind:'allowance',day:'2027-01-01',unit:'shift',quantity:4,rate:'8000',supplied:false,units:units(32000) },
    { label:'通勤',kind:'allowance',day:'2027-01-01',unit:'fixed',quantity:null,rate:null,supplied:true,units:units(8400) },
  ],
};
function setup(stage: StatementCard['stage'] = 'prepare') {
  const proofRequired = ['review','finalize','release'].includes(stage);
  const summary: StatementCard['summary'] = { documentKind:'ordinary-calculation-nonpayment-v2', sealVersion:17, overtimeSeconds:36000 };
  const row = [summary.documentKind,recordId,17,612000,36000,306150].join(',');
  const card: StatementCard = {
    caseId, stage, progress:'pending', worker:'合成職員', detail, summary,
    deadline:new Date(Date.now()+60000).toISOString(), pin:'b'.repeat(64),
    decisionId:proofRequired ? randomUUID() : null, reviewId:proofRequired ? randomUUID() : null,
    canReauthenticateWithPassword:proofRequired, publish:stage === 'release',
    outputPin:stage === 'retrieve' ? createHash('sha256').update(row).digest('hex') : null,
  };
  const retrieved = { status:'retrieved',caseId,actionPin:card.pin,document:{...summary,recordId,workedSeconds:612000,grossYen:306150}};
  const api = {
    permitted:vi.fn(() => true), multi:vi.fn(() => true), workspace:vi.fn(async () => actor),
    read:vi.fn(async () => card), proof:vi.fn(async () => ({ token })),
    apply:vi.fn(async ():Promise<unknown> => stage === 'retrieve' ? retrieved : {status:'recorded',stage,published:card.publish}),
  };
  const handler = statementHandler(api);
  const form = new FormData();
  if (proofRequired) form.set('password','synthetic');
  return { api, card, handler, form, row, retrieved };
}

describe('approved salary statement', () => {
  it('does not combine an authorized statement with a directory from a different observed session', async () => {
    const { api, handler } = setup('review');
    const changed = { ...actor, sessionId: randomUUID() };
    api.workspace.mockResolvedValueOnce(actor).mockResolvedValueOnce(changed);
    const { pinWorkspace } = await import('@/app/app/attendance-v2/admin/identity/additional/additionalIdentityWeb');
    const guard = vi.fn((observed: string | null) => observed === pinWorkspace(actor));
    expect(await handler.read(caseId, guard)).toBeNull();
    expect(guard).toHaveBeenCalledWith(pinWorkspace(changed));
    expect(api.apply).not.toHaveBeenCalled();
  });
  it('checks the X10 line amounts and keeps expenses outside the total', () => {
    expect(statementDetail.parse(detail).gross).toBe(306150);
    const lines = detail.lines.map(x => x.label === '通勤' ? {...x,kind:'expense'} : x);
    expect(statementDetail.safeParse({...detail,lines}).success).toBe(false);
    expect(statementDetail.parse({...detail,lines,gross:297750}).gross).toBe(297750);
    expect(statementDetail.safeParse({...detail,lines:detail.lines.map(x => x.label === '訪問' ? {...x,rate:'201'}:x)}).success).toBe(false);
    expect(statementDetail.safeParse({...detail,lines:[{...detail.lines[0],sourceRef:randomUUID()}]}).success).toBe(false);
  });
  it('uses only final rounding even on one second', () => {
    const hour = {...detail.lines[0],unit:'hour',quantity:1,rate:'1500',units:String(BigInt(1500)*yenScale/BigInt(3600))};
    const tiny = {...detail, worked:2,daily:0,weekly:0,leave:0,lines:[hour,hour],gross:1};
    expect(statementDetail.safeParse(tiny).success).toBe(false);
    expect(statementDetail.parse({...tiny,rounding:'confirmed-final-yen-ceiling'}).gross).toBe(1);
    expect(statementDetail.safeParse({...tiny,rounding:'confirmed-final-yen-ceiling',gross:2}).success).toBe(false);
  });
  it.each(['prepare','review','finalize','release','issue'] as const)('dispatches %s with only the bound action',async stage => {
    const { api, card, handler, form } = setup(stage);
    const read = await handler.read(caseId);
    expect(read?.detail).toEqual(detail);
    const requestId = randomUUID();
    expect(await handler.submit(read!.binding,requestId,form)).toEqual({status:'recorded',stage,published:card.publish});
    expect(api.proof).toHaveBeenCalledTimes(card.decisionId ? 1 : 0);
    expect(api.apply).toHaveBeenCalledWith({ organizationId:actor.organizationId,caseId,stage,pin:card.pin,requestId,
      token:card.decisionId ? token : '' });
  });
  it('ignores no extra form field, rejects stale evidence and checks the exact session again after proof',async () => {
    const { api, card, handler, form } = setup('release');
    const read = await handler.read(caseId);
    form.append('password','duplicate');
    expect(await handler.submit(read!.binding,randomUUID(),form)).toEqual({status:'held'});
    form.set('password','synthetic');
    api.read.mockResolvedValueOnce({...card,pin:'c'.repeat(64)});
    expect(await handler.submit(read!.binding,randomUUID(),form)).toEqual({status:'held'});
    expect(api.proof).not.toHaveBeenCalled();
    api.proof.mockImplementationOnce(async () => {
      api.workspace.mockResolvedValue({...actor,sessionId:randomUUID()});
      return {token};
    });
    expect(await handler.submit(read!.binding,randomUUID(),form)).toEqual({status:'held'});
    expect(api.apply).not.toHaveBeenCalled();
  });
  it('does not expose the result when stopped or expired',async () => {
    const { api, card, handler } = setup();
    api.multi.mockReturnValueOnce(false);
    expect(await handler.read(caseId)).toBeNull();
    card.deadline = new Date(Date.now()-1).toISOString();
    expect(await handler.read(caseId)).toBeNull();
    api.permitted.mockReturnValue(false);
    api.read.mockClear();
    expect(await handler.read(caseId)).toBeNull();
    expect(api.read).not.toHaveBeenCalled();
  });
  it('keeps the prior amounts off the file officer card and writes only a signed difference',async () => {
    const { api, card, handler, form } = setup('retrieve');
    const priorRecordId = randomUUID(), revisedRecordId = randomUUID();
    const documentKind = 'ordinary-adjustment-nonpayment-v1';
    const row = [documentKind,priorRecordId,revisedRecordId,0,-200].join(',');
    card.correction = { kind:'adjustment' };
    expect(statementCard.safeParse(card).success).toBe(false);
    card.summary = null;
    card.outputPin = createHash('sha256').update(row).digest('hex');
    expect(statementCard.safeParse({...card,correction:{...card.correction,
      review:{previousGross:306350,previousSeconds:612000,baselineGross:306350,baselineSeconds:612000,days:[]}}}).success).toBe(false);
    const read = await handler.read(caseId);
    const result = {status:'retrieved',caseId,actionPin:card.pin,
      document:{documentKind,priorRecordId,revisedRecordId,workedSecondsDifference:0,grossYenDifference:-200}};
    api.apply.mockImplementationOnce(async () => result);
    expect(await handler.submit(read!.binding,randomUUID(),form)).toEqual({
      status:'download',recordId:revisedRecordId,
      csv:'document_kind,prior_record_id,revised_record_id,worked_seconds_difference,gross_yen_difference\r\n'+row+'\r\n',
    });
    const changed = {...result,document:{...result.document,grossYenDifference:200}};
    api.apply.mockImplementationOnce(async () => changed);
    expect(await handler.submit(read!.binding,randomUUID(),form)).toEqual({status:'unknown'});
  });
  it('requires a comparison before re-finalization and never treats an archived version as current',() => {
    const {card} = setup('finalize');
    card.correction = { kind:'replacement' };
    expect(statementCard.safeParse(card).success).toBe(false);
    card.correction.review = {previousGross:306350, previousSeconds:612000,baselineGross:306350,baselineSeconds:612000, days:[]};
    expect(statementCard.safeParse(card).success).toBe(true);
    expect(statementCard.safeParse({...card,detail:{...card.detail,archived:true}}).success).toBe(false);
    expect(statementDetail.safeParse({...detail,archived:true}).success).toBe(true);
  });
  it('checks issued CSV record ID, seal and original amount before releasing one row',async () => {
    const { api, handler, form, row, retrieved } = setup('retrieve');
    const read = await handler.read(caseId);
    const result = await handler.submit(read!.binding,randomUUID(),form);
    expect(result).toEqual({status:'download',recordId,csv:'document_kind,record_id,seal_version,worked_seconds,overtime_seconds,gross_yen\r\n'+row+'\r\n'});
    for (const patch of [{ recordId:randomUUID() },{ grossYen:306149 },{ sealVersion:16 }]) {
      api.apply.mockResolvedValueOnce({...retrieved,document:{...retrieved.document,...patch}});
      expect(await handler.submit(read!.binding,randomUUID(),form)).toEqual({status:'unknown'});
    }
  });
});
