-- ════════════════════════════════════════════════════════════════
-- E-Team Manager — import de parties (replays / JSON) et statistiques par joueur
-- Le fichier est lu dans le navigateur ; seul le tableau de scores est enregistré ici.
-- ════════════════════════════════════════════════════════════════

ALTER TABLE public.matches
  ADD COLUMN IF NOT EXISTS source   text NOT NULL DEFAULT 'manual'
    CHECK (source IN ('manual', 'table', 'lol_rofl', 'lol_api', 'lol_lcu', 'valorant', 'r6_dissect', 'rl_ballchasing', 'rl_rrrocket')),
  ADD COLUMN IF NOT EXISTS ext_id   text CHECK (char_length(ext_id) <= 80),
  ADD COLUMN IF NOT EXISTS duration int  CHECK (duration BETWEEN 0 AND 86400),
  ADD COLUMN IF NOT EXISTS details  jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object' AND pg_column_size(details) <= 8000);
-- Une même partie ne peut pas être importée deux fois dans la même équipe
CREATE UNIQUE INDEX IF NOT EXISTS matches_team_ext_uq ON public.matches (team_id, ext_id) WHERE ext_id IS NOT NULL;

CREATE TABLE public.match_players (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id   uuid NOT NULL REFERENCES public.matches(id) ON DELETE CASCADE,
  org_id     uuid NOT NULL,
  team_id    uuid NOT NULL,
  side       text NOT NULL CHECK (side IN ('us', 'them')),
  user_id    uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  character  text CHECK (char_length(character) <= 60),
  kills      int  CHECK (kills BETWEEN 0 AND 9999),
  deaths     int  CHECK (deaths BETWEEN 0 AND 9999),
  assists    int  CHECK (assists BETWEEN 0 AND 9999),
  stats      jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(stats) = 'object' AND pg_column_size(stats) <= 1200),
  sort       int NOT NULL DEFAULT 0
);
CREATE INDEX ON public.match_players (match_id);
CREATE INDEX ON public.match_players (team_id, user_id);
ALTER TABLE public.match_players ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.match_players TO authenticated;
CREATE POLICY match_players_read ON public.match_players FOR SELECT TO authenticated USING (public.can_access_team(team_id));

-- Import atomique : la partie et son tableau de scores
CREATE OR REPLACE FUNCTION public.import_match(p_team uuid, p_match jsonb, p_players jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid; v_id uuid; p jsonb; i int := 0; v_user uuid;
BEGIN
  SELECT org_id INTO v_org FROM public.teams WHERE id = p_team AND archived_at IS NULL;
  IF v_org IS NULL OR NOT public.has_perm(v_org, 'matches.manage', p_team) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(p_players) <> 'array' OR jsonb_array_length(p_players) > 120 THEN RAISE EXCEPTION 'too_many_players'; END IF;
  IF nullif(p_match ->> 'ext_id', '') IS NOT NULL AND EXISTS (SELECT 1 FROM public.matches WHERE team_id = p_team AND ext_id = p_match ->> 'ext_id') THEN
    RAISE EXCEPTION 'already_imported';
  END IF;
  IF nullif(p_match ->> 'composition_id', '') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.compositions WHERE id = (p_match ->> 'composition_id')::uuid AND team_id = p_team) THEN
    RAISE EXCEPTION 'bad_composition';
  END IF;
  INSERT INTO public.matches (org_id, team_id, opponent, kind, played_at, competition, map, side, score_us, score_them, placement, kills,
                              composition_id, vod_url, notes, source, ext_id, duration, details, created_by)
  VALUES (v_org, p_team, left(coalesce(nullif(btrim(p_match ->> 'opponent'), ''), '?'), 60), coalesce(p_match ->> 'kind', 'scrim'),
          coalesce((p_match ->> 'played_at')::timestamptz, now()), nullif(left(p_match ->> 'competition', 60), ''), nullif(left(p_match ->> 'map', 40), ''),
          nullif(p_match ->> 'side', ''), (p_match ->> 'score_us')::int, (p_match ->> 'score_them')::int, (p_match ->> 'placement')::int, (p_match ->> 'kills')::int,
          nullif(p_match ->> 'composition_id', '')::uuid, nullif(p_match ->> 'vod_url', ''), nullif(left(p_match ->> 'notes', 4000), ''),
          coalesce(p_match ->> 'source', 'manual'), nullif(p_match ->> 'ext_id', ''), (p_match ->> 'duration')::int, coalesce(p_match -> 'details', '{}'::jsonb), auth.uid())
  RETURNING id INTO v_id;
  FOR p IN SELECT * FROM jsonb_array_elements(p_players) LOOP
    v_user := nullif(p ->> 'user_id', '')::uuid;
    -- un joueur relié doit faire partie de l'équipe
    IF v_user IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.team_members WHERE team_id = p_team AND user_id = v_user) THEN v_user := NULL; END IF;
    INSERT INTO public.match_players (match_id, org_id, team_id, side, user_id, name, character, kills, deaths, assists, stats, sort)
    VALUES (v_id, v_org, p_team, CASE WHEN p ->> 'side' = 'us' THEN 'us' ELSE 'them' END, CASE WHEN p ->> 'side' = 'us' THEN v_user END,
            left(coalesce(nullif(btrim(p ->> 'name'), ''), '?'), 60), nullif(left(p ->> 'character', 60), ''),
            (p ->> 'k')::int, (p ->> 'd')::int, (p ->> 'a')::int, coalesce(p -> 'stats', '{}'::jsonb), i);
    i := i + 1;
  END LOOP;
  PERFORM public.log_activity(v_org, 'matches.import', v_id, left(p_match ->> 'opponent', 60), jsonb_build_object('source', p_match ->> 'source'), p_team);
  RETURN v_id;
