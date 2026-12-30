import type { Meta, StoryObj } from '@storybook/react';
import { expect, userEvent, within } from 'storybook/test';
import { SyntheticPayrollEvidencePanel } from './SyntheticPayrollEvidencePanel';

const meta = { title: 'Attendance V2/架空の給与明細', component: SyntheticPayrollEvidencePanel } satisfies Meta<typeof SyntheticPayrollEvidencePanel>;
export default meta;

export const CompareAndInspect: StoryObj<typeof meta> = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(c.getByRole('button', { name: '明細の架空例を見る' }));
    await expect(c.getByRole('heading', { name: /306,150円/ })).toBeVisible();
    await userEvent.click(c.getByRole('button', { name: '訂正前後とCSV' }));
    await expect(c.getByRole('status', { name: '選択した版の差分' })).toHaveTextContent('−2,000円');
    await userEvent.click(c.getByRole('button', { name: '時間（小数2桁）・金額先頭' }));
    await expect(c.getByRole('status', { name: '列の見本' })).toHaveTextContent('実働（時間）：10.00');
    await userEvent.click(c.getByRole('button', { name: 'G0（初版）' }));
    await expect(c.getByRole('status', { name: '列の見本' })).not.toHaveTextContent('10.00');
    await expect(c.getByRole('status', { name: '列の見本' })).toHaveTextContent('実働時間が未確認');
  },
};
