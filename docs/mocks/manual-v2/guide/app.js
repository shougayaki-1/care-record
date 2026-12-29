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
const $=s=>document.querySelector(s);
const byId=id=>catalog.find(x=>x.id===id);
const btn=(action,label,cls='plain',other='')=>`<button data-do="${action}" class="${cls}" ${other}>${label}</button>`;
const ib=(act,name,label)=>btn(act,icon(name,19),'iconbutton','title="'+label+'" aria-label="'+label+'"');
function markTips(){
 for (const row of document.querySelectorAll('.hotrow')){
   const tip=row.querySelector('.callout');
   const target=row.querySelector('.target');
   const stacked=tip.offsetTop>=target.offsetTop+target.offsetHeight;
   tip.classList.toggle('stacked',stacked);
 }
}
function syncCheck(){
 const check=$('.confirmCheck input');
 if(!check)return;
 const row=$('.hotrow');
 row.classList.toggle('awaiting',!check.checked);
 row.querySelector('.target').disabled=!check.checked;
 $('.confirmCheck').classList.toggle('look',!check.checked);
 const tip=row.querySelector('.callout');
 tip.innerHTML=icon('pointer',18)+(check.checked?'提出を試す':'先にチェック');
 tip.setAttribute('data-do',check.checked?'next':'check');
 markTips();
}
const page=$('#content'), sidebar=$('#sidebar'), finder=$('#finder'), info=$('#info');
document.querySelectorAll('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon,21));
let guideNow,stepNo=0,full=false,showSteps=false,filter='全員',chosen=-1,toastId;
const openGroups=new Set([0,1,2,3,4]);
let saved=new Set();
try{const data=JSON.parse(localStorage.getItem('care.guide.saved.v1')||'[]');if(Array.isArray(data))saved=new Set(data.filter(byId))}catch{}
function toast(s){$('#toast').textContent=s;$('#toast').classList.add('visible');clearTimeout(toastId);toastId=setTimeout(()=>$('#toast').classList.remove('visible'),2600)}
function menu(open){
 document.body.classList.toggle('navOpen',open);$('#backdrop').hidden=!open;
 $('.mobileMenu').setAttribute('aria-expanded',open);
 if(open)sidebar.querySelector('button').focus();
}
function renderNav(){
 let top=sidebar.scrollTop;
 sidebar.innerHTML='<div class="navTop">'+btn('all',icon('grid',19)+'すべてのガイド<span>'+catalog.length+'</span>','all')+ib('menu','x','目次を閉じる')+'</div><div class="navCaption">カテゴリー</div>'+
 groups.map(([g,key],i)=>`<section><button class="group" aria-expanded="${openGroups.has(i)}" data-group="${i}">${icon(key,19)}${g}${i<2?'<span class="v2">V2</span>':''}${icon('down',16)}</button>
 <div class="navlinks" ${openGroups.has(i)?'':'hidden'}>${catalog.filter(x=>x.group===i).map(x=>`<a href="#${x.id}/1" ${x===guideNow?'aria-current="page"':''}>${x.short}</a>`).join('')}</div></section>`).join('');
 sidebar.scrollTop=top;
}
function saveLabel(){const on=saved.has(guideNow.id);const b=$('#save');b.setAttribute('aria-pressed',on);b.innerHTML=icon('bookmark',19)+'<span>'+(on?'保存済み':'保存')+'</span>'}
function save(){
 const id=guideNow.id; saved.has(id)?saved.delete(id):saved.add(id);saveLabel();
 try{localStorage.setItem('care.guide.saved.v1',JSON.stringify([...saved]));toast(saved.has(id)?'このブラウザにガイドを保存しました':'保存を解除しました')}
 catch{toast('このページを開いている間だけ変更されます')}
}
function entry(x){return `<a class="related" href="#${x.id}/1">${icon(groups[x.group][1],19)}<span>${x.title}</span>${icon('right',17)}</a>`}
function renderPage(){
 const g=guideNow;document.title=g.title+' | CareRecord 操作ガイド';
 renderNav();
 page.innerHTML=`<div class="intro"><div class="crumbline"><nav class="crumbs">${btn('all','操作ガイド')}${icon('right',15)}${btn('groupSearch',groups[g.group][0])}${g.group<2?'<span class="v2">V2</span>':''}</nav>
 <div class="tools">${btn('save','','plain','id="save" aria-label="ガイドを保存" title="ガイドを保存"')}${ib('share','link','この手順のリンクをコピー')}</div></div>
 <h1>${g.title}</h1>
 <p class="lead">${g.lead}</p>
 <div class="meta"><span>${icon('user',16)}${g.role}向け</span><i></i><span>${icon('list',17)}${g.steps.length}ステップ</span><i></i>${btn('path',icon('pin',16)+'画面の開き方')}</div></div>
 <section class="tutorial" aria-label="操作の練習" id="tutorial"></section>
 <div class="supplement"><section><h2>${icon('help',21)}よくある質問</h2><div class="questions">${g.faq.map(([q,a],i)=>`<details id="q${i}"><summary>${q}${icon('down',18)}</summary><p>${a}</p></details>`).join('')}</div></section>
 <section><h2>${icon('book',21)}関連ガイド</h2>${g.related.map(id=>entry(byId(id))).join('')}</section></div>
 <footer>練習用に画面の一部を再現しています。実際の表示は、事業所の設定・権限・利用できる機能によって変わります。</footer>`;
 saveLabel();draw();
}
function draw(){
 const g=guideNow,n=g.steps.length,end=stepNo===n,s=g.steps[stepNo];
 const sim=end?null:screen(s.view);
 const active=end?'練習が完了しました':s.label;
 const tutorial=$('#tutorial');
 tutorial.className='tutorial'+(full?' enlarged':'')+(showSteps?' stepsOpen':'')+(end?' done':'');
 const nav=btn('back','戻る','outline',stepNo===0?'disabled':'')+btn(end?'reset':'next',end?'もう一度練習する':stepNo===n-1?'練習を終える':'次へ','next');
 const msg=end?finished[g.id]:s.body;
 const top=btn('reset',icon('reset',17)+'最初から','reset')+ib('full',full?'shrink':'expand',full?'元の大きさに戻す':'デモを拡大');
 const steps=g.steps.map((step,i)=>`<li class="${i<stepNo?'past':i===stepNo?'current':''}"><button data-step="${i}" ${i===stepNo?'aria-current="step"':''}><span class="num">${i<stepNo?icon('check',16):i+1}</span><span>${step.label}</span></button>${i===stepNo?'<p>'+step.body+'</p>':''}</li>`).join('');
 tutorial.innerHTML=`<div class="stage"><div class="stageBar"><b>${icon('monitor',19)}操作デモ</b><div class="stageTools">${top}</div></div>
 <div class="mobileStep"><button aria-expanded="${showSteps}" data-do="steps"><span class="num">${end?icon('check',16):stepNo+1}</span>${active} ${icon('down',16)}</button><p>${msg}</p>${showSteps?'<ol>'+steps+'</ol>':''}</div>
 <div class="canvas">
 ${end?`<div class="success"><span>${icon('check',32)}</span><h3>練習が完了しました</h3><p>${msg}</p><small>練習の結果です。実際のデータは変更されません。</small>${btn('reset',icon('reset',17)+'最初から練習する','plain')}</div>`:
 `<div class="window ${sim.modal?'modal':''}">${sim.modal?'':`<div class="appbar">${icon('menu',18)}<b>CareRecord</b><span class="org">${icon('building',15)}あおば訪問介護${icon('down',14)}</span><span class="grow"></span>${icon('bell',18)}<span class="avatar">佐</span></div>`}
 <div class="appbody"><h3>${sim.title}</h3>${sim.content}<div class="error" role="alert" hidden></div></div></div>`}
 </div><div class="stageNote">${icon('info',16)}練習用の画面です。実際の記録は変わりません。</div></div>
 <aside class="instruction"><div class="stepTitle"><h2>操作手順</h2><span><b>${Math.min(stepNo+1,n)}</b> / ${n}</span></div><ol>${steps}</ol>
 <div class="controls">${nav}</div></aside>`;
 syncCheck();markTips();
 $('#spoken').textContent=(end?'':(stepNo+1)+' / '+n+' ')+active+'。'+msg;
}
function validate(){
 const err=inputError(guideNow.steps[stepNo]?.view);
 if(!err)return true;
 const box=$('.error');box.hidden=false;box.textContent=err;
 const input=$('.window input');input?.focus({preventScroll:true});box.scrollIntoView({block:'nearest'});return false;
}
function move(index){
 if(index>stepNo && !validate())return;
 const to=Math.max(0,Math.min(guideNow.steps.length,index));
 if(to===stepNo)return;
 if(stepNo>=guideNow.steps.length-1||index>=guideNow.steps.length-1)practice.checked=false;
 stepNo=to;showSteps=false;
 history.replaceState(null,'','#'+guideNow.id+'/'+(to+1));draw();position();
}
function position(){
 const t=$('#tutorial');if(full)t.scrollTop=0;
 else if(t.getBoundingClientRect().top<$('.header').offsetHeight||t.getBoundingClientRect().bottom>innerHeight+3)t.scrollIntoView({block:'start'});
 const el=$('.window input')||$('.target')||$('.success button');if(el?.tagName==='INPUT' && !el.matches(':focus')){const h=$('.window h3');h.tabIndex=-1;h.focus({preventScroll:true})}else el?.focus({preventScroll:true});
}
function route(){
 const [id,num]=location.hash.slice(1).split('/');
 guideNow=byId(id)||catalog[0];stepNo=Math.max(0,Math.min(guideNow.steps.length,Number.parseInt(num,10)-1||0));
 full=false;showSteps=false;practice=newPractice();openGroups.add(guideNow.group);
 hideDialogs();menu(false);document.body.classList.remove('full');renderPage();window.scrollTo(0,0);
 if(stepNo>0)position();
 const active=sidebar.querySelector('[aria-current]');
 if(active && active.offsetParent && (active.offsetTop < sidebar.scrollTop || active.offsetTop+active.offsetHeight > sidebar.scrollTop+sidebar.clientHeight))sidebar.scrollTop=Math.max(0,active.offsetTop-120);
}
function hideDialogs(){for(const d of [info,finder])if(d.open)d.close()}
function showInfo(title,body){
 info.innerHTML='<div class="dialogTitle"><h2 id="infoTitle">'+title+'</h2>'+ib('close','x','閉じる')+'</div><div class="dialogBody">'+body+'</div>';
 info.showModal();
}
function openPath(){
 const g=guideNow;
 const link=g.id==='break'||g.id==='withdraw'?entry(byId('correct')):'';
 showInfo('画面の開き方','<ol class="path">'+g.path.split(' › ').map(x=>'<li>'+x+'</li>').join('')+'</ol>'+link+'<p class="muted">'+(g.group<2?'勤怠V2が有効で、対象の操作権限がある場合の例です。':'事業所の設定と操作権限によって、表示される項目は異なります。')+'</p>');
}
async function share(){
 const url=location.origin+location.pathname+'#'+guideNow.id+'/'+(Math.min(stepNo,guideNow.steps.length-1)+1);
 try{await navigator.clipboard.writeText(url);toast('この手順のリンクをコピーしました')}
 catch{showInfo('この手順のリンク','<input aria-label="手順のリンク" class="copy" readonly value="'+esc(url)+'"><p>リンクを選択してコピーしてください。</p>');$('.copy').select()}
}
const fold=str=>str.normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g,c=>String.fromCharCode(c.charCodeAt(0)-96)).replace(/差し戻/g,'差戻').replace(/取り下げ/g,'取下げ').replace(/ふぃるたー?/g,'絞り込み').replace(/きゅうけい/g,'休憩').replace(/したがき/g,'下書き').replace(/しゅっきん/g,'出勤').replace(/きんたい/g,'勤怠').replace(/しんせい/g,'申請').replace(/しょうにん/g,'承認').replace(/ていせい/g,'訂正').replace(/[\s「」（）・、。!?？]/g,'');
function grams(q){
 let words=q.split(/を|が|する|したい|です|たい|して|から|だけ|には|で|の|に|は|と|って|どこ|なぜ|まで|ませ[ん]|ている|される|方法|わからない/g).filter(x=>x.length>=2);
 if(!words.length)words=[q];
 return [...new Set(words)];
}
function score(q,source){
 const s=fold(source);if(!s)return 0;
 if(s===q)return 140;
 if(s.includes(q))return 95;
 const parts=grams(q),kw=parts.filter(k=>s.includes(k)).length/parts.length;
 let pairs=0;
 for(let i=1;i<q.length;i++)if(s.includes(q.slice(i-1,i+1)))pairs++;
 const density=pairs/Math.max(q.length-1,1);
 return (kw||density>=.31)?kw*42+density*36:0;
}
const screenTitles=new Map(catalog.flatMap(g=>g.steps.map(s=>[s.view,screen(s.view).title])));
function rank(input,scope='全員'){
 const q=fold(input);
 return catalog.filter(g=>scope==='全員'||scope===g.role||scope===groups[g.group][0]).map(g=>{
   if(!q)return{g,rank:1,index:0,faq:-1};
   const titleScore=score(q,g.title),others=score(q,g.terms+' '+g.lead);
   let rank=Math.max(titleScore*1.12,others,score(q,g.path)*.8,score(q,groups[g.group][0]+' '+(g.group<2?'勤怠V2':''))*.74);
   let bestStep=0,index=0,faq=-1;
   g.steps.forEach(({label,body,keys},i)=>{
     const hit=Math.max(score(q,label)*1.05,score(q,keys)*1.12,score(q,body),score(q,screenTitles.get(g.steps[i].view))*.92);
     if(hit>bestStep){bestStep=hit;index=i}
   });
   if(bestStep<Math.max(44,rank*.96))index=0;
   rank=Math.max(rank,bestStep)+Math.min(10,(others+titleScore)/20);
   g.faq.forEach(([question,answer],i)=>{
     const hit=Math.max(score(q,question)*.97,score(q,answer)*.64);
     if(hit>rank&&hit>47){rank=hit;faq=i;index=0}
   });
   if(q==='有給の残り'||q==='有給の残日数'||q==='残日数'||q==='有休残数'||q==='有給はあと何日'){if(g.id==='leave'){faq=0;rank=150}}
   if(g.id==='break'&&/(休憩|途中).*(表示されない|ない|出ない|見つからな)/.test(q)){faq=0;rank=140}
   return {g,rank,index,faq};
 }).filter(x=>!q||x.rank>19).sort((a,b)=>b.rank-a.rank).filter((x,i,all)=>x.rank>=all[0].rank*.60);
}
const query=$('#query');
function results(){
 const raw=query.value.trim(),hits=rank(raw,filter);chosen=-1;
 const filters=['全員',staff,admin,reviewer];if(!filters.includes(filter))filters.push(filter);
 $('#choices').innerHTML=filters.map(x=>'<button data-filter="'+x+'" aria-pressed="'+(x===filter)+'">'+(x==='全員'?'すべて':x)+'</button>').join('');
 const suggestions=raw?'':'<div class="suggestions">例 '+['休憩を入れ忘れた','先月の記録が出ない','PDF'].map(x=>'<button data-suggest="'+x+'">'+x+'</button>').join('')+'</div>';
 $('#results').innerHTML=suggestions+'<div class="count" role="status">'+(raw?'検索結果':'ガイド一覧')+'　'+hits.length+'件</div>'+hits.map(({g,index,faq})=>{
   const label=faq>=0?'よくある質問　'+g.faq[faq][0]:(index>0?'手順 '+(index+1)+'　'+g.steps[index].label:raw?g.steps[0].body:g.lead);
   return `<a class="result" href="#${g.id}/${index+1}" data-faq="${faq}"><span class="resultIcon">${icon(groups[g.group][1])}</span><div><small>${groups[g.group][0]}${g.group<2?' V2':''}　·　${g.role}</small><strong>${g.title}</strong><p>${label}</p></div>${icon('right',16)}</a>`;
 }).join('')+(!hits.length?'<div class="empty">該当するガイドは見つかりませんでした。<p>「休憩」「帳票」など、短い言葉でもう一度お試しください。</p>'+btn('clear','全ガイドを見る','outline')+'</div>':'');
 $('#results').scrollTop=0;
}
function find(scope='全員'){filter=scope;query.value='';results();finder.showModal();query.focus()}
query.addEventListener('input',results);
query.addEventListener('keydown',e=>{
 if(e.isComposing||!['ArrowUp','ArrowDown'].includes(e.key))return;
 const links=[...document.querySelectorAll('.result')];if(!links.length)return;
 e.preventDefault();chosen=e.key==='ArrowDown'?(chosen+1)%links.length:(chosen<1?links.length-1:chosen-1);
 links.forEach((a,i)=>a.classList.toggle('chosen',i===chosen));links[chosen].scrollIntoView({block:'nearest'});
});
$('#findForm').addEventListener('submit',e=>{e.preventDefault();document.querySelectorAll('.result')[Math.max(0,chosen)]?.click()});
function toggleFull(){
 full=!full;document.body.classList.toggle('full',full);draw();
 if(!full)$('#tutorial').scrollIntoView({block:'nearest'});
 $('.stageTools .iconbutton')?.focus({preventScroll:true});
}
const commands={
 find:()=>find(),all:()=>find(),groupSearch:()=>find(groups[guideNow.group][0]),
 menu:()=>menu(!document.body.classList.contains('navOpen')),
 close:hideDialogs, saved:()=>showInfo('保存したガイド',saved.size?[...saved].map(x=>entry(byId(x))).join(''):'<p>保存したガイドはまだありません。</p><p class="muted">ガイド上部のしおりを押すと、このブラウザからすぐに開けます。</p>'),
 help:()=>showInfo('操作ガイドの使い方','<h3>困っていることから探す</h3><p>「休憩を忘れた」「先月の記録が出ない」のように検索し、近いガイドを選びます。検索に個人情報を入力しないでください。</p><h3>画面で練習する</h3><p>青い枠を押すと次の画面に進みます。手順名を選ぶと途中から試せます。項目の一部は説明用の表示です。</p><h3>実際の画面で操作する</h3><p>「画面の開き方」で経路を確認します。勤怠V2のガイドには、事業所で未提供の機能も含まれます。</p><p class="muted">CareRecord の画面を架空のデータで再現した試作版です。実際の記録の読込・登録・送信は行いません。</p>'),
 path:openPath,save,share,full:toggleFull,
 check:()=>{const el=$('.confirmCheck input');el.focus();el.click()},
 next:()=>move(stepNo+1),back:()=>move(stepNo-1),
 steps:()=>{showSteps=!showSteps;draw()},
 reset:()=>{practice=newPractice();stepNo=0;showSteps=false;history.replaceState(null,'','#'+guideNow.id+'/1');draw();position()},
 clear:()=>{filter='全員';query.value='';results();query.focus()}
};
document.addEventListener('click',e=>{
 const el=e.target.closest('button,a,dialog,#backdrop');if(!el)return;
 if(el===info||el===finder){const r=el.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)el.close();return}
 if(el.id==='backdrop'){menu(false);return}
 const d=el.dataset;
 if(el.hash==='#content'){e.preventDefault();page.focus();return}
 if(el.tagName==='A'&&el.hash&&el.hash!=='#content'&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey){
  e.preventDefault();if(el.hash!==location.hash)history.pushState(null,'',el.hash);route();
  if(Number(d.faq)>=0){let q=$('#q'+d.faq);q.open=true;q.querySelector('summary').focus({preventScroll:true});q.scrollIntoView({block:'center'})}
  else page.focus({preventScroll:true});return;
 }
 if(d.group!==undefined){const key=+d.group;openGroups.has(key)?openGroups.delete(key):openGroups.add(key);el.setAttribute('aria-expanded',openGroups.has(key));el.nextElementSibling.hidden=!openGroups.has(key);return}
 if(d.step!==undefined){if(+d.step===stepNo){showSteps=false;draw()}else move(+d.step);return}
 if(d.suggest){query.value=d.suggest;results();query.focus();return}
 if(d.filter){filter=d.filter;results();query.focus();return}
 if(d.do)commands[d.do]?.();
});
document.addEventListener('input',e=>{
 const k=e.target.dataset.input;if(!k)return;
 practice[k]=k==='checked'?e.target.checked:e.target.value;
 const err=$('.error');if(err){err.hidden=true;err.textContent=''}
 if(k==='checked')syncCheck();
 if(['from','until','reason'].includes(k))practice.checked=false;
});
document.addEventListener('keydown',e=>{
 if(finder.open||info.open||e.isComposing)return;
 if(e.key==='Escape'){if(full)toggleFull();else if(!$('#backdrop').hidden){menu(false);$('.mobileMenu').focus()}return}
 if(e.key==='Tab'&&(full||!$('#backdrop').hidden)){
  const elements=[...(full?$('#tutorial'):sidebar).querySelectorAll('button:not(:disabled),a,input')].filter(x=>x.offsetHeight>0);
  const first=elements[0],last=elements[elements.length-1];
  if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}
  else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}
 }
 if(e.target.matches('input,textarea'))return;
 if(e.key==='/'||((e.ctrlKey||e.metaKey)&&e.key==='k')){e.preventDefault();find()}
});
matchMedia('(max-width: 1060px)').addEventListener('change',()=>menu(false));
window.addEventListener('resize',markTips);
window.addEventListener('popstate',route);route();
