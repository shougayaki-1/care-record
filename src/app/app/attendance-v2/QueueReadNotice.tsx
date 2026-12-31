import { notFound } from 'next/navigation';
import { AppButton, PageBody, PageHeader, PageLayout } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readAuthorizedAttendanceV2Entry } from './readAuthorizedEntry';
import { readSelfAttendanceActiveWorkspace } from './me/readSelfAttendanceWorkspace';

const home = '/app/attendance-v2';

// Always the same copy for no list grant, no visible rows and an unresolved read.
// The link is a GET. Never retry a decision, submission or signature.
export function QueueReadNotice({ retry = home, personal = false }: { retry?: string; personal?: boolean }) {
  const [action, query] = retry.split('?');
  return <Stack spacing={0.5} alignItems="flex-start">
    <Typography variant="body2">{personal ? '現在、自分宛てのお知らせを確認できません。お知らせがないという意味ではありません。' : '現在の一覧をすべて確認できていません。表示されない案件の有無は判断できません。'}</Typography>
    <form action={action} method="get">
      {Array.from(new URLSearchParams(query), ([name, value]) => <input type="hidden" key={name} name={name} value={value} />)}
      <AppButton variant="text" type="submit">{personal ? 'お知らせを再確認' : '一覧を再確認'}</AppButton>
    </form>
  </Stack>;
}

// With no admitted case we cannot show a queue title, infer its existence or
// turn the workspace selector into authorization. Show a neutral recovery page
// only with independent, current entry admission in the same authenticated session.
export async function unconfirmedReviewPage(retry: string, back?: string, filter?: React.ReactNode) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const before = await readSelfAttendanceActiveWorkspace();
  if (!before) notFound();
  const entry = await readAuthorizedAttendanceV2Entry().catch(() => null);
  const after = await readSelfAttendanceActiveWorkspace();
  if (!isAttendanceV2RuntimePermitted() || entry?.kind !== 'available' || !after ||
    after.sessionId !== before.sessionId || after.actorId !== before.actorId || after.organizationId !== before.organizationId) notFound();
  return <PageLayout><PageBody maxWidth={680}><PageHeader title="勤怠の一覧" />
    {filter}<QueueReadNotice retry={retry} />{back && <AppButton href={back} variant="text">前に表示した一覧へ</AppButton>}<AppButton href={home} variant="text">勤怠に戻る</AppButton>
  </PageBody></PageLayout>;
}
