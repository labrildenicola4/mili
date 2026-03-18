'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';

// ============================================================
// Types
// ============================================================

interface TeamData {
  name: string;
  seed: number | null;
  trs: number | null;
  uvi: number | null;
  archetype: string | null;
  record: string | null;
  elo: number | null;
  winPct: number | null;
}

interface Matchup {
  id: string;
  round: number;        // 0=R64, 1=R32, 2=S16, 3=E8, 4=F4, 5=Championship
  region: string;
  topTeam: TeamData | null;
  bottomTeam: TeamData | null;
  pick: 'top' | 'bottom' | null;
  topSource: string | null;   // matchup ID that feeds top slot
  bottomSource: string | null; // matchup ID that feeds bottom slot
  gameId: string | null;
  status: string; // 'final', 'scheduled', 'in_progress', 'pick'
}

interface AggregateScore {
  bracketProbability: number;  // product of all pick probabilities
  expectedPoints: number;      // ESPN scoring weighted
  chalkPct: number;            // % picks that are favorites
  picksMade: number;
  totalGames: number;
}

// Round labels
const ROUND_NAMES = ['Round of 64', 'Round of 32', 'Sweet 16', 'Elite 8', 'Final Four', 'Championship'];
const ROUND_POINTS = [10, 20, 40, 80, 160, 320]; // ESPN bracket scoring
const REGIONS = ['East', 'West', 'South', 'Midwest'];

// ============================================================
// Client-side Log5 probability
// ============================================================

function log5(winPctA: number, winPctB: number): number {
  const pA = Math.max(0.01, Math.min(0.99, winPctA));
  const pB = Math.max(0.01, Math.min(0.99, winPctB));
  return (pA - pA * pB) / (pA + pB - 2 * pA * pB);
}

function computeMatchupProb(teamA: TeamData | null, teamB: TeamData | null): { top: number; bottom: number } | null {
  if (!teamA || !teamB) return null;

  // TRS-adjusted Log5
  const trsA = teamA.trs ?? 50;
  const trsB = teamB.trs ?? 50;
  const winPctA = teamA.winPct ?? 0.5;
  const winPctB = teamB.winPct ?? 0.5;

  const l5 = log5(winPctA, winPctB);
  const trsDiff = (trsA - trsB) / 20;
  const trsBased = 1 / (1 + Math.exp(-trsDiff));
  const blended = 0.60 * l5 + 0.40 * trsBased;

  return {
    top: Math.round(blended * 1000) / 10,
    bottom: Math.round((1 - blended) * 1000) / 10,
  };
}

// ============================================================
// Build initial bracket structure (64-team, 4 regions)
// ============================================================

