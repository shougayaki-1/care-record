// Single shared mapping used by the existing report export and document
// candidate preview. Preserve the established label cleaning/suffix semantics.
export function cleanReadableFormLabel(label:string) { return label.replace(/[{}[\].●■▼《》【】]/g,'').trim() || '項目'; }
export function formTagKeyMap(schema: Array<{ id:string; label:string }>) {
  const idToLabelMap: Record<string,string> = {};
  const labelCount: Record<string,number> = {};
  schema.forEach(item => {
    const cleanLabel=cleanReadableFormLabel(item.label);
    if (labelCount[cleanLabel]) {
      labelCount[cleanLabel]++;
      idToLabelMap[item.id]=`${cleanLabel}_${labelCount[cleanLabel]}`;
    } else {
      labelCount[cleanLabel]=1;
      idToLabelMap[item.id]=cleanLabel;
    }
  });
  return idToLabelMap;
}

// #855. A document-derived form definition candidate, not a care record.
// Plain TypeScript shared by the Edge tool and the existing Web form editor.
export type CandidateField = {
  label: string; type: 'text'|'number'|'checkbox'|'time'|'select'|'section'|'multicheckbox';
  required: boolean; options?: string; hasDetail?: boolean; detailMode?: 'conditional'|'always'; detailLabel?: string;
};
export type CandidateRow =
  | { kind: 'question'; evidence: string; existingId?: string; field: CandidateField }
  | { kind: 'fixed'|'unsupported'; evidence: string; label: string; reason: string };
export type FormDocumentCandidate = { version: 1; rows: CandidateRow[] };
export const CANDIDATE_FIXED = new Set(['service_time','travel_time','round_trip_distance_km','travel_cost_yen','travel_expenses','_helpers','date','service_date','start_at','end_at','client_id','staff_id','helper_id','client_name','helper_names','actual_staffs','actual_service_type_id','shift_id','segment_id','status','current_version']);
function object(v:unknown): v is Record<string,unknown> { return !!v && typeof v === 'object' && !Array.isArray(v); }
function bounded(v:unknown, max:number): v is string { return typeof v === 'string' && v.trim().length>0 && v.length<=max; }
function keys(v:Record<string,unknown>, allowed:string[]) { return Object.keys(v).every(k => allowed.includes(k)); }
const types = ['text','number','checkbox','time','select','section','multicheckbox'];
const allowedField = ['label','type','required','options','hasDetail','detailMode','detailLabel'];
export function parseFormDocumentCandidate(raw:unknown): FormDocumentCandidate {
  if(!object(raw) || !keys(raw,['version','rows']) || raw.version!==1 || !Array.isArray(raw.rows) || raw.rows.length<1 || raw.rows.length>100)
    throw new Error('候補の形式を確認してください（1〜100項目）。');
  const rows = raw.rows.map((row:unknown): CandidateRow => {
    if(!object(row) || !bounded(row.evidence,200)) throw new Error('各項目の根拠箇所を指定してください。');
    if(row.kind==='fixed'||row.kind==='unsupported'){
      if(!keys(row,['kind','evidence','label','reason']) || !bounded(row.label,200) || !bounded(row.reason,300)) throw new Error('固定・表現不能項目の理由を記載してください。');
      return {kind:row.kind,evidence:row.evidence,label:row.label,reason:row.reason};
    }
    if(row.kind!=='question'||!keys(row,['kind','evidence','existingId','field'])||!object(row.field)||!keys(row.field,allowedField)
      ||(row.existingId!==undefined&&!bounded(row.existingId,255))) throw new Error('設問候補の形式を確認してください。');
    const field = row.field;
    if(!bounded(field.label,200)||typeof field.type!=='string'||!types.includes(field.type)||typeof field.required!=='boolean') throw new Error('設問の型・項目名・必須設定が不正です。');
    if(field.options!==undefined&&(typeof field.options!=='string'||field.options.length>2000)) throw new Error('選択肢を確認してください。');
    if(['select','multicheckbox'].includes(field.type)&&(!bounded(field.options,2000)||field.options.split(',').some(o=>!o.trim()))) throw new Error('選択肢をカンマ区切りで指定してください。');
    if(field.hasDetail!==undefined&&typeof field.hasDetail!=='boolean') throw new Error('補足設定が不正です。');
    if(field.detailMode!==undefined&&field.detailMode!=='always'&&field.detailMode!=='conditional') throw new Error('補足設定が不正です。');
    if(field.detailLabel!==undefined&&!bounded(field.detailLabel,200)) throw new Error('補足名が不正です。');
    if(field.type==='section' && (field.required||field.hasDetail)) throw new Error('見出しは必須回答や補足欄を持てません。');
    if(field.hasDetail&&!['checkbox','select','multicheckbox','number'].includes(field.type)) throw new Error('この回答型の補足欄には対応していません。');
    return {kind:'question',evidence:row.evidence,...(row.existingId?{existingId:row.existingId as string}:{}),field:field as CandidateField};
  });
  return {version:1,rows};
}

