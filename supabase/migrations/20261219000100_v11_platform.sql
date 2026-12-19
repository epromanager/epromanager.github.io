-- ════════════════════════════════════════════════════════════════
-- E-Team Manager 1.1
--  1. Offre la plus haute à vie pour les structures inscrites pendant la période gratuite (« fondateurs »)
--  2. Messages de la plateforme : annonces à tous, à une structure ou à une équipe, et notes de version
--  3. Fonctions du panel d'administration de la plateforme (équipe E-Team Manager uniquement)
--  4. Pages publiques des structures et de leurs équipes
--  5. Rappel de saisie du résultat après un scrim ou un match
--  6. Analyse d'équipe League of Legends (économie, agression, vision, répartition par rôle)
-- ════════════════════════════════════════════════════════════════

-- ── 1. Fondateurs : offre Organization à vie ─────────────────────
ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS founder boolean NOT NULL DEFAULT false;

-- Toutes les structures existantes passent sur l'offre la plus haute, pour toujours
UPDATE public.organizations SET plan_id = 'organization', founder = true, plan_renews_at = NULL;

-- Tant que le paiement n'est pas activé, chaque nouvelle structure est fondatrice
CREATE OR REPLACE FUNCTION public.tg_org_founder()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT coalesce((SELECT (value ->> 'paywall_enabled')::boolean FROM public.app_settings WHERE key = 'billing'), false) THEN
    NEW.plan_id := 'organization';
    NEW.founder := true;
    NEW.plan_renews_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS org_founder ON public.organizations;
CREATE TRIGGER org_founder BEFORE INSERT ON public.organizations FOR EACH ROW EXECUTE FUNCTION public.tg_org_founder();

-- Une structure fondatrice garde l'offre la plus haute même si un traitement de facturation tente de la changer
CREATE OR REPLACE FUNCTION public.tg_org_founder_keep()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.founder AND NEW.founder AND NEW.plan_id IS DISTINCT FROM 'organization' THEN
    NEW.plan_id := 'organization';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS org_founder_keep ON public.organizations;
CREATE TRIGGER org_founder_keep BEFORE UPDATE OF plan_id, founder ON public.organizations FOR EACH ROW EXECUTE FUNCTION public.tg_org_founder_keep();

-- ── 2. Messages de la plateforme et notes de version ─────────────
CREATE TABLE IF NOT EXISTS public.platform_messages (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind       text NOT NULL DEFAULT 'message' CHECK (kind IN ('message', 'patch_note')),
  audience   text NOT NULL DEFAULT 'all' CHECK (audience IN ('all', 'org', 'team')),
  org_id     uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  team_id    uuid REFERENCES public.teams(id) ON DELETE CASCADE,
  version    text CHECK (version IS NULL OR version ~ '^[0-9]+\.[0-9]+(\.[0-9]+)?$'),
  title      text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  body       text NOT NULL DEFAULT '' CHECK (char_length(body) <= 20000),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (audience = 'all' OR org_id IS NOT NULL),
  CHECK (audience <> 'team' OR team_id IS NOT NULL),
  CHECK (kind <> 'patch_note' OR audience = 'all')
);
CREATE INDEX IF NOT EXISTS platform_messages_created ON public.platform_messages (created_at DESC);

CREATE TABLE IF NOT EXISTS public.platform_message_reads (
  message_id uuid NOT NULL REFERENCES public.platform_messages(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  read_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id)
);
ALTER TABLE public.platform_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_message_reads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_messages, public.platform_message_reads FROM PUBLIC, anon, authenticated;

-- Le message concerne-t-il cet utilisateur ? (envoyé après son inscription, et à lui, sa structure ou son équipe)
CREATE OR REPLACE FUNCTION public.platform_message_for(p_msg public.platform_messages, p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p_msg.created_at >= coalesce((SELECT u.created_at FROM auth.users u WHERE u.id = p_user), now())
     AND CASE p_msg.audience
           WHEN 'all'  THEN true
           WHEN 'org'  THEN EXISTS (SELECT 1 FROM public.org_members m WHERE m.org_id = p_msg.org_id AND m.user_id = p_user)
           WHEN 'team' THEN EXISTS (SELECT 1 FROM public.team_members tm WHERE tm.team_id = p_msg.team_id AND tm.user_id = p_user)
                         OR EXISTS (SELECT 1 FROM public.org_members m JOIN public.org_roles r ON r.id = m.role_id
                                    WHERE m.org_id = p_msg.org_id AND m.user_id = p_user AND r.system_key IN ('owner', 'admin'))
         END
$$;

-- Messages non lus de l'utilisateur connecté, du plus ancien au plus récent (affichés en fenêtre à la connexion)
CREATE OR REPLACE FUNCTION public.my_platform_messages()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', m.id, 'kind', m.kind, 'audience', m.audience, 'version', m.version, 'title', m.title, 'body', m.body,
           'created_at', m.created_at,
           'org_name', (SELECT o.name FROM public.organizations o WHERE o.id = m.org_id),
           'team_name', (SELECT t.name FROM public.teams t WHERE t.id = m.team_id)
         ) ORDER BY m.created_at), '[]'::jsonb)
  FROM public.platform_messages m
  WHERE auth.uid() IS NOT NULL
    AND public.platform_message_for(m, auth.uid())
    AND NOT EXISTS (SELECT 1 FROM public.platform_message_reads r WHERE r.message_id = m.id AND r.user_id = auth.uid())
