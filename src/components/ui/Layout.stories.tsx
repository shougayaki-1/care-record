import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, waitFor, within } from 'storybook/test';
import { Alert, Stack } from '@mui/material';
import { AppButton } from './AppButton';
import { designTokens } from '@/theme';
import { EmptyState, PageBody, PageHeader, PageLayout, PageSection, PageToolbar, ScrollableActions, StatusChip, revealCurrentLink } from './Layout';

const LayoutShowcase = () => (
  <PageLayout sx={{ height: 520, width: 720, maxWidth:'100%' }}>
    <PageBody>
      <PageHeader title="利用者管理" description="利用者情報を管理します" actions={<AppButton>新規登録</AppButton>} />
      <PageToolbar>
        <Stack direction="row" alignItems="center" useFlexGap flexWrap="wrap" spacing={2}>
          <StatusChip label="有効" tone="success" />
          <StatusChip label="未承認" tone="warning" />
          <StatusChip label="担当者で絞り込み中" onDelete={() => {}} />
        </Stack>
      </PageToolbar>
      <Alert severity="warning">未保存の変更があります。移動する前に保存してください。</Alert>
      <PageSection>
        <EmptyState title="利用者が登録されていません" description="新規登録から利用者を追加してください" action={<AppButton variant="outlined">新規登録</AppButton>} />
      </PageSection>
    </PageBody>
  </PageLayout>
);

const meta = { title: 'UI/Layout and status', component: LayoutShowcase, tags: ['autodocs'], parameters: { layout: 'padded' } } satisfies Meta<typeof LayoutShowcase>;
export default meta;
export const Desktop: StoryObj<typeof meta> = {
  play: async ({canvasElement}) => {
    const canvas = within(canvasElement);
    const title = canvas.getByRole('heading', { level: 1, name: '利用者管理' });
    await expect(title).toHaveStyle({ fontSize: '18px', fontWeight: '500' });
    for (const label of ['有効','未承認']) {
      const status = canvas.getByText(label).parentElement!;
      await expect(getComputedStyle(status).borderTopWidth).toBe('0px');
      await expect(getComputedStyle(status).backgroundColor).toBe('rgba(0, 0, 0, 0)');
    }
    await expect(canvas.getByRole('button', {name:'担当者で絞り込み中'})).toBeEnabled();
    await expect(canvas.getByRole('alert')).toHaveTextContent('未保存');
  },
};
export const Mobile: StoryObj<typeof meta> = { parameters: { viewport: { defaultViewport: 'mobile1' } } };

export const CurrentView: StoryObj<typeof meta> = {
  render: () => <ScrollableActions component="nav" aria-label="勤怠・給与のメニュー" justifyContent="flex-start"
    sx={{ width: 320 }}>
    <AppButton variant="text" href="#self">マイ勤怠</AppButton>
    <AppButton variant="text" href="#work">勤怠管理</AppButton>
    <AppButton variant="text" href="#salary">給与管理</AppButton>
    <AppButton variant="text" href="#settings" ref={revealCurrentLink} aria-current="page">勤怠・給与設定</AppButton>
  </ScrollableActions>,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const row = canvas.getByRole('navigation');
    const current = canvas.getByRole('link', { current: 'page' });
    for (const width of [320, 220]) {
      row.style.width = width + 'px';
      await waitFor(() => {
        const bounds = row.getBoundingClientRect();
        const link = current.getBoundingClientRect();
        expect(link.left).toBeGreaterThanOrEqual(bounds.left - 1);
        expect(link.right).toBeLessThanOrEqual(bounds.right + 1);
      });
    }
    await expect(current).not.toHaveFocus();
    await expect(current).toHaveStyle({ borderRadius: designTokens.radius.capsule, backgroundColor: designTokens.brand.light });
  },
};
