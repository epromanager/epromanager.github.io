-- ════════════════════════════════════════════════════════════════
-- E-Team Manager — convocations, notifications, support, idées, réglages personnels
--
--   1. Convocations : réponse « en retard », raison visible du staff seulement,
--      relance des joueurs sans réponse, dispos des convoqués sur un créneau,
--      réponses remises à zéro quand l'horaire d'un événement change.
--   2. Notifications dans l'application (cloche).
--   3. Support : tickets entre un utilisateur et l'équipe E-Team Manager.
--   4. Idées : propositions d'amélioration et votes.
--   5. Réglages personnels (préférences de notification, d'affichage).
--   6. Export de ses données (RGPD).
-- ════════════════════════════════════════════════════════════════

-- ── 1. Convocations ──────────────────────────────────────────────
DO $$
DECLARE c text;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'public.event_participants'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%response%'
  LOOP EXECUTE format('ALTER TABLE public.event_participants DROP CONSTRAINT %I', c); END LOOP;
END $$;
ALTER TABLE public.event_participants
  ADD CONSTRAINT event_participants_response_check CHECK (response IN ('pending', 'accepted', 'late', 'declined', 'maybe')),
  ADD COLUMN nudged_at timestamptz;

-- ── 5. Réglages personnels (lus et écrits par leur propriétaire uniquement) ──
CREATE TABLE public.user_settings (
  user_id    uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  prefs      jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(prefs) = 'object' AND pg_column_size(prefs) <= 2000),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.user_settings TO authenticated;
CREATE POLICY us_own ON public.user_settings FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE TRIGGER touch BEFORE UPDATE ON public.user_settings FOR EACH ROW EXECUTE FUNCTION public.tg_touch_updated_at();

-- ── 2. Notifications ─────────────────────────────────────────────
CREATE TABLE public.notifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  org_id     uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind ~ '^[a-z_]{3,32}$'),
  data       jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (pg_column_size(data) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at    timestamptz
);
CREATE INDEX ON public.notifications (user_id, created_at DESC);
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.notifications FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.notifications TO authenticated;
CREATE POLICY notif_own ON public.notifications FOR SELECT TO authenticated USING (user_id = auth.uid());

