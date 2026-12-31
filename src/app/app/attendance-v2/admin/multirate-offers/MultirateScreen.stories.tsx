import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, userEvent, within } from 'storybook/test';
import type { MultirateView } from '@/features/attendance-v2/multirate/multirateReader';
import { MultirateScreen } from './MultirateScreen';

const casePath = '/app/attendance-v2/admin/ordinary-payroll-candidate/a0000000-0000-4000-8000-000000000104';
const after = 'a0000000-0000-4000-8000-000000000080';
const claimId = 'a0000000-0000-4000-8000-000000000085';
const next = 'a0000000-0000-4000-8000-000000000100';
const choice = { index: 0, claimId };
const page = { after, next: null, choices: [choice] };
const amount = { numerator: '200', denominator: '1' };
const view: MultirateView = {
  status: 'candidate', formalPayroll: false, overlapMode: 'manager-review', roundingMode: 'none',
  exactGross: amount, exactExpenses: { numerator: '0', denominator: '1' }, finalYen: '200', contractBaselines: [],
  lines: [{
    label: '合成訪問手当', kind: 'allowance', date: '2027-01-03', unit: 'visit', quantity: 1, rateYen: '200',
    selected: true, decision: 'selected', exactYen: amount, sourceKind: 'calculated', sourceOrigin: 'native-visit-claim',
    rateLayer: 1, ratePriority: 10, sourceReference: '000000000001', ruleReferences: ['000000000002'],
    factReference: '000000000003', quantityOrigin: 'confirmed-native-visit-claim', closeReference: '000000000004',
  }],
};
const meta = {
  title: 'Attendance V2/複数単価の訪問手当照合', component: MultirateScreen,
  parameters: { layout: 'fullscreen' },
  args: { view, periodFrom: '2027-01-01', periodUntil: '2027-02-01',
    closeVersion: 2, masterReference: '000000000005', sourceReference: '000000000006' },
} satisfies Meta<typeof MultirateScreen>;
export default meta;
type Story = StoryObj<typeof meta>;

async function checkVisitWidths(canvasElement: HTMLElement) {
  const root = canvasElement.ownerDocument.documentElement;
  const originalWidth = canvasElement.style.width;
  const originalSize = root.style.fontSize;
  const overflow: string[] = [];
  try {
    for (const size of ['100%', '200%']) {
      root.style.fontSize = size;
      for (const width of [320, 360, 390, 768, 1024, 1280]) {
        canvasElement.style.width = width + 'px';
        for (const element of canvasElement.querySelectorAll('section, button, a, p, h2, h3')) {
          if (element.scrollWidth > element.clientWidth + 1) {
            overflow.push([size, width, element.textContent?.slice(0, 35), element.scrollWidth, element.clientWidth].join(' '));
          }
        }
      }
    }
  } finally {
    root.style.fontSize = originalSize;
    canvasElement.style.width = originalWidth;
  }
  await expect(overflow).toEqual([]);
}

export const SelectVisit: Story = {
  name: '訪問を選択して次の範囲へ進む',
  args: { visits: { casePath, selected: false, review: { ...page, next, comparison: null } } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const target = casePath + '/multirate?after=' + after + '&visit=' + claimId + '#visit-review';
    await expect(canvas.getByRole('link', { name: '先頭の訪問を照合' })).toHaveAttribute('href', target);
    await expect(canvas.getByRole('link', { name: /個別候補と照合/ })).toHaveAttribute('href', target);
    await expect(canvas.getByRole('link', { name: '次の範囲を確認' }))
      .toHaveAttribute('href', casePath + '/multirate?after=' + next + '#visit-review');
    await checkVisitWidths(canvasElement);
  },
};

export const CompareVisit: Story = {
  name: '確認済み訪問の単価に差がある',
  args: { visits: { casePath, selected: true, review: { ...page, comparison: { ...choice, status: 'ready',
    amount: { numerator: '801', denominator: '4' }, rateYen: '200.25', agrees: false } } } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('status')).toHaveTextContent('単価または金額に差があります');
    await expect(canvas.getByText(/個別候補\s+1件 × 200\.25 円 ＝ 801 \/ 4 円/)).toBeVisible();
    const evidence = canvas.getByRole('link', { name: '個別候補の根拠へ' });
    await expect(evidence).toHaveAttribute('href', casePath + '/allocation-values/' + claimId + '?returnAfter=' + after);
    await userEvent.tab();
    await expect(evidence).toHaveFocus();
    await userEvent.tab();
    await expect(canvas.getByRole('link', { name: 'この明細に戻る' })).toHaveFocus();
    await userEvent.tab();
    const monthly = canvas.getByRole('link', { name: '月全体の算入額を照合' });
    await expect(monthly).toHaveFocus();
    await expect(monthly).toHaveAttribute('href', casePath + '/multirate?coverage=month#visit-review');
    await userEvent.click(canvas.getByText('明細の根拠・適用版'));
    await expect(canvas.getByText(/単価版の照合 000000000002/)).toBeVisible();
    await checkVisitWidths(canvasElement);
  },
};

export const SourceHeld: Story = {
  name: '個別候補だけを保留',
  args: { visits: { casePath, selected: true,
    review: { ...page, comparison: { ...choice, status: 'held', reason: 'policy' } } } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('status')).toHaveTextContent('適用規程と単価を確認できません');
    await expect(canvas.getByText(/控除前総額（原精度）：200 円/)).toBeVisible();
    await expect(canvas.queryByRole('link', { name: '個別候補の根拠へ' })).toBeNull();
    await expect(canvas.getByRole('link', { name: '最初の範囲に戻る' }))
      .toHaveAttribute('href', casePath + '/multirate#visit-review');
    await checkVisitWidths(canvasElement);
  },
};

const zero = { numerator: '0', denominator: '1' };

export const MonthlyBasis: Story = {
  name: '月の全訪問と算入額を照合',
  args: { visits: { casePath, selected: false, review: { ...page, comparison: null },
    monthly: { visits: 1, visitIncluded: amount, otherIncluded: zero, included: amount, excluded: zero, expenses: zero } } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('heading', { name: '割増基礎に含める月額' })).toBeVisible();
    await expect(canvas.getByText(/訪問手当\s+1 件\s+200 円/)).toBeVisible();
    await expect(canvas.getByText(/算入額の合計\s+200 円/)).toBeVisible();
    await expect(canvas.queryByRole('link', { name: '月全体の算入額を照合' })).toBeNull();
    await checkVisitWidths(canvasElement);
  },
};

export const MonthlyHeld: Story = {
  name: '月の照合のみ保留',
  args: { visits: { casePath, selected: false, review: { ...page, comparison: null }, monthly: null } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('status')).toHaveTextContent('月全体の照合を保留しました');
    await expect(canvas.queryByText(/算入額の合計/)).toBeNull();
    await expect(canvas.getByText(/控除前総額（原精度）：200 円/)).toBeVisible();
    await checkVisitWidths(canvasElement);
  },
};
