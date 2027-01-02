import { describe, expect, it } from 'vitest';
import type { WorkMutation } from './contract';
import { workReceiptCoordinate } from './receiptCoordinate';

const event = {operation:'event',staff:'staff',request:'request',date:'2027-01-02',employee:false,pin:'p'} as const;
const approval:WorkMutation={...event,command:{verb:'approve',eventId:'selected'}};
describe('MCP receipt display coordinates',()=>{
 it('requires known allowed event kind for decision receipts',()=>{
  for(const kind of ['work','break','subtract','leave'] as const){
   expect(workReceiptCoordinate('org',approval,kind)?.operation).toBe('event');
  }
  for(const kind of ['nonwork','external','clock-in','clock-out',undefined] as const){
   expect(workReceiptCoordinate('org',approval,kind)).toBeUndefined();
  }
 });
 it('normal submit kind is authoritative; context does not broaden scope',()=>{
  expect(workReceiptCoordinate('org',{...event,command:{verb:'submit',kind:'nonwork'}},'work')).toBeUndefined();
  expect(workReceiptCoordinate('org',{...event,command:{verb:'submit',kind:'work',start:36000,end:39600,reason:'verified'}},'external')?.operation).toBe('event');
 });
 it('resubmission requires the matching previous event kind',()=>{
  const mutation:WorkMutation={...event,command:{verb:'resubmit',eventId:'selected',kind:'work',start:36000,end:39600,reason:'corrected'}};
  expect(workReceiptCoordinate('org',mutation,'work')?.operation).toBe('event');
  expect(workReceiptCoordinate('org',mutation,'external')).toBeUndefined();
  expect(workReceiptCoordinate('org',mutation)).toBeUndefined();
 });
});
