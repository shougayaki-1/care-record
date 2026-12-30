import { manualHref, normalizeManualQuery, searchManual } from '@/lib/manual/catalog';
import { articleHash, searchManualArticles } from '@/lib/manual/articles';
import type { ManualHelpPanelCatalog } from './ManualHelpPanel';

/** Adapter only: all content, ranking and canonical links belong to the public manual. */
export const publicManualHelpCatalog = {
  searchManual, normalizeManualQuery, manualHref,
  searchArticles: (query) => searchManualArticles(query).map(article => ({ title: article.title, href: '/manual' + articleHash(article.id) })),
} satisfies ManualHelpPanelCatalog;
