import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

const SPORT_TYPE_MAP = {
  nba: 'basketball_nba',
  nfl: 'football_nfl',
  mlb: 'baseball',
  ncaab: 'basketball',
  cfb: 'football_college',
  nhl: 'hockey_nhl',
};

function normalizeTeamName(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function teamNamesMatch(left, right) {
  const a = normalizeTeamName(left);
  const b = normalizeTeamName(right);
  if (!a || !b) return false;
  if (a === b || a.includes(b) || b.includes(a)) return true;

  const aTokens = a.split(' ').filter(Boolean);
  const bTokens = b.split(' ').filter(Boolean);
  const aLast = aTokens[aTokens.length - 1];
  const bLast = bTokens[bTokens.length - 1];

  if (aLast && bLast && (aLast === bLast || aLast.includes(bLast) || bLast.includes(aLast))) {
    return true;
  }

  return aTokens.some((aToken) =>
    bTokens.some((bToken) =>
      aToken === bToken ||
      aToken.includes(bToken) ||
      bToken.includes(aToken),
    ),
  );
}

function toProbability(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  if (numeric > 1) return numeric / 100;
  if (numeric < 0) return null;
  return numeric;
}

function actualWinner(game) {
  return Number(game.home_score) > Number(game.away_score)
    ? game.home_team_name
    : game.away_team_name;
}

function actualMargin(game) {
  return Math.abs(Number(game.home_score) - Number(game.away_score));
}

function formatPercent(probability) {
  if (!Number.isFinite(probability)) return '-';
  return `${(probability * 100).toFixed(1)}%`;
}

function formatScore(game) {
  return `${game.home_team_name} ${game.home_score}-${game.away_score} ${game.away_team_name}`;
}

function brier(probability, outcome) {
  return (probability - outcome) ** 2;
}

function parseArgs(argv) {
  const args = argv.slice(2);
  if (args.length === 0) {
    throw new Error('Usage: node scripts/grade-prediction-snapshot.mjs <snapshot.json> [--out <report.md>]');
  }

  const parsed = { snapshotPath: null, outPath: null };

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!parsed.snapshotPath && !arg.startsWith('--')) {
      parsed.snapshotPath = arg;
      continue;
    }
    if (arg === '--out') {
      parsed.outPath = args[i + 1] || null;
      i += 1;
      continue;
    }
    if (arg.startsWith('--out=')) {
      parsed.outPath = arg.slice('--out='.length);
    }
  }

  if (!parsed.snapshotPath) {
    throw new Error('Snapshot path is required.');
  }

  return parsed;
}

async function loadSnapshot(snapshotPath) {
  const raw = await readFile(snapshotPath, 'utf8');
  const snapshot = JSON.parse(raw);

  if (!snapshot || typeof snapshot !== 'object') {
    throw new Error('Snapshot file must contain a JSON object.');
  }
  if (!snapshot.sport || !SPORT_TYPE_MAP[snapshot.sport]) {
    throw new Error(`Unsupported or missing sport "${snapshot.sport}".`);
  }
  if (!snapshot.date) {
    throw new Error('Snapshot date is required.');
  }
  if (!Array.isArray(snapshot.models) || snapshot.models.length === 0) {
    throw new Error('Snapshot must include at least one model.');
  }

  return snapshot;
}

function resolveGameForPick(pick, gamesById, allGames) {
  if (pick.gameId && gamesById.has(String(pick.gameId))) {
    return gamesById.get(String(pick.gameId));
  }

  return allGames.find((game) =>
    teamNamesMatch(pick.homeTeam, game.home_team_name) &&
    teamNamesMatch(pick.awayTeam, game.away_team_name),
  ) || null;
}

function buildModelSummary(model, allGames, gamesById) {
  const rows = [];
  let correct = 0;
  let resolved = 0;
  let totalProbability = 0;
  let totalBrier = 0;

  for (const pick of model.picks || []) {
    const game = resolveGameForPick(pick, gamesById, allGames);
    const probability = toProbability(pick.winProbability);
    const row = {
      gameId: pick.gameId ? String(pick.gameId) : null,
      homeTeam: pick.homeTeam,
      awayTeam: pick.awayTeam,
      predictedWinner: pick.predictedWinner,
      probability,
      actualGame: game,
      actualWinner: game ? actualWinner(game) : null,
      correct: false,
      brier: null,
    };

    if (game && probability != null) {
      resolved += 1;
      row.correct = teamNamesMatch(pick.predictedWinner, row.actualWinner);
      if (row.correct) correct += 1;
      const outcome = row.correct ? 1 : 0;
      row.brier = brier(probability, outcome);
      totalProbability += probability;
      totalBrier += row.brier;
    }

    rows.push(row);
  }

  return {
    name: model.name,
    description: model.description || '',
    note: model.note || '',
    rows,
    correct,
    resolved,
    accuracy: resolved > 0 ? correct / resolved : null,
    avgConfidence: resolved > 0 ? totalProbability / resolved : null,
    avgBrier: resolved > 0 ? totalBrier / resolved : null,
  };
}

