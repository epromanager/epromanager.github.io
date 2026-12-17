-- ════════════════════════════════════════════════════════════════
-- E-Team Manager — 002 · Modules
--   Planning (événements, convocations, présence) · Disponibilités
--   Compositions · Matchs & statistiques · Tâches · Documents
-- ════════════════════════════════════════════════════════════════

-- ── Catégories d'événements (par structure) ─────────────────────
CREATE TABLE public.event_categories (
  id     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name   text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 30),
  color  text NOT NULL DEFAULT '#64748B' CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  sort   int  NOT NULL DEFAULT 100
);
CREATE INDEX ON public.event_categories (org_id);

-- ── Événements ──────────────────────────────────────────────────
CREATE TABLE public.events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  category_id uuid REFERENCES public.event_categories(id) ON DELETE SET NULL,
  title       text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 80),
  starts_at   timestamptz NOT NULL,
  ends_at     timestamptz NOT NULL,
  location    text CHECK (char_length(location) <= 80),
  link_url    text CHECK (link_url IS NULL OR link_url ~* '^https?://'),
  description text CHECK (char_length(description) <= 2000),
  status      text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'cancelled', 'done')),
  created_by  uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at AND ends_at - starts_at <= interval '3 days')
);
CREATE INDEX ON public.events (org_id, starts_at);

CREATE TABLE public.event_teams (
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  team_id  uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  PRIMARY KEY (event_id, team_id)
);
CREATE INDEX ON public.event_teams (team_id);

CREATE TABLE public.event_participants (
  event_id     uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  response     text NOT NULL DEFAULT 'pending' CHECK (response IN ('pending', 'accepted', 'declined', 'maybe')),
  note         text CHECK (char_length(note) <= 140),
  responded_at timestamptz,
  attendance   text CHECK (attendance IN ('present', 'late', 'absent', 'excused')),
  PRIMARY KEY (event_id, user_id)
);
CREATE INDEX ON public.event_participants (user_id);

-- Un événement est visible si : participant, OU accès à une de ses équipes,
-- OU événement de structure (sans équipe) pour tout membre.
CREATE OR REPLACE FUNCTION public.can_view_event(p_event uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.events e WHERE e.id = p_event AND public.is_org_member(e.org_id) AND (
      NOT EXISTS (SELECT 1 FROM public.event_teams et WHERE et.event_id = e.id)
      OR EXISTS (SELECT 1 FROM public.event_teams et WHERE et.event_id = e.id AND public.can_access_team(et.team_id))
      OR EXISTS (SELECT 1 FROM public.event_participants p WHERE p.event_id = e.id AND p.user_id = auth.uid())
      OR public.has_perm(e.org_id, 'events.manage')))
$$;

-- Gestion : droit events.manage sur TOUTES les équipes de l'événement (ou au niveau structure)
CREATE OR REPLACE FUNCTION public.can_manage_event(p_org uuid, p_teams uuid[])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN coalesce(cardinality(p_teams), 0) = 0 THEN public.has_perm(p_org, 'events.manage')
    ELSE public.has_perm(p_org, 'events.manage')
      OR NOT EXISTS (SELECT 1 FROM unnest(p_teams) t WHERE NOT public.has_perm(p_org, 'events.manage', t))
  END
$$;

