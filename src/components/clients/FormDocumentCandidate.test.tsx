// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { FormDocumentCandidate } from './FormDocumentCandidate';
import { parseFormDocumentCandidate, planDocumentForm } from '../../../supabase/functions/_shared/form-document-candidate';
import { generateKeyMap } from '@/utils/templateHelper';

afterEach(cleanup);
const old = {id:'known',label:'既存',type:'text' as const,required:false};
const candidate = {version:1,rows:[
  {kind:'question',evidence:'p1 row1',existingId:'known',field:{label:'既存',type:'text',required:false}},
  {kind:'question',evidence:'p1 row2',field:{label:'追加',type:'number',required:true}},
  {kind:'question',evidence:'p1 row3',existingId:'known',field:{label:'変更',type:'number',required:true}},
  {kind:'fixed',evidence:'p1 row4',label:'日付',reason:'通常記録の日時'},
  {kind:'unsupported',evidence:'p1 row5',label:'条件式',reason:'現行フォームにない'},
]};
it('preserves IDs and tags while distinguishing unsupported, existing, conflict and new questions',()=>{
  const plan=planDocumentForm(parseFormDocumentCandidate(candidate),[old]);
  expect(plan.map(p=>p.status)).toEqual(['unchanged','append','conflict','fixed','unsupported']);
  expect(generateKeyMap([old,{id:'new',label:'追加',type:'number',required:true}]).known).toBe(generateKeyMap([old]).known);
  expect(()=>parseFormDocumentCandidate({version:1,rows:[{...candidate.rows[1],field:{label:'x',type:'select',required:true,options:''}}]})).toThrow();
});
it('previews candidates and saves only explicitly selected append fields',async()=>{
  const save=vi.fn(async()=>true);
  render(<FormDocumentCandidate base={[old]} disabled={false} onSave={save}/>);
  fireEvent.click(screen.getByRole('button',{name:'帳票から設問候補を確認'}));
  fireEvent.change(screen.getByRole('textbox',{name:'設問候補JSON'}),{target:{value:JSON.stringify(candidate)}});
  fireEvent.click(screen.getByRole('button',{name:'差分を確認'}));
  expect((screen.getByRole('button',{name:'0件の設問を追加して保存'}) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  fireEvent.click(screen.getByRole('checkbox',{name:'追加'}));
  fireEvent.click(screen.getByRole('button',{name:'1件の設問を追加して保存'}));
  await waitFor(()=>expect(save).toHaveBeenCalledTimes(1));
  expect(save.mock.calls[0]).toEqual([[expect.objectContaining({label:'追加',type:'number',required:true,id:expect.any(String)})]]);
});
