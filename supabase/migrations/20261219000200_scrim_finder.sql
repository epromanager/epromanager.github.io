-- ════════════════════════════════════════════════════════════════
-- Recherche de scrims (sur le modèle de Gankster / curry.gg)
--  • Une équipe publie un créneau : jour et heure, format, serveur, son niveau, le niveau d'adversaire recherché
--  • Les équipes du même jeu parcourent les créneaux jour par jour, filtrés par niveau, et voient l'effectif
--    (pseudos, postes, rangs lus sur les comptes de jeu) avant d'envoyer une demande
--  • L'équipe qui a publié accepte, refuse, ou discute avec l'autre équipe (messages)
--  • Demande acceptée : le scrim s'ajoute au planning des deux équipes (joueurs convoqués), les autres
--    demandes sur ce créneau sont refusées et celles du demandeur au même moment sont retirées
-- Le niveau est un indice dans la liste des rangs du jeu (js/core/game.js → SCRIM_RANKS).
-- ════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.scrim_posts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  team_id     uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  game_id     uuid NOT NULL REFERENCES public.games(id),
  starts_at   timestamptz NOT NULL,
  ends_at     timestamptz NOT NULL,
  format      text NOT NULL DEFAULT '' CHECK (char_length(format) <= 40),
  region      text NOT NULL DEFAULT 'euw' CHECK (region ~ '^[a-z]{2,6}$'),
  rank        smallint CHECK (rank BETWEEN 0 AND 40),
  rank_min    smallint CHECK (rank_min BETWEEN 0 AND 40),
  rank_max    smallint CHECK (rank_max BETWEEN 0 AND 40),
  note        text CHECK (char_length(note) <= 300),
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'matched', 'cancelled')),
  created_by  uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at AND ends_at <= starts_at + interval '12 hours')
);
CREATE INDEX IF NOT EXISTS scrim_posts_board ON public.scrim_posts (game_id, status, starts_at);

CREATE TABLE IF NOT EXISTS public.scrim_requests (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id      uuid NOT NULL REFERENCES public.scrim_posts(id) ON DELETE CASCADE,
  org_id       uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  team_id      uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'withdrawn')),
  message      text CHECK (char_length(message) <= 500),
  created_by   uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  responded_at timestamptz,
  UNIQUE (post_id, team_id)
);
CREATE INDEX IF NOT EXISTS scrim_requests_team ON public.scrim_requests (team_id, status);

CREATE TABLE IF NOT EXISTS public.scrim_messages (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id  uuid NOT NULL REFERENCES public.scrim_requests(id) ON DELETE CASCADE,
  team_id     uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  user_id     uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  body        text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 1000),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS scrim_messages_req ON public.scrim_messages (request_id, created_at);

ALTER TABLE public.scrim_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scrim_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scrim_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.scrim_posts, public.scrim_requests, public.scrim_messages FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.scrim_posts, public.scrim_requests, public.scrim_messages TO service_role;

-- Peut agir au nom de l'équipe : gérer ses événements ou ses matchs
CREATE OR REPLACE FUNCTION public.scrim_can(p_team uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.teams t WHERE t.id = p_team AND t.archived_at IS NULL
                 AND (public.has_perm(t.org_id, 'events.manage', t.id) OR public.has_perm(t.org_id, 'matches.manage', t.id)))
$$;

