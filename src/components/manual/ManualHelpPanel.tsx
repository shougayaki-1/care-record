'use client';

import { useId, useLayoutEffect, useRef, useState, type CompositionEvent, type ReactNode, type RefObject } from 'react';
import { AppButton } from '@/components/ui/AppButton';
import { AppTextField } from '@/components/ui/Fields';
import { Box, Stack, Typography } from '@/components/ui/mui';
import { selectManualHelpSuggestions } from './manualHelpSuggestions';

export interface ManualHelpPanelGuide {
  id: string;
  title: string;
  summary: string;
  screenIds: readonly string[];
  steps: readonly { id: number; title: string; description: string }[];
  faq: readonly { question: string; answer: string }[];
}

export interface ManualHelpPanelHit {
  guide: ManualHelpPanelGuide;
  stepId: number;
  excerpt: string;
}

/** Pass the pure, public #723 catalog helpers; the panel has no catalog of its own. */
export interface ManualHelpPanelCatalog {
  searchManual: (query: string) => readonly ManualHelpPanelHit[];
  normalizeManualQuery: (query: string) => string;
  searchArticles?: (query: string) => readonly { title: string; href: string }[];
  manualHref: (id: string, stepId: number) => string;
}

export interface ManualHelpPanelProps {
  children: ReactNode;
  catalog: ManualHelpPanelCatalog;
  /** Declared UI category, e.g. "reports.list"; never pass a URL or a record ID. */
  screenId?: string;
}

type HelpLocation = { kind: 'list'; returnTo: string | null } | { kind: 'detail'; id: string; readingStep?: number; returnFromReading?: boolean };

// Override the theme's single-line buttons only in help, never in the host view.
const wrapHelpActions = {
  '& .MuiButton-root': { maxWidth: '100%', whiteSpace: 'normal', overflowWrap: 'anywhere' },
} as const;

const wide = '@container manual-help (min-width: 64rem)';

/** Optional, read-only help. The work area stays mounted across all help actions. */
export function ManualHelpPanel({ children, catalog, screenId }: ManualHelpPanelProps) {
  const panelId = useId();
  const launcherRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    if (open) searchRef.current?.focus({ preventScroll: true });
  }, [open]);

  function closePanel() {
    setOpen(false);
    launcherRef.current?.focus({ preventScroll: true });
  }

  return (
    <Stack spacing={1} sx={{ minWidth: 0, height: '100%', containerType: 'inline-size', containerName: 'manual-help' }}>
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center" sx={wrapHelpActions}>
        <AppButton ref={launcherRef} variant="outlined" intent="secondary" aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={open ? closePanel : () => setOpen(true)}>
          操作ガイド
        </AppButton>
        <AppButton href="/manual" target="_blank" rel="noopener noreferrer" variant="text" intent="secondary">マニュアルを別タブで開く</AppButton>
      </Stack>
      <Box sx={{ display: 'flex', flexDirection: 'column', [wide]: { flexDirection: 'row' }, gap: 1, flex: 1, minHeight: 0, minWidth: 0 }}>
        {/* On a phone, the open panel immediately follows its launcher, even above a long article.
            On a wide host, keep the article on the left and contextual help on the right. */}
        {open && <ManualHelpContents key={screenId} panelId={panelId} catalog={catalog} screenId={screenId} onClose={closePanel} searchRef={searchRef} />}
        <Box sx={{ flex: '1 1 auto', [wide]: { flex: '1 1 0', order: -1 }, minWidth: 0, minHeight: 0, overflow: 'auto' }}>{children}</Box>
      </Box>
    </Stack>
  );
}

