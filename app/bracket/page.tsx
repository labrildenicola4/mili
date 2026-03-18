'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';

// ============================================================
// Types
// ============================================================

interface TeamData {
  name: string;
  abbrev: string | null;
  logo: string | null;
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
  topSource: string | null;
  bottomSource: string | null;
  gameId: string | null;
  status: string;
}

interface AggregateScore {
  bracketProbability: number;
  expectedPoints: number;
  chalkPct: number;
  picksMade: number;
  totalGames: number;
}

const ROUND_NAMES = ['Round of 64', 'Round of 32', 'Sweet 16', 'Elite 8', 'Final Four', 'Championship'];
const ROUND_NAMES_SHORT = ['R64', 'R32', 'S16', 'E8', 'F4', 'CHAMP'];
const ROUND_POINTS = [10, 20, 40, 80, 160, 320];
const REGIONS = ['East', 'West', 'South', 'Midwest'];

// ============================================================
// Client-side probability
// ============================================================

// Seed-based priors when profile data is unavailable
const SEED_WIN_PCT: Record<number, number> = {
  1: 0.89, 2: 0.85, 3: 0.82, 4: 0.78, 5: 0.74, 6: 0.72, 7: 0.68, 8: 0.64,
  9: 0.62, 10: 0.58, 11: 0.55, 12: 0.52, 13: 0.48, 14: 0.42, 15: 0.38, 16: 0.30,
};
const SEED_TRS: Record<number, number> = {
  1: 90, 2: 83, 3: 77, 4: 72, 5: 67, 6: 63, 7: 58, 8: 54,
  9: 50, 10: 47, 11: 43, 12: 40, 13: 37, 14: 33, 15: 28, 16: 22,
};

function log5(winPctA: number, winPctB: number): number {
  const pA = Math.max(0.01, Math.min(0.99, winPctA));
  const pB = Math.max(0.01, Math.min(0.99, winPctB));
  return (pA - pA * pB) / (pA + pB - 2 * pA * pB);
}

function computeMatchupProb(a: TeamData | null, b: TeamData | null): { top: number; bottom: number } | null {
  if (!a || !b) return null;
  const trsA = a.trs ?? (a.seed ? SEED_TRS[a.seed] ?? 50 : 50);
  const trsB = b.trs ?? (b.seed ? SEED_TRS[b.seed] ?? 50 : 50);
  const wpA = a.winPct ?? (a.seed ? SEED_WIN_PCT[a.seed] ?? 0.5 : 0.5);
  const wpB = b.winPct ?? (b.seed ? SEED_WIN_PCT[b.seed] ?? 0.5 : 0.5);
  const l5 = log5(wpA, wpB);
  const trsBased = 1 / (1 + Math.exp(-(trsA - trsB) / 20));
  const blended = 0.60 * l5 + 0.40 * trsBased;
  return { top: Math.round(blended * 1000) / 10, bottom: Math.round((1 - blended) * 1000) / 10 };
}

// ============================================================
// Build bracket structure
// ============================================================

function buildEmptyBracket(): Matchup[] {
  const matchups: Matchup[] = [];

  for (const region of REGIONS) {
    const r = region.toLowerCase();
    for (let i = 0; i < 8; i++) matchups.push({ id: `r64_${r}_${i}`, round: 0, region, topTeam: null, bottomTeam: null, pick: null, topSource: null, bottomSource: null, gameId: null, status: 'scheduled' });
    for (let i = 0; i < 4; i++) matchups.push({ id: `r32_${r}_${i}`, round: 1, region, topTeam: null, bottomTeam: null, pick: null, topSource: `r64_${r}_${i * 2}`, bottomSource: `r64_${r}_${i * 2 + 1}`, gameId: null, status: 'scheduled' });
    for (let i = 0; i < 2; i++) matchups.push({ id: `s16_${r}_${i}`, round: 2, region, topTeam: null, bottomTeam: null, pick: null, topSource: `r32_${r}_${i * 2}`, bottomSource: `r32_${r}_${i * 2 + 1}`, gameId: null, status: 'scheduled' });
    matchups.push({ id: `e8_${r}_0`, round: 3, region, topTeam: null, bottomTeam: null, pick: null, topSource: `s16_${r}_0`, bottomSource: `s16_${r}_1`, gameId: null, status: 'scheduled' });
  }

  const rk = REGIONS.map(r => r.toLowerCase());
  matchups.push({ id: 'f4_0', round: 4, region: 'Final Four', topTeam: null, bottomTeam: null, pick: null, topSource: `e8_${rk[0]}_0`, bottomSource: `e8_${rk[1]}_0`, gameId: null, status: 'scheduled' });
  matchups.push({ id: 'f4_1', round: 4, region: 'Final Four', topTeam: null, bottomTeam: null, pick: null, topSource: `e8_${rk[2]}_0`, bottomSource: `e8_${rk[3]}_0`, gameId: null, status: 'scheduled' });
  matchups.push({ id: 'champ_0', round: 5, region: 'Championship', topTeam: null, bottomTeam: null, pick: null, topSource: 'f4_0', bottomSource: 'f4_1', gameId: null, status: 'scheduled' });

  return matchups;
}

