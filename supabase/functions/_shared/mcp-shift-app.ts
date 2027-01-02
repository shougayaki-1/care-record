// #860: static UI for the existing shift tools. The Web session is the only
// formal confirmation path; this resource cannot confirm any write.
export const shiftAppResourceUri = 'ui://carerecord/shift-work-v1.html';

export function shiftAppHtml(appOrigin?: string): string {
  let origin: string | null = null;
  try {
    const url = new URL(appOrigin ?? '');
    if (url.protocol === 'https:' && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash) origin = url.origin;
  } catch { /* An invalid setting must not become a link. */ }
  return `<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>シフト</title><style>
:root{font:14px/1.6 system-ui,sans-serif;color:var(--color-text-primary,#202124);background:var(--color-background-primary,#fff)}*{box-sizing:border-box}body{margin:0;padding:16px}h1{font-size:19px;margin:0 0 10px}h2{font-size:16px;margin:16px 0 6px}h3{font-size:14px;margin:0}p{margin:6px 0;overflow-wrap:anywhere}button{font:inherit;min-height:44px;border:1px solid #80868b;border-radius:24px;padding:6px 16px;background:transparent;color:inherit;cursor:pointer}button:disabled{opacity:.5}button.primary{border-color:transparent;background:var(--color-ring-info,#2255cc);color:#fff}button:focus-visible,input:focus-visible,textarea:focus-visible{outline:3px solid #2255cc;outline-offset:2px}.group{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:10px 0}.row{border-top:1px solid #dadce0;padding:12px 0}.row button{margin-top:5px}.muted{color:var(--color-text-secondary,#5f6368)}.warning{color:#805500}textarea{font:inherit;color:inherit;background:transparent;width:100%;min-height:64px;border:1px solid #80868b;border-radius:12px;padding:8px;overflow-wrap:anywhere;resize:vertical}input{font:inherit;color:inherit;background:transparent;border:1px solid #80868b;border-radius:8px;padding:8px;min-height:44px;width:min(100%,280px)}label{display:block;margin:8px 0}details{margin:10px 0}summary{cursor:pointer}@media(max-width:420px){body{padding:12px}.group button{flex:1 1 auto}}
</style><main><h1>シフト</h1><p id="notice" role="status" aria-live="polite">読み込んでいます…</p><section id="content"></section></main><script>
'use strict';
const origin=${JSON.stringify(origin)}, content=document.getElementById('content'), notice=document.getElementById('notice');
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const date=v=>typeof v==='string'&&/^\\d{4}-\\d{2}-\\d{2}$/.test(v);
const instant=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
const interval=(s,e)=>instant(s)&&instant(e)&&Date.parse(e)>Date.parse(s);
const isoLocal=v=>typeof v==='string'&&/^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}$/.test(v)&&instant(v+':00+09:00');
const num=v=>Number.isSafeInteger(v)&&v>=0;
const array=Array.isArray;
const same=(a,b)=>uuid(a)&&uuid(b)&&a.toLowerCase()===b.toLowerCase();
const format=v=>instant(v)?new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(v)):'日時未取得';
const local=v=>new Date(Date.parse(v)+9*3600000).toISOString().slice(0,16);
const status=v=>({published:'公開済み',cancelled:'取消済み',draft:'下書き'})[v]??(typeof v==='string'?v:'未取得');
const sync=v=>({synced:'同期済み',pending_upsert:'同期待ち',pending_delete:'削除同期待ち',failed:'同期失敗'})[v]??(typeof v==='string'?v:'未確認');
let host=null,cap={},ready=false,disposed=false,seq=0,busy=false,input=null,query=null,mode=null,page=null,proposal=null,proposalResult=null,selected=null,template=null,candidates=null,comparison=null,batchLabels=new Map();
let windowStart='',windowEnd='';
const outstanding=new Map();
function hostContext(c){const vars=c?.styles?.variables;if(!vars||typeof vars!=='object')return;const keys=['--color-background-primary','--color-text-primary','--color-text-secondary','--color-ring-info'];const valid=k=>typeof vars[k]==='string'&&CSS.supports('color',vars[k]);const base=valid(keys[0])&&valid(keys[1]);document.documentElement.style.colorScheme=base&&c.theme==='dark'?'dark':'light';for(const k of keys){document.documentElement.style.removeProperty(k);if(base&&valid(k))document.documentElement.style.setProperty(k,vars[k])}}
function say(t,w=false){notice.textContent=t;notice.className=w?'warning':''}
function el(tag,t,cls){const n=document.createElement(tag);if(t!==undefined)n.textContent=String(t);if(cls)n.className=cls;return n}
function btn(t,f,primary=false){const n=el('button',t,primary?'primary':'');n.type='button';n.disabled=busy;n.onclick=f;return n}
function send(p){if(!disposed)window.parent.postMessage({jsonrpc:'2.0',...p},host&&host!=='null'?host:'*')}
function request(method,params){return new Promise((resolve,reject)=>{if(disposed)return reject();const id=++seq,timer=setTimeout(()=>{outstanding.delete(id);reject()},15000);outstanding.set(id,{resolve,reject,timer});send({id,method,params})})}
async function tool(name,args){if(!ready||!cap.serverTools)throw new Error('unavailable');const r=await request('tools/call',{name,arguments:args});if(!r||r.isError||!r.structuredContent||typeof r.structuredContent!=='object')throw new Error('unavailable');return r.structuredContent}
function exactReview(url,path,id){try{const u=new URL(url);return origin&&uuid(id)&&u.origin===origin&&!u.username&&!u.password&&!u.search&&!u.hash&&u.pathname===path+'/'+id?u.href:null}catch{return null}}
function webPath(path,query){if(!origin)return null;const u=new URL(path,origin);if(query)for(const [k,v] of Object.entries(query))u.searchParams.set(k,v);return u.href}
function link(url,label,primary=true){const wrap=el('div',undefined,'group');if(!url){wrap.append(el('p','正規URLを取得できません。会話から確認してください。','warning'));return wrap}
 const field=el('textarea');field.readOnly=true;field.value=url;field.rows=2;field.setAttribute('aria-label',label+'のURL');
 if(cap.openLinks)wrap.append(btn(label,async()=>{try{const r=await request('ui/open-link',{url});if(r?.isError)throw 0;say('CareRecordの正規画面を確認してください。')}catch{fallback.open=true;say('リンクを開けません。URLをコピーしてブラウザで開いてください。',true)}},primary));
 const fallback=el('details');fallback.append(el('summary','URLをコピーして開く'),field,btn('URLを選択',()=>{field.focus();field.select()}));if(!cap.openLinks)fallback.open=true;wrap.append(fallback);return wrap
}
const staffValid=s=>s&&uuid(s.id)&&typeof s.name==='string';
const rowValid=r=>r&&uuid(r.id)&&same(r.organization_id,input.organization_id)&&uuid(r.client_id)&&date(r.business_date)&&interval(r.start_at,r.end_at)&&array(r.staffs)&&r.staffs.every(staffValid)&&array(r.segments)&&r.segments.every(s=>uuid(s.id)&&interval(s.start_at,s.end_at)&&array(s.staffs)&&s.staffs.every(staffValid));
function validPage(p,args){return p&&array(p.shifts)&&p.shifts.length<=100&&typeof p.has_more==='boolean'&&num(p.limit)&&p.limit===(args.limit??50)&&num(p.offset)&&p.offset===(args.offset??0)&&p.shifts.length<=p.limit&&(!p.has_more||p.shifts.length===p.limit)&&new Set(p.shifts.map(r=>r.id?.toLowerCase())).size===p.shifts.length&&p.shifts.every(r=>rowValid(r)&&(!args.client_id||same(r.client_id,args.client_id)))}
const modes={create:{path:'/app/mcp-shift-confirmation',tool:'get_shift_create_result',done:'created',label:'作成'},update:{path:'/app/mcp-shift-update',tool:'get_shift_update_result',done:'updated',label:'変更'},cancel:{path:'/app/mcp-shift-cancel',tool:'get_shift_cancel_result',done:'updated',label:'取消・復元・論理削除'},batch:{path:'/app/mcp-shift-update-batch',tool:'get_shift_update_batch_result',label:'一括変更'}};
function operationLabel(){return mode==='cancel'?(input.operation==='cancel'?'取消':input.operation==='restore'?'復元':'論理削除'):modes[mode].label}
function getMode(a){if(!a||!uuid(a.organization_id))return null;if(date(a.start_date)&&date(a.end_date)&&a.start_date<=a.end_date)return 'list';if(array(a.items)&&a.items.length>0&&a.items.length<=10&&a.items.every(x=>uuid(x.shift_id)))return 'batch';if(uuid(a.shift_id)&&['cancel','soft_delete','restore'].includes(a.operation))return 'cancel';if(uuid(a.shift_id)&&array(a.segments)&&interval(a.start_at,a.end_at))return 'update';if((uuid(a.staff_id)||array(a.segments)&&a.segments.length>0)&&uuid(a.client_id)&&interval(a.start_at,a.end_at))return 'create';return null}
function queryLink(extra={}){return webPath('/app/shifts/manage',{mcpOrg:input.organization_id,...extra})}
function renderList(){
 content.append(el('p',input.start_date+' 〜 '+input.end_date+'（JST）','muted'));
 content.append(el('p',page.shifts.length+'件表示中'+(query.unassigned?'（未割当検索）':'')+(page.has_more?'（続きあり）':'')+'。総件数は未取得。'));
 const filter=btn(query.unassigned?'元の検索条件に戻る':'未割当のみ検索',toggleUnassigned);filter.disabled=busy||!cap.serverTools;content.append(filter);
 content.append(link(queryLink({calendarMonth:input.start_date.slice(0,7),...(query.staff_id?{shiftTab:'byStaff',staff:query.staff_id}:query.client_id?{shiftTab:'byClient',client:query.client_id}:{})}),'対象月の管理・新規作成'));
 for(const r of page.shifts){
  const row=el('div',undefined,'row');
  row.append(el('h3',r.client_name??'利用者名未取得'),el('p',format(r.start_at)+' 〜 '+format(r.end_at)+'　'+status(r.status)));
  const names=[...new Map([...r.staffs,...r.segments.flatMap(s=>s.staffs)].map(s=>[s.id,s.name])).values()];
  row.append(el('p',names.length?names.join('、'):query.unassigned?'未割当':'担当情報なし（未割当の確定は未割当検索）'),el('p','Google：'+sync(r.google_sync_status),'muted'));
  const b=btn('詳細・候補を確認',()=>readDetail(r));b.disabled=busy||!cap.serverTools;row.append(b);content.append(row);
 }
 const actions=el('div',undefined,'group');
 if(page.offset>0)actions.append(btn('前のページ',()=>readPage(Math.max(0,page.offset-page.limit))));
 if(page.has_more&&page.offset+page.limit<=10000)actions.append(btn('次のページ',()=>readPage(page.offset+page.limit)));
 content.append(actions);
}
function renderDetail(){
 const r=selected;content.append(btn('一覧へ戻る',()=>{selected=null;template=null;candidates=null;comparison=null;say('シフトを選択してください。');render()}));
 content.append(el('h2',r.client_name??'利用者名未取得'),el('p',format(r.start_at)+' 〜 '+format(r.end_at)+'　'+status(r.status)),el('p','Google：'+sync(r.google_sync_status),'muted'));
 for(const s of r.segments){
  const d=el('div',undefined,'row');d.append(el('p',format(s.start_at)+' 〜 '+format(s.end_at)),el('p',s.staffs.map(x=>x.name).join('、')||'未割当'));content.append(d)
 }
 const roles=btn('変更前の全区間・担当役割を確認',readTemplate);roles.disabled=busy||!cap.serverTools;content.append(roles);
 if(template){
  for(const seg of template.draft_segments){const d=el('div',undefined,'row');d.append(el('p',format(seg.start_at)+' 〜 '+format(seg.end_at)));for(const st of seg.staffs){d.append(el('p',(template.references.staffs.find(x=>same(x.id,st.staff_id))?.name??st.staff_id)+'／'+(st.staff_role_id===null?'役割なし':template.references.staff_roles.find(x=>same(x.id,st.staff_role_id))?.name??'役割名未取得')))}content.append(d)}
  for(const n of template.notice)content.append(el('p',n,'muted'));
 }
 content.append(el('p','全区間・担当役割の変更、取消・復元は正式Webで行います。','muted'),link(queryLink({shiftId:r.id,start:r.business_date}),'対象シフトの管理',false));
 const f=el('div');for(const [label,value,update] of [['候補開始（JST）',windowStart,v=>{windowStart=v}],['候補終了（JST）',windowEnd,v=>{windowEnd=v}]]){const l=el('label',label),i=el('input');i.type='datetime-local';i.value=value;i.disabled=busy;i.onchange=()=>{update(i.value);candidates=null;comparison=null;render()};l.append(i);f.append(l)}
 const b=btn('割当候補を確認',readAvailability,true);b.disabled=busy||!cap.serverTools||!isoLocal(windowStart)||!isoLocal(windowEnd)||!interval(windowStart+':00+09:00',windowEnd+':00+09:00');f.append(b);content.append(f);
 if(candidates){
  content.append(el('h2','割当候補（'+candidates.candidates.length+'件表示）'),el('p','勤務予定・移動時間・資格など未取得の条件は判定できません。','muted'));
  if(candidates.unverified.length)content.append(el('p','要確認：'+candidates.unverified.join('、'),'muted'));
  if(candidates.has_more)content.append(el('p','続きは会話から検索してください。','muted'));
  for(const s of candidates.candidates){const d=el('div',undefined,'row');d.append(el('p',s.name),el('p',(s.overlap?'重複あり':'重複は検出されず')+'／'+(s.assigned_to_client===true?'担当登録あり':s.assigned_to_client===false?'担当登録なし':'担当登録未確認')),btn('現在のシフトとの比較',()=>readComparison(s)));content.append(d)}
 }
 if(comparison){const heading=el('h2','候補の比較');heading.id='comparison-heading';heading.tabIndex=-1;content.append(heading,el('p',comparison.name+'　'+(comparison.value.overlap?'重複あり':'重複は検出されず（正式確認が必要）')),el('p','現在：'+format(comparison.value.before.start_at)+' 〜 '+format(comparison.value.before.end_at)),el('p','候補：'+format(comparison.value.proposal.start_at)+' 〜 '+format(comparison.value.proposal.end_at)),el('p','要確認：'+comparison.value.unverified.join('、'),'muted'),el('p','これは候補です。担当者・区間を変更していません。'),link(queryLink({shiftId:r.id,start:r.business_date,candidateStaff:comparison.value.proposal.staff_id,candidateClient:r.client_id,candidateStart:comparison.value.proposal.start_at,candidateEnd:comparison.value.proposal.end_at}),'この候補でシフトを確認'))}
}
function renderProposal(){
 const m=modes[mode];content.append(el('h2',mode==='batch'&&proposalResult?'一括変更の結果':proposalResult?.status===m.done?operationLabel()+'済み':proposalResult?.status==='expired'?'案の期限切れ':proposalResult?.status==='changed'?'対象変更':operationLabel()+'の本人確認待ち'));
 if(mode==='create'||mode==='update')content.append(el('p',format(input.start_at)+' 〜 '+format(input.end_at)),el('p',mode==='create'?'利用者 '+input.client_id+(array(input.segments)?'／全区間 '+input.segments.length+'件':'／担当 '+input.staff_id):'対象 '+input.shift_id+'／全区間 '+input.segments.length+'件','muted'));
 if(mode==='cancel')content.append(el('p',(input.operation==='cancel'?'取消':input.operation==='restore'?'復元':'論理削除')+'　対象 '+input.shift_id));
 if(mode==='batch'){
  content.append(el('p',input.items.length+'件の案。選択された対象だけが正式処理されます。'));
  if(proposalResult?.items)for(const r of proposalResult.items){const row=el('div',undefined,'row'),attempt=({not_attempted:'一括未選択・未試行',updated:'更新成功',shift_conflict:'重複により更新不可',proposal_changed:'対象変更により更新不可',proposal_expired:'期限切れにより更新不可'})[r.last_attempt_status]??'過去の実行結果未取得';const current=({updated:'更新済み',confirmation_required:'本人確認待ち',expired:'期限切れ',changed:'対象変更'})[r.state];const item=input.items[r.position-1],label=batchLabels.get(r.shift_id.toLowerCase());row.append(el('p',(label?.client_name??'選択 '+r.position)+(item&&interval(item.start_at,item.end_at)?'／'+format(item.start_at)+' 〜 '+format(item.end_at):'')),...(label?.staffs?.length?[el('p','現在の担当：'+label.staffs.map(x=>x.name).join('、'))]:[]),el('p','直近結果：'+attempt),el('p','現在：'+current+(r.state==='updated'?'／Google：'+sync(r.google_sync_status):''),'muted'));const ids=el('details');ids.append(el('summary','対象ID'),el('p',r.shift_id));row.append(ids);content.append(row)}
 }
 if(mode==='batch'||!proposalResult||proposalResult.status==='confirmation_required')content.append(el('p','案の作成だけでは変更されません。本人が対象と内容を正規Web画面で確認してください。'),link(proposal.url,'CareRecordで本人確認'));
 if(mode!=='batch'&&proposalResult?.status===m.done)content.append(el('p','対象 '+proposalResult.shift_id+'／Google：'+sync(proposalResult.google_sync_status)));
 if(m.tool){const b=btn('処理結果を確認',readResult);b.disabled=busy||!cap.serverTools;content.append(b)}
}
function render(){if(disposed)return;const prev=document.activeElement,focused=prev?.tagName==='BUTTON'?prev.textContent:null;content.replaceChildren();if(mode==='list'&&page){selected?renderDetail():renderList()}else if(proposal)renderProposal();if(focused&&!busy)[...content.querySelectorAll('button')].find(b=>b.textContent===focused&&!b.disabled)?.focus({preventScroll:true})}
async function perform(task){if(busy||disposed)return;const focusName=document.activeElement?.tagName==='BUTTON'?document.activeElement.textContent:null,focusIndex=focusName?[...content.querySelectorAll('button')].filter(b=>b.textContent===focusName).indexOf(document.activeElement):-1;busy=true;render();try{await task()}catch{say('結果を取得できません。未処理・0件とは断定できません。再実行せず状態を確認してください。',true)}finally{busy=false;render();if(focusName==='現在のシフトとの比較'&&comparison)document.getElementById('comparison-heading')?.focus();else if(focusName&&focusIndex>=0)[...content.querySelectorAll('button')].filter(b=>b.textContent===focusName&&!b.disabled)[focusIndex]?.focus({preventScroll:true})}}
function readDetail(row){return perform(async()=>{const got=await tool('get_shift',{organization_id:input.organization_id,shift_id:row.id}),r=got.shift;if(!rowValid(r)||!same(r.id,row.id))throw 0;selected=r;template=null;candidates=null;comparison=null;windowStart=local(r.start_at);windowEnd=local(r.end_at);say('現在のシフトを取得しました。')})}
function readTemplate(){return perform(async()=>{template=null;const got=await tool('get_shift_update_template',{organization_id:input.organization_id,shift_id:selected.id}),t=got.template;
 if(!t||!same(t.shift?.id,selected.id)||!same(t.shift?.organization_id,input.organization_id)||Date.parse(t.shift.start_at)!==Date.parse(selected.start_at)||Date.parse(t.shift.end_at)!==Date.parse(selected.end_at)||!array(t.draft_segments)||!t.draft_segments.every(s=>interval(s.start_at,s.end_at)&&array(s.staffs)&&s.staffs.every(x=>uuid(x.staff_id)&&(x.staff_role_id===null||uuid(x.staff_role_id))))||!array(t.references?.staffs)||!t.references.staffs.every(staffValid)||!array(t.references?.staff_roles)||!t.references.staff_roles.every(staffValid)||!array(t.notice)||!t.notice.every(x=>typeof x==='string'))throw 0;template=t;say('権限内の現在の区間・担当役割を取得しました。')})}
function toggleUnassigned(){return perform(async()=>{const args={...input,offset:0,limit:page.limit};if(query.unassigned){delete args.unassigned}else{args.unassigned=true;delete args.staff_id}const got=await tool('list_shifts',args);if(!validPage(got,args))throw 0;query=args;page=got;say('正式な検索条件による結果を取得しました。')})}
function readPage(offset){return perform(async()=>{const args={...query,limit:page.limit,offset};const got=await tool('list_shifts',args);if(!validPage(got,args))throw 0;page=got;say('シフトを取得しました。')})}
function readAvailability(){return perform(async()=>{candidates=null;comparison=null;const got=await tool('list_staff_availability',{organization_id:input.organization_id,client_id:selected.client_id,start_at:windowStart+':00+09:00',end_at:windowEnd+':00+09:00',limit:50,offset:0});
 if(!array(got.candidates)||got.candidates.length>50||got.limit!==50||got.offset!==0||typeof got.has_more!=='boolean'||!array(got.unverified)||!got.unverified.every(x=>typeof x==='string')||!got.candidates.every(s=>uuid(s.staff_id)&&typeof s.name==='string'&&typeof s.overlap==='boolean'&&typeof s.assigned_to_client==='boolean'&&s.status===(s.overlap?'overlap':'needs_confirmation')))throw 0;candidates=got;say('権限内の候補を取得しました。')})}
function readComparison(s){return perform(async()=>{comparison=null;const start=windowStart+':00+09:00',end=windowEnd+':00+09:00';const got=await tool('propose_shift_change',{organization_id:input.organization_id,shift_id:selected.id,staff_id:s.staff_id,start_at:start,end_at:end}),p=got.proposal;
 if(!p||!same(p.shift_id,selected.id)||!same(p.before?.id,selected.id)||!same(p.before?.organization_id,input.organization_id)||Date.parse(p.before.start_at)!==Date.parse(selected.start_at)||Date.parse(p.before.end_at)!==Date.parse(selected.end_at)||!same(p.proposal?.staff_id,s.staff_id)||Date.parse(p.proposal.start_at)!==Date.parse(start)||Date.parse(p.proposal.end_at)!==Date.parse(end)||typeof p.overlap!=='boolean'||p.status!==(p.overlap?'overlap':'needs_confirmation')||!array(p.unverified)||!p.unverified.every(x=>typeof x==='string'))throw 0;comparison={name:s.name,value:p};say('変更候補を比較しました。確定はまだ行っていません。')})}
function readResult(){return perform(async()=>{const m=modes[mode];
 if(mode==='batch'){
  const got=await tool(m.tool,{organization_id:input.organization_id,batch_id:proposal.id}),r=got.result;
  if(!r||!same(r.batch_id,proposal.id)||r.count!==input.items.length||!array(r.items)||r.items.length!==input.items.length||new Set(r.items.map(x=>x.proposal_id?.toLowerCase())).size!==r.items.length||!r.items.every((x,i)=>x.position===i+1&&same(x.shift_id,input.items[i].shift_id)&&uuid(x.proposal_id)&&['updated','confirmation_required','expired','changed'].includes(x.state)&&[null,'not_attempted','updated','shift_conflict','proposal_changed','proposal_expired'].includes(x.last_attempt_status)))throw 0;
  proposalResult=r;batchLabels.clear();await Promise.all(r.items.map(async item=>{try{const detail=(await tool('get_shift',{organization_id:input.organization_id,shift_id:item.shift_id})).shift;if(rowValid(detail)&&same(detail.id,item.shift_id))batchLabels.set(item.shift_id.toLowerCase(),detail)}catch{/* Keep the exact receipt even if the optional label is unavailable. */}}));say('選択ごとの処理結果を取得しました。');return
 }
 const got=await tool(m.tool,{organization_id:input.organization_id,proposal_id:proposal.id}),r=got.result;
 if(r?.status==='confirmation_required'){proposalResult=r;say('本人確認待ちです。まだ反映されていません。');return}
 if(r?.status==='expired'||r?.status==='changed'){proposalResult=r;say(r.status==='expired'?'案の期限が切れました。':'対象が変更されました。案はそのまま再送しないでください。',true);return}
 if(r?.status!==m.done||!uuid(r.shift_id)||(mode!=='create'&&!same(r.shift_id,input.shift_id))||(mode==='cancel'&&r.operation!==input.operation))throw 0;
 proposalResult=r;say('正式処理の結果：'+operationLabel()+'済み。Google：'+sync(r.google_sync_status));})}
window.addEventListener('message',e=>{
 if(disposed||e.source!==window.parent||e.data?.jsonrpc!=='2.0'||(host!==null&&host!==e.origin))return;const m=e.data;
 if(m.id!==undefined&&!m.method&&outstanding.has(m.id)){const p=outstanding.get(m.id);outstanding.delete(m.id);clearTimeout(p.timer);if(!ready)host=e.origin;m.error?p.reject():p.resolve(m.result);return}
 if(!ready)return;
 if(m.method==='ui/notifications/host-context-changed'){hostContext(m.params);return}
 if(m.method==='ui/resource-teardown'&&m.id!==undefined){send({id:m.id,result:{}});disposed=true;outstanding.forEach(p=>{clearTimeout(p.timer);p.reject()});outstanding.clear();input=null;query=null;page=null;selected=null;template=null;candidates=null;comparison=null;proposal=null;proposalResult=null;content.replaceChildren();say('表示を終了しました。');return}
 if(m.method==='ping'&&m.id!==undefined){send({id:m.id,result:{}});return}
 if(m.method==='ui/notifications/tool-input'&&!input){const a=m.params?.arguments;const k=getMode(a);if(k){input=a;mode=k}else say('操作条件を確認できません。',true);return}
 if(m.method==='ui/notifications/tool-result'&&!page&&!proposal){const q=m.params?.structuredContent;if(!input||!q||m.params?.isError){say('取得できません。',true);return}if(mode==='list'){if(!validPage(q,input)){say('取得できません。正常な0件とは異なります。',true);return}page=q;query=input;say('シフトを選択してください。')}else{const m=modes[mode],id=mode==='batch'?q.batch_id:q.proposal_id;if(q.status!=='confirmation_required'||!uuid(id)||(mode==='batch'&&q.count!==input.items.length)||(mode==='create'&&array(input.segments)&&q.segment_count!==input.segments.length)){say('案を確認できません。自動で再送しません。',true);return}proposal={id,url:exactReview(q.review_url,m.path,id)};say('本人確認前の案です。')}render()}
});
(async()=>{if(window.parent===window){say('会話内でご利用ください。',true);return}try{const r=await request('ui/initialize',{appInfo:{name:'CareRecord shift work',version:'1.0.0'},appCapabilities:{},protocolVersion:'2026-01-26'});if(r?.protocolVersion!=='2026-01-26')throw 0;cap=r.hostCapabilities??{};hostContext(r.hostContext);ready=true;send({method:'ui/notifications/initialized',params:{}});if(typeof ResizeObserver!=='undefined')new ResizeObserver(()=>send({method:'ui/notifications/size-changed',params:{height:Math.ceil(document.body.scrollHeight)}})).observe(document.body)}catch{say('このホストでは操作できません。会話とCareRecordをご利用ください。',true)}})();
</script></html>`;
}