-- ── Disponibilités (créneaux d'une heure, par structure) ─────────
CREATE TABLE public.availability_slots (
  org_id     uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  slot_start timestamptz NOT NULL CHECK (date_trunc('hour', slot_start) = slot_start),
  status     text NOT NULL CHECK (status IN ('available', 'unavailable')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id, slot_start),
  FOREIGN KEY (org_id, user_id) REFERENCES public.org_members(org_id, user_id) ON DELETE CASCADE
);
CREATE INDEX ON public.availability_slots (org_id, slot_start);

-- Voir les dispos de quelqu'un : soi-même, un coéquipier, ou availability.view sur une de ses équipes
CREATE OR REPLACE FUNCTION public.can_view_availability(p_org uuid, p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p_user = auth.uid()
      OR public.has_perm(p_org, 'availability.view')
      OR EXISTS (
        SELECT 1 FROM public.team_members tm
        WHERE tm.org_id = p_org AND tm.user_id = p_user
          AND (public.has_perm(p_org, 'availability.view', tm.team_id)
               OR EXISTS (SELECT 1 FROM public.team_members me WHERE me.team_id = tm.team_id AND me.user_id = auth.uid())))
$$;

-- ── Compositions ────────────────────────────────────────────────
CREATE TABLE public.compositions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  team_id    uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  map        text CHECK (char_length(map) <= 40),
  status     text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
  -- [{ "position": "duelist", "user_id": "...", "pick": "Jett", "note": "..." }]
  slots      jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(slots) = 'array' AND jsonb_array_length(slots) <= 12),
  bans       jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(bans) = 'array' AND jsonb_array_length(bans) <= 12),
  notes      text CHECK (char_length(notes) <= 4000),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON public.compositions (team_id);

-- ── Matchs (scrims, officiels…) → statistiques ──────────────────
CREATE TABLE public.matches (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  team_id        uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  opponent       text NOT NULL CHECK (char_length(btrim(opponent)) BETWEEN 1 AND 60),
  kind           text NOT NULL DEFAULT 'scrim' CHECK (kind IN ('scrim', 'official', 'tournament', 'training')),
  played_at      timestamptz NOT NULL DEFAULT now(),
  competition    text CHECK (char_length(competition) <= 60),
  map            text CHECK (char_length(map) <= 40),
  score_us       int  CHECK (score_us BETWEEN 0 AND 999),
  score_them     int  CHECK (score_them BETWEEN 0 AND 999),
  composition_id uuid REFERENCES public.compositions(id) ON DELETE SET NULL,
  event_id       uuid REFERENCES public.events(id) ON DELETE SET NULL,
  vod_url        text CHECK (vod_url IS NULL OR vod_url ~* '^https?://'),
  notes          text CHECK (char_length(notes) <= 4000),
  created_by     uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON public.matches (team_id, played_at DESC);

-- ── Tâches ──────────────────────────────────────────────────────
CREATE TABLE public.tasks (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  team_id      uuid REFERENCES public.teams(id) ON DELETE CASCADE,
  -- 'all' = visible de tous les membres concernés ; 'staff' = staff uniquement
  audience     text NOT NULL DEFAULT 'staff' CHECK (audience IN ('all', 'staff')),
  title        text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  description  text CHECK (char_length(description) <= 4000),
  status       text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'done')),
  priority     text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  due_date     date,
  position     double precision NOT NULL DEFAULT 0,
  created_by   uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE INDEX ON public.tasks (org_id, status);

CREATE TABLE public.task_assignees (
  task_id uuid NOT NULL REFERENCES public.tasks(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  PRIMARY KEY (task_id, user_id)
);
CREATE INDEX ON public.task_assignees (user_id);

CREATE OR REPLACE FUNCTION public.tg_task_completed()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  IF NEW.status = 'done' AND (TG_OP = 'INSERT' OR OLD.status <> 'done') THEN NEW.completed_at := now(); END IF;
  IF NEW.status <> 'done' THEN NEW.completed_at := NULL; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER task_completed BEFORE INSERT OR UPDATE ON public.tasks FOR EACH ROW EXECUTE FUNCTION public.tg_task_completed();

-- Une personne simplement assignée ne peut changer que le statut et l'ordre de la tâche
CREATE OR REPLACE FUNCTION public.tg_task_assignee_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NULL OR OLD.created_by = auth.uid() OR public.has_perm(OLD.org_id, 'tasks.manage', OLD.team_id) THEN
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status','position','updated_at','completed_at'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','position','updated_at','completed_at']) THEN
    RAISE EXCEPTION 'assignee_status_only' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER task_assignee_guard BEFORE UPDATE ON public.tasks FOR EACH ROW EXECUTE FUNCTION public.tg_task_assignee_guard();

