import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { statisticsHandoff, statisticsHtml } from '../../supabase/functions/_shared/mcp-statistics-app.ts';

const organization_id='00000000-0000-4000-8000-000000000001',month='2027-01',origin='https://example.invalid';
const byStaff={plannedHours:16,actualHours:18,serviceHours:14,travelHours:2,internalHours:2,pending:2,remanded:1};
const byClient={plannedHours:8,actualHours:8,serviceHours:7,travelHours:1,internalHours:0,pending:1,remanded:0};
const result={organization_id,month,byStaff,byClient,web_views:statisticsHandoff(origin,organization_id,month)};
test('MCP statistics renders bounded aggregate, toggles comparison axis and opens same-scope Web detail',async t=>{
  const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
  for(const mode of ['wide','mobile','noopen','invalid','error','foreign','prior','prior-denied']) await t.test(mode,async()=>{
    const page=await browser.newPage({viewport:{width:mode==='wide'?1280:390,height:900}});
    try{
      await page.route('**/*',r=>r.abort());
      await page.setContent('<iframe sandbox="allow-scripts" style="border:0;width:100%;height:850px"></iframe>');
      await page.evaluate(({html,result,prior,mode})=>{
        const f=document.querySelector('iframe');window.calls=[];
        const send=m=>f.contentWindow.postMessage({jsonrpc:'2.0',...m},'*');
        window.addEventListener('message',e=>{
          if(e.source!==f.contentWindow)return;const m=e.data;
          if(m.method==='ui/initialize')send({id:m.id,result:{protocolVersion:'2026-01-26',hostCapabilities:mode==='noopen'?{}:{openLinks:{},...(['prior','prior-denied'].includes(mode)?{serverTools:{}}:{})},hostContext:{}}});
          if(m.method==='ui/notifications/initialized'){
            send({method:'ui/notifications/tool-input',params:{arguments:{organization_id:result.organization_id,month:result.month}}});
            const value=mode==='invalid'?{...result,month:'2026-12'}:mode==='foreign'?{...result,web_views:{staff:'https://foreign.invalid/app/statistics',client:'https://foreign.invalid/app/statistics',variance:'https://foreign.invalid/app/statistics'}}:result;
            send({method:'ui/notifications/tool-result',params:mode==='error'?{isError:true}:{structuredContent:value}});
          }
          if(m.method==='ui/open-link'){window.calls.push(m);send({id:m.id,result:{}})}
          if(m.method==='tools/call'){window.calls.push(m);send({id:m.id,result:mode==='prior-denied'?{isError:true}:{structuredContent:prior}});}
        });
        f.srcdoc=html;
      },{html:statisticsHtml(origin),result,prior:{...result,month:'2026-12',byClient:{...byClient,actualHours:5},web_views:statisticsHandoff(origin,organization_id,'2026-12')},mode});
      const frame=page.frameLocator('iframe');
      if(mode==='invalid'||mode==='error'){
        await frame.getByText(/集計を取得できません/).waitFor();assert.equal(await frame.getByRole('button').count(),0);
      }else{
        await frame.getByText('18 時間',{exact:true}).waitFor();
        assert.equal(await frame.locator('body').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
        assert.equal(await frame.getByRole('button',{name:'職員単位の合計'}).getAttribute('aria-pressed'),'true');
        await frame.getByRole('button',{name:'利用者単位の合計'}).click();
        await frame.getByText('0 時間',{exact:true}).first().waitFor();
        assert.equal(await frame.getByRole('button',{name:'利用者単位の合計'}).getAttribute('aria-pressed'),'true');
        if(mode==='foreign'){assert.equal(await frame.getByRole('textbox').count(),0)}
        else{
          const field=frame.locator('textarea[aria-label="CareRecordで明細・CSVの正規URL"]');
          assert.equal(await field.inputValue(),result.web_views.client);
          if(mode!=='noopen'){
            await frame.getByRole('button',{name:'CareRecordで明細・CSV'}).click();
            await page.waitForFunction(()=>window.calls.length===1);
            assert.equal((await page.evaluate(()=>window.calls))[0].params.url,result.web_views.client);
          }else assert.equal(await frame.getByRole('button',{name:'CareRecordで明細・CSV'}).count(),0);
        }
      }
      if(['prior','prior-denied'].includes(mode)){
        await frame.getByRole('button',{name:'前月と比較'}).click();
        await page.waitForFunction(()=>window.calls.filter(m=>m.method==='tools/call').length===1);
        const call=(await page.evaluate(()=>window.calls)).find(m=>m.method==='tools/call');
        assert.deepEqual(call.params,{name:'get_monthly_statistics',arguments:{organization_id,month:'2026-12'}});
        if(mode==='prior') {await frame.getByText('+3 時間',{exact:true}).waitFor();assert.equal(await frame.locator('textarea[aria-label="CareRecordで前月の明細・CSVの正規URL"]').inputValue(),statisticsHandoff(origin,organization_id,'2026-12').client)}
        else {await frame.getByText(/前月の集計を確認できません/).waitFor();assert.equal(await frame.getByText(/前月からの実績差/).count(),0)}
      }else assert.equal((await page.evaluate(()=>window.calls)).filter(m=>m.method==='tools/call').length,0);
    }finally{await page.close()}
  });
});
