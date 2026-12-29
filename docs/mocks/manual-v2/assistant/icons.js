'use strict';
const paths={
 menu:'M3 6h18M3 12h18M3 18h18',list:'M3 5h1M3 12h1M3 19h1M8 5h13M8 12h13M8 19h13',search:'M20 20l-4.6-4.6 M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Z',
 bookmark:'M6 3h12a1 1 0 0 1 1 1v17l-7-5-7 5V4a1 1 0 0 1 1-1Z',help:'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 0 1 19 0ZM9 9a3 3 0 1 1 4.6 2.5Q12 12.5 12 14m0 3h.01',
 down:'m6 9 6 6 6-6',right:'m9 6 6 6-6 6',x:'M5 5l14 14M19 5 5 19',check:'m4 12 5 5L20 6',plus:'M5 12h14M12 5v14',
 clock:'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 0 1 19 0ZM12 6v6l4 2',
 calendar:'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM7 3v4m10-4v4M3 10h18M8 14h1m4 0h1m2 3h1m-9 0h1',
 note:'M18 11v8q0 2-2 2H5q-2 0-2-2V6q0-2 2-2h8M9 15l1-4 9-9 3 3-9 9-4 1Zm8-11 3 3',
 briefcase:'M4 7h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V9q0-2 2-2ZM8 7V5q0-2 2-2h4q2 0 2 2v2M2 12q10 4 20 0M12 13v3',
 file:'M5 2h9l5 5v15H5zM13 2v6h6M9 12h6M9 16h5',files:'M7 2h10l4 4v12H7zM3 6v16h14M11 9h6M11 13h4',
 user:'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a8 6 0 0 1 16 0v2',
 send:'m21 3-7 18-4-7-7-4 18-7ZM10 14 21 3',save:'M4 3h13l4 4v14H3V3zM8 3v7h8V3M8 21v-7h8v7',
 pointer:'M8.5 13V4.5a1.7 1.7 0 0 1 3.4 0v7-2a1.6 1.6 0 0 1 3.2 0v2-1a1.6 1.6 0 0 1 3.2 0v2-1a1.5 1.5 0 0 1 3 0V15q0 4-3 7H10l-6-8q-1.5-3 1.5-2.8L8.5 14ZM3 8H1m3-4L2.5 2.5M16 4l1.5-1.5',
 link:'M10 13.8a5 5 0 0 0 7.2 0L21 10a5 5 0 0 0-7-7l-2 2m2 5.2a5 5 0 0 0-7.2 0L3 14a5 5 0 0 0 7 7l2-2',
 reset:'M3 5v5h5M3.7 10A8.5 8.5 0 1 1 5 17',expand:'M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5',shrink:'M9 4v5H4m11-5v5h5M4 15h5v5m6 0v-5h5',
 monitor:'M4 3h16q2 0 2 2v11q0 1-2 1H4q-2 0-2-1V5q0-2 2-2ZM12 17v4m-4 0h8',bell:'M4 17h16l-2-4V9a6 6 0 0 0-12 0v4l-2 4Zm6 3q2 3 4 0M12 2v1',
 grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
 building:'M4 21V3h11v18M15 9h5v12M2 21h20M8 7h3m-3 4h3m-3 4h3',
 book:'M12 6Q8 3 2 4v15q6-1 10 2 4-3 10-2V4q-6-1-10 2v15',
 info:'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 0 1 19 0ZM12 11v5M12 7h.01',
 pin:'M20 10q0 5-8 12-8-7-8-12a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
};
function icon(name,size=20){return `<svg class="ic i-${name}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`}
Object.assign(paths,{
 spark:'M10 3c1 6 2 7 8 8-6 1-7 2-8 9-1-7-2-8-8-9 6-1 7-2 8-8ZM19 2v5m-2.5-2.5h5M19 15v6m-3-3h6',
 filter:'M2.5 6h19M6 12h12M10 18h4',
 hash:'M10 3 6 21M18 3l-4 18M3 9h18M2 15h18',
 history:'M3 5v5h5m-5 0a9 9 0 1 1 1 7M12 7v5l4 2',
 warn:'M11 4q1-2 2 0l9 15q.5 1.5-1 1.5H3q-1.5 0-1-1.5zM12 9v5m0 3h.01',
 circle:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-13 0 3 3 5-6',
 remand:'m8 5-6 6 6 6M3 11h11c6 0 7 3 7 8',
 chat:'M5 3h14q2 0 2 2v10q0 2-2 2h-9l-7 5V5q0-2 2-2ZM8 8h8m-8 4h5',
 sort:'M12 3v17m-6-6 6 6 6-6',
 logout:'M10 3H4v18h6M9 12h12m-4-4 4 4-4 4',
 folder:'M3 6Q3 4 5 4h5l2 3h7q2 0 2 2v9q0 2-2 2H5q-2 0-2-2z',
 sliders:'M5 7h5m5 0h5M5 17h8m5 0h2M10 7a2.5 2.5 0 1 0 5 0 2.5 2.5 0 0 0-5 0ZM13 17a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0Z',
 collapse:'M4 3h16q1 0 1 1v16q0 1-1 1H4q-1 0-1-1V4q0-1 1-1ZM14 4v16M7 9l3 3-3 3',
 minus:'M5 12h14',team:'M15 20v-2q0-5-7-5t-7 5v2M12 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm5-4q6 4 0 8m1 3q5 1 5 6',
 enter:'M19 5v8H4m4-4-4 4 4 4',receipt:'M5 3h14v18l-3-2-4 2-4-2-3 2ZM9 8h6m-6 4h6m-6 4h3',
 edit:'M4 17 17 4l3 3L7 20l-4 1zM15 6l3 3',
 more:'M4 12h.4m7.4 0h.4m7.4 0h.4',
 print:'M6 9V3h12v6m-12 9H3V9h18v9h-3M6 14h12v7H6zM17 12h1',
 left:'m15 6-6 6 6 6',flask:'M8 3h8M10 3v7l-6 9q-1 2 1 2h14q2 0 1-2l-6-9V3M8 14h8',
});
const logo='<svg viewBox="0 0 36 36" width="31" height="31" aria-hidden="true"><rect x="1" y="1" width="34" height="34" rx="10" fill="#1a73e8"/><path fill="white" d="M15 8h6v7h7v6h-7v7h-6v-7H8v-6h7z"/><path d="m21 26 3 3 6-7" stroke="#196fea" stroke-linejoin="round" fill="none" stroke-width="5"/><path d="m21 26 3 3 6-7" stroke="white" fill="none" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const $=q=>document.querySelector(q);
const $$=q=>Array.from(document.querySelectorAll(q));
const esc=x=>String(x??'').replace(/[<>&"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const I=(id,size=19)=>icon(id,size);
const B=(act,label,cls='btn',key='',attrs='')=>`<button type="button" class="${cls}" data-act="${act}" data-key="${esc(key)}" ${attrs}>${label}</button>`;
const IB=(act,key,label,s=20)=>B(act,I(key,s),'ib','','aria-label="'+label+'" title="'+label+'"');
const named=(i,label)=>I(i,17)+'<span>'+label+'</span>';
const opts=(arr,sel)=>arr.map(([v,s])=>`<option value="${esc(v)}" ${v===sel?'selected':''}>${esc(s)}</option>`).join('');
const field=(name,label,value,type='text',attrs='')=>`<label class="field"><span>${label}</span><input name="${name}" type="${type}" value="${esc(value)}" ${attrs}></label>`;
const select=(name,label,arr,value)=>`<label class="field"><span>${label}</span><select name="${name}">${opts(arr,value)}</select>${I('down',16)}</label>`;
const stamp=(st)=>`<span class="status ${st}">${I(({pending:'clock',approved:'circle',remanded:'remand',draft:'edit'})[st],15)}${labels[st]}</span>`;
const pad=n=>String(n).padStart(2,'0');const fmt=d=>d.replaceAll('-','/');