-- Lecture d'une tâche / d'un document : selon l'équipe et l'audience
CREATE OR REPLACE FUNCTION public.can_view_item(p_org uuid, p_team uuid, p_audience text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public.is_org_member(p_org) AND (
    CASE WHEN p_team IS NULL THEN (p_audience = 'all' OR public.is_staff(p_org))
         ELSE public.can_access_team(p_team)
              AND (p_audience = 'all' OR public.is_staff(p_org)
                   OR EXISTS (SELECT 1 FROM public.team_members WHERE team_id = p_team AND user_id = auth.uid()
                              AND team_role IN ('manager', 'coach', 'analyst', 'staff')))
    END)
$$;

CREATE OR REPLACE FUNCTION public.is_task_assignee(p_task uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.task_assignees WHERE task_id = p_task AND user_id = auth.uid())
$$;

-- ── Documents ───────────────────────────────────────────────────
CREATE TABLE public.docs (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  team_id    uuid REFERENCES public.teams(id) ON DELETE CASCADE,
  audience   text NOT NULL DEFAULT 'all' CHECK (audience IN ('all', 'staff')),
  category   text NOT NULL DEFAULT 'note' CHECK (category IN ('note', 'meeting', 'guide', 'strategy', 'other')),
  title      text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  body       text NOT NULL DEFAULT '' CHECK (char_length(body) <= 50000),
  pinned     boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON public.docs (org_id);

-- ── Cohérence : l'équipe référencée appartient à la même structure ─
CREATE OR REPLACE FUNCTION public.tg_check_team_org()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  r jsonb := to_jsonb(NEW);
  v_team uuid := (r ->> 'team_id')::uuid;
BEGIN
  IF v_team IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.teams WHERE id = v_team AND org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'team_org_mismatch';
  END IF;
  IF (r ->> 'composition_id') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.compositions WHERE id = (r ->> 'composition_id')::uuid AND team_id = v_team) THEN
    RAISE EXCEPTION 'composition_team_mismatch';
  END IF;
  IF (r ->> 'event_id') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.events WHERE id = (r ->> 'event_id')::uuid AND org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'event_org_mismatch';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.org_id <> OLD.org_id THEN RAISE EXCEPTION 'org_immutable'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER check_team_org BEFORE INSERT OR UPDATE ON public.compositions FOR EACH ROW EXECUTE FUNCTION public.tg_check_team_org();
CREATE TRIGGER check_team_org BEFORE INSERT OR UPDATE ON public.matches      FOR EACH ROW EXECUTE FUNCTION public.tg_check_team_org();
CREATE TRIGGER check_team_org BEFORE INSERT OR UPDATE ON public.tasks        FOR EACH ROW EXECUTE FUNCTION public.tg_check_team_org();
CREATE TRIGGER check_team_org BEFORE INSERT OR UPDATE ON public.docs         FOR EACH ROW EXECUTE FUNCTION public.tg_check_team_org();

-- Auteur / horodatage posés côté serveur (le client ne peut pas les falsifier)
CREATE OR REPLACE FUNCTION public.tg_stamp_author()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE r jsonb := to_jsonb(NEW);
BEGIN
  IF TG_OP = 'INSERT' AND r ? 'created_by' THEN NEW := jsonb_populate_record(NEW, jsonb_build_object('created_by', auth.uid())); END IF;
  IF TG_OP = 'UPDATE' AND r ? 'created_by' THEN NEW := jsonb_populate_record(NEW, jsonb_build_object('created_by', OLD.created_by)); END IF;
  IF r ? 'updated_by' THEN NEW := jsonb_populate_record(NEW, jsonb_build_object('updated_by', auth.uid())); END IF;
  IF r ? 'updated_at' THEN NEW := jsonb_populate_record(NEW, jsonb_build_object('updated_at', now())); END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER stamp BEFORE INSERT OR UPDATE ON public.compositions FOR EACH ROW EXECUTE FUNCTION public.tg_stamp_author();
CREATE TRIGGER stamp BEFORE INSERT OR UPDATE ON public.matches      FOR EACH ROW EXECUTE FUNCTION public.tg_stamp_author();
CREATE TRIGGER stamp BEFORE INSERT OR UPDATE ON public.tasks        FOR EACH ROW EXECUTE FUNCTION public.tg_stamp_author();
CREATE TRIGGER stamp BEFORE INSERT OR UPDATE ON public.docs         FOR EACH ROW EXECUTE FUNCTION public.tg_stamp_author();

-- Journal d'activité
CREATE TRIGGER log_compositions AFTER INSERT OR UPDATE OR DELETE ON public.compositions FOR EACH ROW EXECUTE FUNCTION public.tg_log_activity();
CREATE TRIGGER log_matches      AFTER INSERT OR UPDATE OR DELETE ON public.matches      FOR EACH ROW EXECUTE FUNCTION public.tg_log_activity();
CREATE TRIGGER log_tasks        AFTER INSERT OR DELETE ON public.tasks                  FOR EACH ROW EXECUTE FUNCTION public.tg_log_activity();
CREATE TRIGGER log_docs         AFTER INSERT OR DELETE ON public.docs                   FOR EACH ROW EXECUTE FUNCTION public.tg_log_activity();

-- ════════════════════════════════════════════════════════════════
-- RLS
-- ════════════════════════════════════════════════════════════════
ALTER TABLE public.event_categories   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.events             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_teams        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.availability_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.compositions       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matches            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasks              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_assignees     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.docs               ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.event_categories, public.events, public.event_teams, public.event_participants,
  public.availability_slots, public.compositions, public.matches, public.tasks, public.task_assignees, public.docs
  FROM PUBLIC, anon, authenticated;

-- Catégories : lecture membres, gestion events.manage (niveau structure)
GRANT SELECT, INSERT, UPDATE, DELETE ON public.event_categories TO authenticated;
CREATE POLICY cat_read  ON public.event_categories FOR SELECT TO authenticated USING (public.is_org_member(org_id));
CREATE POLICY cat_write ON public.event_categories FOR ALL TO authenticated
  USING (public.has_perm(org_id, 'events.manage')) WITH CHECK (public.has_perm(org_id, 'events.manage'));

-- Événements : lecture seule en direct, écriture via RPC save_event / delete_event
GRANT SELECT ON public.events, public.event_teams, public.event_participants TO authenticated;
CREATE POLICY events_read ON public.events FOR SELECT TO authenticated USING (public.can_view_event(id));
CREATE POLICY event_teams_read ON public.event_teams FOR SELECT TO authenticated USING (public.can_view_event(event_id));
CREATE POLICY event_part_read ON public.event_participants FOR SELECT TO authenticated USING (public.can_view_event(event_id));

-- Disponibilités : chacun écrit les siennes ; lecture selon can_view_availability
GRANT SELECT, INSERT, UPDATE, DELETE ON public.availability_slots TO authenticated;
CREATE POLICY av_read ON public.availability_slots FOR SELECT TO authenticated USING (public.can_view_availability(org_id, user_id));
CREATE POLICY av_write ON public.availability_slots FOR ALL TO authenticated
  USING (user_id = auth.uid() AND public.is_org_member(org_id))
  WITH CHECK (user_id = auth.uid() AND public.is_org_member(org_id));

-- Compositions
GRANT SELECT, INSERT, UPDATE, DELETE ON public.compositions TO authenticated;
CREATE POLICY comp_read ON public.compositions FOR SELECT TO authenticated USING (public.can_access_team(team_id));
CREATE POLICY comp_write ON public.compositions FOR ALL TO authenticated
  USING (public.has_perm(org_id, 'compositions.manage', team_id))
  WITH CHECK (public.has_perm(org_id, 'compositions.manage', team_id));

-- Matchs
GRANT SELECT, INSERT, UPDATE, DELETE ON public.matches TO authenticated;
CREATE POLICY matches_read ON public.matches FOR SELECT TO authenticated USING (public.can_access_team(team_id));
CREATE POLICY matches_write ON public.matches FOR ALL TO authenticated
  USING (public.has_perm(org_id, 'matches.manage', team_id))
  WITH CHECK (public.has_perm(org_id, 'matches.manage', team_id));

-- Tâches
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tasks TO authenticated;
CREATE POLICY tasks_read ON public.tasks FOR SELECT TO authenticated
  USING (public.can_view_item(org_id, team_id, audience) OR public.is_task_assignee(id) OR created_by = auth.uid());
CREATE POLICY tasks_insert ON public.tasks FOR INSERT TO authenticated
  WITH CHECK (public.has_perm(org_id, 'tasks.manage', team_id)
              OR (public.is_staff(org_id) AND (team_id IS NULL OR public.can_access_team(team_id))));
CREATE POLICY tasks_update ON public.tasks FOR UPDATE TO authenticated
  USING (public.has_perm(org_id, 'tasks.manage', team_id) OR created_by = auth.uid() OR public.is_task_assignee(id))
  WITH CHECK (public.has_perm(org_id, 'tasks.manage', team_id) OR created_by = auth.uid() OR public.is_task_assignee(id));
CREATE POLICY tasks_delete ON public.tasks FOR DELETE TO authenticated
  USING (public.has_perm(org_id, 'tasks.manage', team_id) OR created_by = auth.uid());

GRANT SELECT, INSERT, DELETE ON public.task_assignees TO authenticated;
CREATE POLICY ta_read ON public.task_assignees FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = task_id));   -- hérite de la RLS de tasks
CREATE POLICY ta_write ON public.task_assignees FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = task_id
                 AND (public.has_perm(t.org_id, 'tasks.manage', t.team_id) OR t.created_by = auth.uid())))
  WITH CHECK (EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = task_id
                 AND (public.has_perm(t.org_id, 'tasks.manage', t.team_id) OR t.created_by = auth.uid())
                 AND EXISTS (SELECT 1 FROM public.org_members m WHERE m.org_id = t.org_id AND m.user_id = task_assignees.user_id)));

