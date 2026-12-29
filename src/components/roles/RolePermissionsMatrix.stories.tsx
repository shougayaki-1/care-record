import { responsive } from '@/test/responsive';
import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import RolePermissionsMatrix from './RolePermissionsMatrix';
import { EMPTY_PERMISSIONS } from '@/utils/permissions';

const meta = {
  ...responsive,
  title: 'Roles/RolePermissionsMatrix',
  component: RolePermissionsMatrix,
  args: { value: EMPTY_PERMISSIONS, onChange: fn(), isOwner: false },
} satisfies Meta<typeof RolePermissionsMatrix>;
export default meta;
type Story = StoryObj<typeof meta>;

function checkScroll(canvasElement: HTMLElement) {
  const region = within(canvasElement).queryByRole('region', { name: '権限表' });
  if (window.innerWidth < 600) {
    expect(region).toBeNull();
    return;
  }
  if (!region) throw new Error('権限表がありません');
  region.focus();
  expect(region).toHaveFocus();
  region.scrollLeft = region.scrollWidth;
  expect(region.scrollLeft).toBeCloseTo(region.scrollWidth - region.clientWidth, 0);
  if (responsive.globals) console.info('Permissions scroll', window.innerWidth, region.clientWidth, region.scrollLeft);
  region.scrollLeft = 0;
}

export const NonOwner: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    for (const name of ['アカウント管理', 'ロール管理', '事業所削除', 'オーナー移譲']) {
      const checkbox = canvas.getByRole('checkbox', { name });
      await expect(checkbox).toBeDisabled();
      await expect(checkbox).toHaveAccessibleDescription(/オーナーのみ変更できます/);
      await userEvent.click(checkbox, { pointerEventsCheck: 0 });
    }
    await expect(args.onChange).not.toHaveBeenCalled();
    await userEvent.click(canvas.getByRole('checkbox', { name: 'スタッフ管理' }));
    await expect(args.onChange).toHaveBeenCalled();
  },
};
export const Owner: Story = {
  args: { isOwner: true },
  play: async ({ canvasElement }) => {
    checkScroll(canvasElement);
    await expect(within(canvasElement).getByRole('checkbox', { name: 'ロール管理' })).toBeEnabled();
  },
};
export const Disabled: Story = {
  args: { isOwner: true, disabled: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    checkScroll(canvasElement);
    await expect(within(canvas.getByRole('group', { name: 'シフトの作成' })).getByRole('button', { name: '全体' })).toBeDisabled();
  },
};

export const ShiftWriteOptions: Story = {
  args: { isOwner: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    for (const action of ['作成', '編集']) {
      const group = within(canvas.getByRole('group', { name: `シフトの${action}` }));
      await expect(group.getByRole('button', { name: '全体' })).toBeEnabled();
      await expect(group.queryByRole('button', { name: /担当/ })).not.toBeInTheDocument();
    }
    await expect(within(canvas.getByRole('group', { name: 'シフトの閲覧' })).getByRole('button', { name: '担当' })).toBeEnabled();
  },
};

export const LegacyAssignedShiftWrite: Story = {
  args: {
    isOwner: true,
    onChange: fn(),
    value: { ...EMPTY_PERMISSIONS, shifts: { ...EMPTY_PERMISSIONS.shifts, create: 'assigned', edit: 'assigned' } },
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const create = within(canvas.getByRole('group', { name: 'シフトの作成' }));
    const edit = within(canvas.getByRole('group', { name: 'シフトの編集' }));
    for (const group of [create, edit]) {
      const legacy = group.getByRole('button', { name: '担当（対象外）' });
      await expect(legacy).toBeDisabled();
      await expect(legacy).toHaveAttribute('aria-pressed', 'true');
    }
    await expect(args.onChange).not.toHaveBeenCalled();
    await userEvent.click(create.getByRole('button', { name: '×' }));
    await expect(args.onChange).toHaveBeenCalledWith({
      ...args.value,
      shifts: { ...args.value.shifts, create: 'none', edit: 'assigned' },
    });
  },
};

export const BackupWithoutAuditLogs: Story = {
  name: 'バックアップ状況と操作ログを別々に選択',
  args: {
    value: { ...EMPTY_PERMISSIONS, management: { ...EMPTY_PERMISSIONS.management, backupStatus: true } },
    onChange: fn(),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const logs = canvas.getByRole('checkbox', { name: '操作ログ' });
    const backup = canvas.getByRole('checkbox', { name: 'バックアップ状況' });
    await expect(logs).not.toBeChecked();
    await expect(backup).toBeChecked();
    logs.focus();
    await userEvent.keyboard(' ');
    await expect(args.onChange).toHaveBeenCalledWith(expect.objectContaining({
      management: expect.objectContaining({ auditLogs: true, backupStatus: true }),
    }));
  },
};
