// @vitest-environment jsdom
import { act,cleanup,fireEvent,render,screen } from '@testing-library/react';
import { afterEach,beforeEach,expect,it,vi } from 'vitest';
import {AssignmentMcpCandidate} from '@/components/clients/AssignmentMcpCandidate';
import {MemberRoleMcpCandidate} from '@/app/app/accounts/MemberRoleMcpCandidate';
const org='86300000-0000-4000-8000-000000000001',client='86300000-0000-4000-8000-000000000002',a='86300000-0000-4000-8000-000000000003',b='86300000-0000-4000-8000-000000000004',c='86300000-0000-4000-8000-000000000005';
const copy=vi.fn();
beforeEach(()=>{copy.mockReset();copy.mockResolvedValue(undefined);Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:copy}});});
afterEach(()=>{cleanup();Reflect.deleteProperty(navigator,'clipboard');});
it('only copies after explicit user selection, preview and copy click; no name or unrelated roster',async()=>{
 render(<AssignmentMcpCandidate context={{organizationId:org,clientId:client,staff:[{id:a,name:'担当A'},{id:b,name:'職員B'},{id:c,name:'職員C'}],ids:[a],costs:{[a]:'0'}}} disabled={false} onAdopt={vi.fn()}/>);
 fireEvent.click(screen.getByRole('button',{name:'AIの担当候補を確認'}));
 expect(copy).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'比較用の現在値を確認'}));
 fireEvent.click(await screen.findByRole('checkbox',{name:'職員B'}));
 const preview=(screen.getByLabelText('比較用JSON（現在値・選択対象）') as HTMLTextAreaElement).value;
 expect(JSON.parse(preview)).toEqual({input_template:{organization_id:org,client_id:client,snapshot:{completeness:'complete_claimed',assignments:[{staff_id:a,default_travel_cost_yen:0}]},changes:[]},selected_staff_ids:[b]});
 expect(preview).not.toContain(c);
 expect(preview).not.toContain('職員B');
 expect(copy).not.toHaveBeenCalled();
 await act(async()=>fireEvent.click(screen.getByRole('button',{name:'比較用JSONをコピー'})));
 expect(copy).toHaveBeenCalledExactlyOnceWith(preview);
 expect(await screen.findByText('端末にコピーしました。外部へ送信していません。')).toBeTruthy();
});
it('ordinary roles only; access-controlled existing role link and local clipboard failure fallback',async()=>{
 const context={organizationId:org,accountId:client,currentUserId:a,isActive:true,isOwnerAccount:false,roleIds:[b],
  availableRoles:[{id:b,name:'通常',is_dangerous:false},{id:c,name:'危険',is_dangerous:true}]};
 copy.mockRejectedValueOnce(Error('clipboard unavailable'));
 render(<MemberRoleMcpCandidate context={context} disabled={false} canInspectRoles onAdopt={vi.fn()}/>);
 fireEvent.click(screen.getByRole('button',{name:'AIのロール候補を確認'}));
 fireEvent.click(screen.getByRole('button',{name:'比較用の現在値を確認'}));
 expect(screen.queryByRole('checkbox',{name:'危険'})).toBeNull();
 fireEvent.click(await screen.findByRole('checkbox',{name:'通常'}));
 const link=screen.getByRole('link',{name:'通常の権限内容を確認'});
 expect(link.getAttribute('href')).toBe('/app/settings/roles?role='+b);
 const preview=(screen.getByLabelText('比較用JSON（現在値・選択対象）') as HTMLTextAreaElement).value;
 expect(preview).not.toContain(c);expect(preview).not.toContain('通常');
 await act(async()=>fireEvent.click(screen.getByRole('button',{name:'比較用JSONをコピー'})));
 expect(await screen.findByText('コピーできませんでした。表示されたJSONを選択してコピーしてください。')).toBeTruthy();
 expect((screen.getByLabelText('比較用JSON（現在値・選択対象）') as HTMLTextAreaElement).readOnly).toBe(true);
});