$$;

CREATE OR REPLACE FUNCTION public.dismiss_platform_messages(p_ids uuid[])
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO public.platform_message_reads (message_id, user_id)
  SELECT m.id, auth.uid() FROM public.platform_messages m
  WHERE auth.uid() IS NOT NULL AND m.id = ANY (coalesce(p_ids, '{}'::uuid[]))
  ON CONFLICT DO NOTHING;
  UPDATE public.notifications SET read_at = now()
  WHERE user_id = auth.uid() AND read_at IS NULL AND kind = 'platform_message' AND (data ->> 'message_id')::uuid = ANY (coalesce(p_ids, '{}'::uuid[]));
$$;

-- Un message déjà ouvert depuis la cloche s'affiche de nouveau dans la fenêtre
CREATE OR REPLACE FUNCTION public.get_platform_message(p_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('id', m.id, 'kind', m.kind, 'audience', m.audience, 'version', m.version, 'title', m.title,
                            'body', m.body, 'created_at', m.created_at,
                            'org_name', (SELECT o.name FROM public.organizations o WHERE o.id = m.org_id),
                            'team_name', (SELECT t.name FROM public.teams t WHERE t.id = m.team_id))
  FROM public.platform_messages m
  WHERE m.id = p_id AND auth.uid() IS NOT NULL AND (public.platform_message_for(m, auth.uid()) OR public.is_platform_staff())
$$;

-- ── 3. Panel d'administration de la plateforme ───────────────────
CREATE OR REPLACE FUNCTION public.staff_guard()
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT public.is_platform_staff() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.staff_platform_overview()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public.staff_guard();
  RETURN jsonb_build_object(
    'users', (SELECT count(*) FROM auth.users),
    'users_7d', (SELECT count(*) FROM auth.users WHERE created_at > now() - interval '7 days'),
    'orgs', (SELECT count(*) FROM public.organizations),
    'orgs_7d', (SELECT count(*) FROM public.organizations WHERE created_at > now() - interval '7 days'),
    'teams', (SELECT count(*) FROM public.teams WHERE archived_at IS NULL),
    'events_7d', (SELECT count(*) FROM public.events WHERE created_at > now() - interval '7 days'),
    'matches', (SELECT count(*) FROM public.matches),
    'open_tickets', (SELECT count(*) FROM public.support_tickets WHERE status IN ('open', 'pending')),
    'games', (SELECT coalesce(jsonb_object_agg(g.slug, n), '{}'::jsonb) FROM (
                SELECT ga.slug, count(*) n FROM public.teams t JOIN public.games ga ON ga.id = t.game_id
                WHERE t.archived_at IS NULL GROUP BY ga.slug) g)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.staff_orgs()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public.staff_guard();
  RETURN coalesce((SELECT jsonb_agg(x ORDER BY x->>'created_at' DESC) FROM (
    SELECT jsonb_build_object(
      'id', o.id, 'name', o.name, 'slug', o.slug, 'tag', o.tag, 'logo_url', o.logo_url, 'accent_color', o.accent_color,
      'plan_id', o.plan_id, 'founder', o.founder, 'public_enabled', o.public_enabled, 'created_at', o.created_at,
      'owner', (SELECT jsonb_build_object('id', u.id, 'email', u.email, 'name', p.display_name)
                FROM auth.users u LEFT JOIN public.profiles p ON p.id = u.id WHERE u.id = o.owner_id),
      'members', (SELECT count(*) FROM public.org_members m WHERE m.org_id = o.id),
      'teams', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'game', g.slug, 'archived', t.archived_at IS NOT NULL) ORDER BY t.sort, t.name), '[]'::jsonb)
                FROM public.teams t JOIN public.games g ON g.id = t.game_id WHERE t.org_id = o.id),
      'last_activity', (SELECT max(a.created_at) FROM public.activity_log a WHERE a.org_id = o.id),
      'discord', EXISTS (SELECT 1 FROM public.discord_installs d WHERE d.org_id = o.id)
    ) AS x
    FROM public.organizations o) s), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.staff_org_detail(p_org uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public.staff_guard();
  RETURN (SELECT jsonb_build_object(
    'org', jsonb_build_object('id', o.id, 'name', o.name, 'slug', o.slug, 'tag', o.tag, 'logo_url', o.logo_url,
                              'accent_color', o.accent_color, 'plan_id', o.plan_id, 'founder', o.founder,
                              'public_enabled', o.public_enabled, 'created_at', o.created_at, 'owner_id', o.owner_id),
    'roles', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'system_key', r.system_key, 'color', r.color) ORDER BY r.sort), '[]'::jsonb)
              FROM public.org_roles r WHERE r.org_id = o.id),
    'members', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                  'user_id', m.user_id, 'email', u.email, 'name', p.display_name, 'avatar_url', p.avatar_url,
                  'role_id', m.role_id, 'role', r.name, 'role_key', r.system_key, 'joined_at', m.joined_at,
                  'signed_up_at', u.created_at, 'last_sign_in_at', to_jsonb(u) ->> 'last_sign_in_at',
                  'discord', EXISTS (SELECT 1 FROM public.discord_links d WHERE d.user_id = m.user_id),
                  'teams', (SELECT coalesce(jsonb_agg(jsonb_build_object('team_id', tm.team_id, 'team_role', tm.team_role, 'position', tm.position)), '[]'::jsonb)
                            FROM public.team_members tm WHERE tm.org_id = o.id AND tm.user_id = m.user_id)
                ) ORDER BY r.sort, p.display_name), '[]'::jsonb)
                FROM public.org_members m JOIN auth.users u ON u.id = m.user_id
                LEFT JOIN public.profiles p ON p.id = m.user_id LEFT JOIN public.org_roles r ON r.id = m.role_id
                WHERE m.org_id = o.id),
    'teams', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                'id', t.id, 'name', t.name, 'tag', t.tag, 'game', g.slug, 'game_name', g.name, 'archived', t.archived_at IS NOT NULL,
                'matches', (SELECT count(*) FROM public.matches mt WHERE mt.team_id = t.id),
                'roster', (SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', tm.user_id, 'name', coalesce(nullif(tm.ign, ''), p.display_name),
                                                                         'team_role', tm.team_role, 'position', tm.position) ORDER BY tm.team_role, tm.position), '[]'::jsonb)
                           FROM public.team_members tm LEFT JOIN public.profiles p ON p.id = tm.user_id WHERE tm.team_id = t.id)
              ) ORDER BY t.sort, t.name), '[]'::jsonb)
              FROM public.teams t JOIN public.games g ON g.id = t.game_id WHERE t.org_id = o.id),
    'invitations', (SELECT count(*) FROM public.invitations i WHERE i.org_id = o.id AND i.revoked_at IS NULL AND i.expires_at > now()),
    'events', (SELECT count(*) FROM public.events e WHERE e.org_id = o.id),
    'activity', (SELECT coalesce(jsonb_agg(a ORDER BY a.created_at DESC), '[]'::jsonb) FROM (
                   SELECT al.action, al.label, al.created_at, p.display_name AS actor
                   FROM public.activity_log al LEFT JOIN public.profiles p ON p.id = al.actor_id
                   WHERE al.org_id = o.id ORDER BY al.created_at DESC LIMIT 15) a)
  ) FROM public.organizations o WHERE o.id = p_org);