-- Documents
GRANT SELECT, INSERT, UPDATE, DELETE ON public.docs TO authenticated;
CREATE POLICY docs_read ON public.docs FOR SELECT TO authenticated
  USING (public.can_view_item(org_id, team_id, audience) OR created_by = auth.uid());
CREATE POLICY docs_insert ON public.docs FOR INSERT TO authenticated
  WITH CHECK (public.has_perm(org_id, 'docs.manage', team_id)
              OR (public.is_staff(org_id) AND (team_id IS NULL OR public.can_access_team(team_id))));
CREATE POLICY docs_update ON public.docs FOR UPDATE TO authenticated
  USING (public.has_perm(org_id, 'docs.manage', team_id) OR created_by = auth.uid())
  WITH CHECK (public.has_perm(org_id, 'docs.manage', team_id) OR created_by = auth.uid());
CREATE POLICY docs_delete ON public.docs FOR DELETE TO authenticated
  USING (public.has_perm(org_id, 'docs.manage', team_id) OR created_by = auth.uid());

-- ════════════════════════════════════════════════════════════════
-- RPC — planning
-- ════════════════════════════════════════════════════════════════

-- Création / modification d'un événement + équipes + convocations, en une transaction
-- p: { id?, title, category_id?, starts_at, ends_at, location?, link_url?, description?, status?,
--      team_ids: [], participant_ids?: [] (null = tout le roster des équipes) }
CREATE OR REPLACE FUNCTION public.save_event(p_org uuid, p jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_teams uuid[]; v_old_teams uuid[]; v_people uuid[];
BEGIN
  SELECT coalesce(array_agg(DISTINCT x::uuid), '{}') INTO v_teams FROM jsonb_array_elements_text(coalesce(p -> 'team_ids', '[]')) x;
  IF EXISTS (SELECT 1 FROM unnest(v_teams) t WHERE NOT EXISTS (SELECT 1 FROM public.teams WHERE id = t AND org_id = p_org)) THEN
    RAISE EXCEPTION 'invalid_team';
  END IF;
  IF NOT public.can_manage_event(p_org, v_teams) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF (p ->> 'category_id') IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.event_categories WHERE id = (p ->> 'category_id')::uuid AND org_id = p_org) THEN
    RAISE EXCEPTION 'invalid_category';
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO public.events (org_id, category_id, title, starts_at, ends_at, location, link_url, description, status, created_by)
    VALUES (p_org, nullif(p ->> 'category_id', '')::uuid, btrim(p ->> 'title'), (p ->> 'starts_at')::timestamptz,
            (p ->> 'ends_at')::timestamptz, nullif(btrim(p ->> 'location'), ''), nullif(btrim(p ->> 'link_url'), ''),
            nullif(btrim(p ->> 'description'), ''), coalesce(p ->> 'status', 'scheduled'), auth.uid())
    RETURNING id INTO v_id;
    PERFORM public.log_activity(p_org, 'events.insert', v_id, p ->> 'title', '{}', v_teams[1]);
  ELSE
    SELECT coalesce(array_agg(team_id), '{}') INTO v_old_teams FROM public.event_teams WHERE event_id = v_id;
    IF NOT EXISTS (SELECT 1 FROM public.events WHERE id = v_id AND org_id = p_org) THEN RAISE EXCEPTION 'event_not_found'; END IF;
    IF NOT public.can_manage_event(p_org, v_old_teams) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
    UPDATE public.events SET
      category_id = nullif(p ->> 'category_id', '')::uuid, title = btrim(p ->> 'title'),
      starts_at = (p ->> 'starts_at')::timestamptz, ends_at = (p ->> 'ends_at')::timestamptz,
      location = nullif(btrim(p ->> 'location'), ''), link_url = nullif(btrim(p ->> 'link_url'), ''),
      description = nullif(btrim(p ->> 'description'), ''), status = coalesce(p ->> 'status', status), updated_at = now()
    WHERE id = v_id;
    DELETE FROM public.event_teams WHERE event_id = v_id;
    PERFORM public.log_activity(p_org, 'events.update', v_id, p ->> 'title', '{}', v_teams[1]);
  END IF;

  INSERT INTO public.event_teams (event_id, team_id) SELECT v_id, t FROM unnest(v_teams) t;

  -- Convocations : liste explicite (membres de la structure uniquement) ou roster complet des équipes
  IF p ? 'participant_ids' AND jsonb_typeof(p -> 'participant_ids') = 'array' THEN
    SELECT coalesce(array_agg(DISTINCT x::uuid), '{}') INTO v_people
    FROM jsonb_array_elements_text(p -> 'participant_ids') x
    WHERE EXISTS (SELECT 1 FROM public.org_members m WHERE m.org_id = p_org AND m.user_id = x::uuid);
  ELSE
    SELECT coalesce(array_agg(DISTINCT user_id), '{}') INTO v_people FROM public.team_members WHERE team_id = ANY (v_teams);
  END IF;
  DELETE FROM public.event_participants WHERE event_id = v_id AND NOT (user_id = ANY (v_people));
  INSERT INTO public.event_participants (event_id, user_id)
  SELECT v_id, u FROM unnest(v_people) u ON CONFLICT DO NOTHING;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_event(p_event uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid; v_teams uuid[]; v_title text;
BEGIN
  SELECT org_id, title INTO v_org, v_title FROM public.events WHERE id = p_event;
  IF v_org IS NULL THEN RAISE EXCEPTION 'event_not_found'; END IF;
  SELECT coalesce(array_agg(team_id), '{}') INTO v_teams FROM public.event_teams WHERE event_id = p_event;
  IF NOT public.can_manage_event(v_org, v_teams) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  DELETE FROM public.events WHERE id = p_event;
  PERFORM public.log_activity(v_org, 'events.delete', p_event, v_title);
END;
$$;

-- Réponse à une convocation
CREATE OR REPLACE FUNCTION public.respond_event(p_event uuid, p_response text, p_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF p_response NOT IN ('accepted', 'declined', 'maybe', 'pending') THEN RAISE EXCEPTION 'invalid_response'; END IF;
  UPDATE public.event_participants
     SET response = p_response, note = left(nullif(btrim(p_note), ''), 140), responded_at = now()
   WHERE event_id = p_event AND user_id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'not_invited'; END IF;
END;
$$;

-- Pointage de présence (gestionnaires de l'événement)
CREATE OR REPLACE FUNCTION public.set_attendance(p_event uuid, p_user uuid, p_attendance text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid; v_teams uuid[];
BEGIN
  IF p_attendance IS NOT NULL AND p_attendance NOT IN ('present', 'late', 'absent', 'excused') THEN RAISE EXCEPTION 'invalid_attendance'; END IF;
  SELECT org_id INTO v_org FROM public.events WHERE id = p_event;
  SELECT coalesce(array_agg(team_id), '{}') INTO v_teams FROM public.event_teams WHERE event_id = p_event;
  IF v_org IS NULL OR NOT public.can_manage_event(v_org, v_teams) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  UPDATE public.event_participants SET attendance = p_attendance WHERE event_id = p_event AND user_id = p_user;
END;
$$;

-- Événements d'une période, avec équipes, catégorie et convocations (une seule requête)
CREATE OR REPLACE FUNCTION public.list_events(p_org uuid, p_from timestamptz, p_to timestamptz, p_team uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT public.is_org_member(p_org) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF p_to - p_from > interval '400 days' THEN RAISE EXCEPTION 'range_too_large'; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', e.id, 'title', e.title, 'starts_at', e.starts_at, 'ends_at', e.ends_at, 'location', e.location,
      'link_url', e.link_url, 'description', e.description, 'status', e.status, 'category_id', e.category_id,
      'created_by', e.created_by,
      'team_ids', coalesce((SELECT jsonb_agg(et.team_id) FROM public.event_teams et WHERE et.event_id = e.id), '[]'::jsonb),
      'participants', coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', ep.user_id, 'response', ep.response,
                                  'note', ep.note, 'attendance', ep.attendance))
                                FROM public.event_participants ep WHERE ep.event_id = e.id), '[]'::jsonb),
      'can_manage', public.can_manage_event(e.org_id, coalesce((SELECT array_agg(team_id) FROM public.event_teams WHERE event_id = e.id), '{}')))
      ORDER BY e.starts_at)
    FROM public.events e
    WHERE e.org_id = p_org AND e.starts_at < p_to AND e.ends_at > p_from
      AND public.can_view_event(e.id)
      AND (p_team IS NULL OR EXISTS (SELECT 1 FROM public.event_teams et WHERE et.event_id = e.id AND et.team_id = p_team))
  ), '[]'::jsonb);
