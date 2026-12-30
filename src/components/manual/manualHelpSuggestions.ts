/** Recommendations use only the public catalog and declared, static screen IDs. */
export interface ManualHelpSuggestionHit {
  guide: { id: string; screenIds: readonly string[] };
}

/** Never introduce new or duplicate hits, and never reorder an explicit search. */
export function selectManualHelpSuggestions<T extends ManualHelpSuggestionHit>(
  available: readonly T[],
  hasQuery: boolean,
  screenId?: string,
): { suggested: readonly T[]; rest: readonly T[] } {
  if (hasQuery || !screenId) return { suggested: [], rest: available };

  const suggested: T[] = [];
  const rest: T[] = [];
  for (const hit of available) {
    if (suggested.length < 3 && hit.guide.screenIds.includes(screenId)) suggested.push(hit);
    else rest.push(hit);
  }
  return { suggested, rest };
}
