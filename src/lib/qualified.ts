// The one definition of a qualified candidate, shared by every tab.
import { tradeOf } from './demand.js';

export interface QualifiableCandidate {
  'NZ Citizenship Status'?: string;
  Category?: string;
}

// Qualified candidate = NZ Citizen whose Category matches a trade with an open JobAdder job (keyword
// match, see tradeOf). Long Category values are AI explanations rather than a category, so they count as
// unclassified. openTrades null = open jobs unknown (demand feed down): any classified category counts.
// shortcut: open jobs are today's, so past months are judged against today's jobs; snapshot them if that matters.
export function candidateQualifier(openTrades: string[] | null) {
  const open = openTrades && new Set(openTrades);
  return (f: QualifiableCandidate) => {
    const category = f.Category?.trim() ?? '';
    return (
      f['NZ Citizenship Status'] === 'NZ Citizen' &&
      category.length > 0 && category.length <= 60 &&
      (!open || open.has(tradeOf(category) ?? ''))
    );
  };
}
