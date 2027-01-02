// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RecordMcpPrefill } from './RecordMcpPrefill';
import { makeRecordPrefill,readRecordPrefill } from '../../../supabase/functions/_shared/record-prefill-candidate';
afterEach(cleanup);
const scope={organization_id:'00000000-0000-4000-8000-000000000001',client_id:'00000000-0000-4000-8000-000000000002',record_id:'00000000-0000-4000-8000-000000000003',expected_version:2,status:'remanded'};
const form=[{id:'note',label:'備考',type:'text' as const,required:true},{id:'count',label:'数量',type:'number' as const,required:false}];
it('blocks fixed/unknown data, conflicting identity/version, expiry and changed schema; preserves zero',()=>{
  const raw=makeRecordPrefill(scope,form,{note:'合成',count:0});
  expect(readRecordPrefill(raw,scope,form).answers.count).toBe(0);
  for(const invalid of [{...raw,record_id:null},{...raw,expected_version:1},{...raw,status:'approved'},{...raw,expires_at:'2000-01-01T00:00:00Z'},{...raw,answers:{travel_expenses:[]}},{...raw,answers:{unknown:'x'}}]){
    expect(()=>readRecordPrefill(invalid,scope,form)).toThrow();
  }
  expect(()=>readRecordPrefill(raw,scope,[{...form[0],label:'変更'},form[1]])).toThrow();
});
it('adopts only after explicit Web confirmation, never submits',()=>{
  const raw=makeRecordPrefill(scope,form,{note:'合成候補',count:0});
  const apply=vi.fn();
  render(<RecordMcpPrefill template={form} answers={{note:'従来'}} review={value=>readRecordPrefill(value,scope,form)} apply={apply} disabled={false}/>);
  fireEvent.click(screen.getByRole('button',{name:'AIの入力候補を確認'}));
  fireEvent.change(screen.getByRole('textbox',{name:'入力候補JSON'}),{target:{value:JSON.stringify(raw)}});
  fireEvent.click(screen.getByRole('button',{name:'候補を確認'}));
  expect(screen.getByText('現在: 従来')).toBeTruthy();
  expect(screen.getByText('候補: 合成候補')).toBeTruthy();
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'未保存の入力候補として反映'}));
  expect(apply).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/通常の保存・送信/)).toBeTruthy();
});

it('shows fixed metadata before adoption and blocks current Web permission refusal',async()=>{
  const staff='00000000-0000-4000-8000-000000000004';
  const raw=makeRecordPrefill(scope,form,{},Date.now(),{service_time_hours:1,travel_time_hours:0,actual_staffs:[{staff_id:staff,staff_role_id:null}],travel_expenses:[{staff_id:staff,method:'none',amount_yen:0}]});
  const apply=vi.fn(),verify=vi.fn(async()=>{throw new Error('対象外です');});
  render(<RecordMcpPrefill template={form} answers={{}} review={value=>readRecordPrefill(value,scope,form)} verify={verify} apply={apply} disabled={false}
    currentMeta={{startDateTime:'',endDateTime:'',serviceTime:'',travelTime:'',actualServiceTypeId:'',actualStaffs:[],travelExpenses:{},staffNamesById:new Map([[staff,'Staff']]),serviceTypes:[],staffRoles:[]}}/>);
  fireEvent.click(screen.getByRole('button',{name:'AIの入力候補を確認'}));
  fireEvent.change(screen.getByRole('textbox',{name:'入力候補JSON'}),{target:{value:JSON.stringify(raw)}});
  fireEvent.click(screen.getByRole('button',{name:'候補を確認'}));
  expect(screen.getByText('候補: 0時間')).toBeTruthy();
  expect(screen.getByText('候補: なし 0円')).toBeTruthy();
  expect(screen.getByText(new RegExp('候補: Staff.*'+staff))).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'未保存の入力候補として反映'}));
  await waitFor(()=>expect(screen.getByText('対象外です')).toBeTruthy());
  expect(apply).not.toHaveBeenCalled();
});
