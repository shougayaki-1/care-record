import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const load = name => readFileSync(new URL('../guide/' + name + '.js', import.meta.url), 'utf8');
const source=['guides','screens','app'].map(load);
const ctx={};
vm.runInNewContext(source[0]+source[1]+source[2].split('const page=')[0]+source[2].slice(source[2].indexOf('const fold='),source[2].indexOf('const query='))+';Object.assign(this,{catalog,practice,screen,rank,inputError,finished})',ctx);
const {catalog,practice,screen,rank,inputError,finished}=ctx;
let n=0;
for (const g of catalog){
 assert(finished[g.id]);for (const rel of g.related)assert(catalog.some(x=>x.id===rel));
 for(const step of g.steps){
  const s=screen(step.view);assert(s.content.includes('target '),step.view);
  assert(!s.content.includes('undefined'),step.view);assert.equal((s.content.match(/class="mb target/g)||[]).length,1);n++;
 }
}
assert.equal(n,60);
assert.equal(new Set(catalog.map(g=>g.id)).size,18);
assert.equal(load('guides'),readFileSync(new URL('../assistant/guides.js',import.meta.url),'utf8'));
console.log(catalog.length,'guides,',n,'steps');
practice.from='12:30';practice.until='12:15';assert(inputError('breakDialog'));
practice.until='13:15';assert(!inputError('breakDialog'));assert(screen('breakConfirm').content.includes('8時間15分'));assert(inputError('breakConfirm'));practice.checked=true;assert(!inputError('breakConfirm'));
assert.equal(rank('').length,18);assert.equal(rank('','スタッフ').length,13);
assert.equal(rank('','管理者').length,4);
assert.equal(rank('','審査担当').length,1);
for(const [q,id,index=0] of [['訂正理由','break',2],['休憩区間を追加','first',1],['先月の記録が出ない','past'],['一括承認','approve'],['有給の残り','leave'],['PDF','pdf'],['打刻ミス','correct'],['内勤を記録','office'],['きゅうけい','break'],['実働が合わない','actual']]){
 const [r]=rank(q);assert.equal(r.g.id,id,q);if(index)assert.equal(r.index,index,q);
}
console.log('OK');
assert.equal(rank('先月の記録が出ない').length,1);
assert.equal(rank('該当なしzzzzzzz').length,0);
assert(rank('マイ勤怠').length>=4);
assert.equal(rank('有給の残り')[0].faq,0);
assert.equal(rank('途中に休憩を入れるが表示されない')[0].faq,0);
for(const g of catalog)assert.equal(rank(g.title)[0].g.id,g.id,g.title);
console.log('Search and content checks passed.');
