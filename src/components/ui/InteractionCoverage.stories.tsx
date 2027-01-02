import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { useState } from 'react';
import { expect, fireEvent, userEvent, waitFor, within } from 'storybook/test';
import { AiInfoPanel } from './AiInfoPanel';
import { AppButton } from './AppButton';
import { ConfirmProvider, useConfirm } from './ConfirmProvider';
import { MonthField } from './MonthField';

function Controls() {
  const confirm = useConfirm();
  const [result, setResult] = useState('');
  return <>
    <AppButton onClick={async () => {
      const accepted = await confirm({ message: '合成確認', confirmText: '決定' });
      setResult(accepted ? '決定済み' : '中止済み');
    }}>確認を開く</AppButton>
    <span>{result}</span>
    <AiInfoPanel />
    <MonthField label="対象月" required slotProps={{ htmlInput: { min: '2026-01', max: '2026-12' } }} />
  </>;
}

const meta = {
  title: 'UI/InteractionCoverage',
  parameters: { layout: 'fullscreen' },
  render: () => <ConfirmProvider><Controls /></ConfirmProvider>,
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const check: Story['play'] = async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  const body = within(canvasElement.ownerDocument.body);
  const open = canvas.getByRole('button', { name: '確認を開く' });
  open.focus();
  for (const choice of ['キャンセル', '決定']) {
    await userEvent.keyboard('{Enter}');
    const dialog = await body.findByRole('dialog', { name: '確認' });
    await userEvent.click(within(dialog).getByRole('button', { name: choice }));
    await expect(await canvas.findByText(choice === '決定' ? '決定済み' : '中止済み')).toBeVisible();
    await waitFor(() => expect(open).toHaveFocus());
  }

  const help = canvas.getByRole('button', { name: 'AI取込の使い方・注意点' });
  await expect(help).toHaveAttribute('aria-expanded', 'false');
  await expect(canvas.getByText(/1ファイル最大10MB/)).toBeVisible();
  help.focus();
  await userEvent.keyboard('{Enter}');
  await expect(help).toHaveAttribute('aria-expanded', 'true');
  await expect(await canvas.findByText(/Google Vertex AI（Gemini）を使用/)).toBeVisible();
  await expect(await canvas.findByText(/AIの読み取り結果は必ず目視で確認/)).toBeVisible();
  await waitFor(() => expect(canvas.getAllByRole('region')).toHaveLength(1));
  await userEvent.click(help);
  await expect(help).toHaveAttribute('aria-expanded', 'false');

  const month = canvas.getByLabelText<HTMLInputElement>(/^対象月\s*\*?$/);
  const minimum = matchMedia('(any-pointer: coarse), (hover: none)').matches ? 44 : 40;
  await expect(month.getBoundingClientRect().height).toBeGreaterThanOrEqual(minimum);
  await expect(month.validity.valueMissing).toBe(true);
  await fireEvent.change(month, { target: { value: '2026-13' } });
  await expect(month.value).toBe('');
  for (const value of ['2025-12', '2026-01', '2026-12', '2027-01']) {
    await fireEvent.change(month, { target: { value } });
    await expect(month.validity.valid).toBe(value.startsWith('2026'));
  }
  await expect(canvas.getByRole('button', { name: '対象月をカレンダーから選択' })).toBeEnabled();
};

export const Desktop: Story = { play: check };
export const Phone: Story = {
  parameters: { viewport: { options: { phone: { name: '360px', styles: { width: '360px', height: '800px' } } } } },
  globals: { viewport: { value: 'phone', isRotated: false } },
  play: check,
};

// The dialog variant keeps the same readable body text and security guidance.
export const DialogTypography: Story = {
  render: () => <AiInfoPanel variant="dialog" />,
  parameters: { viewport: { options: { phone: { name: '360px', styles: { width: '360px', height: '800px' } } } } },
  globals: { viewport: { value: 'phone', isRotated: false } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const help = canvas.getByRole('button', { name: 'AI取込の使い方・注意点' });
    await userEvent.click(help);
    const explanation = await canvas.findByText(/Google Vertex AI（Gemini）を使用/);
    await expect(explanation).toBeVisible();
    const rootSize = parseFloat(getComputedStyle(explanation.ownerDocument.documentElement).fontSize);
    await expect(parseFloat(getComputedStyle(explanation).fontSize)).toBeCloseTo(rootSize);
    await expect(await canvas.findByText(/AIの読み取り結果は必ず目視で確認/)).toBeVisible();
    await expect(help).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() => expect(canvas.getAllByRole('region')).toHaveLength(1));
  },
};
