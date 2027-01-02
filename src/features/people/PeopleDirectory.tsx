'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AppButton } from '@/components/ui';
import { Box, Stack, Typography } from '@/components/ui/mui';

const views = [
  { id: 'staffs', href: '/app/staff', param: 'staff' },
  { id: 'accounts', href: '/app/accounts', param: 'member' },
  { id: 'roles', href: '/app/settings/roles', param: 'role' },
] as const;
type View = typeof views[number]['id'];

// Only the roster, member or role ID travels with browser history. Look it
// up in the current authorized result on every render. Never replay an
// invitation, owner-add callback or a text search in a URL.
export function useDirectorySelection(view: View) {
  const params = useSearchParams();
  const { href, param } = views.find(v => v.id === view)!;
  const requested = ['action', 'stepup', 'reauthOrg'].some(key => params?.has(key)) ? '' : params?.get(param) ?? '';
  const [selected, setSelected] = useState(requested);
  const [previousRequest, setPreviousRequest] = useState(requested);
  if (previousRequest !== requested) {
    setPreviousRequest(requested);
    setSelected(requested);
  }
  useEffect(() => {
    const restore = () => {
      if (window.location.pathname === href) setSelected(new URLSearchParams(window.location.search).get(param) ?? '');
    };
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [href, param]);
  function select(id: string) {
    if (window.location.pathname === href && id !== selected) {
      const url = id ? href + '?' + new URLSearchParams({ [param]: id }) : href;
      if (id && !selected) window.history.pushState(null, '', url);
      else window.history.replaceState(null, '', url);
    }
    setSelected(id);
  }
  return { selected, select };
}

const sideBySide = '@container people (min-width: 46rem)';

export type DirectoryReturnPosition = { staffId: string; returnFocus: string; pageScroll: number; listScroll: number; selectionPageScroll: number };

export function PeopleDirectory({ list, selected, title, onClose, children, compactList, returnPosition, returnFocusReady = true, onSelectionPageScroll }: {
  list: ReactNode; selected: string; title: string; onClose: () => void; children: ReactNode;
  compactList?: boolean; returnPosition?: DirectoryReturnPosition;
  returnFocusReady?: boolean; onSelectionPageScroll?: (offset: number) => void;
}) {
  const previous = useRef('');
  const scrollTop = useRef<number | null>(null);
  const directory = useRef<HTMLDivElement>(null);
  const detail = useRef<HTMLHeadingElement>(null);
  const returned = useRef(false);
  const pendingFocus = useRef<DirectoryReturnPosition | null>(null);
  useEffect(() => {
    const page = directory.current?.closest<HTMLElement>('[data-directory-scroll]');
    if (selected) {
      const position = !returned.current && returnPosition?.staffId === selected ? returnPosition : undefined;
      if (position) {
        returned.current = true;
        if (directory.current) directory.current.scrollTop = position.listScroll;
        if (page) page.scrollTop = position.pageScroll;
        scrollTop.current = position.selectionPageScroll;
        pendingFocus.current = position;
        detail.current?.focus({ preventScroll: true });
      } else {
        pendingFocus.current = null;
        if (page) page.scrollTop = 0;
        detail.current?.focus({ preventScroll: true });
      }
    } else if (previous.current) {
      const rows = directory.current?.querySelectorAll<HTMLButtonElement>('[data-person-row]');
      const target = Array.from(rows ?? []).find(row => row.dataset.personRow === previous.current);
      if (page && scrollTop.current !== null) page.scrollTop = scrollTop.current;
      (target ?? directory.current)?.focus({ preventScroll: scrollTop.current !== null });
      pendingFocus.current = null;
      scrollTop.current = null;
    } else if (returnPosition && !returned.current) {
      // The intended person is no longer in the authorized roster.
      returned.current = true;
      if (page) page.scrollTop = 0;
      directory.current?.focus({ preventScroll: true });
    }
    previous.current = selected;
  }, [selected, returnPosition]);
  useEffect(() => {
    const position = pendingFocus.current;
    if (!position || position.staffId !== selected || !returnFocusReady) return;
    pendingFocus.current = null;
    // Permission-dependent links may not exist until the current target grant resolves.
    // Do not steal focus from a user who already moved elsewhere while waiting.
    if (document.activeElement !== detail.current && document.activeElement !== document.body) return;
    const page = directory.current?.closest<HTMLElement>('[data-directory-scroll]');
    const target = Array.from(page?.querySelectorAll<HTMLElement>('[data-staff-related]') ?? [])
      .find(row => row.dataset.staffRelated === position.returnFocus);
    (target ?? detail.current)?.focus({ preventScroll: true });
  }, [selected, returnFocusReady]);

  return <Box sx={{ container: 'people / inline-size', minWidth: 0 }}>
    <Box sx={{
      display: 'grid', minWidth: 0, gridTemplateColumns: 'minmax(0, 1fr)',
      [sideBySide]: { gridTemplateColumns: selected ? 'clamp(15rem, 30%, 24rem) minmax(0, 1fr)' : 'minmax(0, 1fr)', gap: 2 },
    }}>
      <Box ref={directory} data-person-list tabIndex={-1} onClickCapture={event => {
        if (!selected && (event.target as Element).closest('[data-person-row]')) {
          scrollTop.current = event.currentTarget.closest('[data-directory-scroll]')?.scrollTop ?? 0;
          onSelectionPageScroll?.(scrollTop.current);
        }
      }} sx={{
        display: selected ? 'none' : 'block', minWidth: 0, maxWidth: compactList && !selected ? '64rem' : undefined,
        [sideBySide]: { display: 'block', maxHeight: selected ? '70dvh' : undefined, overflowY: selected ? 'auto' : undefined },
        '& [data-person-row]': {
          justifyContent: 'flex-start', textAlign: 'start', px: 1.5, color: 'text.primary', flex: 1, minWidth: 0,
          minHeight: 56, borderRadius: 0, whiteSpace: 'normal', overflowWrap: 'anywhere',
          '@media (any-pointer: coarse)': { minHeight: 64 },
          '&:hover': { bgcolor: 'action.hover' },
          '&[aria-pressed=true]': { bgcolor: 'background.tint', color: 'primary.main' },
        },
      }}>{list}</Box>
      {selected && <Box component="section" aria-label={title} sx={{ minWidth: 0, overflowWrap: 'anywhere' }}
        onKeyDown={event => {
          if (event.key === 'Escape' && !event.defaultPrevented && event.currentTarget.contains(event.target as Node)) onClose();
        }}>
        <Stack direction="row" alignItems="center" flexWrap="wrap" useFlexGap gap={1.5} mb={1}>
          <Typography variant="h6" component="h2" ref={detail} tabIndex={-1}>{title}</Typography>
          <AppButton intent="secondary" variant="text" onClick={onClose}>一覧へ戻る</AppButton>
        </Stack>
        {children}
      </Box>}
    </Box>
  </Box>;
}
