import { REPORT_STATUS_LABELS } from '@/utils/reportStatus';

export type BackupRow = {
  id: string;
  clientName: string;
  startAt: string;
  endAt: string;
  helperName: string;
  status: string;
};

export function generateBackupHtml(date: string, rows: BackupRow[]): string {
  const dataJson = JSON.stringify(rows).replace(/[<>&\u2028\u2029]/g, (char) => ({
    '<': '\\u003c',
    '>': '\\u003e',
    '&': '\\u0026',
    '\u2028': '\\u2028',
    '\u2029': '\\u2029',
  })[char] || char);

  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>提供記録バックアップ ${date}</title>
<style>
:root{color-scheme:light;--brand:#2255CC;--text:#202124;--secondary:#60646D;--line:#DFE3EB;--row:#E9ECF2}
*{box-sizing:border-box;margin:0;padding:0}
body{font:1rem/1.6 -apple-system,BlinkMacSystemFont,"Hiragino Sans","Noto Sans JP","Yu Gothic UI",Meiryo,system-ui,sans-serif;color:var(--text);background:#FFFFFF;overflow-wrap:anywhere}
header{background:#FFFFFF;color:var(--text);padding:16px clamp(12px,3vw,24px);border-bottom:1px solid var(--line)}
header h1{font-size:1.125rem;font-weight:500;line-height:1.42}
header p{font-size:0.875rem;color:var(--secondary);margin-top:4px}
.toolbar{background:#FFFFFF;padding:12px clamp(12px,3vw,24px);border-bottom:1px solid var(--line);display:flex;gap:8px 12px;flex-wrap:wrap;align-items:center}
.toolbar input,.toolbar select{font:inherit;color:var(--text);background:#FFFFFF;border:1px solid #80868B;border-radius:999px;padding:8px 16px;min-height:44px;min-width:0;max-width:100%;flex:0 1 auto}
.toolbar input{width:min(24rem,100%);flex:1 1 16rem}
.toolbar select{width:min(16rem,100%)}
.toolbar input:focus-visible,.toolbar select:focus-visible{outline:3px solid var(--brand);outline-offset:2px}
.count{font-size:0.875rem;color:var(--secondary);margin-left:auto}
.wrap{padding:16px clamp(12px,3vw,24px);overflow-x:auto}
.wrap:focus-visible{outline:3px solid var(--brand);outline-offset:-3px}
table{width:100%;min-width:38rem;border-collapse:collapse;background:#FFFFFF}
th{background:#F9FAFC;font-weight:500;font-size:0.875rem;color:var(--secondary);text-align:left;padding:10px 12px;border-bottom:1px solid var(--line)}
td{padding:10px 12px;border-bottom:1px solid var(--row);vertical-align:top;height:52px}
tr:last-child td{border-bottom:none}
tr:hover td{background:#F4F7FC}
.badge{font-size:0.875rem;color:var(--text);font-weight:400}
.empty{text-align:center;padding:32px 12px;color:var(--secondary)}
@media(max-width:600px){.toolbar input,.toolbar select{width:100%;flex:1 1 100%}.count{margin-left:0}}
@media(any-pointer:coarse),(hover:none){.toolbar input,.toolbar select{min-height:48px}td{height:56px}}
@media(forced-colors:active){.toolbar input:focus-visible,.toolbar select:focus-visible,.wrap:focus-visible{outline-color:Highlight}}
</style>
</head>
<body>
<header>
  <h1>提供記録バックアップ</h1>
  <p>対象日: ${date} ／ エクスポート件数: ${rows.length} 件</p>
</header>
<div class="toolbar">
  <input type="search" id="q" placeholder="利用者名・担当者で絞り込み" oninput="render()">
  <select id="status" onchange="render()">
    <option value="">すべてのステータス</option>
    <option value="approved">${REPORT_STATUS_LABELS.approved}</option>
    <option value="pending">${REPORT_STATUS_LABELS.pending}</option>
    <option value="draft">${REPORT_STATUS_LABELS.draft}</option>
    <option value="remanded">${REPORT_STATUS_LABELS.remanded}</option>
  </select>
  <span class="count" id="count"></span>
</div>
<div class="wrap" role="region" aria-label="バックアップ記録一覧" tabindex="0">
  <table>
    <thead>
      <tr>
        <th>利用者名</th>
        <th>開始日時</th>
        <th>終了日時</th>
        <th>担当者</th>
        <th>ステータス</th>
      </tr>
    </thead>
    <tbody id="tbody"></tbody>
  </table>
</div>
<script>
const ALL = ${dataJson};
const LABELS = ${JSON.stringify(REPORT_STATUS_LABELS)};
const BADGE = {approved:'badge-approved',pending:'badge-pending',draft:'badge-draft',remanded:'badge-remanded'};
function fmt(s){if(!s)return'-';const d=new Date(s);return d.toLocaleDateString('ja-JP')+'\\u00a0'+d.toLocaleTimeString('ja-JP',{hour:'2-digit',minute:'2-digit'});}
function td(value){const cell=document.createElement('td');cell.textContent=String(value??'');return cell;}
function render(){
  const q=(document.getElementById('q').value||'').toLowerCase();
  const st=document.getElementById('status').value;
  const rows=ALL.filter(r=>{
    if(st&&r.status!==st)return false;
    if(q&&!(r.clientName+r.helperName).toLowerCase().includes(q))return false;
    return true;
  });
  document.getElementById('count').textContent=rows.length+'件表示中（全'+ALL.length+'件）';
  const tbody=document.getElementById('tbody');
  if(rows.length===0){tbody.innerHTML='<tr><td colspan="5" class="empty">該当する記録がありません</td></tr>';return;}
  tbody.replaceChildren(...rows.map(r=>{
    const row=document.createElement('tr');
    row.append(td(r.clientName),td(fmt(r.startAt)),td(fmt(r.endAt)),td(r.helperName));
    const statusCell=document.createElement('td');
    const badge=document.createElement('span');
    badge.className='badge '+(BADGE[r.status]||'');
    badge.textContent=LABELS[r.status]||r.status;
    statusCell.append(badge);
    row.append(statusCell);
    return row;
  }));
}
render();
</script>
</body>
</html>`;
}
