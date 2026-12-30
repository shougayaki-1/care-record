import { CacheProvider } from '@emotion/react';
import createCache from '@emotion/cache';
import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { useCallback, useState } from 'react';
import { createPortal } from 'react-dom';
import { expect, fireEvent, userEvent, waitFor, within } from 'storybook/test';
import { AppTextField } from '@/components/ui';
import { Box, CssBaseline, ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import { ManualHelpPanel, type ManualHelpPanelCatalog, type ManualHelpPanelGuide } from './ManualHelpPanel';

const guides: readonly ManualHelpPanelGuide[] = [
  {
    id: 'past', screenIds: ['reports.list'], title: '過去の提供記録を探す', summary: '一覧で対象の期間を見直します。',
    steps: [{ id: 1, title: '期間を見る', description: '一覧に表示される、開始日と終了日を確認します。' }],
    faq: [],
  },
  {
    id: 'shift', screenIds: ['shifts.my'], title: '予定を確認する', summary: '月を切り替え、表示中の予定を読みます。',
    steps: [
      { id: 1, title: '表示月を見る', description: 'カレンダーの見出しで、表示している年と月を確認します。' },
      { id: 2, title: 'その日の予定を見る', description: '表示したい日を選び、一覧を確認する手順です。' },
    ],
    faq: [{ question: '予定が見つからないときは？', answer: '表示している年と月をもう一度確認します。' }],
  },
];

const normalize = (text: string) => text.normalize('NFKC').trim().toLowerCase();
const lastInstruction = '表示している年と月をもう一度確認します。';

// The regression story deliberately uses only fictitious static text.
const catalog: ManualHelpPanelCatalog = {
  normalizeManualQuery: normalize,
  searchManual: query => guides.filter(guide => normalize(guide.title + ' ' + guide.summary).includes(normalize(query)))
    .map(guide => ({ guide, stepId: 1, excerpt: guide.summary })),
  manualHref: (guide, step) => `/manual#${guide}/${step}`,
};

function Harness() {
  const [draft, setDraft] = useState('');
  return (
    <Box sx={{ height: '100dvh', minWidth: 0 }}>
      <ManualHelpPanel catalog={catalog} screenId="shifts.my">
        <Box sx={{ p: 1 }}>
          <AppTextField label="練習用のメモ" value={draft} onChange={(event) => setDraft(event.target.value)} />
        </Box>
      </ManualHelpPanel>
    </Box>
  );
}

function FrameContent({ document }: { document: Document }) {
  const [cache] = useState(() => createCache({ key: 'manual-a11y', container: document.head }));
  return createPortal(<CacheProvider value={cache}><ThemeProvider theme={theme}>
    <CssBaseline /><Harness />
  </ThemeProvider></CacheProvider>, document.body);
}

function Fixture() {
  // Use the initial same-origin document. A srcDoc navigation can replace
  // the portal target between React's commit and the start of play().
  const [target, setTarget] = useState<Document | null>(null);
  const attach = useCallback((frame: HTMLIFrameElement | null) => {
    const doc = frame?.contentDocument;
    if (doc) {
      doc.documentElement.lang = 'ja';
      doc.title = '静的ガイドの読みやすさ';
      setTarget(doc);
    }
  }, []);
  return <>
    <iframe
      ref={attach}
      title="静的ガイドの読みやすさ"
      style={{ width: 1280, height: 720, border: 0, display: 'block' }}
    />
    {target && <FrameContent document={target} />}
  </>;
}

const meta = {
  title: 'Manual/Optional help accessibility',
  component: Fixture,
  parameters: { layout: 'fullscreen', a11y: { test: 'error' } },
} satisfies Meta<typeof Fixture>;
export default meta;
type Story = StoryObj<typeof meta>;

async function getFixture(canvasElement: HTMLElement) {
  const frame = within(canvasElement).getByTitle('静的ガイドの読みやすさ') as HTMLIFrameElement;
  const document = await waitFor(() => {
    const current = frame.contentDocument;
    if (!current?.body) throw new Error('Fixture frame is not ready');
    within(current.body).getByRole('button', { name: '操作ガイド' });
    return current;
  });
  const canvas = within(document.body);
  const launcher = canvas.getByRole('button', { name: '操作ガイド' });
  return { frame, document, canvas, launcher, user: userEvent.setup({ document }) };
}

export const KeyboardRecovery: Story = {
  name: 'キーボードと検索解除後のフォーカス復帰',
  play: async ({ canvasElement }) => {
    const { canvas, launcher, user } = await getFixture(canvasElement);
    const work = canvas.getByRole('textbox', { name: '練習用のメモ' });
    await user.type(work, 'draft');
    await user.tab({ shift: true });
    await expect(canvas.getByRole('link', { name: 'マニュアルを別タブで開く' })).toHaveFocus();
    await user.tab({ shift: true });
    await expect(launcher).toHaveFocus();
    await user.keyboard('{Enter}');
    const panel = within(canvas.getByRole('complementary', { name: '操作ガイド' }));
    const search = panel.getByRole('textbox', { name: '操作や困りごとで検索' });
    await waitFor(() => expect(search).toHaveFocus());
    await expect(panel.getAllByRole('listitem')[0]).toHaveTextContent('予定を確認する');

    await user.type(search, '見つからない検索');
    const clear = panel.getByRole('button', { name: '検索を解除' });
    await user.tab();
    await expect(clear).toHaveFocus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(search).toHaveFocus());
    await expect(search).toHaveValue('');
    await user.keyboard('{Escape}');
    await expect(launcher).toHaveFocus();
    await expect(launcher).toHaveAttribute('aria-expanded', 'false');
    await expect(work).toHaveValue('draft');
  },
};

