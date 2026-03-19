'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';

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

interface OddsSource {
  name: string;   // 'Sportsbook' | 'Market' | 'Elo' | 'History'
  topWin: number;
  desc: string;
  color?: string;
}

interface GameOdds {
  topWin: number;
  bottomWin: number;
  sources: OddsSource[];
  confidence: 'high' | 'medium' | 'low';
  method?: string;
}

interface Matchup {
  id: string;
  round: number;
  region: string;
  topTeam: TeamData | null;
  bottomTeam: TeamData | null;
  pick: 'top' | 'bottom' | null;
  topSource: string | null;
  bottomSource: string | null;
  gameId: string | null;
  status: string;
}

const ROUND_NAMES_SHORT = ['R64', 'R32', 'S16', 'E8', 'F4', 'CHAMP'];
const ROUND_POINTS = [10, 20, 40, 80, 160, 320];
const REGIONS = ['East', 'West', 'South', 'Midwest'];

// Source colors — consistent across aggregate bar and matchup cards
const SRC_COLORS: Record<string, string> = {
  Sportsbook: '#5a8c5a',
  Market: '#5a8c5a',
  Elo: '#5a7a9c',
  Model: '#5a7a9c',
  History: '#c4a35a',
};

function getSrcColor(name: string): string {
  return SRC_COLORS[name] || '#d0d8c8';
}

// Short labels for inline display
function getSrcLabel(name: string): string {
  if (name === 'Sportsbook') return 'BET';
  if (name === 'Market') return 'MKT';
  if (name === 'Elo' || name === 'Model') return 'ELO';
  if (name === 'History') return 'HIS';
  return name.substring(0, 3).toUpperCase();
}

// ============================================================
// Client-side probability (for later rounds)
// Same math as server: Normal CDF SD=10.4, log-odds pooling
// ============================================================

function normalCDF(x: number): number {
  const a1 = 0.254829592, a2 = -0.284496736, a3 = 1.421413741;
  const a4 = -1.453152027, a5 = 1.061405429, p = 0.3275911;
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x) / Math.sqrt(2);
  const t = 1.0 / (1.0 + p * ax);
  const y = 1.0 - (((((a5 * t + a4) * t) + a3) * t + a2) * t + a1) * t * Math.exp(-ax * ax);
  return 0.5 * (1.0 + sign * y);
}

const SCORING_MARGIN_SD = 10.4;

function spreadToProb(spread: number): number {
  return normalCDF(spread / SCORING_MARGIN_SD);
}

function logit(p: number): number {
  const c = Math.max(0.001, Math.min(0.999, p));
  return Math.log(c / (1 - c));
}
function invLogit(x: number): number {
  return 1 / (1 + Math.exp(-x));
}
function logOddsPool(inputs: { prob: number; weight: number }[]): number {
  if (!inputs.length) return 0.5;
  const tw = inputs.reduce((s, i) => s + i.weight, 0);
  if (tw === 0) return 0.5;
  return invLogit(inputs.reduce((s, i) => s + (i.weight / tw) * logit(i.prob), 0));
}

const SEED_MATCHUP_HISTORY: Record<string, number> = {
  '1v16': 98.8, '2v15': 93.1, '3v14': 85.6, '4v13': 79.4,
  '5v12': 64.4, '6v11': 61.3, '7v10': 61.3, '8v9': 48.1,
  '1v8': 79.2, '1v9': 92.6, '2v7': 70.7, '2v10': 66.7,
  '3v6': 59.8, '3v11': 63.6, '4v5': 54.9, '4v12': 71.1,
  '1v4': 71.0, '1v5': 78.0, '2v3': 62.7, '2v6': 78.1,
  '1v2': 52.9, '1v3': 64.3,
};

const SEED_TO_ELO: Record<number, number> = {
  1: 1820, 2: 1760, 3: 1710, 4: 1670, 5: 1630, 6: 1600, 7: 1570, 8: 1545,
  9: 1530, 10: 1510, 11: 1490, 12: 1470, 13: 1440, 14: 1410, 15: 1370, 16: 1320,
};

const ELO_TO_SPREAD = 1 / 25;

