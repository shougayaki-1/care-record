// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RecordMcpReceipt, type PrefillReceipt } from './RecordMcpReceipt';

const receipt:PrefillReceipt={record_id:'synthetic-id',revision_id:'synthetic-revision',current_version:2,requested_status:'pending',replayed:false};
afterEach(()=>{cleanup();vi.unstubAllGlobals();Object.defineProperty(navigator,'clipboard',{configurable:true,value:undefined});});
it('copies only the exact canonical receipt after the user clicks',async()=>{
 const writeText=vi.fn(async()=>{});
 Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText}});
 render(<RecordMcpReceipt receipt={receipt}/>);
 expect(writeText).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'保存結果をコピー'}));
 await waitFor(()=>expect(writeText).toHaveBeenCalledWith(JSON.stringify(receipt,null,2)));
 expect(screen.getByRole('status').textContent).toContain('コピーしました');
});
it('opens the read-only receipt when clipboard is unavailable',async()=>{
 Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:vi.fn(async()=>{throw Error('unavailable')})}});
 render(<RecordMcpReceipt receipt={receipt}/>);
 fireEvent.click(screen.getByRole('button',{name:'保存結果をコピー'}));
 await waitFor(()=>expect(screen.getByRole('status').textContent).toContain('選択した保存結果'));
 const input=screen.getByRole('textbox',{name:'AIへの保存結果'}) as HTMLTextAreaElement;
 expect(input.readOnly).toBe(true);
 expect(input.closest('details')?.open).toBe(true);
 expect(input.selectionEnd-input.selectionStart).toBe(JSON.stringify(receipt,null,2).length);
});
