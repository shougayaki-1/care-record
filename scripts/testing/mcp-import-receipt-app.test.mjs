import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { importReceiptHtml } from '../../supabase/functions/_shared/mcp-import-receipt-app.ts';
const id = i => '00000000-0000-4000-8000-'+String(i).padStart(12,'0');
const url = 'https://example.invalid/app/ai-candidates';
const result = { items:[
  {request_id:id(1),status:'submitted',candidate_id:id(2),replayed:false},
  {request_id:id(3),status:'needs_clarification',questions:[{field_id:'date',question:'記録日はいつですか？',options:['原本を見て入力する','このまま送信'],allow_free_text:true}]},
  {request_id:id(4),status:'already_processed',candidate_id:id(5),replayed:true},
  {request_id:id(6),status:'possible_duplicate'},
],review_url:url };
test('receipt through synthetic sandbox host: partial batch, uncertain outcome, and origin-bound handoff',async t=>{
  const browser=await chromium.launch({headless:true});
  t.after(()=>browser.close());
  for(const mode of ['normal','mobile','dark','linkdenied','noopen','foreign','error','invalid','single','replay','correlation']) await t.test(mode,async()=>{
    const page=await browser.newPage({viewport:{width:mode==='normal'?1280:390,height:900}});
    try{
      await page.route('**/*',r=>r.abort());
      await page.setContent('<iframe sandbox="allow-scripts" style="width:100%;height:850px;border:0"></iframe>');
      await page.evaluate(({html,result,mode,url})=>{
        const f=document.querySelector('iframe');
        window.calls=[];
        const send=m=>f.contentWindow.postMessage({jsonrpc:'2.0',...m},'*');
        window.addEventListener('message',e=>{
          if(e.source!==f.contentWindow)return;
          const m=e.data;
          if(m.method==='ui/initialize')send({id:m.id,result:{protocolVersion:'2026-01-26',hostCapabilities:mode==='noopen'?{}:{openLinks:{}},hostContext:mode==='dark'?{theme:'dark',styles:{variables:{'--color-background-primary':'#252525','--color-text-primary':'#fafafa','--color-text-secondary':'#bdbdbd','--color-background-inverse':'#d5d5d5','--color-text-inverse':'#202020'}}}:{}}});
          if(m.method==='ui/notifications/initialized'){
            const value=mode==='foreign'?{...result,review_url:'https://foreign.invalid/app/ai-candidates'}:mode==='invalid'?{...result,items:[{status:'approved'}]}:mode==='replay'?{...result,items:result.items.map((r,i)=>i===0?{...r,replayed:true}:r)}:mode==='correlation'?{...result,items:result.items.slice(0,-1)}:mode==='single'?{status:'submitted',candidate_id:result.items[0].candidate_id,review_url:url}:result;
            if(mode!=='single')send({method:'ui/notifications/tool-input',params:{arguments:{items:result.items.map(r=>({request_id:r.request_id}))}}});
            send({method:'ui/notifications/tool-result',params:mode==='error'?{isError:true}:{structuredContent:value}});
          }
          if(m.method==='ui/open-link'){window.calls.push(m);send({id:m.id,result:mode==='linkdenied'?{isError:true}:{}})}
          if(m.method==='tools/call')window.calls.push(m);
        });
        f.srcdoc=html;
      },{html:importReceiptHtml('https://example.invalid'),result,mode,url});
      const frame=page.frameLocator('iframe');
      if(mode==='error'||mode==='invalid'||mode==='correlation'){
        await frame.getByText('受付結果を確認できません。正式記録の有無は不明です。').waitFor();
        assert.equal(await frame.getByRole('button').count(),0);
      }else{
        await frame.getByText(mode==='replay'?'以前の受付を1件再確認しました。':'1件の候補受付を確認しました。',{exact:false}).waitFor();
        assert.equal(await frame.locator('body').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
        if(mode!=='single'){
          await frame.getByText('追加確認が必要・未送信').waitFor();
          await frame.getByText('記録日はいつですか？').waitFor();
          await frame.getByText('以前の候補は処理済み（結果未確認）').waitFor();
          await frame.getByText('重複の可能性・未送信').waitFor();
        }
        if(['normal','mobile','dark','linkdenied','single','replay'].includes(mode)){
          const linkDetails=frame.locator('details.copy');
          assert.equal(await linkDetails.evaluate(e=>e.open),false);
          if(mode==='dark')assert.equal(await frame.locator('html').evaluate(e=>getComputedStyle(e).colorScheme),'dark');
          if(mode==='normal'||mode==='mobile'){
            const names=await frame.getByRole('heading',{level:3}).allTextContents();
            assert.deepEqual(names.map(x=>x.slice(0,3)),['2件目','4件目','3件目','1件目']);
            assert.deepEqual(await frame.locator('.metric strong').allTextContents(),['3件','1件','4件']);
            assert.equal(await frame.locator('button.primary').evaluate(e=>e.getBoundingClientRect().bottom<700),true);
            assert.equal(await frame.getByText('再試行ID：'+id(1),{exact:true}).isVisible(),false);
            const summary=frame.locator('details:not(.copy)>summary').first();
            await summary.focus();await page.keyboard.press('Enter');
            assert.equal(await summary.evaluate(e=>e.parentNode.open),true);
            await summary.press('Enter');
            assert.equal(await summary.evaluate(e=>e.parentNode.open),false);
          }
          assert.equal(await linkDetails.locator('textarea').inputValue(),url);
          await frame.getByRole('button',{name:'CareRecordで原本と照合'}).click();
          await page.waitForFunction(()=>window.calls.length===1);
          assert.equal((await page.evaluate(()=>window.calls))[0].params.url,url);
          if(mode==='linkdenied'){
            await frame.getByText(/リンクを開けません/).waitFor();
            assert.equal(await linkDetails.evaluate(e=>e.open),true);
            assert.equal(await frame.getByRole('textbox').inputValue(),url);
          }else{
            await linkDetails.locator('summary').focus();await page.keyboard.press('Enter');
            assert.equal(await frame.getByRole('textbox').inputValue(),url);
          }
        }else if(mode==='noopen'){assert.equal(await frame.getByRole('button').count(),0);assert.equal(await frame.getByRole('textbox').inputValue(),url)}
        else {assert.equal(await frame.getByRole('button').count(),0);assert.equal(await frame.getByRole('textbox').count(),0)}
      }
      assert.equal((await page.evaluate(()=>window.calls)).filter(x=>x.method==='tools/call').length,0);
    }finally{await page.close()}
  });
});
