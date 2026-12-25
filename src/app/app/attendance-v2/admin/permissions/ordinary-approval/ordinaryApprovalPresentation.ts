export const ordinaryApprovalOperations = [
  'attendance-view-detail', 'attendance-approve', 'attendance-finalize', 'ordinary-one-stage',
  'attendance-view-own', 'attendance-request-own-correction', 'attendance-reopen', 'payroll-export-formal', 'payroll-retrieve-output',
  'attendance-schedule-propose', 'attendance-schedule-confirm',
] as const;

export const ordinaryApprovalOperationLabels = {
  'attendance-view-detail': '勤務明細の閲覧',
  'attendance-approve': '日ごとの本人提出の承認',
  'attendance-finalize': '勤怠の確定',
  'ordinary-one-stage': '通常勤務の1段階承認',
  'attendance-view-own': '本人による自分の勤怠の閲覧',
  'attendance-request-own-correction': '本人による自分の勤怠の訂正申請',
  'attendance-reopen': '他の職員の月締め解除',
  'payroll-export-formal': '給与検証の正式出力権限',
  'payroll-retrieve-output': '給与検証の出力取得権限',
  'attendance-schedule-propose': '他の職員の勤務予定版の提案',
  'attendance-schedule-confirm': '他の職員の勤務予定版の独立確定',
} as const satisfies Record<typeof ordinaryApprovalOperations[number], string>;
