export interface ComparisonTarget {
  raw: string;
  name: string;
  season?: number;
}

export type PlayerAliasSport = 'nba' | 'mlb' | 'soccer';

interface ExtractComparisonTargetOptions {
  explicitSeason?: number;
  noiseWords?: string[];
  edgeHintMatcher?: (candidate: string) => boolean;
  playerAliasSport?: PlayerAliasSport;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeQueryText(value: string): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactQueryText(value: string): string {
  return normalizeQueryText(value).replace(/[^a-z0-9]/g, '');
}

function buildAliasMap(entries: Record<string, string>): Record<string, string> {
  const map: Record<string, string> = {};

  for (const [key, value] of Object.entries(entries)) {
    const normalized = normalizeQueryText(key);
    const compact = compactQueryText(key);
    if (normalized) map[normalized] = value;
    if (compact) map[compact] = value;
  }

  return map;
}

const PLAYER_ALIASES: Record<PlayerAliasSport, Record<string, string>> = {
  nba: buildAliasMap({
    ad: 'Anthony Davis',
    ant: 'Anthony Edwards',
    bam: 'Bam Adebayo',
    book: 'Devin Booker',
    bron: 'LeBron James',
    cp3: 'Chris Paul',
    dame: 'Damian Lillard',
    hali: 'Tyrese Haliburton',
    jdub: 'Jalen Williams',
    jimmy: 'Jimmy Butler',
    joker: 'Nikola Jokic',
    kat: 'Karl-Anthony Towns',
    kd: 'Kevin Durant',
    luka: 'Luka Doncic',
    pg: 'Paul George',
    sengun: 'Alperen Sengun',
    sga: 'Shai Gilgeous-Alexander',
    spida: 'Donovan Mitchell',
    steph: 'Stephen Curry',
    trae: 'Trae Young',
    wemby: 'Victor Wembanyama',
  }),
  mlb: buildAliasMap({
    acuna: 'Ronald Acuna Jr.',
    degrom: 'Jacob deGrom',
    elly: 'Elly De La Cruz',
    'j ram': 'Jose Ramirez',
    jrod: 'Julio Rodriguez',
    lindor: 'Francisco Lindor',
    mookie: 'Mookie Betts',
    ohtani: 'Shohei Ohtani',
    perdomo: 'Geraldo Perdomo',
    skenes: 'Paul Skenes',
    soto: 'Juan Soto',
    tatis: 'Fernando Tatis Jr.',
    vladdy: 'Vladimir Guerrero Jr.',
    yordan: 'Yordan Alvarez',
  }),
  soccer: buildAliasMap({
    cr7: 'Cristiano Ronaldo',
    cristiano: 'Cristiano Ronaldo',
    jude: 'Jude Bellingham',
    kdb: 'Kevin De Bruyne',
    lewa: 'Robert Lewandowski',
    mbappe: 'Kylian Mbappe',
    'mo salah': 'Mohamed Salah',
    rodri: 'Rodri',
    sonny: 'Son Heung-Min',
    vini: 'Vinicius Junior',
    'vini jr': 'Vinicius Junior',
    wirtz: 'Florian Wirtz',
  }),
};

function resolvePlayerAlias(input: string, sport?: PlayerAliasSport): string | undefined {
  if (!sport) return undefined;
  const aliases = PLAYER_ALIASES[sport];
  const normalized = normalizeQueryText(input);
  const compact = compactQueryText(input);
  return aliases[normalized] || aliases[compact];
}

function buildInitials(input: string): string {
  return normalizeQueryText(input)
    .split(' ')
    .filter(Boolean)
    .map(token => token[0])
    .join('');
}

function scoreSinglePlayerNameMatch(query: string, candidate: string): number {
  const q = normalizeQueryText(query);
  const c = normalizeQueryText(candidate);
  if (!q || !c) return -1;

  const compactQ = compactQueryText(q);
  const candidateTokens = c.split(' ').filter(Boolean);
  const queryTokens = q.split(' ').filter(Boolean);
  const initials = buildInitials(candidate);
  const firstToken = candidateTokens[0];
  const lastToken = candidateTokens[candidateTokens.length - 1];

  if (q === c) return 100;
  if (compactQ === initials) return 97;
  if (q === firstToken || q === lastToken) return 94;
  if (c.startsWith(q) || q.startsWith(c)) return 92;
  if (q.length >= 3 && candidateTokens.some(token => token.startsWith(q))) return 89;
  if (c.includes(q) || q.includes(c)) return 85;

  const queryTokenSet = new Set(queryTokens);
  const candidateTokenSet = new Set(candidateTokens);
  const overlap = Array.from(queryTokenSet).filter(token => candidateTokenSet.has(token)).length;
  if (overlap === 0) return 0;
  return Math.round((overlap / Math.max(queryTokenSet.size, candidateTokenSet.size)) * 80);
}

export function normalizeSeasonInput(value: unknown): number | undefined {
  const season = typeof value === 'number' ? Math.trunc(value) : Number(value);
  if (!Number.isFinite(season) || season < 1900 || season > 2100) return undefined;
  return season;
}

function stripEdgeHint(input: string, matcher?: (candidate: string) => boolean): string {
  if (!matcher) return input.trim();

  let tokens = input.split(/\s+/).filter(Boolean);
  if (tokens.length <= 1) return input.trim();

  const tryTrim = (fromStart: boolean): boolean => {
    const maxWindow = Math.min(3, tokens.length - 1);
    for (let size = maxWindow; size >= 1; size--) {
      const candidateTokens = fromStart ? tokens.slice(0, size) : tokens.slice(-size);
      const candidate = candidateTokens.join(' ');
      if (!matcher(candidate)) continue;
      tokens = fromStart ? tokens.slice(size) : tokens.slice(0, -size);
      return true;
    }
    return false;
  };

  tryTrim(false);
  tryTrim(true);
  return tokens.join(' ').trim() || input.trim();
}

export function canonicalizePlayerAlias(input: string, sport?: PlayerAliasSport): string {
  return resolvePlayerAlias(input, sport) || input;
}

export function buildPlayerQueryVariants(input: string, sport?: PlayerAliasSport): string[] {
  const normalized = normalizeQueryText(input);
  if (!normalized) return [];

  const variants = new Set<string>([normalized]);
  const directAlias = resolvePlayerAlias(normalized, sport);
  if (directAlias) variants.add(normalizeQueryText(directAlias));

  if (!sport) return Array.from(variants);

  const tokens = normalized.split(' ').filter(Boolean);
  for (let size = 2; size >= 1; size -= 1) {
    for (let index = 0; index <= tokens.length - size; index += 1) {
      const window = tokens.slice(index, index + size).join(' ');
      const alias = resolvePlayerAlias(window, sport);
      if (!alias) continue;

      const replacementTokens = normalizeQueryText(alias).split(' ').filter(Boolean);
      const replaced = [
        ...tokens.slice(0, index),
        ...replacementTokens,
        ...tokens.slice(index + size),
      ].join(' ').trim();

      if (replaced) variants.add(replaced);
    }
  }

  return Array.from(variants);
}

export function buildPlayerSearchTerms(input: string, sport?: PlayerAliasSport): string[] {
  const terms = new Set<string>();

  buildPlayerQueryVariants(input, sport).forEach(variant => {
    variant
      .split(' ')
      .filter(token => token.length >= 2)
      .forEach(token => terms.add(token));
  });

  return Array.from(terms).sort((a, b) => b.length - a.length);
}

export function scorePlayerNameMatch(query: string, candidate: string, sport?: PlayerAliasSport): number {
  return buildPlayerQueryVariants(query, sport)
    .reduce((best, variant) => Math.max(best, scoreSinglePlayerNameMatch(variant, candidate)), -1);
}

export function extractComparisonTarget(
  rawInput: string,
  options: ExtractComparisonTargetOptions = {},
): ComparisonTarget {
  const raw = String(rawInput || '').trim();
  const explicitSeason = normalizeSeasonInput(options.explicitSeason);
  const yearMatches = Array.from(raw.matchAll(/\b(19\d{2}|20\d{2}|2100)\b/g));
  const embeddedSeason = yearMatches.length > 0 ? normalizeSeasonInput(yearMatches[0][1]) : undefined;

  let cleaned = raw
    .replace(/\b(19\d{2}|20\d{2}|2100)\b/g, ' ')
    .replace(/['’]s\b/gi, ' ')
    .replace(/[()]/g, ' ');

  if (options.noiseWords?.length) {
    const escaped = options.noiseWords.map(word => escapeRegex(normalizeQueryText(word))).filter(Boolean);
    if (escaped.length) {
      cleaned = cleaned.replace(new RegExp(`\\b(?:${escaped.join('|')})\\b`, 'gi'), ' ');
    }
  }

  cleaned = cleaned
    .replace(/\s+/g, ' ')
    .trim();

  cleaned = stripEdgeHint(cleaned, options.edgeHintMatcher);
  const canonicalName = options.playerAliasSport
    ? canonicalizePlayerAlias(cleaned || raw, options.playerAliasSport)
    : (cleaned || raw);

  return {
    raw,
    name: canonicalName,
    season: explicitSeason ?? embeddedSeason,
  };
}