END;
$$;

-- Statistiques par joueur de l'équipe (parties importées)
CREATE OR REPLACE FUNCTION public.player_match_stats(p_team uuid, p_since timestamptz DEFAULT '2000-01-01')
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH rows AS (
    SELECT mp.*, m.score_us, m.score_them, m.placement
    FROM public.match_players mp JOIN public.matches m ON m.id = mp.match_id
    WHERE mp.team_id = p_team AND mp.side = 'us' AND mp.user_id IS NOT NULL AND m.played_at >= p_since AND public.can_access_team(p_team)
  ), chars AS (
    SELECT user_id, character, count(*) AS n,
           count(*) FILTER (WHERE score_us > score_them OR placement = 1) AS w
    FROM rows WHERE character IS NOT NULL GROUP BY user_id, character
  )
  SELECT coalesce(jsonb_agg(x ORDER BY x->>'games' DESC), '[]'::jsonb) FROM (
    SELECT jsonb_build_object(
      'user_id', r.user_id, 'games', count(*),
      'wins', count(*) FILTER (WHERE r.score_us > r.score_them OR r.placement = 1),
      'k', round(avg(r.kills)::numeric, 1), 'd', round(avg(r.deaths)::numeric, 1), 'a', round(avg(r.assists)::numeric, 1),
      'kda', round(((sum(coalesce(r.kills, 0)) + sum(coalesce(r.assists, 0)))::numeric / greatest(sum(coalesce(r.deaths, 0)), 1)), 2),
      'avg', (SELECT jsonb_object_agg(k, v) FROM (
                SELECT key AS k, round(avg((value)::numeric), 1) AS v FROM rows r2, jsonb_each(r2.stats)
                WHERE r2.user_id = r.user_id AND jsonb_typeof(value) = 'number' GROUP BY key) s),
      'chars', (SELECT jsonb_agg(jsonb_build_object('name', c.character, 'n', c.n, 'w', c.w) ORDER BY c.n DESC) FROM (SELECT * FROM chars c WHERE c.user_id = r.user_id ORDER BY n DESC LIMIT 5) c)
    ) AS x
    FROM rows r GROUP BY r.user_id
  ) t
$$;

REVOKE ALL ON FUNCTION public.import_match(uuid, jsonb, jsonb), public.player_match_stats(uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_match(uuid, jsonb, jsonb), public.player_match_stats(uuid, timestamptz) TO authenticated;
