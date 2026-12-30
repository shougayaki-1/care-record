'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { AppButton } from '@/components/ui/AppButton';
import { RadioGroupField } from '@/components/ui/SelectionFields';
import { Paper, Stack, Typography } from '@/components/ui/mui';
import { ManualHelpPanel } from './ManualHelpPanel';
import { publicManualHelpCatalog } from './manualHelpPublicCatalog';

/** Not a guide ID or a business route. Does not include the user's search or selections. */
export const manualHelpExampleHash = '#example:panel';

// This is sample page content, not a recommendation table. Guide-to-screen relationships live in the catalog.
const screens = [
  { id: 'reports.list', label: '提供記録一覧', caption: '表示期間：11月1日から11月30日', row: '11月12日　午前の訪問記録' },
  { id: 'shifts.my', label: '自分のシフト', caption: '表示月：11月', row: '11月12日　9:00から10:00　訪問予定' },
  { id: 'layout.navigation', label: '上部メニュー', caption: '表示場所：上部バー', row: 'メニューを開く　／　通知（未読2件）' },
  { id: 'history.list', label: '自分の履歴', caption: '表示日：11月12日', row: '11月12日　2件' },
  { id: 'internal-work.history', label: '内勤履歴', caption: '表示月：11月', row: '11月14日　研修　30分' },
  { id: 'manual.index', label: '資料の目次', caption: '表示場所：目次', row: '共通画面と基本操作　／　用語集' },
  { id: 'manual.unmapped-example', label: '案内が未登録の画面', caption: '新しい画面の見本', row: 'この画面向けのガイドはまだ登録されていません。' },
] as const;

export function ManualHelpPanelExample() {
  const [current, setCurrent] = useState<(typeof screens)[number]>(screens[0]);
  const heading = useRef<HTMLHeadingElement>(null);
  const exampleTitleId = useId();
  useEffect(() => { heading.current?.focus(); }, []);

  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, md: 3 }, minWidth: 0 }}>
      <Stack spacing={2}>
        <AppButton href="#" intent="secondary" variant="text" sx={{ alignSelf: 'start' }}>操作ガイドの一覧に戻る</AppButton>
        <Typography component="h1" tabIndex={-1} ref={heading} variant="h4" fontWeight={800} sx={{ scrollMarginTop: '5rem' }}>
          画面別の操作ガイドを試す
        </Typography>
        <Typography color="text.secondary">
          練習用の画面です。実際の記録や予定は表示・変更しません。見たい画面を選んで「操作ガイド」を開いてください。画面用に登録された手順があれば先に表示します。検索はこの端末内のマニュアル本文だけを使います。
        </Typography>
        <RadioGroupField
          label="練習する画面"
          options={screens}
          value={current.id}
          getOptionLabel={item => item.label}
          getOptionValue={item => item.id}
          onChange={value => {
            const choice = screens.find(item => item.id === value);
            if (choice) setCurrent(choice);
          }}
        />
        <ManualHelpPanel catalog={publicManualHelpCatalog} screenId={current.id}>
          <Stack component="section" aria-labelledby={exampleTitleId} spacing={1} sx={{ p: 1, minWidth: 0 }}>
            <Typography component="h2" id={exampleTitleId} variant="h6">見本：{current.label}</Typography>
            <Typography variant="body2" color="text.secondary">{current.caption}</Typography>
            <Typography>{current.row}</Typography>
          </Stack>
        </ManualHelpPanel>
      </Stack>
    </Paper>
  );
}
