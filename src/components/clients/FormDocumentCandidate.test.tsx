// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { FormDocumentCandidate } from './FormDocumentCandidate';
import { parseFormDocumentCandidate, planDocumentForm } from '../../../supabase/functions/_shared/form-document-candidate';
import { generateKeyMap, convertDataToReadable } from '@/utils/templateHelper';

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
it('protects generated duplicate-suffix and historical detail export keys',()=>{
  const existing=[{...old,id:'one',label:'A'},{...old,id:'two',label:'A'}];
  expect(generateKeyMap(existing)).toEqual({one:'A',two:'A_2'});
  const candidateRows=['A_2','A_2_詳細','A_詳細','New','New_詳細'].map(label=>({kind:'question',evidence:'p1',field:{label,type:'text',required:false}}));
  const plan=planDocumentForm(parseFormDocumentCandidate({version:1,rows:candidateRows}),existing);
  expect(plan.map(p=>p.status)).toEqual(['conflict','conflict','conflict','append','conflict']);
  const appended=[...existing,{...old,id:'new',label:'New'}];
  const before={one:0,two:null,two_detail:'historical detail'};
  expect(convertDataToReadable(before,existing)).toEqual({A:0,A_2:null,A_2_詳細:'historical detail'});
  expect(convertDataToReadable(before,appended)).toEqual(convertDataToReadable(before,existing));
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

it('requires independent field selection for each client and holds an unconfirmed save',async()=>{
  const source={version:1,rows:[
    {kind:'question',evidence:'p1 row1',field:{label:'A1',type:'text',required:true}},
    {kind:'question',evidence:'p1 row2',field:{label:'B1',type:'text',required:false}},
  ]};
  for(const [label,save] of [['A1',vi.fn(async()=>true)],['B1',vi.fn(async()=>false)]] as const){
    const ui=render(<FormDocumentCandidate base={[old]} disabled={false} onSave={save}/>);
    fireEvent.click(screen.getByRole('button',{name:'帳票から設問候補を確認'}));
    fireEvent.change(screen.getByRole('textbox',{name:'設問候補JSON'}),{target:{value:JSON.stringify(source)}});
    fireEvent.click(screen.getByRole('button',{name:'差分を確認'}));
    expect((screen.getByRole('button',{name:'0件の設問を追加して保存'}) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox',{name:label}));
    fireEvent.click(screen.getByRole('button',{name:'1件の設問を追加して保存'}));
    await waitFor(()=>expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0]).toEqual([[expect.objectContaining({label})]]);
    if(label==='B1'){
      await waitFor(()=>expect((screen.getByRole('button',{name:'1件の設問を追加して保存'}) as HTMLButtonElement).disabled).toBe(true));
      fireEvent.click(screen.getByRole('button',{name:'1件の設問を追加して保存'}));
      expect(save).toHaveBeenCalledTimes(1);
    }
    ui.unmount();
  }
});

it('edits only a new candidate before saving; repeats compatibility check against existing tags',async()=>{
  const save=vi.fn(async()=>true);
  render(<FormDocumentCandidate base={[old]} disabled={false} onSave={save}/>);
  fireEvent.click(screen.getByRole('button',{name:'帳票から設問候補を確認'}));
  fireEvent.change(screen.getByRole('textbox',{name:'設問候補JSON'}),{target:{value:JSON.stringify(candidate)}});
  fireEvent.click(screen.getByRole('button',{name:'差分を確認'}));
  expect(screen.getAllByRole('button',{name:'追加候補を編集'})).toHaveLength(1);
  fireEvent.click(screen.getByRole('button',{name:'追加候補を編集'}));
  fireEvent.change(screen.getByRole('textbox',{name:'設問名'}),{target:{value:'既存'}});
  fireEvent.click(screen.getByRole('button',{name:'候補の差分を更新'}));
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.getByRole('button',{name:'0件の設問を追加して保存'})).toHaveProperty('disabled',true);
  fireEvent.click(screen.getByRole('button',{name:'追加候補を編集'}));
  fireEvent.change(screen.getByRole('textbox',{name:'設問名'}),{target:{value:'追加（修正済）'}});
  fireEvent.click(screen.getByRole('button',{name:'候補の差分を更新'}));
  expect(screen.getAllByText('数値 ／ 必須')).toHaveLength(2);
  fireEvent.click(screen.getByRole('checkbox',{name:'追加（修正済）'}));
  fireEvent.click(screen.getByRole('button',{name:'1件の設問を追加して保存'}));
  await waitFor(()=>expect(save).toHaveBeenCalledWith([expect.objectContaining({label:'追加（修正済）',type:'number',required:true})]));
});
