import { expect, userEvent, waitFor, within } from 'storybook/test';
import { designTokens } from '@/theme';
import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Typography } from '@mui/material';
import { useState } from 'react';
import { AppButton } from './AppButton';
import { AppDialog } from './AppDialog';

const DialogShowcase = ({ fullScreen, initiallyOpen=true }: { fullScreen?: boolean; initiallyOpen?: boolean }) => {
  const [open, setOpen] = useState(initiallyOpen);
  return <><AppButton onClick={() => setOpen(true)}>確認を開く</AppButton><AppDialog fullScreen={fullScreen} open={open} onClose={() => setOpen(false)} title="保存の確認" actions={<><AppButton variant="text" intent="secondary" onClick={() => setOpen(false)}>キャンセル</AppButton><AppButton onClick={() => setOpen(false)}>保存する</AppButton></>}><Typography>変更内容を保存しますか？</Typography></AppDialog></>;
};

const meta = { title: 'UI/AppDialog', component: DialogShowcase, tags: ['autodocs'] } satisfies Meta<typeof DialogShowcase>;
export default meta;
export const Confirmation: StoryObj<typeof meta> = {};


export const Keyboard: StoryObj<typeof meta> = {
  args: { initiallyOpen: false },
  play: async ({canvasElement}) => {
    const opener = within(canvasElement).getByRole('button',{name:'確認を開く'});
    await userEvent.tab();
    await expect(opener).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    const screen = within(document.body);
    await waitFor(() => expect(screen.getByRole('dialog', { name: '保存の確認' })).toBeVisible());
    await userEvent.keyboard('{Escape}');
    await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
    await expect(opener).toHaveFocus();
  },
};

export const ThemeRadius: StoryObj<typeof meta> = {
  args: { fullScreen: false },
  play: async () => {
    const dialog = await within(document.body).findByRole('dialog');
    await expect(dialog).toHaveStyle({ borderRadius: `${designTokens.radius.dialog}px` });
  },
};

export const FullScreen: StoryObj<typeof meta> = {
  args: { fullScreen: true },
  play: async () => {
    const dialog = await within(document.body).findByRole('dialog');
    await expect(dialog).toHaveStyle({ borderRadius: '0px' });
  },
};
