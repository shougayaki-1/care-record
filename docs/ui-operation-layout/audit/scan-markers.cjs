// Reproduce the finite static JSX candidate universe from an immutable Git tree.
// Usage: node scan-markers.cjs /path/to/care-record <commit> <output-dir>
async function main() {
const [cp, fs, crypto, path, { pathToFileURL }] = await Promise.all([
 import('node:child_process'), import('node:fs'), import('node:crypto'), import('node:path'), import('node:url'),
]);
const [repo,rev,out]=process.argv.slice(2); if(!repo||!rev||!out)throw Error('repo, commit and output directory required');
const { default: ts } = await import(pathToFileURL(path.resolve(repo,'node_modules/typescript/lib/typescript.js')).href);
const git=(...args)=>cp.execFileSync('git',['-C',repo,...args],{encoding:'utf8',maxBuffer:20*1024*1024});
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const head=git('rev-parse',rev).trim();
const tree=git('ls-tree','-r','-z',head).split('\0').filter(Boolean).map(s=>{const [a,p]=s.split('\t');const [mode,type,oid]=a.split(' ');return {p,mode,type,oid};});
const eligible=p=>/^src\/.*\.(tsx|jsx)$/.test(p)&&!/\.test\.|\.stories\.|^src\/test\//.test(p);
const files=tree.filter(t=>eligible(t.p));
const signal=/^(href|to|aria-label|title|label|placeholder|name|role|on[A-Z].*|action|actions|type|inputProps|slotProps|open|disabled)$/;
const markers=[]; const universe=[];
for(const f of files){
 const text=git('show',`${head}:${f.p}`); const sf=ts.createSourceFile(f.p,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let count=0;
 function visit(n){if(ts.isJsxOpeningElement(n)||ts.isJsxSelfClosingElement(n)){
  const tag=n.tagName.getText(sf);
  const attrs=n.attributes.properties.filter(p=>ts.isJsxAttribute(p)&&signal.test(p.name.getText(sf)));
  const names=attrs.map(p=>p.name.getText(sf));
  const candidate=names.some(x=>x==='href'||x==='to'||x==='action'||x==='actions'||x.startsWith('on'))||/Button|Input|Select|TextField|Checkbox|Switch|Radio|Autocomplete|Dialog|Modal|Popover|Menu|Tab|Field|Slider|Accordion|details|summary|form|button|input|textarea|select|a$|Link$/.test(tag);
  if(candidate){const start=n.getStart(sf),end=n.getEnd();const {line,character}=sf.getLineAndCharacterOfPosition(start);markers.push([f.p+':'+start+':'+end,f.p,line+1,character+1,start,end,tag,hash(text.slice(start,end))]);count++;}
 }
 ts.forEachChild(n,visit);}
 visit(sf);universe.push([f.p,f.oid,hash(text),count]);
}
fs.mkdirSync(out,{recursive:true});
const write=(name,header,values)=>fs.writeFileSync(path.join(out,name),[header,...values.map(x=>x.join('\t'))].join('\n')+'\n');
write('ui-universe.tsv','path\tgit_blob_oid\tsource_sha256\tcandidate_count',universe);
write('marker-universe.tsv','marker_id\tpath\tline\tcolumn\tstart_utf16\tend_utf16\ttag\tnode_sha256',markers);
write('screen-universe-raw.tsv','path\tgit_blob_oid\tkind',tree.filter(f=>/^src\/app\/(?:.*\/)?page\.(tsx|ts)$/.test(f.p)||/^public\/[^/]+\.html$/.test(f.p)||/\/route\.(ts|tsx)$/.test(f.p)).map(f=>[f.p,f.oid,/\/page\./.test(f.p)?'page':f.p.endsWith('.html')?'public_html':'handler']));
fs.writeFileSync(path.join(out,'snapshot.json'),JSON.stringify({commit:head,typescript:ts.version,ui_files:files.length,candidate_markers:markers.length,definition:'tracked src/**/*.tsx or jsx excluding *.test.*, *.stories.*, src/test/*; JSX opening or self closing matching finite predicate in scan-markers.cjs; offsets in UTF-16 code units'},null,2)+'\n');
console.log(`immutable ${head}: ${files.length} files, ${markers.length} candidates, TypeScript ${ts.version}`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
