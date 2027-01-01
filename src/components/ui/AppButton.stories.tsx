import { responsive } from '@/test/responsive';
import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import SaveIcon from '@mui/icons-material/Save';
import { Box, Button, IconButton, Stack } from '@mui/material';
import { getContrastRatio } from '@mui/material/styles';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import AssignmentReturnIcon from '@mui/icons-material/AssignmentReturn';
import SendIcon from '@mui/icons-material/Send';
import { expect, userEvent, within } from 'storybook/test';
import theme, { designTokens } from '@/theme';
import { InnerPageHeader, ScrollableActions } from './Layout';
import { AppButton } from './AppButton';
import DeleteIcon from '@mui/icons-material/Delete';
import { RecordFormHeader } from './RecordFormLayout';

const meta = {
  ...responsive, title: 'UI/AppButton', component: AppButton, tags: ['autodocs'], args: { children: '保存する' } } satisfies Meta<typeof AppButton>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Primary: Story = {};
export const Loading: Story = { args: { loading: true } };
export const Disabled: Story = { args: { disabled: true } };
export const WithIcon: Story = { args: { startIcon: <SaveIcon /> } };
export const Intents: Story = {
  render: () => <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">{(['primary', 'secondary', 'success', 'warning', 'danger'] as const).map((intent) => <AppButton key={intent} intent={intent}>{intent}</AppButton>)}</Stack>,
};

export const SecondaryStates: Story = {
  render: () => (
    <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
      <AppButton>保存</AppButton>
      <AppButton intent="secondary">戻る</AppButton>
      <AppButton intent="secondary" variant="text">キャンセル</AppButton>
      <AppButton intent="secondary" disabled>無効</AppButton>
    </Stack>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const contained = canvas.getByRole('button', { name: '保存' });
    const outlined = canvas.getByRole('button', { name: '戻る' });
    const text = canvas.getByRole('button', { name: 'キャンセル' });
    const containedStyle = getComputedStyle(contained);
    await expect(containedStyle.borderRadius).toBe(designTokens.radius.capsule);
    await expect(containedStyle.backgroundColor).toBe('rgb(34, 85, 204)');
    await expect(getComputedStyle(outlined).borderStyle).toBe('solid');
    await expect(getContrastRatio(containedStyle.color, containedStyle.backgroundColor)).toBeGreaterThanOrEqual(4.5);
    for (const button of [outlined, text]) {
      await expect(getContrastRatio(getComputedStyle(button).color, 'rgb(255, 255, 255)')).toBeGreaterThanOrEqual(4.5);
    }
    await expect(getContrastRatio(getComputedStyle(outlined).borderColor, 'rgb(255, 255, 255)')).toBeGreaterThanOrEqual(3);
    await expect(canvas.getByRole('button', { name: '無効' })).toBeDisabled();
    await userEvent.hover(contained);
    await expect(getContrastRatio(theme.palette.primary.contrastText, theme.palette.primary.dark)).toBeGreaterThanOrEqual(4.5);
    await userEvent.unhover(contained);
    for (const button of [contained, outlined, text]) {
      await userEvent.tab();
      await expect(button).toHaveFocus();
      await expect(getComputedStyle(button).outlineStyle).not.toBe('none');
    }
  },
};


const recordActions = (
  <ScrollableActions aria-label="記録操作" role="group" tabIndex={0}>
    <Button variant="contained" color="success" size="small" startIcon={<CheckCircleIcon />}>承認</Button>
    <AppButton intent="warning" size="small" startIcon={<AssignmentReturnIcon />}>承認取消</AppButton>
    <Button variant="outlined" size="small" startIcon={<SaveIcon />}>変更を保存</Button>
    <AppButton variant="outlined" size="small" startIcon={<SaveIcon />}>下書き</AppButton>
    <AppButton size="small" startIcon={<SendIcon />}>送信</AppButton>
  </ScrollableActions>
);

