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
:root{font:14px/1.55 system-ui,sans-serif;color:var(--color-text-primary,#202124);background:var(--color-background-primary,#fff)}*{box-sizing:border-box}body{margin:0;padding:16px}h1{font-size:19px;font-weight:600;margin:0 0 8px}h2{font-size:16px;margin:16px 0 4px}p{margin:8px 0}small,.muted{color:var(--color-text-secondary,#5f6368)}.row{border-top:1px solid var(--color-border-secondary,#dadce0);display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 0;flex-wrap:wrap}.row:last-child{border-bottom:1px solid var(--color-border-secondary,#dadce0)}.row div{min-width:0;overflow-wrap:anywhere}button{font:inherit;min-height:44px;padding:6px 18px;border:1px solid var(--color-border-primary,#80868b);border-radius:24px;background:transparent;color:inherit;cursor:pointer}button:focus-visible,textarea:focus-visible{outline:3px solid #2255cc;outline-offset:2px}textarea{display:block;width:100%;min-height:48px;resize:none;font:inherit;color:inherit;background:transparent;border:1px solid #80868b;border-radius:12px;padding:8px;overflow-wrap:anywhere}.amount{font-size:22px;font-weight:500}section{margin-top:16px}@media(max-width:420px){body{padding:12px}.row{align-items:flex-start}.row button{min-width:88px}}
</style><main><h1>マイ業務の確認先</h1><p id="notice" role="status" aria-live="polite">読み込み中…</p><div id="body"></div></main>
<script>
'use strict';
const origin=${JSON.stringify(origin)}, notice=document.getElementById('notice'), view=document.getElementById('body');
const paths={schedule:'/app/shifts/my',records:'/app/history',attendance:'/app/attendance-v2/me/work',statements:'/app/attendance-v2/me/statements',permit:'/app/attendance-v2/me/connector'};
const labels={schedule:'自分のシフト',records:'自分の記録履歴',attendance:'自分の勤務・休暇',statements:'本人公開済みの給与明細',permit:'勤怠・給与データの照会許可'};
let hostOrigin=null, initialized=false, disposed=false, seq=0, openLinks=false, inputs=null;
const pending=new Map();
const el=(tag,text,cls)=>{const x=document.createElement(tag);if(text!==undefined)x.textContent=text;if(cls)x.className=cls;return x};
const send=payload=>{if(!disposed)window.parent.postMessage({jsonrpc:'2.0',...payload},hostOrigin&&hostOrigin!=='null'?hostOrigin:'*')};
function request(method,params){return new Promise((resolve,reject)=>{if(disposed)return reject(new Error('ended'));const id=++seq;const timer=setTimeout(()=>{pending.delete(id);reject(new Error('timeout'))},15000);pending.set(id,{resolve,reject,timer});send({id,method,params})})}
function safeLink(kind,raw,day){try{const u=new URL(raw);const q=day?kind==='schedule'||kind==='statements'?'?month='+day.slice(0,7):kind==='attendance'?'?day='+day:'':'';return origin&&u.origin===origin&&!u.username&&!u.password&&!u.hash&&u.pathname===paths[kind]&&u.search===q?u.href:null}catch{return null}}
function showCopy(target,url){if(target.querySelector('textarea'))return;const box=el('textarea');box.readOnly=true;box.value=url;box.setAttribute('aria-label','CareRecordの正規URL（コピー用）');target.append(box)}
function render(o){
 view.replaceChildren();
 if(!o||!['links_available','unavailable','unverified'].includes(o.state)){notice.textContent='確認できませんでした。会話の結果をご確認ください。';return}
 if(o.state!=='links_available'){notice.textContent='所属事業所を確認できません。会話の結果をご確認ください。';return}
 const day=inputs?.day??null;
 if(o.day!==day||!Array.isArray(o.links)||o.links.length!==5||new Set(o.links.map(x=>x.kind)).size!==5||!o.links.every(x=>Object.hasOwn(paths,x.kind)&&x.state==='web_only')||
  !o.payroll||!['available','unavailable','not_requested'].includes(o.payroll.state)){notice.textContent='結果が一致しません。会話の結果をご確認ください。';return}
 notice.textContent='所属のみ確認済みです。CareRecordで選択した事業所に切り替えてください。';
 if(day)view.append(el('p','表示日：'+day+'（JST）','muted'));
 const list=el('section');list.append(el('h2','本人の業務'));
 for(const l of o.links){
  const row=el('div',undefined,'row'), details=el('div');details.append(el('div',labels[l.kind]),el('small','CareRecordで確認・未取得'));
  row.append(details);const url=safeLink(l.kind,l.url,day);
  if(url&&openLinks){const button=el('button','開く');button.type='button';button.setAttribute('aria-label',labels[l.kind]+'を開く');button.addEventListener('click',async()=>{button.disabled=true;try{const r=await request('ui/open-link',{url});if(r?.isError)throw new Error('denied')}catch{showCopy(details,url)}finally{button.disabled=false}});row.append(button)}
  else if(url)showCopy(details,url);
  list.append(row)
 }
 view.append(list);const section=el('section');section.append(el('h2','指定した許可資料'));
 const p=o.payroll;
 if(p.state==='available'&&inputs?.own_payroll_resource_id&&Number.isSafeInteger(p.grossYen)&&p.grossYen>=0){
  section.append(el('p','控除前総額'),el('p',p.grossYen.toLocaleString('ja-JP')+'円','amount'),el('small','締め月・内訳・手取額・支給状況は未取得です。'))
 }else if(p.state==='not_requested')section.append(el('p','未選択。照会許可画面で本人公開済み総額の資料IDを確認し、会話で指定してください。'))
 else section.append(el('p','資料を確認できません。未公開・金額0円とは断定できません。'))
 view.append(section)
}
window.addEventListener('message',e=>{
 if(disposed||e.source!==window.parent||e.data?.jsonrpc!=='2.0'||(hostOrigin!==null&&e.origin!==hostOrigin))return;
 const m=e.data;
 if(!m.method&&pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);clearTimeout(p.timer);if(!initialized)hostOrigin=e.origin;m.error?p.reject(new Error('host error')):p.resolve(m.result);return}
 if(!initialized)return;
 if(m.method==='ui/resource-teardown'&&m.id!==undefined){send({id:m.id,result:{}});disposed=true;pending.forEach(p=>{clearTimeout(p.timer);p.reject(new Error('ended'))});pending.clear();inputs=null;view.replaceChildren();notice.textContent='表示を終了しました。';return}
 if(m.method==='ping'&&m.id!==undefined){send({id:m.id,result:{}});return}
 if(m.method==='ui/notifications/tool-input'){view.replaceChildren();inputs=m.params?.arguments??null;notice.textContent='読み込み中…'}
 if(m.method==='ui/notifications/tool-cancelled'){inputs=null;view.replaceChildren();notice.textContent='中止しました。'}
 if(m.method==='ui/notifications/tool-result')render(!inputs||m.params?.isError?null:m.params?.structuredContent)
});
(async()=>{if(window.parent===window){notice.textContent='会話の結果とCareRecordの正規画面をご利用ください。';return}
 try{const r=await request('ui/initialize',{appInfo:{name:'CareRecord my overview',version:'1.0.0'},appCapabilities:{},protocolVersion:'2026-01-26'});if(r?.protocolVersion!=='2026-01-26')throw new Error('unsupported');openLinks=Boolean(r.hostCapabilities?.openLinks);initialized=true;send({method:'ui/notifications/initialized',params:{}});if(typeof ResizeObserver!=='undefined')new ResizeObserver(()=>send({method:'ui/notifications/size-changed',params:{height:Math.ceil(document.body.scrollHeight)}})).observe(document.body)}
 catch{notice.textContent='このホストでは表示できません。会話の結果とCareRecordの正規画面をご利用ください。'}
})();
</script></html>`;
}
