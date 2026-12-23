import type { Meta, StoryObj } from '@storybook/react';
import { expect, userEvent, within } from 'storybook/test';
import { PayrollCsvHeaderWorkspace } from './PayrollCsvHeaderWorkspace';

const meta = {
  title: 'Attendance V2/Payroll CSV header workspace',
  component: PayrollCsvHeaderWorkspace,
} satisfies Meta<typeof PayrollCsvHeaderWorkspace>;
export default meta;
type Story = StoryObj<typeof meta>;

export const HeaderAndPrecision: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('button', { name: '合成テンプレートを確認する' }));
    const header = canvas.getByRole('textbox', { name: 'CSVの見出し1行' });
    await userEvent.type(header, 'record_id,worked_time,gross_yen');
    await userEvent.click(canvas.getByRole('button', { name: '見出しを確認' }));
    await expect(canvas.getByText('列2：確定実働')).toBeVisible();
    await expect(canvas.getByText('時間の単位と小数桁を指定', { exact: false })).toBeVisible();
    await userEvent.click(canvas.getByRole('combobox', { name: '時間の単位' }));
    await userEvent.click(within(canvasElement.ownerDocument.body).getByRole('option', { name: /^分$/u }));
    await userEvent.click(canvas.getByRole('combobox', { name: '時間の小数桁' }));
    await userEvent.click(within(canvasElement.ownerDocument.body).getByRole('option', { name: /^2桁$/u }));
    await userEvent.click(canvas.getByRole('button', { name: '見出しを確認' }));
    await expect(canvas.getByText('1秒：指定の桁では丸めが必要')).toBeVisible();
    await expect(canvas.getByText('60秒：丸めずに表現可能')).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: '閉じて入力を消去' }));
    await userEvent.click(canvas.getByRole('button', { name: '合成テンプレートを確認する' }));
    await expect(canvas.getByRole('textbox', { name: 'CSVの見出し1行' })).toHaveValue('');
    await expect(canvas.queryByRole('status', { name: '見出しの確認結果' })).not.toBeInTheDocument();
  },
};
