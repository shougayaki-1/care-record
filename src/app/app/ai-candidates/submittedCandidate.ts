import type { ReviewRow } from '@/components/ui/AiImportReviewTable';
import { DEFAULT_TEMPLATE, type FormItem } from '@/constants/formTemplates';
import type { PromptCandidate } from '@/lib/ai/extractPrompt';
import type { RawExtractionResult } from '@/lib/ai/mcpCandidateSchema';
import { matchCandidateName } from '@/lib/ai/matchCandidate';
import { normalizeExtraction } from '@/lib/ai/normalizeExtraction';

type Result = NonNullable<ReviewRow['result']>;
export type SubmittedRow = ReviewRow & {
  source?: { raw: RawExtractionResult; drafts: ReadonlyMap<string, Result> };
};

export function visibleReviewRow(row: SubmittedRow): ReviewRow {
  const visible = { ...row };
  delete visible.source;
  return visible;
}

function readAnswers(
  raw: RawExtractionResult, clientId: string | null, clients: PromptCandidate[], helpers: PromptCandidate[],
  templates: Record<string, FormItem[]>,
) {
  if (!clientId) return normalizeExtraction({ ...raw, values: {} }, [], clients, helpers);
  return normalizeExtraction(raw, templates[clientId] ?? DEFAULT_TEMPLATE, clients, helpers);
}

export function prepareSubmittedCandidate(
  raw: RawExtractionResult, clientRows: PromptCandidate[], helperRows: PromptCandidate[], templates: Record<string, FormItem[]>,
) {
  // Select the form and client from the same unique match. An AI hint cannot resolve a namesake.
  const client = matchCandidateName(raw.meta.client_name ?? '', clientRows);
  const result = readAnswers(raw, client?.id ?? null, clientRows, helperRows, templates);
  // The approval form accepts one staff member, even when the reading lists several.
  const matches = result.meta.helper_names.map(name => matchCandidateName(name, helperRows));
  const helper = matches[0];
  const helperId = helper && matches.every(item => item?.id === helper.id) ? helper.id : null;
  return { result, clientId: client?.id ?? null, helperId };
}

// Keep corrected answers (including explicit removals) with this candidate and client only.
export function selectSubmittedClient(
  row: SubmittedRow, clientId: string | null, clients: PromptCandidate[], helpers: PromptCandidate[],
  templates: Record<string, FormItem[]>,
): SubmittedRow {
  if (!row.source || !row.result || clientId === row.clientId) return row;
  if (clientId !== null && !clients.some(client => client.id === clientId)) return row;
  const { raw } = row.source;
  const drafts = new Map(row.source.drafts);
  if (row.clientId) drafts.set(row.clientId, row.result);
  const saved = clientId ? drafts.get(clientId) : undefined;
  const result = saved ?? readAnswers(raw, clientId, clients, helpers, templates);
  return { ...row, clientId, result, source: { raw, drafts }, saveError: undefined, status: 'pending' };
}
