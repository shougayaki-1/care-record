'use client';

import { useLayoutEffect, useRef, useState, type CompositionEvent, type MouseEvent } from 'react';
import { AppButton } from '@/components/ui/AppButton';
import { AppTextField } from '@/components/ui/Fields';
import { Box, Divider, List, ListItemButton, ListItemText, Paper, Stack, Typography } from '@/components/ui/mui';
import { ManualHelpPanel } from './ManualHelpPanel';
import { publicManualHelpCatalog } from './manualHelpPublicCatalog';
import { ReadOnlyPractice } from './ReadOnlyPractice';
import { articleHash, articleIndexHash, searchManualArticles } from '@/lib/manual/articles';
import { ManualGuideFilters } from './ManualGuideFilters';
import { filterManualHits, noGuideFacets } from '@/lib/manual/catalogFacets';
import { getReadOnlyDrillStep } from '@/lib/manual/readOnlyDrills';
import { ManualStep } from '@/components/manual/ManualPrimitives';
import { ManualHelpPanelExample, manualHelpExampleHash } from './ManualHelpPanelExample';
import { guides, manualHref, normalizeManualQuery, resolveManualHash, searchManual, type Guide } from '@/lib/manual/catalog';

function hashHref(id: string, stepId: number) {
  return manualHref(id, stepId).slice('/manual'.length);
}

