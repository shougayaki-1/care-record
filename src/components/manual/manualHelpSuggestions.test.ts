import { describe, expect, it } from 'vitest';
import { selectManualHelpSuggestions } from './manualHelpSuggestions';

const past = { guide: { id: 'past', screenIds: ['reports.list'] }, stepId: 2 };
const shift = { guide: { id: 'shift', screenIds: ['shifts.my'] }, stepId: 1 };
const all = [past, shift];

describe('static help suggestions', () => {
  it('groups screen matches without changing the guide or matching step', () => {
    const result = selectManualHelpSuggestions(all, false, 'shifts.my');
    expect(result).toEqual({ suggested: [shift], rest: [past] });
    expect(result.suggested[0]).toBe(shift);
    expect(all).toEqual([past, shift]);
  });

  it('leaves explicit search ranking and matching steps untouched', () => {
    expect(selectManualHelpSuggestions(all, true, 'shifts.my')).toEqual({ suggested: [], rest: all });
    expect(selectManualHelpSuggestions(all, true, 'shifts.my').rest).toBe(all);
  });

  it('falls back to the unmodified list on unknown or missing screens and never invents hits', () => {
    for (const screenId of [undefined, 'unknown.screen']) {
      expect(selectManualHelpSuggestions(all, false, screenId).rest).toEqual(all);
    }
    expect(selectManualHelpSuggestions([], false, 'shifts.my')).toEqual({ suggested: [], rest: [] });
  });

  it('extends through catalog metadata only and limits suggestions without losing the other guides', () => {
    const added = Array.from({ length: 4 }, (_, index) => ({
      guide: { id: `guide-${index}`, screenIds: ['future.screen'] }, stepId: 1,
    }));
    const result = selectManualHelpSuggestions([...all, ...added], false, 'future.screen');
    expect(result).toEqual({ suggested: added.slice(0, 3), rest: [...all, added[3]] });
  });
});
