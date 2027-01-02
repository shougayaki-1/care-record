#!/usr/bin/env python3
"""Verify finite coverage certificate. Optional --repo reruns AST scan against Git commit.
No network, writes only temporary directory; no application, DB or API calls.
"""
import argparse,csv,json,collections as C,subprocess,tempfile
from pathlib import Path
BASE=Path(__file__).resolve().parent

def rows(name,base=BASE):
    with (base/name).open(encoding='utf-8',newline='') as f:return list(csv.DictReader(f,delimiter='\t'))
def require(condition,message):
    if not condition:raise ValueError(message)
def unique(records,key,label):
    n=C.Counter(r[key] for r in records);dup=sorted(k for k,v in n.items() if v!=1)
    require(not dup,f'{label}: duplicate keys {dup[:5]}');return {r[key]:r for r in records}
def same_set(a,b,label):
    left=set(a)-set(b);right=set(b)-set(a)
    require(not left and not right,f'{label}: missing={sorted(left)[:5]}, extra={sorted(right)[:5]}')
    return {'missing':len(left),'extra':len(right),'duplicates':0}
def validate(ui,coverage,markers,join,raw_screens,screen_coverage):
    U=unique(ui,'path','source universe'); T=unique(coverage,'path','audit ledger'); M=unique(markers,'marker_id','marker universe'); J=unique(join,'marker_id','marker audit join'); R=unique(raw_screens,'path','route source universe'); S=unique(screen_coverage,'source_path','route classification')
    result={'source_set':same_set(U,T,'source coverage'),'marker_set':same_set(M,J,'marker coverage'),'screen_source_set':same_set(R,S,'screen classification')}
    allowed={'カバー','追補','対象外'};auditors=set('ABCDEFG')
    require(all(t['status'] in allowed and t['evidence'].strip() and t['auditor'] in auditors for t in T.values()),'unconfirmed, invalid or missing evidence in file ledger')
    counts=C.Counter(m['path'] for m in M.values())
    require(set(counts)<=set(U),'marker belongs to non-universe path')
    for path,u in U.items():
        require(int(u['candidate_count'])==int(T[path]['marker_count'])==counts[path],f'per-file marker count mismatch: {path}')
    for mid,m in M.items():
        p=m['path'];j=J[mid];t=T[p]
        require(mid==f"{p}:{m['start_utf16']}:{m['end_utf16']}",f'invalid marker identity: {mid}')
        require(int(m['start_utf16'])<int(m['end_utf16']) and int(m['line'])>=1 and int(m['column'])>=1 and len(m['node_sha256'])==64,f'invalid marker location/hash: {mid}')
        require(j['path']==p and j['auditor']==t['auditor'] and j['file_status']==t['status'],f'marker file join mismatch: {mid}')
    screens=[s for s in S.values() if s['classification']=='screen'];nons=[s for s in S.values() if s['classification']=='non_screen']
    require(len(screens)+len(nons)==len(S),'invalid screen classification')
    require(all(s['evidence'].strip() and s['auditor'] in auditors for s in S.values()),'screen missing classification evidence')
    ids=unique(screens,'screen_id','user screen IDs');expected={str(i) for i in range(1,55)}|{'H55','H56','H57','H58'}
    same_set(expected,ids,'user screens');require(all(s['classification']=='screen' for p,s in S.items() if R[p]['kind']=='page'),'page excluded incorrectly')
    require(S['src/app/api/auth/recover/route.ts']['screen_id']=='H58','native HTML recovery screen lost')
    result.update({'ui_files':len(U),'marker_candidates':len(M),'audited_file_status':dict(C.Counter(t['status'] for t in T.values())),'unconfirmed_files':0,'per_file_count_mismatch':0,'marker_join_mismatch':0,'route_source_kinds':dict(C.Counter(r['kind'] for r in R.values())),'classified_source_routes':len(R),'user_url_screens':len(screens),'non_screen_endpoints_or_files':len(nons),'prior_route_operation_groups':sum(int(s['prior_operation_groups']) for s in screens if s['screen_id'].isdigit()),'scope_note':'Marker join proves classification of the containing file; it does not prove semantic equivalence of every runtime behavior.'})
    return result

def main():
    ap=argparse.ArgumentParser();ap.add_argument('--repo',help='Optional local care-record checkout with node_modules/typescript');ap.add_argument('--test-tampering',action='store_true');a=ap.parse_args()
    names=['ui-universe.tsv','coverage.tsv','marker-universe.tsv','marker-audit-join.tsv','screen-universe-raw.tsv','screen-coverage.tsv'];data=[rows(n) for n in names];out=validate(*data)
    out['git_reproduced']=False;out['commit']=json.loads((BASE/'snapshot.json').read_text())['commit']
    if a.repo:
        with tempfile.TemporaryDirectory() as dst:
            subprocess.run(['node',str(BASE/'scan-markers.cjs'),a.repo,out['commit'],dst],check=True,stdout=subprocess.DEVNULL)
            for name in ['ui-universe.tsv','marker-universe.tsv','screen-universe-raw.tsv','snapshot.json']:
                require((BASE/name).read_bytes()==(Path(dst)/name).read_bytes(),f'Git/AST reproduction differs: {name}')
        out['git_reproduced']=True
    if a.test_tampering:
        cases=[('remove audited file',1,lambda x:x[:-1]),('duplicate file receipt',1,lambda x:x+[x[0]]),('remove marker receipt',3,lambda x:x[:-1]),('remove screen coverage',5,lambda x:x[:-1]),('change per-file marker count',1,lambda x:[dict(x[0],marker_count=str(int(x[0]['marker_count'])+1))]+x[1:])]
        # A zero-marker file has no marker join to catch an invalid auditor.
        zero=next(i for i,t in enumerate(data[1]) if int(t['marker_count'])==0)
        cases += [('empty auditor on zero-marker file',1,lambda x:x[:zero]+[dict(x[zero],auditor='')]+x[zero+1:]),
                  ('multiple auditor codes',1,lambda x:x[:zero]+[dict(x[zero],auditor='AB')]+x[zero+1:]),
                  ('invalid screen auditor',5,lambda x:[dict(x[0],auditor='AB')]+x[1:])]
        checked=[]
        for name,i,mut in cases:
            altered=list(data);altered[i]=mut(altered[i])
            try:validate(*altered)
            except ValueError:checked.append(name)
            else:raise RuntimeError(f'tampered certificate incorrectly passed: {name}')
        out['negative_tests_rejected']=checked
    print(json.dumps(out,ensure_ascii=False,indent=2))
if __name__=='__main__':main()