/** The public portal only consumes the static catalog. It never opens or operates on actual records. */
export function ManualGuidePortal({ hash, hidden }: { hash: string; hidden: boolean }) {
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState('');
  const composingRef = useRef(false);
  function changeSearch(value: string) {
    setDraft(value);
    setQuery(value);
  }
  const [lastHit, setLastHit] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const returnRef = useRef<HTMLAnchorElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const position = useRef<{ top: number; width: number; height: number } | null>(null);
  const visitedGuide = useRef(false);
  const viewedExample = useRef(false);
  const indexLauncherRef = useRef<HTMLElement>(null);
  const viewedIndex = useRef(false);
  const exampleLauncher = useRef<HTMLElement>(null);
  const showExample = !hidden && hash === manualHelpExampleHash;
  const detail = hidden ? undefined : resolveManualHash(hash);
  const detailId = detail?.guide.id;
  const detailStep = detail?.stepId;
  const [facets, setFacets] = useState(noGuideFacets);
  const results = filterManualHits(searchManual(query), facets);
  // The category filter is expressly for guides. Don't show articles that ignore it.
  const articleHits = facets.category ? [] : searchManualArticles(query, facets.audience);
  function rememberResult(event: MouseEvent<HTMLAnchorElement>, key: string) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const hit = event.currentTarget;
    const pane = hit.closest<HTMLElement>('[data-manual-scroll]');
    position.current = pane ? {
      top: hit.getBoundingClientRect().top, width: pane.clientWidth, height: pane.clientHeight,
    } : null;
    setLastHit(key);
  }
  const hasFacets = Boolean(facets.audience || facets.category);
  const hasQuery = Boolean(normalizeManualQuery(query));

  useLayoutEffect(() => {
    if (hidden || detailId || showExample) composingRef.current = false;
    if (hidden) {
      // An article is rendered by the outer page. Only restore a row if this search opened it.
      if (hash === articleIndexHash) viewedIndex.current = true;
      if (lastHit && hash === lastHit) {
        visitedGuide.current = true;
        viewedIndex.current = false;
      }
      return;
    }
    if (showExample) {
      viewedExample.current = true;
      return;
    }
    if (detailId) {
      viewedExample.current = false;
      visitedGuide.current = true;
      headingRef.current?.focus();
    } else if (viewedIndex.current) {
      viewedIndex.current = false;
      visitedGuide.current = false;
      indexLauncherRef.current?.focus();
    } else if (viewedExample.current) {
      viewedExample.current = false;
      exampleLauncher.current?.focus();
    } else if (visitedGuide.current) {
      visitedGuide.current = false;
      const hit = returnRef.current;
      const pane = hit?.closest<HTMLElement>('[data-manual-scroll]');
      const saved = position.current;
      if (hit && pane && saved && pane.clientWidth === saved.width && pane.clientHeight === saved.height) {
        // The list can reflow when a filter disclosure closes. Anchor the hit, not the document.
        pane.scrollTop += hit.getBoundingClientRect().top - saved.top;
        hit.focus({ preventScroll: true });
      } else {
        (hit ?? headingRef.current)?.focus();
      }
    }
  }, [hidden, detailId, detailStep, showExample, hash, lastHit]);

  if (showExample) return <ManualHelpPanelExample />;

  // Register only ordinary public reading contexts, not a real record or a feature switch.
  const readingContext = detail?.guide.screenIds.find(id => publicReadingScreens.has(id));
  const lesson = detail && (
    <GuideDetail key={detail.guide.id} guide={detail.guide} stepId={detail.stepId} headingRef={headingRef} />
  );

  return (
    <Paper variant="outlined" hidden={hidden} sx={{ p: { xs: 2, md: 4 }, minWidth: 0 }}>
      {!detail ? (
        <Stack spacing={2.5}>
          <Box>
            <Typography component="h1" ref={headingRef} tabIndex={-1} variant="h5" sx={{ scrollMarginTop: '5rem', fontSize: '1.125rem', fontWeight: 500 }}>
              操作ガイド
            </Typography>
            <Typography color="text.secondary" sx={{ mt: 1 }}>
              日々の操作や困りごとから、手順を探せます。
            </Typography>
          </Box>
          {hash && hash !== '#' && (
            <Typography color="text.secondary">リンク先の手順を開けません。検索か資料の目次から探してください。</Typography>
          )}
          <AppTextField
            label="操作や困りごとで検索"
            type="search"
            inputRef={searchRef}
            helperText="個人名や記録の内容は入力しないでください。"
            value={draft}
            onChange={event => {
              setDraft(event.target.value);
              if (!composingRef.current) setQuery(event.target.value);
            }}
            placeholder="例：先月の記録が出ない"
            slotProps={{ htmlInput: {
              maxLength: 120,
              autoComplete: 'off',
              onCompositionStart: () => { composingRef.current = true; },
              onCompositionEnd: (event: CompositionEvent<HTMLInputElement>) => { composingRef.current = false; changeSearch(event.currentTarget.value); },
            } }}
            size="small"
          />
          <Stack direction="row" flexWrap="wrap" gap={1}>
            {hasQuery ? (
              <AppButton variant="text" intent="secondary" onClick={() => { changeSearch(''); searchRef.current?.focus(); }}>検索をクリア</AppButton>
            ) : (
              <>
                <AppButton variant="outlined" intent="secondary" onClick={() => changeSearch('先月の記録が出ない')}>先月の記録が出ない</AppButton>
                <AppButton variant="outlined" intent="secondary" onClick={() => changeSearch('自分の予定')}>自分の予定</AppButton>
              </>
            )}
            <AppButton ref={node => { exampleLauncher.current = node; }} href={manualHelpExampleHash} variant="text" intent="secondary">
              画面別の操作ガイドを試す
            </AppButton>
          </Stack>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(11rem, 1fr) minmax(0, 3fr)' }, gap: 2 }}>
            <ManualGuideFilters value={facets} onChange={setFacets} />
            <Box>
              <Typography component="h2" variant="h6" fontWeight={500}>
                {hasQuery || hasFacets ? '検索結果' : 'よく使う手順'}
              </Typography>
              {(hasQuery || hasFacets) && (
                <Typography role="status" color="text.secondary" variant="body2">{articleHits.length ? `手順 ${results.length}件・資料 ${articleHits.length}件` : `${results.length}件`}</Typography>
              )}
              {results.length ? (
                <List disablePadding component="div">
                  {results.map(({ guide, stepId, excerpt }) => (
                    <ListItemButton
                      key={guide.id}
                      component="a"
                      href={hashHref(guide.id, stepId)}
                      ref={lastHit === guide.id ? returnRef : undefined}
                      onClick={event => rememberResult(event, guide.id)}
                      sx={{ px: 1, py: 1, overflowWrap: 'anywhere' }}
                    >
                      <ListItemText
                        primary={guide.title}
                        secondary={`${guide.audience}・${guide.category}・全${guide.steps.length}手順。 ${excerpt}`}
                      />
                    </ListItemButton>
                  ))}
                </List>
              ) : articleHits.length ? (
                <Typography color="text.secondary" sx={{ mt: 1 }}>該当する練習手順はありません。関連する資料を読めます。</Typography>
              ) : (
                <Stack spacing={1} sx={{ alignItems: 'flex-start', mt: 1 }}>
                  <Typography color="text.secondary">手順が見つかりません。「先月」「シフト」のような短い言葉で探すか、資料の目次をご覧ください。</Typography>
                  {hasQuery && hasFacets && (
                    <AppButton variant="text" intent="secondary" onClick={() => {
                      changeSearch('');
                      setFacets(noGuideFacets);
                      searchRef.current?.focus();
                    }}>すべての条件をクリア</AppButton>
                  )}
                  {hasFacets && <AppButton variant="outlined" intent="secondary" onClick={() => { setFacets(noGuideFacets); searchRef.current?.focus(); }}>対象者・分類を外して探す</AppButton>}
                </Stack>
              )}
              {articleHits.length > 0 && (
                <Box component="section" aria-label="関連する資料" sx={{ mt: 2 }}>
                  <Typography component="h3" variant="subtitle1" fontWeight={500}>関連する資料</Typography>
                  <List component="ul" disablePadding>
                    {articleHits.map(article => {
                      const href = articleHash(article.id);
                      return (
                        <Box component="li" key={article.id}>
                          <ListItemButton component="a" href={href} ref={lastHit === href ? returnRef : undefined}
                            onClick={event => rememberResult(event, href)} sx={{ minHeight: 44, overflowWrap: 'anywhere' }}>
                            <ListItemText primary={article.title} secondary={article.subtitle} />
                          </ListItemButton>
                        </Box>
                      );
                    })}
                  </List>
                </Box>
              )}
            </Box>
          </Box>
          <Divider />
          <Typography color="text.secondary" variant="body2">
            全{guides.length}本のガイドのうち、{practiceGuideCount}本は架空の画面で練習できます。実際の勤怠機能の利用可否を示すものではありません。その他の業務は資料の目次から確認できます。
          </Typography>
          <AppButton href={articleIndexHash} ref={node => { indexLauncherRef.current = node; }} variant="outlined" intent="secondary" sx={{ alignSelf: 'flex-start' }}>
            資料の目次を開く
          </AppButton>
        </Stack>
      ) : (
        <Stack spacing={2.5}>
          <AppButton href="#" variant="text" intent="secondary" sx={{ alignSelf: 'flex-start' }}>
            {hasQuery || hasFacets ? '検索結果に戻る' : 'ガイド一覧に戻る'}
          </AppButton>
          <Box>
            <Typography component="h1" variant="h5" sx={{ fontSize: '1.125rem', fontWeight: 500 }}>{detail.guide.title}</Typography>
            <Typography color="text.secondary" sx={{ mt: 1 }}>{detail.guide.summary}</Typography>
            <Typography color="text.secondary" variant="body2" sx={{ mt: 1 }}>
              {detail.guide.audience}・{detail.guide.category}
            </Typography>
          </Box>
          {readingContext ? (
            <ManualHelpPanel key={detail.guide.id} screenId={readingContext} catalog={publicManualHelpCatalog}>
              {lesson}
            </ManualHelpPanel>
          ) : lesson}
          <Divider />
          <Box>
            <Typography component="h2" variant="h6" fontWeight={500} sx={{ mb: 1.5 }}>全手順</Typography>
            <Stack spacing={1.5}>
              {detail.guide.steps.map(step => (
                <ManualStep key={step.id} number={step.id} title={step.title} body={
                  <>
                    {step.description}{' '}
                    <Box component="a" href={hashHref(detail.guide.id, step.id)} aria-current={step.id === detail.stepId ? 'step' : undefined} sx={{ color: 'primary.main' }}>
                      手順{step.id}を表示
                    </Box>
                  </>
                } />
              ))}
            </Stack>
          </Box>
          <Box>
            <Typography component="h2" variant="h6" fontWeight={500}>よくある質問</Typography>
            {detail.guide.faq.map(({ question, answer }) => (
              <Box component="details" key={question} sx={{ mt: 1 }}>
                <Typography component="summary" sx={{ cursor: 'pointer' }}>{question}</Typography>
                <Typography color="text.secondary" sx={{ mt: 0.5 }}>{answer}</Typography>
              </Box>
            ))}
          </Box>
          <Stack direction="row" flexWrap="wrap" gap={1}>
            {detail.guide.relatedIds.map(id => {
              const related = resolveManualHash(`#${id}`);
              return related && (
                <AppButton key={id} href={hashHref(id, related.stepId)} variant="outlined" intent="secondary">
                  関連：{related.guide.title}
                </AppButton>
              );
            })}
          </Stack>
        </Stack>
      )}
    </Paper>
  );
}