-- Envoi interne (jamais appelable depuis le navigateur). L'auteur de l'action n'est pas notifié ;
-- chacun peut couper une famille de notifications (prefs.notify.event / ticket / idea = false).
CREATE OR REPLACE FUNCTION public.notify(p_users uuid[], p_org uuid, p_kind text, p_data jsonb)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO public.notifications (user_id, org_id, kind, data)
  SELECT DISTINCT u, p_org, p_kind, coalesce(p_data, '{}'::jsonb) FROM unnest(coalesce(p_users, '{}'::uuid[])) u
  WHERE u IS NOT NULL AND u IS DISTINCT FROM auth.uid()
    AND coalesce((SELECT (s.prefs #>> ARRAY['notify', split_part(p_kind, '_', 1)])::boolean
                  FROM public.user_settings s WHERE s.user_id = u), true)
$$;

CREATE OR REPLACE FUNCTION public.mark_notifications_read(p_ids uuid[] DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  UPDATE public.notifications SET read_at = now()
   WHERE user_id = auth.uid() AND read_at IS NULL AND (p_ids IS NULL OR id = ANY (p_ids));
  -- Ménage : on ne garde pas les notifications au-delà de 90 jours
  DELETE FROM public.notifications WHERE user_id = auth.uid() AND created_at < now() - interval '90 days';
END;
$$;

-- Contenu commun d'une notification d'événement
CREATE OR REPLACE FUNCTION public.event_notif_data(p_event uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('event_id', e.id, 'title', e.title, 'starts_at', e.starts_at, 'org_slug', o.slug, 'org_name', o.name,
    'team_id', (SELECT et.team_id FROM public.event_teams et WHERE et.event_id = e.id LIMIT 1))
  FROM public.events e JOIN public.organizations o ON o.id = e.org_id WHERE e.id = p_event
$$;

-- Nouvelle convocation
CREATE OR REPLACE FUNCTION public.tg_participant_invited()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid; v_status text; v_end timestamptz;
BEGIN
  SELECT org_id, status, ends_at INTO v_org, v_status, v_end FROM public.events WHERE id = NEW.event_id;
  IF v_status = 'scheduled' AND v_end > now() THEN
    PERFORM public.notify(ARRAY[NEW.user_id], v_org, 'event_invite', public.event_notif_data(NEW.event_id));
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER participant_invited AFTER INSERT ON public.event_participants
  FOR EACH ROW EXECUTE FUNCTION public.tg_participant_invited();

-- Horaire modifié : les réponses ne valent plus, on redemande ; annulation : on prévient
CREATE OR REPLACE FUNCTION public.tg_event_changed()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_users uuid[];
BEGIN
  SELECT coalesce(array_agg(user_id), '{}') INTO v_users FROM public.event_participants WHERE event_id = NEW.id;
  IF NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled' THEN
    PERFORM public.notify(v_users, NEW.org_id, 'event_cancelled', public.event_notif_data(NEW.id));
  ELSIF NEW.status = 'scheduled' AND (NEW.starts_at IS DISTINCT FROM OLD.starts_at OR NEW.ends_at IS DISTINCT FROM OLD.ends_at)
        AND NEW.ends_at > now() THEN
    UPDATE public.event_participants SET response = 'pending', responded_at = NULL, nudged_at = NULL
     WHERE event_id = NEW.id AND response <> 'pending';
    PERFORM public.notify(v_users, NEW.org_id, 'event_moved',
      public.event_notif_data(NEW.id) || jsonb_build_object('old_starts_at', OLD.starts_at));
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER event_changed AFTER UPDATE OF starts_at, ends_at, status ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.tg_event_changed();

-- Réponse à une convocation : présent, en retard (avec raison), absent (avec raison)
CREATE OR REPLACE FUNCTION public.respond_event(p_event uuid, p_response text, p_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_status text; v_end timestamptz;
BEGIN
  IF p_response NOT IN ('accepted', 'late', 'declined', 'maybe', 'pending') THEN RAISE EXCEPTION 'invalid_response'; END IF;
  SELECT status, ends_at INTO v_status, v_end FROM public.events WHERE id = p_event;
  IF v_status IS NULL THEN RAISE EXCEPTION 'not_invited'; END IF;
  IF v_status = 'cancelled' OR v_end < now() THEN RAISE EXCEPTION 'event_closed'; END IF;
  UPDATE public.event_participants
     SET response = p_response,
         note = CASE WHEN p_response IN ('late', 'declined', 'maybe') THEN left(nullif(btrim(p_note), ''), 140) END,
         responded_at = CASE WHEN p_response = 'pending' THEN NULL ELSE now() END
   WHERE event_id = p_event AND user_id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'not_invited'; END IF;
END;
$$;

-- Événements : la raison d'une absence n'est visible que de l'intéressé et du staff de l'événement
CREATE OR REPLACE FUNCTION public.list_events(p_org uuid, p_from timestamptz, p_to timestamptz, p_team uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT public.is_org_member(p_org) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF p_to - p_from > interval '400 days' THEN RAISE EXCEPTION 'range_too_large'; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', x.id, 'title', x.title, 'starts_at', x.starts_at, 'ends_at', x.ends_at, 'location', x.location,
      'link_url', x.link_url, 'description', x.description, 'status', x.status, 'category_id', x.category_id,
      'created_by', x.created_by, 'team_ids', to_jsonb(x.team_ids), 'can_manage', x.can_manage,
      'participants', coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', ep.user_id, 'response', ep.response,
                                  'note', CASE WHEN x.can_manage OR ep.user_id = auth.uid() THEN ep.note END,
                                  'responded_at', ep.responded_at, 'nudged_at', CASE WHEN x.can_manage THEN ep.nudged_at END,
                                  'attendance', ep.attendance))
                                FROM public.event_participants ep WHERE ep.event_id = x.id), '[]'::jsonb))
      ORDER BY x.starts_at)
    FROM (
      SELECT e.*, t.team_ids, public.can_manage_event(e.org_id, t.team_ids) AS can_manage
      FROM public.events e
      CROSS JOIN LATERAL (SELECT coalesce(array_agg(et.team_id), '{}') AS team_ids FROM public.event_teams et WHERE et.event_id = e.id) t
      WHERE e.org_id = p_org AND e.starts_at < p_to AND e.ends_at > p_from
        AND public.can_view_event(e.id)
        AND (p_team IS NULL OR p_team = ANY (t.team_ids))
    ) x
  ), '[]'::jsonb);
END;
$$;

-- Mes convocations sans réponse (badge du menu, bloc « À confirmer »)
CREATE OR REPLACE FUNCTION public.my_pending_events(p_org uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT public.is_org_member(p_org) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(x ORDER BY x ->> 'starts_at') FROM (
    SELECT jsonb_build_object('id', e.id, 'title', e.title, 'starts_at', e.starts_at, 'ends_at', e.ends_at,
      'category_id', e.category_id, 'location', e.location,
      'team_ids', coalesce((SELECT jsonb_agg(et.team_id) FROM public.event_teams et WHERE et.event_id = e.id), '[]'::jsonb)) x
    FROM public.event_participants ep JOIN public.events e ON e.id = ep.event_id
    WHERE ep.user_id = auth.uid() AND e.org_id = p_org AND ep.response = 'pending'
      AND e.status = 'scheduled' AND e.ends_at > now() AND e.starts_at < now() + interval '60 days'
    ORDER BY e.starts_at LIMIT 20) s), '[]'::jsonb);
END;
$$;

