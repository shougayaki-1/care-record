import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { AppTextField } from '@/components/ui';
import { Box, Stack, Typography } from '@/components/ui/mui';
import { ManualHelpPanel } from './ManualHelpPanel';
import { syntheticManualCatalog } from './ManualHelpPanel.story-fixture';

function Demo({ width, screenId }: { width: number; screenId?: string }) {
  const [work, setWork] = useState('');
  return (
    <Box sx={{ width, maxWidth: '100%', height: 620, maxHeight: '90dvh' }}>
      <ManualHelpPanel catalog={syntheticManualCatalog} screenId={screenId}>
        <Stack spacing={1} sx={{ p: 1 }}>
          <Typography component="h2" variant="h6">合成作業画面</Typography>
          <AppTextField label="合成の入力欄" value={work} onChange={(event) => setWork(event.target.value)} />
          <Typography>実業務やデータベースへの接続はありません。</Typography>
        </Stack>
      </ManualHelpPanel>
    </Box>
  );
}

const meta = {
  title: 'Manual/Optional read-only help panel',
  component: Demo,
  parameters: { layout: 'fullscreen' },
  args: { width: 1280, screenId: 'shifts.my' },
} satisfies Meta<typeof Demo>;
export default meta;
type Story = StoryObj<typeof meta>;

async function checkPanel(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  const work = canvas.getByRole('textbox', { name: '合成の入力欄' });
  const launcher = canvas.getByRole('button', { name: '操作ガイド' });
  await expect(canvas.queryByRole('complementary')).not.toBeInTheDocument();
  await expect(canvas.getByRole('link', { name: 'マニュアルを別タブで開く' })).toHaveAttribute('href', '/manual');
  await userEvent.type(work, '合成メモ');
  await userEvent.click(launcher);
  const panel = within(canvas.getByRole('complementary', { name: '操作ガイド' }));
  await expect(panel.getByRole('heading', { name: 'この画面に関連する操作' })).toBeVisible();
  const search = panel.getByRole('textbox', { name: '操作や困りごとで検索' });
  await waitFor(() => expect(search).toHaveFocus());
  await userEvent.type(search, '対象外');
  await expect(panel.getByText('該当するガイドがありません。言い換えるか、検索を解除してください。')).toBeVisible();
  await userEvent.click(panel.getByRole('button', { name: '検索を解除' }));
  await expect(search).toHaveFocus();
  await userEvent.type(search, '結果を確認');
  await expect(panel.queryByText('予定を確認する')).not.toBeInTheDocument();
  await userEvent.click(panel.getByRole('button', { name: '過去の提供記録を探すの手順を読む' }));
  await expect(panel.getByText('別タブで開く手順')).toBeVisible();
  await expect(panel.getByRole('link', { name: '別タブで開く' })).toHaveAttribute('href', '/manual#past/2');
  await waitFor(() => expect(panel.getByRole('heading', { name: '過去の提供記録を探す' })).toHaveFocus());
  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(panel.getByRole('button', { name: '過去の提供記録を探すの手順を読む' })).toHaveFocus());
  await userEvent.keyboard('{Escape}');
  await expect(canvas.queryByRole('complementary')).not.toBeInTheDocument();
  await expect(launcher).toHaveFocus();
  await expect(work).toHaveValue('合成メモ');
  const document = canvasElement.ownerDocument.documentElement;
  await expect(document.scrollWidth).toBeLessThanOrEqual(document.clientWidth);
}

export const Desktop: Story = { play: async ({ canvasElement }) => checkPanel(canvasElement) };
export const Mobile: Story = {
  args: { width: 320 },
  parameters: { viewport: { options: { phone: { name: '320px', styles: { width: '320px', height: '720px' } } } } },
  globals: { viewport: { value: 'phone', isRotated: false } },
  play: async ({ canvasElement }) => checkPanel(canvasElement),
};
export const UnknownScreen: Story = {
  args: { screenId: 'unknown.screen' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('button', { name: '操作ガイド' }));
    const panel = within(canvas.getByRole('complementary', { name: '操作ガイド' }));
    await expect(panel.queryByText('この画面に関連する操作')).not.toBeInTheDocument();
    await expect(panel.getByText(/この画面向けの手順はまだ登録されていません/)).toBeVisible();
    await expect(panel.getAllByRole('listitem')).toHaveLength(2);
  },
};

export const ReadOneStepWithoutLeaving: Story = {
  args: { width: 390 },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: '操作ガイド' }));
    const panel = within(canvas.getByRole('complementary'));
    await userEvent.click(panel.getByRole('button', { name: '過去の提供記録を探すの手順を読む' }));
    await userEvent.click(panel.getByRole('button', { name: '一手順ずつ読む' }));
    await userEvent.click(panel.getByRole('button', { name: '次の説明' }));
    await expect(panel.getByRole('link', { name: '別タブで開く' })).toHaveAttribute('href', '/manual#past/2');
  },
};
