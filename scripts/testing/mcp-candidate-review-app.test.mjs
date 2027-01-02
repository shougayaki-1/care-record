import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { candidateReviewHtml } from '../../supabase/functions/_shared/mcp-candidate-review-app.ts';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const org=id(1), ids=[id(2),id(3)], time='2027-01-02T00:00:00Z', origin='https://example.invalid';
const rows=ids.map((candidate_id,i)=>({candidate_id,created_at:time,status:'pending_review',source_file_name:'synthetic-'+(i+1)+'.pdf',review_available:true}));
const item={...rows[0],payload:{meta:{date:'2027-01-02'},values:{note:'合成候補'},warnings:['time missing','uncertain handwritten remark'],confidence:'high'},review_url:origin+'/app/ai-candidates?candidate_id='+ids[0]};
test('candidate review resource: selected detail only, exact existing Web link, provenance readback',async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 for(const mode of ['wide','mobile','foreign','mismatch','readonly','single','both','noopen','linkdenied','firstcompleted'])await t.test(mode,async()=>{
  const page=await browser.newPage({viewport:{width:mode==='wide'?1280:390,height:900}});
  try{
   await page.route('**/*',r=>r.abort());
   await page.setContent('<iframe sandbox="allow-scripts" style="width:100%;height:850px;border:0"></iframe>');
   await page.evaluate(({html,org,rows,item,mode})=>{
    const f=document.querySelector('iframe');window.calls=[];let reads=0;
    const send=m=>f.contentWindow.postMessage({jsonrpc:'2.0',...m},'*');
    window.addEventListener('message',e=>{
     if(e.source!==f.contentWindow)return;const m=e.data;
     if(m.method==='ui/initialize')send({id:m.id,result:{protocolVersion:'2026-01-26',hostCapabilities:mode==='readonly'?{}:mode==='noopen'?{serverTools:{}}:{serverTools:{},openLinks:{}}}});
     if(m.method==='ui/notifications/initialized'){
      send({method:'ui/notifications/tool-input',params:{arguments:mode==='single'?{organization_id:org,candidate_id:item.candidate_id}:{organization_id:org,limit:20,offset:0}}});
      send({method:'ui/notifications/tool-result',params:{structuredContent:mode==='single'?item:{status:'pending_list',items:rows,limit:20,offset:0,has_more:false}}});
     }
     if(m.method==='tools/call'){
      window.calls.push(m.params);reads++;
      const data=mode==='both'&&m.params.arguments.candidate_id===rows[1].candidate_id?{status:'unavailable',candidate_id:rows[1].candidate_id}:mode==='foreign'?{...item,review_url:'https://foreign.invalid/app/ai-candidates?candidate_id='+item.candidate_id}:mode==='mismatch'?{...item,candidate_id:rows[1].candidate_id}:reads===1&&mode!=='firstcompleted'?item:{status:'record_created',candidate_id:item.candidate_id,report_id:org,report_status:'approved',reviewed_at:item.created_at};
      send({id:m.id,result:{structuredContent:data}});
     }
     if(m.method==='ui/open-link'){window.calls.push(m.params);send({id:m.id,result:mode==='linkdenied'?{isError:true}:{}})}
    });
    f.srcdoc=html;
   },{html:candidateReviewHtml(origin),org,rows,item,mode});
   const frame=page.frameLocator('iframe');
   if(mode==='single'){await frame.getByRole('heading',{name:'原本確認待ち'}).waitFor();assert.equal(await frame.getByRole('textbox').count(),0);assert.equal(await frame.getByRole('button',{name:'CareRecordでこの候補を確認'}).count(),1);return}
   await frame.getByText('確認待ち候補 2件表示中。正式記録の件数ではありません。').waitFor();
   if(mode==='readonly'){assert.equal(await frame.getByRole('checkbox').first().isDisabled(),true);return}
   await frame.getByRole('checkbox').first().check();
   if(mode==='both'){
     await frame.getByRole('checkbox').nth(1).check();
     await frame.getByRole('button',{name:'2件の候補を確認'}).click();
     await frame.getByRole('heading',{name:'状態未確認'}).waitFor();
     assert.deepEqual((await page.evaluate(()=>window.calls)).map(x=>x.arguments.candidate_id),ids);
     assert.equal(await frame.getByRole('textbox').count(),0);assert.equal(await frame.getByRole('button',{name:'CareRecordでこの候補を確認'}).count(),1);
     return;
   }
   await frame.getByRole('button',{name:'1件の候補を確認'}).click();
   await page.waitForFunction(()=>window.calls.length===1);
   assert.deepEqual((await page.evaluate(()=>window.calls))[0],{name:'review_import_candidates',arguments:{organization_id:org,candidate_id:ids[0]}});
   if(mode==='firstcompleted'){
     await frame.getByRole('heading',{name:'正式記録の作成を確認'}).waitFor();
     await frame.getByText('前回取得した一覧・処理済みを除外：1件表示中。正式記録の件数ではありません。').waitFor();
     await frame.getByText('1件を個別に照会しました。正式処理はCareRecordで原本と照合してください。').waitFor();
     assert.equal(await frame.getByRole('checkbox').count(),1);
     assert.equal(await frame.getByRole('button',{name:'0件の候補を確認'}).isDisabled(),true);
     assert.equal(await frame.getByRole('button',{name:'CareRecordでこの候補を確認'}).count(),0);
     assert.equal((await page.evaluate(()=>window.calls)).length,1);
     return;
   }
   if(mode==='mismatch'){await frame.getByRole('heading',{name:'再照会できません'}).waitFor();assert.equal(await frame.getByRole('textbox').count(),0)}
   else{
    await frame.getByRole('heading',{name:'原本確認待ち'}).waitFor();
    assert.equal(await frame.getByText('時刻が未入力です。原本を確認してください。',{exact:true}).count(),1);
    assert.equal(await frame.getByText('uncertain handwritten remark',{exact:true}).count(),1);
    assert.equal(await frame.getByText('time missing',{exact:true}).count(),0);
    assert.equal(await frame.getByText('候補 '+ids[0].slice(-8),{exact:false}).count(),1);
    assert.equal(await frame.getByText('候補ID：'+ids[0],{exact:true}).isVisible(),false);
    assert.equal(await frame.locator('body').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
    if(mode==='foreign')assert.equal(await frame.getByRole('textbox').count(),0);
    else{
     if(mode==='noopen'){assert.equal(await frame.getByRole('textbox').inputValue(),item.review_url);return}
     assert.equal(await frame.getByRole('textbox').count(),0);
     await frame.getByRole('button',{name:'CareRecordでこの候補を確認'}).click();
     await page.waitForFunction(()=>window.calls.length===2);
     assert.equal((await page.evaluate(()=>window.calls))[1].url,item.review_url);
     if(mode==='linkdenied'){await frame.getByRole('textbox').waitFor();assert.equal(await frame.getByRole('textbox').inputValue(),item.review_url);return}
     await frame.getByRole('button',{name:'処理結果を再確認'}).click();
     await frame.getByRole('heading',{name:'正式記録の作成を確認'}).waitFor();
     assert.equal(await frame.getByRole('checkbox').count(),1);
     await frame.getByText('前回取得した一覧・処理済みを除外：1件表示中。正式記録の件数ではありません。').waitFor();
     assert.equal((await page.evaluate(()=>window.calls)).filter(x=>x.name==='review_import_candidates').length,2);
    }
   }
   assert.ok((await page.evaluate(()=>window.calls)).every(x=>!x.name||x.name==='review_import_candidates'));
  }finally{await page.close()}
 });
});
