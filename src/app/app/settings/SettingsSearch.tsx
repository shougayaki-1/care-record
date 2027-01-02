'use client';

import { useState } from 'react';
import { AppButton, AppTextField } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
import { distinctLabel } from '@/features/attendance/settings';

export const areas = [
  { id: 'basic', label: '基本', words: '事業所名 基本情報 名称' },
  { id: 'attendance', label: '勤怠・給与規則', words: '法定休日 振替 代休 休暇 勤務規則 週 起算日 時間外 上限 適用開始日 有給' },
  { id: 'rules', label: '記録・統計', words: '提供記録 予実 参考 割増 割り増し 深夜 時間外 労働時間ルール サービス種別 スタッフ役割 シフト 区間' },
  { id: 'google', label: 'Google連携', words: '外部連携 Google グーグル ドライブ フォルダ カレンダー 同期 Drive Calendar' },
  { id: 'ai', label: 'AI連携', words: '外部連携 AIアプリ MCP 利用許可' },
  { id: 'danger', label: '脱退・削除', words: '事業所 メンバー 脱退' },
] as const;
export type Area = typeof areas[number]['id'];
export type StaffOption = { id: string; name: string };
const personAreas = [
  { pane: 'payroll', label: '雇用契約・給与条件', words: /時給|月給|日給|給与条件|給与|締日|締め日|単価|雇用契約|契約/u },
  { pane: 'employment', label: '所属・在籍', words: /所属|在籍|入職|退職|休職|勤怠対象/u },
  { pane: 'work', label: '勤怠・休暇', words: /休暇|休息|職員別休日|勤務上限|振替|代休/u },
  { pane: 'account', label: 'アカウント・権限', words: /アカウント|個別権限|紐付け/u },
  { pane: 'basic', label: '基本情報', words: /職員別|職員|スタッフ|氏名|名簿/u },
] as const;

type Props = {
  tabs: (typeof areas[number])[];
  owner: boolean;
  canManageStaff: boolean;
  canManagePayroll: boolean;
  canManageWork: boolean;
  canManageAccounts: boolean;
  staff: StaffOption[] | null;
  integrations: readonly { id: string; label: string }[];
  onSelect: (area: Area, integration?: string) => void;
  onReadWork: () => void;
};

const normalize = (text: string) => text.trim().normalize('NFKC').toLocaleLowerCase('ja');

export function SettingsSearch({ tabs, owner, canManageStaff, canManagePayroll, canManageWork, canManageAccounts,
  staff, integrations, onSelect, onReadWork }: Props) {
  const [query, setQuery] = useState('');
  const term = normalize(query);
  const words = term.split(/\s+/u);
  const matches = (text: string) => words.every(word => normalize(text).includes(word));
  const results = tabs.filter(tab => matches(tab.label + ' ' + tab.words +
    (tab.id === 'attendance' && owner ? ' 運用設定 雇用主 承認 所属' : '')));
  const controls = tabs.some(tab => tab.id === 'ai')
    ? integrations.filter(item => matches('外部連携 AIアプリ MCP ' + item.label)) : [];
  const target = personAreas.find(row => row.words.test(term));
  const permitted = canManageStaff && (target?.pane === 'payroll' ? canManagePayroll :
    target?.pane === 'employment' ? owner : target?.pane === 'work' ? canManageWork :
      target?.pane === 'account' ? canManageAccounts : true);
  const names = words.filter(word => !target?.words.test(word));
  // Use only the current office's already authorized selector. Neither
  // keystrokes nor a search result mount a payroll or roster loader.
  const candidates = term && permitted ? staff?.filter(row => names.every(word => normalize(row.name).includes(word))) ?? [] : [];
  const pendingCandidates = (target || !results.length && !controls.length) && permitted && staff == null && canManageWork;
  const count = results.length + controls.length + candidates.length;
  const choose = (area: Area, integration?: string) => {
    setQuery('');
    onSelect(area, integration);
  };
  return <Stack spacing={1} mb={2}>
    <Stack direction="row" useFlexGap gap={1} alignItems="center">
      <AppTextField label="設定を検索" type="search" value={query} onChange={event => setQuery(event.target.value)}
        placeholder="法定休日、Google、給与条件" sx={{ maxWidth: '32rem' }} />
      {term && <AppButton variant="text" onClick={() => setQuery('')}>クリア</AppButton>}
    </Stack>
    {term && <>
      <Typography variant="body2" role="status">{count || pendingCandidates ? '設定の候補　' + count + '件' : '一致する設定はありません'}</Typography>
      <Stack direction="row" flexWrap="wrap" useFlexGap gap={1}>
        {results.map(tab => <AppButton key={tab.id} variant="outlined" onClick={() => choose(tab.id)}>{tab.label}</AppButton>)}
        {controls.map(item => <AppButton key={item.id} variant="outlined" onClick={() => choose('ai', item.id)}>
          AIアプリ　{item.label}
        </AppButton>)}
        {pendingCandidates && <AppButton variant="outlined" onClick={onReadWork}>勤務規則と職員別の設定を表示</AppButton>}
        {candidates.map(row => <AppButton key={row.id} variant="outlined"
          href={'/app/staff?' + new URLSearchParams({ staff: row.id, pane: target?.pane ?? 'basic' })}>
          {distinctLabel(row, staff ?? [])}の{target?.label ?? '基本情報'}
        </AppButton>)}
      </Stack>
    </>}
  </Stack>;
}
