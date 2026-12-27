import { useState } from 'react';

import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Box, Stack, Typography } from '@mui/material';
import { expect, fn, within } from 'storybook/test';
import { AppButton } from './AppButton';
import { DateTimeField, NumberField, AppTextField } from './Fields';
import { PageLayout, SectionCard } from './Layout';
import { MultiSelectField } from './SelectionFields';

import { UnitAdornment } from './UnitAdornment';
import { RecordFormHeader, RecordFormBody, RecordFormDialog } from './RecordFormLayout';

const meta = { title: 'UI/RecordFormLayout', component: RecordFormDialog, args: { open: true, title: '記録の確認・承認', onClose: fn() }, parameters: { layout: 'fullscreen' } } satisfies Meta<typeof RecordFormDialog>;
export default meta;
type Story = StoryObj<typeof meta>;
const actions = <><AppButton size="small" intent="secondary" variant="text">キャンセル</AppButton><AppButton size="small">原本と照合して確認済みにする</AppButton></>;
const fields = <>
  <SectionCard><Typography component="h3" variant="subtitle2" gutterBottom>基本情報</Typography><AppTextField label="件名" defaultValue="会議" /></SectionCard>
  <SectionCard><Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}><DateTimeField label="開始日時" defaultValue="2026-10-02T09:00" /><DateTimeField label="終了日時" defaultValue="2026-10-02T10:00" /></Stack></SectionCard>
  <SectionCard><NumberField label="時間" value="1" onChange={fn()} slotProps={{ input: { endAdornment: <UnitAdornment>時間</UnitAdornment> } }} /></SectionCard>
  <SectionCard><AppTextField label="メモ" multiline minRows={25} /></SectionCard>
</>;
export const Dialog: Story = {
  args: { actions, children: fields },
  play: async ({ canvasElement }) => {
    const dialog = within(canvasElement.ownerDocument.body).getByRole('dialog', { name: '記録の確認・承認' });
    const group = within(dialog).getByRole('group', { name: '記録操作' });
    await expect(group.closest('.MuiDialogActions-root')).toBeNull();
    const body = dialog.querySelector('.MuiDialogContent-root')!.firstElementChild as HTMLElement;
    const before = group.getBoundingClientRect().top;
    body.scrollTop = body.scrollHeight;
    await expect(group.getBoundingClientRect().top).toBe(before);
    await expect(body.scrollTop).toBeGreaterThan(0);
    await expect(dialog.scrollWidth).toBe(dialog.clientWidth);
  },
};
export const Processing: Story = { args: { actions: <AppButton loading size="small">保存</AppButton>, children: fields, loading: true } };
export const Page: Story = { args: { children: fields }, render: (args) => <Box sx={{ height: 600 }}><PageLayout><RecordFormHeader title={args.title} onClose={args.onClose} actions={actions} /><RecordFormBody>{fields}</RecordFormBody></PageLayout></Box> };

function InvalidOnSubmitFixture() {
  const [attempt, setAttempt] = useState(0);
  return <Box sx={{ width: 375, height: 360 }}>
    <PageLayout>
      <RecordFormHeader title="提供記録" onClose={() => {}} actions={<AppButton size="small" onClick={() => setAttempt((previous) => previous + 1)}>送信</AppButton>} />
      <RecordFormBody invalidSubmission={attempt}>
        <Box sx={{ height: 800 }} />
        <Box data-testid="invalid-field" data-record-invalid={attempt ? '担当スタッフ' : undefined}>
          <AppTextField label="担当スタッフ" error={!!attempt} helperText={attempt ? '選択してください' : undefined} />
        </Box>
        <Box data-record-invalid={attempt ? '提供時間' : undefined}>
          <AppTextField label="提供時間" error={!!attempt} />
        </Box>
      </RecordFormBody>
    </PageLayout>
  </Box>;
}

export const InvalidOnSubmit: Story = {
  args: { children: null },

  render: () => <InvalidOnSubmitFixture />,
  play: async ({ canvasElement, userEvent }) => {
    const canvas = within(canvasElement);
    const submit = canvas.getByRole('button', { name: '送信' });
    const scrollBody = canvas.getByTestId('invalid-field').parentElement!.parentElement!.parentElement!;
    const headerTop = submit.getBoundingClientRect().top;
    await expect(scrollBody.scrollTop).toBe(0);
    await userEvent.click(submit);
    await expect(canvas.getByRole('textbox', { name: '担当スタッフ' })).toHaveFocus();
    await expect(canvas.getByText('選択してください')).toBeVisible();
    await expect(scrollBody.scrollTop).toBeGreaterThan(0);
    await userEvent.click(canvas.getByRole('button', { name: '2. 提供時間' }));
    await expect(canvas.getByRole('textbox', { name: '提供時間' })).toHaveFocus();
    await expect(submit.getBoundingClientRect().top).toBe(headerTop);
  },
};

const wrappedStaffNames = Array.from({ length: 18 }, (_, index) => `合成テスト用の担当スタッフ ${index + 1}`);

function WrappedStaffFixture() {
  const [attempt, setAttempt] = useState(0);
  return <Box sx={{ width: 320, height: 325 }}>
    <PageLayout>
      <RecordFormHeader title="提供記録" onClose={() => {}} actions={<AppButton size="small" onClick={() => setAttempt((previous) => previous + 1)}>送信</AppButton>} />
      <RecordFormBody invalidSubmission={attempt}>
        <Box data-testid="wrapped-staff" data-record-invalid={attempt ? '' : undefined}>
          <MultiSelectField required label="担当スタッフ" options={wrappedStaffNames} value={wrappedStaffNames} onChange={() => {}} getOptionLabel={(staff) => staff} getOptionValue={(staff) => staff} error={!!attempt} helperText={attempt ? '担当スタッフを確認してください' : undefined} />
        </Box>
      </RecordFormBody>
    </PageLayout>
  </Box>;
}

export const InvalidWrappedStaff: Story = {
  args: { children: null },
  render: () => <WrappedStaffFixture />,
  play: async ({ canvasElement, userEvent }) => {
    const canvas = within(canvasElement);
    const submit = canvas.getByRole('button', { name: '送信' });
    const wrapper = canvas.getByTestId('wrapped-staff');
    const body = wrapper.parentElement!.parentElement!.parentElement!;
    const staffInput = canvas.getByRole('combobox', { name: '担当スタッフ' });
    const headerTop = submit.getBoundingClientRect().top;
    await expect(wrapper.getBoundingClientRect().top).toBeLessThan(body.getBoundingClientRect().bottom);
    await expect(staffInput.getBoundingClientRect().top).toBeGreaterThan(body.getBoundingClientRect().bottom);
    await userEvent.click(submit);
    await expect(staffInput).toHaveFocus();
    await expect(staffInput.getBoundingClientRect().top).toBeGreaterThanOrEqual(body.getBoundingClientRect().top);
    await expect(staffInput.getBoundingClientRect().bottom).toBeLessThanOrEqual(body.getBoundingClientRect().bottom);
    await expect(submit.getBoundingClientRect().top).toBe(headerTop);
  },
};
