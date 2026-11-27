import { safeText } from '../text';
import type { Reason } from '../types';
import { outcome, reason, type CheckContext, type CheckOutcome } from './types';

/** Keywords that expand to a vocabulary. Policy text like "no alcohol" must catch "Craft Beer Pint". */
export const KEYWORD_SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  alcohol: [
    'alcohol',
    'alcoholic',
    'beer',
    'wine',
    'whisky',
    'whiskey',
    'vodka',
    'rum',
    'gin',
    'tequila',
    'brandy',
    'cognac',
    'liquor',
    'lager',
    'stout',
    'pilsner',
    'ipa',
    'champagne',
    'prosecco',
    'cocktail',
    'mojito',
    'sangria',
    'sake',
    'scotch',
    'bourbon',
    'cider',
  ],
  tobacco: ['tobacco', 'cigarette', 'cigarettes', 'cigar', 'vape', 'hookah', 'shisha'],
};

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Expand a policy keyword list into the concrete terms to look for (lowercase, de-duplicated). */
export function expandKeywords(keywords: readonly string[]): { term: string; origin: string }[] {
  const seen = new Set<string>();
  const out: { term: string; origin: string }[] = [];
  for (const raw of keywords) {
    const k = raw.trim().toLowerCase();
    if (!k) continue;
    for (const term of KEYWORD_SYNONYMS[k] ?? [k]) {
      if (!seen.has(term)) {
        seen.add(term);
        out.push({ term, origin: k });
      }
    }
  }
  return out;
}

/** Whole-word match with simple plural, Unicode-aware ("beer" matches "Beers" but "gin" does not match "ginger"). */
export function matchesTerm(text: string, term: string): boolean {
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(term)}(?:s|es)?(?![\\p{L}\\p{N}])`, 'iu');
  return re.test(text);
}

/** Blocked keywords (e.g. alcohol) over vendor, line items and the member's note. */
export function blockedKeywordsCheck(ctx: CheckContext): CheckOutcome {
  const keywords = ctx.policy.blockedKeywords ?? [];
  if (keywords.length === 0) return outcome('blocked_keywords', 'skip');

  const targets: { label: string; text: string }[] = [
    { label: 'vendor', text: ctx.receipt.vendor },
    ...ctx.receipt.line_items.map((li) => ({ label: 'line item', text: li.description })),
    ...(ctx.claim.note ? [{ label: 'claim note', text: ctx.claim.note }] : []),
  ];

  const reasons: Reason[] = [];
  const seenOrigins = new Set<string>();
  for (const { term, origin } of expandKeywords(keywords)) {
    if (seenOrigins.has(origin + '|' + term)) continue;
    const hit = targets.find((t) => t.text && matchesTerm(t.text, term));
    if (hit) {
      seenOrigins.add(origin + '|' + term);
      reasons.push(
        reason(
          'BLOCKED_KEYWORD',
          'block',
          `Club policy blocks "${origin}"; found "${term}" in ${hit.label} "${safeText(hit.text, 60)}".`,
        ),
      );
      if (reasons.length >= 3) break;
    }
  }
  return outcome('blocked_keywords', reasons.length ? 'fail' : 'pass', reasons);
}
