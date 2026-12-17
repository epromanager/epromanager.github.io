-- ════════════════════════════════════════════════════════════════
-- E-Team Manager — intégration Discord
--  · le chef de structure ajoute le bot à son serveur Discord (OAuth « bot ») ;
--  · chaque membre relie son compte Discord (OAuth « identify ») pour être mentionné ;
--  · la fonction serveur discord-notify publie : nouveaux événements, rappels avant les
--    événements, rappel hebdomadaire des disponibilités (joueurs qui n'ont rien rempli).
-- Les jetons Discord (bot, secret OAuth) sont des secrets Supabase : jamais en base, jamais côté navigateur.
-- ════════════════════════════════════════════════════════════════

CREATE TABLE public.discord_installs (
  org_id        uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  guild_id      text NOT NULL CHECK (guild_id ~ '^[0-9]{5,25}$'),
  guild_name    text CHECK (char_length(guild_name) <= 100),
  channel_id    text CHECK (channel_id ~ '^[0-9]{5,25}$'),
  channel_name  text CHECK (char_length(channel_name) <= 100),
  settings      jsonb NOT NULL DEFAULT '{"new_events": true, "reminders": [1440, 60], "availability": {"enabled": true, "weekday": 0, "hour": 18}, "mention": "linked", "team_channels": {}}'::jsonb
                CHECK (jsonb_typeof(settings) = 'object' AND pg_column_size(settings) <= 4000),
  installed_by  uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  installed_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.discord_links (
  user_id     uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  discord_id  text NOT NULL UNIQUE CHECK (discord_id ~ '^[0-9]{5,25}$'),
  username    text CHECK (char_length(username) <= 64),
  linked_at   timestamptz NOT NULL DEFAULT now()
);
-- Jetons « state » de l'aller-retour OAuth (15 minutes)
CREATE TABLE public.discord_states (
  state       text PRIMARY KEY CHECK (char_length(state) = 48),
  kind        text NOT NULL CHECK (kind IN ('install', 'link')),
  user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  org_id      uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now()
);
-- Messages déjà envoyés (évite les doublons)
CREATE TABLE public.discord_sent (
  kind     text NOT NULL,
  ref      text NOT NULL,
  sent_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, ref)
);

ALTER TABLE public.discord_installs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discord_links    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discord_states   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discord_sent     ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.discord_installs, public.discord_links, public.discord_states, public.discord_sent FROM PUBLIC, anon, authenticated;
-- Lecture : l'installation par les membres de la structure, sa propre liaison par chacun
GRANT SELECT ON public.discord_installs, public.discord_links TO authenticated;
CREATE POLICY discord_installs_read ON public.discord_installs FOR SELECT TO authenticated USING (public.is_org_member(org_id));
CREATE POLICY discord_links_read ON public.discord_links FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.can_see_user(user_id));

