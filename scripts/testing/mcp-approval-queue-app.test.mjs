import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { approvalQueueHtml } from '../../supabase/functions/_shared/mcp-approval-queue-app.ts';

const org = '00000000-0000-4000-8000-000000000001';
const ids = ['00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000003'];
const batch = '00000000-0000-4000-8000-000000000004';
const input = { organization_id:org,start_date:'2027-01-01',end_date:'2027-01-31' };
const rows = ids.map((id,i)=>({ id,client_id:'00000000-0000-4000-8000-00000000001'+i,helper_id:'00000000-0000-4000-8000-00000000002'+i,service_date:'2027-01-02',start_at:'2027-01-01T16:00:00Z',end_at:'2027-01-01T16:30:00Z',status:i===0?'pending':'remanded' }));
const output = { start_date:input.start_date,end_date:input.end_date,status:null,counts:{pending:1,remanded:1},records:rows,has_more:false,limit:50,offset:0 };
const expected = { organization_id:org,records:ids.map(record_id=>({record_id,expected_version:7})),transition:'approve' };
const url = 'https://example.invalid/app/mcp-record-transition-batch/'+batch;

async function mount(browser,width,mode='normal') {
  const page = await browser.newPage({ viewport:{width,height:900} });
  const errors = [];
  page.on('pageerror',err=>errors.push(err.message));
  await page.route('**/*',route=>route.abort());
  await page.setContent('<iframe title="CareRecord" sandbox="allow-scripts" style="width:100%;height:850px;border:0"></iframe>');
  await page.evaluate(({html,input,output,rows,batch,url,mode})=>{
    const iframe=document.querySelector('iframe');
    window.calls=[];window.step=0;window.approved=false;
    const send=(data)=>iframe.contentWindow.postMessage({jsonrpc:'2.0',...data},'*');
    window.addEventListener('message',event=>{
      if(event.source!==iframe.contentWindow)return;
      const m=event.data;
      if(m.method==='ui/initialize')send({id:m.id,result:{protocolVersion:'2026-01-26',hostCapabilities:mode==='readonly'?{}:mode==='noopen'?{serverTools:{}}:{serverTools:{},openLinks:{}},hostContext:mode==='hosttheme'?{theme:'dark',styles:{variables:{'--color-background-primary':'light-dark(#ffffff,#252525)','--color-text-primary':'light-dark(#171717,#fafafa)','--color-text-secondary':'#bdbdbd','--color-background-inverse':'#d5d5d5','--color-text-inverse':'#202020'}}}:{theme:'light'}}});
      if(m.method==='ui/notifications/initialized'){
        send({method:'ui/notifications/tool-input',params:{arguments:input}});
        send({method:'ui/notifications/tool-result',params:mode==='readerror'?{isError:true}:{structuredContent:output}});
      }
      if(m.method==='tools/call'){
        window.calls.push(m.params);
        let data;
        if(m.params.name==='list_approval_queue'){data={...output,offset:m.params.arguments.offset,limit:m.params.arguments.limit};}
        if(m.params.name==='list_records'){
          window.approved=true;
          data={records:rows.map(r=>({...r,status:'approved'})),has_more:m.params.arguments.offset===0,limit:50,offset:m.params.arguments.offset};
          if(mode==='approvederror')data={records:rows,has_more:false,limit:50,offset:0};
        }
        if(m.params.name==='get_record'){
          const row=rows.find(r=>r.id===m.params.arguments.record_id);
          data={record:{...row,service_date:row.id===rows[0].id?null:row.service_date,current_version:7,status:mode==='changed'||window.approved?'approved':row.status,values:{notes:'合成記録の原本'}}};
        }
        if(m.params.name==='check_record_quality'){
          if(mode==='qualityerror'){send({id:m.id,error:{code:-32000,message:'synthetic'}});return}
          data={check:{record_id:m.params.arguments.record_id,current_version:mode==='qualitychanged'?8:7,status:'needs_confirmation',issues:['予定と実績の日時が異なります。理由を確認してください'],note:'確認可能な予定との比較'}};
        }
        if(m.params.name==='prepare_record_transition'){
          data={status:'confirmation_required',proposal_id:batch,expires_at:'2027-01-02T12:00:00Z',review_url:url.replace('transition-batch','transition')};
        }
        if(m.params.name==='get_record_transition_result'){
          data={result:{status:mode==='singlewrong'?'approved':window.approved?'remanded':'approved',report_id:mode==='singlewrong'?rows[1].id:rows[0].id,version:mode==='singleversionwrong'?8:7,replayed:false}};
        }
        if(m.params.name==='prepare_record_transition_batch'){
          if(mode==='prepareerror'){send({id:m.id,error:{code:-32000,message:'synthetic'}});return}
          data={status:'confirmation_required',count:2,batch_id:batch,expires_at:'2027-01-02T12:00:00Z',review_url:mode==='badlink'?'https://untrusted.invalid/app/mcp-record-transition-batch/'+batch:url};
        }
        if(m.params.name==='get_record_transition_batch_result'){
          window.step++;
          data={result:window.step===1?null:{status:'completed',count:2,items:rows.map(r=>({status:window.approved?'remanded':'approved',report_id:mode==='batchwrong'?rows[0].id:r.id,version:mode==='batchversionwrong'&&r.id===rows[1].id?8:7}))}};
        }
        send({id:m.id,result:{structuredContent:data}});
      }
      if(m.method==='ui/open-link'){window.calls.push(m);send({id:m.id,result:mode==='linkdenied'?{isError:true}:{}})}
    });
    iframe.srcdoc=html;
  },{html:approvalQueueHtml('https://example.invalid'),input,output,rows,batch,url,mode});
  const frame = page.frameLocator('iframe');
  return {page,frame,errors};
}

