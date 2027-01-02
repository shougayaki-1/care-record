'use strict';
const clients=['山田 花子','鈴木 一郎','田中 和子','佐藤 健一','小林 幸子','高橋 正男','吉田 美代子','中村 清'];
const helpers=['伊藤 美咲','加藤 直子','渡辺 沙織','松本 翼'];
const labels={pending:'承認待ち',approved:'承認済',remanded:'差戻し',draft:'下書き'};
const service=['身体介護','生活援助','通院等介助'];
const missingLabels=['サービス内容','利用者の様子','終了時刻'];
const notes=['食事の準備と片付けを支援しました。','居室の掃除と洗濯を行いました。','移動の付き添いを行いました。'];
const reasonSet=['実施したサービスの内容を追記してください。','訪問時の利用者の様子を追記してください。','サービスの終了時刻を確認して入力してください。'];
function fixtures(){
 const list=[];
 for(const m of [12,11]){
   for(let n=0;n<(m===12?24:14);n++){
     const id=list.length+1,base=(m===12?29:30)-Math.floor(n/3)*(m===12?4:6),hour=[16,13,9][n%3],minute=n%3===1?'30':'00';
     const k=[0,3,5].indexOf(n),type=n%3;
     const status=[0,2,3,5,7,10,13,15,20].includes(n)?'pending':[4,11,19].includes(n)?'remanded':'approved';
     list.push({id,date:'2026-'+m+'-'+pad(base),from:pad(hour)+':'+minute,to:k===2?'':pad(hour+1)+':'+minute,
       client:clients[n%8],helper:helpers[(3*n+1)%4],kind:service[type],text:k===0?'':notes[type],state:k===1?'':'普段と変わらずお過ごしでした。',status,version:1,reason:status==='remanded'?'実績の時刻をご確認ください。':''});
   }
 }
 return list;
}
const missing=r=>[r.text.trim(),r.state.trim(),r.to].flatMap((x,i)=>x?[]:[missingLabels[i]]);
const defaultFilter=(m=12)=>({start:'2026-'+m+'-01',end:'2026-'+m+(m===12?'-31':'-30'),client:'',helper:'',status:'',only:false,gaps:false});
let records,filters,chosen,view,detailId,pg,ascending,proposal,timeEntry,offices,changes,tour,exportMode,attendance;
const perPage=8;
const get=id=>records.find(r=>r.id===Number(id));
const picked=()=>[...chosen].map(get).filter(Boolean);
function init(){
 records=fixtures();filters=defaultFilter();chosen=new Set();view='month';detailId=null;pg=0;ascending=false;proposal=null;
 changes=[];offices=[];tour=null;timeEntry={from:'12:00',to:'13:00',reason:'昼休みの入力を忘れたため'};attendance=null;
 exportMode=false;
}
function searchRows(f=filters){
 return records.filter(r=>(!f.start||r.date>=f.start)&&(!f.end||r.date<=f.end)&&(!f.client||f.client===r.client)&&(!f.helper||r.helper===f.helper)
  &&(!f.status||r.status===f.status)&&(!f.only||['pending','remanded'].includes(r.status))&&(!f.gaps||missing(r).length)&&(!f.clean||!missing(r).length)&&(!f.ai||[1,3,6,13,15,21,26].includes(r.id)))
 .sort((a,b)=>((a.date+a.from).localeCompare(b.date+b.from)||a.id-b.id)*(ascending?1:-1));
}
function counts(rows){return Object.fromEntries(Object.keys(labels).map(s=>[s,rows.filter(r=>r.status===s).length]))}
const toMinutes=v=>{if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(v))return NaN;const [h,m]=v.split(':').map(Number);return 60*h+m};
const duration=x=>Math.floor(x/60)+'時間'+(x%60?x%60+'分':'');
function workMinutes(t){const a=toMinutes(t.from),b=toMinutes(t.to);return a>540&&b<1080&&b>a?540-b+a:0}
const day='2026-12-18';
const today='2026-12-29';
function scopeTitle(f){
 if(f.start==='2026-12-01'&&f.end==='2026-12-31')return '12月';
 if(f.start==='2026-11-01'&&f.end==='2026-11-30')return '11月';
 if(f.start===f.end&&f.start)return fmt(f.start);
 return '指定期間';
}
// In-memory tools. Every write proposal pins its targets. Only a confirmation in the app commits it.
function prepare(kind,rows){
 const valid=rows.filter(r=>r.status==='pending');
 if(!valid.length)return '承認待ちの記録を選んでください。';
 if(valid.length!==rows.length)return '承認待ち以外の記録が含まれます。対象を選び直してください。';
 if(rows.length>20)return '一度に確認できるのは20件までです。';
 if(kind==='approve'&&valid.some(r=>missing(r).length))return '入力漏れがあります。詳細で補うか、担当者への差戻しを選んでください。';
 proposal={kind,entries:valid.map(r=>({id:r.id,version:r.version,reason:kind==='return'?missing(r).map(m=>reasonSet[missingLabels.indexOf(m)]).join('')||'記録内容の確認をお願いします。':''}))};
 return '';
}
function commit(){
 if(!proposal)return false;
 const {kind,entries}=proposal;
 if(entries.some(e=>get(e.id)?.version!==e.version||get(e.id)?.status!=='pending'||(kind==='return'&&!e.reason.trim())))return false;
 for(const item of entries){
   const r=get(item.id);r.status=kind==='return'?'remanded':'approved';r.reason=item.reason.trim();r.version++;
 }
 changes.unshift({name:entries.length+'件を'+(kind==='return'?'差戻し':'承認'),ids:entries.map(x=>x.id)});
 proposal=null;chosen.clear();return true;
}
function normalize(s){
 return s.normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g,c=>String.fromCharCode(c.charCodeAt(0)-96)).replace(/[\s、。！？!?「」]/g,'').replace(/さしもど|差し戻|差戻/g,'差戻').replace(/きゅうけい/g,'休憩').replace(/しょうにん/g,'承認').replace(/もれ/g,'漏れ').replace(/一件/g,'1件').replace(/三件/g,'3件');
}
// Character n-grams support short Japanese questions without sending text to a remote service.
const examples={
 issues:'入力漏れを確認|抜けがあるものだけ|不備はある|書き忘れ|不足項目のチェック|問題のある記録|入力されていない|ミスを探して|空欄をチェック|不完全な記録|記入漏れを教えて|足りない項目',
 pending:'まだ承認してない|未承認だけ表示|承認待ちを確認したい|承認が必要なもの|確認待ちを見たい|未処理のものを探す',
 summary:'今月の状況を教えて|月の記録を集計|何件ある|全体をまとめて|月次サマリー|全件表示|一覧に戻る|今の状況|何が残ってる|提供記録を表示',
 return:'まとめて差し戻す|本人に修正を頼みたい|担当者に返したい|書き直しを依頼|差戻し案を作成|やり直してもらう|担当者に修正をお願いしたい',
 approve:'一括で承認する|この記録を承認したい|まとめて承認して|選択した分を承認|承認案を作って',
 work:'休憩を入れ忘れた|昼休みを追加して|勤務時間を訂正したい|勤怠を修正|休憩の入力|勤務の訂正を手伝って',
 guide:'操作方法を教えて|使い方|マニュアル|どうすればいい|ボタンはどこ|やり方を教えて|案内して',
 detail:'記録の詳細を開く|中身を見せて|詳細を確認|この人の記録を表示|1件目を開く',
 clean:'不備のない記録|入力漏れがないもの|問題ないものだけ|入力済みだけ|承認できる記録',
 reset:'絞り込みを解除|検索条件をリセット|フィルターを消す|全ての記録を見せて',
};
function vec(s){const m=new Map();for(const len of [1,2,3])for(let i=0;i<=s.length-len;i++){const key=s.slice(i,i+len);m.set(key,len===1?.35:len===2?1:1.2)}return m}
function norm(v){return Math.sqrt([...v.values()].reduce((a,x)=>a+x*x,0))||1}
const samples=Object.entries(examples).flatMap(([intent,s])=>s.split('|').map(t=>{const v=vec(normalize(t));return {intent,v,n:norm(v)}}));
function nearest(s){
 const v=vec(s);let max=.32,best='other';const n=norm(v);
 for(const item of samples){
   let product=0;for(const [k,x] of item.v)product+=(v.get(k)||0)*x;
   const score=product/(n*item.n);if(score>max){max=score;best=item.intent}
 }
 return best;
}
function intent(q){
 const t=normalize(q);
 if(/きゃんせる|やめて|中止|取りやめ|しないで|しない$|しなくて|不要|戻さない/.test(t))return 'cancel';
 if(/初期化|最初からやり直す|でもをりせっと/.test(t))return 'resetDemo';
 if(/絞り込み.*(解除|戻|りせっと)|ふぃるた.*(消|解除|りせっと)|りせっと|条件を外/.test(t))return 'reset';
 if(/違い|とは$|どういう意味|って何/.test(t))return 'explain';
 if(/がいど|案内|操作方法|手順|やり方|どうや|使い方|どこ|まにゅある|どうすれば|したらいい|方法|できない/.test(t))return 'guide';
 if(/休憩|昼休|勤怠|勤務の訂正|勤務時間|働いた|実働|休み時間/.test(t)||view==='work'&&/\d+[:時]|分|訂正|時間/.test(t))return 'work';
 if(/未承認.*差戻し|差戻し.*未承認/.test(t)&&!/差戻し(たい|て)|差戻す/.test(t))return 'summary';
 if(/差戻し(済|た(?!い)|中|にな|され|の記録|が何|分|だけ|一覧|を見|を表示|を確認)|差戻した(?!い)|差戻された|^差戻し$/.test(t))return 'returned';
 if(/差戻|修正を?(依頼|頼|お願)|書き直|担当.*返|戻して|返して/.test(t))return 'return';
 if(/承認済|承認した記録|承認された/.test(t)&&!/未承認/.test(t))return 'approved';
 if(/不備(が|の)?(ない|無し)|問題(が|の)?ない|漏れ(が|の)?(ない|なし)|不備なし|入力済み|承認(できる|可能)|記入済み/.test(t)&&!/承認(して|する|したい)/.test(t))return 'clean';
 if(/まだ承認して(い)?な|承認して(い)?ない/.test(t))return 'pending';
 if(/承認(したい|して|する|お願い|案|しよう)|一括承認|を承認$|まとめて承認|^承認$/.test(t))return 'approve';
 if(/漏れ|不備|抜け|記入忘れ|未入力|空欄|不足|欠け|抜け|確認が必要|問題|足りな|記載忘れ|おかし|抜け|みす|誤り|品質/.test(t))return 'issues';
 if(/詳細|\d+(件目|番目|番)|中身|これを開|先頭|最初の|一つ目/.test(t))return 'detail';
 if(/選択解除|選択を外/.test(t))return 'deselect';
 if(/選択|ちぇっくを入/.test(t))return 'select';
 if(/未承認|承認待ち|未処理|まだ承認/.test(t))return 'pending';
 if(/下書/.test(t))return 'draft';
 if(/帳票|pdf|印刷|出力/.test(t))return 'export';
 if(/自分のしふと|しふと|予定/.test(t))return 'shift';
 if(/内勤|研修|会議/.test(t))return 'office';
 if(/記録(を|の)?(作成|新規|書き|作り)/.test(t))return 'create';
 if(/何ができ|こんにちは|へるぷ|できること|おすすめ|手伝/.test(t))return 'help';
 if(/今月|先月|今日|昨日|1[12]\/\d+|\d+月|集計|全体|一覧|状況|さまり|全件|何件|まとめ|件数|戻る|全て|全員|見せて/.test(t)||[...clients,...helpers].some(n=>t.includes(n.split(' ')[0])))return 'summary';
 return nearest(t);
}
function parseSpan(q){
 const x=normalize(q).replace(/([0-9]+)時半/g,'$1時30分');
 const times=[...x.matchAll(/(\d{1,2})(?:[:時](\d{1,2})?分?)/g)].map(m=>pad(m[1])+':'+pad(m[2]||0));
 if(times.length>=2)return times.slice(0,2);
 const min=x.replace(/\d{1,2}時\d{1,2}分/g,'').match(/(\d{1,3})分/);
 if(min||/1時間|一時間|半時間/.test(x)){
 const d=min?+min[1]:/半時間/.test(x)?30:60;const a=times[0]||'12:00',end=toMinutes(a)+d;
 if(Number.isFinite(end))return [a,pad(Math.floor(end/60))+':'+pad(end%60)];
 }
 return null;
}
init();