function buildComparisonTable(modelSummaries) {
  if (modelSummaries.length < 2) return [];

  const comparisons = [];
  const rowCount = Math.max(...modelSummaries.map((summary) => summary.rows.length));

  for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
    const scored = modelSummaries
      .map((summary) => ({
        model: summary.name,
        row: summary.rows[rowIndex],
      }))
      .filter((entry) => entry.row && entry.row.brier != null);

    if (scored.length < 2) continue;

    scored.sort((left, right) => left.row.brier - right.row.brier);
    comparisons.push({
      game: scored[0].row.actualGame,
      winner: scored[0].row.actualWinner,
      bestModel: scored[0].model,
      bestBrier: scored[0].row.brier,
      secondBestModel: scored[1].model,
      secondBestBrier: scored[1].row.brier,
    });
  }

  return comparisons;
}

function renderReport(snapshot, games, modelSummaries, comparisons) {
  const lines = [];
  lines.push(`# ${snapshot.label || 'Prediction Snapshot Scorecard'}`);
  lines.push('');
  lines.push(`- Sport: ${snapshot.sport.toUpperCase()}`);
  lines.push(`- Date: ${snapshot.date}`);
  if (snapshot.prompt) lines.push(`- Prompt: "${snapshot.prompt}"`);
  if (snapshot.note) lines.push(`- Note: ${snapshot.note}`);
  lines.push('');

  lines.push('## Actual Results');
  lines.push('');
  lines.push('| Game | Final | Winner | Margin |');
  lines.push('| --- | --- | --- | --- |');
  for (const game of games) {
    lines.push(`| ${game.away_team_name} @ ${game.home_team_name} | ${formatScore(game)} | ${actualWinner(game)} | ${actualMargin(game)} |`);
  }
  lines.push('');

  lines.push('## Model Summary');
  lines.push('');
  lines.push('| Model | Record | Accuracy | Avg confidence | Avg Brier |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const summary of modelSummaries) {
    const record = summary.resolved > 0 ? `${summary.correct}-${summary.resolved - summary.correct}` : '-';
    lines.push(`| ${summary.name} | ${record} | ${formatPercent(summary.accuracy)} | ${formatPercent(summary.avgConfidence)} | ${summary.avgBrier != null ? summary.avgBrier.toFixed(4) : '-'} |`);
  }
  lines.push('');

  for (const summary of modelSummaries) {
    lines.push(`## ${summary.name}`);
    lines.push('');
    if (summary.description) lines.push(summary.description);
    if (summary.note) {
      lines.push('');
      lines.push(`Note: ${summary.note}`);
    }
    lines.push('');
    lines.push('| Game | Pick | Win prob | Actual | Correct | Brier |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    for (const row of summary.rows) {
      const actual = row.actualGame ? actualWinner(row.actualGame) : 'Unresolved';
      lines.push(`| ${row.awayTeam} @ ${row.homeTeam} | ${row.predictedWinner} | ${formatPercent(row.probability)} | ${actual} | ${row.actualGame ? (row.correct ? 'Yes' : 'No') : '-' } | ${row.brier != null ? row.brier.toFixed(4) : '-'} |`);
    }
    lines.push('');
  }

  if (comparisons.length > 0) {
    lines.push('## Game-by-Game Confidence Edge');
    lines.push('');
    lines.push('| Game | Actual winner | Lower-error model | Error | Runner-up | Error |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    for (const comparison of comparisons) {
      lines.push(`| ${comparison.game.away_team_name} @ ${comparison.game.home_team_name} | ${comparison.winner} | ${comparison.bestModel} | ${comparison.bestBrier.toFixed(4)} | ${comparison.secondBestModel} | ${comparison.secondBestBrier.toFixed(4)} |`);
    }
    lines.push('');
  }

  return `${lines.join('\n')}\n`;
}

async function main() {
  const { snapshotPath, outPath } = parseArgs(process.argv);
  const resolvedSnapshotPath = path.resolve(snapshotPath);
  const snapshot = await loadSnapshot(resolvedSnapshotPath);

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set.');
  }

  const supabase = createClient(url, key);
  const sportType = SPORT_TYPE_MAP[snapshot.sport];
  const { data: games, error } = await supabase
    .from('espn_games_cache')
    .select('espn_game_id, game_date, home_team_name, away_team_name, home_score, away_score, status, kickoff')
    .eq('sport_type', sportType)
    .eq('game_date', snapshot.date)
    .order('kickoff', { ascending: true });

  if (error) throw error;
  if (!games || games.length === 0) {
    throw new Error(`No games found for ${snapshot.sport} on ${snapshot.date}.`);
  }

  const gamesById = new Map(games.map((game) => [String(game.espn_game_id), game]));
  const modelSummaries = snapshot.models.map((model) => buildModelSummary(model, games, gamesById));
  const comparisons = buildComparisonTable(modelSummaries);
  const report = renderReport(snapshot, games, modelSummaries, comparisons);

  if (outPath) {
    const resolvedOutPath = path.resolve(outPath);
    await writeFile(resolvedOutPath, report, 'utf8');
  }

  process.stdout.write(report);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
