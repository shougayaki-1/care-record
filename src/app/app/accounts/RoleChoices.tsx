'use client';

import { AppButton } from '@/components/ui';
import { Stack } from '@/components/ui/mui';
import type { OrgRoleOption } from './types';

type Props = {
  roles: OrgRoleOption[];
  owner: boolean;
  busy: boolean;
  restrictionId: string;
  selected: string[];
  onChange: (ids: string[]) => void;
};

export function RoleChoices({ roles, owner, busy, restrictionId, selected, onChange }: Props) {
  return <Stack direction="row" flexWrap="wrap" useFlexGap gap={1}>
    {roles.map(role => {
      const locked = role.is_dangerous && !owner;
      const active = selected.includes(role.id);
      return <AppButton key={role.id} variant={active ? 'contained' : 'outlined'}
        aria-pressed={active} aria-disabled={locked || busy} disabled={locked || busy}
        aria-describedby={locked ? restrictionId : undefined} sx={{ minHeight: 44, overflowWrap: 'anywhere' }}
        onClick={() => onChange(active ? selected.filter(id => id !== role.id) : [...selected, role.id])}>
        {role.name}
      </AppButton>;
    })}
  </Stack>;
}
