// Walk-forward MLB starting-pitcher quality.
//
// Announced probable starters are pre-game knowledge, so they are legitimate
// walk-forward features. Quality is FIP-based (fielding-independent pitching:
// HR, BB, K per inning), computed strictly from appearances BEFORE the game
// being predicted, shrunk toward league average by innings pitched — a
// April start with 8 career innings says almost nothing; an August start
// with 140 innings says a lot.
//
// The resulting feature, pitcherFipDiff = homeQuality - awayQuality, is in
// runs-per-9-innings better than league average (positive = home starter
// advantage). Missing probables read as 0 (league-average assumption).

export interface ProbableGame {
  gamePk: number;
  date: string;              // YYYY-MM-DD
  homeTeamId: number | null;
  homeTeamName: string | null;
  awayTeamId: number | null;
  awayTeamName: string | null;
  homeProbId: number | null;
  awayProbId: number | null;
  homeScore: number | null;
  awayScore: number | null;
}

export interface PitcherLog {
  pitcherId: number;
  date: string;              // YYYY-MM-DD
  ipOuts: number;            // innings pitched, in outs (5.1 IP = 16)
  hr: number;
  bb: number;
  so: number;
  er: number;
}

/** Innings after which a pitcher's own FIP gets half weight vs league average */
const SHRINKAGE_INNINGS = 40;
/** League totals below this many innings return quality 0 (early-season noise) */
const MIN_LEAGUE_INNINGS = 200;

interface PitcherTotals { ipOuts: number; hr: number; bb: number; so: number }

/**
 * Consumes appearance logs in date order and answers "how good is this
 * pitcher, knowing only appearances before date D?"
 */
export class PitcherQualityTracker {
  private logs: PitcherLog[];
  private cursor = 0;
  private pitchers = new Map<number, PitcherTotals>();
  private league = { ipOuts: 0, hr: 0, bb: 0, so: 0, er: 0 };

  constructor(logs: PitcherLog[]) {
    this.logs = [...logs].sort((a, b) => a.date.localeCompare(b.date));
  }

  /** Consume all appearances strictly before `date` */
  advanceTo(date: string): void {
    while (this.cursor < this.logs.length && this.logs[this.cursor].date < date) {
      const log = this.logs[this.cursor++];
      if (!Number.isFinite(log.ipOuts) || log.ipOuts <= 0) continue;
      let totals = this.pitchers.get(log.pitcherId);
      if (!totals) {
        totals = { ipOuts: 0, hr: 0, bb: 0, so: 0 };
        this.pitchers.set(log.pitcherId, totals);
      }
      totals.ipOuts += log.ipOuts;
      totals.hr += log.hr || 0;
      totals.bb += log.bb || 0;
      totals.so += log.so || 0;
      this.league.ipOuts += log.ipOuts;
      this.league.hr += log.hr || 0;
      this.league.bb += log.bb || 0;
      this.league.so += log.so || 0;
      this.league.er += log.er || 0;
    }
  }

  /**
   * Runs-per-9 better than league average, shrunk by innings pitched.
   * 0 when unknown pitcher, no innings, or league sample still tiny.
   */
  quality(pitcherId: number | null | undefined): number {
    if (pitcherId == null) return 0;
    const leagueIP = this.league.ipOuts / 3;
    if (leagueIP < MIN_LEAGUE_INNINGS) return 0;

    const totals = this.pitchers.get(pitcherId);
    if (!totals || totals.ipOuts <= 0) return 0;

    const fipCore = (t: PitcherTotals, ip: number) =>
      (13 * t.hr + 3 * t.bb - 2 * t.so) / ip;

    // League constant chosen so league-average FIP equals league ERA
    const leagueERA = (9 * this.league.er) / leagueIP;
    const constant = leagueERA - fipCore(this.league, leagueIP);

    const ip = totals.ipOuts / 3;
    const pitcherFIP = fipCore(totals, ip) + constant;
    const shrink = ip / (ip + SHRINKAGE_INNINGS);
    return (leagueERA - pitcherFIP) * shrink;
  }
}

