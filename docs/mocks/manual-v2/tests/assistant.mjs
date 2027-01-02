import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const load = name => readFileSync(new URL('../assistant/' + name + '.js', import.meta.url), 'utf8');
const data=['icons','guides','model','ui','chat','app'].map(load);
new vm.Script(data.join('\n'));
const check=vm.runInNewContext(data.slice(0,3).join('\n')+';({intent,searchRows,counts,parseSpan,defaultFilter,workMinutes,init,missing,prepare,commit,normalize})');
const {intent,searchRows,counts,parseSpan,defaultFilter,workMinutes,init,missing,prepare,commit}=check;

const rows=searchRows(),count=f=>searchRows({...defaultFilter(),...f}).length;
const all=()=>rows.map(r=>r.status).join(',');
assert.equal(rows.length,24);
assert.equal(count({status:'pending'}),9);
assert.equal(count({status:'pending',gaps:true}),3);
assert.equal(count({status:'pending',clean:true}),6);
assert.equal(searchRows(defaultFilter(11)).length,14);
assert.equal(count({only:true}),12);
assert.equal(count({status:'approved'}),12);
assert.equal(count({ai:true}),6);
const intents={
 pending:['今月の未承認の記録を確認したい','今月の未承認の記録を確認して','未承認だけ表示','まだ承認してない','承認待ちを表示'],
 issues:['その中で入力漏れがあるものを教えて','入力漏れのある記録を確認して','入力漏れを探して','未入力の記録を表示','選択分の入力漏れは？'],
 return:['この3件を差し戻したい','12月29日の未承認をまとめて差し戻したい','先月の未承認をまとめて差し戻したい','まだ承認していない記録をまとめて差し戻したい','この3件の差戻し案を作って','まとめて差し戻す','選択した2件を差し戻す','差し戻し案を作成して'],
 returned:['差戻し済みを表示','差し戻した記録を見たい'],
 summary:['今月の状況を確認','今月の記録','何件ある？','前の月を見せて','12/29の記録','未承認と差戻しだけ表示'],
 guide:['承認の手順を教えて','勤務の訂正方法','研修時間の登録方法'],
 work:['休憩を入れ忘れた','12時から45分休憩','休憩を12時から13時まで入れた','休憩を12時半から45分'],
 approve:['この6件の承認案を作って','この記録を承認したい','不備のない記録を承認して','選択分を承認したい'],
 clean:['記入漏れのないもの','承認できる記録だけ表示'],
 detail:['1件目の詳細'],cancel:['キャンセル','承認しないで'],deselect:['選択解除']
};
for(const [action,phrases] of Object.entries(intents))for(const p of phrases)assert.equal(intent(p),action,p);
assert.equal(parseSpan('12時から45分の休憩を入れたい').join('-'),'12:00-12:45');
assert.equal(parseSpan('１２時半から４５分').join('-'),'12:30-13:15');
assert.equal(parseSpan('休憩を12時から13時まで入れた').join('-'),'12:00-13:00');
assert.equal(workMinutes({from:'12:00',to:'12:45'}),495);
assert.equal(workMinutes({from:'12:00',to:'11:45'}),0);
assert.equal(workMinutes({from:'09:00',to:'09:45'}),0);
const gaps=rows.filter(r=>missing(r).length),before=all();
assert.ok(prepare('approve',gaps));
assert.ok(prepare('return',rows));
assert.equal(prepare('return',gaps),'');
assert.equal(before,all());
gaps[1].version++;
assert.equal(commit(),false);
assert.equal(before,all());
assert.equal(prepare('return',gaps),'');
assert.equal(commit(),true);
assert.equal(commit(),false);
assert.equal(count({status:'pending'}),6);
assert.equal(count({status:'remanded'}),6);
assert.equal(new Set(gaps.map(r=>r.reason)).size,3);
assert.equal(prepare('approve',rows.filter(r=>r.status==='pending')),'');
assert.equal(commit(),true);
assert.equal(count({status:'approved'}),18);
init();
assert.equal(count({status:'pending'}),9);
console.log('Passed',Object.values(intents).flat().length,'queries plus month, selection, approval, remand, version, break and reset tests.');
