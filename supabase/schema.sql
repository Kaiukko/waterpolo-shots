-- Schema completo Supabase per Waterpolo Shots
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Squadre
CREATE TABLE IF NOT EXISTS public.teams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  short_name VARCHAR(5) NOT NULL,
  cap_color VARCHAR(20) NOT NULL DEFAULT 'white',
  primary_hex VARCHAR(10) NOT NULL DEFAULT '#F8FAFC',
  text_hex VARCHAR(10) NOT NULL DEFAULT '#0F172A',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Giocatori (Calottine 1-15)
CREATE TABLE IF NOT EXISTS public.players (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id UUID NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  cap_number SMALLINT NOT NULL CHECK (cap_number BETWEEN 1 AND 15),
  full_name TEXT NOT NULL,
  is_goalkeeper BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (team_id, cap_number)
);

-- 3. Partite
CREATE TABLE IF NOT EXISTS public.matches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  home_team_id UUID NOT NULL REFERENCES public.teams(id),
  away_team_id UUID NOT NULL REFERENCES public.teams(id),
  status VARCHAR(20) NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'live', 'break', 'penalties', 'finished')),
  current_period SMALLINT NOT NULL DEFAULT 1,
  total_periods SMALLINT NOT NULL DEFAULT 4,
  period_duration_sec INTEGER NOT NULL DEFAULT 480,
  shot_clock_full_sec INTEGER NOT NULL DEFAULT 28,
  shot_clock_reset_sec INTEGER NOT NULL DEFAULT 18,
  exclusion_duration_sec INTEGER NOT NULL DEFAULT 20,
  max_timeouts SMALLINT NOT NULL DEFAULT 2,
  home_score INTEGER NOT NULL DEFAULT 0,
  away_score INTEGER NOT NULL DEFAULT 0,
  home_timeouts_used SMALLINT NOT NULL DEFAULT 0,
  away_timeouts_used SMALLINT NOT NULL DEFAULT 0,
  game_clock_remaining_ms BIGINT NOT NULL DEFAULT 480000,
  game_clock_running BOOLEAN NOT NULL DEFAULT false,
  game_clock_started_at TIMESTAMPTZ NULL,
  shot_clock_remaining_ms BIGINT NOT NULL DEFAULT 28000,
  shot_clock_running BOOLEAN NOT NULL DEFAULT false,
  shot_clock_started_at TIMESTAMPTZ NULL,
  stream_key_hint VARCHAR(16) NULL,
  overlay_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4. Eventi partita (Cronologia, Marcatori, Falli, Clip offset)
CREATE TABLE IF NOT EXISTS public.match_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id UUID NOT NULL REFERENCES public.matches(id) ON DELETE CASCADE,
  team_id UUID NULL REFERENCES public.teams(id) ON DELETE SET NULL,
  player_id UUID NULL REFERENCES public.players(id) ON DELETE SET NULL,
  period SMALLINT NOT NULL,
  game_clock_remaining_ms BIGINT NOT NULL,
  stream_offset_ms BIGINT NULL,
  event_type VARCHAR(30) NOT NULL,
  goal_situation VARCHAR(20) NULL,
  meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. Operatori partita (per sicurezza RLS)
CREATE TABLE IF NOT EXISTS public.match_operators (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id UUID NOT NULL REFERENCES public.matches(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role VARCHAR(20) NOT NULL DEFAULT 'controller'
    CHECK (role IN ('controller', 'broadcaster', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (match_id, user_id)
);

-- 6. Credenziali RTMP private
CREATE TABLE IF NOT EXISTS public.match_stream_credentials (
  match_id UUID PRIMARY KEY REFERENCES public.matches(id) ON DELETE CASCADE,
  rtmp_url TEXT NOT NULL,
  stream_key TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Indici
CREATE INDEX IF NOT EXISTS idx_match_events_match_created
  ON public.match_events (match_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_match_events_match_stream_offset
  ON public.match_events (match_id, stream_offset_ms ASC NULLS LAST)
  WHERE stream_offset_ms IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_match_events_match_type
  ON public.match_events (match_id, event_type);

CREATE INDEX IF NOT EXISTS idx_match_operators_user_match
  ON public.match_operators (user_id, match_id);

-- RLS
ALTER TABLE public.teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.players ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.match_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.match_operators ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.match_stream_credentials ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.is_match_operator(target_match_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.match_operators mo
    WHERE mo.match_id = target_match_id
      AND mo.user_id = auth.uid()
  );
$$;

-- Policy lettura pubblica + scrittura autenticata/operatori
DROP POLICY IF EXISTS "teams_public_read" ON public.teams;
CREATE POLICY "teams_public_read" ON public.teams FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "teams_auth_write" ON public.teams;
CREATE POLICY "teams_auth_write" ON public.teams FOR ALL TO authenticated USING (auth.uid() IS NOT NULL) WITH CHECK (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS "players_public_read" ON public.players;
CREATE POLICY "players_public_read" ON public.players FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "players_auth_write" ON public.players;
CREATE POLICY "players_auth_write" ON public.players FOR ALL TO authenticated USING (auth.uid() IS NOT NULL) WITH CHECK (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS "matches_public_read" ON public.matches;
CREATE POLICY "matches_public_read" ON public.matches FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "matches_auth_insert" ON public.matches;
CREATE POLICY "matches_auth_insert" ON public.matches FOR INSERT TO authenticated WITH CHECK (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS "matches_operator_update" ON public.matches;
CREATE POLICY "matches_operator_update" ON public.matches FOR UPDATE TO authenticated USING (public.is_match_operator(id)) WITH CHECK (public.is_match_operator(id));

DROP POLICY IF EXISTS "match_events_public_read" ON public.match_events;
CREATE POLICY "match_events_public_read" ON public.match_events FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "match_events_operator_insert" ON public.match_events;
CREATE POLICY "match_events_operator_insert" ON public.match_events FOR INSERT TO authenticated WITH CHECK (public.is_match_operator(match_id));

DROP POLICY IF EXISTS "match_events_operator_update" ON public.match_events;
CREATE POLICY "match_events_operator_update" ON public.match_events FOR UPDATE TO authenticated USING (public.is_match_operator(match_id)) WITH CHECK (public.is_match_operator(match_id));

DROP POLICY IF EXISTS "match_operators_self_read" ON public.match_operators;
CREATE POLICY "match_operators_self_read" ON public.match_operators FOR SELECT TO authenticated USING (user_id = auth.uid());

DROP POLICY IF EXISTS "stream_creds_operator_all" ON public.match_stream_credentials;
CREATE POLICY "stream_creds_operator_all" ON public.match_stream_credentials FOR ALL TO authenticated USING (public.is_match_operator(match_id)) WITH CHECK (public.is_match_operator(match_id));

-- Trigger assegnazione automatica creatore partita come operatore
CREATE OR REPLACE FUNCTION public.handle_new_match_operator()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    INSERT INTO public.match_operators (match_id, user_id, role)
    VALUES (NEW.id, auth.uid(), 'admin')
    ON CONFLICT (match_id, user_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_after_match_insert_operator ON public.matches;
CREATE TRIGGER trg_after_match_insert_operator
  AFTER INSERT ON public.matches
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_match_operator();

-- Pubblicazione Realtime
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'matches'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.matches;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'match_events'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.match_events;
  END IF;
END $$;
