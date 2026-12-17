// School names for college teams, keyed by ESPN team id.
//
// The games cache stores college teams by mascot + abbreviation only
// ("Wildcats", "UK"), so "Kentucky" or "Missouri Tigers" — how people actually
// ask — could not be resolved, and a bare mascot is shared by dozens of
// schools. ESPN's public team directory maps the same ids to school names.
// Fetched at most once a day per sport; any failure falls back to an empty
// map, leaving mascot/abbreviation matching exactly as before.

const DIRECTORY_PATHS: Record<string, string> = {
  ncaab: 'basketball/mens-college-basketball',
  cfb: 'football/college-football',
};

const TTL_MS = 24 * 60 * 60 * 1000;
const RETRY_AFTER_FAILURE_MS = 10 * 60 * 1000;
const cache = new Map<string, { fetchedAt: number; aliases: Map<string, string[]> }>();

interface EspnTeam {
  id?: string;
  location?: string;
  displayName?: string;
  shortDisplayName?: string;
  nickname?: string;
}

/** Map of ESPN team id -> school-name aliases (e.g. "Kentucky", "Kentucky Wildcats"). */
export async function getTeamAliases(sport: string): Promise<Map<string, string[]>> {
  const directoryPath = DIRECTORY_PATHS[sport];
  if (!directoryPath) return new Map(); // pro leagues: names are already unique

  const cached = cache.get(sport);
  if (cached && Date.now() - cached.fetchedAt < TTL_MS) return cached.aliases;

  const aliases = new Map<string, string[]>();
  try {
    const response = await fetch(
      `https://site.api.espn.com/apis/site/v2/sports/${directoryPath}/teams?limit=1000`,
      { signal: AbortSignal.timeout(8_000) },
    );
    if (!response.ok) throw new Error(`ESPN teams ${response.status}`);
    const body = await response.json();
    const teams: Array<{ team?: EspnTeam }> = body?.sports?.[0]?.leagues?.[0]?.teams ?? [];
    for (const { team } of teams) {
      if (!team?.id) continue;
      const names = [team.displayName, team.location, team.shortDisplayName, team.nickname]
        .filter((name): name is string => typeof name === 'string' && name.trim().length > 0);
      aliases.set(String(team.id), Array.from(new Set(names)));
    }
  } catch (error) {
    console.warn(`[Mili] Team directory unavailable for ${sport}: ${error instanceof Error ? error.message : error}`);
    // Stale beats empty; retry in 10 minutes rather than on every prediction
    const fallback = cached?.aliases ?? aliases;
    cache.set(sport, { fetchedAt: Date.now() - TTL_MS + RETRY_AFTER_FAILURE_MS, aliases: fallback });
    return fallback;
  }

  cache.set(sport, { fetchedAt: Date.now(), aliases });
  return aliases;
}