-- Fiche d'une équipe telle que les autres équipes la voient (aucune donnée privée)
CREATE OR REPLACE FUNCTION public.scrim_team_card(p_team uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'id', t.id, 'name', t.name, 'tag', t.tag, 'logo_url', t.logo_url, 'color', t.color,
    'org', jsonb_build_object('name', o.name, 'slug', o.slug, 'logo_url', o.logo_url, 'tag', o.tag, 'public', o.public_enabled),
    'record', public.public_team_record(t.id),
    'roster', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                 'name', coalesce(nullif(tm.ign, ''), nullif(p.display_name, ''), '—'), 'avatar_url', p.avatar_url,
                 'team_role', tm.team_role, 'position', tm.position,
                 'account', CASE WHEN jsonb_typeof(p.game_accounts -> g.slug) = 'object' THEN p.game_accounts -> g.slug ->> 'id' ELSE p.game_accounts ->> g.slug END,
                 -- Rang lu sur le compte (LoL, Valorant, CS2…) sinon rang indiqué à la main dans le profil (R6, RL…)
                 'rank_synced', (SELECT s.rank FROM public.account_stats s WHERE s.user_id = tm.user_id AND s.game_id = t.game_id AND s.status = 'ok'),
                 'rank_manual', CASE WHEN jsonb_typeof(p.game_accounts -> g.slug) = 'object' THEN p.game_accounts -> g.slug ->> 'rank' END
               ) ORDER BY CASE tm.team_role WHEN 'player' THEN 0 WHEN 'substitute' THEN 1 ELSE 2 END, tm.position, tm.joined_at), '[]'::jsonb)
               FROM public.team_members tm LEFT JOIN public.profiles p ON p.id = tm.user_id
               WHERE tm.team_id = t.id AND tm.team_role IN ('player', 'substitute', 'coach'))
  )
  FROM public.teams t JOIN public.organizations o ON o.id = t.org_id JOIN public.games g ON g.id = t.game_id
  WHERE t.id = p_team
$$;

-- Tableau des créneaux d'un jeu sur une période, filtré par niveau
CREATE OR REPLACE FUNCTION public.scrim_board(p_team uuid, p_from timestamptz, p_to timestamptz,
                                              p_rank_min int DEFAULT NULL, p_rank_max int DEFAULT NULL, p_region text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_game uuid;
BEGIN
  IF NOT public.can_access_team(p_team) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  SELECT game_id INTO v_game FROM public.teams WHERE id = p_team;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', sp.id, 'starts_at', sp.starts_at, 'ends_at', sp.ends_at, 'format', sp.format, 'region', sp.region,
      'rank', sp.rank, 'rank_min', sp.rank_min, 'rank_max', sp.rank_max, 'note', sp.note, 'status', sp.status,
      'mine', sp.team_id = p_team,
      'requests', CASE WHEN sp.team_id = p_team THEN (SELECT count(*) FROM public.scrim_requests r WHERE r.post_id = sp.id AND r.status = 'pending') END,
      'my_request', (SELECT jsonb_build_object('id', r.id, 'status', r.status) FROM public.scrim_requests r WHERE r.post_id = sp.id AND r.team_id = p_team),
      'team', public.scrim_team_card(sp.team_id)
    ) ORDER BY sp.starts_at)
    FROM public.scrim_posts sp
    WHERE sp.game_id = v_game AND sp.status = 'open' AND sp.ends_at > now()
      AND sp.starts_at >= p_from AND sp.starts_at < p_to
      AND (p_rank_min IS NULL OR sp.rank IS NULL OR sp.rank >= p_rank_min)
      AND (p_rank_max IS NULL OR sp.rank IS NULL OR sp.rank <= p_rank_max)
      AND (p_region IS NULL OR sp.region = p_region)), '[]'::jsonb);
END;
$$;

