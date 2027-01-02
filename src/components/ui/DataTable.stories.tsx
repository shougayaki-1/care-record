import { expect, fn, userEvent, within } from 'storybook/test';
import { AppButton } from './AppButton';
import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Box } from '@mui/material';
import { DataTable } from './DataTable';

type Row = { id: number; name: string; status: string };
const rows: Row[] = [{ id: 1, name: '山田 太郎', status: '有効' }, { id: 2, name: '佐藤 花子', status: '未承認' }];
const columns = [
  { key: 'name', header: '氏名', render: (row: Row) => row.name },
  { key: 'status', header: '状態', render: (row: Row) => row.status },
];

const meta = { title: 'UI/DataTable', component: DataTable<Row>, tags: ['autodocs'], decorators: [(Story) => <Box sx={{ width: 640, maxWidth: '100%' }}><Story /></Box>] } satisfies Meta<typeof DataTable<Row>>;
export default meta;
type Story = StoryObj<typeof meta>;
export const WithRows: Story = { args: { rows, columns, getRowKey: (row) => row.id } };
export const NamedDetails: Story = {
  args: { rows, columns: [...columns, {key:'detail', header:'操作', render:(row:Row) =>
    <AppButton variant="text" aria-label={row.name+'の詳細'} onClick={fn()}>詳細</AppButton>}],
    getRowKey: row=>row.id, onRowClick:fn(), isRowSelected:row=>row.id===1 },
  play: async ({canvasElement,args}) => {
    const canvas = within(canvasElement);
    const detail = canvas.getByRole('button',{name:rows[0].name+'の詳細'});
    await expect(detail.closest('tr')).toHaveAttribute('aria-current','true');
    await expect(detail.closest('tr')).not.toHaveAttribute('tabindex');
    await userEvent.tab();
    await userEvent.tab();
    await expect(detail).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect(args.onRowClick).not.toHaveBeenCalled();
  },
};
export const Empty: Story = { args: { rows: [], columns, getRowKey: (row) => row.id, emptyTitle: '登録がありません' } };

const narrow = {
  parameters: { viewport: { options: { phone: { name: '360px', styles: { width: '360px', height: '800px' } } } } },
  globals: { viewport: { value: 'phone', isRotated: false } },
};
const openMobile = fn();
const mobileArgs = {
  columns,
  getRowKey: (row: Row) => row.id,
  mobileCardRender: (row: Row) => <AppButton onClick={() => openMobile(row)}>{row.name}</AppButton>,
};

export const MobileRows: Story = {
  ...narrow,
  args: { ...mobileArgs, rows: [...rows, { id: 3, name: '職員 C', status: '有効' }], onRowClick: fn(), isRowSelected: row => row.id === 2 },
  play: async ({ canvasElement, args }) => {
    const list = await within(canvasElement).findByRole('list', { name: 'データ一覧' });
    await expect(Array.from(list.children, child => child.getAttribute('role'))).toEqual(['listitem', 'listitem', 'listitem']);
    await expect(within(list).getAllByRole('listitem').map(item => item.textContent)).toEqual(args.rows.map(row => row.name));
    const selectedRow = within(list).getAllByRole('listitem')[1];
    await expect(selectedRow).toHaveAttribute('aria-current', 'true');
    await expect(getComputedStyle(selectedRow).borderLeftWidth).toBe('0px');
    await userEvent.click(within(list).getByRole('button', { name: args.rows[1].name }));
    await expect(openMobile).toHaveBeenCalledWith(args.rows[1]);
    await expect(args.onRowClick).not.toHaveBeenCalled();
    await userEvent.click(within(list).getAllByRole('listitem')[0]);
    await expect(args.onRowClick).toHaveBeenCalledWith(args.rows[0]);
  },
};
export const MobileSingle: Story = {
  ...narrow, args: { ...mobileArgs, rows: rows.slice(0, 1) },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findAllByRole('listitem')).toHaveLength(1);
  },
};
export const MobileEmpty: Story = {
  ...narrow, args: { ...mobileArgs, rows: [], emptyTitle: '登録がありません' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText('登録がありません')).toBeVisible();
    await expect(canvas.queryByRole('list')).toBeNull();
  },
};
export const MobileLoading: Story = {
  ...narrow, args: { ...mobileArgs, rows, loading: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole('status', { name: '読み込み中' })).toBeVisible();
    await expect(canvas.getByRole('progressbar', { name: 'データを読み込み中' })).toBeVisible();
    await expect(canvas.queryByRole('list')).toBeNull();
    await expect(canvas.queryByRole('button')).toBeNull();
  },
};

export const DesktopRows: Story = {
  args: { ...mobileArgs, rows },
  play: async ({ canvasElement }) => {
    const table = within(await within(canvasElement).findByRole('table'));
    await expect(table.getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(['氏名', '状態']);
    await expect(table.getAllByRole('row')).toHaveLength(rows.length + 1);
    await expect(table.getAllByRole('cell').map(cell => cell.textContent)).toEqual(rows.flatMap(row => [row.name, row.status]));
  },
};