END;
$$;

CREATE OR REPLACE FUNCTION public.staff_set_member_role(p_org uuid, p_user uuid, p_role uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_key text;
BEGIN
  PERFORM public.staff_guard();
  IF (SELECT owner_id FROM public.organizations WHERE id = p_org) = p_user THEN RAISE EXCEPTION 'owner_protected'; END IF;
  SELECT system_key INTO v_key FROM public.org_roles WHERE id = p_role AND org_id = p_org;
  IF NOT FOUND THEN RAISE EXCEPTION 'role_not_found'; END IF;
  IF v_key = 'owner' THEN RAISE EXCEPTION 'owner_protected'; END IF;
  UPDATE public.org_members SET role_id = p_role WHERE org_id = p_org AND user_id = p_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'member_not_found'; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.staff_remove_member(p_org uuid, p_user uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public.staff_guard();
  IF (SELECT owner_id FROM public.organizations WHERE id = p_org) = p_user THEN RAISE EXCEPTION 'owner_protected'; END IF;
  DELETE FROM public.org_members WHERE org_id = p_org AND user_id = p_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'member_not_found'; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.staff_set_team_member(p_team uuid, p_user uuid, p_team_role text, p_position text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public.staff_guard();
  UPDATE public.team_members SET team_role = p_team_role, position = nullif(btrim(coalesce(p_position, '')), '')
  WHERE team_id = p_team AND user_id = p_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'member_not_found'; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.staff_remove_team_member(p_team uuid, p_user uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public.staff_guard();
  DELETE FROM public.team_members WHERE team_id = p_team AND user_id = p_user;
END;
$$;

CREATE OR REPLACE FUNCTION public.staff_set_org_plan(p_org uuid, p_plan text, p_founder boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public.staff_guard();
  IF NOT EXISTS (SELECT 1 FROM public.plans WHERE id = p_plan) THEN RAISE EXCEPTION 'plan_not_found'; END IF;
  -- Retirer le statut de fondateur d'abord, sinon le déclencheur garde l'offre la plus haute
  UPDATE public.organizations SET founder = coalesce(p_founder, founder) WHERE id = p_org;
  UPDATE public.organizations SET plan_id = p_plan WHERE id = p_org;
END;
$$;

CREATE OR REPLACE FUNCTION public.staff_send_message(p_kind text, p_audience text, p_org uuid, p_team uuid,
                                                     p_title text, p_body text, p_version text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id uuid; v_org uuid := p_org; v_users uuid[];
BEGIN
  PERFORM public.staff_guard();
  IF p_audience = 'team' THEN SELECT org_id INTO v_org FROM public.teams WHERE id = p_team; END IF;
  INSERT INTO public.platform_messages (kind, audience, org_id, team_id, version, title, body, created_by)
  VALUES (coalesce(p_kind, 'message'), p_audience, CASE WHEN p_audience = 'all' THEN NULL ELSE v_org END,
          CASE WHEN p_audience = 'team' THEN p_team END, nullif(btrim(coalesce(p_version, '')), ''),
          btrim(p_title), coalesce(p_body, ''), auth.uid())
  RETURNING id INTO v_id;
  -- Une notification dans la cloche, en plus de la fenêtre affichée à la prochaine connexion
  SELECT array_agg(u.id) INTO v_users FROM auth.users u
  WHERE public.platform_message_for((SELECT pm FROM public.platform_messages pm WHERE pm.id = v_id), u.id);
  PERFORM public.notify(v_users, CASE WHEN p_audience = 'all' THEN NULL ELSE v_org END, 'platform_message',
                        jsonb_build_object('message_id', v_id, 'title', left(btrim(p_title), 120), 'kind', coalesce(p_kind, 'message'), 'version', p_version));
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.staff_messages()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public.staff_guard();
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', m.id, 'kind', m.kind, 'audience', m.audience, 'version', m.version, 'title', m.title, 'body', m.body, 'created_at', m.created_at,
      'org_name', (SELECT o.name FROM public.organizations o WHERE o.id = m.org_id),
      'team_name', (SELECT t.name FROM public.teams t WHERE t.id = m.team_id),
      'reads', (SELECT count(*) FROM public.platform_message_reads r WHERE r.message_id = m.id)
    ) ORDER BY m.created_at DESC) FROM public.platform_messages m), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.staff_delete_message(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public.staff_guard();
  DELETE FROM public.notifications WHERE kind = 'platform_message' AND data ->> 'message_id' = p_id::text;
  DELETE FROM public.platform_messages WHERE id = p_id;
END;
$$;

-- ── 4. Pages publiques ───────────────────────────────────────────
ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS public_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS public_bio     text CHECK (char_length(public_bio) <= 600),
  ADD COLUMN IF NOT EXISTS socials        jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(socials) = 'object' AND pg_column_size(socials) <= 1500);
ALTER TABLE public.teams ADD COLUMN IF NOT EXISTS public_hidden boolean NOT NULL DEFAULT false;
GRANT UPDATE (public_enabled, public_bio, socials) ON public.organizations TO authenticated;
GRANT UPDATE (public_hidden) ON public.teams TO authenticated;

-- Liens sociaux : uniquement des adresses https vers des réseaux connus
CREATE OR REPLACE FUNCTION public.tg_org_socials_check()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE k text; v text;
BEGIN
  FOR k, v IN SELECT key, value #>> '{}' FROM jsonb_each(NEW.socials) LOOP
    IF k NOT IN ('website', 'x', 'twitch', 'youtube', 'discord', 'instagram', 'tiktok', 'liquipedia')
       OR v !~* '^https://[^\s]{4,200}$' THEN
      RAISE EXCEPTION 'invalid_social:%', k USING ERRCODE = '22023';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS org_socials_check ON public.organizations;
CREATE TRIGGER org_socials_check BEFORE INSERT OR UPDATE OF socials ON public.organizations FOR EACH ROW EXECUTE FUNCTION public.tg_org_socials_check();

-- Bilan public d'une équipe (matchs enregistrés)
CREATE OR REPLACE FUNCTION public.public_team_record(p_team uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'played', count(*) FILTER (WHERE m.score_us IS NOT NULL OR m.placement IS NOT NULL),
    'wins', count(*) FILTER (WHERE m.score_us > m.score_them OR m.placement = 1),
    'losses', count(*) FILTER (WHERE m.score_us < m.score_them OR m.placement > 1),
    'form', (SELECT coalesce(jsonb_agg(r ORDER BY played_at DESC), '[]'::jsonb) FROM (
               SELECT CASE WHEN x.score_us > x.score_them OR x.placement = 1 THEN 'W'
                           WHEN x.score_us < x.score_them OR x.placement > 1 THEN 'L' ELSE 'D' END AS r, x.played_at
               FROM public.matches x WHERE x.team_id = p_team AND (x.score_us IS NOT NULL OR x.placement IS NOT NULL)
               ORDER BY x.played_at DESC LIMIT 5) f))
  FROM public.matches m WHERE m.team_id = p_team
$$;

CREATE OR REPLACE FUNCTION public.public_org(p_slug text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'name', o.name, 'slug', o.slug, 'tag', o.tag, 'logo_url', o.logo_url, 'accent_color', o.accent_color,
    'description', o.description, 'bio', o.public_bio, 'socials', o.socials, 'created_at', o.created_at,
    'members', (SELECT count(*) FROM public.org_members m WHERE m.org_id = o.id),
    'teams', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                'id', t.id, 'name', t.name, 'tag', t.tag, 'logo_url', t.logo_url, 'color', t.color, 'description', t.description,
                'game', jsonb_build_object('slug', g.slug, 'name', g.name, 'short_name', g.short_name, 'color', g.color),
                'players', (SELECT count(*) FROM public.team_members tm WHERE tm.team_id = t.id AND tm.team_role IN ('player', 'substitute')),
                'record', public.public_team_record(t.id)
              ) ORDER BY g.sort, t.sort, t.name), '[]'::jsonb)
              FROM public.teams t JOIN public.games g ON g.id = t.game_id
              WHERE t.org_id = o.id AND t.archived_at IS NULL AND NOT t.public_hidden)
  )
  FROM public.organizations o WHERE o.slug = lower(p_slug) AND o.public_enabled
