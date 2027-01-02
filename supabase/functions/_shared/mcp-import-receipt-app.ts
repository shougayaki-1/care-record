// Static receipt for existing candidate submissions. No server calls, storage or network.
export const importReceiptResourceUri = 'ui://carerecord/import-receipt-v1.html';

export function importReceiptHtml(appOrigin: string | undefined): string {
  let origin: string | null = null;
  try {
    const u = new URL(appOrigin ?? '');
    if (u.protocol === 'https:' && !u.username && !u.password && u.pathname === '/' && !u.search && !u.hash) origin = u.origin;
  } catch { /* Missing or invalid deployment origin: do not offer a link. */ }
  return `<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>AI取込の受付結果</title>
<style>
:root{color-scheme:light;font:14px/1.55 system-ui,sans-serif;color:var(--color-text-primary,#202124);background:var(--color-background-primary,#fff)}
*{box-sizing:border-box}body{margin:0;padding:16px}h1{font-size:19px;font-weight:600;margin:0 0 8px}h2{font-size:15px;margin:0}p{margin:8px 0}.row{padding:12px 0;border-top:1px solid var(--color-border-secondary,#dadce0);overflow-wrap:anywhere}small,.muted{color:var(--color-text-secondary,#5f6368)}button{font:inherit;min-height:44px;border:1px solid var(--color-border-primary,#80868b);border-radius:999px;padding:8px 16px;color:inherit;background:transparent;cursor:pointer}button.primary{color:var(--color-text-inverse,#fff);background:var(--color-background-inverse,#2255cc);border-color:transparent}button:focus-visible,textarea:focus-visible{outline:3px solid var(--color-ring-info,#2255cc);outline-offset:3px}textarea{display:block;width:100%;font:inherit;color:inherit;background:transparent;min-height:44px;border-radius:12px;padding:8px;border:1px solid var(--color-border-primary,#80868b);resize:vertical}ul{padding-inline-start:24px}button:disabled{opacity:.5;cursor:default}
</style><main><h1>AI取込の受付結果</h1><p id="notice" role="status" aria-live="polite">結果を確認しています…</p><section id="view"></section></main>
<script>
'use strict';
const origin=${JSON.stringify(origin)}, notice=document.getElementById('notice'), view=document.getElementById('view');
const statuses={submitted:'候補受付済み',needs_clarification:'追加確認が必要・未送信',already_processed:'以前の候補は処理済み（結果未確認）',possible_duplicate:'重複の可能性・未送信',request_conflict:'再試行IDの内容不一致・未送信',invalid_input:'入力エラー・未送信',limit_reached:'受付上限・未送信'};
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const question=q=>q&&typeof q.question==='string'&&q.question.length<=1000&&Array.isArray(q.options)&&q.options.length<=7&&q.options.every(x=>typeof x==='string'&&x.length<=1000)&&q.allow_free_text===true;
const valid=r=>r&&Object.hasOwn(statuses,r.status)&&(['submitted','already_processed'].includes(r.status)?uuid(r.candidate_id):true)&&(r.status==='needs_clarification'?Array.isArray(r.questions)&&r.questions.length>=1&&r.questions.length<=5&&r.questions.every(question):true);
function el(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e}
function safeLink(raw){try{const u=new URL(raw);return origin&&u.origin===origin&&u.pathname==='/app/ai-candidates'&&!u.username&&!u.password&&!u.search&&!u.hash?u.href:null}catch{return null}}
let hostOrigin=null,ready=false,disposed=false,finished=false,capabilities={},pending=new Map(),seq=0,inputIds=null;
function send(p){if(!disposed)window.parent.postMessage({jsonrpc:'2.0',...p},hostOrigin&&hostOrigin!=='null'?hostOrigin:'*')}
function request(method,params){return new Promise((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(new Error('timeout'))},15000);pending.set(id,{resolve,reject,timer});send({id,method,params})})}
function context(c){const vars=c?.styles?.variables;if(!vars||typeof vars!=='object')return;const keys=['--color-background-primary','--color-text-primary','--color-text-secondary','--color-background-inverse','--color-text-inverse','--color-border-primary','--color-border-secondary','--color-ring-info'];const ok=k=>typeof vars[k]==='string'&&CSS.supports('color',vars[k]);const base=ok(keys[0])&&ok(keys[1]);document.documentElement.style.colorScheme=base&&c.theme==='dark'?'dark':'light';for(const k of keys){document.documentElement.style.removeProperty(k);if(base&&ok(k)&&(!k.endsWith('-inverse')||ok(keys[3])&&ok(keys[4])))document.documentElement.style.setProperty(k,vars[k])}}
function unknown(){finished=true;view.replaceChildren();notice.textContent='受付結果を確認できません。正式記録の有無は不明です。自動で再送せず、CareRecordで確認してください。'}
function render(result){
 const rows=Array.isArray(result?.items)?result.items:result?[result]:[];
 if(!rows.length||rows.length>10||!rows.every(valid)||(Array.isArray(result.items)&&(!rows.every(r=>uuid(r.request_id)&&(!['submitted','already_processed'].includes(r.status)||typeof r.replayed==='boolean'&&(r.status!=='already_processed'||r.replayed)))||new Set(rows.map(r=>r.request_id.toLowerCase())).size!==rows.length||(inputIds!==null&&(inputIds.length!==rows.length||rows.some((r,i)=>r.request_id.toLowerCase()!==inputIds[i])))))){unknown();return}
 finished=true;
 const n=rows.filter(x=>x.status==='submitted'&&x.replayed!==true).length;
 const replayed=rows.filter(x=>x.status==='submitted'&&x.replayed===true).length;
 notice.textContent=n+'件の候補受付を確認しました。'+(replayed?'以前の受付を'+replayed+'件再確認しました。':'')+'正式記録の作成・承認はこの画面では行いません。';
 for(const [i,r] of rows.entries()){
  const row=el('article',undefined,'row');row.append(el('h2',(i+1)+'件目　'+(r.status==='submitted'&&r.replayed===true?'以前の候補受付を再確認':statuses[r.status])));
  if(r.candidate_id&&uuid(r.candidate_id))row.append(el('p','候補ID：'+r.candidate_id,'muted'));
  if(r.request_id&&uuid(r.request_id))row.append(el('small','再試行ID：'+r.request_id));
  if(r.status==='needs_clarification'){const list=el('ul');for(const q of r.questions){const li=el('li',q.question);li.append(el('p',q.options.join('／')+'／自由記入','muted'));list.append(li)}row.append(list,el('p','原本を確認し、会話で回答してください。「このまま送信」は候補受付のみです。'))}
  if(r.status==='possible_duplicate')row.append(el('p','原本を照合し、重複ではないと本人が確認するまで送信しないでください。'));
  if(r.status==='already_processed')row.append(el('p','候補の処理歴です。正式作成済みとは限りません。管理者がCareRecordで確認してください。'));
  view.append(row);
 }
 view.append(el('p',Array.isArray(result.items)?'送信済みの再確認は同じ再試行IDと内容で行います。結果不明のまま別のIDで再送しないでください。':'結果が不明な場合は「自分の履歴」で確認し、確認せずに再送しないでください。','muted'));
 const link=safeLink(result.review_url);
 if(link&&(n||replayed||rows.some(r=>r.status==='already_processed'))){
  view.append(el('p','管理者はMCPで選択した事業所に切り替え、原本と照合し、確認した候補だけを承認してください。'));
  if(capabilities.openLinks){const b=el('button','CareRecordで原本と照合','primary');b.type='button';b.onclick=async()=>{b.disabled=true;try{const r=await request('ui/open-link',{url:link});if(r?.isError)throw new Error('rejected')}catch{notice.textContent='リンクを開けません。下のURLをコピーして開いてください。'}finally{b.disabled=false}};view.append(b)}
  const field=el('textarea');field.readOnly=true;field.rows=2;field.value=link;field.setAttribute('aria-label','原本確認の正規URL');view.append(el('p','ブラウザで開く場合の正規URL','muted'),field);
 }
}
window.addEventListener('message',e=>{
 if(disposed||e.source!==window.parent||(hostOrigin!==null&&e.origin!==hostOrigin)||e.data?.jsonrpc!=='2.0')return;
 const m=e.data;
 if(m.id!==undefined&&!m.method&&pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);clearTimeout(p.timer);if(!ready)hostOrigin=e.origin;m.error?p.reject(new Error('host error')):p.resolve(m.result);return}
 if(!ready)return;
 if(m.method==='ping'&&m.id!==undefined){send({id:m.id,result:{}});return}
 if(m.method==='ui/resource-teardown'&&m.id!==undefined){send({id:m.id,result:{}});disposed=true;view.replaceChildren();notice.textContent='表示を終了しました。';pending.forEach(p=>{clearTimeout(p.timer);p.reject(new Error('ended'))});pending.clear();return}
 if(m.method==='ui/notifications/host-context-changed'){context(m.params);return}
 if(finished)return;
 if(m.method==='ui/notifications/tool-input'&&Array.isArray(m.params?.arguments?.items)){const items=m.params.arguments.items;inputIds=items.every(x=>uuid(x?.request_id))?items.map(x=>x.request_id.toLowerCase()):[];return}
 if(m.method==='ui/notifications/tool-cancelled'){unknown();return}
 if(m.method==='ui/notifications/tool-result'){if(m.params?.isError)unknown();else render(m.params?.structuredContent)}
});
(async()=>{if(window.parent===window){unknown();return}
 try{const r=await request('ui/initialize',{appInfo:{name:'CareRecord import receipt',version:'1.0.0'},appCapabilities:{},protocolVersion:'2026-01-26'});if(r?.protocolVersion!=='2026-01-26')throw new Error('unsupported');capabilities=r.hostCapabilities??{};context(r.hostContext);ready=true;send({method:'ui/notifications/initialized',params:{}});if(typeof ResizeObserver!=='undefined')new ResizeObserver(()=>send({method:'ui/notifications/size-changed',params:{height:Math.ceil(document.body.scrollHeight)}})).observe(document.body)}catch{unknown()}
})();
</script></html>`;
}
