import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { candidateReviewHtml } from '../../supabase/functions/_shared/mcp-candidate-review-app.ts';
import { myOverviewHtml } from '../../supabase/functions/_shared/mcp-my-overview-app.ts';

const organization_id='00000000-0000-4000-8000-000000000001', origin='https://fixture.invalid', day='2027-01-02';
const candidateInput={organization_id,limit:20,offset:0};
const candidateResult={status:'pending_list',items:[],limit:20,offset:0,has_more:false};
const overviewInput={organization_id,day};
const overviewResult={state:'links_available',day,payroll:{state:'not_requested'},links:Object.entries({schedule:'/app/shifts/my?month=2027-01',records:'/app/history',attendance:'/app/attendance-v2/me/work?day=2027-01-02',statements:'/app/attendance-v2/me/statements?month=2027-01',permit:'/app/attendance-v2/me/connector'}).map(([kind,path])=>({kind,state:'web_only',url:origin+path}))};
const colors={
  '--color-background-primary':'#27292b','--color-text-primary':'#eeeff0','--color-text-secondary':'#bfc1c3',
  '--color-background-inverse':'#eeeeee','--color-text-inverse':'#202124','--color-ring-info':'#eeeeee',
  '--unsafe-arbitrary-property':'url(https://invalid.example/external)'
};
for(const [name,html,input,result,expected] of [
  ['candidate',candidateReviewHtml(origin),candidateInput,candidateResult,'このページには確認待ち候補がありません。'],
  ['overview',myOverviewHtml(origin),overviewInput,overviewResult,'業務を確認']
])test(name+' respects host color context independently of system preference and safely rejects partial/invalid palette',async()=>{
  const browser=await chromium.launch({headless:true});
  const page=await browser.newPage({viewport:{width:390,height:900},colorScheme:'light'});
  const errors=[]; page.on('pageerror',e=>errors.push(e.message));
  try{
    await page.route('**/*',r=>r.abort());
    await page.setContent('<iframe title="CareRecord" sandbox="allow-scripts" style="width:100%;height:850px;border:0"></iframe>');
    await page.evaluate(({html,input,result,colors})=>{
      const f=document.querySelector('iframe'),send=m=>f.contentWindow.postMessage({jsonrpc:'2.0',...m},'*');
      window.sendContext=ctx=>send({method:'ui/notifications/host-context-changed',params:ctx});
      window.addEventListener('message',event=>{
        if(event.source!==f.contentWindow)return;const m=event.data;
        if(m.method==='ui/initialize')send({id:m.id,result:{protocolVersion:'2026-01-26',hostCapabilities:{serverTools:{},openLinks:{}},hostContext:{theme:'dark',styles:{variables:colors}}}});
        if(m.method==='ui/notifications/initialized'){
          send({method:'ui/notifications/tool-input',params:{arguments:input}});
          send({method:'ui/notifications/tool-result',params:{structuredContent:result}});
        }
      });f.srcdoc=html;
    },{html,input,result,colors});
    const frame=page.frameLocator('iframe'),root=frame.locator('html');
    const style=()=>root.evaluate(e=>({scheme:getComputedStyle(e).colorScheme,background:getComputedStyle(e).backgroundColor,color:getComputedStyle(e).color,unsafe:e.style.getPropertyValue('--unsafe-arbitrary-property'),custom:e.style.getPropertyValue('--color-background-primary')}));
    await frame.getByText(expected,{exact:true}).waitFor();
    assert.deepEqual(await style(),{scheme:'dark',background:'rgb(39, 41, 43)',color:'rgb(238, 239, 240)',unsafe:'',custom:'#27292b'});
    await page.evaluate(()=>window.sendContext({theme:'light',styles:{variables:{'--color-background-primary':'#fff','--color-text-primary':'#202124'}}}));
    await frame.locator('html[style*="color-scheme: light"]').waitFor();
    assert.deepEqual(await style(),{scheme:'light',background:'rgb(255, 255, 255)',color:'rgb(32, 33, 36)',unsafe:'',custom:'#fff'});
    // Incomplete pair and non-color values must clear all previous host colors.
    await page.evaluate(()=>window.sendContext({theme:'dark',styles:{variables:{'--color-background-primary':'#fff','--color-text-primary':'var(--invalid-color)','--color-background-inverse':'#fff'}}}));
    await frame.locator('html:not([style*="--color-background-primary"])').waitFor();
    assert.deepEqual(await style(),{scheme:'dark',background:'rgb(32, 33, 36)',color:'rgb(232, 234, 237)',unsafe:'',custom:''});
    assert.equal(await root.evaluate(e=>e.style.getPropertyValue('--color-background-inverse')),'');
    assert.deepEqual(errors,[]);
  }finally{await browser.close()}
});