function GuideDetail({ guide, stepId, headingRef }: {
  guide: Guide;
  stepId: number;
  headingRef: React.Ref<HTMLHeadingElement>;
}) {
  const [practice, setPractice] = useState(false);
  const index = guide.steps.findIndex(step => step.id === stepId);
  const step = guide.steps[index];
  const readStep = getReadOnlyDrillStep(guide.id, stepId);
  const canPractice = Boolean(readStep || practiceActions[guide.id]?.[stepId]);
  return (
    <Stack spacing={1.5}>
      <Typography ref={headingRef} tabIndex={-1} component="h2" variant="h6" fontWeight={500} sx={{ scrollMarginTop: '5rem' }}>
        {index + 1} / {guide.steps.length}　{step.title}
      </Typography>
      <Typography>{step.description}</Typography>
      {practice && readStep ? (
        <ReadOnlyPractice key={`${guide.id}/${step.id}`} guideId={guide.id} stepId={stepId}
          nextHref={guide.steps[index + 1] ? hashHref(guide.id, guide.steps[index + 1].id) : undefined}
          restartHref={hashHref(guide.id, 1)} />
      ) : practice ? (
        <PracticeStep key={step.id} guideId={guide.id} stepId={step.id} nextId={guide.steps[index + 1]?.id} />
      ) : null}
      <Stack direction="row" flexWrap="wrap" gap={1}>
        {index > 0 && (
          <AppButton href={hashHref(guide.id, guide.steps[index - 1].id)} variant="outlined" intent="secondary">
            前の説明
          </AppButton>
        )}
        {index + 1 < guide.steps.length && (
          <AppButton href={hashHref(guide.id, guide.steps[index + 1].id)} variant="outlined" intent="secondary">
            次の説明
          </AppButton>
        )}
        {canPractice && (
          <AppButton variant="outlined" intent="secondary" onClick={() => setPractice(!practice)}>
            {practice ? '練習を終了' : 'この手順を練習する'}
          </AppButton>
        )}
      </Stack>
    </Stack>
  );
}

