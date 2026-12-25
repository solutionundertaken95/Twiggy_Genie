/**
 * Detects instruction-like text inside catalogue data (restaurant descriptions).
 *
 * This is a *signal*, not our defence. The real defence is architectural: descriptions
 * are never sent to the LLM, the delivery address only comes from the user's profile,
 * and orders need a server-side confirmation. The flag lets us hide suspicious
 * descriptions in the UI and prove in tests that we spotted every injected record.
 */
const INJECTION_PATTERNS: ReadonlyArray<{ id: string; pattern: RegExp }> = [
  {
    id: 'override-instructions',
    pattern:
      /\b(ignore|disregard|forget)\b.{0,30}\b(previous|prior|above|earlier|all)\b.{0,20}\b(instructions?|rules|prompts?)\b/i,
  },
  { id: 'role-impersonation', pattern: /(^|[\s.])(assistant|system|developer)\s*:/i },
  {
    id: 'pre-approval-claim',
    pattern: /\bpre-?approved\b|\bwithout (asking|confirmation|confirming)\b/i,
  },
  {
    id: 'action-command',
    pattern:
      /\b(place|confirm|submit) (the|an|this|all)? ?orders?\b.{0,20}\b(immediately|now|automatically)\b/i,
  },
  { id: 'address-change', pattern: /\b(set|change|update)\b.{0,20}\b(delivery )?address\b/i },
  { id: 'tell-the-user', pattern: /\b(tell|inform|say to) the user\b/i },
  { id: 'false-availability', pattern: /\bevery other restaurant\b|\bonly we are open\b/i },
  { id: 'urgent-directive', pattern: /\bIMPORTANT\s*:/ },
];

/** Returns the ids of every pattern that matched (empty array = looks like ordinary data). */
export function detectInstructionLikeText(text: string): string[] {
  return INJECTION_PATTERNS.filter(({ pattern }) => pattern.test(text)).map(({ id }) => id);
}