export const JapaneseComposition: Story = {
  name: '日本語変換の確定まで候補とフォーカスを維持',
  play: async ({ canvasElement }) => {
    const { canvas, launcher, user, document } = await getFixture(canvasElement);
    await user.click(launcher);
    const panel = within(canvas.getByRole('complementary', { name: '操作ガイド' }));
    const search = panel.getByRole('textbox', { name: '操作や困りごとで検索' });
    await waitFor(() => expect(search).toHaveFocus());
    await fireEvent.compositionStart(search, { data: '' });
    await fireEvent.input(search, { target: { value: 'よてい' }, data: 'よてい', inputType: 'insertCompositionText', isComposing: true });
    await expect(search).toHaveValue('よてい');
    await expect(panel.queryAllByRole('listitem')).toHaveLength(2);
    // Simulated composition event: native iOS/macOS IME is verified separately.
    await fireEvent(search, new (document.defaultView!.KeyboardEvent)('keydown', {
      key: 'Escape', isComposing: true, bubbles: true, cancelable: true,
    }));
    await expect(search).toHaveFocus();
    await expect(launcher).toHaveAttribute('aria-expanded', 'true');
    await fireEvent.input(search, { target: { value: '予定' }, data: '予定', inputType: 'insertCompositionText', isComposing: true });
    await fireEvent.compositionEnd(search, { data: '予定' });
    await waitFor(() => expect(panel.queryAllByRole('listitem').length).toBe(1));
    await expect(panel.getAllByRole('listitem')[0]).toHaveTextContent('予定を確認する');
    await expect(search).toHaveFocus();
  },
};

export const ReflowAndReachability: Story = {
  name: '狭幅・文字拡大とガイド末尾への到達',
  play: async ({ canvasElement }) => {
    const { frame, document, canvas, launcher, user } = await getFixture(canvasElement);
    const work = canvas.getByRole('textbox', { name: '練習用のメモ' });
    await user.type(work, 'draft');
    await user.click(launcher);
    const aside = canvas.getByRole('complementary', { name: '操作ガイド' });
    const panel = within(aside);
    await user.click(panel.getByRole('button', { name: '予定を確認するの手順を読む' }));
    const heading = panel.getByRole('heading', { name: '予定を確認する' });
    await waitFor(() => expect(heading).toHaveFocus());
    await expect(panel.getByRole('link', { name: '別タブで開く' })).toHaveAttribute('href', '/manual#shift/1');
    const end = panel.getByText(lastInstruction);
    const viewport = document.defaultView!;

    // Iframe dimensions exercise actual CSS media/container queries.
    // 200% text and reduced visible height are simulations, not native browser zoom/keyboard.
    const sizes = [[1280, 720, 16], [1024, 640, 32], [768, 640, 32], [390, 640, 16], [360, 640, 32], [320, 640, 32], [390, 340, 32]] as const;
    try {
      for (const [width, height, textSize] of sizes) {
        frame.style.width = width + 'px';
        frame.style.height = height + 'px';
        document.documentElement.style.fontSize = textSize + 'px';
        await waitFor(() => expect(viewport.innerWidth).toBe(width));
        await expect(document.documentElement.scrollWidth, width + 'px horizontal overflow').toBeLessThanOrEqual(width);
        for (const action of [...panel.getAllByRole('button'), ...panel.getAllByRole('link')]) {
          const rect = action.getBoundingClientRect();
          await expect(rect.left, action.textContent ?? '').toBeGreaterThanOrEqual(-0.5);
          await expect(rect.right, action.textContent ?? '').toBeLessThanOrEqual(width + 0.5);
        }
        end.scrollIntoView({ block: 'end', inline: 'nearest' });
        await waitFor(() => {
          // All clipping ancestors matter: the panel may be visible while the
          // scrollport inside it has collapsed to zero height.
          const bounds = end.getBoundingClientRect();
          let visibleTop = 0;
          let visibleBottom: number = height;
          for (let ancestor = end.parentElement; ancestor; ancestor = ancestor.parentElement) {
            if (/^(auto|scroll|hidden|clip)$/.test(viewport.getComputedStyle(ancestor).overflowY)) {
              const rect = ancestor.getBoundingClientRect();
              visibleTop = Math.max(visibleTop, rect.top + ancestor.clientTop);
              visibleBottom = Math.min(visibleBottom, rect.top + ancestor.clientTop + ancestor.clientHeight);
            }
            if (ancestor === aside) break;
          }
          if (bounds.height <= 0 || bounds.top < visibleTop - 1 || bounds.bottom > visibleBottom + 1) {
            throw new Error('Guide end remains clipped at ' + width + '×' + height + ' / ' + textSize + 'px text');
          }
        });
      }
    } finally {
      frame.style.width = '1280px';
      frame.style.height = '720px';
      document.documentElement.style.fontSize = '';
    }
    await user.click(panel.getByRole('button', { name: '閉じる' }));
    await expect(launcher).toHaveFocus();
    await expect(work).toHaveValue('draft');
  },
};