$$;

CREATE OR REPLACE FUNCTION public.public_team(p_slug text, p_team uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'org', jsonb_build_object('name', o.name, 'slug', o.slug, 'tag', o.tag, 'logo_url', o.logo_url, 'accent_color', o.accent_color),
    'team', jsonb_build_object('id', t.id, 'name', t.name, 'tag', t.tag, 'logo_url', t.logo_url, 'color', t.color, 'description', t.description,
                               'game', jsonb_build_object('slug', g.slug, 'name', g.name, 'short_name', g.short_name, 'color', g.color)),
    'roster', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                 'name', coalesce(nullif(tm.ign, ''), nullif(p.display_name, ''), '—'), 'avatar_url', p.avatar_url,
                 'team_role', tm.team_role, 'position', tm.position, 'joined_at', tm.joined_at
               ) ORDER BY CASE tm.team_role WHEN 'player' THEN 0 WHEN 'substitute' THEN 1 WHEN 'coach' THEN 2 WHEN 'analyst' THEN 3 ELSE 4 END,
                          tm.position, tm.joined_at), '[]'::jsonb)
               FROM public.team_members tm LEFT JOIN public.profiles p ON p.id = tm.user_id WHERE tm.team_id = t.id),
    'record', public.public_team_record(t.id),
    'maps', (SELECT coalesce(jsonb_agg(jsonb_build_object('map', s.map, 'played', s.n, 'wins', s.w) ORDER BY s.n DESC), '[]'::jsonb) FROM (
               SELECT m.map, count(*) n, count(*) FILTER (WHERE m.score_us > m.score_them OR m.placement = 1) w
               FROM public.matches m WHERE m.team_id = t.id AND m.map IS NOT NULL AND (m.score_us IS NOT NULL OR m.placement IS NOT NULL)
               GROUP BY m.map ORDER BY count(*) DESC LIMIT 8) s),
    'matches', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                  'played_at', m.played_at, 'opponent', m.opponent, 'kind', m.kind, 'competition', m.competition, 'map', m.map,
                  'score_us', m.score_us, 'score_them', m.score_them, 'placement', m.placement
                ) ORDER BY m.played_at DESC), '[]'::jsonb)
                FROM (SELECT * FROM public.matches WHERE team_id = t.id ORDER BY played_at DESC LIMIT 12) m),
    'upcoming', (SELECT coalesce(jsonb_agg(jsonb_build_object('title', e.title, 'starts_at', e.starts_at, 'category', c.name) ORDER BY e.starts_at), '[]'::jsonb)
                 FROM (SELECT e.* FROM public.events e JOIN public.event_teams et ON et.event_id = e.id
                       JOIN public.event_categories c2 ON c2.id = e.category_id
                       WHERE et.team_id = t.id AND e.status = 'scheduled' AND e.starts_at > now()
                         AND c2.name ~* '(match|official|tournoi|tournament)' ORDER BY e.starts_at LIMIT 5) e
                 JOIN public.event_categories c ON c.id = e.category_id)
  )
  FROM public.teams t JOIN public.organizations o ON o.id = t.org_id JOIN public.games g ON g.id = t.game_id
  WHERE o.slug = lower(p_slug) AND o.public_enabled AND t.id = p_team AND t.archived_at IS NULL AND NOT t.public_hidden