function computeClientOdds(a: TeamData | null, b: TeamData | null): GameOdds | null {
  if (!a || !b) return null;

  const sources: OddsSource[] = [];
  const poolInputs: { prob: number; weight: number }[] = [];

  if (a.seed && b.seed) {
    const higher = Math.min(a.seed, b.seed);
    const lower = Math.max(a.seed, b.seed);
    const key = `${higher}v${lower}`;
    const histRate = SEED_MATCHUP_HISTORY[key];

    if (histRate != null) {
      const prob = a.seed === higher ? histRate / 100 : (100 - histRate) / 100;
      sources.push({ name: 'History', topWin: Math.round(prob * 1000) / 10, desc: `${higher}v${lower}: ${histRate}%`, color: SRC_COLORS.History });
      poolInputs.push({ prob, weight: 0.60 });
    } else {
      const eloA = SEED_TO_ELO[a.seed] ?? 1500;
      const eloB = SEED_TO_ELO[b.seed] ?? 1500;
      const spread = (eloA - eloB) * ELO_TO_SPREAD;
      const prob = spreadToProb(spread);
      sources.push({ name: 'History', topWin: Math.round(prob * 1000) / 10, desc: `Seed ${a.seed}v${b.seed}`, color: SRC_COLORS.History });
      poolInputs.push({ prob, weight: 0.60 });
    }
  }

  if (a.elo && b.elo) {
    const spread = (a.elo - b.elo) * ELO_TO_SPREAD;
    const prob = spreadToProb(spread);
    sources.push({ name: 'Elo', topWin: Math.round(prob * 1000) / 10, desc: `${a.elo.toFixed(0)} vs ${b.elo.toFixed(0)}`, color: SRC_COLORS.Elo });
    poolInputs.push({ prob, weight: 0.40 });
  } else if (a.seed && b.seed) {
    const eloA = SEED_TO_ELO[a.seed] ?? 1500;
    const eloB = SEED_TO_ELO[b.seed] ?? 1500;
    const spread = (eloA - eloB) * ELO_TO_SPREAD;
    const prob = spreadToProb(spread);
    sources.push({ name: 'Model', topWin: Math.round(prob * 1000) / 10, desc: `Seed Elo ${eloA} vs ${eloB}`, color: SRC_COLORS.Model });
    poolInputs.push({ prob, weight: 0.40 });
  }

  const combined = logOddsPool(poolInputs);
  const topWin = Math.round(combined * 1000) / 10;

  return {
    topWin,
    bottomWin: Math.round((100 - topWin) * 10) / 10,
    sources,
    confidence: poolInputs.length >= 2 ? 'medium' : 'low',
  };
}

// Probability → color (matches the % text in TeamSlot)
// Uses distinct hues so the bar clearly shows favorite vs underdog
function probColor(p: number): string {
  if (p >= 70) return '#5a8c5a'; // strong green — heavy favorite
  if (p >= 50) return '#7a9c6a'; // soft green — slight favorite
  if (p >= 30) return '#c4a35a'; // gold — slight underdog
  return '#b05a5a';              // red — heavy underdog
}

