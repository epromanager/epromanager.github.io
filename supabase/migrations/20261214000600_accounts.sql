-- ════════════════════════════════════════════════════════════════
-- E-Team Manager — rangs et dernières parties synchronisés (comme la plateforme Kensei)
-- Les comptes de jeu restent dans profiles.game_accounts[<jeu>] = { id, region, platform, rank, url }.
-- La fonction serveur « account-sync » interroge les API (Riot, HenrikDev, FACEIT, OverFast,
-- Apex Legends Status) avec des clés stockées en secrets Supabase, jamais dans le navigateur,
-- et écrit ici. Le navigateur ne fait que lire.
-- ════════════════════════════════════════════════════════════════

CREATE TABLE public.account_stats (
  user_id     uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  game_id     uuid        NOT NULL REFERENCES public.games(id) ON DELETE CASCADE,
  account_id  text        NOT NULL CHECK (char_length(account_id) <= 80),
  source      text        NOT NULL CHECK (source IN ('riot', 'henrik', 'faceit', 'overfast', 'apexstatus')),
  status      text        NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'not_found', 'no_key', 'bad_key', 'rate_limited', 'private', 'error')),
  rank        jsonb,               -- { tier, division, points, label, wins, losses, icon }
  level       integer,
  recent      jsonb       NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(recent) = 'array' AND jsonb_array_length(recent) <= 10),
  extra       jsonb       NOT NULL DEFAULT '{}'::jsonb,
  error       text        CHECK (char_length(error) <= 300),
  fetched_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, game_id)
);
COMMENT ON TABLE public.account_stats IS 'Rang et dernières parties récupérés par la fonction serveur account-sync. Écriture : rôle service uniquement.';

-- Peut-on voir ce joueur ? (une structure commune où il est visible)
CREATE OR REPLACE FUNCTION public.can_see_user(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p_user = auth.uid() OR EXISTS (
    SELECT 1 FROM public.org_members me JOIN public.org_members them ON them.org_id = me.org_id
    WHERE me.user_id = auth.uid() AND them.user_id = p_user AND public.can_see_member(me.org_id, p_user))
$$;

ALTER TABLE public.account_stats ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_stats FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.account_stats TO authenticated;
CREATE POLICY account_stats_read ON public.account_stats FOR SELECT TO authenticated USING (public.can_see_user(user_id));

REVOKE ALL ON FUNCTION public.can_see_user(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_see_user(uuid) TO authenticated;