type Existing = CandidateField & { id:string; [key:string]:unknown };
function same(a:CandidateField,b:CandidateField) {
  return a.label===b.label && a.type===b.type && a.required===b.required && (a.options??'')===(b.options??'')
    && !!a.hasDetail===!!b.hasDetail && (a.detailMode??'conditional')===(b.detailMode??'conditional') && (a.detailLabel??'')===(b.detailLabel??'');
}
export function planDocumentForm(candidate:FormDocumentCandidate, existing:Existing[]) {
  const existingMap=formTagKeyMap(existing);
  // The export also recognizes persisted _detail keys even when an old
  // question no longer shows a detail input. Reserve those readable tags.
  const allExistingTags=existing.flatMap(f=>{
    const key=existingMap[f.id];
    return typeof key==='string'?[key,key+'_詳細']:[];
  });
  const existingTags=new Set(allExistingTags);
  const ambiguousExisting=allExistingTags.length!==existing.length*2||existingTags.size!==allExistingTags.length;
  const candidateRows:Existing[]=[];
  const candidateTags=new Set<string>();
  return candidate.rows.map(row=>{
    if(row.kind!=='question') return {row,status:row.kind as 'fixed'|'unsupported',message:row.reason};
    const id=row.existingId;
    if(id && CANDIDATE_FIXED.has(id))return {row,status:'fixed' as const,message:'固定メタデータは通常の記録画面で管理します。'};
    const found=id?existing.find(f=>f.id===id):undefined;
    if(found)return {row,status:same(found,row.field)?'unchanged' as const:'conflict' as const,
      message:same(found,row.field)?'既存IDと設定を維持します。':'既存設問との差分があるため自動変更しません。'};
    if(id)return {row,status:'conflict' as const,message:'指定した既存IDを確認できません。'};
    // Generate the actual readable key using the same export algorithm,
    // including duplicate-label suffixes. A selected subset must also be
    // safe, so reject duplicate base labels rather than depend on ordering.
    let candidateId='candidate-preview-'+candidateRows.length;
    while(existing.some(f=>f.id===candidateId)||candidateRows.some(f=>f.id===candidateId))candidateId+='_';
    const field={...row.field,id:candidateId};
    const single=formTagKeyMap([field])[candidateId];
    const next=formTagKeyMap([...existing,...candidateRows,field]);
    const key=next[candidateId];
    const generated=typeof key==='string'?[key,key+'_詳細']:[];
    const changedExisting=existing.some(f=>next[f.id]!==existingMap[f.id]);
    if(ambiguousExisting||changedExisting||typeof single!=='string'||single!==cleanReadableFormLabel(row.field.label)||single!==key
      ||CANDIDATE_FIXED.has(key)||generated.some(t=>existingTags.has(t)||candidateTags.has(t)))
      return {row,status:'conflict' as const,message:'既存設問・帳票タグと重複する可能性があるため保留します。'};
    candidateRows.push(field);
    for(const t of generated)candidateTags.add(t);
    return {row,status:'append' as const,message:'既存設問を変更せず末尾に追加します。'};
  });
}