function buildEmptyBracket(): Matchup[] {
  const matchups: Matchup[] = [];
  const SEED_MATCHUPS = [[1, 16], [8, 9], [5, 12], [4, 13], [6, 11], [3, 14], [7, 10], [2, 15]];

  for (const region of REGIONS) {
    const r = region.toLowerCase();

    // Round of 64 (8 games per region)
    for (let i = 0; i < 8; i++) {
      matchups.push({
        id: `r64_${r}_${i}`,
        round: 0,
        region,
        topTeam: null,
        bottomTeam: null,
        pick: null,
        topSource: null,
        bottomSource: null,
        gameId: null,
        status: 'scheduled',
      });
    }

    // Round of 32 (4 games per region)
    for (let i = 0; i < 4; i++) {
      matchups.push({
        id: `r32_${r}_${i}`,
        round: 1,
        region,
        topTeam: null,
        bottomTeam: null,
        pick: null,
        topSource: `r64_${r}_${i * 2}`,
        bottomSource: `r64_${r}_${i * 2 + 1}`,
        gameId: null,
        status: 'scheduled',
      });
    }

    // Sweet 16 (2 per region)
    for (let i = 0; i < 2; i++) {
      matchups.push({
        id: `s16_${r}_${i}`,
        round: 2,
        region,
        topTeam: null,
        bottomTeam: null,
        pick: null,
        topSource: `r32_${r}_${i * 2}`,
        bottomSource: `r32_${r}_${i * 2 + 1}`,
        gameId: null,
        status: 'scheduled',
      });
    }

    // Elite 8 (1 per region)
    matchups.push({
      id: `e8_${r}_0`,
      round: 3,
      region,
      topTeam: null,
      bottomTeam: null,
      pick: null,
      topSource: `s16_${r}_0`,
      bottomSource: `s16_${r}_1`,
      gameId: null,
      status: 'scheduled',
    });
  }

  // Final Four (2 games)
  const regionKeys = REGIONS.map(r => r.toLowerCase());
  matchups.push({
    id: 'f4_0',
    round: 4,
    region: 'Final Four',
    topTeam: null,
    bottomTeam: null,
    pick: null,
    topSource: `e8_${regionKeys[0]}_0`, // East vs West winners
    bottomSource: `e8_${regionKeys[1]}_0`,
    gameId: null,
    status: 'scheduled',
  });
  matchups.push({
    id: 'f4_1',
    round: 4,
    region: 'Final Four',
    topTeam: null,
    bottomTeam: null,
    pick: null,
    topSource: `e8_${regionKeys[2]}_0`, // South vs Midwest winners
    bottomSource: `e8_${regionKeys[3]}_0`,
    gameId: null,
    status: 'scheduled',
  });

  // Championship
  matchups.push({
    id: 'champ_0',
    round: 5,
    region: 'Championship',
    topTeam: null,
    bottomTeam: null,
    pick: null,
    topSource: 'f4_0',
    bottomSource: 'f4_1',
    gameId: null,
    status: 'scheduled',
  });

  return matchups;
}

// ============================================================
// Main component
// ============================================================