// Format tiny probabilities as "1 in X" with SI suffixes
function formatOdds(prob: number): string {
  if (prob <= 0) return '--';
  if (prob >= 0.01) return `${(prob * 100).toFixed(1)}%`;
  const oneIn = 1 / prob;
  if (oneIn < 1e3) return `1 in ${Math.round(oneIn)}`;
  if (oneIn < 1e6) return `1 in ${(oneIn / 1e3).toFixed(1)}K`;
  if (oneIn < 1e9) return `1 in ${(oneIn / 1e6).toFixed(1)}M`;
  if (oneIn < 1e12) return `1 in ${(oneIn / 1e9).toFixed(1)}B`;
  if (oneIn < 1e15) return `1 in ${(oneIn / 1e12).toFixed(1)}T`;
  if (oneIn < 1e18) return `1 in ${(oneIn / 1e15).toFixed(1)}Q`;
  return `1 in ${(oneIn / 1e18).toFixed(1)}Qi`;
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
  const [oddsMap, setOddsMap] = useState<Record<string, GameOdds>>({});
  const [activeRegion, setActiveRegion] = useState<string>('East');
  const [showInfo, setShowInfo] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const fetchBracket = useCallback(async (isBackground = false) => {
    try {
      if (isBackground) setIsRefreshing(true);
      const res = await fetch('/api/bracket');
      const data = await res.json();
      if (data.error) { if (!isBackground) { setError(data.error); setLoading(false); } return; }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const pMap = new Map<string, any>();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const p of (data.profiles?.topProfiles || []) as any[]) pMap.set(p.team, p);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const p of (data.profiles?.upsetVulnerable || []) as any[]) { if (!pMap.has(p.team)) pMap.set(p.team, p); }

      if (data.odds) setOddsMap(data.odds);
      if (data.bracket?.rounds) setMatchups(prev => populateFromAPI(prev, data.bracket, pMap));
      setLastUpdated(new Date());
    } catch (err) {
      if (!isBackground) setError(err instanceof Error ? err.message : 'Failed to load bracket');
    } finally {
      if (!isBackground) setLoading(false);
      if (isBackground) setIsRefreshing(false);
    }
  }, []);

  // Initial load
  useEffect(() => { fetchBracket(false); }, [fetchBracket]);

  // Auto-refresh every 30s — games can finish at any time during tournament
  useEffect(() => {
    pollRef.current = setInterval(() => { fetchBracket(true); }, 30_000);
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, [fetchBracket]);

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

  const getOdds = useCallback((matchup: Matchup): GameOdds | null => {
    if (!matchup.topTeam || !matchup.bottomTeam) return null;
    if (matchup.gameId && oddsMap[matchup.gameId]) return oddsMap[matchup.gameId];
    return computeClientOdds(matchup.topTeam, matchup.bottomTeam);
  }, [oddsMap]);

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

  // Compute aggregates: combined + per-source expected points + accuracy + region probabilities
  const aggregate = useMemo(() => {
    let prob = 1, pts = 0, chalk = 0, picks = 0, expectedCorrect = 0;
    const srcPts: Record<string, number> = { market: 0, elo: 0, history: 0 };
    const srcCounts: Record<string, number> = { market: 0, elo: 0, history: 0 };

    // Per-region perfect probability
    const regionProbs: Record<string, number> = {};
    const regionPicks: Record<string, number> = {};
    const regionTotal: Record<string, number> = {};
    for (const r of [...REGIONS, 'Final Four', 'Championship']) {
      regionProbs[r] = 1;
      regionPicks[r] = 0;
      regionTotal[r] = 0;
    }

    // Count total games per region
    for (const m of matchups) {
      const rKey = m.round >= 4 ? (m.round === 5 ? 'Championship' : 'Final Four') : m.region;
      regionTotal[rKey] = (regionTotal[rKey] || 0) + 1;
    }

    for (const m of matchups) {
      if (!m.pick || !m.topTeam || !m.bottomTeam) continue;
      picks++;
      const odds = m.gameId && oddsMap[m.gameId] ? oddsMap[m.gameId] : computeClientOdds(m.topTeam, m.bottomTeam);
      if (!odds) continue;

      const pp = (m.pick === 'top' ? odds.topWin : odds.bottomWin) / 100;
      prob *= pp;
      pts += ROUND_POINTS[m.round] * pp;
      expectedCorrect += pp;
      if ((m.pick === 'top' && odds.topWin >= 50) || (m.pick === 'bottom' && odds.bottomWin >= 50)) chalk++;

      // Region probability tracking
      const rKey = m.round >= 4 ? (m.round === 5 ? 'Championship' : 'Final Four') : m.region;
      regionProbs[rKey] *= pp;
      regionPicks[rKey]++;

      // Per-source expected points
      for (const src of odds.sources) {
        const srcProb = (m.pick === 'top' ? src.topWin : (100 - src.topWin)) / 100;
        const srcKey = (src.name === 'Sportsbook' || src.name === 'Market') ? 'market' : (src.name === 'Elo' || src.name === 'Model') ? 'elo' : 'history';
        srcPts[srcKey] += ROUND_POINTS[m.round] * srcProb;
        srcCounts[srcKey]++;
      }
    }

    return {
      bracketProbability: picks > 0 ? prob : 0,
      expectedPoints: Math.round(pts),
      expectedCorrect: Math.round(expectedCorrect * 10) / 10,
      chalkPct: picks > 0 ? Math.round((chalk / picks) * 100) : 0,
      picksMade: picks,
      totalGames: 63,
      marketPts: Math.round(srcPts.market),
      eloPts: Math.round(srcPts.elo),
      historyPts: Math.round(srcPts.history),
      marketGames: srcCounts.market,
      eloGames: srcCounts.elo,
      historyGames: srcCounts.history,
      regionProbs,
      regionPicks,
      regionTotal,
    };
  }, [matchups, oddsMap]);

  const getRegionMatchups = useCallback((region: string) => {
    if (region === 'Final Four') return matchups.filter(m => m.round >= 4);
    return matchups.filter(m => m.region === region && m.round <= 3);
  }, [matchups]);

  const regionMatchups = useMemo(() => getRegionMatchups(activeRegion), [getRegionMatchups, activeRegion]);

  const roundColumns = useMemo(() => {
    const cols: Record<number, Matchup[]> = {};
    for (const m of regionMatchups) { if (!cols[m.round]) cols[m.round] = []; cols[m.round].push(m); }
    return Object.entries(cols).sort(([a], [b]) => Number(a) - Number(b));
  }, [regionMatchups]);

  if (loading) return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', maxWidth: 1200, margin: '0 auto', justifyContent: 'center', alignItems: 'center' }}>
      <LoadingSpinner />
      <p style={{ color: 'var(--text-secondary)', marginTop: 16, fontSize: 14 }}>Loading bracket & odds...</p>
    </div>
  );

  const maxPts = ROUND_POINTS.reduce((a, b) => a + b, 0) * 2;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', maxWidth: 1200, margin: '0 auto' }}>
      {/* Header */}
      <header className="glass-header" style={{ position: 'sticky', top: 0, zIndex: 50, padding: '10px 16px', display: 'flex', alignItems: 'center', gap: 12 }}>
        <a href="/" style={{ width: 30, height: 30, borderRadius: 8, border: '1px solid rgba(120,160,100,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text)', textDecoration: 'none', fontSize: 14 }}>&#8592;</a>
        <div style={{ flex: 1 }}>
          <h1 className="font-display" style={{ fontSize: 18, fontWeight: 600, letterSpacing: '0.02em' }}>March Madness Bracket</h1>
        </div>
        {lastUpdated && (
          <div className="glass-badge" style={{ color: 'var(--text-secondary)', fontSize: 9, display: 'flex', alignItems: 'center', gap: 4 }}>
            {isRefreshing ? (
              <span style={{ display: 'inline-block', width: 6, height: 6, borderRadius: '50%', background: 'var(--gold)', animation: 'pulse 1s infinite' }} />
            ) : (
              <span style={{ display: 'inline-block', width: 6, height: 6, borderRadius: '50%', background: 'var(--green)' }} />
            )}
            LIVE
          </div>
        )}
        <button onClick={() => setShowInfo(!showInfo)} className="glass-badge" style={{ color: 'var(--text-secondary)', fontSize: 10, cursor: 'pointer', border: 'none', fontFamily: 'inherit' }}>?</button>
        <div className="glass-badge" style={{ color: 'var(--gold)', fontSize: 11 }}>{aggregate.picksMade}/63</div>
      </header>

      {/* Info panel */}
      {showInfo && (
        <div style={{ padding: '0 12px' }}>
          <div className="glass-card" style={{ padding: '12px 14px', fontSize: 11, lineHeight: 1.6, color: 'var(--text-secondary)' }}>
            <p style={{ fontWeight: 600, color: 'var(--gold)', marginBottom: 6, fontSize: 12 }}>How odds are calculated</p>
            <p style={{ marginBottom: 8 }}>Each matchup blends up to 4 independent probability sources using <strong style={{ color: 'var(--text)' }}>log-odds pooling</strong> (Genest 1984):</p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <div><span style={{ color: '#5a8c5a', fontWeight: 600 }}>BET (50%)</span> — Vegas sportsbook lines (DraftKings, FanDuel, etc.) via The Odds API. Moneyline + spread consensus, devigged. Best single predictor in sports.</div>
              <div><span style={{ color: '#5a8c5a', fontWeight: 600 }}>MKT (20%)</span> — Polymarket prediction prices. Real-money market odds from a different participant pool.</div>
              <div><span style={{ color: '#5a7a9c', fontWeight: 600 }}>ELO (10%)</span> — Season Elo model. Low weight because it correlates with seed history and lacks preseason priors.</div>
              <div><span style={{ color: '#c4a35a', fontWeight: 600 }}>HIS (20%)</span> — 40 years of seed-vs-seed win rates (1985-2025). Well-calibrated base rates.</div>
            </div>
            <p style={{ marginTop: 8, fontSize: 10 }}>Weights shift when sources are unavailable. SD = 10.4 is the empirical standard deviation of college basketball scoring margins (FiveThirtyEight/KenPom consensus).</p>
          </div>
        </div>
      )}

      {/* Aggregate Bar — 2 rows */}
      <div style={{ padding: '8px 12px 0' }}>
        {/* Row 1: Per-source expected points */}
        <div className="glass-card" style={{ padding: '8px 10px', display: 'flex', gap: 0, justifyContent: 'space-between', marginBottom: 4 }}>
          <AggStat label="MARKET" value={`${aggregate.marketPts}`} sub={`${aggregate.marketGames} games`} color="#5a8c5a" />
          <div style={{ width: 1, background: 'rgba(120,160,100,0.1)', margin: '4px 0' }} />
          <AggStat label="ELO" value={`${aggregate.eloPts}`} sub={`${aggregate.eloGames} games`} color="#5a7a9c" />
          <div style={{ width: 1, background: 'rgba(120,160,100,0.1)', margin: '4px 0' }} />
          <AggStat label="HISTORY" value={`${aggregate.historyPts}`} sub={`${aggregate.historyGames} games`} color="#c4a35a" />
        </div>
        {/* Row 2: Combined stats */}
        <div className="glass-card" style={{ padding: '8px 10px', display: 'flex', gap: 0, justifyContent: 'space-between' }}>
          <AggStat label="Combined" value={`${aggregate.expectedPoints}`} sub={`of ${maxPts}`} color="var(--text)" />
          <div style={{ width: 1, background: 'rgba(120,160,100,0.1)', margin: '4px 0' }} />
          <AggStat label="Chalk" value={`${aggregate.chalkPct}%`} sub={aggregate.chalkPct > 80 ? 'safe' : aggregate.chalkPct > 50 ? 'balanced' : 'chaos'} color={aggregate.chalkPct > 70 ? 'var(--green)' : aggregate.chalkPct > 40 ? 'var(--gold)' : 'var(--red)'} />
          <div style={{ width: 1, background: 'rgba(120,160,100,0.1)', margin: '4px 0' }} />
          <AggStat label="Picks" value={`${aggregate.picksMade}`} sub="of 63" color="var(--gold)" />
        </div>
        {/* Row 3: Accuracy + region probability + tournament probability */}
        {aggregate.picksMade > 0 && (
          <div className="glass-card" style={{ padding: '8px 10px', display: 'flex', gap: 0, justifyContent: 'space-between', marginTop: 4 }}>
            <AggStat label="Accuracy" value={`${aggregate.expectedCorrect}`} sub={`of ${aggregate.picksMade} correct`} color="var(--accent)" />
            <div style={{ width: 1, background: 'rgba(120,160,100,0.1)', margin: '4px 0' }} />
            <AggStat
              label={activeRegion === 'Final Four' ? 'F4 Perfect' : `${activeRegion} Perfect`}
              value={formatOdds(aggregate.regionProbs[activeRegion] ?? 0)}
              sub={`${aggregate.regionPicks[activeRegion] || 0}/${aggregate.regionTotal[activeRegion] || 0} picked`}
              color="var(--gold)"
            />
            <div style={{ width: 1, background: 'rgba(120,160,100,0.1)', margin: '4px 0' }} />
            <AggStat label="Perfect 63" value={formatOdds(aggregate.bracketProbability)} sub="all correct" color="var(--text-secondary)" />
          </div>
        )}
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
        <div style={{ display: 'flex', alignItems: 'stretch', minHeight: activeRegion === 'Final Four' ? 300 : 900, gap: 0 }}>
          {roundColumns.map(([round, games], colIdx) => {
            const roundNum = Number(round);
            const isLast = colIdx === roundColumns.length - 1;
            return (
              <div key={round} style={{ display: 'flex', alignItems: 'stretch' }}>
                <div style={{ display: 'flex', flexDirection: 'column', minWidth: activeRegion === 'Final Four' ? 210 : roundNum === 0 ? 180 : 190 }}>
                  <div style={{ textAlign: 'center', padding: '0 4px 8px' }}>
                    <span className="font-mono" style={{ fontSize: 9, color: 'var(--gold)', letterSpacing: '0.08em', textTransform: 'uppercase' }}>
                      {ROUND_NAMES_SHORT[roundNum]} &middot; {ROUND_POINTS[roundNum]}pts
                    </span>
                  </div>
                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'space-around', gap: 0 }}>
                    {games.map((m) => (
                      <div key={m.id} style={{ flex: 1, display: 'flex', alignItems: 'center', padding: '2px 4px' }}>
                        <MatchupCard matchup={m} odds={getOdds(m)} onPick={makePick} compact={roundNum === 0} />
                      </div>
                    ))}
                  </div>
                </div>
                {!isLast && <ConnectorColumn gamesInRound={games.length} />}
              </div>
            );
          })}
        </div>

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
// Connector lines (SVG branches)
// ============================================================

