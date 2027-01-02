// Static MCP Apps resource; no credentials, records, external scripts, or network.
// SEP-1865 (2026-01-26) JSON-RPC bridge, limited to this representative workflow.
export const approvalQueueResourceUri = 'ui://carerecord/approval-queue-v1.html';

export function approvalQueueHtml(appOrigin: string | undefined): string {
  let origin: string | null = null;
  try {
    const url = new URL(appOrigin ?? '');
    if (url.protocol === 'https:' && !url.username && !url.password &&
        url.pathname === '/' && !url.search && !url.hash) origin = url.origin;
  } catch { /* Do not construct a review link from an invalid deployment setting. */ }
  return `<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>提供記録の承認待ち</title>
<style>
:root{color-scheme:light;font:14px/1.55 system-ui,sans-serif;color:var(--color-text-primary,#202124);background:var(--color-background-primary,#FFFFFF)}
*{box-sizing:border-box}body{margin:0;padding:16px}h1{font-size:19px;font-weight:600;margin:0 0 8px}h2{font-size:16px;margin:16px 0 8px}p{margin:8px 0}small,.muted{color:var(--color-text-secondary,var(--color-text-primary,#60646D))}
button{font:inherit;min-height:44px;padding:8px 18px;border-radius:24px;border:1px solid var(--color-border-primary,#80868B);background:transparent;color:inherit;cursor:pointer}
button.primary{background:var(--color-background-inverse,#2255CC);color:var(--color-text-inverse,#FFFFFF);border-color:transparent}button:disabled{opacity:.48;cursor:default}
button:focus-visible,input:focus-visible,textarea:focus-visible{outline:3px solid var(--color-ring-info,var(--color-text-primary,#2255CC));outline-offset:3px}
.actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:16px 0}.summary{font-size:16px;font-weight:600}
.row{display:grid;grid-template-columns:28px 1fr;align-items:center;gap:8px;border-top:1px solid var(--color-border-secondary,#DFE3EB);padding:8px 0;min-height:52px;cursor:pointer}
.row input{width:20px;height:20px;accent-color:var(--color-ring-info,var(--color-text-primary,#2255CC))}.row span{overflow-wrap:anywhere}.row:last-child{border-bottom:1px solid var(--color-border-secondary,#DFE3EB)}
.detail{border-top:1px solid var(--color-border-secondary,#DFE3EB);padding:12px 0;overflow-wrap:anywhere}textarea{display:block;width:100%;resize:none;min-height:48px;padding:8px;font:inherit;color:inherit;background:transparent;border:1px solid var(--color-border-primary,#80868B);border-radius:12px;user-select:text;overflow-wrap:anywhere}.warning{color:var(--color-text-warning,var(--color-text-primary,#805500))}[hidden]{display:none!important}
@media(max-width:420px){body{padding:12px}.actions button{flex:1 1 auto}}
</style>
<main><h1>提供記録の承認待ち</h1><p id="scope" class="muted"></p><p id="notice" role="status" aria-live="polite">記録を読み込んでいます…</p><section id="view"></section></main>
<script>
'use strict';
const appOrigin = ${JSON.stringify(origin)};
const view=document.getElementById('view'), notice=document.getElementById('notice'), scope=document.getElementById('scope');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const date=x=>typeof x==='string'&&/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(x);
const ints=x=>Number.isSafeInteger(x)&&x>=0;
const stateName=x=>x==='pending'?'未承認':x==='remanded'?'差戻し':'';
let initialized=false, hostOrigin=null, capabilities={}, input=null, queue=null, chosen=new Set(), details=[], proposal=null, stage='loading', busy=false, seq=0, disposed=false;
const outstanding=new Map();
const message=(text,warning=false)=>{notice.textContent=text;notice.classList.toggle('warning',warning)};
function el(tag,text,cls){const node=document.createElement(tag);if(text!==undefined)node.textContent=String(text);if(cls)node.className=cls;return node}
function action(text,fn,primary=false){const b=el('button',text,primary?'primary':'');b.type='button';b.disabled=busy;b.addEventListener('click',fn);return b}
function send(payload){if(disposed)return;window.parent.postMessage({jsonrpc:'2.0',...payload},hostOrigin&&hostOrigin!=='null'?hostOrigin:'*')}
function request(method,params){return new Promise((resolve,reject)=>{if(disposed)return reject(new Error('ended'));const id=++seq;const timer=setTimeout(()=>{outstanding.delete(id);reject(new Error('unavailable'))},15000);outstanding.set(id,{resolve,reject,timer});send({id,method,params})})}
async function tool(name,args){if(!initialized||!capabilities.serverTools)throw new Error('unavailable');const r=await request('tools/call',{name,arguments:args});if(!r||r.isError||!r.structuredContent||typeof r.structuredContent!=='object')throw new Error('unavailable');return r.structuredContent}
// Only the official semantic color variables used by this resource; no host CSS/fonts or external assets.
const hostColorKeys=['--color-background-primary','--color-text-primary','--color-text-secondary','--color-background-inverse','--color-text-inverse','--color-border-primary','--color-border-secondary','--color-ring-info','--color-text-warning'];
let hostTheme='light',hostColors={};
function applyContext(ctx){
 if(ctx?.theme==='dark'||ctx?.theme==='light')hostTheme=ctx.theme;
 if(ctx?.styles?.variables&&typeof ctx.styles.variables==='object')hostColors=ctx.styles.variables;
 const valid=key=>typeof hostColors[key]==='string'&&CSS.supports('color',hostColors[key]);
 // Foreground/background pairs must be supplied together to avoid unreadable partial host palettes.
 const base=valid('--color-background-primary')&&valid('--color-text-primary');
 const inverse=valid('--color-background-inverse')&&valid('--color-text-inverse');
 const style=document.documentElement.style;style.colorScheme=base?hostTheme:'light';
 for(const key of hostColorKeys){
  style.removeProperty(key);
  if(base&&valid(key)&&(!key.endsWith('-inverse')||inverse))style.setProperty(key,hostColors[key]);
 }
}
function validInput(args){return args&&uuid(args.organization_id)&&date(args.start_date)&&date(args.end_date)&&args.start_date<=args.end_date&&(!args.status||['pending','remanded'].includes(args.status))}
function validQueue(q){return q&&q.start_date===input.start_date&&q.end_date===input.end_date&&(q.status??null)===(input.status??null)&&q.counts&&ints(q.counts.pending)&&ints(q.counts.remanded)&&Array.isArray(q.records)&&q.records.length<=100&&typeof q.has_more==='boolean'&&ints(q.limit)&&ints(q.offset)&&new Set(q.records.map(r=>r.id)).size===q.records.length&&q.records.every(r=>uuid(r.id)&&uuid(r.client_id)&&date(r.service_date)&&r.service_date>=q.start_date&&r.service_date<=q.end_date&&stateName(r.status)&&(!q.status||r.status===q.status))}
function serviceDate(r){
 if(date(r.service_date))return r.service_date;
 if(r.service_date!==null||typeof r.start_at!=='string'||!Number.isFinite(Date.parse(r.start_at)))return null;
 return new Date(Date.parse(r.start_at)+9*60*60*1000).toISOString().slice(0,10);
}
function rowTitle(r){return r.service_date+'　'+stateName(r.status)}
function timeLabel(r){
 const fmt=new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 if(typeof r.start_at!=='string'||typeof r.end_at!=='string'||!Number.isFinite(Date.parse(r.start_at))||!Number.isFinite(Date.parse(r.end_at)))return '時間情報なし';
 return fmt.format(new Date(r.start_at))+' 〜 '+fmt.format(new Date(r.end_at));
}
function safeLink(url,batch){try{const u=new URL(url);return appOrigin&&u.origin===appOrigin&&!u.username&&!u.password&&!u.search&&!u.hash&&u.pathname==='/app/mcp-record-transition-batch/'+batch?u.href:null}catch{return null}}
function render(){
 if(disposed)return;
 view.replaceChildren();
 if(stage==='loading'||stage==='error')return;
 if(stage==='list'){
  view.append(el('p','未承認 '+queue.counts.pending+'件　差戻し '+queue.counts.remanded+'件','summary'));
  if(queue.records.length===0)view.append(el('p','この表示条件に対象の記録はありません。'));
  else view.append(el('p','表示中 '+(queue.offset+1)+'〜'+(queue.offset+queue.records.length)+'件'+(queue.has_more?'（続きあり。次のページは会話から検索できます）':''),'muted'));
  const list=el('div');
  for(const r of queue.records){
   const label=el('label',undefined,'row'), box=el('input');box.type='checkbox';box.checked=chosen.has(r.id);box.disabled=busy||!capabilities.serverTools||(!box.checked&&chosen.size>=20);box.setAttribute('aria-label',rowTitle(r)+' 記録 '+r.id);
   box.addEventListener('change',()=>{if(box.checked)chosen.add(r.id);else chosen.delete(r.id);render();view.querySelectorAll('input')[queue.records.indexOf(r)]?.focus()});
   const text=el('span');text.append(el('span',rowTitle(r)),el('br'),el('small',timeLabel(r)+'　記録 '+r.id));label.append(box,text);list.append(label);
  }
  view.append(list);
  const bar=el('div',undefined,'actions'), b=action(chosen.size+'件の内容を確認',checkDetails,true);b.disabled=busy||!chosen.size||!capabilities.serverTools;bar.append(b);view.append(bar);
  return;
 }
 if(stage==='review'){
  view.append(el('h2',details.length+'件の承認案'));
  for(const r of details){const d=el('div',undefined,'detail');d.append(el('strong',r.service_date+'　'+stateName(r.status)+' → 承認済み'),el('p',timeLabel(r)+'　記録 '+r.id+' ／ 版 '+r.current_version,'muted'));view.append(d)}
  view.append(el('p','案を作成しても記録は変わりません。原本の照合と正式な承認はCareRecordで行います。'));
  const bar=el('div',undefined,'actions');bar.append(action('本人確認用の案を作成',prepare,true),action('選択に戻る',()=>{details=[];stage='list';message('承認する記録を選択してください。');render()}));view.append(bar);return;
 }
 if(stage==='uncertain'){view.append(el('p','案の作成結果を確認できません。自動で再作成しません。会話またはCareRecordで状態を確認してください。'));return}
 if(stage==='proposal'||stage==='completed'||stage==='expired'||stage==='changed'){
  view.append(el('h2',stage==='completed'?'承認済み '+details.length+'件':stage==='expired'?'案の期限切れ':stage==='changed'?'記録の内容が変更されました':'本人確認待ち '+details.length+'件'));
  view.append(el('p','案ID '+proposal.batch_id,'muted'));
  if(stage==='proposal'){
   view.append(el('p','有効期限 '+proposal.expires_at,'muted'));
   const a=el('div',undefined,'actions');
   if(proposal.url&&capabilities.openLinks)a.append(action('CareRecordで本人確認',openReview,true));
   const b=action('処理結果を確認',checkResult,!(proposal.url&&capabilities.openLinks));a.append(b);view.append(a);
   if(proposal.url){
    const field=el('textarea');field.readOnly=true;field.rows=2;field.value=proposal.url;field.setAttribute('aria-label','本人確認の正規URL');
    view.append(el('p','開けない場合はURLを選択・コピーし、ご自身のブラウザのアドレス欄に貼り付けて開いてください。','muted'),field,action('URLを選択',()=>{field.focus();field.select()}));
   }
   else view.append(el('p','本人確認リンクを取得できません。会話で正規のリンクを確認してください。','warning'));
  }
  if(stage!=='proposal')view.append(el('p','最新の一覧は会話から取得してください。'));
 }
}
async function checkDetails(){
 if(busy||stage!=='list'||!chosen.size||chosen.size>20)return;
 busy=true;message('選択した記録の現在の版を確認しています…');render();
 try{
  const selected=queue.records.filter(r=>chosen.has(r.id)), checked=[];
  for(const row of selected){
   const got=await tool('get_record',{organization_id:input.organization_id,record_id:row.id}), r=got.record;
   if(!r||r.id!==row.id||r.client_id!==row.client_id||serviceDate(r)!==row.service_date||r.status!==row.status||!ints(r.current_version))throw new Error('changed');
   checked.push({id:r.id,service_date:row.service_date,status:r.status,current_version:r.current_version,start_at:r.start_at,end_at:r.end_at});
  }
  if(disposed)return; details=checked;stage='review';message('確認する対象と版を固定しました。');
 }catch{if(!disposed){details=[];message('記録を確認できません。対象・状態が変わった場合は会話から最新の一覧を取得してください。',true);stage='list'}}
 finally{busy=false;render()}
}
async function prepare(){
 if(busy||stage!=='review')return;busy=true;message('本人確認用の案を作成しています…');render();
 try{
  const got=await tool('prepare_record_transition_batch',{organization_id:input.organization_id,records:details.map(r=>({record_id:r.id,expected_version:r.current_version})),transition:'approve'});
  if(disposed)return;
  if(got.status!=='confirmation_required'||!uuid(got.batch_id)||got.count!==details.length||typeof got.expires_at!=='string'||!Number.isFinite(Date.parse(got.expires_at)))throw new Error('unknown');
  proposal={batch_id:got.batch_id,expires_at:got.expires_at,url:safeLink(got.review_url,got.batch_id)};stage='proposal';message('案を作成しました。記録にはまだ反映されていません。');
 }catch{if(!disposed){stage='uncertain';message('案の作成結果が不明です。重複作成を防ぐため再送しません。',true)}}
 finally{busy=false;render()}
}
async function openReview(){
 if(busy||stage!=='proposal'||!proposal.url||!capabilities.openLinks)return;busy=true;render();
 try{const result=await request('ui/open-link',{url:proposal.url});if(result?.isError===true)throw new Error('link denied');message('CareRecordで本人確認した後、処理結果を確認してください。')}
 catch{message('リンクを開けません。下の正規URLをコピーし、ブラウザで開いてください。',true)}
 finally{busy=false;render()}
}
async function checkResult(){
 if(busy||stage!=='proposal')return;busy=true;message('処理結果を照会しています…');render();
 try{
  const got=await tool('get_record_transition_batch_result',{organization_id:input.organization_id,batch_id:proposal.batch_id}),r=got.result;
  if(disposed)return;
  if(r?.status==='confirmation_required'&&r.count===details.length)message('本人確認待ちです。まだ承認されていません。');
  else if(r?.status==='expired'||r?.status==='changed'){stage=r.status;message('この案の処理を続けることはできません。',true)}
  else if(r?.status==='completed'&&r.count===details.length&&Array.isArray(r.items)&&r.items.length===details.length&&new Set(r.items.map(x=>x.report_id)).size===details.length&&r.items.every(x=>x.status==='approved'&&details.some(d=>d.id===x.report_id))){stage='completed';message('全件の承認結果を確認しました。')}
  else message('結果を確認できません。未処理とは断定できません。再実行せず結果を照会してください。',true);
 }catch{message('結果を取得できません。再実行せず結果を照会してください。',true)}
 finally{busy=false;render()}
}
window.addEventListener('message',e=>{
 if(e.source!==window.parent||!e.data||e.data.jsonrpc!=='2.0'||disposed||(hostOrigin!==null&&e.origin!==hostOrigin))return;
 const m=e.data;
 if(m.id!==undefined&&!m.method&&outstanding.has(m.id)){const pending=outstanding.get(m.id);outstanding.delete(m.id);clearTimeout(pending.timer);if(!initialized)hostOrigin=e.origin;m.error?pending.reject(new Error('host error')):pending.resolve(m.result);return}
 if(!initialized)return;
 if(m.method==='ui/resource-teardown'&&m.id!==undefined){send({id:m.id,result:{}});disposed=true;outstanding.forEach(p=>{clearTimeout(p.timer);p.reject(new Error('ended'))});outstanding.clear();chosen.clear();details=[];proposal=null;queue=null;input=null;view.replaceChildren();scope.textContent='';message('表示を終了しました。');return}
 if(m.method==='ping'&&m.id!==undefined){send({id:m.id,result:{}});return}
 if(m.method==='ui/notifications/host-context-changed'){applyContext(m.params);return}
 if(stage!=='loading')return;
 if(m.method==='ui/notifications/tool-input'&&input===null){if(validInput(m.params?.arguments))input=m.params.arguments;else {stage='error';message('検索条件を確認できません。会話から再検索してください。',true)}}
 if(m.method==='ui/notifications/tool-cancelled'){stage='error';message('検索を中止しました。',true)}
 if(m.method==='ui/notifications/tool-result'){
  const q=m.params?.structuredContent;
  if(!input||m.params?.isError||!validQueue(q)){stage='error';message('記録を取得できません。正常な0件とは異なります。会話から再検索してください。',true);return}
  queue=q;stage='list';scope.textContent=q.start_date+' 〜 '+q.end_date+'（JST）';message(capabilities.serverTools?'承認する記録を選択してください。':'このホストでは操作できません。会話またはCareRecordから確認してください。');render();
 }
});
(async()=>{
 if(window.parent===window){message('会話内の対応ホストから操作してください。',true);return}
 try{
  const result=await request('ui/initialize',{appInfo:{name:'CareRecord approval queue',version:'1.0.0'},appCapabilities:{},protocolVersion:'2026-01-26'});
  if(result?.protocolVersion!=='2026-01-26')throw new Error('unsupported');
  capabilities=result.hostCapabilities??{};applyContext(result.hostContext);initialized=true;send({method:'ui/notifications/initialized',params:{}});
  if(typeof ResizeObserver!=='undefined')new ResizeObserver(()=>send({method:'ui/notifications/size-changed',params:{height:Math.ceil(document.body.scrollHeight)}})).observe(document.body);
 }catch{message('このホストでは操作画面を利用できません。会話の結果とCareRecordの正規画面をご利用ください。',true)}
})();
</script></html>`;
}