export default function BracketPage() {
  const [matchups, setMatchups] = useState<Matchup[]>(buildEmptyBracket());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [profileMap, setProfileMap] = useState<Map<string, any>>(new Map());
  const [activeRegion, setActiveRegion] = useState<string>('all');

  // Fetch bracket data
  useEffect(() => {
    async function load() {
      try {
        const res = await fetch('/api/bracket');
        const data = await res.json();
        if (data.error) {
          setError(data.error);
          setLoading(false);
          return;
        }

        // Build profile lookup
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const pMap = new Map<string, any>();
        if (data.profiles?.topProfiles) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          for (const p of data.profiles.topProfiles) pMap.set(p.team, p);
        }
        if (data.profiles?.upsetVulnerable) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          for (const p of data.profiles.upsetVulnerable) {
            if (!pMap.has(p.team)) pMap.set(p.team, p);
          }
        }
        setProfileMap(pMap);

        // Populate bracket from API data
        if (data.bracket?.rounds) {
          setMatchups(prev => populateFromAPI(prev, data.bracket, pMap));
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load bracket');
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function populateFromAPI(current: Matchup[], bracket: any, pMap: Map<string, any>): Matchup[] {
    const updated = [...current];

    // Map API bracket games into our structure
    // API returns games grouped by round name
    const roundMap: Record<string, number> = {
      'First Four': -1, 'Round of 64': 0, 'Round of 32': 1,
      'Sweet 16': 2, 'Elite 8': 3, 'Final Four': 4, 'Championship': 5,
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const allGames: any[] = [];
    for (const [roundName, games] of Object.entries(bracket.rounds || {})) {
      const roundNum = roundMap[roundName];
      if (roundNum == null || roundNum < 0) continue;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const g of games as any[]) {
        allGames.push({ ...g, roundNum });
      }
    }

    // For R64 games, try to match by region and seed ordering
    const r64Games = allGames.filter(g => g.roundNum === 0);

    // Group R64 games by region (if available) or distribute evenly
    const regionBuckets: Record<string, typeof r64Games> = { east: [], west: [], south: [], midwest: [] };
    for (const g of r64Games) {
      const reg = (g.region || '').toLowerCase();
      if (regionBuckets[reg]) {
        regionBuckets[reg].push(g);
      } else {
        // Distribute to smallest bucket
        const smallest = Object.entries(regionBuckets).sort((a, b) => a[1].length - b[1].length)[0][0];
        regionBuckets[smallest].push(g);
      }
    }

    // Populate R64 matchups
    for (const region of REGIONS) {
      const r = region.toLowerCase();
      const games = regionBuckets[r] || [];
      for (let i = 0; i < Math.min(games.length, 8); i++) {
        const g = games[i];
        const idx = updated.findIndex(m => m.id === `r64_${r}_${i}`);
        if (idx < 0) continue;

        const profile = (name: string): TeamData => {
          const p = pMap.get(name);
          return {
            name,
            seed: g.homeSeed ?? g.awaySeed ?? null,
            trs: p?.trs ?? null,
            uvi: p?.uvi ?? null,
            archetype: p?.archetype ?? null,
            record: p?.record ?? null,
            elo: p?.elo ?? null,
            winPct: p?.metrics?.actualWinPct ?? null,
          };
        };

        // Top team = lower seed (better), bottom = higher seed
        const homeSeed = g.homeSeed ?? 99;
        const awaySeed = g.awaySeed ?? 99;
        const homeTeam = profile(g.homeTeam);
        homeTeam.seed = g.homeSeed;
        const awayTeam = profile(g.awayTeam);
        awayTeam.seed = g.awaySeed;

        if (homeSeed <= awaySeed) {
          updated[idx].topTeam = homeTeam;
          updated[idx].bottomTeam = awayTeam;
        } else {
          updated[idx].topTeam = awayTeam;
          updated[idx].bottomTeam = homeTeam;
        }

        updated[idx].gameId = g.gameId;
        updated[idx].status = g.status;

        // Auto-fill completed game picks
        if (g.status === 'final' && g.winner) {
          const winnerIsTop = updated[idx].topTeam?.name === g.winner;
          updated[idx].pick = winnerIsTop ? 'top' : 'bottom';
        }
      }
    }

    // Cascade completed picks forward
    cascadeAllPicks(updated);

    return updated;
  }

  function cascadeAllPicks(matchupList: Matchup[]) {
    // Process rounds in order, cascading picks forward
    for (let round = 0; round <= 5; round++) {
      const roundMatchups = matchupList.filter(m => m.round === round);
      for (const m of roundMatchups) {
        if (m.pick) {
          const winner = m.pick === 'top' ? m.topTeam : m.bottomTeam;
          if (!winner) continue;

          // Find the matchup this feeds into
          const downstream = matchupList.find(d =>
            d.topSource === m.id || d.bottomSource === m.id
          );
          if (!downstream) continue;

          if (downstream.topSource === m.id) {
            downstream.topTeam = { ...winner };
          } else {
            downstream.bottomTeam = { ...winner };
          }
        }
      }
    }
  }

  // Handle user pick
  const makePick = useCallback((matchupId: string, pick: 'top' | 'bottom') => {
    setMatchups(prev => {
      const updated = prev.map(m => ({ ...m }));
      const idx = updated.findIndex(m => m.id === matchupId);
      if (idx < 0) return prev;

      const matchup = updated[idx];

      // Don't allow changing completed game results
      if (matchup.status === 'final') return prev;

      // If changing an existing pick, clear downstream picks
      if (matchup.pick !== null && matchup.pick !== pick) {
        clearDownstream(updated, matchupId);
      }

      matchup.pick = pick;
      matchup.status = 'pick';
      const winner = pick === 'top' ? matchup.topTeam : matchup.bottomTeam;

      if (winner) {
        // Find downstream matchup and populate
        const downstream = updated.find(d => d.topSource === matchupId || d.bottomSource === matchupId);
        if (downstream) {
          if (downstream.topSource === matchupId) {
            downstream.topTeam = { ...winner };
          } else {
            downstream.bottomTeam = { ...winner };
          }
        }
      }

      return updated;
    });
  }, []);

  function clearDownstream(matchupList: Matchup[], sourceId: string) {
    // Find all matchups that depend on this source and clear them
    const downstream = matchupList.find(m => m.topSource === sourceId || m.bottomSource === sourceId);
    if (!downstream) return;

    // Clear the team that came from this source
    if (downstream.topSource === sourceId) {
      downstream.topTeam = null;
    } else {
      downstream.bottomTeam = null;
    }

    // Clear pick if it exists
    if (downstream.pick) {
      downstream.pick = null;
      downstream.status = 'scheduled';
      // Recurse
      clearDownstream(matchupList, downstream.id);
    }
  }

  // Compute aggregate scores
  const aggregate = useMemo((): AggregateScore => {
    let bracketProbability = 1;
    let expectedPoints = 0;
    let chalkPicks = 0;
    let picksMade = 0;
    const totalGames = matchups.filter(m => m.topTeam && m.bottomTeam).length;

    for (const m of matchups) {
      if (!m.pick || !m.topTeam || !m.bottomTeam) continue;
      picksMade++;

      const prob = computeMatchupProb(m.topTeam, m.bottomTeam);
      if (prob) {
        const pickProb = (m.pick === 'top' ? prob.top : prob.bottom) / 100;
        bracketProbability *= pickProb;
        expectedPoints += ROUND_POINTS[m.round] * pickProb;

        // Chalk = picked the favorite
        if ((m.pick === 'top' && prob.top >= 50) || (m.pick === 'bottom' && prob.bottom >= 50)) {
          chalkPicks++;
        }
      }
    }

    return {
      bracketProbability: picksMade > 0 ? bracketProbability * 100 : 0,
      expectedPoints: Math.round(expectedPoints),
      chalkPct: picksMade > 0 ? Math.round((chalkPicks / picksMade) * 100) : 0,
      picksMade,
      totalGames: Math.max(totalGames, 63),
    };
  }, [matchups]);

  // Filter matchups by region
  const filteredMatchups = useMemo(() => {
    if (activeRegion === 'all') return matchups;
    if (activeRegion === 'final') return matchups.filter(m => m.round >= 4);
    return matchups.filter(m => m.region.toLowerCase() === activeRegion.toLowerCase() && m.round <= 3);
  }, [matchups, activeRegion]);

  // Group by round
  const groupedByRound = useMemo(() => {
    const groups: Record<number, Matchup[]> = {};
    for (const m of filteredMatchups) {
      if (!groups[m.round]) groups[m.round] = [];
      groups[m.round].push(m);
    }
    return groups;
  }, [filteredMatchups]);

  if (loading) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', maxWidth: 900, margin: '0 auto', justifyContent: 'center', alignItems: 'center' }}>
        <LoadingSpinner />
        <p style={{ color: 'var(--text-secondary)', marginTop: 16, fontSize: 14 }}>Loading bracket data...</p>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', maxWidth: 900, margin: '0 auto' }}>
      {/* Header */}
      <header className="glass-header" style={{
        position: 'sticky', top: 0, zIndex: 50,
        padding: '12px 20px',
        display: 'flex', alignItems: 'center', gap: 14,
      }}>
        <a href="/" style={{
          width: 32, height: 32, borderRadius: 10,
          border: '1px solid rgba(120, 160, 100, 0.1)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          color: 'var(--text)', textDecoration: 'none', fontSize: 16,
        }}>
          &#8592;
        </a>
        <div style={{ flex: 1 }}>
          <h1 className="font-display" style={{ fontSize: 20, fontWeight: 600, letterSpacing: '0.02em' }}>
            March Madness Bracket
          </h1>
          <p className="font-mono" style={{ fontSize: 9, color: 'var(--text-secondary)', letterSpacing: '0.08em', textTransform: 'uppercase', marginTop: 1 }}>
            TRS-Adjusted Probabilities
          </p>
        </div>
        <div className="glass-badge" style={{ color: 'var(--gold)' }}>
          {aggregate.picksMade}/{aggregate.totalGames} picks
        </div>
      </header>

      {/* Aggregate Scores Bar */}
      <div style={{ padding: '12px 16px 0' }}>
        <div className="glass-card" style={{ padding: '14px 18px', display: 'flex', gap: 2, justifyContent: 'space-between' }}>
          <AggregateItem
            label="Bracket Score"
            value={aggregate.bracketProbability < 0.001 && aggregate.picksMade > 5
              ? `${aggregate.bracketProbability.toExponential(1)}%`
              : `${aggregate.bracketProbability.toFixed(aggregate.bracketProbability < 1 ? 3 : 1)}%`
            }
            sublabel="probability"
            color="var(--gold)"
          />
          <Divider />
          <AggregateItem
            label="Exp. Points"
            value={`${aggregate.expectedPoints}`}
            sublabel={`of ${ROUND_POINTS.reduce((a, b) => a + b, 0) * 2} max`}
            color="var(--accent)"
          />
          <Divider />
          <AggregateItem
            label="Chalk"
            value={`${aggregate.chalkPct}%`}
            sublabel={aggregate.chalkPct > 80 ? 'playing safe' : aggregate.chalkPct > 50 ? 'balanced' : 'chaos mode'}
            color={aggregate.chalkPct > 70 ? 'var(--green)' : aggregate.chalkPct > 40 ? 'var(--gold)' : 'var(--red)'}
          />
        </div>
      </div>

      {/* Region Tabs */}
      <div style={{ padding: '12px 16px 0', display: 'flex', gap: 6, overflowX: 'auto' }}>
        {['all', ...REGIONS.map(r => r.toLowerCase()), 'final'].map(tab => (
          <button
            key={tab}
            onClick={() => setActiveRegion(tab)}
            className="glass-pill"
            style={{
              padding: '6px 14px', fontSize: 12, cursor: 'pointer',
              fontFamily: 'inherit', whiteSpace: 'nowrap',
              color: activeRegion === tab ? 'var(--gold)' : 'var(--text-secondary)',
              borderColor: activeRegion === tab ? 'rgba(196, 163, 90, 0.3)' : undefined,
              background: activeRegion === tab ? 'rgba(196, 163, 90, 0.08)' : undefined,
            }}
          >
            {tab === 'all' ? 'All Regions' : tab === 'final' ? 'Final Four' : tab.charAt(0).toUpperCase() + tab.slice(1)}
          </button>
        ))}
      </div>

      {/* Error */}
      {error && (
        <div style={{ padding: '12px 16px' }}>
          <div className="glass-card" style={{ padding: '12px 16px', color: 'var(--red)', fontSize: 13 }}>
            {error}
          </div>
        </div>
      )}

      {/* Bracket — Vertical Round by Round */}
      <div style={{ flex: 1, overflow: 'auto', padding: '12px 16px 40px' }}>
        {Object.entries(groupedByRound)
          .sort(([a], [b]) => Number(a) - Number(b))
          .map(([round, games]) => (
          <div key={round} style={{ marginBottom: 20 }}>
            {/* Round Header */}
            <div style={{
              display: 'flex', alignItems: 'center', gap: 10,
              marginBottom: 10, paddingLeft: 4,
            }}>
              <span className="font-display" style={{
                fontSize: 16, fontWeight: 600, color: 'var(--gold)',
                letterSpacing: '0.02em',
              }}>
                {ROUND_NAMES[Number(round)] || `Round ${round}`}
              </span>
              <span className="font-mono" style={{ fontSize: 10, color: 'var(--text-secondary)' }}>
                {ROUND_POINTS[Number(round)]} pts each
              </span>
              <div style={{ flex: 1, height: 1, background: 'rgba(196, 163, 90, 0.1)' }} />
            </div>

            {/* Matchup Cards */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {games.map(m => (
                <MatchupCard
                  key={m.id}
                  matchup={m}
                  onPick={makePick}
                />
              ))}
            </div>
          </div>
        ))}

        {/* Champion Display */}
        {matchups.find(m => m.id === 'champ_0')?.pick && (
          <ChampionBanner
            team={
              matchups.find(m => m.id === 'champ_0')!.pick === 'top'
                ? matchups.find(m => m.id === 'champ_0')!.topTeam
                : matchups.find(m => m.id === 'champ_0')!.bottomTeam
            }
          />
        )}
      </div>
    </div>
  );
}

// ============================================================
// Matchup Card
// ============================================================

function MatchupCard({ matchup, onPick }: { matchup: Matchup; onPick: (id: string, pick: 'top' | 'bottom') => void }) {
  const prob = computeMatchupProb(matchup.topTeam, matchup.bottomTeam);
  const isLocked = matchup.status === 'final';

  return (
    <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
      {/* Matchup probability bar */}
      {prob && matchup.topTeam && matchup.bottomTeam && (
        <div style={{ display: 'flex', height: 3 }}>
          <div style={{ width: `${prob.top}%`, background: 'var(--accent)', transition: 'width 0.4s ease' }} />
          <div style={{ width: `${prob.bottom}%`, background: 'var(--gold)', transition: 'width 0.4s ease' }} />
        </div>
      )}

      {/* Top team */}
      <TeamRow
        team={matchup.topTeam}
        prob={prob?.top ?? null}
        isPicked={matchup.pick === 'top'}
        isEliminated={matchup.pick === 'bottom'}
        isLocked={isLocked}
        onClick={() => matchup.topTeam && onPick(matchup.id, 'top')}
      />

      <div style={{ height: 1, background: 'rgba(120, 160, 100, 0.07)', margin: '0 12px' }} />

      {/* Bottom team */}
      <TeamRow
        team={matchup.bottomTeam}
        prob={prob?.bottom ?? null}
        isPicked={matchup.pick === 'bottom'}
        isEliminated={matchup.pick === 'top'}
        isLocked={isLocked}
        onClick={() => matchup.bottomTeam && onPick(matchup.id, 'bottom')}
      />

      {/* Archetype badges */}
      {matchup.topTeam?.archetype && matchup.bottomTeam?.archetype && (
        <div style={{
          display: 'flex', justifyContent: 'space-between',
          padding: '4px 12px 6px', fontSize: 9,
          color: 'var(--text-secondary)',
        }}>
          <span className="font-mono">{matchup.topTeam.archetype}</span>
          <span className="font-mono">{matchup.bottomTeam.archetype}</span>
        </div>
      )}
    </div>
  );
}

// ============================================================
// Team Row
// ============================================================

function TeamRow({
  team, prob, isPicked, isEliminated, isLocked, onClick,
}: {
  team: TeamData | null;
  prob: number | null;
  isPicked: boolean;
  isEliminated: boolean;
  isLocked: boolean;
  onClick: () => void;
}) {
  if (!team) {
    return (
      <div style={{ padding: '12px 14px', opacity: 0.3 }}>
        <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>TBD</span>
      </div>
    );
  }

  return (
    <button
      onClick={onClick}
      disabled={isLocked}
      style={{
        display: 'flex', alignItems: 'center', gap: 10,
        width: '100%', padding: '10px 14px',
        background: isPicked ? 'rgba(100, 160, 70, 0.08)' : 'transparent',
        border: 'none', cursor: isLocked ? 'default' : 'pointer',
        opacity: isEliminated ? 0.35 : 1,
        transition: 'all 0.2s ease',
        textAlign: 'left',
        fontFamily: 'inherit',
      }}
      onMouseOver={e => {
        if (!isLocked && !isEliminated) {
          e.currentTarget.style.background = 'rgba(100, 160, 70, 0.06)';
        }
      }}
      onMouseOut={e => {
        if (!isPicked) e.currentTarget.style.background = 'transparent';
        else e.currentTarget.style.background = 'rgba(100, 160, 70, 0.08)';
      }}
    >
      {/* Seed */}
      {team.seed && (
        <span className="font-mono" style={{
          fontSize: 11, fontWeight: 700, color: 'var(--gold)',
          width: 20, textAlign: 'center', flexShrink: 0,
        }}>
          {team.seed}
        </span>
      )}

      {/* Name */}
      <span style={{
        flex: 1, fontSize: 14, fontWeight: isPicked ? 600 : 400,
        color: isPicked ? 'var(--accent)' : 'var(--text)',
      }}>
        {team.name}
      </span>

      {/* TRS badge */}
      {team.trs != null && (
        <span className="font-mono" style={{
          fontSize: 10, color: 'var(--text-secondary)',
          padding: '2px 6px',
          borderRadius: 4,
          background: 'rgba(255,255,255,0.03)',
        }}>
          TRS {team.trs}
        </span>
      )}

      {/* Win probability */}
      {prob != null && (
        <span className="font-mono" style={{
          fontSize: 12, fontWeight: 600,
          color: prob >= 60 ? 'var(--green)' : prob >= 40 ? 'var(--gold)' : 'var(--red)',
          minWidth: 42, textAlign: 'right',
        }}>
          {prob}%
        </span>
      )}

      {/* Pick indicator */}
      {isPicked && (
        <span style={{ fontSize: 12, color: 'var(--accent)' }}>&#10003;</span>
      )}
    </button>
  );
}

// ============================================================
// Small components
// ============================================================

function AggregateItem({ label, value, sublabel, color }: {
  label: string; value: string; sublabel: string; color: string;
}) {
  return (
    <div style={{ textAlign: 'center', flex: 1 }}>
      <p className="font-mono" style={{ fontSize: 9, color: 'var(--text-secondary)', letterSpacing: '0.06em', textTransform: 'uppercase', marginBottom: 4 }}>
        {label}
      </p>
      <p className="font-display" style={{ fontSize: 22, fontWeight: 600, color, lineHeight: 1 }}>
        {value}
      </p>
      <p className="font-mono" style={{ fontSize: 9, color: 'var(--text-secondary)', marginTop: 3 }}>
        {sublabel}
      </p>
    </div>
  );
}

function Divider() {
  return <div style={{ width: 1, background: 'rgba(120, 160, 100, 0.1)', margin: '4px 0' }} />;
}

function ChampionBanner({ team }: { team: TeamData | null }) {
  if (!team) return null;
  return (
    <div className="glass-card" style={{
      padding: '20px 24px', textAlign: 'center', marginTop: 12,
      background: 'linear-gradient(135deg, rgba(196, 163, 90, 0.08), rgba(100, 160, 70, 0.06))',
      borderColor: 'rgba(196, 163, 90, 0.2)',
    }}>
      <p className="font-mono" style={{ fontSize: 10, color: 'var(--gold)', letterSpacing: '0.1em', textTransform: 'uppercase', marginBottom: 8 }}>
        Your Champion
      </p>
      <p className="font-display" style={{ fontSize: 28, fontWeight: 600, color: 'var(--text)', marginBottom: 4 }}>
        {team.seed ? `(${team.seed}) ` : ''}{team.name}
      </p>
      {team.trs != null && (
        <p className="font-mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
          TRS {team.trs} &middot; {team.archetype} &middot; {team.record}
        </p>
      )}
    </div>
  );
}

function LoadingSpinner() {
  return (
    <div style={{
      width: 40, height: 40, border: '2px solid rgba(196, 163, 90, 0.2)',
      borderTopColor: 'var(--gold)', borderRadius: '50%',
      animation: 'spin 0.8s linear infinite',
    }}>
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}
