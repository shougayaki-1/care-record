import 'server-only';

import { ExpectedActionError, sanitizeDbError } from '@/utils/errors';

export function shiftWriteError(error: unknown, context: string): Error {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
  if (code === 'CR294') {
    return new ExpectedActionError('VERSION_CONFLICT', '予定や担当が変更されています。最新のシフトで確認してください。');
  }
  if (code === 'CR29A') {
    return new ExpectedActionError('VALIDATION_ERROR', 'サービス区間ごとに開始日時と終了日時を指定してください。');
  }
  if (code === 'CR29B') {
    return new ExpectedActionError('FORBIDDEN', '記録と紐付いているサービス区間の日時は変更できません。');
  }
  if (code === 'CR300') {
    return new ExpectedActionError(
      'VALIDATION_ERROR',
      '勤務上限を超えるため、このシフトを保存できません。時間や担当を見直してください。',
    );
  }
  return sanitizeDbError(error, context);
}