// ============================================================
// Main Page
// ============================================================

export default function BracketPage() {
  const [matchups, setMatchups] = useState<Matchup[]>(buildEmptyBracket());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [profileMap, setProfileMap] = useState<Map<string, any>>(new Map());
  const [activeRegion, setActiveRegion] = useState<string>('East');

  useEffect(() => {
    async function load() {
      try {
        const res = await fetch('/api/bracket');
        const data = await res.json();
        if (data.error) { setError(data.error); setLoading(false); return; }

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const pMap = new Map<string, any>();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        for (const p of (data.profiles?.topProfiles || []) as any[]) pMap.set(p.team, p);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        for (const p of (data.profiles?.upsetVulnerable || []) as any[]) { if (!pMap.has(p.team)) pMap.set(p.team, p); }
        setProfileMap(pMap);

        if (data.bracket?.rounds) {
          setMatchups(prev => populateFromAPI(prev, data.bracket, pMap));
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load bracket');
      } finally { setLoading(false); }
    }
    load();
  }, []);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function populateFromAPI(current: Matchup[], bracket: any, pMap: Map<string, any>): Matchup[] {
    const updated = current.map(m => ({ ...m }));
    const roundMap: Record<string, number> = { 'First Four': -1, 'Round of 64': 0, 'Round of 32': 1, 'Sweet 16': 2, 'Elite 8': 3, 'Final Four': 4, 'Championship': 5 };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const allGames: any[] = [];
    for (const [roundName, games] of Object.entries(bracket.rounds || {})) {
      const rn = roundMap[roundName]; if (rn == null || rn < 0) continue;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const g of games as any[]) allGames.push({ ...g, roundNum: rn });
    }

    const r64Games = allGames.filter(g => g.roundNum === 0);
    const regionBuckets: Record<string, typeof r64Games> = { east: [], west: [], south: [], midwest: [] };
    for (const g of r64Games) {
      const reg = (g.region || '').toLowerCase();
      if (regionBuckets[reg]) regionBuckets[reg].push(g);
      else { const s = Object.entries(regionBuckets).sort((a, b) => a[1].length - b[1].length)[0][0]; regionBuckets[s].push(g); }
    }

    for (const region of REGIONS) {
      const r = region.toLowerCase();
      const games = regionBuckets[r] || [];
      for (let i = 0; i < Math.min(games.length, 8); i++) {
        const g = games[i];
        const idx = updated.findIndex(m => m.id === `r64_${r}_${i}`);
        if (idx < 0) continue;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const prof = (name: string, seed: number | null, abbrev: string | null, logo: string | null): TeamData => { const p = pMap.get(name); return { name, abbrev, logo, seed, trs: p?.trs ?? null, uvi: p?.uvi ?? null, archetype: p?.archetype ?? null, record: p?.record ?? null, elo: p?.elo ?? null, winPct: p?.metrics?.actualWinPct ?? null }; };
        const hSeed = g.homeSeed ?? 99, aSeed = g.awaySeed ?? 99;
        if (hSeed <= aSeed) { updated[idx].topTeam = prof(g.homeTeam, g.homeSeed, g.homeAbbrev, g.homeLogo); updated[idx].bottomTeam = prof(g.awayTeam, g.awaySeed, g.awayAbbrev, g.awayLogo); }
        else { updated[idx].topTeam = prof(g.awayTeam, g.awaySeed, g.awayAbbrev, g.awayLogo); updated[idx].bottomTeam = prof(g.homeTeam, g.homeSeed, g.homeAbbrev, g.homeLogo); }
        updated[idx].gameId = g.gameId; updated[idx].status = g.status;
        if (g.status === 'final' && g.winner) updated[idx].pick = updated[idx].topTeam?.name === g.winner ? 'top' : 'bottom';
      }
    }

    // Cascade completed
    for (let round = 0; round <= 5; round++) {
      for (const m of updated.filter(x => x.round === round && x.pick)) {
        const winner = m.pick === 'top' ? m.topTeam : m.bottomTeam;
        if (!winner) continue;
        const ds = updated.find(d => d.topSource === m.id || d.bottomSource === m.id);
        if (!ds) continue;
        if (ds.topSource === m.id) ds.topTeam = { ...winner }; else ds.bottomTeam = { ...winner };
      }
    }
    return updated;
  }

  const makePick = useCallback((matchupId: string, pick: 'top' | 'bottom') => {
    setMatchups(prev => {
      const updated = prev.map(m => ({ ...m }));
      const idx = updated.findIndex(m => m.id === matchupId);
      if (idx < 0) return prev;
      const matchup = updated[idx];
      if (matchup.status === 'final') return prev;

      if (matchup.pick !== null && matchup.pick !== pick) clearDownstream(updated, matchupId);
      matchup.pick = pick;
      matchup.status = 'pick';
      const winner = pick === 'top' ? matchup.topTeam : matchup.bottomTeam;
      if (winner) {
        const ds = updated.find(d => d.topSource === matchupId || d.bottomSource === matchupId);
        if (ds) { if (ds.topSource === matchupId) ds.topTeam = { ...winner }; else ds.bottomTeam = { ...winner }; }
      }
      return updated;
    });
  }, []);

  function clearDownstream(list: Matchup[], srcId: string) {
    const ds = list.find(m => m.topSource === srcId || m.bottomSource === srcId);
    if (!ds) return;
    if (ds.topSource === srcId) ds.topTeam = null; else ds.bottomTeam = null;
    if (ds.pick) { ds.pick = null; ds.status = 'scheduled'; clearDownstream(list, ds.id); }
  }

  const aggregate = useMemo((): AggregateScore => {
    let prob = 1, pts = 0, chalk = 0, picks = 0;
    for (const m of matchups) {
      if (!m.pick || !m.topTeam || !m.bottomTeam) continue;
      picks++;
      const p = computeMatchupProb(m.topTeam, m.bottomTeam);
      if (p) {
        const pp = (m.pick === 'top' ? p.top : p.bottom) / 100;
        prob *= pp; pts += ROUND_POINTS[m.round] * pp;
        if ((m.pick === 'top' && p.top >= 50) || (m.pick === 'bottom' && p.bottom >= 50)) chalk++;
      }
    }
    return { bracketProbability: picks > 0 ? prob * 100 : 0, expectedPoints: Math.round(pts), chalkPct: picks > 0 ? Math.round((chalk / picks) * 100) : 0, picksMade: picks, totalGames: 63 };
  }, [matchups]);

  // Get matchups for a specific region (rounds 0-3) or final four (rounds 4-5)
  const getRegionMatchups = useCallback((region: string) => {
    if (region === 'Final Four') return matchups.filter(m => m.round >= 4);
    return matchups.filter(m => m.region === region && m.round <= 3);
  }, [matchups]);

  const regionMatchups = useMemo(() => getRegionMatchups(activeRegion), [getRegionMatchups, activeRegion]);

  // Group by round for horizontal layout
  const roundColumns = useMemo(() => {
    const cols: Record<number, Matchup[]> = {};
    for (const m of regionMatchups) { if (!cols[m.round]) cols[m.round] = []; cols[m.round].push(m); }
    return Object.entries(cols).sort(([a], [b]) => Number(a) - Number(b));
  }, [regionMatchups]);

  if (loading) return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', maxWidth: 1200, margin: '0 auto', justifyContent: 'center', alignItems: 'center' }}>
      <LoadingSpinner />
      <p style={{ color: 'var(--text-secondary)', marginTop: 16, fontSize: 14 }}>Loading bracket...</p>
    </div>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', maxWidth: 1200, margin: '0 auto' }}>
      {/* Header */}
      <header className="glass-header" style={{ position: 'sticky', top: 0, zIndex: 50, padding: '10px 16px', display: 'flex', alignItems: 'center', gap: 12 }}>
        <a href="/" style={{ width: 30, height: 30, borderRadius: 8, border: '1px solid rgba(120,160,100,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text)', textDecoration: 'none', fontSize: 14 }}>&#8592;</a>
        <div style={{ flex: 1 }}>
          <h1 className="font-display" style={{ fontSize: 18, fontWeight: 600, letterSpacing: '0.02em' }}>March Madness Bracket</h1>
        </div>
        <div className="glass-badge" style={{ color: 'var(--gold)', fontSize: 11 }}>{aggregate.picksMade}/63</div>
      </header>

      {/* Aggregate Bar */}
      <div style={{ padding: '8px 12px 0' }}>
        <div className="glass-card" style={{ padding: '10px 14px', display: 'flex', gap: 2, justifyContent: 'space-between' }}>
          <AggStat label="Bracket" value={aggregate.bracketProbability < 0.001 && aggregate.picksMade > 5 ? `${aggregate.bracketProbability.toExponential(1)}%` : `${aggregate.bracketProbability.toFixed(aggregate.bracketProbability < 1 ? 3 : 1)}%`} sub="probability" color="var(--gold)" />
          <div style={{ width: 1, background: 'rgba(120,160,100,0.1)', margin: '4px 0' }} />
          <AggStat label="Exp Pts" value={`${aggregate.expectedPoints}`} sub={`of ${ROUND_POINTS.reduce((a, b) => a + b, 0) * 2}`} color="var(--accent)" />
          <div style={{ width: 1, background: 'rgba(120,160,100,0.1)', margin: '4px 0' }} />
          <AggStat label="Chalk" value={`${aggregate.chalkPct}%`} sub={aggregate.chalkPct > 80 ? 'safe' : aggregate.chalkPct > 50 ? 'balanced' : 'chaos'} color={aggregate.chalkPct > 70 ? 'var(--green)' : aggregate.chalkPct > 40 ? 'var(--gold)' : 'var(--red)'} />
        </div>
      </div>

      {/* Region Tabs */}
      <div style={{ padding: '8px 12px 0', display: 'flex', gap: 5, overflowX: 'auto' }}>
        {[...REGIONS, 'Final Four'].map(tab => (
          <button key={tab} onClick={() => setActiveRegion(tab)} className="glass-pill" style={{
            padding: '5px 14px', fontSize: 11, cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap',
            color: activeRegion === tab ? 'var(--gold)' : 'var(--text-secondary)',
            borderColor: activeRegion === tab ? 'rgba(196,163,90,0.3)' : undefined,
            background: activeRegion === tab ? 'rgba(196,163,90,0.08)' : undefined,
          }}>{tab}</button>
        ))}
      </div>

      {error && <div style={{ padding: '8px 12px' }}><div className="glass-card" style={{ padding: '10px', color: 'var(--red)', fontSize: 12 }}>{error}</div></div>}

      {/* Bracket — Horizontal with branches */}
      <div style={{ flex: 1, overflow: 'auto', padding: '12px 8px 40px' }}>
        <div style={{ display: 'flex', alignItems: 'stretch', minHeight: activeRegion === 'Final Four' ? 300 : 700, gap: 0 }}>
          {roundColumns.map(([round, games], colIdx) => {
            const roundNum = Number(round);
            const isLast = colIdx === roundColumns.length - 1;
            return (
              <div key={round} style={{ display: 'flex', alignItems: 'stretch' }}>
                {/* Round Column */}
                <div style={{ display: 'flex', flexDirection: 'column', minWidth: activeRegion === 'Final Four' ? 200 : roundNum === 0 ? 160 : 170 }}>
                  {/* Round header */}
                  <div style={{ textAlign: 'center', padding: '0 4px 8px' }}>
                    <span className="font-mono" style={{ fontSize: 9, color: 'var(--gold)', letterSpacing: '0.08em', textTransform: 'uppercase' }}>
                      {ROUND_NAMES_SHORT[roundNum]} &middot; {ROUND_POINTS[roundNum]}pts
                    </span>
                  </div>
                  {/* Games stacked with spacing to align branches */}
                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'space-around', gap: 0 }}>
                    {games.map((m) => (
                      <div key={m.id} style={{ flex: 1, display: 'flex', alignItems: 'center', padding: '2px 4px' }}>
                        <MatchupCard matchup={m} onPick={makePick} compact={roundNum === 0} />
                      </div>
                    ))}
                  </div>
                </div>
                {/* Connector lines */}
                {!isLast && (
                  <ConnectorColumn gamesInRound={games.length} />
                )}
              </div>
            );
          })}
        </div>

        {/* Champion */}
        {matchups.find(m => m.id === 'champ_0')?.pick && (
          <ChampionBanner team={
            matchups.find(m => m.id === 'champ_0')!.pick === 'top'
              ? matchups.find(m => m.id === 'champ_0')!.topTeam
              : matchups.find(m => m.id === 'champ_0')!.bottomTeam
          } />
        )}
      </div>
    </div>
  );
}

