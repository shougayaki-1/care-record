'use client';

import { AppButton } from '@/components/ui/AppButton';
import { SelectField } from '@/components/ui/Fields';
import { Box, Stack, Typography } from '@/components/ui/mui';
import { guides } from '@/lib/manual/catalog';
import { manualArticles } from '@/lib/manual/articles';
import { manualFacetOptions, noGuideFacets, type GuideFacets } from '@/lib/manual/catalogFacets';

const { audiences: guideRoles, categories } = manualFacetOptions(guides);
const audiences = [...new Set([...guideRoles, ...manualArticles.flatMap(article =>
  article.audience === '全員' ? [] : article.audience.split('・'))])];
function options(values: readonly string[], label: string) {
  return [{ value: '', label }, ...values.map(value => ({ value, label: value }))];
}
const audienceOptions = options(audiences, '指定しない');
const categoryOptions = options(categories, 'すべての分類');

export function ManualGuideFilters({ value, onChange }: { value: GuideFacets; onChange: (value: GuideFacets) => void }) {
  return (
    <Box component="details" sx={{ alignSelf: 'start', minWidth: 0 }}>
      <Typography component="summary" sx={{ cursor: 'pointer', py: 1, minHeight: 44 }}>
        対象者・分類で絞る{(value.audience || value.category) && `（${[value.audience, value.category].filter(Boolean).join('／')}）`}
      </Typography>
      <Stack spacing={2} sx={{ py: 1 }}>
        <SelectField id="manual-audience-filter" label="対象者" size="small" slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }} value={value.audience} options={audienceOptions}
          onChange={audience => onChange({ ...value, audience })} />
        <SelectField id="manual-category-filter" label="ガイドの分類" size="small" slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }} value={value.category} options={categoryOptions}
          onChange={category => onChange({ ...value, category })} />
        <Typography variant="body2" color="text.secondary">「全員」向けの記事はどの対象者にも表示します。</Typography>
        {(value.audience || value.category) && <AppButton variant="text" intent="secondary" onClick={() => onChange(noGuideFacets)}>絞り込みを解除</AppButton>}
      </Stack>
    </Box>
  );
}