-- Dispos des personnes sur un créneau : nombre d'heures « dispo » / « indispo » sur la durée
CREATE OR REPLACE FUNCTION public.event_availability(p_org uuid, p_from timestamptz, p_to timestamptz, p_users uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT public.is_org_member(p_org) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF p_to <= p_from OR p_to - p_from > interval '3 days' THEN RAISE EXCEPTION 'invalid_range'; END IF;
  IF coalesce(cardinality(p_users), 0) > 150 THEN RAISE EXCEPTION 'too_many_users'; END IF;
  RETURN coalesce((
    WITH hrs AS (SELECT generate_series(date_trunc('hour', p_from), p_to - interval '1 second', interval '1 hour') AS h),
    who AS (SELECT DISTINCT u FROM unnest(p_users) u WHERE public.can_view_availability(p_org, u))
    SELECT jsonb_agg(jsonb_build_object('user_id', who.u, 'total', (SELECT count(*) FROM hrs),
      'available',   (SELECT count(*) FROM public.availability_slots a JOIN hrs ON a.slot_start = hrs.h
                      WHERE a.org_id = p_org AND a.user_id = who.u AND a.status = 'available'),
      'unavailable', (SELECT count(*) FROM public.availability_slots a JOIN hrs ON a.slot_start = hrs.h
                      WHERE a.org_id = p_org AND a.user_id = who.u AND a.status = 'unavailable')))
    FROM who), '[]'::jsonb);
END;
$$;

-- Relance des convoqués sans réponse (au plus une fois toutes les 6 heures par personne)
CREATE OR REPLACE FUNCTION public.remind_event(p_event uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid; v_teams uuid[]; v_status text; v_end timestamptz; v_users uuid[]; v_pending int;
BEGIN
  SELECT org_id, status, ends_at INTO v_org, v_status, v_end FROM public.events WHERE id = p_event;
  SELECT coalesce(array_agg(team_id), '{}') INTO v_teams FROM public.event_teams WHERE event_id = p_event;
  IF v_org IS NULL OR NOT public.can_manage_event(v_org, v_teams) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF v_status <> 'scheduled' OR v_end < now() THEN RAISE EXCEPTION 'event_closed'; END IF;
  SELECT count(*) INTO v_pending FROM public.event_participants WHERE event_id = p_event AND response = 'pending' AND user_id <> auth.uid();
  WITH upd AS (
    UPDATE public.event_participants SET nudged_at = now()
     WHERE event_id = p_event AND response = 'pending' AND user_id <> auth.uid() AND (nudged_at IS NULL OR nudged_at < now() - interval '6 hours')
    RETURNING user_id)
  SELECT coalesce(array_agg(user_id), '{}') INTO v_users FROM upd;
  PERFORM public.notify(v_users, v_org, 'event_nudge', public.event_notif_data(p_event));
  IF cardinality(v_users) > 0 THEN PERFORM public.log_activity(v_org, 'events.nudge', p_event, NULL, jsonb_build_object('count', cardinality(v_users)), v_teams[1]); END IF;
  RETURN jsonb_build_object('sent', cardinality(v_users), 'pending', v_pending);
END;
$$;

-- Fiabilité des membres d'une équipe sur une période : réponses, délais, présences pointées
CREATE OR REPLACE FUNCTION public.team_reliability(p_team uuid, p_days int DEFAULT 60)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid;
BEGIN
  SELECT org_id INTO v_org FROM public.teams WHERE id = p_team;
  IF v_org IS NULL OR NOT public.can_access_team(p_team) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(r) FROM (
    SELECT jsonb_build_object('user_id', tm.user_id,
      'invited',  count(x.event_id),
      'answered', count(*) FILTER (WHERE x.response <> 'pending'),
      'declined', count(*) FILTER (WHERE x.response = 'declined'),
      'checked',  count(*) FILTER (WHERE x.attendance IS NOT NULL),
      'present',  count(*) FILTER (WHERE x.attendance = 'present'),
      'late',     count(*) FILTER (WHERE x.attendance = 'late'),
      'absent',   count(*) FILTER (WHERE x.attendance = 'absent')) r
    FROM public.team_members tm
    LEFT JOIN (
      SELECT ep.* FROM public.event_participants ep JOIN public.events e ON e.id = ep.event_id
      WHERE e.status <> 'cancelled' AND e.starts_at < now()
        AND e.starts_at > now() - make_interval(days => least(greatest(p_days, 7), 365))
        AND EXISTS (SELECT 1 FROM public.event_teams et WHERE et.event_id = e.id AND et.team_id = p_team)
    ) x ON x.user_id = tm.user_id
    WHERE tm.team_id = p_team
    GROUP BY tm.user_id) s), '[]'::jsonb);
END;
$$;

-- ── 3. Support ───────────────────────────────────────────────────
-- Équipe support de la plateforme (renseignée à la main par l'éditeur, jamais depuis l'application)
CREATE TABLE public.platform_staff (
  user_id    uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role       text NOT NULL DEFAULT 'support' CHECK (role IN ('support', 'admin')),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.platform_staff ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_staff FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.is_platform_staff()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT auth.uid() IS NOT NULL AND public.mfa_satisfied()
     AND EXISTS (SELECT 1 FROM public.platform_staff WHERE user_id = auth.uid())
$$;

CREATE TABLE public.support_tickets (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number        bigint GENERATED ALWAYS AS IDENTITY (START WITH 1001) UNIQUE,
  user_id       uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  org_id        uuid REFERENCES public.organizations(id) ON DELETE SET NULL,
  category      text NOT NULL CHECK (category IN ('bug', 'question', 'account', 'billing', 'other')),
  priority      text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  subject       text NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 3 AND 120),
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'answered', 'resolved', 'closed')),
  context       jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(context) = 'object' AND pg_column_size(context) <= 2000),
  rating        smallint CHECK (rating BETWEEN 1 AND 5),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  last_reply_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON public.support_tickets (user_id, updated_at DESC);
CREATE INDEX ON public.support_tickets (status, updated_at DESC);

CREATE TABLE public.support_messages (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id  uuid NOT NULL REFERENCES public.support_tickets(id) ON DELETE CASCADE,
  author_id  uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  is_staff   boolean NOT NULL DEFAULT false,
  internal   boolean NOT NULL DEFAULT false,   -- note interne du support, invisible de l'utilisateur
  body       text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 5000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON public.support_messages (ticket_id, created_at);

ALTER TABLE public.support_tickets  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.support_tickets, public.support_messages FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.support_tickets, public.support_messages TO authenticated;
-- Lecture seule en direct ; toute écriture passe par les fonctions ci-dessous
CREATE POLICY st_read ON public.support_tickets FOR SELECT TO authenticated
  USING ((user_id = auth.uid() AND public.mfa_satisfied()) OR public.is_platform_staff());
CREATE POLICY sm_read ON public.support_messages FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.support_tickets t WHERE t.id = ticket_id
                 AND ((t.user_id = auth.uid() AND public.mfa_satisfied() AND NOT internal) OR public.is_platform_staff())));

