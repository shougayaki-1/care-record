'use strict';
const navItems=[
 ['記録',[['new','note','記録を作成'],['office','briefcase','内勤を記録'],['history','history','自分の履歴']]],
 ['シフト',[['shift','calendar','自分のシフト']]],
 ['提供記録一覧',[['all','hash','全件表示'],['pending','warn','未承認・差戻し'],['month','calendar','今月の記録']]],
 ['帳票',[['export','files','帳票・出力']]],
 ['勤怠 V2',[['work','clock','マイ勤怠']]]
];
let compact=false,collapsedGroups=new Set();
const activeList=()=>['month','all','pending','export'].includes(view);
function header(){
 $('#header').innerHTML=IB('nav','menu','メニュー',23)+'<div class="brand">'+logo+'CareRecord</div>'+B('org',I('building',19)+'<span>あおば訪問介護</span>'+I('down',16),'org')+'<div class="spacer"></div>'+
 B('demo',I('flask',16)+'デモ環境','demoTag')+IB('reset','reset','デモを初期化')+IB('notifications','bell','お知らせ',21)+B('user','佐','avatar','','aria-label="アカウント情報"');
 $('#reopen').innerHTML=I('spark',22)+'<span>AIアシスタント</span>';$('#send').innerHTML=I('send',19);
}
function nav(){
 $('#nav').innerHTML='<div class="navscroll">'+navItems.map(([title,items],i)=>`<section><button type="button" data-act="fold" data-key="${i}" aria-expanded="${!collapsedGroups.has(i)}" class="category">${title}${I('down',16)}</button><div ${collapsedGroups.has(i)?'class="folded"':''}>${items.map(([v,icon,title])=>B('go',named(icon,title),'navlink'+(v===view?' active':''),v,'title="'+title+'" aria-label="'+title+'" '+(view===v?'aria-current="page"':''))).join('')}</div></section>`).join('')+'</div><div class="navfoot">'+B('manual',named('book','マニュアル'),'navlink','','aria-label="マニュアル" title="マニュアル"')+'</div>';
}
function page(title,ico,body,actions=''){
 document.title=title+' | CareRecord';
 return '<div class="pageTitle"><h1>'+I(ico,23)+title+'</h1><div class="titleTools">'+actions+'</div></div><div class="body">'+body+'</div>';
}
function reportForm(){
 return `<form id="filters" class="filters">
 <div class="fHead">${I('filter',20)}絞り込み</div>
 <div class="fFields">${select('source','表示対象',[['all','全件表示'],['ai','AIのみ・要確認']],filters.ai?'ai':'all')}
 ${select('client','利用者',[['','全員'],...clients.map(x=>[x,x])],filters.client)}
 ${select('status','ステータス',[['','全て'],...Object.entries(labels)],filters.status)}</div>
 <div class="dates" id="range">${field('start','開始日',filters.start,'date','min="2026-11-01" max="2026-12-31"')}<span>〜</span>${field('end','終了日',filters.end,'date','min="2026-11-01" max="2026-12-31"')}</div>
 <div class="fButtons">${exportMode?'':'<label class="switch" id="only"><input name="only" type="checkbox" '+(filters.only?'checked':'')+'><i></i>未承認・差戻しのみ</label>'}
 <button type="submit" class="btn primary" id="find">${named('search','検索')}</button>${B('clearFilter','絞り込みをリセット','flat','','id="clearFilters"')}</div>
 </form>`+
 (filters.gaps||filters.helper||filters.clean?'<div class="special">'+(filters.gaps?B('ungap','入力漏れあり'+I('x',16),'token'):'')+(filters.clean?B('ungap','入力漏れなし'+I('x',16),'token'):'')+(filters.helper?B('unhelper','担当　'+filters.helper+I('x',16),'token'):'')+'</div>':'');
}
function toolbar(n){
 const c=chosen.size;
 return '<div class="toolbar '+(c?'selecting':'')+'"><b>'+(c?c+' 件選択中':'検索結果<span class="number">'+n+'</span>件')+'</b><div class="actions">'+
 (exportMode?B('csv','CSV','btn sm')+B('print',named('print','PDF'),'btn sm','','id="pdf"'):c?B('approve',named('circle','一括承認'),'btn primary sm','','id="approve"')+B('return',named('remand','一括差戻し'),'btn sm','','id="return"')+IB('deselect','x','選択を解除',18):'')+'</div></div>';
}
function reportTable(rows){
 const n=rows.length, pages=Math.ceil(n/perPage);pg=Math.min(Math.max(pages-1,0),pg);
 if(!n)return '<div class="empty">'+I('folder',34)+'<b>該当する記録がありません</b>'+B('clearFilter','絞り込みをリセット','flat')+'</div>';
 const head='<div class="tr th"><label class="boxcheck"><input id="pickall" type="checkbox" aria-label="すべての記録を選択" '+(n===chosen.size?'checked':'')+'></label><span>ステータス</span>'+B('sort','開始 〜 終了日時 '+I('sort',15),'sort'+(ascending?' asc':''))+'<span>利用者</span><span>担当</span><span>操作</span></div>';
 const body=rows.slice(pg*perPage,(pg+1)*perPage).map((r,i)=>{
  const selected=chosen.has(r.id),gap=missing(r).length>0&&r.status==='pending',date=fmt(r.date);
  return `<div class="tr item ${selected?'selected':''}" id="r${r.id}" data-row="${r.id}">
  <label class="boxcheck"><input type="checkbox" data-pick="${r.id}" aria-label="${r.client} ${date} ${r.from} を選択" ${selected?'checked':''}></label>
  <div class="st">${stamp(r.status)}</div>
  <div class="when"><span>${date} ${r.from} 〜</span><span>${r.to?date+' '+r.to:'終了時刻なし'}</span></div>
  <div class="client">${r.client}</div><div class="worker">${r.helper}</div>
  <div class="ops">${B('detail','詳細','btn sm',r.id,'aria-label="'+r.client+'の詳細"')}</div>
  ${gap&&filters.gaps?'<div class="issue">'+I('warn',15)+missing(r).join('・')+'が未入力</div>':''}</div>`;
 }).join('');
 return '<div class="table" id="list">'+head+body+'</div>'+(pages>1?'<div class="pager">'+B('prev','前へ','btn sm','',pg===0?'disabled':'')+'<span>'+(pg+1)+' / '+pages+' ページ</span>'+B('next','次へ','btn sm','',pg+1>=pages?'disabled':'')+'</div>':'');
}
function reportPage(){
 const title=exportMode?'帳票・出力':view==='pending'?'未承認・差戻し':view==='month'?'今月の記録':'全件表示';
 const rows=searchRows();
 const actions=exportMode?'':B('deletions','削除申請を確認','btn secondary sm')+B('revisions','保存した訂正案','btn secondary sm');
 return page(title,exportMode?'files':'hash',reportForm()+toolbar(rows.length)+reportTable(rows),actions);
}
function textField(key,label,value,attrs=''){
 return `<label class="field area"><span>${label}</span><textarea name="${key}" rows="3" maxlength="400" ${attrs}>${esc(value)}</textarea></label>`;
}
function recordPage(){
 const r=get(detailId)||{client:clients[0],helper:helpers[0],date:today,from:'09:00',to:'10:00',kind:service[0],status:'draft',text:'',state:''};
 const isNew=!get(detailId),read=exportMode||r.status==='approved';
 const message=!isNew&&missing(r).length?'<div class="notice warn">'+I('warn')+'未入力の項目　'+missing(r).join('、')+'</div>':'';
 return page(isNew?'記録を作成':exportMode?'帳票・出力の記録':read?'承認済の記録':r.status==='pending'?'記録の確認・承認':'記録を修正','note',
 `<form class="sheet" id="recordForm">
 <div class="line">${!isNew?'<h2>'+r.client+' 様</h2>'+stamp(r.status):'<h2>基本情報</h2>'}</div>
 ${r.reason?'<div class="notice">差戻し理由　'+esc(r.reason)+'</div>':''}${message}
 <fieldset ${read?'disabled':''}>
 ${isNew?select('client','利用者',clients.map(x=>[x,x]),r.client):''}
 <div class="pair">${select('helper','担当スタッフ',helpers.map(x=>[x,x]),r.helper)}${select('kind','実績サービス種別',service.map(x=>[x,x]),r.kind)}</div>
 ${field('date','サービス提供日',r.date,'date','min="2026-11-01" max="2026-12-31" required')}
 <div class="pair">${field('from','開始時刻',r.from,'time','required')}${field('to','終了時刻',r.to,'time',!r.to?'class="needs"':'')}</div>
 ${textField('text','サービス内容',r.text,!r.text?'class="needs"':'')}${textField('state','利用者の様子',r.state,!r.state?'class="needs"':'')}</fieldset>
 <div class="actions">${B('backlist','一覧へ戻る','btn secondary')}${read?'':isNew||r.status!=='pending'?B('draft','下書き','btn')+'<button class="btn primary">送信</button>':'<button class="btn primary">変更を保存</button>'}</div>
 </form>`,r.status==='pending'&&!exportMode?B('approve','承認','btn primary sm')+B('return','差戻し','btn sm'):'');
}
function workPage(){
 const t=attendance||timeEntry,m=workMinutes(t);
 return page('自分の勤務を訂正','clock',`<div class="sheet workSheet">
 <div class="line"><h2>勤務日（日本時間）</h2><b>2026-12-18</b></div>
 <div class="workInfo"><b>${attendance?'訂正の承認待ち':'承認済み'}</b><span>直近承認版の実働：9時間</span></div>
 <section class="section" id="interval"><h3>1：勤務</h3><div class="pair">${field('w1','1：勤務の開始','09:00','time','readonly')}${field('w2','1：勤務の終了',t.split?t.from:'18:00','time','readonly')}</div>
 ${!attendance?B('breakDialog','途中に休憩を入れる','btn','','id="addBreak"'):''}</section>
 ${t.split?'<section class="section rest"><h3>2：休憩</h3><div class="pair">'+field('w3','2：休憩の開始',t.from,'time','readonly')+field('w4','2：休憩の終了',t.to,'time','readonly')+'</div></section><section class="section"><h3>3：勤務</h3><div class="pair">'+field('w5','3：勤務の開始',t.to,'time','readonly')+field('w6','3：勤務の終了','18:00','time','readonly')+'</div></section><b>訂正後の実働：'+duration(m)+'</b>'+textField('workReason','訂正理由',t.reason,attendance?'readonly':'')+(attendance?'<p class="notice">訂正を提出しました。承認されるまで元の承認版は変わりません。</p>':B('workConfirm','入力内容を確認','btn primary','','id="workOK"')):'<p class="hintText">休憩を取った場合は、勤務を前後に分けて休憩を間に入れてください。</p>'}
 </div>`,B('go','提供記録に戻る','btn secondary sm','month'));
}
function otherPage(){
 if(view==='office')return page('内勤を記録','briefcase',`<div class="sheet"><div class="notice">会議・研修・事務作業など、利用者に紐づかない勤務実績を登録します。</div>${B('officeForm',named('plus','内勤を記録'),'btn primary','','id="officeNew"')}<h2>自分の内勤履歴</h2>${offices.map(o=>'<div class="section"><b>'+esc(o.title)+'</b><p>'+esc(o.date)+'　'+esc(o.from)+' 〜 '+esc(o.to)+'　'+esc(o.type)+'</p></div>').join('')||'この月の内勤実績はありません'}</div>`);
 if(view==='shift')return page('自分のシフト','calendar','<div class="sheet"><h2>2026年12月</h2>'+records.filter(r=>r.helper===helpers[1]&&r.date.startsWith('2026-12')).map(r=>'<div class="shift"><div><small>'+fmt(r.date)+'</small><h3>'+r.client+' 様</h3>'+r.from+' 〜 '+(r.to||'10:00')+'</div>'+stamp(r.status)+B('detail','記録を確認','btn sm',r.id)+'</div>').join('')+'</div>');
 return page('自分の履歴','history','<div class="sheet"><h2>今回のデモで行った操作</h2>'+historyList()+'</div>');
}
function historyList(){
 return changes.length?changes.map(item=>'<div class="section"><b>'+esc(item.name)+'</b><p>'+item.ids.map(id=>get(id)?.client).filter(Boolean).join('、')+'</p></div>').join(''):'<div class="empty">'+I('history',29)+'今回の操作はまだありません。</div>';
}
function paint(keep=false){
 const el=$('#main'),old=el.scrollTop;
 nav();el.innerHTML=activeList()?reportPage():['detail','new'].includes(view)?recordPage():view==='work'?workPage():otherPage();
 if(activeList()){
  const all=$('#pickall');if(all)all.indeterminate=chosen.size>0&&chosen.size<searchRows().length;
 }
 el.scrollTop=keep?old:0;
 if(typeof quick==='function')quick();if(tour)requestAnimationFrame(point);
}
function showList(f={},v='all'){
 detailId=null;view=v;exportMode=v==='export';filters={...defaultFilter(),...f};chosen.clear();pg=0;paint();
}
function showRecord(id){if(activeList())previousList=view;detailId=Number(id);view='detail';paint()}
function updateSelection(){
 const wrap=$('.body'),rows=searchRows();if(!wrap||!activeList())return;
 $('.toolbar').outerHTML=toolbar(rows.length);
 $$('.item').forEach(el=>{const active=chosen.has(+el.dataset.row);el.classList.toggle('selected',active);el.querySelector('input').checked=active});
 if($('#pickall')){$('#pickall').checked=chosen.size===rows.length;$('#pickall').indeterminate=chosen.size>0&&chosen.size<rows.length}
 quick();
 if(tour){
   if(!chosen.size&&tours[tour.id][0][2]==='pick')tour.step=0;
   requestAnimationFrame(point);
 }
}
function showModal(title,html){
 const d=$('#modal');d.innerHTML='<div class="modalhead"><h2 id="modalTitle">'+esc(title)+'</h2>'+IB('close','x','閉じる')+'</div><div class="modalbody">'+html+'</div>';if(!d.open)d.showModal()
}
function modalButtons(text,style='primary'){return '<div class="actions end">'+B('close','キャンセル','btn secondary')+'<button class="btn '+style+'">'+text+'</button></div>'}
let toastId;
function toast(s){const el=$('#toast');el.textContent=s;el.classList.add('on');clearTimeout(toastId);toastId=setTimeout(()=>el.classList.remove('on'),3200)}