$$;

-- ── 5. Rappel de saisie du résultat ──────────────────────────────
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS result_prompted_at timestamptz;

-- Appelée toutes les 5 minutes (pg_cron) : scrims et matchs terminés sans résultat → notification au staff de l'équipe
CREATE OR REPLACE FUNCTION public.results_due_notify()
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r record; v_users uuid[]; n int := 0;
BEGIN
  FOR r IN
    SELECT e.id, e.org_id, e.title, e.starts_at, e.ends_at, et.team_id, t.name AS team_name, o.slug
    FROM public.events e
    JOIN public.event_teams et ON et.event_id = e.id
    JOIN public.teams t ON t.id = et.team_id AND t.archived_at IS NULL
    JOIN public.organizations o ON o.id = e.org_id
    JOIN public.event_categories c ON c.id = e.category_id
    WHERE e.status <> 'cancelled' AND e.result_prompted_at IS NULL
      AND e.ends_at <= now() AND e.ends_at > now() - interval '3 days'
      AND c.name ~* '^(scrim|match|official|tournoi|tournament)'
      AND NOT EXISTS (SELECT 1 FROM public.matches m WHERE m.event_id = e.id AND m.team_id = et.team_id)
  LOOP
    -- Le staff de l'équipe (coach, analyste, manager) et la direction de la structure
    SELECT array_agg(DISTINCT u) INTO v_users FROM (
      SELECT tm.user_id AS u FROM public.team_members tm
      WHERE tm.team_id = r.team_id AND tm.team_role IN ('coach', 'analyst', 'manager', 'staff')
      UNION
      SELECT m.user_id FROM public.org_members m JOIN public.org_roles ro ON ro.id = m.role_id
      WHERE m.org_id = r.org_id AND (ro.system_key IN ('owner', 'admin') OR 'matches.manage' = ANY (ro.permissions))
    ) x;
    PERFORM public.notify(v_users, r.org_id, 'result_due', jsonb_build_object(
      'event_id', r.id, 'team_id', r.team_id, 'team_name', r.team_name, 'title', r.title, 'org_slug', r.slug,
      'starts_at', r.starts_at, 'ends_at', r.ends_at));
    n := n + 1;
  END LOOP;
  UPDATE public.events e SET result_prompted_at = now()
  WHERE e.result_prompted_at IS NULL AND e.status <> 'cancelled' AND e.ends_at <= now() AND e.ends_at > now() - interval '3 days'
    AND EXISTS (SELECT 1 FROM public.event_categories c WHERE c.id = e.category_id AND c.name ~* '^(scrim|match|official|tournoi|tournament)');
  RETURN n;
