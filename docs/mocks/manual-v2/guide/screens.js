'use strict';
const esc = x=>String(x).replace(/[&<>"']/g,k=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[k]));
const newPractice=()=>({from:'12:00',until:'13:00',checked:false,reason:'昼休みの入力を忘れたため',withdraw:'訂正する勤務日を間違えたため',review:'休憩の開始時刻をもう一度確認してください。'});
let practice=newPractice();
function minutes(v){let [h,m]=v.split(':').map(Number);return h*60+m}
function duration(x){return Math.floor(x/60)+'時間'+(x%60?x%60+'分':'')}
const workDay='2026-12-18', dayText='勤務日（日本時間）：'+workDay;
function inputError(view){
 if(view==='breakDialog' && !(minutes(practice.from)>540 && minutes(practice.until)<1080 && minutes(practice.from)<minutes(practice.until)))return '9時より後、18時より前の範囲で、休憩の終了を開始より後にしてください。';
 const key=({breakReason:'reason',withdrawReason:'withdraw',reviewReason:'review'})[view];
 if(key && (!practice[key].trim() || [...practice[key].trim()].length>500))return '理由を1〜500文字で入力してください。';
 if(['breakConfirm','firstConfirm'].includes(view) && !practice.checked)return '勤務と休憩を確認して、チェックを入れてください。';
 return '';
}
function screen(v){
 const p=practice;
 const btn=(label,kind='')=>`<span class="mb ${kind}">${label}</span>`;
 const action=(label,tip,style='')=>`<div class="hotrow"><button class="mb target ${style}" data-do="next" ${label.includes('<svg')&&!label.replace(/<svg[\s\S]*<\/svg>/,'').trim()||style==='selectTarget'?'aria-label="'+tip+'"':''}>${label}</button><button class="callout" data-do="next">${icon('pointer',18)}${tip}</button></div>`;
 const read=(copy,tip='ここを確認')=>action(copy,tip,'read');
 const box=(s,kind='')=>'<div class="box '+kind+'">'+s+'</div>';
 const line=(...s)=>'<div class="line">'+s.join('')+'</div>';
 const note=s=>'<p class="note">'+s+'</p>';
 const quiet=s=>'<p class="quiet">'+s+'</p>';
 const field=(label,value,type='')=>`<div class="field"><span>${label}</span><div>${value} ${type?icon(type,17):''}</div></div>`;
 const pair=(...s)=>'<div class="pair">'+s.join('')+'</div>';
 const stamp=s=>'<span class="tag">'+s+'</span>';
 const check=(on=false)=>'<span class="checkmark '+(on?'on':'')+'">'+(on?icon('check',15):'')+'</span>';
 const reason=(key,label)=>`<label class="field"><span>${label} *</span><input data-input="${key}" maxlength="500" value="${esc(p[key])}" autocomplete="off"></label>`;
 const time=(key,label)=>`<label class="field"><span>${label} *</span><input type="time" data-input="${key}" required value="${esc(p[key])}"></label>`;
 const approvalCheck='<label class="confirmCheck"><input data-input="checked" type="checkbox" '+(p.checked?'checked':'')+'>この日の勤務と休憩をすべて入力しました</label>';
 const mini=(n,t,a,b)=>`<div class="interval"><strong>${n}：${t}</strong><span>${a} 〜 ${b}</span></div>`;
 const ranges=(a,b,n=3)=>box(mini(1,'勤務','09:00',a)+(n>1?mini(2,'休憩',a,b):'')+(n>2?mini(3,'勤務',b,'18:00'):''));
 const meta=(t='2026年12月')=>line(btn('前の月','text'),'<b>'+t+'</b>',btn('次の月','text'),btn('今月','text'));
 const date=field('勤務日（日本時間） *','2026/12/18','calendar');
 const work=box('<b>1：勤務</b>'+pair(field('1：勤務の開始 *','09:00','clock'),field('1：勤務の終了 *','18:00','clock'))+line(check(),'終了は24:00（翌日の0:00）')+action('途中に休憩を入れる','ここを押す'));
 const my='マイ勤怠';
 const detail='自分の勤務を訂正';
 const visit=box('<b>実績サービス種別</b>'+field('実績サービス種別','身体介護','down')+field('担当スタッフ *','佐藤 はるか','user')+pair(field('開始日時','12/18 09:00','clock'),field('終了日時','12/18 10:00','clock')));
 const shiftItem=(who,span,state)=>box(line('<div class="grow"><small>12月18日（金）</small><br><b>'+who+' 様</b><br>'+span+'</div>',stamp(state)));
 const table=(status='承認待ち',count=0,past=false)=>'<div class="table">'+line('<b>ステータス</b>','<b>日時</b>','<b>利用者</b>')+['山田 花子','高橋 太郎'].map((name,i)=>line(check(i<count),stamp(status),'<span>'+(past?'11':'12')+'/'+(18-i)+'</span>',name)).join('')+'</div>';
 const reportHead=(past=false)=>pair(field('開始日',past?'2026/11/01':'2026/12/01','calendar'),field('終了日',past?'2026/11/30':'2026/12/31','calendar'));
 const filterPair=(status='全て',client='全員')=>pair(field('利用者',client,'down'),field('ステータス',status,'down'));
 const heading='未承認・差戻し';

 const make=(title,content,modal=false)=>({title,content,modal});
 const pending=box('<b>訂正の承認待ち</b><br>直近承認版の実働：9時間<br>訂正後の実働（未承認）：8時間');
 switch(v){
 case 'breakStart':return make(detail,quiet(dayText)+work+line(btn('勤務区間を追加'),btn('休憩区間を追加')));
 case 'breakDialog':return make('勤務の途中に休憩を入れる',workDay+' の勤務（日本時間）09:00 〜 18:00'+quiet('実際に休憩した時刻を入力してください。勤務の開始と終了は変わりません。')+pair(time('from','休憩の開始'),time('until','休憩の終了'))+action('勤務を前後に分ける','区間を分ける','primary')+'<button class="cancel" data-do="back">キャンセル</button>',true);
 case 'breakReason':return make(detail,ranges(p.from,p.until)+reason('reason','訂正理由')+action('入力内容を確認','実働を見比べる','primary'));
 case 'firstConfirm':
 case 'breakConfirm':{
 const correct=v==='breakConfirm';const from=correct?p.from:'12:00',until=correct?p.until:'13:00';
 return make(correct?'この訂正を未承認として提出しますか？':'未承認として提出しますか？','<div>'+(correct?'直近承認版の実働：9時間<br>':'')+'今回入力した実働（提出前）：<b>'+duration(540-minutes(until)+minutes(from))+'</b></div>'+ranges(from,until)+(correct?quiet('訂正理由：'+esc(p.reason)):'')+approvalCheck+action('未承認として提出','提出を試す','primary')+'<button class="cancel" data-do="back">入力に戻る</button>',true);
 }
 case 'correctHome':return make('勤怠V2',line(btn('すべて'),btn('本人の勤怠','primary'))+'<b>本人の勤怠</b>'+box('自分の勤務入力<br>'+btn('自分の勤務入力を開く','primary'))+box('自分の勤怠の訂正'+action('自分の勤怠の訂正を確認','訂正はこちら','primary')));
 case 'correctDay':case 'correctOpen':return make('自分の勤務の訂正',quiet('過去に提出した勤務を対象にします。初回勤務の提出とは別の専用権限が必要です。')+box(date+(v==='correctDay'?action('対象日の訂正を確認','日付を照合','primary'):btn('対象日の訂正を確認','primary')))+(v==='correctOpen'?action(workDay+' の勤務の訂正を開く','この日を開く','primary'):''));
 case 'correctResult':return make(detail,quiet(dayText)+box('承認済み<br>直近承認版の実働：9時間')+read('1：勤務　09:00 〜 18:00','この区間を訂正')+field('訂正理由 *',''));
 case 'firstDay':return make('自分の勤務入力',quiet('入力または提出状況を確認する勤務日を選びます。')+date+action('勤務日を開く','初回入力へ','primary'));
 case 'firstAM':case 'firstNoon':case 'firstPM':return make('自分の勤務を手入力',quiet(dayText)+ranges('12:00','13:00',v==='firstAM'?1:v==='firstNoon'?2:3)+(v==='firstPM'?action('入力内容を確認','確認画面へ','primary'):v==='firstAM'?btn('勤務区間を追加')+action('休憩区間を追加','休憩を追加'):action('勤務区間を追加','午後の勤務を追加')+btn('休憩区間を追加')));
 case 'withdrawStart':return make(detail,quiet(dayText)+pending+action('取下げを確認','申請を選ぶ')+btn('現在の訂正状況を確認'));
 case 'withdrawReason':return make(detail,quiet(dayText)+reason('withdraw','取下げ理由')+action('この訂正申請を取り下げる','取下げを試す','primary'));
 case 'withdrawEnd':return make(detail,quiet(dayText)+note('訂正申請を取り下げました。以前の承認は変更していません。')+action('現在の訂正状況を確認','最新の状態へ'));
 case 'reviewDay':case 'reviewReason':case 'reviewRead':return make('勤務の訂正を審査',quiet(dayText)+'職員：佐藤 はるか'+(v==='reviewDay'?pending+ranges('12:00','13:00')+action('差し戻しを確認','差し戻す場合'):v==='reviewReason'?reason('review','差し戻し理由')+action('この訂正版を差し戻す','差戻しを試す','primary'):note('訂正を差し戻しました。本人は内容を見直して再提出できます。')+action('現在の訂正状況を確認','最新の状態へ')));
 case 'myPrevious':return make(my,quiet('自分の勤務予定と申請状況を確認できます。')+action('前の月','11月に切り替え','text')+line('<b>2026年12月</b>',btn('次の月','text'),btn('今月','text'))+box('<b>この月の確認</b>'+quiet('2026年12月の確認画面を開きます。')));
 case 'myActual':case 'myHoliday':case 'myPlan':case 'myClose':case 'myLeave':{
 const month=v==='myClose'?'2026年11月':'2026年12月';
 return make(my,meta(month)+box('<b>この月の確認</b>'+quiet(month+'の確認画面を開きます。')+Object.entries({myActual:'確認済み実働',myPlan:'確定済み勤務予定',myHoliday:'個人の休日暦',myClose:'月締めの状態'}).map(([key,x])=>key===v?action(x+'を開く','ここを押す'):btn(x+'を開く')).join(' '))+(v==='myLeave'?action('休暇申請の確認','申請の一覧へ'):''));
 }
 case 'actualList':return make('マイ勤怠・実働の確認',meta()+box('<b>月の実働</b><p>確認できた日だけの小計：96時間（12日）</p><p>承認待ちの提出時間：8時間（1日）</p><b>承認待ち（1日）</b>'+action('18日','この日の内訳へ')));
 case 'actualDay':return make('マイ勤怠・実働の確認',meta()+box('<b>2026-12-18 の内訳</b>'+read('承認待ち（本人の提出値）：8時間','小計には含まれません')+line(btn('前の日','text'),btn('次の日','text'))));
 case 'leaveFilter':case 'leaveDue':return make('自分の休暇申請',box('<b>休暇の残数・取得期限</b>'+quiet('未確認（台帳未接続）'))+'<b>対象月の休暇申請</b>'+meta()+(v==='leaveFilter'?line(btn('すべて 2件','primary'),btn('承認済み 1件'))+action('差戻し・要対応 1件','ここで絞り込む'):btn('差戻し・要対応 1件','primary')+read('申請対応期限：12月30日 17:00','手続きの期限')));
 case 'closeRead':return make('自分の月締めの状態',quiet('選んだ月について、勤怠の締め記録を確認します。')+box('<b>対象月：2026年11月</b>'+read('再締めを待っています','現在は解除中')+quiet('対象月の締めは解除されています。前回の締め記録は残っていますが、今の確定版ではありません。'))+btn('同じ月の実働を開く'));
 case 'holidayFilter':case 'holidayRead':return make('自分の休日暦',field('対象月（日本時間）','2026年12月','calendar')+btn('対象月を開く','primary')+'<b>2026-12 の休日区分（日本時間）</b>'+(v==='holidayFilter'?line(btn('全日（31日）'),btn('法定休日（4日）','text'))+action('振替・代休（2日）','表示を絞る'):quiet('振替・代休の2日を表示中')+read('12月18日　事前振替（原日）','元の休日')+quiet('12月21日　事前振替（変更先）')));
 case 'planPick':case 'planRead':return make('自分の確定済み勤務予定',field('対象月','2026年12月','calendar')+btn('対象月を開く','primary')+(v==='planPick'?box('最初の確定版から変更のある日（1日）'+action('18日・時間帯を変更','変更へ移動')):box('<b>最初の確定版からの変更（日本時間）</b>'+read('追加された時間帯　17:00 〜 18:00','追加分を確認')+quiet('予定から外れた時間帯　08:00 〜 09:00'))));
 case 'shiftList':return make('自分のシフト',action(icon('list',20),'リスト表示')+meta()+box('<div class="calendar">'+Array.from({length:21},(_,i)=>'<span class="'+([4,8,11,14,18].includes(i+1)?'visit':'')+'">'+(i+1)+'</span>').join('')+'</div>'));
 case 'shiftFind':return make('自分のシフト',meta()+box('<b>山田 花子 様</b>　'+stamp('承認待ち')+quiet('12月18日（金） 09:00 〜 10:00')+action(icon('file',20),'記録を確認'))+shiftItem('高橋 太郎','13:00 〜 14:00','未記録'));
 case 'shiftDetail':case 'pastResult':return make(v==='shiftDetail'?'シフト内の記録':'全件表示',quiet('検索結果: 1 件')+box(stamp('承認待ち')+'　<b>山田 花子 様</b>'+quiet((v==='shiftDetail'?'12':'11')+'月18日 09:00 〜 10:00')+action('詳細','記録の内容へ')));
 case 'recordStart':return make('記録を作成','<b>今日の自分のシフト</b>'+box(stamp('09:00 〜 10:00')+'　<b>山田 花子 様</b>'+action('記録作成','この訪問を選ぶ','primary'))+box(stamp('13:00 〜 14:00')+'　<b>高橋 太郎 様</b>'));
 case 'recordSend':case 'draftSave':return make('山田 花子 様',(v==='recordSend'?action(icon('send',17)+'送信','確認へ進む','primary'):action(icon('save',17)+'下書き','下書きに保存'))+visit);
 case 'recordConfirm':return make('送信の確認','記録を送信しますか？'+action('送信する','送信を試す','primary'),true);
 case 'draftFind':return make('記録を作成','<b>利用者を選択</b>'+box(line('<b class="grow">山田 花子 様</b>',btn('新規作成'))+box(stamp('下書き')+'　編集：今日 10:15'+action('再開する','続きを開く','text'))));
 case 'draftOpen':return make('記録を修正',line(btn('下書き'),btn('送信','primary'))+read('実績サービス種別　身体介護','保存した内容')+field('担当スタッフ *','佐藤 はるか')+pair(field('開始日時','12/18 09:00'),field('終了日時','12/18 10:00')));
 case 'officeStart':return make('内勤を記録',note('会議・研修・事務作業など、利用者に紐づかない勤務実績を登録します。')+action(icon('plus',18)+'内勤を記録','新しく登録','primary')+box('<b>自分の内勤履歴</b>'+quiet('この月の内勤実績はありません')));
 case 'officeType':return make('内勤を記録','<b>基本情報</b>'+field('担当スタッフ *','佐藤 はるか','down')+field('件名 *','新人研修')+field('種別','会議','down')+action('研修','種別を選ぶ'));
 case 'officeSave':return make('内勤を記録','<b>勤務日時・時間</b>'+pair(field('開始日時 *','12/18 14:00'),field('終了日時 *','12/18 15:00'))+field('内勤時間 *','1　時間')+field('メモ','研修に参加')+action(icon('save',18)+'保存','登録を試す','primary'));
 case 'pastReset':return make('全件表示',box('<b>絞り込み</b>'+filterPair('承認済','山田 花子')+reportHead()+action('絞り込みをリセット','前の条件を解除','text'))+quiet('該当する記録がありません'));
 case 'pastDates':return make('全件表示',box('<b>絞り込み</b>'+filterPair()+'<div class="dateFocus"><button data-do="next" class="dateTarget" aria-label="開始日と終了日を11月に設定">'+reportHead(false).replace('2026/12/31','年 / 月 / 日')+'</button>'+action('11月の例を入れる','期間を指定','text')+'</div>')+btn('検索','primary'));
 case 'pastSearch':case 'pdfSearch':return make(v==='pastSearch'?'全件表示':'帳票・出力',box('<b>絞り込み</b>'+filterPair(v==='pastSearch'?'全て':'承認済')+reportHead(v==='pastSearch')+(v==='pastSearch'?line('<span class="switch"></span>','未承認・差戻しのみ'):'')+action(icon('search',18)+'検索','この条件で探す','primary')));
 case 'approveSelect':case 'remandSelect':case 'pdfSelect':{
 const pdf=v==='pdfSelect',label=pdf?'承認済':'承認待ち';
 return make(pdf?'帳票・出力':heading,quiet(pdf?'検索結果: 2 件':'1 件選択中')+box(line(check(!pdf),stamp(label),'<b>山田 花子 様</b>','12/18'))+box(line(stamp(label),'<b>高橋 太郎 様</b>','12/17')+action(check(),'この行を選択','selectTarget')));
 }
 case 'approveBulk':case 'remandBulk':case 'pdfGo':{
 const pdf=v==='pdfGo';
 return make(pdf?'帳票・出力':heading,'<b>'+(pdf?'1':'2')+' 件選択中</b>'+action(pdf?'PDF':v==='approveBulk'?'一括承認':'一括差戻し',pdf?'出力件数を確認':'確認画面へ',v==='approveBulk'?'primary':'')+(pdf?box(line(check(true),stamp('承認済'),'高橋 太郎　12/17')):table("承認待ち",2)));
 }
 case 'approveConfirm':case 'remandConfirm':return make('確認',v==='approveConfirm'?'2件を一括承認しますか？'+action('承認する','承認を試す','primary'):'2件を一括で差戻ししますか？'+action('差し戻す','差戻しを試す','primary'),true);
 case 'pdfConfirm':return make('確認',read('1件のPDFを出力しますか？','件数を確認'),true);
 default:throw Error('Unknown screen: '+v);
 }
}
const finished={
 break:'訂正を未承認で提出しました。元の承認版は変わりません。',first:'未承認として提出しました。承認済みの勤怠と給与は変わりません。',
 correct:'訂正画面を開きました。休憩を追加する場合は、関連ガイドに進んでください。',withdraw:'取り下げた申請の状態を確認できました。',review:'差し戻された勤務は本人が見直して再提出できます。',
 actual:'承認待ちの日は、確認できた実働の小計に含まれません。',closure:'前回の締め記録と現在の状態を区別できました。',holiday:'振替・代休の原日と変更先を確認できました。',leave:'申請への対応期限を確認できました。',plan:'初回の確定版から変わった時間帯を確認できました。',
 record:'記録を送信しました。',shift:'シフトに紐づく提供記録を開きました。',draft:'下書きから記録の入力を再開できました。',office:'内勤実績を保存しました。',past:'先月の記録を開きました。',pdf:'出力する記録の件数を確認できました。',approve:'一括承認しました。',remand:'差し戻しました。'
};
