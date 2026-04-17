export interface PromptStarter {
  tag: string;
  title: string;
  blurb: string;
  query: string;
  tone?: 'gold' | 'green' | 'blue' | 'red' | 'neutral';
}

export const CAPABILITY_STARTERS: PromptStarter[] = [
  {
    tag: 'Start Here',
    title: 'All Capabilities',
    blurb: 'See dashboards, charts, comparisons, xG, odds, and matchup modeling.',
    query: 'Show me all your capabilities across NBA, NFL, MLB, soccer, charts, dashboards, comparisons, and betting analysis. Give example prompts for each.',
    tone: 'neutral',
  },
  {
    tag: 'NBA',
    title: 'Shot Profile',
    blurb: "See where Brunson actually gets his offense.",
    query: 'Show me Jalen Brunson current-season NBA shot profile with charts by zone and efficiency.',
    tone: 'blue',
  },
  {
    tag: 'NBA',
    title: 'Team Dashboard',
    blurb: 'Break down the Celtics with visuals.',
    query: 'Give me the Celtics team dashboard.',
    tone: 'blue',
  },
  {
    tag: 'NFL',
    title: 'Matchup Model',
    blurb: 'Blend Elo, injuries, odds, and edges.',
    query: 'Give me a full Chiefs vs Ravens matchup breakdown — Elo, injuries, odds, and who has the edge.',
    tone: 'blue',
  },
  {
    tag: 'Soccer',
    title: 'Process Profile',
    blurb: "Check Liverpool's xG, xPTS, and pressure profile.",
    query: "Give me Liverpool's team process profile in the Premier League with charts.",
    tone: 'green',
  },
  {
    tag: 'Soccer',
    title: 'Style Compare',
    blurb: 'Compare Arsenal and Liverpool beyond the table.',
    query: 'Compare Arsenal and Liverpool styles with visuals.',
    tone: 'green',
  },
  {
    tag: 'Soccer',
    title: 'Match xG Review',
    blurb: 'See whether the result matched the chances.',
    query: 'Break down Arsenal vs Bournemouth on April 11, 2026 by xG. Did the right team win?',
    tone: 'green',
  },
  {
    tag: 'MLB',
    title: 'Hitter Compare',
    blurb: 'Judge vs Soto with a real visual breakdown.',
    query: 'Compare Aaron Judge and Juan Soto as hitters with visuals.',
    tone: 'gold',
  },
  {
    tag: 'MLB',
    title: 'Pitch Arsenal',
    blurb: 'See how Paul Skenes attacks hitters.',
    query: "Show me Paul Skenes's pitch arsenal breakdown.",
    tone: 'gold',
  },
  {
    tag: 'Cross-Sport',
    title: 'News',
    blurb: 'Catch up on the biggest stories across the sports world.',
    query: 'Give me the biggest sports news right now across the NBA, NFL, MLB, and soccer.',
    tone: 'neutral',
  },
];

export const COMPACT_CAPABILITY_STARTERS: PromptStarter[] = [
  CAPABILITY_STARTERS[0],
  CAPABILITY_STARTERS[1],
  CAPABILITY_STARTERS[3],
  CAPABILITY_STARTERS[4],
  CAPABILITY_STARTERS[5],
  CAPABILITY_STARTERS[7],
  CAPABILITY_STARTERS[8],
];

export const DEBATE_STARTERS: PromptStarter[] = [
  {
    tag: 'Debate',
    title: 'MJ vs LeBron',
    blurb: 'Start a GOAT argument and let Mili go full talk show.',
    query: "MJ is the undisputed GOAT and it's not even close. LeBron stans are delusional.",
    tone: 'red',
  },
  {
    tag: 'Debate',
    title: 'Load Management',
    blurb: 'Push the modern NBA effort conversation.',
    query: "Load management is soft. Kobe played through broken fingers. This generation couldn't survive the 90s.",
    tone: 'red',
  },
  {
    tag: 'Debate',
    title: 'Haaland vs Mbappe',
    blurb: 'Kick off a superstar ranking fight.',
    query: 'Haaland is already better than Mbappe and the gap is only growing. Mbappe is overrated.',
    tone: 'red',
  },
  {
    tag: 'Debate',
    title: 'Regular Season',
    blurb: 'Question whether the NBA season still matters.',
    query: 'The NBA regular season is completely meaningless. 82 games and nobody tries until April.',
    tone: 'red',
  },
  {
    tag: 'Debate',
    title: 'Analytics Debate',
    blurb: 'Start the analytics vs aesthetics baseball fight.',
    query: 'Analytics killed baseball. Nobody steals, nobody bunts, just three true outcomes. It used to be beautiful.',
    tone: 'red',
  },
  {
    tag: 'Debate',
    title: 'Small Markets',
    blurb: 'Open the league-bias argument.',
    query: "Small market teams can never win championships in the modern NBA. It's rigged for LA and New York.",
    tone: 'red',
  },
];
