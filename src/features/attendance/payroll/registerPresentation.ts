import type { Row } from './schema';
import { payrollResolution, periodOf } from './presentation';

// Display-only categories of the *authorized register snapshot*. They are not
// workflow states or evidence that a formal operation will succeed.
export const registerTaskLabels = {
  missing: '給与条件未設定',
  closing: '勤怠の締め・再確認',
  attention: 'その他の確認',
  inspect: '計算状況の確認',
  candidate: '計算確認待ち',
  reviewed: '確定待ち',
  wait: '自動計算待ち',
  future: '締め日前',
  finalized: '確定・非公開',
  published: '本人公開済み',
  archive: '停止・対象外・過去版',
} as const;
export type RegisterTask = keyof typeof registerTaskLabels;
export const registerPhaseLabels = {
  prepare: '給与計算の準備',
  candidate: '計算結果の確認',
  reviewed: '給与の確定',
  done: '確定済み給与・明細',
  waiting: '待機中',
  archive: '停止・対象外・過去版',
} as const;
export type RegisterPhase = keyof typeof registerPhaseLabels;
export type RegisterStatus = RegisterTask | RegisterPhase | 'all' | 'pending' | 'held';

export const registerJobs = ['prepare', 'candidate', 'reviewed'] as const;

export function validRegisterStatus(value: unknown): value is RegisterStatus {
  return typeof value === 'string' && (Object.hasOwn(registerTaskLabels, value) || Object.hasOwn(registerPhaseLabels, value)
    || value === 'all' || value === 'pending' || value === 'held');
}

export function registerTask(row: Row): RegisterTask {
  if (['paused', 'archive', 'excluded'].includes(row.reason ?? '')) return 'archive';
  if (!periodOf(row)) return 'missing';
  if (row.reason === 'future') return 'future';
  if (row.reason === 'unsealed' || row.reason === 'attendance') return 'closing';
  if (row.state === 'held') return 'attention';
  if (row.queue === 'queued' || row.queue === 'retry') return 'wait';
  return row.state === 'pending' ? 'inspect' : row.state;
}

export function registerPhase(row: Row): RegisterPhase {
  switch (registerTask(row)) {
    case 'missing':
    case 'closing':
    case 'attention':
    case 'inspect': return 'prepare';
    case 'wait':
    case 'future': return 'waiting';
    case 'finalized':
    case 'published': return 'done';
    case 'candidate': return 'candidate';
    case 'reviewed': return 'reviewed';
    case 'archive': return 'archive';
  }
}

// Only count the register's current, authorized rows. A historical confirmed
// amount on a pending/new candidate is not a current completion. Rows without
// terms remain a task; stopped/excluded/historical-only rows are shown apart.
export function registerProgress(rows: readonly Row[]) {
  const phases: Record<RegisterPhase, number> = { prepare: 0, candidate: 0, reviewed: 0, done: 0, waiting: 0, archive: 0 };
  const manageable = { ...phases };
  const preparation = { missing: 0, closing: 0, other: 0 };
  for (const row of rows) {
    const phase = registerPhase(row);
    phases[phase]++;
    if (row.canManage) manageable[phase]++;
    if (phase === 'prepare') {
      const task = registerTask(row);
      preparation[task === 'missing' || task === 'closing' ? task : 'other']++;
    }
  }
  return { phases, manageable, preparation, total: rows.length - phases.archive };
}

export function matchesRegisterStatus(row: Row, filter?: RegisterStatus) {
  if (!filter || filter === 'all') return true;
  if (Object.hasOwn(registerPhaseLabels, filter)) return registerPhase(row) === filter;
  // Preserve old links to the raw state, even when the presentation has split
  // held/pending into distinct user-facing tasks.
  if (filter === 'held' || filter === 'pending') return !!periodOf(row) && row.state === filter;
  return registerTask(row) === filter;
}

export function registerStatusLabel(row: Row) {
  switch (registerTask(row)) {
    case 'closing': return row.reason === 'unsealed' ? '勤怠の締めが必要' : '勤怠の再確認が必要';
    case 'attention': return row.reason === 'failed' ? '再計算の確認が必要' : '要確認';
    case 'inspect': return row.confirmed != null ? '確定履歴あり・計算状況未確認' : '計算状況未確認';
    case 'wait': return row.queue === 'retry' ? '再試行中' : '再計算待ち';
    case 'archive': return row.reason === 'paused' ? '利用停止中' : row.reason === 'excluded' ? '給与対象外' : '過去の確定履歴';
    default: return registerTaskLabels[registerTask(row)];
  }
}

// Labels describe opening the individual read, never the operation itself.
// The target has the fresh evidence, precise dates and permissions.
export function registerDetailLabel(row: Row) {
  if (!row.canManage) return '給与詳細を見る';
  switch (registerTask(row)) {
    case 'closing': return '勤怠締めの状況を見る';
    case 'attention':
      switch (payrollResolution(row.reason)) {
        case 'conditions': return '給与条件の確認事項を見る';
        case 'employer':
        case 'employment': return '所属・契約の確認事項を見る';
        case 'work': return '勤務の確認事項を見る';
        case 'rules': return '勤務規則の確認事項を見る';
        case 'materials': return '算定根拠を確認';
        case 'recalculate': return '処理状況を確認';
        default: return '確認事項を見る';
      }
    case 'candidate': return '計算内容を見る';
    case 'reviewed': return '確定内容を見る';
    case 'finalized': return '公開・CSVを確認';
    case 'published':
    case 'archive': return '明細・履歴を見る';
    case 'future': return '給与期間を見る';
    case 'wait':
    case 'inspect': return '計算状況を見る';
    default: return '給与詳細を見る';
  }
}

export function batchSelectionKind(row: Row): 'finalize' | 'release' | 'check' | null {
  if (!row.canManage || !periodOf(row)) return null;
  if (row.state === 'reviewed' && !row.reason) return 'finalize';
  if (row.state === 'finalized' && !row.reason) return 'release';
  // A pending cached row can be eligible in the individual read. It has no
  // pinned choice yet; explicitly ask for the fresh target before selecting.
  if (row.state === 'pending' && !row.pin && row.calculated == null && !row.reason) return 'check';
  return null;
}