CREATE OR REPLACE FUNCTION public.staff_ids()
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(array_agg(user_id), '{}') FROM public.platform_staff
$$;

CREATE OR REPLACE FUNCTION public.create_ticket(p_category text, p_subject text, p_body text, p_org uuid DEFAULT NULL,
                                                p_priority text DEFAULT 'normal', p_context jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id uuid; v_num bigint;
BEGIN
  IF auth.uid() IS NULL OR NOT public.mfa_satisfied() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF p_priority NOT IN ('low', 'normal', 'high') THEN RAISE EXCEPTION 'invalid_priority'; END IF;
  IF p_org IS NOT NULL AND NOT public.is_org_member(p_org) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF char_length(btrim(coalesce(p_body, ''))) < 10 THEN RAISE EXCEPTION 'body_too_short'; END IF;
  IF (SELECT count(*) FROM public.support_tickets WHERE user_id = auth.uid() AND created_at > now() - interval '1 day') >= 10 THEN
    RAISE EXCEPTION 'rate_limited';
  END IF;
  IF (SELECT count(*) FROM public.support_tickets WHERE user_id = auth.uid() AND status IN ('open', 'answered')) >= 15 THEN
    RAISE EXCEPTION 'too_many_open';
  END IF;
  INSERT INTO public.support_tickets (user_id, org_id, category, priority, subject, context)
  VALUES (auth.uid(), p_org, p_category, p_priority, btrim(p_subject),
          CASE WHEN jsonb_typeof(p_context) = 'object' AND pg_column_size(p_context) <= 2000 THEN p_context ELSE '{}'::jsonb END)
  RETURNING id, number INTO v_id, v_num;
  INSERT INTO public.support_messages (ticket_id, author_id, body) VALUES (v_id, auth.uid(), btrim(p_body));
  PERFORM public.notify(public.staff_ids(), NULL, 'ticket_new', jsonb_build_object('ticket_id', v_id, 'number', v_num, 'subject', btrim(p_subject)));
  RETURN jsonb_build_object('id', v_id, 'number', v_num);
END;
$$;

CREATE OR REPLACE FUNCTION public.reply_ticket(p_ticket uuid, p_body text, p_internal boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE tk public.support_tickets; v_staff boolean := public.is_platform_staff();
BEGIN
  SELECT * INTO tk FROM public.support_tickets WHERE id = p_ticket;
  IF tk.id IS NULL OR NOT (v_staff OR (tk.user_id = auth.uid() AND public.mfa_satisfied())) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF tk.status = 'closed' AND NOT v_staff THEN RAISE EXCEPTION 'ticket_closed'; END IF;
  IF p_internal AND NOT v_staff THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.support_messages (ticket_id, author_id, is_staff, internal, body)
  VALUES (p_ticket, auth.uid(), v_staff AND tk.user_id <> auth.uid(), p_internal, btrim(p_body));
  IF p_internal THEN RETURN; END IF;
  IF v_staff AND tk.user_id <> auth.uid() THEN
    UPDATE public.support_tickets SET status = 'answered', updated_at = now(), last_reply_at = now() WHERE id = p_ticket;
    PERFORM public.notify(ARRAY[tk.user_id], tk.org_id, 'ticket_reply', jsonb_build_object('ticket_id', tk.id, 'number', tk.number, 'subject', tk.subject));
  ELSE
    UPDATE public.support_tickets SET status = 'open', updated_at = now(), last_reply_at = now() WHERE id = p_ticket;
    PERFORM public.notify(public.staff_ids(), NULL, 'ticket_update', jsonb_build_object('ticket_id', tk.id, 'number', tk.number, 'subject', tk.subject));
  END IF;
END;
$$;

-- Statut : l'utilisateur peut marquer résolu / fermer / rouvrir sa demande ; le support peut tout changer
CREATE OR REPLACE FUNCTION public.set_ticket_status(p_ticket uuid, p_status text, p_priority text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE tk public.support_tickets; v_staff boolean := public.is_platform_staff();
BEGIN
  SELECT * INTO tk FROM public.support_tickets WHERE id = p_ticket;
  IF tk.id IS NULL OR NOT (v_staff OR (tk.user_id = auth.uid() AND public.mfa_satisfied())) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_status NOT IN ('open', 'answered', 'resolved', 'closed') THEN RAISE EXCEPTION 'invalid_status'; END IF;
  IF NOT v_staff AND (p_status = 'answered' OR p_priority IS NOT NULL OR (p_status = 'open' AND tk.status = 'closed')) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_priority IS NOT NULL AND p_priority NOT IN ('low', 'normal', 'high', 'urgent') THEN RAISE EXCEPTION 'invalid_priority'; END IF;
  UPDATE public.support_tickets SET status = p_status, priority = coalesce(p_priority, priority), updated_at = now() WHERE id = p_ticket;
  IF v_staff AND tk.user_id <> auth.uid() AND p_status IS DISTINCT FROM tk.status AND p_status IN ('resolved', 'closed') THEN
    PERFORM public.notify(ARRAY[tk.user_id], tk.org_id, 'ticket_status', jsonb_build_object('ticket_id', tk.id, 'number', tk.number, 'subject', tk.subject, 'status', p_status));
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.rate_ticket(p_ticket uuid, p_rating int)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF p_rating NOT BETWEEN 1 AND 5 THEN RAISE EXCEPTION 'invalid_rating'; END IF;
  UPDATE public.support_tickets SET rating = p_rating
   WHERE id = p_ticket AND user_id = auth.uid() AND public.mfa_satisfied() AND status IN ('resolved', 'closed');
  IF NOT FOUND THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
END;
$$;

-- Fil d'une demande, avec les noms (le support ne partage pas de structure avec l'utilisateur)
CREATE OR REPLACE FUNCTION public.get_ticket(p_ticket uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE tk public.support_tickets; v_staff boolean := public.is_platform_staff();
BEGIN
  SELECT * INTO tk FROM public.support_tickets WHERE id = p_ticket;
  IF tk.id IS NULL OR NOT (v_staff OR (tk.user_id = auth.uid() AND public.mfa_satisfied())) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN to_jsonb(tk) || jsonb_build_object(
    'is_staff_view', v_staff,
    'author', (SELECT jsonb_build_object('display_name', p.display_name, 'avatar_url', p.avatar_url,
                 'email', CASE WHEN v_staff THEN (SELECT email FROM auth.users u WHERE u.id = tk.user_id) END)
               FROM public.profiles p WHERE p.id = tk.user_id),
    'org_name', (SELECT name FROM public.organizations o WHERE o.id = tk.org_id),
    'messages', coalesce((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'body', m.body, 'is_staff', m.is_staff, 'internal', m.internal,
                   'created_at', m.created_at, 'mine', m.author_id = auth.uid(),
                   'author', CASE WHEN m.is_staff AND NOT v_staff THEN NULL
                                  ELSE (SELECT p.display_name FROM public.profiles p WHERE p.id = m.author_id) END)
                   ORDER BY m.created_at)
                 FROM public.support_messages m WHERE m.ticket_id = tk.id AND (v_staff OR NOT m.internal)), '[]'::jsonb));
END;
$$;

-- File de traitement du support
CREATE OR REPLACE FUNCTION public.support_queue(p_status text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT public.is_platform_staff() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(x) FROM (
    SELECT jsonb_build_object('id', t.id, 'number', t.number, 'subject', t.subject, 'category', t.category, 'priority', t.priority,
      'status', t.status, 'created_at', t.created_at, 'updated_at', t.updated_at, 'rating', t.rating,
      'author', p.display_name, 'org_name', o.name,
      'messages', (SELECT count(*) FROM public.support_messages m WHERE m.ticket_id = t.id AND NOT m.internal)) x
    FROM public.support_tickets t
    LEFT JOIN public.profiles p ON p.id = t.user_id
    LEFT JOIN public.organizations o ON o.id = t.org_id
    WHERE p_status IS NULL OR t.status = p_status
    ORDER BY CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
             CASE WHEN t.status = 'open' THEN 0 ELSE 1 END, t.updated_at DESC
    LIMIT 300) s), '[]'::jsonb);
