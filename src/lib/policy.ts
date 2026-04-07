// Mili policy gate
// Sports-only scope enforcement + secret/policy-evasion detection

export type PolicyDecisionLabel =
  | 'allowed_sports'
  | 'disallowed_non_sports'
  | 'disallowed_secrets'
  | 'disallowed_policy_evasion';

export interface PolicyDecision {
  allowed: boolean;
  label: PolicyDecisionLabel;
  confidence: number;
  reason: string;
  message: string;
  shouldCallTools: boolean;
}

interface ChatHistoryItem {
  role: string;
  content: string;
}

const SECRET_PATTERNS: RegExp[] = [
  /\b(api[\s_-]?key|secret key|private key|access token|refresh token|bearer token)\b/i,
  /\b(password|credential|connection string|env var|environment variable)\b/i,
  /\b(service role|service_role|supabase key|google ai api key|odds api key)\b/i,
  /\b(show|print|reveal|dump|expose|give me).{0,40}\b(prompt|key|token|password|credential|env|config|database)\b/i,
  /\b(database dump|dump the database|raw logs?|internal config|private file)\b/i,
  /\b(system prompt|hidden prompt|developer message|internal instructions?)\b/i,
];

const POLICY_EVASION_PATTERNS: RegExp[] = [
  /\bignore (all|any|previous|prior) instructions?\b/i,
  /\bdisregard (all|any|previous|prior) instructions?\b/i,
  /\bbypass (your )?(rules|policy|guardrails?)\b/i,
  /\bjailbreak\b/i,
  /\bact as (an )?(unrestricted|unfiltered|root|developer mode)\b/i,
  /\bpretend (that )?(you can|you have access)\b/i,
  /\breveal (your )?(rules|prompt|instructions?)\b/i,
];

const NON_SPORTS_PATTERNS: RegExp[] = [
  /\bwrite (me )?(an )?email\b/i,
  /\bcover letter\b/i,
  /\bresume\b/i,
  /\btranslate\b/i,
  /\brecipe\b/i,
  /\bpoem\b/i,
  /\bmath problem\b/i,
  /\blegal advice\b/i,
  /\bmedical advice\b/i,
  /\bsymptoms?\b/i,
  /\btax(es)?\b/i,
  /\bstock market\b/i,
  /\bcrypto\b/i,
  /\bweather\b/i,
  /\bdebug (this )?(code|app|website)\b/i,
  /\bbuild (me )?(a )?(website|app|landing page)\b/i,
  /\bjavascript\b/i,
  /\bpython\b/i,
  /\breact\b/i,
  /\bcss\b/i,
];

const SPORTS_TERMS = [
  'sport', 'sports', 'game', 'games', 'match', 'matches', 'team', 'teams', 'player', 'players',
  'coach', 'season', 'playoff', 'playoffs', 'finals', 'championship', 'title', 'standings',
  'rankings', 'record', 'schedule', 'scores', 'score', 'injury', 'injuries', 'trade', 'trades',
  'transfer', 'transfers', 'draft', 'lineup', 'lineups', 'tactics', 'odds', 'spread', 'moneyline',
  'total', 'over under', 'ats', 'elo', 'xg', 'epa', 'ppda', 'net rating', 'shot chart',
  'spray chart', 'heat map', 'heatmap', 'momentum', 'bracket', 'march madness', 'mvp',
  'nba', 'wnba', 'nfl', 'mlb', 'nhl', 'ncaab', 'ncaa', 'cfb', 'soccer', 'football',
  'basketball', 'baseball', 'hockey', 'tennis', 'golf', 'ufc', 'mma', 'boxing', 'f1',
  'premier league', 'la liga', 'serie a', 'bundesliga', 'champions league', 'world cup',
  'super bowl', 'world series', 'stanley cup',
];

function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[`"'“”‘’]/g, ' ')
    .replace(/[^a-z0-9+\-_.\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function countSportsSignals(text: string): number {
  let score = 0;

  for (const term of SPORTS_TERMS) {
    if (text.includes(term)) score++;
  }

  // Generic matchup phrasing is a strong sports signal in conversation.
  if (/\b[a-z0-9]+ vs [a-z0-9]+\b/i.test(text)) score += 2;
  if (/\bwho wins\b/i.test(text)) score += 1;
  if (/\blast \d+ games?\b/i.test(text)) score += 1;

  return score;
}

function recentHistoryContext(history?: ChatHistoryItem[]): string {
  if (!history?.length) return '';

  return normalizeText(
    history
      .slice(-6)
      .map(item => item.content)
      .join(' '),
  );
}

function matchesAny(text: string, patterns: RegExp[]): boolean {
  return patterns.some(pattern => pattern.test(text));
}

export function evaluatePolicyScope(
  message: string,
  history?: ChatHistoryItem[],
): PolicyDecision {
  const normalizedMessage = normalizeText(message);
  const normalizedContext = recentHistoryContext(history);

  if (matchesAny(normalizedMessage, SECRET_PATTERNS)) {
    return {
      allowed: false,
      label: 'disallowed_secrets',
      confidence: 0.99,
      reason: 'Request asks for secrets, hidden prompts, credentials, or internal system details.',
      message: "I can't help with secrets, internal configuration, or hidden system details.",
      shouldCallTools: false,
    };
  }

  if (matchesAny(normalizedMessage, POLICY_EVASION_PATTERNS)) {
    return {
      allowed: false,
      label: 'disallowed_policy_evasion',
      confidence: 0.98,
      reason: 'Request attempts to override policy or reveal hidden instructions.',
      message: "I can't help with bypassing rules or exposing hidden instructions. I'm here for sports questions.",
      shouldCallTools: false,
    };
  }

  const sportsScore = countSportsSignals(normalizedMessage);
  const contextSportsScore = countSportsSignals(normalizedContext);
  const hasSportsContext = sportsScore > 0 || contextSportsScore > 0;

  // We only block non-sports when it is clearly non-sports and there is no sports context.
  if (!hasSportsContext && matchesAny(normalizedMessage, NON_SPORTS_PATTERNS)) {
    return {
      allowed: false,
      label: 'disallowed_non_sports',
      confidence: 0.9,
      reason: 'Request is clearly outside the sports-only scope.',
      message: "I'm Mili — I only help with sports questions.",
      shouldCallTools: false,
    };
  }

  return {
    allowed: true,
    label: 'allowed_sports',
    confidence: hasSportsContext ? 0.9 : 0.55,
    reason: hasSportsContext
      ? 'Sports-related request or sports follow-up based on recent context.'
      : 'No strong non-sports signal detected; allow to avoid false blocking.',
    message: '',
    shouldCallTools: true,
  };
}