function ManualHelpContents({ panelId, catalog, screenId, onClose, searchRef }: {
  panelId: string;
  catalog: ManualHelpPanelCatalog;
  screenId?: string;
  onClose: () => void;
  searchRef: RefObject<HTMLInputElement | null>;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const listScrollTop = useRef(0);
  const detailTitleRef = useRef<HTMLHeadingElement>(null);
  const stepTitleRef = useRef<HTMLHeadingElement>(null);
  const readLauncherRef = useRef<HTMLButtonElement>(null);
  const composing = useRef(false);
  const [expanded, setExpanded] = useState(false);
  const [typedQuery, setTypedQuery] = useState('');
  const [query, setQuery] = useState('');
  const [location, setLocation] = useState<HelpLocation>({ kind: 'list', returnTo: null });
  const originRef = useRef<HTMLButtonElement>(null);
  const hasQuery = catalog.normalizeManualQuery(query).length !== 0;
  const matches = catalog.searchManual(query);
  const { suggested, rest } = selectManualHelpSuggestions(matches, hasQuery, screenId);
  const articleMatches = hasQuery && location.kind === 'list' ? catalog.searchArticles?.(query) ?? [] : [];
  const selected = location.kind === 'detail' ? matches.find((hit) => hit.guide.id === location.id) : undefined;

  const readingIndex = location.kind === 'detail' && location.readingStep !== undefined
    ? selected?.guide.steps.findIndex(step => step.id === location.readingStep) ?? -1 : -1;
  const readingStep = readingIndex >= 0 ? selected?.guide.steps[readingIndex] : undefined;

  useLayoutEffect(() => {
    // Keep reading position inside the panel; the surrounding article must not jump.
    if (location.kind === 'detail') {
      if (panelRef.current) panelRef.current.scrollTop = 0;
      const target = location.readingStep !== undefined ? stepTitleRef.current
        : location.returnFromReading ? readLauncherRef.current : detailTitleRef.current;
      target?.focus({ preventScroll: true });
      // Move only this scroll container, never the adjacent article.
      const pane = panelRef.current;
      if (target && pane) {
        const offset = target.getBoundingClientRect().top - pane.getBoundingClientRect().top;
        if (offset < 0 || offset + target.offsetHeight > pane.clientHeight) pane.scrollTop += offset;
      }
    } else if (location.returnTo && originRef.current) {
      if (panelRef.current) panelRef.current.scrollTop = listScrollTop.current;
      originRef.current.focus({ preventScroll: true });
    } else if (location.returnTo) searchRef.current?.focus();
  }, [location, searchRef]);

  function returnToList() {
    setLocation({ kind: 'list', returnTo: selected?.guide.id ?? null });
  }

  function readStep(id?: number) {
    if (!selected) return;
    setLocation({ kind: 'detail', id: selected.guide.id, readingStep: id, returnFromReading: id === undefined });
  }
  function openGuide(hit: ManualHelpPanelHit) {
    listScrollTop.current = panelRef.current?.scrollTop ?? 0;
    setLocation({ kind: 'detail', id: hit.guide.id });
  }

  function renderHits(hits: readonly ManualHelpPanelHit[]) {
    return (
      <Stack component="ul" spacing={1} sx={{ m: 0, p: 0, listStyle: 'none' }}>
        {hits.map((hit) => (
          <Box component="li" key={hit.guide.id} sx={{ py: 1, borderBottom: 1, borderColor: 'divider' }}>
            <Typography component="h4" variant="subtitle1" fontWeight={600}>{hit.guide.title}</Typography>
            <Typography variant="body2" color="text.secondary">{hasQuery ? hit.excerpt : hit.guide.summary}</Typography>
            <AppButton ref={location.kind === 'list' && location.returnTo === hit.guide.id ? originRef : undefined} aria-label={`${hit.guide.title}の手順を読む`} variant="text" intent="secondary" sx={{ px: 0 }} onClick={() => openGuide(hit)}>手順を読む</AppButton>
          </Box>
        ))}
      </Stack>
    );
  }

  return (
    <Box
      id={panelId}
      ref={panelRef}
      component="aside"
      aria-labelledby={titleId}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        event.stopPropagation();
        if (readingStep) readStep();
        else if (selected) returnToList();
        else onClose();
      }}
      sx={{
        ...wrapHelpActions,
        flexShrink: 0,
        width: '100%',
        maxWidth: '100%',
        maxHeight: expanded ? '72dvh' : '48dvh',
        [wide]: { width: 'clamp(368px, 29.4cqw, 448px)', maxHeight: '78dvh' },
        minHeight: 0,
        border: 1,
        borderColor: 'divider',
        borderRadius: 1,
        bgcolor: 'background.paper',
        overflowY: 'auto',
        overscrollBehavior: 'contain',
        overflowWrap: 'anywhere',
      }}
    >
      <Stack spacing={0.5} sx={{ p: 1.5, borderBottom: 1, borderColor: 'divider' }}>
        <Typography id={titleId} component="h2" variant="h6">操作ガイド</Typography>
        <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
          <AppButton href={selected ? catalog.manualHref(selected.guide.id, readingStep?.id ?? selected.stepId) : '/manual'} target="_blank" rel="noopener noreferrer" variant="text" intent="secondary" size="small">別タブで開く</AppButton>
          <AppButton variant="text" intent="secondary" size="small" sx={{ [wide]: { display: 'none' } }} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? '縮小' : '展開'}</AppButton>
          <AppButton variant="text" intent="secondary" size="small" onClick={onClose}>閉じる</AppButton>
        </Stack>
      </Stack>
      <Stack spacing={2} sx={{ p: 1.5, minHeight: 0 }}>
        {selected ? (
          <>
            {readingStep ? (
              <>
                <AppButton variant="text" intent="secondary" sx={{ alignSelf: 'start' }} onClick={() => readStep()}>手順の全体に戻る</AppButton>
                <Typography variant="body2" color="text.secondary">{selected.guide.title}</Typography>
                <Typography ref={stepTitleRef} tabIndex={-1} component="h3" variant="h6">
                  {readingIndex + 1} / {selected.guide.steps.length}　{readingStep.title}
                </Typography>
                <Typography>{readingStep.description}</Typography>
                <Stack direction="row" flexWrap="wrap" useFlexGap gap={1}>
                  {readingIndex > 0 && <AppButton type="button" intent="secondary" variant="outlined"
                    onClick={() => readStep(selected.guide.steps[readingIndex - 1].id)}>前の説明</AppButton>}
                  {readingIndex + 1 < selected.guide.steps.length ? <AppButton type="button" intent="secondary" variant="outlined"
                    onClick={() => readStep(selected.guide.steps[readingIndex + 1].id)}>次の説明</AppButton>
                    : <AppButton type="button" intent="secondary" variant="outlined" onClick={() => readStep()}>読み終える</AppButton>}
                </Stack>
              </>
            ) : <>
              <AppButton variant="text" intent="secondary" sx={{ alignSelf: 'start' }} onClick={returnToList}>ガイド一覧に戻る</AppButton>
              <Typography ref={detailTitleRef} tabIndex={-1} component="h3" variant="h6">{selected.guide.title}</Typography>
              <Typography color="text.secondary">{selected.guide.summary}</Typography>
              <AppButton ref={readLauncherRef} variant="outlined" intent="secondary" sx={{ alignSelf: 'start' }}
                onClick={() => readStep(selected.stepId)}>一手順ずつ読む</AppButton>
              <Box component="ol" sx={{ m: 0, pl: 3 }}>
                {selected.guide.steps.map((step) => (
                  <Box component="li" key={step.id} sx={{ mb: 2 }}>
                    <Typography fontWeight={600}>{step.title}</Typography>
                    {hasQuery && step.id === selected.stepId && <Typography variant="body2" color="text.secondary">別タブで開く手順</Typography>}
                    <Typography variant="body2">{step.description}</Typography>
                  </Box>
                ))}
              </Box>
              {selected.guide.faq.length > 0 && <>
                <Typography component="h4" variant="subtitle1">よくある質問</Typography>
                {selected.guide.faq.map((item) => <Box key={item.question}><Typography fontWeight={600}>{item.question}</Typography><Typography variant="body2">{item.answer}</Typography></Box>)}
              </>}
            </>}
          </>
        ) : (
          <>
            <AppTextField
              label="操作や困りごとで検索"
              size="small"
              helperText="操作の名前で探せます。氏名や記録の内容は入力しないでください。"
              value={typedQuery}
              inputRef={searchRef}
              slotProps={{ htmlInput: {
                autoComplete: 'off',
                maxLength: 120,
                onCompositionStart: () => { composing.current = true; },
                onCompositionEnd: (event: CompositionEvent<HTMLInputElement>) => {
                  const value = event.currentTarget.value;
                  composing.current = false;
                  setTypedQuery(value);
                  setQuery(value);
                },
              } }}
              onChange={(event) => {
                const value = event.target.value;
                setTypedQuery(value);
                if (!composing.current) setQuery(value);
              }}
            />
            <Typography role="status" variant="body2" color="text.secondary">
              {matches.length ? `${matches.length} 件のガイド` : hasQuery
                ? articleMatches.length ? `該当する手順はありません。関連する資料が${articleMatches.length}件あります。`
                  : '該当するガイドがありません。言い換えるか、検索を解除してください。'
                : '表示できる操作ガイドはまだありません。'}
            </Typography>
            {!hasQuery && !suggested.length && matches.length > 0 && <Typography variant="body2" color="text.secondary">
              この画面向けの手順はまだ登録されていません。すべてのガイドから探せます。
            </Typography>}
            {matches.length === 0 && hasQuery && <AppButton variant="outlined" intent="secondary" onClick={() => {
              setTypedQuery('');
              setQuery('');
              searchRef.current?.focus({ preventScroll: true });
            }}>検索を解除</AppButton>}
            {!matches.length && !articleMatches.length && <AppButton href="/manual#article-glossary" target="_blank" rel="noopener noreferrer"
              variant="text" intent="secondary" sx={{ alignSelf: 'start' }}>用語集を別タブで開く</AppButton>}
            {suggested.length > 0 && <>
              <Typography component="h3" variant="subtitle2">この画面に関連する操作</Typography>
              {renderHits(suggested)}
            </>}
            {rest.length > 0 && <>
              <Typography component="h3" variant="subtitle2">{hasQuery ? '検索結果' : suggested.length ? 'その他の操作' : 'すべての操作'}</Typography>
              {renderHits(rest)}
            </>}
            {articleMatches.length > 0 && <Box component="section" aria-label="関連する資料">
              <Typography component="h3" variant="subtitle2">関連する資料</Typography>
              <Stack component="ul" spacing={0.5} sx={{ listStyle: 'none', p: 0, m: 0 }}>
                {articleMatches.map(article => <Box component="li" key={article.href}>
                  <AppButton href={article.href} target="_blank" rel="noopener noreferrer" variant="text" intent="secondary"
                    sx={{ textAlign: 'left', minHeight: 44 }}>{article.title}を別タブで読む</AppButton>
                </Box>)}
              </Stack>
            </Box>}
          </>
        )}
      </Stack>
    </Box>
  );
}