// ============================================================
// Connector lines between rounds (SVG branches)
// ============================================================

function ConnectorColumn({ gamesInRound }: { gamesInRound: number }) {
  // Each pair of games connects to one game in the next round
  const pairs = Math.floor(gamesInRound / 2);
  if (pairs === 0) {
    // Single game connecting to next round — just a horizontal line
    return (
      <div style={{ width: 20, display: 'flex', flexDirection: 'column', justifyContent: 'space-around' }}>
        <div style={{ flex: 1, display: 'flex', alignItems: 'center' }}>
          <svg width="20" height="2" style={{ overflow: 'visible' }}>
            <line x1="0" y1="1" x2="20" y2="1" stroke="rgba(196,163,90,0.2)" strokeWidth="1" />
          </svg>
        </div>
      </div>
    );
  }

  return (
    <div style={{ width: 20, display: 'flex', flexDirection: 'column', justifyContent: 'space-around' }}>
      {Array.from({ length: pairs }).map((_, i) => (
        <div key={i} style={{ flex: 2, display: 'flex', alignItems: 'center', position: 'relative' }}>
          <svg width="20" height="100%" preserveAspectRatio="none" style={{ overflow: 'visible' }}>
            {/* Top game → branch point */}
            <line x1="0" y1="25%" x2="10" y2="25%" stroke="rgba(196,163,90,0.2)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            {/* Bottom game → branch point */}
            <line x1="0" y1="75%" x2="10" y2="75%" stroke="rgba(196,163,90,0.2)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            {/* Vertical connecting line */}
            <line x1="10" y1="25%" x2="10" y2="75%" stroke="rgba(196,163,90,0.2)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            {/* Branch point → next round */}
            <line x1="10" y1="50%" x2="20" y2="50%" stroke="rgba(196,163,90,0.2)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
          </svg>
        </div>
      ))}
    </div>
  );
}