async function selectBoth(frame) {
  await frame.getByRole('checkbox').first().check();
  await frame.getByRole('checkbox').nth(1).check();
  await frame.getByRole('button',{name:'2件の内容を確認'}).click();
}
test('actual resource through a synthetic sandbox host: 2 widths, exact fixed proposal, Web fallback, official result',async t=>{
  const browser = await chromium.launch({headless:true});
  t.after(()=>browser.close());
  for (const width of [1280,390]) await t.test(String(width),async()=>{
    const {page,frame,errors}=await mount(browser,width,width===390?'hosttheme':'normal');
    try{
      await frame.getByText('未承認 1件　差戻し 1件').waitFor();
      assert.equal(await frame.locator('body').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
      assert.deepEqual(await frame.locator('html').evaluate(e=>[getComputedStyle(e).backgroundColor,getComputedStyle(e).color,getComputedStyle(e).colorScheme]),width===390?['rgb(37, 37, 37)','rgb(250, 250, 250)','dark']:['rgb(255, 255, 255)','rgb(32, 33, 36)','light']);
      assert.equal(await frame.getByRole('button',{name:'0件の内容を確認'}).evaluate(e=>getComputedStyle(e).backgroundColor),width===390?'rgb(213, 213, 213)':'rgb(34, 85, 204)');
      assert.equal(await frame.getByText('利用者 00000010 ／ 担当 00000020').count(),1);
      assert.equal(await frame.getByText('利用者 00000011 ／ 担当 00000021').count(),1);
      await selectBoth(frame);
      await frame.getByText('2件の承認案').waitFor();
      assert.equal((await page.evaluate(()=>window.calls)).length,4);
      await frame.getByRole('button',{name:'本人確認用の案を作成'}).click();
      await frame.getByRole('heading',{name:'本人確認待ち 2件'}).waitFor();
      assert.deepEqual((await page.evaluate(()=>window.calls))[4],{name:'prepare_record_transition_batch',arguments:expected});
      assert.equal(await frame.getByRole('textbox',{name:'本人確認の正規URL'}).count(),0);
      await frame.getByRole('button',{name:'CareRecordで本人確認'}).click();
      await frame.getByText('CareRecordで本人確認した後、処理結果を確認してください。').waitFor();
      assert.equal((await page.evaluate(()=>window.calls))[5].params.url,url);
      await frame.getByRole('button',{name:'処理結果を確認'}).click();
      await frame.getByText('結果を確認できません。未処理とは断定できません。再実行せず結果を照会してください。').waitFor();
      await frame.getByRole('button',{name:'処理結果を確認'}).click();
      await frame.getByRole('heading',{name:'承認済み 2件'}).waitFor();
      assert.equal((await page.evaluate(()=>window.calls)).filter(c=>c.name==='prepare_record_transition_batch').length,1);
      assert.deepEqual(errors,[]);
    }finally{await page.close()}
  });
  for (const mode of ['readonly','readerror','changed','prepareerror','badlink','linkdenied','noopen']) await t.test(mode,async()=>{
    const {page,frame,errors}=await mount(browser,390,mode);
    try{
      if(mode==='readonly'){
        await frame.getByText('このホストでは操作できません。会話またはCareRecordから確認してください。').waitFor();
        assert.equal(await frame.getByRole('checkbox').first().isDisabled(),true);
      }else if(mode==='readerror'){
        await frame.getByText('記録を取得できません。正常な0件とは異なります。会話から再検索してください。').waitFor();
        assert.equal(await frame.getByRole('checkbox').count(),0);
      }else{
        await selectBoth(frame);
        if(mode==='changed'){
          await frame.getByText('記録を確認できません。対象・状態が変わった場合は会話から最新の一覧を取得してください。').waitFor();
          assert.equal(await frame.getByRole('button',{name:'本人確認用の案を作成'}).count(),0);
        }else{
          await frame.getByRole('button',{name:'本人確認用の案を作成'}).click();
          if(mode==='prepareerror'){
            await frame.getByText('案の作成結果が不明です。重複作成を防ぐため再送しません。').waitFor();
            assert.equal(await frame.getByRole('button',{name:'本人確認用の案を作成'}).count(),0);
          }else if(mode==='linkdenied'||mode==='noopen'){
            if(mode==='noopen'){
              assert.equal(await frame.getByRole('button',{name:'CareRecordで本人確認'}).count(),0);
              await frame.getByText('開けない場合はURLを選択・コピーし、ご自身のブラウザのアドレス欄に貼り付けて開いてください。').waitFor();
            }else{
            await frame.getByRole('button',{name:'CareRecordで本人確認'}).click();
            await frame.getByText('リンクを開けません。下の正規URLをコピーし、ブラウザで開いてください。').waitFor();
            assert.equal(await frame.getByText('CareRecordで本人確認した後、処理結果を確認してください。').count(),0);
            }
            const field=frame.getByRole('textbox',{name:'本人確認の正規URL'});
            assert.equal(await field.inputValue(),url);
            assert.equal(await field.evaluate(e=>e.readOnly),true);
            await frame.getByRole('button',{name:'URLを選択'}).click();
            assert.deepEqual(await field.evaluate(e=>[e.selectionStart,e.selectionEnd,e.value.slice(e.selectionStart,e.selectionEnd),document.activeElement===e]),[0,url.length,url,true]);
            assert.equal(await frame.getByRole('button',{name:'処理結果を確認'}).isEnabled(),true);
          }else{
            await frame.getByText('本人確認リンクを取得できません。会話で正規のリンクを確認してください。').waitFor();
            assert.equal(await frame.getByRole('textbox',{name:'本人確認の正規URL'}).count(),0);
            assert.equal(await frame.getByRole('button',{name:'CareRecordで本人確認'}).count(),0);
          }
        }
      }
      assert.deepEqual(errors,[]);
    }finally{await page.close()}
  });
});

// R3 changed behavior only: explicit approved-list, quality evidence, single/batch and common reasons.
test('R3 selection, quality evidence and remand/approval result identity',async t=>{
  const browser=await chromium.launch({headless:true});
  t.after(()=>browser.close());
  for(const [width,kind,count,mode] of [[1280,'remand',2,'normal'],[390,'remand',1,'normal'],[390,'approve',1,'normal'],[390,'approve',1,'qualityerror'],[390,'approve',1,'qualitychanged'],[390,'approve',1,'singlewrong'],[390,'approve',1,'singleversionwrong'],[390,'remand',2,'batchversionwrong'],[390,'remand',2,'batchwrong'],[390,'remand',1,'approvederror']]) await t.test([width,kind,count,mode].join(':'),async()=>{
    const {page,frame,errors}=await mount(browser,width,mode);
    try{
      await frame.getByText('未承認 1件　差戻し 1件').waitFor();
      await frame.getByRole('checkbox').first().check();
      if(kind==='remand'){
        await frame.getByRole('button',{name:'承認済みを差戻し'}).click();
        if(mode==='approvederror'){
          await frame.getByText('承認済み記録を取得できません。0件とは異なります。', {exact:false}).waitFor();
          assert.equal(await frame.getByRole('checkbox').count(),0);return;
        }
        await frame.getByRole('checkbox').first().waitFor();
        assert.equal(await frame.getByRole('checkbox').first().isChecked(),false);
        assert.equal(await frame.getByText('承認済み記録の総件数は未取得です。',{exact:false}).count(),1);
        assert.deepEqual((await page.evaluate(()=>window.calls))[0],{name:'list_records',arguments:{organization_id:org,start_date:input.start_date,end_date:input.end_date,status:'approved',limit:50,offset:0}});
        if(width===1280){
          await frame.getByRole('checkbox').first().check();
          await frame.getByRole('button',{name:'次のページ'}).click();
          await frame.getByText('表示中 51〜52件').waitFor();
          assert.equal(await frame.getByRole('checkbox').first().isChecked(),false);
          assert.equal((await page.evaluate(()=>window.calls)).at(-1).arguments.offset,50);
          await frame.getByRole('button',{name:'前のページ'}).click();
          await frame.getByText('表示中 1〜2件（続きあり）').waitFor();
        }
      }
      await frame.getByRole('checkbox').first().check();
      if(count===2)await frame.getByRole('checkbox').nth(1).check();
      await frame.getByRole('button',{name:count+'件の内容を確認'}).click();
      await frame.getByRole('heading',{name:count+'件の'+(kind==='remand'?'差戻し':'承認')+'案'}).waitFor();
      assert.equal(await frame.locator('body').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
      assert.equal(await frame.getByText(['qualityerror','qualitychanged'].includes(mode)?'品質点検を取得できません。未確認です。':'予定と実績の日時が異なります。理由を確認してください').count(),count);
      await frame.getByText('現在の原本（参照できる本文）').first().click();
      await frame.getByText('合成記録の原本',{exact:false}).first().waitFor();
      const create=frame.getByRole('button',{name:'本人確認用の案を作成'});
      if(kind==='remand'){
        assert.equal(await create.isDisabled(),true);
        await frame.getByRole('textbox',{name:'差戻し理由（選択した全件に適用）'}).fill('   ');
        assert.equal(await create.isDisabled(),true);
        await frame.getByRole('textbox',{name:'差戻し理由（選択した全件に適用）'}).fill(' 日時を確認 ');
      }
      await create.click();
      await frame.getByRole('heading',{name:'本人確認待ち '+count+'件'}).waitFor();
      const expectedArgs={organization_id:org,transition:kind,...(kind==='remand'?{reason:'日時を確認'}:{}),...(count===2?{records:ids.map(record_id=>({record_id,expected_version:7}))}:{record_id:ids[0],expected_version:7})};
      const calls=await page.evaluate(()=>window.calls);
      assert.deepEqual(calls.at(-1),{name:count===2?'prepare_record_transition_batch':'prepare_record_transition',arguments:expectedArgs});
      assert.equal(await frame.getByRole('textbox',{name:'本人確認の正規URL'}).count(),0);
      await frame.getByRole('button',{name:'CareRecordで本人確認'}).click();
      await frame.getByText('CareRecordで本人確認した後、処理結果を確認してください。').waitFor();
      assert.equal((await page.evaluate(()=>window.calls)).at(-1).params.url,count===2?url:url.replace('transition-batch','transition'));
      await frame.getByRole('button',{name:'処理結果を確認'}).click();
      if(count===2){
        await frame.getByText('結果を確認できません。未処理とは断定できません。再実行せず結果を照会してください。').waitFor();
        await frame.getByRole('button',{name:'処理結果を確認'}).click();
      }
      if(mode.endsWith('wrong')){
        await frame.getByText('結果を確認できません。未処理とは断定できません。再実行せず結果を照会してください。').waitFor();
        assert.equal(await frame.getByRole('heading',{name:'本人確認待ち '+count+'件'}).count(),1);
      }else await frame.getByRole('heading',{name:(kind==='remand'?'差戻し':'承認済み')+' '+count+'件'}).waitFor();
      assert.equal((await page.evaluate(()=>window.calls)).filter(c=>c.name?.startsWith('prepare_record_transition')).length,1);
      assert.deepEqual(errors,[]);
    }finally{await page.close()}
  });
});

test('same-time different targets expose references and exact Web original, pending refresh clears selection',async t=>{
  const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
  const {page,frame}=await mount(browser,390);
  try{
    const buttons=frame.getByRole('button',{name:'CareRecordで対象を確認'});
    await buttons.nth(1).click();
    await page.waitForFunction(()=>window.calls.length===1);
    assert.equal((await page.evaluate(()=>window.calls))[0].params.url,'https://example.invalid/app/record/'+rows[1].client_id+'?reportId='+rows[1].id);
    await frame.getByRole('checkbox').first().check();
    await frame.getByRole('button',{name:'一覧を再取得'}).click();
    await frame.getByText('最新の一覧から対象を選択してください。').waitFor();
    assert.equal(await frame.getByRole('checkbox').first().isChecked(),false);
    assert.equal((await page.evaluate(()=>window.calls)).at(-1).name,'list_approval_queue');
  }finally{await page.close()}
});