function recordHeaderStory(width: number): Story {
  return {
    parameters: { layout: 'fullscreen', ...responsive.parameters },
    render: () => <Box sx={{ width, maxWidth: '100%' }}><InnerPageHeader title="記録の確認・承認" actions={recordActions} /></Box>,
    play: async ({ canvasElement }) => {
      const canvas = within(canvasElement);
      const row = canvas.getByRole('group', { name: '記録操作' });
      const buttons = canvas.getAllByRole('button');
      await expect(buttons.map(button => button.textContent)).toEqual(['承認', '承認取消', '変更を保存', '下書き', '送信']);
      for (const button of buttons) {
        await expect(getComputedStyle(button).whiteSpace).toBe('nowrap');
        await expect(getComputedStyle(button).flexShrink).toBe('0');
        // Measure the actual label, excluding the icon, to catch Japanese line breaks.
        for (const node of button.childNodes) {
          if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          const tops = new Set(Array.from(range.getClientRects(), (rect) => Math.round(rect.top)));
          await expect(tops.size).toBe(1);
        }
        const target = matchMedia('(any-pointer: coarse), (hover: none)').matches ? designTokens.touch.button : designTokens.desktop.button;
        await expect(button.getBoundingClientRect().height).toBe(target);
      }
      await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth);
      if (width <= 375) await expect(row.scrollWidth).toBeGreaterThan(row.clientWidth);
      if (width === 1280 && window.innerWidth >= 1200) await expect(row.scrollWidth).toBe(row.clientWidth);
      if (row.scrollWidth > row.clientWidth) {
        await expect(buttons[0].getBoundingClientRect().left).toBeGreaterThanOrEqual(row.getBoundingClientRect().left - 1);
        row.scrollLeft = row.scrollWidth;
        await expect(row.scrollLeft).toBeGreaterThan(0);
        await expect(buttons.at(-1)!.getBoundingClientRect().right).toBeLessThanOrEqual(row.getBoundingClientRect().right + 1);
        row.scrollLeft = 0;
      } else {
        await expect(buttons.at(-1)!.getBoundingClientRect().right).toBeLessThanOrEqual(row.getBoundingClientRect().right + 1);
      }
      row.focus();
      for (const button of buttons) {
        await userEvent.tab();
        await expect(button).toHaveFocus();
        await expect(button).toHaveAccessibleName(button.textContent!);
        const rect = button.getBoundingClientRect();
        const viewport = row.getBoundingClientRect();
        await expect(rect.right).toBeGreaterThan(viewport.left);
        await expect(rect.left).toBeLessThan(viewport.right);
        if (responsive.globals && (rect.left < viewport.left - 1 || rect.right > viewport.right + 1)) {
          console.info('Partially clipped on focus', window.innerWidth, width, button.textContent, rect.left, rect.right, viewport.left, viewport.right);
        }
      }
    },
  };
}

export const RecordHeader240: Story = recordHeaderStory(240);
export const RecordHeader320: Story = recordHeaderStory(320);
export const RecordHeader375: Story = recordHeaderStory(375);
export const RecordHeaderDesktop: Story = recordHeaderStory(1280);

// The five-button stress fixture above deliberately combines mutually exclusive states.
// Model the reachable groups from record/[clientId]/page.tsx with its real header and icons.
const remove = <IconButton aria-label="記録を削除" color="error"><DeleteIcon /></IconButton>;
const save = <AppButton variant="outlined" size="small" startIcon={<SaveIcon />}>変更を保存</AppButton>;
const draftActions = <>
  <AppButton variant="outlined" size="small" startIcon={<SaveIcon />}>下書き</AppButton>
  <AppButton size="small" startIcon={<SendIcon />} sx={{ fontWeight: 'bold' }}>送信</AppButton>
</>;

function normalRecord(title: string, actions: React.ReactNode, labels: string[]): Story {
  return {
    parameters: { layout: 'fullscreen', ...responsive.parameters },
    render: () => <RecordFormHeader title={title} actions={actions} onClose={() => {}} />,
    play: async ({ canvasElement }) => {
      const canvas = within(canvasElement);
      const row = canvas.getByRole('group', { name: '記録操作' });
      const controls = within(row).getAllByRole('button');
      await expect(controls).toHaveLength(labels.length);
      canvas.getByRole('button', { name: '閉じる' }).focus();
      await userEvent.tab();
      await expect(row).toHaveFocus();
      const route = [...controls.keys(), ...Array.from(controls.keys()).reverse().slice(1)];
      for (const [step, index] of route.entries()) {
        const button = controls[index];
        await userEvent.tab({ shift: step >= controls.length });
        await expect(button).toHaveFocus();
        await expect(button).toHaveAccessibleName(labels[index]);
        const bounds = row.getBoundingClientRect();
        const rect = button.getBoundingClientRect();
        await expect(rect.left).toBeGreaterThanOrEqual(bounds.left - 1);
        await expect(rect.right).toBeLessThanOrEqual(bounds.right + 1);
        await expect(rect.right).toBeLessThanOrEqual(window.innerWidth + 1);
      }
    },
  };
}

export const NormalRecordDraft = normalRecord('記録を修正', <>{remove}{draftActions}</>, ['記録を削除', '下書き', '送信']);
export const NormalRecordPending = normalRecord('記録の確認・承認', <>
  {remove}
  <AppButton intent="success" size="small" startIcon={<CheckCircleIcon />}>承認</AppButton>
  {save}
</>, ['記録を削除', '承認', '変更を保存']);
export const NormalRecordApproved = normalRecord('承認済の記録',
  <AppButton intent="warning" size="small" startIcon={<AssignmentReturnIcon />}>承認取消</AppButton>, ['承認取消']);
export const NormalRecordNew = normalRecord('合成の長い利用者名の折り返しを確認するための表示例 様', draftActions, ['下書き', '送信']);
