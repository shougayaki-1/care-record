// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {PrepareOfficeGrantForm} from './PrepareOfficeGrantForm';
import type {OfficePrepareOutcome} from './officeGrantDirectory';

afterEach(cleanup);
function open(){
 const action=vi.fn<(previous:OfficePrepareOutcome,form:FormData)=>Promise<OfficePrepareOutcome>>()
  .mockResolvedValue({status:'prepared',caseId:'51000000-0000-4000-8000-000000000001'});
 render(<PrepareOfficeGrantForm minFrom="2028-02-29" maxUntil="2028-03-02" action={action}/>);
 fireEvent.mouseDown(screen.getByRole('combobox',{name:/目的別専用権限/}));
 fireEvent.click(screen.getByRole('option',{name:'設定の閲覧のみ'}));
 const fields={
  validFrom:screen.getByLabelText(/有効開始日/) as HTMLInputElement,
  validUntil:screen.getByLabelText(/有効期限日/) as HTMLInputElement,
  reason:screen.getByLabelText(/申請理由/) as HTMLInputElement,
 };
 const values={validFrom:'2028-02-29',validUntil:'2028-03-02',reason:'合成理由'};
 for(const field of Object.keys(fields) as (keyof typeof fields)[])
  fireEvent.change(fields[field],{target:{value:values[field]}});
 return {action,fields,values,submit:()=>fireEvent.click(screen.getByRole('button',{name:'独立承認の準備をする'}))};
}

it.each([
 ['validFrom','2028-02-28'],['validFrom','2028-03-02'],['validUntil','2028-03-03'],
 ['validUntil','2028-02-29'],['validUntil','2028-02-28'],['reason','　 '],['reason','合成\u200b理由'],
] as const)('keeps %s errors local, then submits the corrected form once (%s)',async(field,value)=>{
 const {action,fields,values,submit}=open();
 fireEvent.change(fields[field],{target:{value}});
 submit();
 expect(action).not.toHaveBeenCalled();
 expect(document.activeElement).toBe(fields[field]);
 expect(fields[field].getAttribute('aria-invalid')).toBe('true');
 expect(document.getElementById(fields[field].getAttribute('aria-describedby')!)?.textContent).toContain('ください');
 expect(fields.reason.value).toBe(field==='reason'?value:values.reason);
 fireEvent.change(fields[field],{target:{value:values[field]}});
 submit();
 const result=await screen.findByRole('status');
 await waitFor(()=>expect(document.activeElement).toBe(result));
 expect(result.textContent).toContain('まだ権限は付与されていません');
 expect(action).toHaveBeenCalledTimes(1);
 expect(Object.fromEntries(action.mock.calls[0][1])).toEqual({...values,permission:'read-office-settings',intent:'prepare-grant'});
});

it('focuses the lost-response warning without offering another submission',async()=>{
 const {action,submit}=open();
 action.mockRejectedValueOnce(new Error('synthetic failure'));
 submit();
 const result=await screen.findByRole('alert');
 await waitFor(()=>expect(document.activeElement).toBe(result));
 expect(result.textContent).toContain('再送しないでください');
 expect(screen.queryByRole('button',{name:'独立承認の準備をする'})).toBeNull();
 expect(action).toHaveBeenCalledTimes(1);
});

it('rejects an overlong reason and locks the 200-character submission while awaiting a reply', async () => {
 const {action,fields,submit}=open();
 let finish!: (reply:OfficePrepareOutcome)=>void;
 action.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
 fireEvent.change(fields.reason,{target:{value:'あ'.repeat(201)}});
 submit();
 expect(action).not.toHaveBeenCalled();
 expect(document.activeElement).toBe(fields.reason);
 fireEvent.change(fields.reason,{target:{value:'あ'.repeat(200)}});
 submit();
 await waitFor(()=>expect(action).toHaveBeenCalledTimes(1));
 expect(screen.getByRole('button',{name:'独立承認の準備をする'}).hasAttribute('disabled')).toBe(true);
 submit();
 finish({status:'held'});
 await screen.findByRole('alert');
 expect(action).toHaveBeenCalledTimes(1);
});
