import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { shiftAppHtml } from '../../supabase/functions/_shared/mcp-shift-app.ts';

const org='00000000-0000-4000-8000-000000000001';
const id='00000000-0000-4000-8000-000000000002';
const staff='00000000-0000-4000-8000-000000000003';
const proposal='00000000-0000-4000-8000-000000000004';
const start='2027-01-02T14:00:00+09:00',end='2027-01-02T16:00:00+09:00';
const row={id,organization_id:org,client_id:org,client_name:'合成利用者',business_date:'2027-01-02',start_at:start,end_at:end,status:'published',google_sync_status:'pending_upsert',staffs:[],segments:[]};
const listArgs={organization_id:org,start_date:'2027-01-01',end_date:'2027-01-31',limit:50,offset:0};
const listResult={shifts:[row],has_more:false,limit:50,offset:0};
const paths={multi:'mcp-shift-confirmation',restore:'mcp-shift-cancel',create:'mcp-shift-confirmation',update:'mcp-shift-update',cancel:'mcp-shift-cancel',batch:'mcp-shift-update-batch'};
async function mount(browser,width,kind='list',wrong=false){
 const page=await browser.newPage({viewport:{width,height:900}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>r.abort());
 await page.setContent('<iframe title="shift" sandbox="allow-scripts" style="border:0;width:100%;height:850px"></iframe>');
 await page.evaluate(({html,listArgs,listResult,row,org,id,staff,proposal,start,end,paths,kind,wrong})=>{
  const frame=document.querySelector('iframe');window.calls=[];let reads=0;
  const send=m=>frame.contentWindow.postMessage({jsonrpc:'2.0',...m},'*');
  const args=kind==='list'?listArgs:kind==='create'?{organization_id:org,client_id:org,staff_id:staff,start_at:start,end_at:end}:(kind==='cancel'||kind==='restore')?{organization_id:org,shift_id:id,operation:kind==='restore'?'restore':'cancel',reason:'合成'}:kind==='multi'?{organization_id:org,client_id:org,start_at:start,end_at:end,segments:[{start_at:start,end_at:'2027-01-02T15:00:00+09:00',staffs:[{staff_id:staff}]},{start_at:'2027-01-02T15:00:00+09:00',end_at:end,staffs:[{staff_id:staff}]}]}:kind==='batch'?{organization_id:org,items:[{shift_id:id}]}:{organization_id:org,shift_id:id,start_at:start,end_at:end,segments:[{}]};
  const out=kind==='list'?listResult:{status:'confirmation_required',...(kind==='batch'?{batch_id:proposal,count:1}:{proposal_id:proposal}),...(kind==='multi'?{segment_count:2}:{}),review_url:'https://example.invalid/app/'+paths[kind]+'/'+proposal};
  window.addEventListener('message',e=>{
   if(e.source!==frame.contentWindow)return;const m=e.data;
   if(m.method==='ui/initialize')send({id:m.id,result:{protocolVersion:'2026-01-26',hostCapabilities:{serverTools:{},openLinks:{}}}});
   if(m.method==='ui/notifications/initialized'){
    send({method:'ui/notifications/tool-input',params:{arguments:args}});
    send({method:'ui/notifications/tool-result',params:{structuredContent:out}});
   }
   if(m.method==='tools/call'){
    window.calls.push(m.params);let data;
    const name=m.params.name;
    if(name==='list_shifts')data=listResult;
    if(name==='get_shift')data={shift:row};
    if(name==='get_shift_update_template')data={template:{shift:row,draft_segments:[{start_at:start,end_at:end,staffs:[{staff_id:staff,staff_role_id:proposal}]}],references:{staffs:[{id:staff,name:'合成担当'}],staff_roles:[{id:proposal,name:'合成役割'}]},notice:['全区間を指定']}};
    if(name==='list_staff_availability')data={candidates:[{staff_id:staff,name:'合成担当',overlap:false,assigned_to_client:true,status:'needs_confirmation'}],has_more:false,limit:50,offset:0,unverified:['勤務予定・休暇']};
    if(name==='propose_shift_change')data={proposal:{shift_id:id,before:row,proposal:{start_at:start,end_at:end,staff_id:staff},overlap:false,status:'needs_confirmation',unverified:['資格・サービス要件']}};
    if(name==='get_shift_update_batch_result')data={result:{batch_id:proposal,count:1,items:[{position:1,shift_id:id,proposal_id:staff,last_attempt_status:'shift_conflict',state:'confirmation_required',google_sync_status:null}]}};
    else if(name.startsWith('get_shift_')&&name.endsWith('_result'))data={result:++reads===1?{status:'confirmation_required'}:{status:kind==='create'||kind==='multi'?'created':'updated',shift_id:wrong?staff:id,operation:kind==='restore'?'restore':'cancel',google_sync_status:'failed'}};
    send({id:m.id,result:{structuredContent:data}});
   }
   if(m.method==='ui/open-link'){window.calls.push(m.params);send({id:m.id,result:{}})}
  });frame.srcdoc=html;
 },{html:shiftAppHtml('https://example.invalid'),listArgs,listResult,row,org,id,staff,proposal,start,end,paths,kind,wrong});
 return {page,frame:page.frameLocator('iframe'),errors};
}

test('S1 actual static resource: exact reads and candidate comparison at desktop and mobile',async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 for(const width of [1280,390])await t.test(String(width),async()=>{
  const {page,frame,errors}=await mount(browser,width);
  try{
   await frame.getByText('1件表示中。総件数は未取得。').waitFor();
   await frame.getByRole('button',{name:'未割当のみ検索'}).click();
   await frame.getByText('1件表示中（未割当検索）。総件数は未取得。').waitFor();
   assert.equal((await page.evaluate(()=>window.calls))[0].arguments.unassigned,true);
   await frame.getByRole('button',{name:'詳細・候補を確認'}).click();
   await frame.getByRole('heading',{name:'合成利用者'}).waitFor();
   const detailUrl=frame.locator('textarea[aria-label="対象シフトの管理のURL"]');
   assert.equal(await detailUrl.inputValue(),'https://example.invalid/app/shifts/manage?mcpOrg='+org+'&shiftId='+id+'&start=2027-01-02');
   await frame.getByRole('button',{name:'変更前の全区間・担当役割を確認'}).click();
   await frame.getByText('合成担当／合成役割').waitFor();
   await frame.getByRole('button',{name:'割当候補を確認'}).click();
   await frame.getByText('合成担当',{exact:true}).waitFor();
   await frame.getByRole('button',{name:'現在のシフトとの比較'}).click();
   await frame.getByRole('heading',{name:'候補の比較'}).waitFor();
   await frame.getByText('要確認：資格・サービス要件').waitFor();
   const chosen=await frame.locator('textarea[aria-label="この候補でシフトを確認のURL"]').inputValue();
   assert.equal(new URL(chosen).searchParams.get('candidateStaff'),staff);assert.equal(new URL(chosen).searchParams.get('candidateClient'),org);
   assert.deepEqual((await page.evaluate(()=>window.calls)).map(x=>x.name),['list_shifts','get_shift','get_shift_update_template','list_staff_availability','propose_shift_change']);
   assert.equal(await frame.locator('body').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
   assert.deepEqual(errors,[]);
  }finally{await page.close()}
 });
 for(const [kind,wrong] of [['create',false],['multi',false],['update',false],['cancel',false],['restore',false],['update',true],['batch',false]])await t.test(kind+String(wrong),async()=>{
  const {page,frame,errors}=await mount(browser,390,kind,wrong);
  try{
   const url='https://example.invalid/app/'+paths[kind]+'/'+proposal;
   const field=frame.locator('textarea[aria-label="CareRecordで本人確認のURL"]');await field.waitFor({state:'attached'});assert.equal(await field.inputValue(),url);
   await frame.getByRole('button',{name:'CareRecordで本人確認'}).click();
   if(kind==='batch'){
    await frame.getByRole('button',{name:'処理結果を確認'}).click();
    await frame.getByText('直近結果：重複により更新不可').waitFor();
    assert.deepEqual((await page.evaluate(()=>window.calls)).find(x=>x.name==='get_shift_update_batch_result'),{name:'get_shift_update_batch_result',arguments:{organization_id:org,batch_id:proposal}});
    await frame.getByText('合成利用者',{exact:true}).waitFor();
    return}
   await frame.getByRole('button',{name:'処理結果を確認'}).click();await frame.getByText('本人確認待ちです。まだ反映されていません。').waitFor();
   await frame.getByRole('button',{name:'処理結果を確認'}).click();
   if(wrong)await frame.getByText('結果を取得できません。未処理・0件とは断定できません。再実行せず状態を確認してください。').waitFor();
   else await frame.getByText('正式処理の結果：'+({create:'作成',multi:'作成',update:'変更',cancel:'取消',restore:'復元'})[kind]+'済み。Google：同期失敗').waitFor();
   assert.deepEqual((await page.evaluate(()=>window.calls)).slice(1),[1,2].map(()=>({name:'get_shift_'+(kind==='multi'?'create':kind==='restore'?'cancel':kind)+'_result',arguments:{organization_id:org,proposal_id:proposal}})));
   assert.deepEqual(errors,[]);
  }finally{await page.close()}
 });
});
