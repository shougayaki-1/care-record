'use strict';
const modal=$('#modal');
let previousList='month',dirty=false,oldView=null;
const topic=v=>({work:'break',office:'office',new:'record',shift:'shift',export:'pdf',pending:'approve'})[v]||'past';
const tours={
 approve:[['#list .boxcheck:has([data-pick])','確認した記録にチェックを入れます。','pick'],['#approve','「一括承認」を押して、選んだ記録の内容を確認します。','approve']],
 remand:[['#list .boxcheck:has([data-pick])','差し戻す記録にチェックを入れます。','pick'],['#return','「一括差戻し」を押して、理由を確認します。','return']],
 past:[['#clearFilters','「絞り込みをリセット」で前の条件を外します。','clear'],['#range','開始日・終了日を変更します。11月の例を試せます。','range'],['#find','「検索」で該当する記録を表示します。','find']],
 break:[['#addBreak','「途中に休憩を入れる」を押し、開始と終了を指定します。','break'],['#workOK','勤務区間と訂正理由を確認してから押します。','workOK']],
 pdf:[['#list .boxcheck:has([data-pick])','出力したい記録を選択します。','pick'],['#pdf','「PDF」で出力対象を確認します。','print']],
 office:[['#officeNew','「内勤を記録」で入力画面を開きます。','office']],
};
function stopTour(){tour=null;$('#hint').hidden=true;$$('.focusSpot').forEach(x=>x.classList.remove('focusSpot'))}
function point(){
 if(!tour||modal.open)return;
 const [sel,label,tag]=tours[tour.id][tour.step],el=$(sel);
 if(!el){stopTour();toast('このガイドで使用できる記録がありません。デモを初期化すると試せます。');return}
 $$('.focusSpot').forEach(x=>x.classList.remove('focusSpot'));el.classList.add('focusSpot');
 const hint=$('#hint');
 hint.innerHTML='<div><b>操作ガイド　'+(tour.step+1)+' / '+tours[tour.id].length+'</b>'+IB('stop','x','ガイドを終了',16)+'</div>'+label+(tag==='range'?B('november','11月を入力する','btn sm'):'');
 hint.hidden=false;
 const bounds=el.getBoundingClientRect(),mp=$('#main').getBoundingClientRect(),h=hint.offsetHeight;
 const floor=Math.min(mp.bottom,innerHeight);
 let y=bounds.bottom+12;const above=(y+h>floor||['approve','return','print'].includes(tag))&&bounds.top-h-12>mp.top;
 if(above)y=bounds.top-h-12;
 hint.style.top=Math.max(mp.top,Math.min(floor-h,y))+'px';
 hint.style.left=Math.max(mp.left+8,Math.min(mp.right-hint.offsetWidth-8,bounds.left))+'px';
}
function scrollPoint(){
 if(!tour)return;
 const target=$(tours[tour.id][tour.step][0]);if(target)target.scrollIntoView({block:'center'});point();
}
function advance(tag){
 if(!tour||tours[tour.id][tour.step][2]!==tag)return;
 if(++tour.step>=tours[tour.id].length){stopTour();return}
 requestAnimationFrame(scrollPoint);
}
function startTour(id){
 if(proposal){toast('先に作成した案を確認するか破棄してください。');return}
 stopTour();
 if(id==='approve'||id==='remand')showList({status:'pending',clean:id==='approve',gaps:id==='remand'});
 else if(id==='past')showList({status:'approved'});
 else if(id==='pdf')go('export',true);
 else if(id==='break'){if(attendance){toast('この日の訂正はすでに提出済みです。');return}go('work',true)}
 else if(id==='office')go('office',true);
 tour={id,step:id==='break'&&timeEntry.split?1:0};
 if(isNarrow())showPanel(false);
 requestAnimationFrame(scrollPoint);
}
function specialGuide(q){
 if(/休暇|有休|有給|残日数/.test(q))return 'leave';
 if(/振替|代休|振休|休日暦|法定休日/.test(q))return 'holiday';
 if(/取り下|取下|申請取消|訂正を取り消/.test(q))return 'withdraw';
 if(/締ま|締め|給与の確定/.test(q))return 'closure';
 if(/実働.*(少ない|合わない|反映|足りない)|実働に含ま|勤怠が出ない|残業/.test(q))return 'actual';
 if(/予定変更|しふとと違|確定しふと|勤務予定の変更|勤務予定が変/.test(q))return 'plan';
 if(/職員.*(申請|訂正)|勤務.*差戻|審査|勤怠.*差戻/.test(q))return 'review';
 if(/勤務.*初|初回.*(勤務|勤怠)|初めて|打刻忘れ/.test(q))return 'first';
 if(/出勤時間|退勤時間|打刻みす|訂正画面|訂正できない/.test(q))return 'correct';
 if(/下書.*(保存|消|再開|続)|書きかけ|一時保存/.test(q))return 'draft';
 if(/先月.*(出ない|見つからない)|記録.*表示されない/.test(q))return 'past';
}
function guideAnswer(q){
 const id=specialGuide(q)||(/下書/.test(q)?'draft':/しふと/.test(q)?'shift':/新規|記録.*(入力方法|送信|作成)/.test(q)?'record':/休憩|訂正|勤務|勤怠/.test(q)?'break':/差戻/.test(q)?'remand':/承認/.test(q)?'approve':/pdf|印刷|帳票/.test(q)?'pdf':/会議|内勤|研修/.test(q)?'office':/先月|検索|記録が出ない/.test(q)?'past':topic(view));
 const g=catalog.find(x=>x.id===id);
 const lead=({approve:'入力内容を確認した記録にチェックを入れ、「一括承認」を押します。',remand:'差し戻したい記録を選び、担当者に伝える理由を確認します。'})[id]||g.lead;
 say(lead,card(g.title,'<ol class="steps">'+g.steps.map(s=>'<li>'+s.label+'</li>').join('')+'</ol>'+(tours[id]?cta('tour','画面上で案内する',id):'')+cta('guide','手順を詳しく読む',id,false)));
}
function manualPage(){
 const g=catalog.find(x=>x.id===guideId);
 if(g)$('#manual').innerHTML=B('guide',I('left',16)+'ガイド一覧','flat')+'<h2>'+g.title+'</h2><p>'+g.lead+'</p><small>'+g.path+'</small>'+(tours[g.id]?cta('tour','画面上で案内する',g.id):'')+'<ol class="steps">'+g.steps.map(s=>'<li><b>'+s.label+'</b><p>'+s.body+'</p></li>').join('')+'</ol><h3>よくある質問</h3>'+g.faq.map(([q,a])=>'<details><summary>'+q+'</summary><p>'+a+'</p></details>').join('');
 else{$('#manual').innerHTML='<label class="guideSearch">'+I('search')+'<input placeholder="操作や困りごとで検索" aria-label="ガイドを検索" type="search" id="guideSearch"></label><div id="guideResults"></div>';guideResults('')}
 $('#manual').scrollTop=0;
}
function guideResults(q){
 const terms=normalize(q).split(/の|を|が|に|で|は|したい|する/).filter(x=>x.length>1);
 const list=catalog.filter(g=>!q||[g.title,g.terms,g.lead,g.path,...g.steps.flatMap(s=>[s.label,s.keys,s.body])].some(y=>normalize(y).includes(normalize(q)))||terms.length&&terms.every(k=>normalize(g.title+g.terms+g.lead).includes(k)));
 const group=activeList()?['approve','remand','past','pdf']: [topic(view)];
 $('#guideResults').innerHTML=['この画面に関連する操作','その他の操作'].map((name,i)=>{
  const a=list.filter(g=>group.includes(g.id)===(i===0));return !a.length?'':'<h3>'+name+'</h3>'+a.map(g=>B('guide','<span>'+g.title+'<small>'+g.role+'　·　'+g.steps.length+'ステップ'+(tours[g.id]?'　·　画面で案内可':'')+'</small></span>'+I('right',17),'recordLink',g.id)).join('');
 }).join('')||'<p>一致する手順がありません。短いキーワードでお試しください。</p>';
}
function reviewProposal(){
 if(!proposal)return toast('新しく案を作成してください。');
 const r=proposal.kind==='return',label=r?'差戻し':'承認';
 const html=proposal.entries.map(({id,reason})=>{const row=get(id);return '<section class="section"><h3>'+row.client+' 様</h3><p>'+fmt(row.date)+'　'+row.from+' 〜 '+(row.to||'未入力')+'　担当 '+row.helper+'</p>'+(r?textField('reason'+id,'差戻し理由',reason,'required maxlength="250"'):'<p>'+esc(row.text)+'</p><p>'+esc(row.state)+'</p>')+'</section>'}).join('');
 showModal(label+'の確認','<form id="decision"><p>対象 '+proposal.entries.length+' 件を確認してください。デモ内の記録にのみ反映します。</p>'+html+'<label class="ack"><input type="checkbox" required> 対象と内容を確認しました</label>'+modalButtons(proposal.entries.length+'件を'+(r?'差し戻す':'承認する'))+'</form>');
}
function workConfirm(){
 if(attendance||!timeEntry.split)return;
 if(!timeEntry.reason.trim())return toast('訂正理由を入力してください。');
 const t=timeEntry;
 showModal('この訂正を未承認として提出しますか？','<form id="timeConfirm"><p>2026年12月18日　直近承認版の実働：9時間</p><div class="section"><p>勤務　09:00 〜 '+t.from+'</p><p>休憩　'+t.from+' 〜 '+t.to+'</p><p>勤務　'+t.to+' 〜 18:00</p><b>今回入力した実働：'+duration(workMinutes(t))+'</b></div><p>訂正理由　'+esc(t.reason)+'</p><label class="ack"><input type="checkbox" required>この日の勤務と休憩をすべて入力しました</label>'+modalButtons('未承認として提出')+'</form>');
}
function applyRest(t){
 if(!workMinutes(t))return toast('勤務時間内で終了を開始より後にしてください。');
 if(attendance)return toast('この日はすでに訂正の承認待ちです。');
 timeEntry={...timeEntry,...t,split:true};modal.close();if(view!=='work')go('work',true);else paint();
 for(const old of $$('#talk .restForm:has(button)'))old.innerHTML='<div class="calc">入力済み　'+t.from+' 〜 '+t.to+'</div>';
 say('休憩を入れた実働は'+duration(workMinutes(timeEntry))+'です。訂正理由と勤務区間を確認してから提出してください。',cta('workConfirm','入力内容を確認'));
 advance('break');quick();
}
function officeForm(){
 showModal('内勤を記録','<form id="newOffice">'+select('helper','担当スタッフ',[[helpers[1],helpers[1]]],helpers[1])+field('title','件名','研修','text','required maxlength="100"')+select('type','種別',['会議','研修','事務作業','記録作成','その他'].map(x=>[x,x]),'研修')+field('date','勤務日',today,'date','required')+'<div class="pair">'+field('from','開始日時','14:00','time','required')+field('to','終了日時','15:00','time','required')+'</div>'+field('hours','内勤時間（時間）','1','number','min=".25" max="24" step=".25" required')+modalButtons('保存')+'</form>');advance('office')
}
function resetDialog(){
 showModal('デモを初期化しますか？','<p>この画面の練習データと会話履歴を開始時の状態に戻します。</p><div class="actions end">'+B('close','キャンセル','btn secondary')+B('resetYes','初期化する','btn primary')+'</div>');
}
function backlist(){
 view=previousList;detailId=null;exportMode=view==='export';dirty=false;paint()
}
function closeNav(){document.body.classList.remove('showNav');$('#shade').hidden=true}
function go(v,fromChat=false){
 closeNav();stopTour();detailId=null;chosen.clear();dirty=false;
 if(v==='month')showList({},'month');
 else if(v==='all')showList({end:''},'all');
 else if(v==='pending')showList({only:true},'pending');
 else if(v==='export')showList({status:'approved'},'export');
 else{view=v;exportMode=false;paint()}
 if(!fromChat){following='';if(mode==='manual'){guideId=null;manualPage()}}
}
function recordsForExport(){return chosen.size?picked():searchRows()}
function download(){
 const rows=recordsForExport();if(!rows.length)return toast('出力対象がありません。');
 const values=[['利用者','担当','日付','開始','終了','ステータス'],...rows.map(r=>[r.client,r.helper,r.date,r.from,r.to,labels[r.status]])];
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff'+values.map(v=>v.join(',')).join('\r\n')],{type:'text/csv;charset=utf-8;'}));a.download='CareRecord-DEMO.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
function reportPDF(){
 const rows=recordsForExport();if(!rows.length)return toast('出力対象がありません。');
 advance('print');
 showModal('提供記録の印刷・PDF保存','<p>対象 '+rows.length+'件。印刷画面で「PDFに保存」を選択できます。</p>'+rows.map(r=>'<div class="section"><h3>'+r.client+' 様　'+labels[r.status]+'</h3><p>'+fmt(r.date)+'　'+r.from+' 〜 '+r.to+'　担当 '+r.helper+'</p><p>'+esc(r.text)+'</p><p>'+esc(r.state)+'</p></div>').join('')+B('printNow','印刷画面を開く','btn primary'))
}
function startAction(k){
 if(exportMode)return toast('帳票・出力では承認・差戻しはできません。提供記録一覧を開いてください。');
 if(proposal){reviewProposal();return}
 if(dirty)return toast('入力した変更を先に保存してください。');
 const list=view==='detail'?[get(detailId)]:picked();
 const err=prepare(k,list);
 if(err){showModal('対象の確認','<p>'+err+'</p>'+B('close','閉じる','btn secondary'));return}
 advance(k);reviewProposal();
}
function resetAll(){
 stopTour();modal.close();init();dirty=false;previousList='month';following='';collapsedGroups.clear();guideId=null;document.body.className='';closeNav();paint();startChat();toast('デモを初期状態に戻しました。')
}
function updateForm(saveDraft){
 if(exportMode)return toast('帳票・出力では記録を変更できません。');
 const form=$('#recordForm'),date=form.elements.date;
 const data=Object.fromEntries(new FormData(form));
 if(!data.date||!data.from)return toast('日付と開始時刻を確認してください。');
 // The draft button is not a native submit button. Enforce the same date bounds without requiring the other draft fields.
 if(data.date<date.min||data.date>date.max)return toast('サービス提供日は受付期間内の日付を入力してください。');
 if(data.to&&data.to<=data.from)return toast('終了は開始より後にしてください。');
 if(!saveDraft&&missing(data).length)return toast('未入力の項目を確認してください。');
 const row=get(detailId),finish=()=>{
  if(row)Object.assign(row,data,{status:saveDraft?'draft':'pending',version:row.version+1});
  else records.unshift({...data,status:saveDraft?'draft':'pending',version:1,id:records.length+1,reason:''});
  const r=row||records[0];changes.unshift({name:saveDraft?'下書き保存':row?'記録を更新':'記録を送信',ids:[r.id]});
  dirty=false;modal.close();showRecord(r.id);toast('デモの記録を保存しました。');say('保存しました。'+(missing(r).length?'入力漏れが残っています。':'入力漏れはありません。'),cta('backlist','一覧へ戻る','',false))
 };
 if(saveDraft||row?.status==='pending')return finish();
 showModal('送信の確認','<p>記録を送信しますか？</p><div class="actions end">'+B('close','キャンセル','btn secondary')+B('saveRecord','送信する','btn primary')+'</div>');
 $('[data-act="saveRecord"]').onclick=finish;
}
function filterFromForm(){
 const data=Object.fromEntries(new FormData($('#filters')));
 if(data.start&&data.end&&data.start>data.end)return toast('日付の範囲を確認してください。');
 const only=data.only==='on';
 const f={...filters,...data,only,ai:data.source==='ai',status:only?'':data.status};
 const v=exportMode?'export':only?'pending':scopeTitle(f)==='12月'?'month':'all';showList(f,v);advance('find');toast('検索結果は'+searchRows().length+'件です。')
}
function inform(text,title='CareRecord'){
 showModal(title,'<p>'+text+'</p><div class="actions end">'+B('close','閉じる','btn secondary')+'</div>');
}

const actions={
 nav:()=>{if(innerWidth<=1140){document.body.classList.toggle('showNav');$('#shade').hidden=!document.body.classList.contains('showNav')}else document.body.classList.toggle('compact');requestAnimationFrame(point)},
 fold:k=>{const i=+k;collapsedGroups.has(i)?collapsedGroups.delete(i):collapsedGroups.add(i);nav()},
 go:k=>go(k),org:()=>inform('このモックでは、架空の「あおば訪問介護」だけを使用しています。','事業所の切り替え'),
 demo:()=>inform('2026年11月・12月の架空データで練習できます。AIの応答とMCPの操作はブラウザ内で再現しています。自由入力は用意した機能の範囲で認識します。実際の個人情報は入力しないでください。再読み込みで元に戻ります。','デモ環境について'),
 notifications:()=>showModal('お知らせ',historyList()+B('close','閉じる','btn secondary')),
 user:()=>inform('佐藤 あかり　管理者<br>あおば訪問介護（デモ用アカウント）','アカウント情報'),
 clearFilter:()=>{showList({end:'',status:exportMode?'approved':''},exportMode?'export':'all');advance('clear')},
 unhelper:()=>showList({...filters,helper:''},view),
 ungap:()=>showList({...filters,gaps:false,clean:false},view),
 status:k=>{if(proposal)return toast('作成した案を確認するか破棄してください。');stopTour();showList({...filters,only:false,status:k,gaps:false,clean:false});toast(labels[k]+'　'+searchRows().length+'件を表示しています。')},
 detail:k=>{if(proposal)return reviewProposal();stopTour();if(activeList())previousList=view;showRecord(k);if(isNarrow())document.body.classList.remove('big')},
 deselect:()=>{chosen.clear();updateSelection()},sort:()=>{ascending=!ascending;pg=0;paint(true)},prev:()=>{pg--;paint();$('#list').scrollIntoView()},next:()=>{pg++;paint();$('#list').scrollIntoView()},
 approve:()=>startAction('approve'),return:()=>startAction('return'),close:()=>modal.close(),reset:resetDialog,resetYes:resetAll,
 deletions:()=>inform('確認待ちの削除申請はありません。','削除申請'),
 revisions:()=>proposal?reviewProposal():inform('保存した訂正案はありません。','保存した訂正案'),
 manual:()=>{guideId=null;closeNav();showTab('manual')},guide:k=>{guideId=k;showTab('manual')},chat:()=>showTab('chat'),
 open:()=>showTab(mode),hide:()=>showPanel(false),grow:()=>{document.body.classList.toggle('big');showTab(mode)},
 newchat:()=>{if(proposal)return reviewProposal();stopTour();startChat()},ask:s=>ask(s),reviewProposal,
 discard:()=>{endProposal('案を破棄しました。');say('記録は変更していません。')},
 tour:startTour,stop:stopTour,november:()=>{const form=$('#filters');form.elements.start.value='2026-11-01';form.elements.end.value='2026-11-30';advance('range')},
 officeForm,breakDialog:()=>showModal('勤務の途中に休憩を入れる','<form class="restForm"><p>2026-12-18 の勤務（日本時間）09:00 〜 18:00</p><div class="pair">'+field('from','休憩の開始',timeEntry.from,'time','required')+field('to','休憩の終了',timeEntry.to,'time','required')+'</div><div class="calc">勤務の開始と終了は変わりません。</div>'+modalButtons('勤務を前後に分ける')+'</form>'),
 workConfirm,backlist,draft:()=>updateForm(true),csv:download,print:reportPDF,printNow:()=>window.print()
};
const guard=fn=>{
 if(!dirty){fn();return}
 showModal('未保存の入力があります','<p>入力中の変更を破棄して進みますか？</p><div class="actions end">'+B('close','入力に戻る','btn secondary')+B('leave','破棄して進む','btn primary')+'</div>');
 $('[data-act="leave"]').onclick=()=>{dirty=false;modal.close();fn()};
};
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-act]');if(!b)return;
 const a=b.dataset.act;
 if(proposal&&['backlist','ungap','unhelper','deselect','draft'].includes(a)){toast('案を確認するか破棄してから操作してください。');return}
 if(a==='workConfirm'&&(attendance||!timeEntry.split))return toast(attendance?'この勤務の訂正はすでに提出しました。':'先に勤務を前後に分けてください。');
 if(['go','backlist','detail','ask','newchat','tour','status','clearFilter'].includes(a)){
  if(proposal&&['go','status','tour','clearFilter'].includes(a)){toast('先に案を確認するか破棄してください。');return}
  guard(()=>{if(useResult(b))actions[a](b.dataset.key)})
 }else actions[a]?.(b.dataset.key);
});
$('#shade').onclick=closeNav;
document.addEventListener('change',e=>{
 const el=e.target;
 if(el.dataset.pick||el.id==='pickall'){
   if(proposal){el.checked=!el.checked;toast('案を破棄すると対象を変更できます。');return}
   if(el.id==='pickall')chosen=new Set(el.checked?searchRows().map(r=>r.id):[]);
   else el.checked?chosen.add(+el.dataset.pick):chosen.delete(+el.dataset.pick);updateSelection();
   if(chosen.size)advance('pick');
 }
 if(el.closest('#filters')){
   const form=$('#filters');if(el.name==='only'&&el.checked)form.elements.status.value='';if(el.name==='status')form.elements.only&&(form.elements.only.checked=false);
   if((el.name==='start'||el.name==='end')&&form.elements.start.value&&form.elements.end.value)advance('range');
 }
});
document.addEventListener('input',e=>{
 const el=e.target;
 if(el.id==='query'){el.style.height='auto';el.style.height=Math.min(110,el.scrollHeight)+'px'}
 if(el.id==='guideSearch')guideResults(el.value);
 if(el.closest('#decision')&&el.name.startsWith('reason')&&proposal){
   el.setCustomValidity(el.value.trim()?'':'差戻し理由を入力してください。');
   const item=proposal.entries.find(x=>'reason'+x.id===el.name);
   if(item){item.reason=el.value;const paired=$('[data-reason="'+item.id+'"]');if(paired)paired.value=el.value}
   $('#decision input[type="checkbox"]').checked=false;
 }
 if(el.dataset.reason&&proposal){const item=proposal.entries.find(x=>x.id===+el.dataset.reason);if(item)item.reason=el.value}
 if(el.closest('.restForm'))calc(el.closest('form'));
 if(el.name==='workReason')timeEntry.reason=el.value;
 if(el.closest('#recordForm'))dirty=true;
});
$('#query').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){e.preventDefault();$('#composer').requestSubmit()}});
modal.addEventListener('close',()=>{if(proposal&&!$('[data-plan="current"]'))endProposal('');requestAnimationFrame(point)});
document.addEventListener('submit',e=>{
 e.preventDefault();const form=e.target;
 const data=Object.fromEntries(new FormData(form));
 if(form.id==='composer'){
  const q=$('#query');if(q.value.trim()&&!busy)guard(()=>{ask(q.value);q.value='';q.style.height='';q.blur()});
 }else if(form.id==='filters'){
  if(proposal)return toast('先に案の確認を終えてください。');
  filterFromForm()
 }else if(form.id==='decision'&&proposal){
   for(const item of proposal.entries)if(proposal.kind==='return'){item.reason=data['reason'+item.id].trim();if(!item.reason){const input=form.elements['reason'+item.id];input.setCustomValidity('差戻し理由を入力してください。');return input.reportValidity()}}
   const label=proposal.kind==='return'?'差し戻しました':'承認しました',n=proposal.entries.length;
   if(!commit()){modal.close();endProposal('対象が変わりました。');return say('記録が変わったため処理を中止しました。もう一度一覧で対象を確認してください。')}
   endProposal('確認済み　'+n+'件を'+label+'。');modal.close();
   if(view==='detail')backlist();else paint();
   if(activeList()&&!searchRows().length)showList({...filters,only:false,clean:false,gaps:false,status:label==='差し戻しました'?'remanded':'approved'});
   const msg=n+'件を'+label+'。';toast(msg);showTab('chat');
   const remaining=searchRows({...filters,status:'pending',only:false,clean:false,gaps:false});
   say(msg+'同じ条件で残りの承認待ちは'+remaining.length+'件です。',cmd('残りの承認待ちを表示','承認待ちを表示')+cmd('今月の状況を確認'));quick()
 }else if(form.id==='newOffice'){
   if(!data.title.trim()||data.from>=data.to)return toast('件名と時間を確認してください。');
   offices.unshift(data);changes.unshift({name:'内勤を記録　'+data.title,ids:[]});modal.close();paint();toast('内勤実績を保存しました。')
 }else if(form.classList.contains('restForm'))guard(()=>applyRest(data));
 else if(form.id==='timeConfirm'){
   attendance={...timeEntry};modal.close();stopTour();paint();toast('未承認として提出しました。');showTab('chat');say('12月18日の訂正を未承認で提出しました。元の承認版は変更されません。');changes.unshift({name:'12月18日　勤務訂正を提出',ids:[]});
 }else if(form.id==='recordForm'){if(proposal)return toast('作成した案を先に確認するか破棄してください。');updateForm(false)}
});
$('#main').addEventListener('scroll',()=>{if(tour)point()});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!modal.open){if(tour)stopTour();else if(!$('#shade').hidden)closeNav();else if(document.body.classList.contains('big'))actions.grow()}});
window.addEventListener('resize',()=>{if(innerWidth>1140)closeNav();point()});
header();paint();startChat();

