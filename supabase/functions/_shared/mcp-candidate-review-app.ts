// Candidate review and outcome readback use only the existing limited read
// tool. Original review, correction and approval remain the ordinary Web flow.
export const candidateReviewResourceUri = 'ui://carerecord/candidate-review-v1.html';
export function candidateReviewHtml(appOrigin?: string): string {
  let origin: string | null = null;
  try {
    const u = new URL(appOrigin ?? '');
    if (u.protocol === 'https:' && !u.username && !u.password && u.pathname === '/' && !u.search && !u.hash) origin = u.origin;
  } catch { /* Do not offer an unverified review link. */ }
  return `<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AI取込候補の確認</title><style>
:root{color-scheme:light dark;font:14px/1.55 system-ui,sans-serif;color:var(--color-text-primary,light-dark(#202124,#e8eaed));background:var(--color-background-primary,light-dark(#fff,#202124))}*{box-sizing:border-box}body{margin:0;padding:16px}h1{font-size:19px;margin:0 0 8px}h2{font-size:16px;margin:12px 0}h3{font-size:14px;margin:6px 0}p{margin:6px 0;overflow-wrap:anywhere}.muted{color:var(--color-text-secondary,var(--color-text-primary,light-dark(#5f6368,#bdc1c6)))}.row{padding:12px 0;border-top:1px solid var(--color-border-secondary,light-dark(#dadce0,#5f6368));overflow-wrap:anywhere}.choice{display:flex;gap:12px;align-items:center;min-height:44px}.choice input{width:20px;height:20px;accent-color:var(--color-ring-info,#2255cc)}button{min-height:44px;font:inherit;color:inherit;background:transparent;border:1px solid var(--color-border-primary,#80868b);border-radius:999px;padding:8px 16px;margin:4px 6px 4px 0;cursor:pointer}button.primary{color:var(--color-text-inverse,#fff);background:var(--color-background-inverse,#2255cc);border-color:transparent}button:disabled{opacity:.5;cursor:default}button:focus-visible,input:focus-visible,textarea:focus-visible,summary:focus-visible{outline:3px solid var(--color-ring-info,#2255cc);outline-offset:3px}textarea{width:100%;font:inherit;color:inherit;background:transparent;min-height:48px;border:1px solid var(--color-border-primary,#80868b);border-radius:8px;padding:8px;resize:vertical}pre{font:inherit;white-space:pre-wrap;overflow-wrap:anywhere}details{padding:6px 0}
</style><main><h1>AI取込候補の確認</h1><p id="notice" role="status" aria-live="polite">候補を確認しています…</p><section id="view"></section></main><script>
'use strict';
const origin=${JSON.stringify(origin)}, notice=document.getElementById('notice'), view=document.getElementById('view');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const same=(a,b)=>uuid(a)&&uuid(b)&&a.toLowerCase()===b.toLowerCase();
const obj=x=>x&&typeof x==='object'&&!Array.isArray(x);
const date=x=>typeof x==='string'&&Number.isFinite(Date.parse(x));
const integer=x=>Number.isSafeInteger(x)&&x>=0;
const row=x=>obj(x)&&uuid(x.candidate_id)&&x.status==='pending_review'&&date(x.created_at)&&typeof x.source_file_name==='string'&&x.source_file_name.length<=255&&typeof x.review_available==='boolean';
const detail=(x,id)=>obj(x)&&same(x.candidate_id,id)&&(x.status==='unavailable'||x.status==='record_created'&&uuid(x.report_id)&&['draft','pending','approved','remanded'].includes(x.report_status)&&date(x.reviewed_at)||row(x)&&obj(x.payload)&&obj(x.payload.meta)&&obj(x.payload.values)&&Array.isArray(x.payload.warnings)&&x.payload.warnings.length<=50&&x.payload.warnings.every(w=>typeof w==='string')&&['high','medium','low'].includes(x.payload.confidence)&&JSON.stringify(x.payload).length<=100000);
const pageValid=(p,a)=>p?.status==='pending_list'&&Array.isArray(p.items)&&integer(p.limit)&&p.limit===(a.limit??20)&&integer(p.offset)&&p.offset===(a.offset??0)&&typeof p.has_more==='boolean'&&p.items.length<=p.limit&&(!p.has_more||p.items.length===p.limit)&&p.items.every(row)&&new Set(p.items.map(r=>r.candidate_id.toLowerCase())).size===p.items.length;
let linkFallback=new Set(),confirmed=new Set(),pageStale=false;
let host=null,cap={},ready=false,disposed=false,received=false,busy=false,seq=0,input=null,page=null,chosen=new Set(),details=new Map();
const pending=new Map();
// Only semantic color values, never arbitrary host CSS or external assets.
const hostColorKeys=['--color-background-primary','--color-text-primary','--color-text-secondary','--color-background-inverse','--color-text-inverse','--color-border-primary','--color-border-secondary','--color-ring-info'];
let hostTheme=null,hostColors={};
function applyHostContext(ctx){
 if(ctx?.theme==='dark'||ctx?.theme==='light')hostTheme=ctx.theme;
 if(ctx?.styles?.variables&&typeof ctx.styles.variables==='object')hostColors=ctx.styles.variables;
 const ok=k=>typeof hostColors[k]==='string'&&hostColors[k].length<=200&&!/var\\s*\\(|^\\s*(inherit|initial|unset|revert(?:-layer)?|currentcolor)\\s*$/i.test(hostColors[k])&&CSS.supports('color',hostColors[k]);
 const base=ok(hostColorKeys[0])&&ok(hostColorKeys[1]),inverse=ok(hostColorKeys[3])&&ok(hostColorKeys[4]);
 const style=document.documentElement.style;style.colorScheme=hostTheme??'light dark';
 for(const k of hostColorKeys){style.removeProperty(k);if(base&&ok(k)&&(!k.endsWith('-inverse')||inverse))style.setProperty(k,hostColors[k])}
}

function el(tag,txt,cls){const e=document.createElement(tag);if(txt!==undefined)e.textContent=String(txt);if(cls)e.className=cls;return e}
function send(m){if(!disposed)window.parent.postMessage({jsonrpc:'2.0',...m},host&&host!=='null'?host:'*')}
function req(method,params){return new Promise((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(new Error('timeout'))},15000);pending.set(id,{resolve,reject,timer});send({id,method,params})})}
function button(txt,f,primary=false){const b=el('button',txt,primary?'primary':'');b.type='button';b.disabled=busy;b.onclick=f;return b}
function validLink(v,id){try{const u=new URL(v);return origin&&u.origin===origin&&!u.username&&!u.password&&!u.hash&&u.pathname==='/app/ai-candidates'&&u.searchParams.size===1&&same(u.searchParams.get('candidate_id'),id)?u.href:null}catch{return null}}
async function read(args){if(!cap.serverTools||!input)throw new Error('unavailable');const r=await req('tools/call',{name:'review_import_candidates',arguments:{organization_id:input.organization_id,...args}});if(r?.isError||!obj(r?.structuredContent))throw new Error('unavailable');return r.structuredContent}
async function selectedOne(id){try{const r=await read({candidate_id:id});if(!detail(r,id))throw Error('invalid');details.set(id,r);if(r.status==='record_created'){confirmed.add(id);if(page){chosen.delete(id);pageStale=true}}}catch{details.set(id,{status:'read_failed',candidate_id:id})}}
async function perform(fn){if(busy||disposed)return;busy=true;render();try{await fn()}catch{notice.textContent='取得できません。0件・未処理とは断定できません。'}finally{busy=false;render()}}
function readSelection(){return perform(async()=>{for(const [id,d] of details)if(d.status!=='record_created')details.delete(id);const selected=[...chosen];for(const id of selected)await selectedOne(id);notice.textContent=selected.length+'件を個別に照会しました。正式処理はCareRecordで原本と照合してください。'})}
function reread(id){return perform(async()=>{await selectedOne(id);notice.textContent='処理結果を再照会しました。結果不明の場合、別のIDで再送しないでください。'})}
function readPage(offset){return perform(async()=>{const next={limit:page.limit,offset};const r=await read(next);if(!pageValid(r,next))throw Error('invalid');page=r;pageStale=false;chosen.clear();for(const [id,d] of details)if(d.status!=='record_created')details.delete(id);notice.textContent='最新の確認待ち候補を表示しています。'})}
const knownWarnings=new Map([['time missing','時刻が未入力です。原本を確認してください。'],['date missing','記録日が未入力です。原本を確認してください。']]);
const labels={pending_review:'原本確認待ち',record_created:'正式記録の作成を確認',unavailable:'状態未確認',read_failed:'再照会できません'};
function renderDetail(r){
 const section=el('article',undefined,'row');
 section.append(el('h3',labels[r.status]??'状態未確認'));const refs=el('details');refs.append(el('summary','候補ID・正式記録ID'),el('p','候補ID：'+r.candidate_id));if(r.status==='record_created')refs.append(el('p','正式記録ID：'+r.report_id));
 if(r.status==='pending_review'){
  section.append(el('p',r.source_file_name||'ファイル名なし'),el('p','読取信頼度：'+({high:'高',medium:'中',low:'低'})[r.payload.confidence]));
  const metaNames={date:'記録日',service_date:'記録日',client_name:'利用者名',helper_name:'担当者名',staff_name:'職員名',start_time:'開始時刻',end_time:'終了時刻',start_at:'開始日時',end_at:'終了日時',service_time:'提供時間',travel_time:'移動時間'};
  const known=Object.entries(metaNames).filter(([k])=>typeof r.payload.meta[k]==='string'||typeof r.payload.meta[k]==='number');if(known.length){section.append(el('p','読取候補（原本未確認）','muted'));for(const [k,label] of known)section.append(el('p',label+'：'+r.payload.meta[k]))}
  if(r.payload.warnings.length){section.append(el('p','確認事項','muted'));const w=el('ul');for(const warning of r.payload.warnings)w.append(el('li',knownWarnings.get(warning)??warning));section.append(w)}
  const info=el('details');info.append(el('summary','候補の読取内容（原本ではありません）'),el('pre',JSON.stringify(r.payload.meta,null,2)),el('pre',JSON.stringify(r.payload.values,null,2)));section.append(info);
  section.append(el('p','原本PDF・画像はこの画面にありません。既存の原本で照合し、必要な補足・修正を正式Webで行ってください。','muted'));
  if(r.review_available){
   const url=validLink(r.review_url,r.candidate_id);
   if(url){
    if(cap.openLinks)section.append(button('CareRecordでこの候補を確認',async()=>{try{const out=await req('ui/open-link',{url});if(out?.isError)throw Error('unavailable')}catch{linkFallback.add(r.candidate_id);render();notice.textContent='正規URLをコピーしてブラウザで開いてください。'}},true));
    if(!cap.openLinks||linkFallback.has(r.candidate_id)){const field=el('textarea');field.readOnly=true;field.rows=2;field.value=url;field.setAttribute('aria-label','候補 '+r.candidate_id+' の正規URL');section.append(field);}
   }else section.append(el('p','この候補の正規URLを取得できません。','muted'));
  }else section.append(el('p','正式確認は権限のある管理者が行います。','muted'));
 }else if(r.status==='record_created'){section.append(el('p','現在の記録状態：'+({approved:'承認済み',pending:'承認待ち',draft:'下書き',remanded:'差戻し'})[r.report_status]))}
 else section.append(el('p','候補が見つからないことは正式作成済み・未処理の証明ではありません。'));
 section.append(refs);const b=button('処理結果を再確認',()=>reread(r.candidate_id));b.disabled=busy||!cap.serverTools;section.append(b);view.append(section);
}
function render(){if(disposed)return;view.replaceChildren();
 if(page){
  const visible=page.items.filter(r=>!confirmed.has(r.candidate_id));view.append(el('p',(pageStale?'前回取得した一覧・処理済みを除外：':'確認待ち候補 ')+visible.length+'件表示中'+(page.has_more?'（続きあり）':'')+'。正式記録の件数ではありません。'));
  if(!visible.length)view.append(el('p','このページには確認待ち候補がありません。'));
  for(const r of visible){const label=el('label',undefined,'row choice'),box=el('input');box.type='checkbox';box.checked=chosen.has(r.candidate_id);box.disabled=busy||!cap.serverTools||(!box.checked&&chosen.size>=10);box.setAttribute('aria-label','候補 '+r.candidate_id+' を選択');box.onchange=()=>{if(box.checked)chosen.add(r.candidate_id);else{chosen.delete(r.candidate_id);details.delete(r.candidate_id)}render();view.querySelectorAll('input')[visible.indexOf(r)]?.focus()};label.append(box,el('span',(r.source_file_name||'ファイル名なし')+' ／ '+new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',dateStyle:'short',timeStyle:'short'}).format(new Date(r.created_at))+' ／ 候補 '+r.candidate_id.slice(-8)));view.append(label)}
  const b=button(chosen.size+'件の候補を確認',readSelection,true);b.disabled=busy||!cap.serverTools||!chosen.size;view.append(b);
  if(cap.serverTools)view.append(button('一覧を再取得',()=>readPage(page.offset)));
  if(cap.serverTools&&page.offset>0)view.append(button('前のページ',()=>readPage(Math.max(0,page.offset-page.limit))));
  if(cap.serverTools&&page.has_more&&page.offset+page.limit<=10000)view.append(button('次のページ',()=>readPage(page.offset+page.limit)));
 }
 for(const r of details.values())renderDetail(r);
}
window.addEventListener('message',e=>{
 if(disposed||e.source!==window.parent||e.data?.jsonrpc!=='2.0'||(host!==null&&host!==e.origin))return;const m=e.data;
 if(m.id!==undefined&&!m.method&&pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);clearTimeout(p.timer);if(!ready)host=e.origin;m.error?p.reject():p.resolve(m.result);return}
 if(!ready)return;if(m.method==='ping'&&m.id!==undefined){send({id:m.id,result:{}});return}
 if(m.method==='ui/resource-teardown'&&m.id!==undefined){send({id:m.id,result:{}});disposed=true;pending.forEach(p=>{clearTimeout(p.timer);p.reject()});pending.clear();input=null;page=null;chosen.clear();details.clear();confirmed.clear();linkFallback.clear();view.replaceChildren();notice.textContent='表示を終了しました。';return}
 if(m.method==='ui/notifications/host-context-changed'){applyHostContext(m.params);return}
 if(received)return;
 if(m.method==='ui/notifications/tool-input'&&!input){const a=m.params?.arguments;if(uuid(a?.organization_id)&&(!a.candidate_id||uuid(a.candidate_id)))input=a;else{received=true;notice.textContent='対象を確認できません。'}return}
 if(m.method==='ui/notifications/tool-cancelled'){received=true;notice.textContent='照会を中止しました。';return}
 if(m.method==='ui/notifications/tool-result'){received=true;const r=m.params?.structuredContent;if(!input||m.params?.isError){notice.textContent='照会できません。正常な0件とは異なります。';return}if(input.candidate_id){if(!detail(r,input.candidate_id)){notice.textContent='照会結果を確認できません。';return}details.set(input.candidate_id,r)}else{if(!pageValid(r,input)){notice.textContent='一覧を取得できません。正常な0件とは異なります。';return}page=r}notice.textContent='候補と正式記録は別です。確認する候補を選択してください。';render()}
});
(async()=>{if(window.parent===window){notice.textContent='会話内でご利用ください。';return}try{const r=await req('ui/initialize',{appInfo:{name:'CareRecord candidate review',version:'1.0.0'},appCapabilities:{},protocolVersion:'2026-01-26'});if(r?.protocolVersion!=='2026-01-26')throw Error('unsupported');cap=r.hostCapabilities??{};applyHostContext(r.hostContext);ready=true;send({method:'ui/notifications/initialized',params:{}});if(typeof ResizeObserver!=='undefined')new ResizeObserver(()=>send({method:'ui/notifications/size-changed',params:{height:Math.ceil(document.body.scrollHeight)}})).observe(document.body)}catch{notice.textContent='このホストでは操作画面を利用できません。会話の結果を確認してください。'}})();
</script></html>`;
}