END;
$$;

-- ── Disponibilités : enregistrement par lot ────────────────────
-- p_slots : [{ "slot_start": "...", "status": "available" | "unavailable" | null (= effacer) }]
CREATE OR REPLACE FUNCTION public.save_availability(p_org uuid, p_slots jsonb)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s jsonb; n int := 0;
BEGIN
  IF NOT public.is_org_member(p_org) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF jsonb_array_length(p_slots) > 24 * 14 THEN RAISE EXCEPTION 'too_many_slots'; END IF;
  FOR s IN SELECT * FROM jsonb_array_elements(p_slots) LOOP
    IF (s ->> 'status') IS NULL THEN
      DELETE FROM public.availability_slots
       WHERE org_id = p_org AND user_id = auth.uid() AND slot_start = (s ->> 'slot_start')::timestamptz;
    ELSE
      INSERT INTO public.availability_slots (org_id, user_id, slot_start, status)
      VALUES (p_org, auth.uid(), date_trunc('hour', (s ->> 'slot_start')::timestamptz), s ->> 'status')
      ON CONFLICT (org_id, user_id, slot_start) DO UPDATE SET status = EXCLUDED.status, updated_at = now();
    END IF;
    n := n + 1;
  END LOOP;
  RETURN n;
END;
$$;

