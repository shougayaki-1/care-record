import { AppButton } from '@/components/ui';
import { Stack } from '@/components/ui/mui';
import { reviewPageHref, type ReviewPosition } from './reviewPage';

export function ReviewPageNav({ path, position, previous, next, day }: {
  path: string; position: ReviewPosition; previous: string | null; next: string | null; day?: string;
}) {
  if (!previous && !next) return null;
  return <Stack component="nav" aria-label="案件一覧のページ" direction="row" spacing={1}>
    {previous && <AppButton variant="text" href={reviewPageHref(path, { id: previous, reverse: true }, day, position)}>前の案件</AppButton>}
    {next && <AppButton variant="text" href={reviewPageHref(path, { id: next, reverse: false }, day, position)}>次の案件</AppButton>}
  </Stack>;
}
