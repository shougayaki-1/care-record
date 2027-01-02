// Static view using the existing MCP Apps JSON-RPC host bridge pattern.
// No network, credentials, business writes, or persisted material.
export function myOverviewHtml(appOrigin?: string) {
  let origin: string | null = null;
  try {
    const url = new URL(appOrigin ?? '');
    if (url.protocol === 'https:' && !url.username && !url.password &&
      url.pathname === '/' && !url.search && !url.hash) origin = url.origin;
  } catch { /* Link disabled for an invalid deployment setting. */ }
  return `<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>マイ業務の確認先</title>
<style>
:root{font:14px/1.55 system-ui,sans-serif;color-scheme:light dark;color:var(--color-text-primary,light-dark(#202124,#e8eaed));background:var(--color-background-primary,light-dark(#fff,#202124))}*{box-sizing:border-box}body{margin:0;padding:16px}h1{font-size:19px;font-weight:600;margin:0 0 8px}h2{font-size:16px;margin:16px 0 4px}p{margin:8px 0}small,.muted{color:var(--color-text-secondary,var(--color-text-primary,light-dark(#5f6368,#bdc1c6)))}.row{border-top:1px solid var(--color-border-secondary,light-dark(#dadce0,#5f6368));display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 0;flex-wrap:wrap}.row:last-child{border-bottom:1px solid var(--color-border-secondary,light-dark(#dadce0,#5f6368))}.row div{min-width:0;overflow-wrap:anywhere}button{font:inherit;min-height:44px;padding:6px 18px;border:1px solid var(--color-border-primary,#80868b);border-radius:24px;background:transparent;color:inherit;cursor:pointer}button:focus-visible,textarea:focus-visible,summary:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid var(--color-ring-info,#2255cc);outline-offset:2px}textarea{display:block;width:100%;min-height:48px;resize:none;font:inherit;color:inherit;background:transparent;border:1px solid var(--color-border-primary,#80868b);border-radius:12px;padding:8px;overflow-wrap:anywhere}.amount{font-size:22px;font-weight:500}.controls{display:flex;gap:8px;flex-wrap:wrap;align-items:end}.controls label{display:flex;flex-direction:column;gap:4px;font-size:12px}.controls input,.controls select{font:inherit;color:inherit;background:var(--color-background-primary,light-dark(#fff,#202124));border:1px solid var(--color-border-primary,#80868b);border-radius:8px;padding:8px;min-height:44px;max-width:100%}button.primary{background:var(--color-background-inverse,#2255cc);color:var(--color-text-inverse,#fff);border-color:transparent}button:disabled{opacity:.6}summary{cursor:pointer;margin:12px 0}section{margin-top:16px}@media(max-width:420px){body{padding:12px}.row{align-items:flex-start}.row button{min-width:88px}}
</style><main><h1>マイ業務の確認先</h1><p id="notice" role="status" aria-live="polite">読み込み中…</p><div id="body"></div></main>
<script>
'use strict';
const origin=${JSON.stringify(origin)}, notice=document.getElementById('notice'), view=document.getElementById('body');
const paths={schedule:'/app/shifts/my',records:'/app/history',attendance:'/app/attendance-v2/me/work',statements:'/app/attendance-v2/me/statements',permit:'/app/attendance-v2/me/connector'};
const labels={schedule:'自分のシフト',records:'自分の記録履歴',attendance:'自分の勤務・休暇',statements:'本人公開済みの給与明細',permit:'勤怠・給与データの照会許可'};
let hostOrigin=null, initialized=false, disposed=false, seq=0, openLinks=false, serverTools=false, inputs=null, generation=0;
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

const el=(tag,text,cls)=>{const x=document.createElement(tag);if(text!==undefined)x.textContent=text;if(cls)x.className=cls;return x};
const send=payload=>{if(!disposed)window.parent.postMessage({jsonrpc:'2.0',...payload},hostOrigin&&hostOrigin!=='null'?hostOrigin:'*')};
function request(method,params){return new Promise((resolve,reject)=>{if(disposed)return reject(new Error('ended'));const id=++seq;const timer=setTimeout(()=>{pending.delete(id);reject(new Error('timeout'))},15000);pending.set(id,{resolve,reject,timer});send({id,method,params})})}
function safeLink(kind,raw,day){try{const u=new URL(raw);const q=day?kind==='schedule'||kind==='statements'?'?month='+day.slice(0,7):kind==='attendance'?'?day='+day:'':'';return origin&&u.origin===origin&&!u.username&&!u.password&&!u.hash&&u.pathname===paths[kind]&&u.search===q?u.href:null}catch{return null}}
function showCopy(target,url){if(target.querySelector('textarea'))return;const box=el('textarea');box.readOnly=true;box.value=url;box.setAttribute('aria-label','CareRecordの正規URL（コピー用）');target.append(box);const copy=el('button','URLをコピー');copy.type='button';copy.onclick=async()=>{try{await navigator.clipboard.writeText(url);copy.textContent='コピー済み'}catch{box.focus();box.select();copy.textContent='選択したURLをコピー'}};target.append(copy)}
function linkButton(target,url,label,primary=false){if(!url)return;if(openLinks){const b=el('button','開く',primary?'primary':undefined);b.type='button';b.setAttribute('aria-label',label+'を開く');b.onclick=async()=>{b.disabled=true;try{const r=await request('ui/open-link',{url});if(r?.isError)throw Error('denied')}catch{showCopy(target,url)}finally{b.disabled=false}};target.append(b)}else showCopy(target,url)}
const sections=['schedule','records','attendance','statements'];
const isDate=d=>typeof d==='string'&&/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(d)&&d>='1001-01-01'&&d<='9998-12-31'&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
function shiftDay(d,delta){if(!isDate(d))return '';return new Date(Date.parse(d)+delta*86400000).toISOString().slice(0,10)}
function dayHere(){return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo'}).format(new Date())}
function readControl(selection){
 const group=el('section');group.append(el('h2','業務を確認'));
 if(!serverTools){group.append(el('p','会話で確認したい種類と期間を指定してください。'));return group}
 // Sandboxed MCP frames permit scripts, not native form submission.
 const form=el('div',undefined,'controls');const section=el('select');section.setAttribute('aria-label','確認する情報');
 for(const k of sections){const op=el('option',labels[k]);op.value=k;section.append(op)}section.value=selection.section??'attendance';
 const start=el('input'),last=el('input');start.type=last.type='date';start.value=selection.start??selection.day??dayHere();last.value=selection.end?shiftDay(selection.end,-1):start.value;
 for(const [label,field] of [['確認する情報',section],['開始日',start],['終了日（当日を含む）',last]]){const l=el('label',label);l.append(field);form.append(l)}
 const today=el('button','当日');today.type='button';today.onclick=()=>{start.value=last.value=dayHere()};form.append(today);
 const month=el('button','開始日の月全体');month.type='button';month.onclick=()=>{if(isDate(start.value)){const d=new Date(start.value.slice(0,7)+'-01T00:00:00Z');start.value=d.toISOString().slice(0,10);d.setUTCMonth(d.getUTCMonth()+1);d.setUTCDate(0);last.value=d.toISOString().slice(0,10)}};form.append(month);
 const run=el('button','選択期間を確認','primary');run.type='button';form.append(run);group.append(form);
 const message=el('small','情報は操作したときだけ取得します。最大31日間。');group.append(message);
 run.onclick=async()=>{const end=shiftDay(last.value,1);const n=(Date.parse(end)-Date.parse(start.value))/86400000;
  if(!isDate(start.value)||!isDate(last.value)||!isDate(end)||!sections.includes(section.value)||!Number.isInteger(n)||n<1||n>31){message.textContent='1〜31日の期間を指定してください。';return}
  const args={organization_id:selection.organization_id,start:start.value,end,section:section.value};const g=++generation;run.disabled=true;notice.textContent='確認中…';
  const previous=view.querySelector('[data-read-result]');if(previous)previous.remove();
  try{const r=await request('tools/call',{name:'read_my_work_overview',arguments:args});if(disposed||g!==generation)return;if(!r||r.isError)throw Error('failed');renderRead(r.structuredContent,args)}
  catch{if(!disposed&&g===generation){notice.textContent='取得できません。会話またはCareRecordで確認してください。';run.disabled=false}}
 };
 return group;
}
const states={ready:'確認済み',held:'保留',excluded:'対象外',draft:'下書き',published:'公開',cancelled:'取消',pending:'確認待ち',approved:'承認済み',remanded:'差戻し',confirmed:'反映済み'};
const duration=n=>Number.isSafeInteger(n)&&n>=0?Math.floor(n/3600)+'時間'+Math.floor(n%3600/60)+'分'+(n%60?n%60+'秒':''):'未取得';
const stamp=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))?new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(v)):'未取得';
function sectionUrl(kind,raw,s){try{const q=kind==='attendance'?'?day='+s:kind==='schedule'||kind==='statements'?'?month='+s.slice(0,7):'';const u=new URL(raw);return origin&&u.origin===origin&&!u.username&&!u.password&&!u.hash&&u.pathname===paths[kind]&&u.search===q?u.href:null}catch{return null}}
function renderRead(o,selection){
 view.replaceChildren();
 const k=selection.section;
 if(!sections.includes(k)||!isDate(selection.start)||!isDate(selection.end)||!o||o.section!==k||!['available','unavailable'].includes(o.state)){
  notice.textContent='選択した結果を確認できません。';return}
 view.append(readControl(selection));const result=el('section');result.setAttribute('data-read-result','');view.append(result);
 result.append(el('h2',labels[k]),el('p',selection.start+'〜'+shiftDay(selection.end,-1)+'（JST）','muted'));
 if(o.state==='unavailable'){
  notice.textContent='照会できません。未登録・0・処理済みとは断定できません。';
  if(k==='attendance'||k==='statements')linkButton(result,safeLink('permit',o.permit_url,null),'勤怠・給与データの照会許可',true);
  linkButton(result,sectionUrl(k,o.web_url,selection.start),labels[k]);return
 }
 if(o.start!==selection.start||o.end!==selection.end||!Array.isArray(o.rows)||o.rows.length>100||!o.rows.every(r=>r&&typeof r==='object'&&!Array.isArray(r))||typeof o.hasMore!=='boolean'){
  notice.textContent='選択した結果を確認できません。';return}
 notice.textContent='選択した情報のみ取得済みです。';
 if(k==='attendance'){
  const n=(Date.parse(selection.end)-Date.parse(selection.start))/86400000;
  if(o.rows.length!==n||o.hasMore||!o.rows.every((r,i)=>r.day===shiftDay(selection.start,i)&&['ready','held','excluded'].includes(r.status))){notice.textContent='選択した結果を確認できません。';return}
  const ready=o.rows.filter(r=>r.status==='ready'&&Number.isSafeInteger(r.workedSeconds)&&r.workedSeconds>=0);
  const held=o.rows.filter(r=>r.status==='held').length;const excluded=o.rows.filter(r=>r.status==='excluded').length;
  result.append(el('p','確認済み実働（'+ready.length+'日）','muted'),
    el('p',ready.length?duration(ready.reduce((a,r)=>a+r.workedSeconds,0)):'未取得','amount'),
    el('p','保留 '+held+'日　対象外 '+excluded+'日'));
  result.append(el('small','保留日は0とみなしません。勤怠申請待ち件数は提供・内勤原本の承認待ちを含みません。'));
 }
 if(o.rows.length===0)result.append(el('p','この許可範囲・期間に該当する取得済み項目はありません。'));
 for(const r of o.rows){
  const row=el('div',undefined,'row'),d=el('div');
  if(k==='attendance'){d.append(el('div',r.day+'　'+states[r.status]),el('small','実働 '+duration(r.workedSeconds)+' ／ 予定 '+duration(r.plannedSeconds)+' ／ 有給 '+duration(r.paidLeaveSeconds)));
    if(Number.isSafeInteger(r.pendingCount)&&r.pendingCount>0)d.append(el('p','勤怠申請の承認待ち '+r.pendingCount+'件'));
    if(Array.isArray(r.leaveStatuses)&&r.leaveStatuses.length)d.append(el('p','休暇：'+r.leaveStatuses.map(x=>states[x]??'不明').join('、')));
    if(Array.isArray(r.revisedEventStatuses)&&r.revisedEventStatuses.length)d.append(el('small','訂正状態：'+r.revisedEventStatuses.map(x=>states[x]??'不明').join('、')));
  }else if(k==='schedule')d.append(el('div',stamp(r.start_at)+'〜'+stamp(r.end_at)),el('small',states[r.status]??'状態未取得'));
  else if(k==='records')d.append(el('div',stamp(r.start_at)+'　'+(states[r.status]??'状態未取得')));
  else d.append(el('div',r.period_start+'〜'+shiftDay(r.period_end,-1)+'　第'+r.revision+'版'),el('small','本人公開 '+stamp(r.released_at)));
  row.append(d);
  if(k==='attendance'&&r.status==='held'&&origin&&isDate(r.day))linkButton(row,sectionUrl(k,origin+paths[k]+'?day='+r.day,r.day),r.day+'の勤務');
  result.append(row);
 }
 if(o.hasMore)result.append(el('p','この結果は一部です。期間を分けて確認してください。','muted'));
 const action=el('div',undefined,'row');action.append(el('div',k==='attendance'?'不足資料の確認・申請・訂正はCareRecord':labels[k]+'の詳細はCareRecord'));
 linkButton(action,sectionUrl(k,o.web_url,selection.start),labels[k],true);result.append(action);
}
function render(o){
 view.replaceChildren();
 if(inputs&&sections.includes(inputs.section)){renderRead(o,inputs);return}
 if(!o||!['links_available','unavailable','unverified'].includes(o.state)){notice.textContent='確認できませんでした。会話の結果をご確認ください。';return}
 if(o.state!=='links_available'){notice.textContent='所属事業所を確認できません。会話の結果をご確認ください。';return}
 const day=inputs?.day??null;
 if(o.day!==day||!Array.isArray(o.links)||o.links.length!==5||new Set(o.links.map(x=>x.kind)).size!==5||!o.links.every(x=>Object.hasOwn(paths,x.kind)&&x.state==='web_only')||
  !o.payroll||!['available','unavailable','not_requested'].includes(o.payroll.state)){notice.textContent='結果が一致しません。会話の結果をご確認ください。';return}
 notice.textContent='所属のみ確認済みです。CareRecordで選択した事業所に切り替えてください。';
 view.append(readControl(inputs));
 const list=el('details');list.append(el('summary','CareRecordで直接確認する'));
 for(const l of o.links){
  const row=el('div',undefined,'row'), details=el('div');details.append(el('div',labels[l.kind]),el('small','CareRecordで確認・未取得'));
  row.append(details);linkButton(row,safeLink(l.kind,l.url,day),labels[l.kind]);list.append(row)
 }
 view.append(list);
 const p=o.payroll;
 if(p.state!=='not_requested'){
  const section=el('section');section.append(el('h2','指定した許可資料'));
  if(p.state==='available'&&inputs?.own_payroll_resource_id&&Number.isSafeInteger(p.grossYen)&&p.grossYen>=0)
   section.append(el('p','控除前総額'),el('p',p.grossYen.toLocaleString('ja-JP')+'円','amount'),el('small','締め月・内訳・手取額・支給状況は未取得です。'));
  else section.append(el('p','資料を確認できません。未公開・金額0円とは断定できません。'));
  view.append(section)
 }
}
window.addEventListener('message',e=>{
 if(disposed||e.source!==window.parent||e.data?.jsonrpc!=='2.0'||(hostOrigin!==null&&e.origin!==hostOrigin))return;
 const m=e.data;
 if(!m.method&&pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);clearTimeout(p.timer);if(!initialized)hostOrigin=e.origin;m.error?p.reject(new Error('host error')):p.resolve(m.result);return}
 if(!initialized)return;
 if(m.method==='ui/resource-teardown'&&m.id!==undefined){send({id:m.id,result:{}});disposed=true;pending.forEach(p=>{clearTimeout(p.timer);p.reject(new Error('ended'))});pending.clear();inputs=null;view.replaceChildren();notice.textContent='表示を終了しました。';return}
 if(m.method==='ping'&&m.id!==undefined){send({id:m.id,result:{}});return}
 if(m.method==='ui/notifications/host-context-changed'){applyHostContext(m.params);return}
 if(m.method==='ui/notifications/tool-input'){generation++;view.replaceChildren();inputs=m.params?.arguments??null;notice.textContent='読み込み中…'}
 if(m.method==='ui/notifications/tool-cancelled'){generation++;inputs=null;view.replaceChildren();notice.textContent='中止しました。'}
 if(m.method==='ui/notifications/tool-result')render(!inputs||m.params?.isError?null:m.params?.structuredContent)
});
(async()=>{if(window.parent===window){notice.textContent='会話の結果とCareRecordの正規画面をご利用ください。';return}
 try{const r=await request('ui/initialize',{appInfo:{name:'CareRecord my overview',version:'1.0.0'},appCapabilities:{},protocolVersion:'2026-01-26'});if(r?.protocolVersion!=='2026-01-26')throw new Error('unsupported');openLinks=Boolean(r.hostCapabilities?.openLinks);serverTools=Boolean(r.hostCapabilities?.serverTools);applyHostContext(r.hostContext);initialized=true;send({method:'ui/notifications/initialized',params:{}});if(typeof ResizeObserver!=='undefined')new ResizeObserver(()=>send({method:'ui/notifications/size-changed',params:{height:Math.ceil(document.body.scrollHeight)}})).observe(document.body)}
 catch{notice.textContent='このホストでは表示できません。会話の結果とCareRecordの正規画面をご利用ください。'}
})();
</script></html>`;
}