-- ── Statistiques d'une équipe ───────────────────────────────────
CREATE OR REPLACE FUNCTION public.team_stats(p_team uuid, p_since timestamptz DEFAULT now() - interval '90 days')
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid;
BEGIN
  SELECT org_id INTO v_org FROM public.teams WHERE id = p_team;
  IF v_org IS NULL OR NOT public.can_access_team(p_team) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'matches', (
      SELECT jsonb_build_object(
        'total', count(*),
        'wins', count(*) FILTER (WHERE score_us > score_them),
        'losses', count(*) FILTER (WHERE score_us < score_them),
        'draws', count(*) FILTER (WHERE score_us = score_them))
      FROM public.matches WHERE team_id = p_team AND played_at >= p_since AND score_us IS NOT NULL AND score_them IS NOT NULL),
    'by_kind', coalesce((
      SELECT jsonb_object_agg(kind, jsonb_build_object('total', total, 'wins', wins)) FROM (
        SELECT kind, count(*) total, count(*) FILTER (WHERE score_us > score_them) wins
        FROM public.matches WHERE team_id = p_team AND played_at >= p_since AND score_us IS NOT NULL GROUP BY kind) k), '{}'::jsonb),
    'by_map', coalesce((
      SELECT jsonb_agg(jsonb_build_object('map', map, 'total', total, 'wins', wins) ORDER BY total DESC) FROM (
        SELECT map, count(*) total, count(*) FILTER (WHERE score_us > score_them) wins
        FROM public.matches WHERE team_id = p_team AND played_at >= p_since AND map IS NOT NULL AND score_us IS NOT NULL GROUP BY map) m), '[]'::jsonb),
    'by_composition', coalesce((
      SELECT jsonb_agg(jsonb_build_object('composition_id', composition_id, 'name', name, 'total', total, 'wins', wins) ORDER BY total DESC) FROM (
        SELECT m.composition_id, c.name, count(*) total, count(*) FILTER (WHERE m.score_us > m.score_them) wins
        FROM public.matches m JOIN public.compositions c ON c.id = m.composition_id
        WHERE m.team_id = p_team AND m.played_at >= p_since AND m.score_us IS NOT NULL GROUP BY m.composition_id, c.name) c), '[]'::jsonb),
    -- Présence aux événements passés de l'équipe
    'attendance', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'user_id', user_id, 'invited', invited, 'accepted', accepted, 'declined', declined, 'no_answer', no_answer,
        'present', present, 'late', late, 'absent', absent, 'checked', checked))
      FROM (
        SELECT ep.user_id, count(*) invited,
               count(*) FILTER (WHERE ep.response = 'accepted') accepted,
               count(*) FILTER (WHERE ep.response = 'declined') declined,
               count(*) FILTER (WHERE ep.response = 'pending') no_answer,
               count(*) FILTER (WHERE ep.attendance = 'present') present,
               count(*) FILTER (WHERE ep.attendance = 'late') late,
               count(*) FILTER (WHERE ep.attendance = 'absent') absent,
               count(*) FILTER (WHERE ep.attendance IS NOT NULL) checked
        FROM public.event_participants ep
        JOIN public.events e ON e.id = ep.event_id
        JOIN public.event_teams et ON et.event_id = e.id AND et.team_id = p_team
        JOIN public.team_members tm ON tm.team_id = p_team AND tm.user_id = ep.user_id
        WHERE e.starts_at >= p_since AND e.starts_at < now() AND e.status <> 'cancelled'
        GROUP BY ep.user_id) a), '[]'::jsonb)
  );
END;
$$;

-- ── Droits d'exécution ──────────────────────────────────────────
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.save_event(uuid, jsonb), public.delete_event(uuid), public.respond_event(uuid, text, text),
  public.set_attendance(uuid, uuid, text), public.list_events(uuid, timestamptz, timestamptz, uuid),
  public.save_availability(uuid, jsonb), public.team_stats(uuid, timestamptz),
  public.can_view_event(uuid), public.can_manage_event(uuid, uuid[]), public.can_view_availability(uuid, uuid),
  public.can_view_item(uuid, uuid, text), public.is_task_assignee(uuid)
TO authenticated;
-- (re)donne à anon ce que 001 lui accordait
GRANT EXECUTE ON FUNCTION public.invitation_preview(text), public.paywall_enabled(), public.is_org_member(uuid) TO anon;