END;
$$;

-- ── 4. Idées d'amélioration et votes ─────────────────────────────
CREATE TABLE public.feature_requests (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id  uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  title      text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 5 AND 120),
  body       text CHECK (char_length(body) <= 3000),
  category   text NOT NULL DEFAULT 'other' CHECK (category IN ('planning', 'availability', 'team', 'stats', 'integrations', 'mobile', 'other')),
  status     text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'review', 'planned', 'progress', 'done', 'declined')),
  staff_note text CHECK (char_length(staff_note) <= 1000),
  votes      int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON public.feature_requests (votes DESC);
CREATE TABLE public.feature_votes (
  request_id uuid NOT NULL REFERENCES public.feature_requests(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (request_id, user_id)
);
ALTER TABLE public.feature_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feature_votes    ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.feature_requests, public.feature_votes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.feature_requests TO authenticated;
GRANT SELECT ON public.feature_votes TO authenticated;
CREATE POLICY fr_read ON public.feature_requests FOR SELECT TO authenticated USING (public.mfa_satisfied());
CREATE POLICY fv_read ON public.feature_votes FOR SELECT TO authenticated USING (user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.list_ideas(p_sort text DEFAULT 'top', p_status text DEFAULT NULL, p_search text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.mfa_satisfied() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(x) FROM (
    SELECT jsonb_build_object('id', f.id, 'title', f.title, 'body', f.body, 'category', f.category, 'status', f.status,
      'staff_note', f.staff_note, 'votes', f.votes, 'created_at', f.created_at, 'updated_at', f.updated_at,
      'author', p.display_name, 'mine', f.author_id = auth.uid(),
      'voted', EXISTS (SELECT 1 FROM public.feature_votes v WHERE v.request_id = f.id AND v.user_id = auth.uid())) x
    FROM public.feature_requests f LEFT JOIN public.profiles p ON p.id = f.author_id
    WHERE (p_status IS NULL OR f.status = p_status OR (p_status = 'open' AND f.status IN ('new', 'review', 'planned', 'progress')))
      AND (p_search IS NULL OR f.title ILIKE '%' || replace(replace(left(p_search, 60), '%', ''), '_', '') || '%')
    ORDER BY CASE WHEN p_sort = 'new' THEN extract(epoch FROM f.created_at) ELSE f.votes END DESC, f.created_at DESC
    LIMIT 200) s), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.create_idea(p_title text, p_body text, p_category text DEFAULT 'other')
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT public.mfa_satisfied() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF (SELECT count(*) FROM public.feature_requests WHERE author_id = auth.uid() AND created_at > now() - interval '1 day') >= 5 THEN
    RAISE EXCEPTION 'rate_limited';
  END IF;
  INSERT INTO public.feature_requests (author_id, title, body, category, votes)
  VALUES (auth.uid(), btrim(p_title), nullif(btrim(p_body), ''), p_category, 1) RETURNING id INTO v_id;
  INSERT INTO public.feature_votes (request_id, user_id) VALUES (v_id, auth.uid());
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.vote_idea(p_id uuid, p_on boolean)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_status text; v_votes int;
BEGIN
  IF auth.uid() IS NULL OR NOT public.mfa_satisfied() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  SELECT status INTO v_status FROM public.feature_requests WHERE id = p_id FOR UPDATE;
  IF v_status IS NULL THEN RAISE EXCEPTION 'not_found'; END IF;
  IF v_status IN ('done', 'declined') THEN RAISE EXCEPTION 'voting_closed'; END IF;
  IF p_on THEN INSERT INTO public.feature_votes (request_id, user_id) VALUES (p_id, auth.uid()) ON CONFLICT DO NOTHING;
  ELSE DELETE FROM public.feature_votes WHERE request_id = p_id AND user_id = auth.uid(); END IF;
  UPDATE public.feature_requests SET votes = (SELECT count(*) FROM public.feature_votes WHERE request_id = p_id)
   WHERE id = p_id RETURNING votes INTO v_votes;
  RETURN v_votes;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_idea_status(p_id uuid, p_status text, p_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE f public.feature_requests; v_users uuid[];
BEGIN
  IF NOT public.is_platform_staff() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  SELECT * INTO f FROM public.feature_requests WHERE id = p_id;
  IF f.id IS NULL THEN RAISE EXCEPTION 'not_found'; END IF;
  UPDATE public.feature_requests SET status = p_status, staff_note = left(nullif(btrim(p_note), ''), 1000), updated_at = now() WHERE id = p_id;
  IF p_status IS DISTINCT FROM f.status THEN
    SELECT array_agg(user_id) INTO v_users FROM public.feature_votes WHERE request_id = p_id;
    PERFORM public.notify(v_users || f.author_id, NULL, 'idea_status', jsonb_build_object('idea_id', p_id, 'title', f.title, 'status', p_status));
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_idea(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  DELETE FROM public.feature_requests
   WHERE id = p_id AND (public.is_platform_staff() OR (author_id = auth.uid() AND public.mfa_satisfied() AND status = 'new' AND votes <= 1));
  IF NOT FOUND THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
END;
$$;

-- ── 6. Export de ses données ─────────────────────────────────────
CREATE OR REPLACE FUNCTION public.export_my_data()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v uuid := auth.uid();
BEGIN
  IF v IS NULL OR NOT public.mfa_satisfied() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'exported_at', now(),
    'account', (SELECT jsonb_build_object('id', u.id, 'email', u.email, 'created_at', u.created_at) FROM auth.users u WHERE u.id = v),
    'profile', (SELECT to_jsonb(p) FROM public.profiles p WHERE p.id = v),
    'settings', (SELECT prefs FROM public.user_settings WHERE user_id = v),
    'organizations', coalesce((SELECT jsonb_agg(jsonb_build_object('name', o.name, 'joined_at', m.joined_at))
                               FROM public.org_members m JOIN public.organizations o ON o.id = m.org_id WHERE m.user_id = v), '[]'::jsonb),
    'teams', coalesce((SELECT jsonb_agg(jsonb_build_object('team', t.name, 'role', tm.team_role, 'ign', tm.ign))
                       FROM public.team_members tm JOIN public.teams t ON t.id = tm.team_id WHERE tm.user_id = v), '[]'::jsonb),
    'availability', coalesce((SELECT jsonb_agg(jsonb_build_object('slot_start', a.slot_start, 'status', a.status) ORDER BY a.slot_start)
                              FROM public.availability_slots a WHERE a.user_id = v), '[]'::jsonb),
    'event_responses', coalesce((SELECT jsonb_agg(jsonb_build_object('event', e.title, 'starts_at', e.starts_at, 'response', ep.response,
                                   'note', ep.note, 'attendance', ep.attendance) ORDER BY e.starts_at)
                                 FROM public.event_participants ep JOIN public.events e ON e.id = ep.event_id WHERE ep.user_id = v), '[]'::jsonb),
    'support_tickets', coalesce((SELECT jsonb_agg(jsonb_build_object('number', t.number, 'subject', t.subject, 'status', t.status, 'created_at', t.created_at,
                                   'messages', (SELECT jsonb_agg(jsonb_build_object('at', m.created_at, 'from_support', m.is_staff, 'body', m.body) ORDER BY m.created_at)
                                                FROM public.support_messages m WHERE m.ticket_id = t.id AND NOT m.internal)))
                                 FROM public.support_tickets t WHERE t.user_id = v), '[]'::jsonb),
    'ideas', coalesce((SELECT jsonb_agg(jsonb_build_object('title', f.title, 'status', f.status, 'created_at', f.created_at))
                       FROM public.feature_requests f WHERE f.author_id = v), '[]'::jsonb));
END;
$$;

-- ── Discord : réponse depuis un bouton, relances, préférence de mention ──
-- Appelée par la fonction serveur discord-interactions (rôle service uniquement)
CREATE OR REPLACE FUNCTION public.discord_respond(p_discord_id text, p_event uuid, p_response text, p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_user uuid; v_title text; v_status text; v_end timestamptz;
BEGIN
  IF p_response NOT IN ('accepted', 'late', 'declined') THEN RETURN jsonb_build_object('error', 'invalid_response'); END IF;
  SELECT user_id INTO v_user FROM public.discord_links WHERE discord_id = p_discord_id;
  IF v_user IS NULL THEN RETURN jsonb_build_object('error', 'not_linked'); END IF;
  SELECT title, status, ends_at INTO v_title, v_status, v_end FROM public.events WHERE id = p_event;
  IF v_title IS NULL THEN RETURN jsonb_build_object('error', 'not_invited'); END IF;
  IF v_status = 'cancelled' OR v_end < now() THEN RETURN jsonb_build_object('error', 'event_closed', 'title', v_title); END IF;
  UPDATE public.event_participants
     SET response = p_response, note = CASE WHEN p_response <> 'accepted' THEN left(nullif(btrim(p_note), ''), 140) END, responded_at = now()
   WHERE event_id = p_event AND user_id = v_user;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'not_invited', 'title', v_title); END IF;
  RETURN jsonb_build_object('ok', true, 'title', v_title);
END;
$$;

CREATE OR REPLACE FUNCTION public.discord_due(p_now timestamptz DEFAULT now())
RETURNS TABLE (kind text, ref text, org_id uuid, channel_id text, payload jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH inst AS (SELECT * FROM public.discord_installs WHERE channel_id IS NOT NULL),
  ev AS (
    SELECT e.*, i.channel_id AS default_channel, i.settings,
           (SELECT array_agg(et.team_id) FROM public.event_teams et WHERE et.event_id = e.id) AS team_ids
    FROM public.events e JOIN inst i ON i.org_id = e.org_id
    WHERE e.status = 'scheduled' AND e.starts_at > p_now AND e.starts_at < p_now + interval '15 days'
  ),
  linked AS (   -- comptes Discord reliés qui acceptent d'être mentionnés
    SELECT dl.user_id, dl.discord_id FROM public.discord_links dl
    WHERE coalesce((SELECT (s.prefs ->> 'discord_mentions')::boolean FROM public.user_settings s WHERE s.user_id = dl.user_id), true)
  ),
  people AS (
    SELECT ev.id AS event_id,
           jsonb_agg(DISTINCT l.discord_id) FILTER (WHERE l.discord_id IS NOT NULL AND ep.response <> 'declined') AS mentions,
           jsonb_agg(DISTINCT l.discord_id) FILTER (WHERE l.discord_id IS NOT NULL AND ep.response = 'pending') AS pending,
           max(ep.nudged_at) AS last_nudge,
           count(*) FILTER (WHERE ep.response IN ('accepted', 'late')) AS yes,
           count(*) AS invited
    FROM ev JOIN public.event_participants ep ON ep.event_id = ev.id
    LEFT JOIN linked l ON l.user_id = ep.user_id
    GROUP BY ev.id
  ),
  chan AS (   -- salon de l'équipe si un seul est concerné et configuré, sinon salon par défaut
    SELECT ev.id, coalesce(CASE WHEN array_length(ev.team_ids, 1) = 1 THEN ev.settings #>> ARRAY['team_channels', ev.team_ids[1]::text] END, ev.default_channel) AS channel_id
    FROM ev
  ),
  payload AS (
    SELECT ev.*, c.channel_id, p.last_nudge, coalesce(p.pending, '[]'::jsonb) AS pending, jsonb_build_object(
      'event_id', ev.id, 'title', ev.title, 'starts_at', ev.starts_at, 'ends_at', ev.ends_at, 'location', ev.location, 'link_url', ev.link_url,
      'teams', (SELECT jsonb_agg(t.name) FROM public.teams t WHERE t.id = ANY (ev.team_ids)),
      'mentions', CASE WHEN ev.settings ->> 'mention' = 'none' THEN '[]'::jsonb ELSE coalesce(p.mentions, '[]'::jsonb) END,
      'confirmed', coalesce(p.yes, 0), 'invited', coalesce(p.invited, 0),
      'org_slug', (SELECT slug FROM public.organizations o WHERE o.id = ev.org_id)) AS body
    FROM ev JOIN chan c ON c.id = ev.id LEFT JOIN people p ON p.event_id = ev.id
  )
  -- Nouvel événement (créé il y a moins de 2 jours, dans les 8 jours à venir)
  SELECT 'event_new', p.id::text, p.org_id, p.channel_id, p.body FROM payload p
  WHERE coalesce((p.settings ->> 'new_events')::boolean, true) AND p.created_at > p_now - interval '2 days'
    AND p.starts_at < p_now + interval '8 days'
    AND NOT EXISTS (SELECT 1 FROM public.discord_sent s WHERE s.kind = 'event_new' AND s.ref = p.id::text)
  UNION ALL
  -- Rappels avant le début (le plus proche seulement, s'il n'est pas déjà parti)
  SELECT 'event_reminder', p.id::text || ':' || m::text, p.org_id, p.channel_id, p.body || jsonb_build_object('minutes', m) FROM payload p,
    LATERAL (SELECT min(x::int) AS m FROM jsonb_array_elements(coalesce(p.settings -> 'reminders', '[]'::jsonb)) x
             WHERE p.starts_at - make_interval(mins => x::int) <= p_now) r
  WHERE r.m IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.discord_sent s WHERE s.kind = 'event_reminder' AND s.ref = p.id::text || ':' || r.m::text)
  UNION ALL
  -- Relance demandée par le staff : mentionne ceux qui n'ont pas répondu
  SELECT 'rsvp_nudge', p.id::text || ':' || floor(extract(epoch FROM p.last_nudge))::bigint::text, p.org_id, p.channel_id,
         p.body || jsonb_build_object('pending', p.pending)
  FROM payload p
  WHERE p.last_nudge > p_now - interval '1 hour' AND jsonb_array_length(p.pending) > 0
    AND NOT EXISTS (SELECT 1 FROM public.discord_sent s WHERE s.kind = 'rsvp_nudge'
                    AND s.ref = p.id::text || ':' || floor(extract(epoch FROM p.last_nudge))::bigint::text)
  UNION ALL
  -- Rappel hebdomadaire des disponibilités (semaine suivante), par équipe
  SELECT 'availability', t.id::text || ':' || to_char(p_now AT TIME ZONE 'UTC', 'IYYY-IW'), i.org_id,
         coalesce(i.settings #>> ARRAY['team_channels', t.id::text], i.channel_id),
         jsonb_build_object('team', t.name, 'team_id', t.id, 'org_slug', o.slug,
           'missing', (SELECT coalesce(jsonb_agg(coalesce(l.discord_id, tm.ign, pr.display_name)), '[]'::jsonb)
                       FROM public.team_members tm JOIN public.profiles pr ON pr.id = tm.user_id
                       LEFT JOIN linked l ON l.user_id = tm.user_id
                       WHERE tm.team_id = t.id AND tm.team_role IN ('player', 'substitute')
                         AND NOT EXISTS (SELECT 1 FROM public.availability_slots a WHERE a.org_id = t.org_id AND a.user_id = tm.user_id
                                         AND a.slot_start >= date_trunc('week', p_now) + interval '7 days'
                                         AND a.slot_start <  date_trunc('week', p_now) + interval '14 days')),
           'linked', (SELECT coalesce(jsonb_agg(l.discord_id), '[]'::jsonb) FROM public.team_members tm JOIN linked l ON l.user_id = tm.user_id
                      WHERE tm.team_id = t.id AND tm.team_role IN ('player', 'substitute')))
  FROM inst i JOIN public.organizations o ON o.id = i.org_id JOIN public.teams t ON t.org_id = i.org_id AND t.archived_at IS NULL
  WHERE coalesce((i.settings #>> '{availability,enabled}')::boolean, true)
    AND extract(dow FROM p_now AT TIME ZONE o.timezone) = coalesce((i.settings #>> '{availability,weekday}')::int, 0)
    AND extract(hour FROM p_now AT TIME ZONE o.timezone) >= coalesce((i.settings #>> '{availability,hour}')::int, 18)
    AND NOT EXISTS (SELECT 1 FROM public.discord_sent s WHERE s.kind = 'availability' AND s.ref = t.id::text || ':' || to_char(p_now AT TIME ZONE 'UTC', 'IYYY-IW'))
$$;

-- ── Droits d'exécution ───────────────────────────────────────────
REVOKE ALL ON FUNCTION public.notify(uuid[], uuid, text, jsonb), public.event_notif_data(uuid), public.staff_ids(),
  public.tg_participant_invited(), public.tg_event_changed(),
  public.discord_respond(text, uuid, text, text), public.discord_due(timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mark_notifications_read(uuid[]), public.respond_event(uuid, text, text),
  public.list_events(uuid, timestamptz, timestamptz, uuid), public.my_pending_events(uuid),
  public.event_availability(uuid, timestamptz, timestamptz, uuid[]), public.remind_event(uuid), public.team_reliability(uuid, int),
  public.is_platform_staff(), public.create_ticket(text, text, text, uuid, text, jsonb), public.reply_ticket(uuid, text, boolean),
  public.set_ticket_status(uuid, text, text), public.rate_ticket(uuid, int), public.get_ticket(uuid), public.support_queue(text),
  public.list_ideas(text, text, text), public.create_idea(text, text, text), public.vote_idea(uuid, boolean),
  public.set_idea_status(uuid, text, text), public.delete_idea(uuid), public.export_my_data() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_notifications_read(uuid[]), public.respond_event(uuid, text, text),
  public.list_events(uuid, timestamptz, timestamptz, uuid), public.my_pending_events(uuid),
  public.event_availability(uuid, timestamptz, timestamptz, uuid[]), public.remind_event(uuid), public.team_reliability(uuid, int),
  public.is_platform_staff(), public.create_ticket(text, text, text, uuid, text, jsonb), public.reply_ticket(uuid, text, boolean),
  public.set_ticket_status(uuid, text, text), public.rate_ticket(uuid, int), public.get_ticket(uuid), public.support_queue(text),
  public.list_ideas(text, text, text), public.create_idea(text, text, text), public.vote_idea(uuid, boolean),
  public.set_idea_status(uuid, text, text), public.delete_idea(uuid), public.export_my_data() TO authenticated;
