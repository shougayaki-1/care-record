// app/actions/super-admin.ts
'use server';

import { withActionResult } from '@/utils/errors';

import { ExpectedActionError, sanitizeDbError } from '@/utils/errors';

import { assertSuperAdmin } from '@/utils/supabase/auth';
import { serviceRoleForPlatformMetadata } from '@/utils/supabase/serviceRole';

const supabaseAdmin = serviceRoleForPlatformMetadata();

// 全事業所の一覧を取得
export async function getAllOrganizations() {
  return withActionResult('getAllOrganizations', async () => {
      await assertSuperAdmin();
      // profiles は最終選択事業所に紐づく件数。職員名簿・所属人数とは異なる。
      const { data: orgs, error } = await supabaseAdmin
          .from('organizations')
          .select(`
        id,
        name,
        created_at,
        profiles (count),
        clients (count)
          `)
          .is('deleted_at', null)
          .order('created_at', { ascending: false });

      if (error) throw sanitizeDbError(error, 'action.super-admin');

      // 整形して返す
      type OrgRow = {
          id: string;
          name: string;
          created_at: string;
          profiles: { count: number } | { count: number }[] | null;
          clients: { count: number }[];
      };
      function profileCount(profiles: OrgRow['profiles']) {
          const aggregate = Array.isArray(profiles) ? (profiles.length === 1 ? profiles[0] : null) : profiles;
          const count = aggregate?.count;
          return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : null;
      }
      return ((orgs ?? []) as unknown as OrgRow[]).map((org) => ({
          id: org.id,
          name: org.name,
          createdAt: org.created_at,
          staffCount: profileCount(org.profiles),
          clientCount: org.clients[0]?.count || 0,
      }));
  });
}

// super adminは顧客データに対する削除経路を持たない。
export async function deleteOrganization(orgId: string) {
  return withActionResult('deleteOrganization', async () => {
      await assertSuperAdmin();
      void orgId;
      throw new ExpectedActionError('FORBIDDEN', 'super adminから顧客事業所を削除できません');
  });
}
