// Season windows per sport.
//
// espn_games_cache historically held roughly one season per sport, so
// "all final games" queries meant "this season" by accident. Once history
// accumulates (or is backfilled), every unbounded query silently becomes a
// multi-season blend: records read "35-16", season averages span rosters,
// and Pythagorean-luck thresholds calibrated for one season fire constantly.
// Query sites that mean "this season" must say so — via this helper.
//
// A season is "current" once today reaches its anchor date (a date by which
// that season reliably has games). Before the anchor, the previous season is
// still the one users mean: in August, "how are the Chiefs?" is about last
// season, not the season that starts next month.

export interface SeasonWindow {
  /** Inclusive ISO date the season's games begin (preseason included) */
  start: string;
  /** e.g. "2025-26" or "2026" */
  label: string;
}

interface SeasonConfig {
  /** Month/day the season's games begin (window start) */
  beginMonth: number;
  beginDay: number;
  /** Month/day by which the season has reliably started (rollover trigger) */
  anchorMonth: number;
  anchorDay: number;
  /** Season labeled by single calendar year (MLB) vs cross-year ("2025-26") */
  singleYear: boolean;
}

const SEASON_CONFIG: Record<string, SeasonConfig> = {
  nfl:   { beginMonth: 8,  beginDay: 1,  anchorMonth: 9,  anchorDay: 10, singleYear: false },
  cfb:   { beginMonth: 8,  beginDay: 15, anchorMonth: 9,  anchorDay: 5,  singleYear: false },
  nba:   { beginMonth: 10, beginDay: 1,  anchorMonth: 10, anchorDay: 25, singleYear: false },
  nhl:   { beginMonth: 9,  beginDay: 25, anchorMonth: 10, anchorDay: 15, singleYear: false },
  ncaab: { beginMonth: 11, beginDay: 1,  anchorMonth: 11, anchorDay: 10, singleYear: false },
  mlb:   { beginMonth: 3,  beginDay: 1,  anchorMonth: 4,  anchorDay: 1,  singleYear: true },
};

/** Callers hold either sport keys ('nba') or sport_type values ('basketball_nba') */
const SPORT_TYPE_ALIASES: Record<string, string> = {
  basketball_nba: 'nba',
  football_nfl: 'nfl',
  baseball: 'mlb',
  basketball: 'ncaab',
  football_college: 'cfb',
  hockey_nhl: 'nhl',
};

function todayET(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
}

function isoDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * The season window for a sport as of `today` (ISO date, defaults to now in
 * ET). `start` bounds queries: `.gte('game_date', window.start)`.
 */
export function getSeasonWindow(sport: string, today?: string): SeasonWindow {
  const config = SEASON_CONFIG[SPORT_TYPE_ALIASES[sport] || sport];
  const asOf = today || todayET();
  if (!config) {
    // Unknown sport: trailing 365 days keeps behavior sane without a schedule
    const [y, m, d] = asOf.split('-').map(Number);
    return { start: isoDate(y - 1, m, d), label: 'trailing-365d' };
  }

  const year = Number(asOf.slice(0, 4));
  const anchor = isoDate(year, config.anchorMonth, config.anchorDay);
  const seasonYear = asOf >= anchor ? year : year - 1;
  const start = isoDate(seasonYear, config.beginMonth, config.beginDay);
  const label = config.singleYear
    ? String(seasonYear)
    : `${seasonYear}-${String((seasonYear + 1) % 100).padStart(2, '0')}`;
  return { start, label };
}