// ============================================================
// Matchup Card — compact for bracket view
// ============================================================

function MatchupCard({ matchup, onPick, compact }: { matchup: Matchup; onPick: (id: string, pick: 'top' | 'bottom') => void; compact?: boolean }) {
  const prob = computeMatchupProb(matchup.topTeam, matchup.bottomTeam);
  const isLocked = matchup.status === 'final';

  return (
    <div className="glass-card" style={{ padding: 0, overflow: 'hidden', width: '100%', fontSize: compact ? 11 : 12 }}>
      {/* Prob bar */}
      {prob && matchup.topTeam && matchup.bottomTeam && (
        <div style={{ display: 'flex', height: 2 }}>
          <div style={{ width: `${prob.top}%`, background: 'var(--accent)', transition: 'width 0.3s' }} />
          <div style={{ width: `${prob.bottom}%`, background: 'var(--gold)', transition: 'width 0.3s' }} />
        </div>
      )}
      <TeamSlot team={matchup.topTeam} prob={prob?.top ?? null} isPicked={matchup.pick === 'top'} isElim={matchup.pick === 'bottom'} locked={isLocked} compact={compact} onClick={() => matchup.topTeam && onPick(matchup.id, 'top')} />
      <div style={{ height: 1, background: 'rgba(120,160,100,0.07)', margin: '0 6px' }} />
      <TeamSlot team={matchup.bottomTeam} prob={prob?.bottom ?? null} isPicked={matchup.pick === 'bottom'} isElim={matchup.pick === 'top'} locked={isLocked} compact={compact} onClick={() => matchup.bottomTeam && onPick(matchup.id, 'bottom')} />
    </div>
  );
}

