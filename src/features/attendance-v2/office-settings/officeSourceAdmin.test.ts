import { describe, expect, it, vi } from 'vitest';
import { attendanceV2OfficeSourceAdmin } from './officeSourceAdmin';

const uuid = (num: number) => `21100000-0000-4000-8000-${num.toString().padStart(12,'0')}`;
const reference = { organizationId:uuid(1), decisionId:uuid(2) };
const readScope = { organizationId:uuid(1), officeId:uuid(3), onDate:'2027-02-10' };
const confirmation = { ...reference, reviewId:uuid(4), stage:'apply', password:'synthetic only' };
const proofToken = 'q'.repeat(43);
const prior = { sourceSelection:'manual', revision:40, from:'2027-02-01', until:'2027-03-01',
  recordedAt:'2027-01-22T00:00:00+00:00', approvedAt:'2027-01-21T00:00:00Z', ruleRevisionId:uuid(5) };
const latest = { ...prior, revision:42, sourceSelection:'care_records', recordedAt:'2027-01-23T00:00:00Z' };
const lookedUp = { ...readScope, status:'configured', sourceSelection:'care_records', selectionRevision:42, headVersion:43,
  from:latest.from, until:latest.until, officeLabel:'Synthetic office', history:[latest,prior] };
const ready = { status:'ready', review:{ ...reference, officeId:uuid(3), reviewId:uuid(4), stage:'apply', approvalBasisId:uuid(8), previousSource:'manual',
  sourceSelection:'care_records', from:'2027-02-01', until:'2027-03-01', supersedesRevision:40, expectedHeadVersion:41,
  officeLabel:'Synthetic office', approvedAt:'2027-01-22T00:00:00Z', reviewExpiresAt:'2027-01-22T00:10:00+00:00',
  ruleRevisionId:uuid(5), canReauthenticateWithPassword:true } };
const setup = () => {
  const ports = { enabled:vi.fn(() => true), lookup:vi.fn(async ():Promise<unknown> => lookedUp),
    review:vi.fn(async ():Promise<unknown> => ready), issuePasswordProof:vi.fn(async () => ({ token:proofToken })),
    confirm:vi.fn(async ():Promise<unknown> => ({ status:'applied', reviewId:confirmation.reviewId,selectionRevision:42 })) };
  return { ports, service:attendanceV2OfficeSourceAdmin(ports) };
};