export interface PitcherProviderDiagnostics {
  espnTeamsMatched: number;
  espnTeamsUnmatched: string[];
  gamesWithFeature: number;
  gamesWithoutFeature: number;
}

/**
 * Builds a per-game extras provider for the backtest CLI.
 *
 * ESPN caches nicknames ("Rays"); the MLB Stats API uses full names
 * ("Tampa Bay Rays") — resolved by suffix match. Doubleheaders (same date,
 * same teams, two games) are disambiguated by final score.
 *
 * Call with games in ascending date order (throws if not — quality must
 * never see future appearances).
 */
export function buildPitcherFeatureProvider(
  probables: ProbableGame[],
  logs: PitcherLog[],
): {
  extrasFor: (game: {
    date: string; homeTeamName: string; awayTeamName: string;
    homeScore: number; awayScore: number;
  }) => Record<string, number> | undefined;
  diagnostics: () => PitcherProviderDiagnostics;
} {
  const tracker = new PitcherQualityTracker(logs);

  // MLB team name resolution
  const mlbTeamNames = new Map<number, string>();
  for (const p of probables) {
    if (p.homeTeamId != null && p.homeTeamName) mlbTeamNames.set(p.homeTeamId, p.homeTeamName);
    if (p.awayTeamId != null && p.awayTeamName) mlbTeamNames.set(p.awayTeamId, p.awayTeamName);
  }
  const nicknameToMlbId = new Map<string, number>();
  const unmatchedNames = new Set<string>();
  function resolveTeam(espnName: string): number | null {
    const nickname = espnName.trim().toLowerCase();
    if (nicknameToMlbId.has(nickname)) return nicknameToMlbId.get(nickname)!;
    for (const [id, fullName] of mlbTeamNames) {
      const full = fullName.toLowerCase();
      if (full === nickname || full.endsWith(` ${nickname}`)) {
        nicknameToMlbId.set(nickname, id);
        return id;
      }
    }
    unmatchedNames.add(espnName);
    return null;
  }

  // date|homeMlbId -> probables that day (usually 1; 2 for doubleheaders)
  const byDateHome = new Map<string, ProbableGame[]>();
  for (const p of probables) {
    if (p.homeTeamId == null) continue;
    const key = `${p.date}|${p.homeTeamId}`;
    const list = byDateHome.get(key) || [];
    list.push(p);
    byDateHome.set(key, list);
  }

  let lastDate = '';
  let withFeature = 0;
  let withoutFeature = 0;

  function extrasFor(game: {
    date: string; homeTeamName: string; awayTeamName: string;
    homeScore: number; awayScore: number;
  }): Record<string, number> | undefined {
    if (game.date < lastDate) {
      throw new Error(`extrasFor called out of date order: ${game.date} after ${lastDate}`);
    }
    lastDate = game.date;
    tracker.advanceTo(game.date);

    const homeMlbId = resolveTeam(game.homeTeamName);
    if (homeMlbId == null) {
      withoutFeature++;
      return undefined;
    }
    const candidates = byDateHome.get(`${game.date}|${homeMlbId}`) || [];
    let probable: ProbableGame | undefined;
    if (candidates.length === 1) {
      probable = candidates[0];
    } else if (candidates.length > 1) {
      // Doubleheader: the final score identifies the game
      probable = candidates.find(c =>
        c.homeScore === game.homeScore && c.awayScore === game.awayScore);
    }
    if (!probable || (probable.homeProbId == null && probable.awayProbId == null)) {
      withoutFeature++;
      return undefined;
    }

    withFeature++;
    return {
      pitcherFipDiff:
        tracker.quality(probable.homeProbId) - tracker.quality(probable.awayProbId),
    };
  }

  return {
    extrasFor,
    diagnostics: () => ({
      espnTeamsMatched: nicknameToMlbId.size,
      espnTeamsUnmatched: Array.from(unmatchedNames),
      gamesWithFeature: withFeature,
      gamesWithoutFeature: withoutFeature,
    }),
  };
}
