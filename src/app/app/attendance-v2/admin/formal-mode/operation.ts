import { z } from 'zod';

export const mode = z.enum(['off', 'formal', 'normal-stop', 'emergency-stop']);
export const operation = z.enum(['activate', 'stop', 'emergency', 'resume']);
export const modeLabel = {
  off: 'OFF', formal: '正式運用', 'normal-stop': '通常停止', 'emergency-stop': '緊急停止',
} as const;
export const operationLabel = {
  activate: '正式運用の開始', stop: '通常停止', emergency: '緊急停止', resume: '正式運用の再開',
} as const;
export const targetMode = {
  activate: 'formal', stop: 'normal-stop', emergency: 'emergency-stop', resume: 'formal',
} as const;

export function isTransitionValid(from: z.infer<typeof mode>, action: z.infer<typeof operation>, start: string | null) {
  switch (action) {
    case 'activate': return from === 'off' && start !== null;
    case 'stop': return from === 'formal';
    case 'emergency': return from === 'formal' || from === 'normal-stop';
    case 'resume': return (from === 'normal-stop' || from === 'emergency-stop') && start !== null;
  }
}
