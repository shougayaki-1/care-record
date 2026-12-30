import { manualHref, normalizeManualQuery, searchManual } from '@/lib/manual/catalog';
import type { ManualHelpPanelCatalog } from './ManualHelpPanel';

/** Adapter only: all content, ranking and canonical links belong to the public manual. */
export const publicManualHelpCatalog = { searchManual, normalizeManualQuery, manualHref } satisfies ManualHelpPanelCatalog;
