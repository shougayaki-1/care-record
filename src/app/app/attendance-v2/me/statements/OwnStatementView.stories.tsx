import { useState } from 'react';
import { createPortal } from 'react-dom';
import createCache, { type EmotionCache } from '@emotion/cache';
import { CacheProvider } from '@emotion/react';
import { CssBaseline, ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, waitFor, within } from 'storybook/test';
import { OwnStatementView } from './OwnStatementView';
import { ownStatementFixture } from './OwnStatementView.fixture';

const meta = {
  title: 'Attendance V2/自分の給与明細',
  component: OwnStatementView,
  parameters: { layout: 'fullscreen' },
  args: { detail: ownStatementFixture },
} satisfies Meta<typeof OwnStatementView>;
export default meta;
type Story = StoryObj<typeof meta>;

function Viewport({ width }: { width: number }) {
  const [target, setTarget] = useState<{ document: Document; cache: EmotionCache } | null>(null);
  return <>
    <iframe title={`給与明細 ${width}px`} srcDoc="<!doctype html><html lang='ja'><body></body></html>"
      style={{ display: 'block', width, height: 750, border: 0 }}
      onLoad={event => {
        const document = event.currentTarget.contentDocument;
        if (document) setTarget({ document, cache: createCache({ key: 'statement-frame', container: document.head }) });
      }} />
    {target && createPortal(<CacheProvider value={target.cache}><ThemeProvider theme={theme}>
      <CssBaseline /><OwnStatementView detail={ownStatementFixture} />
    </ThemeProvider></CacheProvider>, target.document.body)}
  </>;
}

export const ResponsiveReturnNavigation: Story = {
  render: () => <>{[390, 1280].map(width => <Viewport key={width} width={width} />)}</>,
  play: async ({ canvasElement }) => {
    for (const width of [390, 1280]) {
      const frame = within(canvasElement).getByTitle(`給与明細 ${width}px`) as HTMLIFrameElement;
      const canvas = () => within(frame.contentDocument!.body);
      await waitFor(() => expect(canvas().getByRole('heading', { name: '自分の給与明細' })).toBeVisible());
      const own = canvas().getByRole('link', { name: 'マイ勤怠に戻る' });
      const top = canvas().getByRole('link', { name: '勤怠・給与トップに戻る' });
      await expect(own).toBeVisible();
      await expect(top).toBeVisible();
      await expect(own).toHaveAttribute('href', '/app/attendance-v2/me');
      await expect(top).toHaveAttribute('href', '/app/attendance-v2');
      await expect(own.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      await expect(top.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      await expect(frame.contentDocument!.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      await expect(own.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        canvas().getByLabelText('給与期間の開始月').getBoundingClientRect().top);
      // Observe the actual anchor activation in the isolated frame without
      // navigating to a real account or service.
      let destination = '';
      own.addEventListener('click', event => {
        event.preventDefault();
        destination = (event.currentTarget as HTMLAnchorElement).getAttribute('href') ?? '';
      }, { once: true });
      own.click();
      await expect(destination).toBe('/app/attendance-v2/me');
    }
  },
};