function ConnectorColumn({ gamesInRound }: { gamesInRound: number }) {
  const pairs = Math.floor(gamesInRound / 2);
  if (pairs === 0) {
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
            <line x1="0" y1="25%" x2="10" y2="25%" stroke="rgba(196,163,90,0.2)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            <line x1="0" y1="75%" x2="10" y2="75%" stroke="rgba(196,163,90,0.2)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            <line x1="10" y1="25%" x2="10" y2="75%" stroke="rgba(196,163,90,0.2)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            <line x1="10" y1="50%" x2="20" y2="50%" stroke="rgba(196,163,90,0.2)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
          </svg>
        </div>
      ))}
    </div>
  );
}

// ============================================================
// Matchup Card — always shows all sources
// ============================================================

function MatchupCard({ matchup, odds, onPick, compact }: {
  matchup: Matchup; odds: GameOdds | null; onPick: (id: string, pick: 'top' | 'bottom') => void; compact?: boolean;
}) {
  const isLocked = matchup.status === 'final';

  return (
    <div className="glass-card" style={{ padding: 0, overflow: 'hidden', width: '100%', fontSize: compact ? 11 : 12 }}>
      {/* Probability bar — sized to match percentages, color reflects strength */}
      {odds && matchup.topTeam && matchup.bottomTeam && (
        <div style={{ display: 'flex', height: 3 }}>
          <div style={{ flex: odds.topWin, background: probColor(odds.topWin), transition: 'flex 0.3s' }} />
          <div style={{ flex: odds.bottomWin, background: probColor(odds.bottomWin), transition: 'flex 0.3s' }} />
        </div>
      )}
      <TeamSlot team={matchup.topTeam} prob={odds?.topWin ?? null} sources={odds?.sources ?? []} side="top" isPicked={matchup.pick === 'top'} isElim={matchup.pick === 'bottom'} locked={isLocked} compact={compact}
        onClick={() => matchup.topTeam && onPick(matchup.id, 'top')} />
      <div style={{ height: 1, background: 'rgba(120,160,100,0.07)', margin: '0 6px' }} />
      <TeamSlot team={matchup.bottomTeam} prob={odds?.bottomWin ?? null} sources={odds?.sources ?? []} side="bottom" isPicked={matchup.pick === 'bottom'} isElim={matchup.pick === 'top'} locked={isLocked} compact={compact}
        onClick={() => matchup.bottomTeam && onPick(matchup.id, 'bottom')} />
    </div>
  );
}

