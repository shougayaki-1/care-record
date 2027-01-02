import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, userEvent, within } from 'storybook/test';
import { Stack } from '@mui/material';
import { useState } from 'react';
import { designTokens } from '@/theme';
import { AppTextField, DateTimeField, NumberField, SelectField } from './Fields';

const FieldShowcase = () => {
  const [text, setText] = useState('山田 太郎');
  const [number, setNumber] = useState('1.5');
  const [role, setRole] = useState('staff');
  return <Stack spacing={2} sx={{ width: 360, maxWidth: '100%' }}>
    <AppTextField label="氏名" required value={text} onChange={(event) => setText(event.target.value)} />
    <AppTextField label="自由記述" multiline minRows={3} />
    <AppTextField label="エラー" error helperText="必須項目です" />
    <NumberField label="サービス時間" value={number} onChange={(event) => setNumber(event.target.value)} />
    <DateTimeField label="開始日時" value="2026-06-18T10:00" />
    <SelectField label="権限" value={role} onChange={setRole} options={[{ value: 'staff', label: 'スタッフ' }, { value: 'manager', label: '管理者' }]} />
    <SelectField native label="表示対象" value={role} onChange={setRole} options={[{value:'staff',label:'スタッフ'},{value:'manager',label:'管理者'}]} />
  </Stack>;
};

const meta = { title: 'UI/Fields', component: FieldShowcase, tags: ['autodocs'] } satisfies Meta<typeof FieldShowcase>;
export default meta;
export const AllStates: StoryObj<typeof meta> = {
  play: async ({canvasElement}) => {
    const canvas = within(canvasElement);
    const field = canvas.getByRole('combobox',{name:'表示対象'});
    await expect(field.tagName).toBe('SELECT');
    const target = matchMedia('(any-pointer: coarse), (hover: none)').matches ? designTokens.touch.input : designTokens.desktop.input;
    await expect(field.getBoundingClientRect().height).toBeGreaterThanOrEqual(target);
    await expect(field.getBoundingClientRect().height).toBeLessThanOrEqual(target + 1);
    await userEvent.selectOptions(field,'manager');
    await expect(field).toHaveValue('manager');
    await expect(canvas.getByRole('combobox',{name:/^権限/})).toHaveTextContent('管理者');

    const name = canvas.getByRole<HTMLInputElement>('textbox', { name: /^氏名/ });
    await userEvent.click(name);
    await expect(name).toHaveFocus();
    await expect(name.closest('.MuiOutlinedInput-root')).toHaveStyle({ outlineWidth: '3px', borderRadius: designTokens.radius.capsule });
    await expect(name.labels?.[0]).toHaveStyle({ backgroundColor: designTokens.surface.paper });

    // Independent single- and multiple-line field shapes, including the
    // MUI notched outline which is the actual visible border.
    const notes = canvas.getByRole<HTMLTextAreaElement>('textbox', { name: '自由記述' });
    await expect(notes.tagName).toBe('TEXTAREA');
    const notesRoot = notes.closest('.MuiOutlinedInput-root');
    await expect(notesRoot).toHaveStyle({ borderRadius: '12px' });
    await expect(notesRoot?.querySelector('.MuiOutlinedInput-notchedOutline')).toHaveStyle({ borderRadius: '12px' });
    await userEvent.click(notes);
    await userEvent.type(notes, '訪問時に体調を確認。');
    await expect(notes).toHaveValue('訪問時に体調を確認。');
    await expect(notes).toHaveFocus();
    await expect(notesRoot).toHaveStyle({ outlineWidth: '3px' });
  },
};