-- Nombre de créneaux ouverts par jour (bandeau des jours)
CREATE OR REPLACE FUNCTION public.scrim_board_days(p_team uuid, p_from timestamptz, p_days int, p_tz text DEFAULT 'Europe/Paris')
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_game uuid;
BEGIN
  IF NOT public.can_access_team(p_team) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  SELECT game_id INTO v_game FROM public.teams WHERE id = p_team;
  RETURN coalesce((SELECT jsonb_object_agg(d, n) FROM (
    SELECT to_char(sp.starts_at AT TIME ZONE coalesce(nullif(p_tz, ''), 'UTC'), 'YYYY-MM-DD') d, count(*) n
    FROM public.scrim_posts sp
    WHERE sp.game_id = v_game AND sp.status = 'open' AND sp.ends_at > now()
      AND sp.starts_at >= p_from AND sp.starts_at < p_from + make_interval(days => least(greatest(p_days, 1), 31))
    GROUP BY 1) x), '{}'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.scrim_post_save(p_team uuid, p jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id uuid := nullif(p ->> 'id', '')::uuid; v_team public.teams; v_start timestamptz; v_end timestamptz;
BEGIN
  IF NOT public.scrim_can(p_team) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_team FROM public.teams WHERE id = p_team;
  IF EXISTS (SELECT 1 FROM public.games g WHERE g.id = v_team.game_id AND g.slug = 'apex-legends') THEN RAISE EXCEPTION 'unsupported_game'; END IF;
  v_start := (p ->> 'starts_at')::timestamptz; v_end := (p ->> 'ends_at')::timestamptz;
  IF v_start < now() - interval '1 hour' OR v_start > now() + interval '60 days' THEN RAISE EXCEPTION 'bad_date'; END IF;
  -- Une équipe ne garde pas plus de 30 créneaux ouverts
  IF v_id IS NULL AND (SELECT count(*) FROM public.scrim_posts WHERE team_id = p_team AND status = 'open' AND ends_at > now()) >= 30 THEN
    RAISE EXCEPTION 'too_many_posts';
  END IF;
  IF v_id IS NULL THEN
    INSERT INTO public.scrim_posts (org_id, team_id, game_id, starts_at, ends_at, format, region, rank, rank_min, rank_max, note, created_by)
    VALUES (v_team.org_id, p_team, v_team.game_id, v_start, v_end, left(btrim(coalesce(p ->> 'format', '')), 40), coalesce(nullif(p ->> 'region', ''), 'euw'),
            (p ->> 'rank')::smallint, (p ->> 'rank_min')::smallint, (p ->> 'rank_max')::smallint, nullif(left(btrim(coalesce(p ->> 'note', '')), 300), ''), auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.scrim_posts SET starts_at = v_start, ends_at = v_end, format = left(btrim(coalesce(p ->> 'format', '')), 40),
      region = coalesce(nullif(p ->> 'region', ''), 'euw'), rank = (p ->> 'rank')::smallint, rank_min = (p ->> 'rank_min')::smallint,
      rank_max = (p ->> 'rank_max')::smallint, note = nullif(left(btrim(coalesce(p ->> 'note', '')), 300), '')
    WHERE id = v_id AND team_id = p_team AND status = 'open';
    IF NOT FOUND THEN RAISE EXCEPTION 'post_not_found'; END IF;
  END IF;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.scrim_post_cancel(p_post uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_team uuid; v_users uuid[];
BEGIN
  SELECT team_id INTO v_team FROM public.scrim_posts WHERE id = p_post AND status = 'open';
  IF v_team IS NULL OR NOT public.scrim_can(v_team) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  UPDATE public.scrim_posts SET status = 'cancelled' WHERE id = p_post;
  UPDATE public.scrim_requests SET status = 'declined', responded_at = now() WHERE post_id = p_post AND status = 'pending';
END;
$$;

-- Destinataires des notifications d'une équipe : son staff et ceux qui gèrent ses événements
CREATE OR REPLACE FUNCTION public.scrim_staff(p_team uuid)
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT u), '{}') FROM (
    SELECT tm.user_id u FROM public.team_members tm WHERE tm.team_id = p_team AND tm.team_role IN ('coach', 'analyst', 'manager', 'staff')
    UNION
    SELECT m.user_id FROM public.org_members m JOIN public.org_roles r ON r.id = m.role_id JOIN public.teams t ON t.org_id = m.org_id
    WHERE t.id = p_team AND (r.system_key IN ('owner', 'admin') OR 'events.manage' = ANY (r.permissions))
  ) x
$$;

CREATE OR REPLACE FUNCTION public.scrim_notif(p_request uuid, p_for_team uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('request_id', r.id, 'post_id', sp.id, 'starts_at', sp.starts_at, 'org_slug', o.slug, 'team_id', p_for_team,
    'other', CASE WHEN p_for_team = sp.team_id THEN rt.name ELSE pt.name END,
    'other_org', CASE WHEN p_for_team = sp.team_id THEN ro.name ELSE po.name END)
  FROM public.scrim_requests r JOIN public.scrim_posts sp ON sp.id = r.post_id
  JOIN public.teams pt ON pt.id = sp.team_id JOIN public.organizations po ON po.id = pt.org_id
  JOIN public.teams rt ON rt.id = r.team_id JOIN public.organizations ro ON ro.id = rt.org_id
  JOIN public.teams me ON me.id = p_for_team JOIN public.organizations o ON o.id = me.org_id
  WHERE r.id = p_request
$$;

CREATE OR REPLACE FUNCTION public.scrim_request_send(p_post uuid, p_team uuid, p_message text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_post public.scrim_posts; v_team public.teams; v_id uuid;
BEGIN
  IF NOT public.scrim_can(p_team) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_post FROM public.scrim_posts WHERE id = p_post;
  SELECT * INTO v_team FROM public.teams WHERE id = p_team;
  IF v_post.id IS NULL OR v_post.status <> 'open' OR v_post.ends_at <= now() THEN RAISE EXCEPTION 'post_closed'; END IF;
  IF v_post.team_id = p_team THEN RAISE EXCEPTION 'own_post'; END IF;
  IF v_post.game_id <> v_team.game_id THEN RAISE EXCEPTION 'other_game'; END IF;
  INSERT INTO public.scrim_requests (post_id, org_id, team_id, message, created_by)
  VALUES (p_post, v_team.org_id, p_team, nullif(left(btrim(coalesce(p_message, '')), 500), ''), auth.uid())
  ON CONFLICT (post_id, team_id) DO UPDATE SET status = 'pending', message = EXCLUDED.message, created_at = now(), responded_at = NULL
    WHERE public.scrim_requests.status IN ('withdrawn', 'declined')
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN RAISE EXCEPTION 'already_requested'; END IF;
  IF nullif(btrim(coalesce(p_message, '')), '') IS NOT NULL THEN
    INSERT INTO public.scrim_messages (request_id, team_id, user_id, body) VALUES (v_id, p_team, auth.uid(), left(btrim(p_message), 1000));
  END IF;
  PERFORM public.notify(public.scrim_staff(v_post.team_id), v_post.org_id, 'scrim_request', public.scrim_notif(v_id, v_post.team_id));
  RETURN v_id;
END;
$$;

-- Ajoute le scrim au planning d'une équipe et convoque ses membres
CREATE OR REPLACE FUNCTION public.scrim_make_event(p_team uuid, p_title text, p_start timestamptz, p_end timestamptz, p_note text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid; v_id uuid;
BEGIN
  SELECT org_id INTO v_org FROM public.teams WHERE id = p_team;
  INSERT INTO public.events (org_id, category_id, title, starts_at, ends_at, description, created_by)
  VALUES (v_org, (SELECT id FROM public.event_categories WHERE org_id = v_org AND name ~* '^scrim' ORDER BY sort LIMIT 1),
          left(p_title, 120), p_start, p_end, p_note, auth.uid())
  RETURNING id INTO v_id;
  INSERT INTO public.event_teams (event_id, team_id) VALUES (v_id, p_team);
  INSERT INTO public.event_participants (event_id, user_id) SELECT v_id, user_id FROM public.team_members WHERE team_id = p_team ON CONFLICT DO NOTHING;
  PERFORM public.log_activity(v_org, 'events.insert', v_id, left(p_title, 120), '{"source":"scrim_finder"}', p_team);
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.scrim_request_respond(p_request uuid, p_accept boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_req public.scrim_requests; v_post public.scrim_posts; v_pt public.teams; v_rt public.teams; r record;
BEGIN
  SELECT * INTO v_req FROM public.scrim_requests WHERE id = p_request;
  SELECT * INTO v_post FROM public.scrim_posts WHERE id = v_req.post_id;
  IF v_req.id IS NULL OR NOT public.scrim_can(v_post.team_id) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF v_req.status <> 'pending' THEN RAISE EXCEPTION 'not_pending'; END IF;
  IF NOT p_accept THEN
    UPDATE public.scrim_requests SET status = 'declined', responded_at = now() WHERE id = p_request;
    PERFORM public.notify(public.scrim_staff(v_req.team_id), v_req.org_id, 'scrim_declined', public.scrim_notif(p_request, v_req.team_id));
    RETURN;
  END IF;
  IF v_post.status <> 'open' THEN RAISE EXCEPTION 'post_closed'; END IF;
  SELECT * INTO v_pt FROM public.teams WHERE id = v_post.team_id;
  SELECT * INTO v_rt FROM public.teams WHERE id = v_req.team_id;
  UPDATE public.scrim_requests SET status = 'accepted', responded_at = now() WHERE id = p_request;
  UPDATE public.scrim_posts SET status = 'matched' WHERE id = v_post.id;
  -- Les autres demandes sur ce créneau sont refusées
  FOR r IN SELECT id, team_id, org_id FROM public.scrim_requests WHERE post_id = v_post.id AND status = 'pending' LOOP
    UPDATE public.scrim_requests SET status = 'declined', responded_at = now() WHERE id = r.id;
    PERFORM public.notify(public.scrim_staff(r.team_id), r.org_id, 'scrim_declined', public.scrim_notif(r.id, r.team_id));
  END LOOP;
  -- Le demandeur retire ses autres demandes au même moment (évite les doubles réservations)
  UPDATE public.scrim_requests q SET status = 'withdrawn', responded_at = now()
  FROM public.scrim_posts sp
  WHERE q.post_id = sp.id AND q.team_id = v_req.team_id AND q.status = 'pending' AND q.id <> p_request
    AND sp.starts_at < v_post.ends_at AND sp.ends_at > v_post.starts_at;
  PERFORM public.scrim_make_event(v_pt.id, 'Scrim vs ' || v_rt.name, v_post.starts_at, v_post.ends_at, nullif(concat_ws(' · ', nullif(v_post.format, ''), v_post.note), ''));
  PERFORM public.scrim_make_event(v_rt.id, 'Scrim vs ' || v_pt.name, v_post.starts_at, v_post.ends_at, nullif(concat_ws(' · ', nullif(v_post.format, ''), v_post.note), ''));
  PERFORM public.notify(public.scrim_staff(v_req.team_id), v_req.org_id, 'scrim_accepted', public.scrim_notif(p_request, v_req.team_id));
END;
$$;

CREATE OR REPLACE FUNCTION public.scrim_request_withdraw(p_request uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_team uuid;
BEGIN
  SELECT team_id INTO v_team FROM public.scrim_requests WHERE id = p_request AND status = 'pending';
  IF v_team IS NULL OR NOT public.scrim_can(v_team) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  UPDATE public.scrim_requests SET status = 'withdrawn', responded_at = now() WHERE id = p_request;
END;
$$;

-- De quel côté de la demande l'utilisateur peut parler (équipe qui publie ou équipe qui demande)
CREATE OR REPLACE FUNCTION public.scrim_side(p_request uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN public.scrim_can(sp.team_id) THEN sp.team_id WHEN public.scrim_can(r.team_id) THEN r.team_id END
  FROM public.scrim_requests r JOIN public.scrim_posts sp ON sp.id = r.post_id WHERE r.id = p_request
$$;

CREATE OR REPLACE FUNCTION public.scrim_message_send(p_request uuid, p_body text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_me uuid := public.scrim_side(p_request); v_other uuid; v_org uuid;
BEGIN
  IF v_me IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF (SELECT count(*) FROM public.scrim_messages WHERE user_id = auth.uid() AND created_at > now() - interval '1 minute') >= 15 THEN RAISE EXCEPTION 'rate_limited'; END IF;
  INSERT INTO public.scrim_messages (request_id, team_id, user_id, body) VALUES (p_request, v_me, auth.uid(), left(btrim(p_body), 1000));
  SELECT CASE WHEN sp.team_id = v_me THEN r.team_id ELSE sp.team_id END INTO v_other
  FROM public.scrim_requests r JOIN public.scrim_posts sp ON sp.id = r.post_id WHERE r.id = p_request;
  SELECT org_id INTO v_org FROM public.teams WHERE id = v_other;
  PERFORM public.notify(public.scrim_staff(v_other), v_org, 'scrim_message', public.scrim_notif(p_request, v_other));
END;
$$;

CREATE OR REPLACE FUNCTION public.scrim_thread(p_request uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF public.scrim_side(p_request) IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT jsonb_build_object(
    'request', jsonb_build_object('id', r.id, 'status', r.status, 'created_at', r.created_at, 'mine', public.scrim_side(p_request) = r.team_id),
    'post', jsonb_build_object('id', sp.id, 'starts_at', sp.starts_at, 'ends_at', sp.ends_at, 'format', sp.format, 'region', sp.region,
                               'rank', sp.rank, 'note', sp.note, 'status', sp.status),
    'host', public.scrim_team_card(sp.team_id), 'guest', public.scrim_team_card(r.team_id),
    'messages', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'team_id', m.team_id, 'body', m.body, 'created_at', m.created_at,
                   'author', coalesce(p.display_name, '—'), 'mine', m.team_id = public.scrim_side(p_request)) ORDER BY m.created_at), '[]'::jsonb)
                 FROM public.scrim_messages m LEFT JOIN public.profiles p ON p.id = m.user_id WHERE m.request_id = r.id),
    'host_team_id', sp.team_id, 'guest_team_id', r.team_id)
  FROM public.scrim_requests r JOIN public.scrim_posts sp ON sp.id = r.post_id WHERE r.id = p_request);
END;
$$;

-- Mes créneaux (avec les demandes reçues) et mes demandes envoyées
CREATE OR REPLACE FUNCTION public.scrim_inbox(p_team uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT public.can_access_team(p_team) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'posts', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', sp.id, 'starts_at', sp.starts_at, 'ends_at', sp.ends_at, 'format', sp.format, 'region', sp.region, 'rank', sp.rank,
        'rank_min', sp.rank_min, 'rank_max', sp.rank_max, 'note', sp.note, 'status', sp.status,
        'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'status', r.status, 'message', r.message, 'created_at', r.created_at,
                       'messages', (SELECT count(*) FROM public.scrim_messages m WHERE m.request_id = r.id),
                       'team', public.scrim_team_card(r.team_id)) ORDER BY r.status = 'pending' DESC, r.created_at), '[]'::jsonb)
                     FROM public.scrim_requests r WHERE r.post_id = sp.id AND r.status IN ('pending', 'accepted'))
      ) ORDER BY sp.starts_at), '[]'::jsonb)
      FROM public.scrim_posts sp WHERE sp.team_id = p_team AND sp.status IN ('open', 'matched') AND sp.ends_at > now() - interval '1 day'),
    'sent', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id, 'status', r.status, 'created_at', r.created_at,
        'messages', (SELECT count(*) FROM public.scrim_messages m WHERE m.request_id = r.id),
        'post', jsonb_build_object('id', sp.id, 'starts_at', sp.starts_at, 'ends_at', sp.ends_at, 'format', sp.format, 'region', sp.region, 'rank', sp.rank),
        'team', public.scrim_team_card(sp.team_id)) ORDER BY sp.starts_at), '[]'::jsonb)
      FROM public.scrim_requests r JOIN public.scrim_posts sp ON sp.id = r.post_id
      WHERE r.team_id = p_team AND sp.ends_at > now() - interval '1 day' AND r.status IN ('pending', 'accepted', 'declined'))
  );
