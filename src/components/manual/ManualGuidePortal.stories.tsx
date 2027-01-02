import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, within } from 'storybook/test';
import { ManualGuidePortal } from './ManualGuidePortal';

const meta = {
  title: 'Manual/StaticGuidePortal',
  component: ManualGuidePortal,
  args: { hidden: false, hash: '' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof ManualGuidePortal>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SearchEntry: Story = {
  play: async ({ canvas }) => {
    const heading = canvas.getByRole('heading', { level: 1, name: '操作ガイド' });
    const style = getComputedStyle(heading);
    const rootSize = parseFloat(getComputedStyle(heading.ownerDocument.documentElement).fontSize);
    await expect(parseFloat(style.fontSize)).toBeCloseTo(rootSize * 1.125);
    await expect(style.fontWeight).toBe('500');
  },
};
export const DirectStep: Story = { args: { hash: '#past/2' } };
export const UnknownGuide: Story = { args: { hash: '#unknown-guide/1' } };

export const HolidayPracticeEntry: Story = {
  args: { hash: '#holiday/2' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'この手順を練習する' }));
    const scene = within(canvas.getByRole('region', { name: '読み取りの練習' }));
    await userEvent.click(scene.getByRole('button', { name: '振替・代休（2日）' }));
    await expect(scene.getAllByRole('listitem')).toHaveLength(2);
    await expect(scene.getByRole('link', { name: '次の練習' })).toHaveAttribute('href', '#holiday/3');
  },
};
export const PlanPracticeEntry: Story = {
  args: { hash: '#plan/3' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'この手順を練習する' }));
    const scene = within(canvas.getByRole('region', { name: '読み取りの練習' }));
    await userEvent.click(scene.getByRole('button', { name: '08:00〜09:00' }));
    await expect(scene.getByRole('status')).toHaveTextContent('08:00〜09:00が予定から外れ');
  },
};

export const FindByAudienceAndCategory: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByText('対象者・分類で絞る'));
    const field = canvas.getByRole('combobox', { name: 'ガイドの分類' });
    const chooser = within(field.ownerDocument.body);
    await userEvent.click(field);
    await userEvent.click(chooser.getByRole('option', { name: '内勤' }));
    await expect(canvas.getByRole('link', { name: /自分の内勤履歴を月ごとに見る/ })).toHaveAttribute('href', '#internal-work-month/1');
  },
};

export const ReadOvernightExample: Story = {
  args: { hash: '#overnight-notation/2' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'この手順を練習する' }));
    const scene = within(canvas.getByRole('region', { name: '読み取りの練習' }));
    await userEvent.click(scene.getByRole('button', { name: '4月30日' }));
    await expect(scene.getByRole('status')).toHaveTextContent('開始日');
    await userEvent.click(scene.getByRole('button', { name: '5月1日' }));
    await expect(scene.getByRole('status')).toHaveTextContent('終了は5月1日9時');
  },
};

export const EmptySearchRecovery: Story = {
  play: async ({ canvas, userEvent }) => {
    const input = canvas.getByRole('searchbox');
    await userEvent.type(input, '該当しないキーワード');
    await expect(canvas.getByRole('status')).toHaveTextContent('0件');
    await userEvent.click(canvas.getByRole('button', { name: '検索をクリア' }));
    await expect(input).toHaveFocus();
  },
};

export const HistoryWithHelp: Story = {
  args: { hash: '#internal-work-month/1' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'この手順を練習する' }));
    await userEvent.click(canvas.getByRole('button', { name: '操作ガイド' }));
    await expect(canvas.getByRole('region', { name: '読み取りの練習' })).toBeVisible();
  },
};

export const ArticleWithoutAnExercise: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(canvas.getByRole('searchbox'), '職種');
    const articles = within(canvas.getByRole('region', { name: '関連する資料' }));
    await expect(articles.getByRole('link', { name: /職員・アカウント管理：職員/ })).toHaveAttribute('href', '#article-staff');
  },
};
