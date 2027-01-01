'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Box } from '@/components/ui/mui';
import { useWorkspace } from '@/context/WorkspaceContext';
import { checkManagementPermission } from '@/utils/permissions';
import { revealCurrentLink } from '@/components/ui';

export const peopleViews = [
  { area: 'staffs', href: '/app/staff', label: '職員' },
  { area: 'accounts', href: '/app/accounts', label: 'アカウント' },
  { area: 'roles', href: '/app/settings/roles', label: 'ロール・権限' },
] as const;

// The views navigate to separate authorized pages, not an in-page tabpanel.
// Share the underline, height, type and horizontal flow of the detail tabs,
// without replacing the actual links or their browser navigation behavior.
export function PeopleViewNavigation() {
  const { currentOrg, loading, workspaceSelectionPending } = useWorkspace();
  const path = usePathname() ?? '';
  if (!currentOrg || loading || workspaceSelectionPending) return null;
  const visible = peopleViews.filter(view => checkManagementPermission(currentOrg.effectivePermissions, view.area));
  if (!visible.length) return null;

  return <Box component="nav" aria-label="職員・アカウント管理"
    sx={{ display: 'flex', flexShrink: 0, minWidth: 0, overflowX: 'auto', px: { xs: 1.5, sm: 3.5 },
      borderBottom: 1, borderColor: 'divider' }}>
    {visible.map(view => {
      const active = path === view.href || path.startsWith(view.href + '/');
      return <Box key={view.area} ref={active ? revealCurrentLink : undefined} component={Link} href={view.href}
        aria-current={active ? 'page' : undefined}
        sx={{ display: 'inline-flex', position: 'relative', flexShrink: 0, alignItems: 'center', justifyContent: 'center',
          minHeight: 48, px: '18px', py: '10px', fontSize: '0.875rem', fontWeight: 500, whiteSpace: 'nowrap',
          textDecoration: 'none', color: active ? 'primary.main' : 'text.secondary',
          '&:hover': { bgcolor: 'action.hover' },
          '&:focus-visible': { outline: '3px solid', outlineColor: 'primary.main', outlineOffset: -3 },
          ...(active && { '&::after': { content: '""', position: 'absolute', insetInline: 0, bottom: 0,
            height: 3, borderRadius: '3px 3px 0 0', bgcolor: 'primary.main', '@media (forced-colors: active)': { bgcolor: 'Highlight' } } }),
        }}>
        {view.label}
      </Box>;
    })}
  </Box>;
}