END;
$$;

REVOKE ALL ON FUNCTION public.scrim_can(uuid), public.scrim_team_card(uuid), public.scrim_staff(uuid), public.scrim_notif(uuid, uuid),
  public.scrim_make_event(uuid, text, timestamptz, timestamptz, text), public.scrim_side(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.scrim_board(uuid, timestamptz, timestamptz, int, int, text), public.scrim_board_days(uuid, timestamptz, int, text),
  public.scrim_post_save(uuid, jsonb), public.scrim_post_cancel(uuid), public.scrim_request_send(uuid, uuid, text),
  public.scrim_request_respond(uuid, boolean), public.scrim_request_withdraw(uuid), public.scrim_message_send(uuid, text),
  public.scrim_thread(uuid), public.scrim_inbox(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.scrim_board(uuid, timestamptz, timestamptz, int, int, text), public.scrim_board_days(uuid, timestamptz, int, text),
  public.scrim_post_save(uuid, jsonb), public.scrim_post_cancel(uuid), public.scrim_request_send(uuid, uuid, text),
  public.scrim_request_respond(uuid, boolean), public.scrim_request_withdraw(uuid), public.scrim_message_send(uuid, text),
  public.scrim_thread(uuid), public.scrim_inbox(uuid) TO authenticated;

-- Import : statistiques de match FACEIT (Counter-Strike 2)
ALTER TABLE public.matches DROP CONSTRAINT IF EXISTS matches_source_check;
ALTER TABLE public.matches ADD CONSTRAINT matches_source_check
  CHECK (source IN ('manual', 'table', 'lol_rofl', 'lol_api', 'lol_lcu', 'valorant', 'r6_dissect', 'rl_ballchasing', 'rl_rrrocket', 'cs_faceit'));
