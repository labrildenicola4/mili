-- Chat usage: log what each question cost, and make the daily cap hold all day.
-- Safe to re-run. New installs get the same result from migration.sql.

-- 1. Token counts per question. Nullable: older rows have no counts.
--    token_count_input includes token_count_cached (billed at the lower rate);
--    token_count_output includes thinking tokens.
ALTER TABLE public.chat_queries
  ADD COLUMN IF NOT EXISTS model TEXT,
  ADD COLUMN IF NOT EXISTS gemini_calls INTEGER,
  ADD COLUMN IF NOT EXISTS token_count_input INTEGER,
  ADD COLUMN IF NOT EXISTS token_count_cached INTEGER,
  ADD COLUMN IF NOT EXISTS token_count_output INTEGER;

-- 2. The day boundary was an Eastern date compared as UTC midnight, so questions
--    asked from 7pm ET (8pm in summer) to midnight ET were never counted.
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

-- Rollback:
--   ALTER TABLE public.chat_queries
--     DROP COLUMN model, DROP COLUMN gemini_calls, DROP COLUMN token_count_input,
--     DROP COLUMN token_count_cached, DROP COLUMN token_count_output;
--   and restore the old window in get_daily_query_count:
--     AND created_at >= (NOW() AT TIME ZONE 'America/New_York')::DATE
--     AND created_at < ((NOW() AT TIME ZONE 'America/New_York')::DATE + INTERVAL '1 day')