const publicReadingScreens = new Set(['history.list', 'internal-work.history', 'shifts.my', 'reports.list', 'layout.navigation', 'manual.index']);

const recordDetail = '記録の詳細：11月18日 10:00〜11:00・記録サンプル・訪問時間60分';
const practiceActions: Record<string, Record<number, { label: string; before: string; after: string }>> = {
  past: {
    1: { label: '絞り込みをリセット', before: '提供記録の検索条件：今月・担当者指定あり', after: '検索条件を解除しました。開始日は今月1日です。' },
    2: { label: '期間を指定', before: '練習では11月分を探します。', after: '検索期間：2026年11月1日〜30日' },
    3: { label: '検索', before: '11月1日〜30日・利用者全員・全ステータス', after: '検索結果1件：11月18日 10:00・記録サンプル' },
    4: { label: '詳細', before: '検索結果1件：11月18日 10:00・記録サンプル', after: recordDetail },
  },
  shift: {
    1: { label: 'リスト表示', before: '11月のシフト・カレンダー表示', after: '予定一覧：11月18日 10:00・記録あり' },
    2: { label: '記録を確認', before: '予定一覧：11月18日 10:00・記録あり', after: 'シフト内の記録：11月18日 10:00・記録サンプル' },
    3: { label: '詳細', before: 'シフト内の記録：11月18日 10:00・記録サンプル', after: recordDetail },
  },
};

const practiceGuideCount = guides.filter(guide => guide.steps.some(step => getReadOnlyDrillStep(guide.id, step.id) || practiceActions[guide.id]?.[step.id])).length;

function PracticeStep({ guideId, stepId, nextId }: { guideId: string; stepId: number; nextId?: number }) {
  const [done, setDone] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [error, setError] = useState(false);
  const action = practiceActions[guideId]?.[stepId];
  if (!action) return null;
  const isPeriod = guideId === 'past' && stepId === 2;
  return (
    <Paper variant="outlined" sx={{ bgcolor: 'background.subtle', p: 2 }}>
      <Stack spacing={1.5}>
        <Typography fontWeight={700}>練習用の画面です。実際の記録は変わりません。</Typography>
        {!done && <Typography color="text.secondary" variant="body2">{action.before}</Typography>}
        {isPeriod && !done && (
          <>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
              <AppTextField label="開始日" type="date" value={from} onChange={event => { setFrom(event.target.value); setError(false); }} size="small" slotProps={{ inputLabel: { shrink: true } }} />
              <AppTextField label="終了日" type="date" value={to} onChange={event => { setTo(event.target.value); setError(false); }} size="small" slotProps={{ inputLabel: { shrink: true } }} />
            </Stack>
            <Typography variant="body2" color="text.secondary">練習では2026年11月1日〜30日を指定してください。</Typography>
          </>
        )}
        <Stack direction="row" flexWrap="wrap" gap={1}>
          {!done && (
            <AppButton onClick={() => {
              if (isPeriod && (from !== '2026-11-01' || to !== '2026-11-30')) { setError(true); return; }
              setDone(true);
            }}>{action.label}</AppButton>
          )}
          {done && nextId !== undefined && (
            <AppButton href={hashHref(guideId, nextId)} variant="outlined" intent="secondary">次の練習</AppButton>
          )}
          <AppButton href={hashHref(guideId, 1)} variant="text" intent="secondary" onClick={() => {
            setDone(false); setFrom(''); setTo(''); setError(false);
          }}>最初から</AppButton>
        </Stack>
        {error && <Typography role="alert">練習の開始日と終了日を確認してください。</Typography>}
        <Typography role="status" aria-atomic="true" variant="body2" color="text.secondary">
          {done ? action.after + ' この手順の練習操作を確認しました。' : ''}
        </Typography>
      </Stack>
    </Paper>
  );
}