function TeamSlot({ team, prob, isPicked, isElim, locked, compact, onClick }: {
  team: TeamData | null; prob: number | null; isPicked: boolean; isElim: boolean; locked: boolean; compact?: boolean; onClick: () => void;
}) {
  if (!team) return (
    <div style={{ padding: compact ? '6px 8px' : '8px 10px', opacity: 0.25 }}>
      <span style={{ fontSize: compact ? 10 : 11, color: 'var(--text-secondary)' }}>TBD</span>
    </div>
  );

  return (
    <button onClick={onClick} disabled={locked} style={{
      display: 'flex', alignItems: 'center', gap: compact ? 4 : 6,
      width: '100%', padding: compact ? '5px 8px' : '7px 10px',
      background: isPicked ? 'rgba(100,160,70,0.08)' : 'transparent',
      border: 'none', cursor: locked ? 'default' : 'pointer',
      opacity: isElim ? 0.3 : 1, transition: 'all 0.15s', textAlign: 'left', fontFamily: 'inherit',
    }}
      onMouseOver={e => { if (!locked && !isElim) e.currentTarget.style.background = 'rgba(100,160,70,0.06)'; }}
      onMouseOut={e => { e.currentTarget.style.background = isPicked ? 'rgba(100,160,70,0.08)' : 'transparent'; }}
    >
      {team.seed != null && (
        <span className="font-mono" style={{ fontSize: compact ? 9 : 10, fontWeight: 700, color: 'var(--gold)', width: 16, textAlign: 'center', flexShrink: 0 }}>{team.seed}</span>
      )}
      {team.logo && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={team.logo} alt="" width={compact ? 16 : 20} height={compact ? 16 : 20} style={{ flexShrink: 0, objectFit: 'contain' }} />
      )}
      <span style={{ flex: 1, fontSize: compact ? 11 : 12, fontWeight: isPicked ? 600 : 400, color: isPicked ? 'var(--accent)' : 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {team.abbrev || team.name}
      </span>
      {prob != null && (
        <span className="font-mono" style={{ fontSize: compact ? 9 : 10, fontWeight: 600, color: prob >= 60 ? 'var(--green)' : prob >= 40 ? 'var(--gold)' : 'var(--red)', flexShrink: 0 }}>{prob}%</span>
      )}
      {isPicked && <span style={{ fontSize: compact ? 10 : 11, color: 'var(--accent)', flexShrink: 0 }}>&#10003;</span>}
    </button>
  );
}

// ============================================================
// Small components
// ============================================================

function AggStat({ label, value, sub, color }: { label: string; value: string; sub: string; color: string }) {
  return (
    <div style={{ textAlign: 'center', flex: 1 }}>
      <p className="font-mono" style={{ fontSize: 8, color: 'var(--text-secondary)', letterSpacing: '0.06em', textTransform: 'uppercase', marginBottom: 3 }}>{label}</p>
      <p className="font-display" style={{ fontSize: 18, fontWeight: 600, color, lineHeight: 1 }}>{value}</p>
      <p className="font-mono" style={{ fontSize: 8, color: 'var(--text-secondary)', marginTop: 2 }}>{sub}</p>
    </div>
  );
}

function ChampionBanner({ team }: { team: TeamData | null }) {
  if (!team) return null;
  return (
    <div className="glass-card" style={{ padding: '16px 20px', textAlign: 'center', marginTop: 16, background: 'linear-gradient(135deg, rgba(196,163,90,0.08), rgba(100,160,70,0.06))', borderColor: 'rgba(196,163,90,0.2)' }}>
      <p className="font-mono" style={{ fontSize: 9, color: 'var(--gold)', letterSpacing: '0.1em', textTransform: 'uppercase', marginBottom: 6 }}>Your Champion</p>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
        {team.logo && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={team.logo} alt="" width={32} height={32} style={{ objectFit: 'contain' }} />
        )}
        <p className="font-display" style={{ fontSize: 24, fontWeight: 600, color: 'var(--text)' }}>{team.seed ? `(${team.seed}) ` : ''}{team.abbrev || team.name}</p>
      </div>
      {team.trs != null && <p className="font-mono" style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 4 }}>TRS {team.trs} &middot; {team.archetype}</p>}
    </div>
  );
}

function LoadingSpinner() {
  return (
    <div style={{ width: 36, height: 36, border: '2px solid rgba(196,163,90,0.2)', borderTopColor: 'var(--gold)', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }}>
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}
