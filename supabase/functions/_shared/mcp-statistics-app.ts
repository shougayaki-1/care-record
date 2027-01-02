// Existing aggregate-only statistics. Explicit prior-month comparison reuses
// the same authorized MCP read; no direct network, local storage or export.
export const statisticsResourceUri = 'ui://carerecord/monthly-statistics-v1.html';

function safeOrigin(value: string | undefined): string | null {
  try {
    const url = new URL(value ?? '');
    return url.protocol === 'https:' && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash
      ? url.origin : null;
  } catch { return null; }
}

export function statisticsHandoff(originValue: string | undefined, organizationId: string, month: string) {
  const origin = safeOrigin(originValue);
  function href(view: 'staff' | 'client' | 'variance') {
    if (!origin) return null;
    const url = new URL('/app/statistics', origin);
    url.searchParams.set('mcpOrg', organizationId);
    url.searchParams.set('month', month);
    url.searchParams.set('view', view);
    return url.href;
  }
  return { staff: href('staff'), client: href('client'), variance: href('variance') };
}

export function statisticsHtml(appOrigin: string | undefined): string {
  return `<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>月次の運営集計</title>
<style>
:root{color-scheme:light;font:14px/1.55 system-ui,sans-serif;color:var(--color-text-primary,#202124);background:var(--color-background-primary,#fff)}*{box-sizing:border-box}body{margin:0;padding:16px;max-width:60rem}h1{font:600 19px/1.4 system-ui,sans-serif;margin:0 0 6px}h2{font-size:16px;margin:16px 0 8px}p{margin:8px 0}.muted{color:var(--color-text-secondary,#5f6368)}.tabs{display:flex;flex-wrap:wrap;gap:4px;border-bottom:1px solid var(--color-border-secondary,#dadce0);margin:12px 0}.tabs button{border:0;border-bottom:3px solid transparent;border-radius:0;padding:8px 14px}.tabs button[aria-pressed=true]{border-color:var(--color-ring-info,#2255cc);font-weight:600}button{font:inherit;color:inherit;background:transparent;border:1px solid var(--color-border-primary,#80868b);border-radius:999px;padding:8px 16px;min-height:44px;cursor:pointer}button:focus-visible,textarea:focus-visible{outline:3px solid var(--color-ring-info,#2255cc);outline-offset:3px}.metric{display:flex;align-items:baseline;justify-content:space-between;gap:8px}.metric strong{font-size:1.5rem;font-variant-numeric:tabular-nums}.track{height:10px;background:var(--color-border-secondary,#dadce0);border-radius:5px;overflow:hidden;margin:4px 0 12px}.fill{height:100%;background:var(--color-ring-info,#2255cc)}.planned .fill{background:var(--color-text-secondary,#5f6368)}dl{display:grid;grid-template-columns:1fr auto;max-width:32rem;gap:6px 16px}dt,dd{margin:0}dd{font-variant-numeric:tabular-nums}textarea{display:block;width:100%;min-height:44px;resize:vertical;padding:8px;margin:6px 0;font:inherit;color:inherit;background:transparent;border:1px solid var(--color-border-secondary,#dadce0);border-radius:8px}#links button{margin:6px 6px 0 0}[hidden]{display:none}
</style><main><h1>月次の運営集計</h1><p id="notice" role="status" aria-live="polite">集計を確認しています…</p><section id="view"></section></main><script>
'use strict';const origin=${JSON.stringify(safeOrigin(appOrigin))}, notice=document.getElementById('notice'), view=document.getElementById('view');
const id=x=>typeof x==='string'&&/^[\\da-f]{8}-(?:[\\da-f]{4}-){3}[\\da-f]{12}$/i.test(x);
const month=x=>typeof x==='string'&&/^(?:19\\d{2}|20\\d{2}|2100)-(?:0[1-9]|1[0-2])$/.test(x);
const fields=['plannedHours','actualHours','serviceHours','travelHours','internalHours','pending','remanded'];
const totals=x=>x&&fields.every(k=>typeof x[k]==='number'&&Number.isFinite(x[k])&&x[k]>=0)&&Number.isSafeInteger(x.pending)&&Number.isSafeInteger(x.remanded);
let data=null,comparison=null,comparing=false,input=null,selected='staff',ready=false,disposed=false,ended=false,hostOrigin=null,cap={},seq=0;const pending=new Map();
function el(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e}
function send(m){if(!disposed)window.parent.postMessage({jsonrpc:'2.0',...m},hostOrigin&&hostOrigin!=='null'?hostOrigin:'*')}
function req(method,params){return new Promise((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(new Error('timeout'))},15000);pending.set(id,{resolve,reject,timer});send({id,method,params})})}
function failed(){ended=true;view.replaceChildren();notice.textContent='集計を取得できません。0件・0時間とは異なります。会話から再確認してください。'}
function validLink(v,kind,source=data){try{const u=new URL(v);const params=new URLSearchParams({mcpOrg:input.organization_id,month:source.month,view:kind});return origin&&u.origin===origin&&u.pathname==='/app/statistics'&&!u.hash&&!u.username&&!u.password&&u.searchParams.toString()===params.toString()?u.href:null}catch{return null}}
function linkBlock(kind,label,source=data){const url=validLink(source.web_views?.[kind],kind,source);if(!url)return;const block=el('div');if(cap.openLinks){const b=el('button',label);b.type='button';b.onclick=async()=>{b.disabled=true;try{const r=await req('ui/open-link',{url});if(r?.isError)throw new Error('denied')}catch{fallback.open=true;notice.textContent='リンクを開けません。正規URLをコピーして開いてください。'}finally{b.disabled=false}};block.append(b)}const field=el('textarea');field.value=url;field.readOnly=true;field.rows=2;field.setAttribute('aria-label',label+'の正規URL');const fallback=el('details');fallback.append(el('summary','URLをコピーして開く'),field);if(!cap.openLinks)fallback.open=true;block.append(fallback);return block}
function previousMonth(value){const [y,m]=value.split('-').map(Number);const d=new Date(Date.UTC(y,m-2,1));const p=d.toISOString().slice(0,7);return month(p)?p:null}
async function comparePrevious(){
 if(comparing||disposed||!cap.serverTools||!input||!data)return;
 const target=previousMonth(data.month);if(!target)return;comparing=true;comparison=null;render();
 try{const result=await req('tools/call',{name:'get_monthly_statistics',arguments:{organization_id:input.organization_id,month:target}});const r=result?.structuredContent;
  if(disposed)return;
  if(result?.isError||r?.organization_id!==input.organization_id||r?.month!==target||!totals(r.byStaff)||!totals(r.byClient))throw Error('unavailable');
  comparison=r;notice.textContent=data.month+' と '+comparison.month+' の参考集計です。';
 }catch{if(!disposed)notice.textContent='前月の集計を確認できません。0件・0時間とは異なります。'}
 finally{comparing=false;render();view.querySelector('#compare-prior')?.focus({preventScroll:true})}
}
function render(){
 if(disposed||!data)return;view.replaceChildren();const tab=el('div',undefined,'tabs');
 for(const [key,label] of [['staff','職員単位の合計'],['client','利用者単位の合計']]){const b=el('button',label);b.type='button';b.setAttribute('aria-pressed',String(key===selected));b.onclick=()=>{selected=key;render();view.querySelector('[aria-pressed=true]')?.focus()};tab.append(b)}
 view.append(tab);const m=selected==='staff'?data.byStaff:data.byClient;const fmt=v=>new Intl.NumberFormat('ja-JP',{maximumFractionDigits:2}).format(v);const max=Math.max(m.plannedHours,m.actualHours,1);
 for(const [key,label] of [['plannedHours','予定時間'],['actualHours','実績時間']]){const group=el('section',undefined,key==='plannedHours'?'planned':'');const row=el('div',undefined,'metric');row.append(el('span',label),el('strong',fmt(m[key])+' 時間'));const track=el('div',undefined,'track'),fill=el('div',undefined,'fill');fill.style.width=(100*m[key]/max)+'%';track.setAttribute('aria-hidden','true');track.append(fill);group.append(row,track);view.append(group)}
 const diffRow=el('div',undefined,'metric');diffRow.append(el('span','予実差'),el('strong',(m.actualHours-m.plannedHours>0?'+':'')+fmt(m.actualHours-m.plannedHours)+' 時間'));view.append(diffRow);
 const dl=el('dl');for(const [key,label] of [['serviceHours','サービス'],['travelHours','移動'],['internalHours','内勤'],['pending','未承認'],['remanded','差戻し']]){dl.append(el('dt',label),el('dd',fmt(m[key])+(key==='pending'||key==='remanded'?' 件':' 時間')))}view.append(dl);
 view.append(el('p',selected==='staff'?'複数担当はそれぞれ加算され、内勤を含みます。':'利用者別の集計には職員別の内勤を含みません。','muted'));
 view.append(el('h2','前月比較'));
 const compare=el('button',comparing?'前月を取得中…':comparison?'前月を再取得':'前月と比較');
 compare.id='compare-prior';compare.type='button';compare.disabled=comparing||!cap.serverTools||!previousMonth(data.month);compare.onclick=comparePrevious;view.append(compare);
 if(comparison){
  const prior=selected==='staff'?comparison.byStaff:comparison.byClient;
  view.append(el('p',comparison.month+' の実績 '+fmt(prior.actualHours)+' 時間'));
  const diff=m.actualHours-prior.actualHours;
  const priorRow=el('div',undefined,'metric');priorRow.append(el('span','前月からの実績差'),el('strong',(diff>0?'+':'')+fmt(diff)+' 時間'));view.append(priorRow);
  view.append(el('p','参考比較：月の長さ・対象記録の更新などで値が変わる場合があります。給与額の増減は表していません。','muted'));
  const priorLink=linkBlock(selected,'CareRecordで前月の明細・CSV',comparison);if(priorLink)view.append(priorLink);
 }
 view.append(el('h2','明細・正式出力'),el('p','この表示は参考統計であり、勤怠・給与確定や正式CSVではありません。同じ事業所・対象月の最新統計をCareRecordで確認し、必要に応じて既存CSVを取得してください。','muted'));
 const l=linkBlock(selected,'CareRecordで明細・CSV');if(l)view.append(l);const v=linkBlock('variance','CareRecordで予実の内訳');if(v)view.append(v);
}
const colors=['--color-background-primary','--color-text-primary','--color-text-secondary','--color-border-primary','--color-border-secondary','--color-ring-info'];
function context(c){const vars=c?.styles?.variables;if(!vars||typeof vars!=='object')return;const ok=k=>typeof vars[k]==='string'&&CSS.supports('color',vars[k]);const base=ok(colors[0])&&ok(colors[1]);document.documentElement.style.colorScheme=base&&c.theme==='dark'?'dark':'light';for(const k of colors){document.documentElement.style.removeProperty(k);if(base&&ok(k))document.documentElement.style.setProperty(k,vars[k])}}
window.addEventListener('message',e=>{
 if(disposed||e.source!==window.parent||e.data?.jsonrpc!=='2.0'||(hostOrigin!==null&&e.origin!==hostOrigin))return;const m=e.data;
 if(m.id!==undefined&&!m.method&&pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);clearTimeout(p.timer);if(!ready)hostOrigin=e.origin;m.error?p.reject(new Error('host')):p.resolve(m.result);return}
 if(!ready)return;if(m.method==='ping'&&m.id!==undefined){send({id:m.id,result:{}});return}
 if(m.method==='ui/resource-teardown'&&m.id!==undefined){send({id:m.id,result:{}});disposed=true;data=null;comparison=null;input=null;view.replaceChildren();notice.textContent='表示を終了しました。';pending.forEach(p=>{clearTimeout(p.timer);p.reject(new Error('ended'))});pending.clear();return}
 if(m.method==='ui/notifications/host-context-changed'){context(m.params);return}
 if(ended)return;
 if(m.method==='ui/notifications/tool-input'){const a=m.params?.arguments;if(input||!id(a?.organization_id)||!month(a?.month)){failed();return}input={organization_id:a.organization_id,month:a.month};return}
 if(m.method==='ui/notifications/tool-cancelled'){failed();return}
 if(m.method==='ui/notifications/tool-result'){const r=m.params?.structuredContent;if(!input||m.params?.isError||r?.month!==input.month||r?.organization_id!==input.organization_id||!totals(r.byStaff)||!totals(r.byClient)){failed();return}data=r;ended=true;notice.textContent=data.month+'（日本時間）・参考集計';render()}
});
(async()=>{if(window.parent===window){failed();return}try{const r=await req('ui/initialize',{appInfo:{name:'CareRecord statistics',version:'1.0.0'},appCapabilities:{},protocolVersion:'2026-01-26'});if(r?.protocolVersion!=='2026-01-26')throw new Error('unsupported');cap=r.hostCapabilities??{};context(r.hostContext);ready=true;send({method:'ui/notifications/initialized',params:{}});if(typeof ResizeObserver!=='undefined')new ResizeObserver(()=>send({method:'ui/notifications/size-changed',params:{height:Math.ceil(document.body.scrollHeight)}})).observe(document.body)}catch{failed()}})();
</script></html>`;
}
