-- Mili AI Sports Intelligence Engine — Database Setup
-- These tables are used by the Mili chat system.
-- Game data tables (espn_games_cache, standings_cache, player_cache, fixtures_cache)
-- are created and populated by the host app's cron sync — not managed here.

-- ============================================================
-- Chat queries table — tracks AI assistant usage per user
-- ============================================================
CREATE TABLE IF NOT EXISTS chat_queries (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  query_text TEXT NOT NULL,
  response_text TEXT,
  tools_used TEXT[] DEFAULT '{}',
  model TEXT,
  gemini_calls INTEGER,
  token_count_input INTEGER,                    -- includes token_count_cached
  token_count_cached INTEGER,
  token_count_output INTEGER,                   -- includes thinking tokens
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_chat_queries_user_day
  ON chat_queries (user_id, created_at);

ALTER TABLE chat_queries ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read own chat queries"
  ON chat_queries FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own chat queries"
  ON chat_queries FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Service role can insert chat queries"
  ON chat_queries FOR INSERT
  TO service_role
  WITH CHECK (true);

CREATE POLICY "Service role can read chat queries"
  ON chat_queries FOR SELECT
  TO service_role
  USING (true);

-- ============================================================
-- Profile extensions — subscription tier tracking
-- ============================================================
ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS subscription_tier TEXT DEFAULT 'free'
    CHECK (subscription_tier IN ('free', 'pro')),
  ADD COLUMN IF NOT EXISTS subscription_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT;

-- ============================================================
-- Prediction tracking — Mili logs and grades its own predictions
-- ============================================================
CREATE TABLE IF NOT EXISTS mili_predictions (
  id TEXT PRIMARY KEY,                          -- e.g. 'nba_401585123'
  sport TEXT NOT NULL,
  game_id TEXT NOT NULL,
  home_team TEXT NOT NULL,
  away_team TEXT NOT NULL,
  game_date DATE NOT NULL,
  predicted_winner TEXT NOT NULL,
  confidence INTEGER NOT NULL CHECK (confidence BETWEEN 0 AND 100),
  method TEXT NOT NULL,                         -- 'elo', 'polymarket', 'combined'
  predicted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Grading (filled in after game completes)
  actual_winner TEXT,
  correct BOOLEAN,
  graded_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_mili_predictions_sport_date
  ON mili_predictions (sport, game_date);

CREATE INDEX IF NOT EXISTS idx_mili_predictions_ungraded
  ON mili_predictions (sport) WHERE actual_winner IS NULL;

-- Service role only — users don't interact with predictions directly
ALTER TABLE mili_predictions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Service role full access to predictions"
  ON mili_predictions FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- ============================================================
-- Value edge tracking — Mili logs model-vs-market edges and grades them
-- ============================================================
CREATE TABLE IF NOT EXISTS mili_value_log (
  id TEXT PRIMARY KEY,                          -- e.g. 'nba_401585123_home'
  sport TEXT NOT NULL,
  game_id TEXT NOT NULL,
  home_team TEXT NOT NULL,
  away_team TEXT NOT NULL,
  game_date DATE NOT NULL,
  value_side TEXT NOT NULL CHECK (value_side IN ('home', 'away')),
  model_prob NUMERIC NOT NULL,
  market_prob NUMERIC NOT NULL,
  edge NUMERIC NOT NULL,
  ev NUMERIC NOT NULL,
  best_odds NUMERIC NOT NULL,
  kelly_fraction NUMERIC NOT NULL,
  detected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Grading (filled in after game completes)
  result TEXT CHECK (result IN ('win', 'loss')),
  graded_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_mili_value_log_sport_date
  ON mili_value_log (sport, game_date);

CREATE INDEX IF NOT EXISTS idx_mili_value_log_ungraded
  ON mili_value_log (sport) WHERE result IS NULL;

-- Service role only
ALTER TABLE mili_value_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Service role full access to value log"
  ON mili_value_log FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- ============================================================
-- Odds snapshots — line movement tracking (Moneyball Engine)
-- Captured opportunistically when odds tools are called (zero extra API cost)
-- ============================================================
CREATE TABLE IF NOT EXISTS mili_odds_snapshots (
  id TEXT PRIMARY KEY,                          -- e.g. 'nba_401585123_2026-04-06T14'
  sport TEXT NOT NULL,
  game_id TEXT NOT NULL,
  home_team TEXT NOT NULL,
  away_team TEXT NOT NULL,
  game_date TEXT NOT NULL,
  home_ml_prob NUMERIC,                         -- De-vigged implied probability
  away_ml_prob NUMERIC,
  spread NUMERIC,                               -- Point spread (negative = home favored)
  total NUMERIC,                                -- Over/Under line
  bookmaker_count INTEGER,
  snapshot_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_odds_snapshots_lookup
  ON mili_odds_snapshots (sport, game_id, snapshot_at);

CREATE INDEX IF NOT EXISTS idx_odds_snapshots_date
  ON mili_odds_snapshots (sport, game_date);

-- Service role only
ALTER TABLE mili_odds_snapshots ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Service role full access to odds snapshots"
  ON mili_odds_snapshots FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- ============================================================
-- Helper: count today's queries for a user (ET day boundary)
-- ============================================================
CREATE OR REPLACE FUNCTION public.get_daily_query_count(p_user_id UUID)
RETURNS INTEGER
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT COUNT(*)::INTEGER
  FROM chat_queries
  WHERE user_id = p_user_id
    AND (p_user_id = (SELECT auth.uid()) OR (SELECT auth.role()) = 'service_role')
    AND created_at >= date_trunc('day', now() AT TIME ZONE 'America/New_York') AT TIME ZONE 'America/New_York';
$function$;
