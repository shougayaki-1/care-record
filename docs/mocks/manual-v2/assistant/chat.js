'use strict';
let mode='chat',busy=false,progressId=0,following='',guideId=null;
const isNarrow=()=>innerWidth<=840;
const panel=$('#side');
function showPanel(on=true){document.body.classList.toggle('hidePanel',!on);if(on)document.body.classList.remove('wideOnly');else document.body.classList.remove('big');requestAnimationFrame(point)}
function showTab(next){
 mode=next;showPanel();
 $('#talk').hidden=$('#bottom').hidden=mode!=='chat';$('#manual').hidden=mode==='chat';
 $('#sidehead').innerHTML='<div class="aiTitle">'+I('spark',23)+'<h2>AIアシスタント</h2></div><div class="sideTools">'+IB('newchat','note','新しい会話')+IB('grow',document.body.classList.contains('big')?'shrink':'expand','パネルサイズを変更',18)+IB('hide','x','アシスタントを閉じる')+'</div>';
 $('#tabs').innerHTML=B('chat',named('chat','チャット'),'tab','','aria-pressed="'+(mode==='chat')+'"')+B('manual',named('book','操作ガイド'),'tab','','aria-pressed="'+(mode==='manual')+'"');
 if(mode==='manual')manualPage();else chatBottom();
}
function chatBottom(){requestAnimationFrame(()=>{
 const t=$('#talk'),last=t.lastElementChild;
 if(!last)return;
 const y=last.getBoundingClientRect().top-t.getBoundingClientRect().top+t.scrollTop;
 t.scrollTop=last.offsetHeight>t.clientHeight-15?Math.max(0,y-8):t.scrollHeight;
})}
// A button in a past response must keep referring to the records it described.
const cards=new WeakMap();
function pinResult(el,rows,detail=false){
 const context={rows:rows.map(r=>[r.id,r.version]),criteria:{...filters},detail};
 for(const b of el.querySelectorAll('[data-act="ask"],[data-act="status"]'))cards.set(b,context);
}
function useResult(b){
 const context=cards.get(b);
 if(!context||proposal)return true;
 const {rows,criteria,detail}=context;
 if(b.dataset.act==='status'){showList(criteria);return true}
 const ids=rows.map(([id])=>id),current=searchRows(criteria);
 if(rows.some(([id,version])=>get(id)?.version!==version)||!detail&&(current.length!==ids.length||current.some(r=>!ids.includes(r.id)))){
  say('この回答の後に記録が更新されました。最新の状態で確認してください。',cmd('今月の状況を確認'));return false;
 }
 if(detail){showRecord(ids[0]);return true}
 if(chosen.size&&(chosen.size!==ids.length||[...chosen].some(id=>!ids.includes(id)))){
  say('一覧の選択とこの回答の対象が異なります。選択した記録を操作するには、入力欄の上の候補を使ってください。',cmd('選択解除'));return false
 }
 showList(criteria);return true;
}
function bubble(html,user=false){
 const el=document.createElement('div');el.className=user?'userText':'reply';
 el.innerHTML=user?esc(html):'<div class="byline">'+I('spark',18)+'CareRecord</div>'+html;
 $('#talk').append(el);chatBottom();return el;
}
function say(s,more=''){return bubble('<p>'+esc(s)+'</p>'+more)}
function cmd(label,q=label,cls='chip'){return B('ask',esc(label),cls,q)}
function quick(){
 if(!$('#quick'))return;
 let items=[];
 if(proposal)items=[B('reviewProposal','確認画面を開く','chip'),cmd('キャンセル')];
 else if(view==='work')items=attendance?[cmd('今月の記録')]:[cmd('12時から45分休憩'),cmd('訂正の手順を教えて')];
 else if(view==='detail')items=[cmd('この記録の入力漏れは？'),cmd('一覧に戻る')];
 else if(exportMode)items=[cmd('PDFの出力方法'),cmd('今月の記録')];
 else if(activeList()&&!searchRows().length)items=[cmd('今月の記録'),cmd('未承認だけ表示')];
 else if(chosen.size&&picked().some(r=>r.status!=='pending'))items=[cmd('選択解除'),cmd('未承認だけ表示')];
 else if(chosen.size)items=[cmd('選択した'+chosen.size+'件を差し戻す'),cmd('選択分を承認したい'),cmd('選択分の入力漏れは？')];
 else if(filters.gaps&&activeList())items=[cmd('まとめて差し戻す'),cmd('今月の記録')];
 else if(activeList()&&filters.clean)items=[cmd('まとめて承認'),cmd('今月の記録')];
 else if(activeList()&&filters.status==='pending')items=[cmd('入力漏れを確認'),cmd('承認できる記録だけ表示')];
 else if(view==='office')items=[cmd('研修時間の登録方法'),cmd('今月の記録')];
 else items=[cmd('未承認だけ表示'),cmd('承認の手順を教えて'),cmd('休憩を入れ忘れた')];
 $('#quick').innerHTML=items.join('');
}
const card=(title,content,cls='')=>'<section class="chatcard '+cls+'"><div class="cardtitle">'+title+'</div>'+content+'</section>';
const cta=(a,title,key='',primary=true)=>B(a,title,'btn wide'+(primary?' primary':''),key);
function monthSummary(){
 const rows=searchRows(),n=rows.length,c=counts(rows);
 const problems=rows.filter(r=>r.status==='pending'&&missing(r).length);
 const m=scopeTitle(filters);
 if(!rows.length){say('条件に合う提供記録はありません。11月と12月の記録を用意しています。',cta('clearFilter','絞り込みをリセット','',false));return}
 const order=['approved','pending','remanded','draft'].filter(k=>c[k]);
 const bar='<div class="bar">'+order.map(k=>'<span class="'+k+'" style="flex:'+c[k]+'"></span>').join('')+'</div>';
 const countsTable=order.map(k=>B('status','<i class="dot '+k+'"></i><span>'+labels[k]+'</span><b>'+c[k]+'<small> 件</small></b>'+I('right',15),'metric',k)).join('');
 const heading=filters.client?filters.client+' 様の提供記録':m+'の提供記録';
 const answer=problems.length?'承認待ちの<strong>'+c.pending+'件</strong>のうち、<strong>'+problems.length+'件</strong>に入力漏れがあります。該当する記録を一覧に表示できます。':c.pending?'承認待ちの'+c.pending+'件に入力漏れは見つかりませんでした。':'該当する提供記録は'+n+'件です。';
 const el=bubble('<p>'+answer+'</p>'+card('<span>'+heading+'</span><small>全 '+n+' 件</small>',bar+'<div class="stats">'+countsTable+'</div>'+(problems.length?cta('ask',named('search','入力漏れの'+problems.length+'件を確認'),'入力漏れのある記録を確認して'):c.pending?cta('ask','承認待ちを表示','未承認だけ表示',false):''),'overview'));
 pinResult(el,rows);
}
function listAnswer(rows,text=''){
 if(!rows.length){say(text||'条件に合う記録はありません。',cta('ask','今月の記録に戻る','今月の記録',false));return}
 const gap=rows.some(r=>missing(r).length),canAct=rows.every(r=>r.status==='pending');
 const snippets=rows.slice(0,4).map(r=>B('detail','<span><b>'+r.client+' 様</b><small>'+fmt(r.date).slice(5)+'　'+r.from+'　'+r.helper+'</small>'+(missing(r).length?'<em>'+missing(r).join('・')+'が未入力</em>':'')+'</span>'+I('right',17),'recordLink',r.id)).join('');
 const action=canAct?(gap&&rows.every(r=>missing(r).length)?cta('ask',rows.length+'件の差戻し案を作る','この'+rows.length+'件の差戻し案を作って'):gap?cta('ask','入力漏れだけに絞る','その中で入力漏れがある記録'):cta('ask','承認案を作る','この'+rows.length+'件の承認案を作って')):'';
 const el=say(text||rows.length+'件を一覧に表示しました。',card((gap&&rows.every(r=>missing(r).length)?'入力漏れ':'該当する記録')+'　'+rows.length+'件',snippets+(rows.length>4?'<div class="subtext">ほか'+(rows.length-4)+'件は一覧で確認できます。</div>':'')+action));
 pinResult(el,rows);
}
function startChat(){
 progressId++;busy=false;$('#query').value='';$('#query').style.height='';$('#talk').innerHTML='';$('#send').disabled=false;following='';
 showTab('chat');quick();
 if(activeList())monthSummary();
 else if(view==='work')giveBreak();
 else if(view==='detail')detailAnswer(get(detailId));
 else say('この画面の操作方法や、提供記録の検索をお手伝いします。',cta('manual','操作ガイドを開く','',false));
}
function detailAnswer(r){
 const gaps=missing(r);
 const el=say(r.client+' 様の記録は'+labels[r.status]+'です。'+(gaps.length?gaps.join('・')+'が未入力です。実施内容を確認して記入してください。':'入力漏れはありません。'),(r.status==='pending'&&!exportMode?cta('ask',gaps.length?'この記録の差戻し案を作る':'この記録の承認案を作る',gaps.length?'この記録を差し戻したい':'この記録を承認したい'):'')+cta('backlist','一覧に戻る','',false));
 pinResult(el,[r],true);
}
function draftAction(kind,targets){
 const fault=prepare(kind,targets);if(fault){say(fault+(kind==='approve'&&targets.some(r=>missing(r).length)?' このデモでは入力漏れのある記録の承認を止めています。':''),cta('ask','入力漏れを確認','入力漏れを探して',false));return}
 const title=kind==='approve'?'承認':'差戻し';
 if(activeList()){chosen=new Set(targets.map(r=>r.id));updateSelection()}
 const html=proposal.entries.map(e=>{
  const r=get(e.id);
  return '<div class="entry"><b>'+r.client+' 様</b><small>'+fmt(r.date).slice(5)+'　'+r.from+'　'+r.helper+'</small>'+(kind==='return'?'<label>差戻し理由<textarea data-reason="'+e.id+'" maxlength="250" rows="2">'+esc(e.reason)+'</textarea></label>':'')+'</div>';
 }).join('');
 const el=bubble('<p>'+targets.length+'件の'+title+'案を作成しました。'+(kind==='return'?'理由を編集できます。':'')+'まだ記録は変わっていません。</p>'+card(title+'案　'+targets.length+'件',html+cta('reviewProposal','対象と内容を確認')+B('discard','案を破棄','flat center'),'proposal'));
 el.dataset.plan='current';quick();
 
}
function endProposal(message){
 proposal=null;const el=$('[data-plan="current"]');
 if(el){el.removeAttribute('data-plan');el.querySelector('.proposal').innerHTML='<div class="subtext">'+esc(message)+'</div>'}
 quick();
}
function giveBreak(){
 if(attendance){say('12月18日は訂正の承認待ちです。現在の承認版は9時間のままです。');return}
 const t=timeEntry;
 const el=bubble('<p>12月18日の勤務は9時から18時です。休憩を入れると、前後の勤務を自動で分けられます。</p>'+card('勤務の途中に休憩を入れる','<form class="restForm"><div class="pair">'+field('from','休憩の開始',t.from,'time','required')+field('to','休憩の終了',t.to,'time','required')+'</div><div class="calc"></div><button type="submit" class="btn wide primary">勤務を前後に分ける</button></form>'));
 calc(el.querySelector('form'));
}
function calc(form){
 const t=Object.fromEntries(new FormData(form)),m=workMinutes(t);
 form.querySelector('.calc').innerHTML=m?'実働　9時間　→　<b>'+duration(m)+'</b>':'勤務時間内で終了を開始より後にしてください。';
 form.querySelector('button').disabled=!m;
}
// Share the fixture date interpretation between searches and action proposals.
function requestedPeriod(q){
 const date=q.match(/(1[12])(?:月|\/)(\d{1,2})日?/);
 if(date){const d='2026-'+date[1]+'-'+pad(date[2]);return {start:d,end:d}}
 if(/今日|昨日/.test(q)){const d=q.includes('今日')?today:'2026-12-28';return {start:d,end:d}}
 if(!/先月|前の月|11月|今月|12月/.test(q))return null;
 const {start,end}=defaultFilter(/先月|前の月|11月/.test(q)?11:12);return {start,end};
}
function targetsFor(q){
 let candidates=detailId?[get(detailId)]:chosen.size?picked():searchRows().filter(r=>r.status==='pending');
 const clean=/(入力漏れ|記入漏れ|不備|空欄|問題)(が|の)?(ない|なし|無し)/.test(q);
 if(clean)candidates=candidates.filter(r=>!missing(r).length);
 else if(/入力漏れ|記入漏れ|不備|空欄/.test(q))candidates=candidates.filter(r=>missing(r).length);
 const whom=clients.find(n=>q.includes(n.split(' ')[0]));if(whom)candidates=candidates.filter(r=>r.client===whom);
 return candidates;
}
function answer(raw){
 const q=normalize(raw),type=intent(q),specified=q.match(/(\d+)件/);
 const isDetail=view==='detail',isWork=view==='work';
 if(type==='resetDemo')return resetDialog();
 if(type==='cancel'){if(proposal)endProposal('案を破棄しました。');following='';stopTour();say('操作を中止しました。記録は変更していません。');return}
 if(proposal){
   if(/確認|実行|決定|進め|はい|お願い|確定/.test(q))return reviewProposal();
   say('確認中の案があります。対象を変更する場合は、先にこの案を破棄してください。',cta('reviewProposal','案を確認する')+cta('discard','破棄する','',false));return;
 }
 if(type==='guide'||specialGuide(q))return guideAnswer(q);
 if(type==='help')return say('表示中の記録を絞り込んだり、操作する場所を画面上で案内したりできます。こんな言葉で試してください。',cmd('今月の未承認を見せて')+cmd('先月の入力漏れを確認')+cmd('休憩を入れ忘れた')+cmd('承認方法を教えて'));
 if(type==='explain')return say(/差戻|承認/.test(q)?'「承認待ち」は提出後に確認を待っている記録です。「差戻し」は内容の修正を担当者に依頼した記録です。':'このデモではサービス内容・利用者の様子・終了時刻に空欄があると入力漏れとして表示します。');
 if(isWork&&/提出|確認して/.test(q)&&timeEntry.split&&!attendance
  &&(/勤務|勤怠|休憩|訂正|実働/.test(q)||/^(この)?(訂正|申請|内容)?を?(提出|確認)(して|する|したい)?$/.test(q)))return workConfirm();
 if(type==='work'){
  const span=parseSpan(q);
  if(!isWork)go('work',true);
  if(span&&!attendance){if(!workMinutes({from:span[0],to:span[1]})){say('9時から18時の勤務時間内で、休憩の開始と終了を指定してください。');return} timeEntry={...timeEntry,from:span[0],to:span[1],split:false};paint()}
  return giveBreak();
 }
 if(type==='export'||type==='office'||type==='shift'||type==='create'){go(type==='create'?'new':type,true);return say((type==='export'?'帳票・出力':type==='office'?'内勤を記録':type==='shift'?'自分のシフト':'記録を作成')+'を開きました。',cta('manual','手順を読む','',false))}
 if(type==='return'||type==='approve'){
  if(!activeList()&&!isDetail||exportMode)return say('提供記録一覧で対象を選んでから操作してください。',cta('ask','承認待ちを表示','未承認の記録を見せて'));
  const period=requestedPeriod(q);
  if(period){
   const selection=isDetail?[get(detailId)]:picked();
   if(selection.some(r=>!r||r.date<period.start||r.date>period.end))return say('指定期間と選択中の記録の日時が異なります。対象を選び直してください。');
   if(!isDetail&&!chosen.size)showList({...period,status:'pending'});
  }
  const rows=targetsFor(q);
  if(specified&&+specified[1]!==rows.length)return say('今の対象は'+rows.length+'件です。指定された件数と異なるため、一覧で対象を選び直してください。');
  if(!rows.length)return say('対象の承認待ち記録がありません。');
  if(rows.length>1&&!chosen.size&&!filters.gaps&&!filters.clean&&!/すべて|全件|まとめ|一括|全部|この\d+件|漏れ|不備/.test(q)){
   following=type;return say('どの記録を'+(type==='return'?'差し戻し':'承認し')+'ますか？ 一覧で行を選ぶか、条件で絞り込めます。',cmd('入力漏れだけ表示')+cmd('入力漏れがないものだけ'));
  }
  return draftAction(type,rows);
 }
 if(type==='detail'){
  const list=chosen.size?picked():searchRows(),k=+(q.match(/(\d+)(件目|番)/)?.[1]||1)-1;
  const client=clients.find(n=>q.includes(n.split(' ')[0]));
  const r=(client?list.filter(r=>r.client===client):list)[k];if(!r)return say('その記録は現在の一覧にありません。');
  showRecord(r.id);return detailAnswer(r);
 }
 if(type==='select'||type==='deselect'){
  if(!activeList())return say('提供記録一覧で操作できます。');
  chosen=new Set(type==='select'?searchRows().map(r=>r.id):[]);updateSelection();
  return say(chosen.size?chosen.size+'件を選択しました。':'選択を解除しました。');
 }
 if(type==='issues'&&activeList()&&chosen.size&&/選択|この[0-9]+件/.test(q)){const hits=picked().filter(r=>missing(r).length);return say(hits.length?'選択した'+chosen.size+'件のうち、'+hits.length+'件に入力漏れがあります。':'選択した記録には入力漏れはありません。',hits.map(r=>B('detail',r.client+' 様　'+missing(r).join('・')+'が未入力','recordLink',r.id)).join(''))}
 if(isDetail&&type==='issues'&&!/一覧|今月|先月/.test(q))return detailAnswer(get(detailId));
 if(type==='other'){
  if(following&&/それ|はい|お願い/.test(q)){let a=following;following='';return answer(a==='approve'?'まとめて承認':'まとめて差戻し')}
  return say('このデモでは提供記録の確認・承認・差戻し、勤務の休憩訂正を試せます。操作したい内容を選んでください。',cmd('入力漏れを確認')+cmd('承認の手順を教えて')+cmd('勤務を訂正したい'));
 }
 if(type==='reset'){showList({end:''});return say('前回の絞り込みを解除しました。開始日は今月の初日です。',cmd('先月の記録を表示'))}
 if(type==='summary'&&isDetail&&/戻/.test(q)){backlist();return say('元の絞り込みで一覧に戻りました。')}
 const last=/先月|前の月|11月/.test(q),next=/今月|12月/.test(q);
 const f=last?defaultFilter(11):next?defaultFilter():{...filters};
 f.only=false;f.status='';f.gaps=false;f.clean=false;
 Object.assign(f,requestedPeriod(q)||{});
 if(/全員|全件|全体/.test(q)){f.client='';f.helper='';f.ai=false}
 const who=clients.find(n=>q.includes(n.split(' ')[0])),worker=helpers.find(n=>q.includes(n.split(' ')[0]));
 if(who)f.client=who;if(worker)f.helper=worker;
 if(type==='issues'||type==='clean'||type==='pending'){f.status='pending';f.gaps=type==='issues';f.clean=type==='clean'}
 if(type==='approved'||type==='draft')f.status=type;
 if(type==='returned')f.status='remanded';
 if(q.includes('差戻')&&q.includes('未承認')){f.only=true;f.status=''}
 showList(f,f.only?'pending':!f.status&&scopeTitle(f)==='12月'?'month':'all');
 const rows=searchRows();
 if(type==='summary'||type==='approved'||type==='returned'||type==='draft')return monthSummary();
 return listAnswer(rows,rows.length?(type==='issues'?'入力漏れがある承認待ちの記録':type==='clean'?'未入力項目がない承認待ちの記録':'承認待ちの記録')+rows.length+'件に絞り込みました。':'この条件に該当する記録はありません。');
}
function ask(s){
 s=s.trim();if(!s||busy)return;
 stopTour();showTab('chat');bubble(s,true);busy=true;$('#send').disabled=true;
 const token=++progressId;const el=bubble('<span class="thinking">確認中…</span>');
 setTimeout(()=>{if(token!==progressId)return;el.remove();busy=false;$('#send').disabled=false;answer(s);quick();chatBottom()},280);
}