function TeamSlot({ team, prob, sources, side, isPicked, isElim, locked, compact, onClick }: {
  team: TeamData | null; prob: number | null; sources: OddsSource[]; side: 'top' | 'bottom';
  isPicked: boolean; isElim: boolean; locked: boolean; compact?: boolean; onClick: () => void;
}) {
  if (!team) return (
    <div style={{ padding: compact ? '6px 8px' : '8px 10px', opacity: 0.25 }}>
      <span style={{ fontSize: compact ? 10 : 11, color: 'var(--text-secondary)' }}>TBD</span>
    </div>
  );

  return (
    <button onClick={onClick} disabled={locked} style={{
      display: 'block', width: '100%', padding: 0,
      background: isPicked ? 'rgba(100,160,70,0.08)' : 'transparent',
      border: 'none', cursor: locked ? 'default' : 'pointer',
      opacity: isElim ? 0.3 : 1, transition: 'all 0.15s', textAlign: 'left', fontFamily: 'inherit',
    }}
      onMouseOver={e => { if (!locked && !isElim) e.currentTarget.style.background = 'rgba(100,160,70,0.06)'; }}
      onMouseOut={e => { e.currentTarget.style.background = isPicked ? 'rgba(100,160,70,0.08)' : 'transparent'; }}
    >
      {/* Row 1: seed, logo, name, combined % */}
      <div style={{ display: 'flex', alignItems: 'center', gap: compact ? 4 : 6, padding: compact ? '4px 8px 1px' : '6px 10px 2px' }}>
        {team.seed != null && (
          <span className="font-mono" style={{ fontSize: compact ? 9 : 10, fontWeight: 700, color: 'var(--gold)', width: 16, textAlign: 'center', flexShrink: 0 }}>{team.seed}</span>
        )}
        {team.logo && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={team.logo} alt="" width={compact ? 14 : 18} height={compact ? 14 : 18} style={{ flexShrink: 0, objectFit: 'contain' }} />
        )}
        <span style={{ flex: 1, fontSize: compact ? 11 : 12, fontWeight: isPicked ? 600 : 400, color: isPicked ? 'var(--accent)' : 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {team.abbrev || team.name}
        </span>
        {isPicked && <span style={{ fontSize: compact ? 10 : 11, color: 'var(--accent)', flexShrink: 0 }}>&#10003;</span>}
        {prob != null && (
          <span className="font-mono" style={{
            fontSize: compact ? 9 : 10, fontWeight: 700, flexShrink: 0,
            color: probColor(prob),
          }}>{prob}%</span>
        )}
      </div>
      {/* Row 2: per-source probabilities */}
      {sources.length > 0 && (
        <div style={{ display: 'flex', gap: compact ? 6 : 8, padding: compact ? '0 8px 4px 38px' : '0 10px 5px 44px' }}>
          {sources.map((src, i) => {
            const srcProb = side === 'top' ? src.topWin : Math.round((100 - src.topWin) * 10) / 10;
            return (
              <span key={i} className="font-mono" style={{ fontSize: 7, color: getSrcColor(src.name), fontWeight: 600, letterSpacing: '0.02em' }}>
                {getSrcLabel(src.name)} {srcProb}%
              </span>
            );
          })}
        </div>
      )}
    </button>
  );
}

// ============================================================
// Small components
// ============================================================

function AggStat({ label, value, sub, color }: { label: string; value: string; sub: string; color: string }) {
  return (
    <div style={{ textAlign: 'center', flex: 1 }}>
      <p className="font-mono" style={{ fontSize: 7, color, letterSpacing: '0.06em', textTransform: 'uppercase', marginBottom: 2, fontWeight: 600 }}>{label}</p>
      <p className="font-display" style={{ fontSize: 16, fontWeight: 600, color, lineHeight: 1 }}>{value}</p>
      <p className="font-mono" style={{ fontSize: 7, color: 'var(--text-secondary)', marginTop: 2 }}>{sub}</p>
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