END;
$$;

-- Planification toutes les 5 minutes, quand pg_cron est disponible (Supabase)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'etm-results-due';
    PERFORM cron.schedule('etm-results-due', '*/5 * * * *', 'select public.results_due_notify()');
  END IF;
END $$;

-- ── 6. Analyse d'équipe League of Legends ────────────────────────
-- Moyennes par partie à partir des tableaux de scores importés (côté « us ») :
-- économie (or et CS par minute, première tourelle), agression (dégâts par minute, K/D/A), vision,
-- et répartition par poste (part de l'or, des dégâts, participation aux kills, balises de contrôle achetées).
CREATE OR REPLACE FUNCTION public.team_lol_analysis(p_team uuid, p_since timestamptz DEFAULT '2000-01-01')
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH games AS (
    SELECT m.id, m.duration, m.score_us, m.score_them, m.details
    FROM public.matches m
    WHERE m.team_id = p_team AND m.played_at >= p_since AND public.can_access_team(p_team)
      AND EXISTS (SELECT 1 FROM public.match_players mp WHERE mp.match_id = m.id AND mp.side = 'us' AND mp.stats ? 'gold')
  ), players AS (
    SELECT mp.match_id, mp.kills, mp.deaths, mp.assists, mp.stats,
           CASE lower(coalesce(mp.stats ->> 'role', ''))
             WHEN 'top' THEN 'top' WHEN 'jungle' THEN 'jungle' WHEN 'middle' THEN 'mid' WHEN 'mid' THEN 'mid'
             WHEN 'bottom' THEN 'adc' WHEN 'adc' THEN 'adc' WHEN 'utility' THEN 'support' WHEN 'support' THEN 'support'
           END AS role
    FROM public.match_players mp JOIN games g ON g.id = mp.match_id WHERE mp.side = 'us'
  ), team AS (
    SELECT g.id, greatest(coalesce(g.duration, 0), 60) / 60.0 AS mins, g.score_us, g.score_them, g.details,
           sum(coalesce((p.stats ->> 'gold')::numeric, 0)) AS gold, sum(coalesce((p.stats ->> 'cs')::numeric, 0)) AS cs,
           sum(coalesce((p.stats ->> 'dmg')::numeric, 0)) AS dmg, sum(coalesce((p.stats ->> 'vision')::numeric, 0)) AS vision,
           sum(coalesce(p.kills, 0)) AS k, sum(coalesce(p.deaths, 0)) AS d, sum(coalesce(p.assists, 0)) AS a
    FROM games g JOIN players p ON p.match_id = g.id GROUP BY g.id, g.duration, g.score_us, g.score_them, g.details
  ), shares AS (
    SELECT p.role,
           avg(coalesce((p.stats ->> 'gold')::numeric, 0) / nullif(t.gold, 0) * 100) AS gold_pct,
           avg(coalesce((p.stats ->> 'dmg')::numeric, 0) / nullif(t.dmg, 0) * 100) AS dmg_pct,
           avg((coalesce(p.kills, 0) + coalesce(p.assists, 0))::numeric / nullif(t.k, 0) * 100) AS kp_pct,
           avg((p.stats ->> 'pinks')::numeric) AS pinks
    FROM players p JOIN team t ON t.id = p.match_id WHERE p.role IS NOT NULL GROUP BY p.role
  )
  SELECT jsonb_build_object(
    'games', (SELECT count(*) FROM team),
    'wins', (SELECT count(*) FROM team WHERE score_us > score_them),
    'losses', (SELECT count(*) FROM team WHERE score_us < score_them),
    'avg_minutes', (SELECT round(avg(mins), 1) FROM team),
    'gold_per_min', (SELECT round(avg(gold / mins)) FROM team),
    'cs_per_min', (SELECT round(avg(cs / mins), 1) FROM team),
    'first_tower_pct', (SELECT round(100.0 * count(*) FILTER (WHERE details ->> 'first_tower' = 'us') / nullif(count(*) FILTER (WHERE details ? 'first_tower'), 0)) FROM team),
    'dmg_per_min', (SELECT round(avg(dmg / mins)) FROM team),
    'kills', (SELECT round(avg(k), 1) FROM team), 'deaths', (SELECT round(avg(d), 1) FROM team), 'assists', (SELECT round(avg(a), 1) FROM team),
    'vision', (SELECT round(avg(vision)) FROM team), 'vision_per_min', (SELECT round(avg(vision / mins), 1) FROM team),
    'roles', (SELECT coalesce(jsonb_object_agg(role, jsonb_build_object(
                'gold_pct', round(gold_pct, 1), 'dmg_pct', round(dmg_pct, 1), 'kp_pct', round(kp_pct, 1), 'pinks', round(pinks, 1))), '{}'::jsonb) FROM shares)
  )
$$;


-- ── 7. Import relié au scrim planifié ────────────────────────────
-- Une partie importée depuis le rappel « rentrez le résultat » est rattachée à l'événement du planning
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
  IF nullif(p_match ->> 'event_id', '') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.events e JOIN public.event_teams et ON et.event_id = e.id
       WHERE e.id = (p_match ->> 'event_id')::uuid AND e.org_id = v_org AND et.team_id = p_team) THEN
    RAISE EXCEPTION 'bad_event';
  END IF;
  INSERT INTO public.matches (org_id, team_id, opponent, kind, played_at, competition, map, side, score_us, score_them, placement, kills,
                              composition_id, vod_url, notes, source, ext_id, duration, details, event_id, created_by)
  VALUES (v_org, p_team, left(coalesce(nullif(btrim(p_match ->> 'opponent'), ''), '?'), 60), coalesce(p_match ->> 'kind', 'scrim'),
          coalesce((p_match ->> 'played_at')::timestamptz, now()), nullif(left(p_match ->> 'competition', 60), ''), nullif(left(p_match ->> 'map', 40), ''),
          nullif(p_match ->> 'side', ''), (p_match ->> 'score_us')::int, (p_match ->> 'score_them')::int, (p_match ->> 'placement')::int, (p_match ->> 'kills')::int,
          nullif(p_match ->> 'composition_id', '')::uuid, nullif(p_match ->> 'vod_url', ''), nullif(left(p_match ->> 'notes', 4000), ''),
          coalesce(p_match ->> 'source', 'manual'), nullif(p_match ->> 'ext_id', ''), (p_match ->> 'duration')::int, coalesce(p_match -> 'details', '{}'::jsonb),
          nullif(p_match ->> 'event_id', '')::uuid, auth.uid())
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

