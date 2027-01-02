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
.detail{border-top:1px solid var(--color-border-secondary,#DFE3EB);padding:12px 0;overflow-wrap:anywhere}textarea{display:block;width:100%;resize:vertical;min-height:48px;padding:8px;font:inherit;color:inherit;background:transparent;border:1px solid var(--color-border-primary,#80868B);border-radius:12px;user-select:text;overflow-wrap:anywhere}pre{font:inherit;white-space:pre-wrap;overflow-wrap:anywhere;max-height:240px;overflow:auto}.quality-list{padding-left:24px}summary{cursor:pointer}.warning{color:var(--color-text-warning,var(--color-text-primary,#805500))}[hidden]{display:none!important}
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
const stateName=x=>x==='pending'?'未承認':x==='remanded'?'差戻し':x==='approved'?'承認済み':'';
let fallbackRecordLinks=new Set(), proposalLinkFallback=false;
let initialized=false, hostOrigin=null, capabilities={}, input=null, queue=null, approvedQueue=null, transition='approve', reason='', chosen=new Set(), details=[], proposal=null, stage='loading', busy=false, seq=0, disposed=false;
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
function validQueue(q){return q&&q.start_date===input.start_date&&q.end_date===input.end_date&&(q.status??null)===(input.status??null)&&q.counts&&ints(q.counts.pending)&&ints(q.counts.remanded)&&Array.isArray(q.records)&&q.records.length<=100&&typeof q.has_more==='boolean'&&ints(q.limit)&&ints(q.offset)&&new Set(q.records.map(r=>r.id)).size===q.records.length&&q.records.every(r=>uuid(r.id)&&uuid(r.client_id)&&date(r.service_date)&&r.service_date>=q.start_date&&r.service_date<=q.end_date&&['pending','remanded'].includes(r.status)&&(!q.status||r.status===q.status))}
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
function safeLink(url,id,batch){try{const u=new URL(url);return appOrigin&&u.origin===appOrigin&&!u.username&&!u.password&&!u.search&&!u.hash&&u.pathname==='/app/mcp-record-transition'+(batch?'-batch':'')+'/'+id?u.href:null}catch{return null}}
const verb=()=>transition==='approve'?'承認':'差戻し';
const targetState=()=>transition==='approve'?'approved':'remanded';
const rows=()=>transition==='approve'?queue.records:approvedQueue?.records??[];
function recordUrl(r){if(!appOrigin||!uuid(r.client_id)||!uuid(r.id))return null;return appOrigin+'/app/record/'+r.client_id+'?reportId='+r.id}
async function openRecord(r){const url=recordUrl(r);if(!url)return;try{const out=await request('ui/open-link',{url});if(out?.isError)throw Error('unavailable')}catch{fallbackRecordLinks.add(r.id);render();message('リンクを開けません。対象の正規URLをコピーして開いてください。',true)}}
async function loadPending(offset){if(busy||stage!=='list'||transition!=='approve'||!ints(offset)||offset>10000)return;chosen.clear();details=[];reason='';busy=true;message('対象を再取得しています…');render();try{const q=await tool('list_approval_queue',{...input,limit:queue.limit,offset});if(!validQueue(q)||q.offset!==offset||q.limit!==queue.limit)throw Error('unavailable');queue=q;message('最新の一覧から対象を選択してください。')}catch{message('再取得できません。表示は前回の取得内容です。最新状態はCareRecordで確認してください。',true)}finally{busy=false;render()}}
function validApproved(q,offset){return q&&Array.isArray(q.records)&&q.records.length<=50&&q.limit===50&&q.offset===offset&&typeof q.has_more==='boolean'&&new Set(q.records.map(r=>r.id)).size===q.records.length&&q.records.every(r=>uuid(r.id)&&uuid(r.client_id)&&date(r.service_date)&&r.service_date>=input.start_date&&r.service_date<=input.end_date&&r.status==='approved')}
async function loadApproved(offset){
 if(busy||stage!=='list'||transition!=='remand'||!ints(offset)||offset>10000)return;
 chosen.clear();details=[];reason='';approvedQueue=null;busy=true;
 message('差戻し対象の承認済み記録を読み込んでいます…');render();
 try{
  const q=await tool('list_records',{organization_id:input.organization_id,start_date:input.start_date,end_date:input.end_date,status:'approved',limit:50,offset});
  if(!validApproved(q,offset))throw new Error('unavailable');
  if(!disposed){approvedQueue=q;message('差し戻す承認済み記録を選択してください。')}
 }catch{if(!disposed)message('承認済み記録を取得できません。0件とは異なります。承認に戻るか会話から確認してください。',true)}
 finally{busy=false;render()}
}
async function switchMode(next){
 if(busy||stage!=='list'||transition===next)return;
 chosen.clear();details=[];reason='';transition=next;approvedQueue=null;
 if(next==='approve'){message('承認する記録を選択してください。');render();return}
 await loadApproved(0);
}
function renderQuality(d,r){
 if(!r.quality){d.append(el('p','品質点検を取得できません。未確認です。','warning'));return}
 d.append(el('p',r.quality.status==='needs_confirmation'?'品質点検：要確認':'品質点検：指摘なし（自動判定）'),el('p','点検対象の版 '+r.quality.current_version,'muted'));
 if(r.quality.issues.length){const ul=el('ul',undefined,'quality-list');for(const issue of r.quality.issues)ul.append(el('li',issue));d.append(ul)}
 d.append(el('p',r.quality.note,'muted'));
}
function render(){
 if(disposed)return;
 view.replaceChildren();
 if(stage==='loading'||stage==='error')return;
 if(stage==='list'){
  const modes=el('div',undefined,'actions');
  for(const [label,next] of [['未承認・差戻しを承認','approve'],['承認済みを差戻し','remand']]){const b=action(label,()=>switchMode(next),transition===next);b.disabled=busy||!capabilities.serverTools||transition===next;modes.append(b)}
  view.append(modes);
  view.append(el('p','未承認 '+queue.counts.pending+'件　差戻し '+queue.counts.remanded+'件','summary'));
  const page=transition==='approve'?queue:approvedQueue;
  if(!page)return;
  if(page.records.length===0)view.append(el('p','この表示条件に対象の記録はありません。'));
  else view.append(el('p','表示中 '+(page.offset+1)+'〜'+(page.offset+page.records.length)+'件'+(page.has_more?(transition==='approve'?'（続きあり）':'（続きあり）'):''),'muted'));
  const list=el('div');
  for(const r of rows()){
   const label=el('label',undefined,'row'), box=el('input');box.type='checkbox';box.checked=chosen.has(r.id);box.disabled=busy||!capabilities.serverTools||(!box.checked&&chosen.size>=20);box.setAttribute('aria-label',rowTitle(r)+' 記録 '+r.id);
   box.addEventListener('change',()=>{if(box.checked)chosen.add(r.id);else chosen.delete(r.id);render();view.querySelectorAll('input')[rows().indexOf(r)]?.focus()});
   const text=el('span');text.append(el('span',rowTitle(r)),el('br'),el('small',timeLabel(r)),el('br'),el('small','利用者 '+r.client_id.slice(-8)+(uuid(r.helper_id)?' ／ 担当 '+r.helper_id.slice(-8):'')));label.append(box,text);const item=el('div');item.append(label);const url=recordUrl(r);if(url&&capabilities.openLinks)item.append(action('CareRecordで対象を確認',()=>openRecord(r)));const ids=el('details');ids.append(el('summary','記録・利用者・担当ID'),el('p','記録 '+r.id),el('p','利用者 '+r.client_id));if(uuid(r.helper_id))ids.append(el('p','担当 '+r.helper_id));if(url&&(!capabilities.openLinks||fallbackRecordLinks.has(r.id))){const field=el('textarea');field.readOnly=true;field.value=url;field.setAttribute('aria-label','対象記録の正規URL '+r.id);ids.append(field);ids.open=true}item.append(ids);list.append(item);
  }
  view.append(list);
  if(transition==='approve'&&capabilities.serverTools){const pages=el('div',undefined,'actions');pages.append(action('一覧を再取得',()=>loadPending(page.offset)));if(page.offset>0)pages.append(action('前のページ',()=>loadPending(Math.max(0,page.offset-page.limit))));if(page.has_more&&page.offset+page.limit<=10000)pages.append(action('次のページ',()=>loadPending(page.offset+page.limit)));view.append(pages)}
  if(transition==='remand'){
   view.append(el('p','承認済み記録の総件数は未取得です。表示中の対象のみ選択できます。','muted'));
   const pages=el('div',undefined,'actions');
   pages.append(action('一覧を再取得',()=>loadApproved(page.offset)));
   if(page.offset>0)pages.append(action('前のページ',()=>loadApproved(Math.max(0,page.offset-page.limit))));
   if(page.has_more&&page.offset+page.limit<=10000)pages.append(action('次のページ',()=>loadApproved(page.offset+page.limit)));
   view.append(pages);
  }
  const bar=el('div',undefined,'actions'), b=action(chosen.size+'件の内容を確認',checkDetails,true);b.disabled=busy||!chosen.size||!capabilities.serverTools;bar.append(b);view.append(bar);
  return;
 }
 if(stage==='review'){
  view.append(el('h2',details.length+'件の'+verb()+'案'));
  for(const r of details){const d=el('div',undefined,'detail');d.append(el('strong',r.service_date+'　'+stateName(r.status)+' → '+stateName(targetState())),el('p',timeLabel(r)+' ／ 利用者 '+r.client_id.slice(-8)+(uuid(r.helper_id)?' ／ 担当 '+r.helper_id.slice(-8):'')+' ／ 版 '+r.current_version,'muted'));renderQuality(d,r);const original=el('details');original.append(el('summary','現在の原本（参照できる本文）'),el('pre',r.original===null?'本文未取得':JSON.stringify(r.original,null,2)));d.append(original);view.append(d)}
  view.append(el('p','品質点検は参考情報です。正式な'+verb()+'・原本の照合はCareRecordで行います。案を作成しても記録は変わりません。'));
  const bar=el('div',undefined,'actions'), create=action('本人確認用の案を作成',prepare,true);
  if(transition==='remand'){
   const label=el('label','差戻し理由（選択した全件に適用）'), field=el('textarea');field.maxLength=500;field.value=reason;field.disabled=busy;label.append(field);view.append(label);create.disabled=busy||!reason.trim()||reason.trim().length>500;
   field.addEventListener('input',()=>{reason=field.value;create.disabled=busy||!reason.trim()||reason.trim().length>500});
  }
  bar.append(create,action('選択に戻る',()=>{details=[];stage='list';reason='';message(verb()+'する記録を選択してください。');render()}));view.append(bar);return;
 }
 if(stage==='uncertain'){view.append(el('p','案の作成結果を確認できません。自動で再作成しません。会話またはCareRecordで状態を確認してください。'));return}
 if(stage==='proposal'||stage==='completed'||stage==='expired'||stage==='changed'){
  view.append(el('h2',stage==='completed'?stateName(targetState())+' '+details.length+'件':stage==='expired'?'案の期限切れ':stage==='changed'?'記録の内容が変更されました':'本人確認待ち '+details.length+'件'));
  view.append(el('p','案ID '+proposal.id,'muted'));
  if(transition==='remand')view.append(el('p','差戻し理由：'+reason.trim()));
  if(stage==='proposal')for(const r of details)view.append(el('p',r.service_date+'　'+stateName(r.status)+' → '+stateName(targetState())+'　記録 '+r.id+' ／ 版 '+r.current_version,'muted'));
  if(stage==='proposal'){
   view.append(el('p','有効期限 '+proposal.expires_at,'muted'));
   const a=el('div',undefined,'actions');
   if(proposal.url&&capabilities.openLinks)a.append(action('CareRecordで本人確認',openReview,true));
   const b=action('処理結果を確認',checkResult,!(proposal.url&&capabilities.openLinks));a.append(b);view.append(a);
   if(proposal.url&&(!capabilities.openLinks||proposalLinkFallback)){
    const field=el('textarea');field.readOnly=true;field.rows=2;field.value=proposal.url;field.setAttribute('aria-label','本人確認の正規URL');
    view.append(el('p','開けない場合はURLを選択・コピーし、ご自身のブラウザのアドレス欄に貼り付けて開いてください。','muted'),field,action('URLを選択',()=>{field.focus();field.select()}));
   }
   else if(!proposal.url) view.append(el('p','本人確認リンクを取得できません。会話で正規のリンクを確認してください。','warning'));
  }
  if(stage==='completed')for(const r of details)view.append(el('p',r.service_date+'　'+stateName(targetState())+'　記録 '+r.id));
  if(stage!=='proposal')view.append(el('p','最新の一覧は会話から取得してください。'));
 }
}
async function checkDetails(){
 if(busy||stage!=='list'||!chosen.size||chosen.size>20)return;
 busy=true;message('選択した記録の現在の版を確認しています…');render();
 try{
  const selected=rows().filter(r=>chosen.has(r.id)), checked=[];
  for(const row of selected){
   const got=await tool('get_record',{organization_id:input.organization_id,record_id:row.id}), r=got.record;
   if(!r||r.id!==row.id||r.client_id!==row.client_id||(row.helper_id??null)!==(r.helper_id??null)||serviceDate(r)!==row.service_date||r.status!==row.status||!ints(r.current_version))throw new Error('changed');
   let quality=null;
   try{
    const got=await tool('check_record_quality',{organization_id:input.organization_id,record_id:r.id}),q=got.check;
    if(q?.record_id===r.id&&ints(q.current_version)&&q.current_version===r.current_version&&['needs_confirmation','no_issues_detected'].includes(q.status)&&Array.isArray(q.issues)&&q.issues.every(x=>typeof x==='string')&&typeof q.note==='string'&&(q.status==='needs_confirmation')===(q.issues.length>0))quality=q;
   }catch{/* Do not turn unavailable quality evidence into no findings. */}
   checked.push({id:r.id,client_id:row.client_id,helper_id:row.helper_id,service_date:row.service_date,status:r.status,current_version:r.current_version,start_at:r.start_at,end_at:r.end_at,original:r.values&&typeof r.values==='object'?r.values:null,quality});
  }
  if(disposed)return; details=checked;stage='review';message('確認する対象と版を固定しました。');
 }catch{if(!disposed){details=[];message('記録を確認できません。対象・状態が変わった場合は会話から最新の一覧を取得してください。',true);stage='list'}}
 finally{busy=false;render()}
}
async function prepare(){
 if(busy||stage!=='review'||(transition==='remand'&&(!reason.trim()||reason.trim().length>500)))return;busy=true;message('本人確認用の案を作成しています…');render();
 try{
  const batch=details.length>1, shared={organization_id:input.organization_id,transition,...(transition==='remand'?{reason:reason.trim()}:{})};
  const got=batch?await tool('prepare_record_transition_batch',{...shared,records:details.map(r=>({record_id:r.id,expected_version:r.current_version}))}):await tool('prepare_record_transition',{...shared,record_id:details[0].id,expected_version:details[0].current_version});
  if(disposed)return;
  const id=batch?got.batch_id:got.proposal_id;
  if(got.status!=='confirmation_required'||!uuid(id)||(batch&&got.count!==details.length)||typeof got.expires_at!=='string'||!Number.isFinite(Date.parse(got.expires_at)))throw new Error('unknown');
  proposal={id,batch,expires_at:got.expires_at,url:safeLink(got.review_url,id,batch)};stage='proposal';message('案を作成しました。記録にはまだ反映されていません。');
 }catch{if(!disposed){stage='uncertain';message('案の作成結果が不明です。重複作成を防ぐため再送しません。',true)}}
 finally{busy=false;render()}
}
async function openReview(){
 if(busy||stage!=='proposal'||!proposal.url||!capabilities.openLinks)return;busy=true;render();
 try{const result=await request('ui/open-link',{url:proposal.url});if(result?.isError===true)throw new Error('link denied');message('CareRecordで本人確認した後、処理結果を確認してください。')}
 catch{proposalLinkFallback=true;message('リンクを開けません。下の正規URLをコピーし、ブラウザで開いてください。',true)}
 finally{busy=false;render()}
}
async function checkResult(){
 if(busy||stage!=='proposal')return;busy=true;message('処理結果を照会しています…');render();
 try{
  const got=proposal.batch?await tool('get_record_transition_batch_result',{organization_id:input.organization_id,batch_id:proposal.id}):await tool('get_record_transition_result',{organization_id:input.organization_id,proposal_id:proposal.id}),r=got.result;
  if(disposed)return;
  if(r?.status==='confirmation_required'&&(!proposal.batch||r.count===details.length))message('本人確認待ちです。まだ'+verb()+'されていません。');
  else if(r?.status==='expired'||r?.status==='changed'){stage=r.status;message('この案の処理を続けることはできません。',true)}
  else if((!proposal.batch&&r?.status===targetState()&&r.report_id===details[0].id&&ints(r.version)&&r.version===details[0].current_version)||(proposal.batch&&r?.status==='completed'&&r.count===details.length&&Array.isArray(r.items)&&r.items.length===details.length&&new Set(r.items.map(x=>x.report_id)).size===details.length&&r.items.every(x=>x.status===targetState()&&ints(x.version)&&details.some(d=>d.id===x.report_id&&d.current_version===x.version)))){stage='completed';message('全件の'+verb()+'結果を確認しました。')}
  else message('結果を確認できません。未処理とは断定できません。再実行せず結果を照会してください。',true);
 }catch{message('結果を取得できません。再実行せず結果を照会してください。',true)}
 finally{busy=false;render()}
}
window.addEventListener('message',e=>{
 if(e.source!==window.parent||!e.data||e.data.jsonrpc!=='2.0'||disposed||(hostOrigin!==null&&e.origin!==hostOrigin))return;
 const m=e.data;
 if(m.id!==undefined&&!m.method&&outstanding.has(m.id)){const pending=outstanding.get(m.id);outstanding.delete(m.id);clearTimeout(pending.timer);if(!initialized)hostOrigin=e.origin;m.error?pending.reject(new Error('host error')):pending.resolve(m.result);return}
 if(!initialized)return;
 if(m.method==='ui/resource-teardown'&&m.id!==undefined){send({id:m.id,result:{}});disposed=true;outstanding.forEach(p=>{clearTimeout(p.timer);p.reject(new Error('ended'))});outstanding.clear();chosen.clear();details=[];proposal=null;queue=null;approvedQueue=null;reason='';input=null;view.replaceChildren();scope.textContent='';message('表示を終了しました。');return}
 if(m.method==='ping'&&m.id!==undefined){send({id:m.id,result:{}});return}
 if(m.method==='ui/notifications/host-context-changed'){applyContext(m.params);return}
 if(stage!=='loading')return;
 if(m.method==='ui/notifications/tool-input'&&input===null){if(validInput(m.params?.arguments))input=m.params.arguments;else {stage='error';message('検索条件を確認できません。会話から再検索してください。',true)}}
 if(m.method==='ui/notifications/tool-cancelled'){stage='error';message('検索を中止しました。',true)}
 if(m.method==='ui/notifications/tool-result'){
  const q=m.params?.structuredContent;
  if(!input||m.params?.isError||!validQueue(q)){stage='error';message('記録を取得できません。正常な0件とは異なります。会話から再検索してください。',true);return}
  queue=q;stage='list';scope.textContent=q.start_date+' 〜 '+q.end_date+'（JST）';message(capabilities.serverTools?'対象の氏名はCareRecordで確認し、承認する記録を選択してください。':'このホストでは操作できません。会話またはCareRecordから確認してください。');render();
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
