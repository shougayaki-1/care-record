import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { myOverviewHtml } from '../../supabase/functions/_shared/mcp-my-overview-app.ts';

const origin = 'https://fixture.invalid';
const input = { organization_id: '00000000-0000-4000-8000-000000000001', day: '2027-01-02',
  own_payroll_resource_id: '00000000-0000-4000-8000-000000000002' };
const output = { state: 'links_available', day: input.day, payroll: { state: 'available', grossYen: 123456 },
  links: Object.entries({schedule:'/app/shifts/my?month=2027-01',records:'/app/history',attendance:'/app/attendance-v2/me/work?day=2027-01-02',statements:'/app/attendance-v2/me/statements?month=2027-01',permit:'/app/attendance-v2/me/connector'}).map(([kind,path])=>({kind,state:'web_only',url:origin+path})) };
async function mount(browser,width,mode) {
  const page=await browser.newPage({viewport:{width,height:900}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>r.abort());
  await page.setContent('<iframe title="CareRecord" sandbox="allow-scripts" style="width:100%;height:850px;border:0"></iframe>');
  await page.evaluate(({html,input,output,mode})=>{
    const iframe=document.querySelector('iframe');window.calls=[];
    const send=data=>iframe.contentWindow.postMessage({jsonrpc:'2.0',...data},'*');window.send=send;
    window.addEventListener('message',e=>{
      if(e.source!==iframe.contentWindow)return;const m=e.data;
      if(m.method==='ui/initialize')send({id:m.id,result:{protocolVersion:'2026-01-26',hostCapabilities:mode==='noopen'?{}:mode==='read'?{openLinks:{},serverTools:{}}:{openLinks:{}}}});
      if(m.method==='ui/notifications/initialized'){
        send({method:'ui/notifications/tool-input',params:{arguments:input}});
        if(mode==='missing')output.payroll={state:'unavailable'};
        if(mode==='zero')output.payroll={state:'available',grossYen:0};
        if(mode==='wronglink')output.links[0].url='https://untrusted.invalid/app/shifts/my?month=2027-01';
        if(mode==='unverified')output.state='unverified';
        send({method:'ui/notifications/tool-result',params:{structuredContent:output}});
      }
      if(m.method==='ui/open-link'){window.calls.push(m.params);send({id:m.id,result:mode==='denied'?{isError:true}:{}})}
      if(m.method==='tools/call'){window.calls.push(m.params);
        const a=m.params.arguments;send({id:m.id,result:{structuredContent:{state:'available',section:'attendance',start:a.start,end:a.end,hasMore:false,staff_id:'00000000-0000-4000-8000-000000000006',
          rows:[{day:a.start,status:'held',plannedSeconds:3600,workedSeconds:null,paidLeaveSeconds:null,pendingCount:0,leaveStatuses:[],revisedEventStatuses:[]}],
          web_url:'https://fixture.invalid/app/attendance-v2/me/work?day='+a.start,permit_url:null}}})}
    });
    iframe.srcdoc=html;
  },{html:myOverviewHtml(origin),input,output,mode});
  return {page,frame:page.frameLocator('iframe'),errors};
}
test('personal handoff view through actual resource in synthetic MCP Apps host',async t=>{
  const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
  for(const width of [1280,390])await t.test(String(width),async()=>{
    const {page,frame,errors}=await mount(browser,width,'normal');
    try{
      await frame.getByText('123,456円').waitFor();
      await frame.getByText('CareRecordで直接確認する').click();
      assert.equal(await frame.locator('body').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
      assert.equal(await frame.getByText('CareRecordで確認・未取得').count(),5);
      assert.equal(await frame.getByText('締め月・内訳・手取額・支給状況は未取得です。').count(),1);
      await frame.getByRole('button',{name:'自分の勤務・休暇を開く'}).click();
      await page.waitForFunction(()=>window.calls.length===1);
      assert.deepEqual(await page.evaluate(()=>window.calls),[{url:origin+'/app/attendance-v2/me/work?day=2027-01-02'}]);
      await page.evaluate(()=>window.send({id:99,method:'ui/resource-teardown',params:{}}));
      await frame.getByText('表示を終了しました。').waitFor();
      assert.equal(await frame.getByText('123,456円').count(),0);
      assert.deepEqual(errors,[]);
    }finally{await page.close()}
  });
  await t.test('only explicit selection reads actual allowed section, including dark host',async()=>{
    const {page,frame,errors}=await mount(browser,390,'read');
    try{
      await page.emulateMedia({colorScheme:'dark'});
      await frame.getByRole('heading',{name:'業務を確認'}).waitFor();
      assert.equal(await page.evaluate(()=>window.calls.length),0);
      await frame.getByRole('button',{name:'選択期間を確認'}).click();
      await frame.getByText('保留 1日　対象外 0日').waitFor();
      assert.equal(await frame.getByText('未取得',{exact:true}).count(),1);
      assert.equal(await frame.getByText('保留日は0とみなしません。勤怠申請待ち件数は提供・内勤原本の承認待ちを含みません。').count(),1);
      assert.deepEqual(await page.evaluate(()=>window.calls),[{name:'read_my_work_overview',arguments:{organization_id:input.organization_id,start:input.day,end:'2027-01-03',section:'attendance'}}]);
      assert.equal(await frame.locator('body').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
      assert.deepEqual(errors,[]);
    }finally{await page.close()}
  });
  for(const mode of ['missing','zero','noopen','denied','wronglink','unverified'])await t.test(mode,async()=>{
    const {page,frame,errors}=await mount(browser,390,mode);
    try{
      if(mode==='unverified'){await frame.getByText('所属事業所を確認できません。会話の結果をご確認ください。').waitFor();assert.equal(await frame.getByRole('button').count(),0)}
      else {
        await frame.getByRole('heading',{name:'業務を確認'}).waitFor();
        await frame.getByText('CareRecordで直接確認する').click();
        if(mode==='missing'){await frame.getByText('資料を確認できません。未公開・金額0円とは断定できません。').waitFor();assert.equal(await frame.locator('.amount').count(),0)}
        if(mode==='zero')assert.equal(await frame.locator('.amount').textContent(),'0円');
        if(mode==='noopen'){assert.equal(await frame.getByRole('button',{name:'URLをコピー'}).count(),5);assert.equal(await frame.getByRole('textbox').count(),5)}
        if(mode==='wronglink')assert.equal(await frame.getByRole('button',{name:'自分のシフトを開く'}).count(),0);
        if(mode==='denied'){await frame.getByRole('button',{name:'自分のシフトを開く'}).click();assert.equal(await frame.getByRole('textbox').inputValue(),origin+'/app/shifts/my?month=2027-01')}
      }
      assert.deepEqual(errors,[]);
    }finally{await page.close()}
  });
});
