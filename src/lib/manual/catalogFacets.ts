import type { Guide, ManualHit } from './catalog';

export type GuideFacets = { audience: string; category: string };
export const noGuideFacets: GuideFacets = { audience: '', category: '' };

/** Only presentation filters for already public content. These are not permission checks. */
export function manualFacetOptions(guides: readonly Guide[]) {
  const roles = (guide: Guide) => guide.audience.split('・').map(role => role.trim()).filter(Boolean);
  return {
    audiences: [...new Set(guides.flatMap(roles).filter(role => role !== '全員'))],
    categories: [...new Set(guides.map(guide => guide.category))],
  };
}

export function filterManualHits(hits: readonly ManualHit[], { audience, category }: GuideFacets) {
  return hits.filter(({ guide }) =>
    (!category || guide.category === category)
    && (!audience || guide.audience === '全員' || guide.audience.split('・').some(role => role.trim() === audience)));
}