-- Un résultat saisi à la main ne peut être rattaché qu'à un événement de la même équipe
CREATE OR REPLACE FUNCTION public.tg_match_event_check()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.event_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.events e JOIN public.event_teams et ON et.event_id = e.id
       WHERE e.id = NEW.event_id AND e.org_id = NEW.org_id AND et.team_id = NEW.team_id) THEN
    RAISE EXCEPTION 'bad_event' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS match_event_check ON public.matches;
CREATE TRIGGER match_event_check BEFORE INSERT OR UPDATE OF event_id ON public.matches FOR EACH ROW EXECUTE FUNCTION public.tg_match_event_check();
REVOKE ALL ON FUNCTION public.tg_match_event_check() FROM PUBLIC, anon, authenticated;

-- ── Droits ───────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.platform_message_for(public.platform_messages, uuid), public.staff_guard(),
  public.results_due_notify(), public.tg_org_founder(), public.tg_org_founder_keep(), public.tg_org_socials_check(),
  public.public_team_record(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.results_due_notify() TO service_role;
REVOKE ALL ON FUNCTION public.my_platform_messages(), public.dismiss_platform_messages(uuid[]), public.get_platform_message(uuid),
  public.staff_platform_overview(), public.staff_orgs(), public.staff_org_detail(uuid), public.staff_set_member_role(uuid, uuid, uuid),
  public.staff_remove_member(uuid, uuid), public.staff_set_team_member(uuid, uuid, text, text), public.staff_remove_team_member(uuid, uuid),
  public.staff_set_org_plan(uuid, text, boolean), public.staff_send_message(text, text, uuid, uuid, text, text, text),
  public.staff_messages(), public.staff_delete_message(uuid), public.team_lol_analysis(uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_platform_messages(), public.dismiss_platform_messages(uuid[]), public.get_platform_message(uuid),
  public.staff_platform_overview(), public.staff_orgs(), public.staff_org_detail(uuid), public.staff_set_member_role(uuid, uuid, uuid),
  public.staff_remove_member(uuid, uuid), public.staff_set_team_member(uuid, uuid, text, text), public.staff_remove_team_member(uuid, uuid),
  public.staff_set_org_plan(uuid, text, boolean), public.staff_send_message(text, text, uuid, uuid, text, text, text),
  public.staff_messages(), public.staff_delete_message(uuid), public.team_lol_analysis(uuid, timestamptz) TO authenticated;
REVOKE ALL ON FUNCTION public.public_org(text), public.public_team(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.public_org(text), public.public_team(text, uuid) TO anon, authenticated;
GRANT ALL ON public.platform_messages, public.platform_message_reads TO service_role;