describe('formal office source settings boundary',() => {
  it('reads exact configured date and keeps historical and latest revisions separate',async () => {
    const { service } = setup();
    expect(await service.lookupSource(readScope)).toEqual(lookedUp);
  });
  it('returns authenticated absence only on the exact scoped response',async () => {
    const { ports,service } = setup();
    ports.lookup.mockResolvedValue({ ...readScope,status:'unconfigured',history:[] });
    expect((await service.lookupSource(readScope)).status).toBe('unconfigured');
    ports.lookup.mockResolvedValue({ ...readScope,officeId:uuid(99),status:'unconfigured',history:[] });
    expect(await service.lookupSource(readScope)).toEqual({ status:'held' });
  });
  it.each([
    { ...lookedUp, selectionRevision:44 }, { ...lookedUp, history:[prior,latest] },
    { ...lookedUp, history:[{ ...latest,from:'2027-02-12' }] },
    { ...lookedUp, history:[{ ...latest, approvedAt:'2027-08-12T00:00:00Z' }] },
    { ...lookedUp, history:[{ ...latest, approverPersonId:uuid(99) }] },
    { ...lookedUp, sourceSelection:'unapproved' }, { ...lookedUp, onDate:'2027-01-02' },
    { ...lookedUp, until:'2027-01-02' }, { ...lookedUp, officeLabel:'do\u202E not' },
  ])('holds incompatible or unapproved scope, history and output',async response => {
    const { ports,service } = setup();
    ports.lookup.mockResolvedValue(response);
    expect(await service.lookupSource(readScope)).toEqual({ status:'held' });
  });
  it('does not call any provider with OFF, invalid date, extra source data or a wrong password scope',async () => {
    const { ports, service } = setup();
    ports.enabled.mockReturnValue(false);
    expect(await service.lookupSource(readScope)).toEqual({ status:'denied' });
    expect(await service.reviewSource(reference)).toEqual({ status:'denied' });
    expect(await service.confirmSource(confirmation)).toEqual({ status:'denied' });
    ports.enabled.mockReturnValue(true);
    expect(await service.lookupSource({ ...readScope,onDate:'2027-02-30' })).toEqual({ status:'denied' });
    expect(await service.confirmSource({ ...confirmation,sourceSelection:'clock' })).toEqual({ status:'denied' });
    expect(ports.lookup).not.toHaveBeenCalled();
    expect(ports.review).not.toHaveBeenCalled();
    expect(ports.issuePasswordProof).not.toHaveBeenCalled();
    expect(ports.confirm).not.toHaveBeenCalled();
  });
  it('uses the dedicated bound proof only for the unchanged receipt',async () => {
    const { ports,service } = setup();
    expect(await service.confirmSource(confirmation)).toEqual({ status:'applied', selectionRevision:42 });
    expect(ports.review).toHaveBeenCalledTimes(2);
    expect(ports.issuePasswordProof).toHaveBeenCalledExactlyOnceWith(confirmation.password,{ ...reference, reviewId:confirmation.reviewId });
    expect(ports.confirm).toHaveBeenCalledExactlyOnceWith({ ...reference, reviewId:confirmation.reviewId,stage:'apply',reauthToken:proofToken });
  });
  it.each([{ sourceSelection:'clock' }, { expectedHeadVersion:87 }, { from:'2027-01-30' },
    { ruleRevisionId:uuid(9) }, { reviewId:uuid(9) }, { approvedAt:'2027-02-04T00:00:00Z' }])('does not dispatch if the previously presented and rechecked review changes',async change => {
    const { ports,service } = setup();
    ports.review.mockResolvedValueOnce(ready).mockResolvedValueOnce({ ...ready, review:{ ...ready.review, ...change } });
    expect(await service.confirmSource(confirmation)).toEqual({ status:'held' });
    expect(ports.confirm).not.toHaveBeenCalled();
  });
  it('keeps independent approval action and outcome separate from registration',async () => {
    const { ports,service } = setup();
    const waiting = { ...ready, review:{ ...ready.review,stage:'approve',approvedAt:null } };
    ports.review.mockResolvedValue(waiting);
    expect(await service.confirmSource(confirmation)).toEqual({ status:'denied' });
    expect(ports.issuePasswordProof).not.toHaveBeenCalled();
    ports.confirm.mockResolvedValue({ status:'confirmed',reviewId:confirmation.reviewId });
    expect(await service.confirmSource({ ...confirmation,stage:'approve' })).toEqual({ status:'confirmed' });
    expect(ports.confirm).toHaveBeenCalledExactlyOnceWith({ ...reference,reviewId:confirmation.reviewId,stage:'approve',reauthToken:proofToken });
  });
  it('rejects claims of approval with no actual approval timestamp',async () => {
    const { ports,service } = setup();
    ports.review.mockResolvedValue({ ...ready,review:{ ...ready.review,approvedAt:null } });
    expect(await service.confirmSource(confirmation)).toEqual({ status:'held' });
    expect(ports.confirm).not.toHaveBeenCalled();
  });
  it('does not dispatch on revocation while waiting or a cross-scope proof',async () => {
    const { ports,service } = setup();
    ports.review.mockResolvedValueOnce(ready).mockResolvedValueOnce({ status:'denied' });
    expect(await service.confirmSource(confirmation)).toEqual({ status:'denied' });
    expect(await service.confirmSource({ ...confirmation,reviewId:uuid(29) })).toEqual({ status:'denied' });
    expect(ports.confirm).not.toHaveBeenCalled();
  });
  it('does not leak a result when the process is disabled mid-read',async () => {
    const { ports,service } = setup();
    ports.lookup.mockImplementation(async () => { ports.enabled.mockReturnValue(false); return lookedUp; });
    expect(await service.lookupSource(readScope)).toEqual({ status:'denied' });
  });
  it.each([null, { status:'applied',reviewId:uuid(99),selectionRevision:42 },
    { status:'applied',reviewId:confirmation.reviewId,selectionRevision:41 }])('treats an ambiguous apply as unknown without retry',async response => {
    const { ports,service } = setup();
    ports.confirm.mockResolvedValue(response);
    expect(await service.confirmSource(confirmation)).toEqual({ status:'unknown' });
    expect(ports.confirm).toHaveBeenCalledTimes(1);
  });
  it('post-dispatch stop cannot manufacture a denial or a repeat',async () => {
    const { ports,service } = setup();
    ports.confirm.mockImplementation(async () => {
      ports.enabled.mockReturnValue(false);
      return { status:'applied',reviewId:confirmation.reviewId,selectionRevision:42 };
    });
    expect(await service.confirmSource(confirmation)).toEqual({ status:'unknown' });
    expect(ports.confirm).toHaveBeenCalledTimes(1);
  });
});