-- Démarre un aller-retour OAuth : renvoie le jeton « state » à passer à Discord
CREATE OR REPLACE FUNCTION public.discord_start(p_kind text, p_org uuid DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v text := left(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 48);
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF p_kind = 'install' AND (p_org IS NULL OR NOT public.has_perm(p_org, 'org.manage')) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF p_kind NOT IN ('install', 'link') THEN RAISE EXCEPTION 'bad_kind'; END IF;
  DELETE FROM public.discord_states WHERE created_at < now() - interval '15 minutes' OR user_id = auth.uid();
  INSERT INTO public.discord_states (state, kind, user_id, org_id) VALUES (v, p_kind, auth.uid(), CASE WHEN p_kind = 'install' THEN p_org END);
  RETURN v;
END;
$$;

-- Réglages : salon par défaut, salons par équipe, rappels
CREATE OR REPLACE FUNCTION public.discord_configure(p_org uuid, p_channel_id text, p_channel_name text, p_settings jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s jsonb := coalesce(p_settings, '{}'::jsonb); r jsonb;
BEGIN
  IF NOT public.has_perm(p_org, 'org.manage') THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF p_channel_id IS NOT NULL AND p_channel_id !~ '^[0-9]{5,25}$' THEN RAISE EXCEPTION 'bad_channel'; END IF;
  r := coalesce(s -> 'reminders', '[]'::jsonb);
  IF jsonb_typeof(r) <> 'array' OR jsonb_array_length(r) > 4
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(r) x WHERE jsonb_typeof(x) <> 'number' OR x::int NOT BETWEEN 5 AND 10080) THEN RAISE EXCEPTION 'bad_reminders'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each(coalesce(s -> 'team_channels', '{}'::jsonb)) c
             WHERE c.value #>> '{}' !~ '^[0-9]{5,25}$' OR NOT EXISTS (SELECT 1 FROM public.teams t WHERE t.id::text = c.key AND t.org_id = p_org)) THEN RAISE EXCEPTION 'bad_team_channel'; END IF;
  UPDATE public.discord_installs SET channel_id = p_channel_id, channel_name = left(p_channel_name, 100),
    settings = jsonb_build_object(
      'new_events', coalesce((s ->> 'new_events')::boolean, true),
      'reminders', r,
      'availability', jsonb_build_object('enabled', coalesce((s #>> '{availability,enabled}')::boolean, true),
                                          'weekday', least(6, greatest(0, coalesce((s #>> '{availability,weekday}')::int, 0))),
                                          'hour', least(23, greatest(0, coalesce((s #>> '{availability,hour}')::int, 18)))),
      'mention', CASE WHEN s ->> 'mention' IN ('linked', 'none') THEN s ->> 'mention' ELSE 'linked' END,
      'team_channels', coalesce(s -> 'team_channels', '{}'::jsonb))
  WHERE org_id = p_org;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_installed'; END IF;
  PERFORM public.log_activity(p_org, 'discord.configure', NULL, NULL, '{}', NULL);
END;
$$;

CREATE OR REPLACE FUNCTION public.discord_uninstall(p_org uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT public.has_perm(p_org, 'org.manage') THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  DELETE FROM public.discord_installs WHERE org_id = p_org;
  PERFORM public.log_activity(p_org, 'discord.uninstall', NULL, NULL, '{}', NULL);
END;
$$;

CREATE OR REPLACE FUNCTION public.discord_unlink()
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DELETE FROM public.discord_links WHERE user_id = auth.uid();
$$;

-- ── Notifications à envoyer (appelée par la fonction serveur discord-notify, rôle service) ──
-- Renvoie une ligne par message : { kind, ref, org_id, channel_id, guild_id, payload }
CREATE OR REPLACE FUNCTION public.discord_due(p_now timestamptz DEFAULT now())
RETURNS TABLE (kind text, ref text, org_id uuid, channel_id text, payload jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH inst AS (SELECT * FROM public.discord_installs WHERE channel_id IS NOT NULL),
  ev AS (
    SELECT e.*, i.channel_id AS default_channel, i.settings,
           (SELECT array_agg(et.team_id) FROM public.event_teams et WHERE et.event_id = e.id) AS team_ids
    FROM public.events e JOIN inst i ON i.org_id = e.org_id
    WHERE e.status = 'scheduled' AND e.starts_at > p_now AND e.starts_at < p_now + interval '8 days'
  ),
  people AS (
    SELECT ev.id AS event_id, jsonb_agg(DISTINCT dl.discord_id) FILTER (WHERE dl.discord_id IS NOT NULL) AS mentions
    FROM ev JOIN public.event_participants ep ON ep.event_id = ev.id AND ep.response <> 'declined'
    LEFT JOIN public.discord_links dl ON dl.user_id = ep.user_id
    GROUP BY ev.id
  ),
  chan AS (   -- salon de l'équipe si un seul est concerné et configuré, sinon salon par défaut
    SELECT ev.id, coalesce(CASE WHEN array_length(ev.team_ids, 1) = 1 THEN ev.settings #>> ARRAY['team_channels', ev.team_ids[1]::text] END, ev.default_channel) AS channel_id
    FROM ev
  ),
  payload AS (
    SELECT ev.*, c.channel_id, jsonb_build_object(
      'event_id', ev.id, 'title', ev.title, 'starts_at', ev.starts_at, 'ends_at', ev.ends_at, 'location', ev.location, 'link_url', ev.link_url,
      'teams', (SELECT jsonb_agg(t.name) FROM public.teams t WHERE t.id = ANY (ev.team_ids)),
      'mentions', CASE WHEN ev.settings ->> 'mention' = 'none' THEN '[]'::jsonb ELSE coalesce(p.mentions, '[]'::jsonb) END,
      'org_slug', (SELECT slug FROM public.organizations o WHERE o.id = ev.org_id)) AS body
    FROM ev JOIN chan c ON c.id = ev.id LEFT JOIN people p ON p.event_id = ev.id
  )
  -- Nouvel événement (créé il y a moins de 2 jours)
  SELECT 'event_new', p.id::text, p.org_id, p.channel_id, p.body FROM payload p
  WHERE coalesce((p.settings ->> 'new_events')::boolean, true) AND p.created_at > p_now - interval '2 days'
    AND NOT EXISTS (SELECT 1 FROM public.discord_sent s WHERE s.kind = 'event_new' AND s.ref = p.id::text)
  UNION ALL
  -- Rappels avant le début (le plus proche seulement, s'il n'est pas déjà parti)
  SELECT 'event_reminder', p.id::text || ':' || m::text, p.org_id, p.channel_id, p.body || jsonb_build_object('minutes', m) FROM payload p,
    LATERAL (SELECT min(x::int) AS m FROM jsonb_array_elements(coalesce(p.settings -> 'reminders', '[]'::jsonb)) x
             WHERE p.starts_at - make_interval(mins => x::int) <= p_now) r
  WHERE r.m IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.discord_sent s WHERE s.kind = 'event_reminder' AND s.ref = p.id::text || ':' || r.m::text)
  UNION ALL
  -- Rappel hebdomadaire des disponibilités (semaine suivante), par équipe
  SELECT 'availability', t.id::text || ':' || to_char(p_now AT TIME ZONE 'UTC', 'IYYY-IW'), i.org_id,
         coalesce(i.settings #>> ARRAY['team_channels', t.id::text], i.channel_id),
         jsonb_build_object('team', t.name, 'team_id', t.id, 'org_slug', o.slug,
           'missing', (SELECT coalesce(jsonb_agg(coalesce(dl.discord_id, tm.ign, pr.display_name)), '[]'::jsonb)
                       FROM public.team_members tm JOIN public.profiles pr ON pr.id = tm.user_id
                       LEFT JOIN public.discord_links dl ON dl.user_id = tm.user_id
                       WHERE tm.team_id = t.id AND tm.team_role IN ('player', 'substitute')
                         AND NOT EXISTS (SELECT 1 FROM public.availability_slots a WHERE a.org_id = t.org_id AND a.user_id = tm.user_id
                                         AND a.slot_start >= date_trunc('week', p_now) + interval '7 days'
                                         AND a.slot_start <  date_trunc('week', p_now) + interval '14 days')),
           'linked', (SELECT coalesce(jsonb_agg(dl.discord_id), '[]'::jsonb) FROM public.team_members tm JOIN public.discord_links dl ON dl.user_id = tm.user_id
                      WHERE tm.team_id = t.id AND tm.team_role IN ('player', 'substitute')))
  FROM inst i JOIN public.organizations o ON o.id = i.org_id JOIN public.teams t ON t.org_id = i.org_id AND t.archived_at IS NULL
  WHERE coalesce((i.settings #>> '{availability,enabled}')::boolean, true)
    AND extract(dow FROM p_now AT TIME ZONE o.timezone) = coalesce((i.settings #>> '{availability,weekday}')::int, 0)
    AND extract(hour FROM p_now AT TIME ZONE o.timezone) >= coalesce((i.settings #>> '{availability,hour}')::int, 18)
    AND NOT EXISTS (SELECT 1 FROM public.discord_sent s WHERE s.kind = 'availability' AND s.ref = t.id::text || ':' || to_char(p_now AT TIME ZONE 'UTC', 'IYYY-IW'))
$$;

REVOKE ALL ON FUNCTION public.discord_start(text, uuid), public.discord_configure(uuid, text, text, jsonb), public.discord_uninstall(uuid),
  public.discord_unlink(), public.discord_due(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.discord_start(text, uuid), public.discord_configure(uuid, text, text, jsonb), public.discord_uninstall(uuid),
  public.discord_unlink() TO authenticated;
-- discord_due : rôle service uniquement (fonction serveur discord-notify)
