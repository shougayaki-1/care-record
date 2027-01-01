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

export function PeopleDirectory({ list, selected, title, onClose, children }: {
  list: ReactNode; selected: string; title: string; onClose: () => void; children: ReactNode;
}) {
  const previous = useRef('');
  const scrollTop = useRef<number | null>(null);
  const directory = useRef<HTMLDivElement>(null);
  const detail = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const page = directory.current?.closest<HTMLElement>('[data-directory-scroll]');
    if (selected) {
      if (page) page.scrollTop = 0;
      detail.current?.focus({ preventScroll: true });
    } else if (previous.current) {
      const rows = directory.current?.querySelectorAll<HTMLButtonElement>('[data-person-row]');
      const target = Array.from(rows ?? []).find(row => row.dataset.personRow === previous.current);
      if (page && scrollTop.current !== null) page.scrollTop = scrollTop.current;
      (target ?? directory.current)?.focus();
      scrollTop.current = null;
    }
    previous.current = selected;
  }, [selected]);

  return <Box sx={{ container: 'people / inline-size', minWidth: 0 }}>
    <Box sx={{
      display: 'grid', minWidth: 0, gridTemplateColumns: 'minmax(0, 1fr)',
      [sideBySide]: { gridTemplateColumns: selected ? 'minmax(15rem, 30%) minmax(0, 1fr)' : 'minmax(0, 1fr)', gap: 2 },
    }}>
      <Box ref={directory} tabIndex={-1} onClickCapture={event => {
        if (!selected && (event.target as Element).closest('[data-person-row]')) {
          scrollTop.current = event.currentTarget.closest('[data-directory-scroll]')?.scrollTop ?? 0;
        }
      }} sx={{
        display: selected ? 'none' : 'block', minWidth: 0,
        [sideBySide]: { display: 'block', maxHeight: selected ? '70dvh' : undefined, overflowY: selected ? 'auto' : undefined },
        '& [data-person-row]': {
          justifyContent: 'flex-start', textAlign: 'start', px: 1.5, color: 'text.primary', flex: 1, minWidth: 0,
          minHeight: 56, borderRadius: 0, borderLeft: 3, borderColor: 'transparent', whiteSpace: 'normal', overflowWrap: 'anywhere',
          '@media (any-pointer: coarse)': { minHeight: 64 },
          '&:hover': { bgcolor: 'background.default' },
          '&[aria-pressed=true]': { bgcolor: 'background.tint', color: 'primary.main', borderColor: 'primary.main' },
        },
      }}>{list}</Box>
      {selected && <Box component="section" aria-label={title} sx={{ minWidth: 0, overflowWrap: 'anywhere' }}
        onKeyDown={event => {
          if (event.key === 'Escape' && !event.defaultPrevented && event.currentTarget.contains(event.target as Node)) onClose();
        }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" useFlexGap gap={1} mb={1}>
          <Typography variant="h6" component="h2" ref={detail} tabIndex={-1}>{title}</Typography>
          <AppButton intent="secondary" variant="text" onClick={onClose}>一覧へ戻る</AppButton>
        </Stack>
        {children}
      </Box>}
    </Box>
  </Box>;
}
