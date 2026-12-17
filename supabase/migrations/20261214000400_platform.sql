-- ════════════════════════════════════════════════════════════════
-- E-Team Manager — espaces d'équipe privés, pools, coaching, gestion d'équipe
--
-- Principe : la structure (organisation) a un espace d'administration ; chaque
-- équipe a son propre espace privé (planning, dispos, compos, pools, stats,
-- coaching, effectif, tâches, documents). Un joueur ne voit que ses équipes.
-- ════════════════════════════════════════════════════════════════

-- ── Nouvelle permission : coaching ───────────────────────────────
INSERT INTO public.permission_catalog (key, category, sort, team_scopable) VALUES
  ('coaching.manage', 'competitive', 30, true)
ON CONFLICT (key) DO UPDATE SET category = EXCLUDED.category, sort = EXCLUDED.sort, team_scopable = EXCLUDED.team_scopable;

CREATE OR REPLACE FUNCTION public.team_role_perms(p_team_role text)
RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_team_role
    WHEN 'manager' THEN ARRAY['roster.manage','events.manage','availability.view','compositions.manage','matches.manage','coaching.manage','tasks.manage','docs.manage','teams.view']
    WHEN 'coach'   THEN ARRAY['events.manage','availability.view','compositions.manage','matches.manage','coaching.manage','tasks.manage','docs.manage','teams.view']
    WHEN 'analyst' THEN ARRAY['availability.view','compositions.manage','matches.manage','coaching.manage','docs.manage','teams.view']
    WHEN 'staff'   THEN ARRAY['availability.view','tasks.manage','teams.view']
    ELSE ARRAY['teams.view']   -- joueur / remplaçant : l'espace de son équipe, rien d'autre
  END
$$;

-- ── Visibilité des équipes : seulement celles auxquelles on a accès ──
DROP POLICY IF EXISTS teams_read ON public.teams;
CREATE POLICY teams_read ON public.teams FOR SELECT TO authenticated
  USING (public.can_access_team(id) OR public.has_perm(org_id, 'teams.manage'));

DROP POLICY IF EXISTS team_members_read ON public.team_members;

-- Espace d'administration : rôle de structure avec au moins une permission
-- (propriétaire, admin, rôle personnalisé). Les managers / coachs d'équipe
-- gèrent leur équipe depuis l'espace de l'équipe.
CREATE OR REPLACE FUNCTION public.has_admin_area(p_org uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public.mfa_satisfied() AND EXISTS (
    SELECT 1 FROM public.org_members m JOIN public.org_roles r ON r.id = m.role_id
    WHERE m.org_id = p_org AND m.user_id = auth.uid()
      AND (r.system_key IN ('owner', 'admin') OR cardinality(r.permissions) > 0))
$$;

-- Deux membres partagent-ils une équipe ? (ou je les vois au titre de mes droits)
CREATE OR REPLACE FUNCTION public.can_see_member(p_org uuid, p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p_user = auth.uid()
      OR public.has_admin_area(p_org)
      OR EXISTS (SELECT 1 FROM public.team_members tm
                 WHERE tm.org_id = p_org AND tm.user_id = p_user AND public.can_access_team(tm.team_id))
$$;

-- Les membres d'équipe : visibles de ceux qui ont accès à l'équipe (ou de l'administration)
CREATE POLICY team_members_read ON public.team_members FOR SELECT TO authenticated
  USING (public.can_access_team(team_id) OR public.has_admin_area(org_id) OR user_id = auth.uid());

-- ── Contexte de structure : n'expose que les équipes accessibles ──
CREATE OR REPLACE FUNCTION public.org_context(p_org uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v jsonb; v_admin boolean := public.has_admin_area(p_org);
BEGIN
  IF NOT public.is_org_member(p_org) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  SELECT jsonb_build_object(
    'org', to_jsonb(o) - 'owner_id' || jsonb_build_object('is_owner', o.owner_id = auth.uid()),
    'plan', to_jsonb(p) - 'external_price_id',
    'paywall_enabled', public.paywall_enabled(),
    'usage', jsonb_build_object(
      'teams', (SELECT count(*) FROM public.teams WHERE org_id = p_org AND archived_at IS NULL),
      'members', (SELECT count(*) FROM public.org_members WHERE org_id = p_org)),
    'role', (SELECT jsonb_build_object('id', r.id, 'name', r.name, 'key', r.system_key, 'color', r.color, 'team_scope', m.team_scope)
             FROM public.org_members m JOIN public.org_roles r ON r.id = m.role_id
             WHERE m.org_id = p_org AND m.user_id = auth.uid()),
    'perms', to_jsonb(public.effective_perms(p_org, NULL)),
    'is_staff', public.is_staff(p_org),
    'admin_area', v_admin,
    'mfa', jsonb_build_object('aal2', public.session_is_aal2(), 'required', o.require_mfa),
    'teams', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', t.id, 'name', t.name, 'tag', t.tag, 'logo_url', t.logo_url, 'color', t.color,
               'description', t.description, 'announcement', t.announcement, 'announcement_at', t.announcement_at,
               'archived', t.archived_at IS NOT NULL, 'sort', t.sort,
               'game', jsonb_build_object('id', g.id, 'slug', g.slug, 'name', g.name, 'short_name', g.short_name,
                                          'color', g.color, 'team_size', g.team_size, 'positions', g.positions, 'maps', g.maps,
                                          'ranks', g.ranks, 'config', g.config, 'has_characters', jsonb_array_length(g.characters) > 0),
               'my_role', (SELECT team_role FROM public.team_members WHERE team_id = t.id AND user_id = auth.uid()),
               'perms', to_jsonb(public.effective_perms(p_org, t.id)))
             ORDER BY t.archived_at NULLS FIRST, t.sort, t.name)
      FROM public.teams t JOIN public.games g ON g.id = t.game_id
      WHERE t.org_id = p_org AND (public.can_access_team(t.id) OR (v_admin AND public.has_perm(p_org, 'teams.manage')))), '[]'::jsonb)
  ) INTO v
  FROM public.organizations o JOIN public.plans p ON p.id = o.plan_id
  WHERE o.id = p_org;
  RETURN v;
END;
$$;

-- ── Annuaire : un joueur ne voit que les membres de ses équipes ────
CREATE OR REPLACE FUNCTION public.org_directory(p_org uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT public.is_org_member(p_org) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'user_id', m.user_id, 'display_name', pr.display_name, 'avatar_url', pr.avatar_url,
      'game_accounts', pr.game_accounts, 'title', m.title, 'joined_at', m.joined_at,
      'role_id', m.role_id, 'role_name', r.name, 'role_key', r.system_key, 'role_color', r.color,
      'team_scope', m.team_scope,
      'email', CASE WHEN public.has_perm(p_org, 'members.manage') THEN u.email END,
      -- seules les équipes visibles par l'appelant sont listées
      'teams', coalesce((SELECT jsonb_agg(jsonb_build_object('team_id', tm.team_id, 'team_role', tm.team_role,
                                                             'position', tm.position, 'ign', tm.ign, 'joined_at', tm.joined_at))
                         FROM public.team_members tm
                         WHERE tm.org_id = p_org AND tm.user_id = m.user_id AND public.can_access_team(tm.team_id)), '[]'::jsonb))
      ORDER BY r.sort, pr.display_name)
    FROM public.org_members m
    JOIN public.org_roles r ON r.id = m.role_id
    JOIN public.profiles pr ON pr.id = m.user_id
    JOIN auth.users u ON u.id = m.user_id
    WHERE m.org_id = p_org AND public.can_see_member(p_org, m.user_id)), '[]'::jsonb);
END;
$$;

-- ── Tâches / documents : l'espace « structure » (sans équipe) est réservé à l'administration ──
CREATE OR REPLACE FUNCTION public.can_view_item(p_org uuid, p_team uuid, p_audience text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public.is_org_member(p_org) AND (
    CASE WHEN p_team IS NULL THEN public.has_admin_area(p_org)
         ELSE public.can_access_team(p_team)
              AND (p_audience = 'all' OR public.has_admin_area(p_org)
                   OR EXISTS (SELECT 1 FROM public.team_members WHERE team_id = p_team AND user_id = auth.uid()
                              AND team_role IN ('manager', 'coach', 'analyst', 'staff')))
    END)
$$;

-- Création de tâche : droit sur l'équipe, ou espace d'administration pour la structure
DROP POLICY IF EXISTS tasks_insert ON public.tasks;
CREATE POLICY tasks_insert ON public.tasks FOR INSERT TO authenticated
  WITH CHECK (public.has_perm(org_id, 'tasks.manage', team_id)
              OR (team_id IS NULL AND public.has_admin_area(org_id))
              OR (team_id IS NOT NULL AND public.can_access_team(team_id)
                  AND EXISTS (SELECT 1 FROM public.team_members WHERE team_id = tasks.team_id AND user_id = auth.uid()
                              AND team_role IN ('manager', 'coach', 'analyst', 'staff'))));

DROP POLICY IF EXISTS docs_insert ON public.docs;
CREATE POLICY docs_insert ON public.docs FOR INSERT TO authenticated
  WITH CHECK (public.has_perm(org_id, 'docs.manage', team_id)
              OR (team_id IS NULL AND public.has_admin_area(org_id))
              OR (team_id IS NOT NULL AND public.can_access_team(team_id)
                  AND EXISTS (SELECT 1 FROM public.team_members WHERE team_id = docs.team_id AND user_id = auth.uid()
                              AND team_role IN ('manager', 'coach', 'analyst', 'staff'))));

-- Événements « structure » (sans équipe) : visibles de tous les membres ; les autres, des équipes concernées
CREATE OR REPLACE FUNCTION public.can_view_event(p_event uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.events e WHERE e.id = p_event AND public.is_org_member(e.org_id) AND (
      NOT EXISTS (SELECT 1 FROM public.event_teams et WHERE et.event_id = e.id)
      OR EXISTS (SELECT 1 FROM public.event_teams et WHERE et.event_id = e.id AND public.can_access_team(et.team_id))
      OR EXISTS (SELECT 1 FROM public.event_participants p WHERE p.event_id = e.id AND p.user_id = auth.uid())
      OR (public.has_admin_area(e.org_id) AND public.has_perm(e.org_id, 'events.manage'))))
$$;

-- Disponibilités : soi-même, un coéquipier, ou availability.view sur une de ses équipes
CREATE OR REPLACE FUNCTION public.can_view_availability(p_org uuid, p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p_user = auth.uid()
      OR public.has_perm(p_org, 'availability.view')
      OR EXISTS (SELECT 1 FROM public.team_members tm
                 WHERE tm.org_id = p_org AND tm.user_id = p_user
                   AND (public.has_perm(p_org, 'availability.view', tm.team_id)
                        OR EXISTS (SELECT 1 FROM public.team_members me WHERE me.team_id = tm.team_id AND me.user_id = auth.uid())))
$$;

-- ── Fiche d'équipe : annonce + description modifiables par le manager ──
ALTER TABLE public.teams
  ADD COLUMN IF NOT EXISTS announcement    text CHECK (char_length(announcement) <= 1000),
  ADD COLUMN IF NOT EXISTS announcement_at timestamptz;
ALTER TABLE public.team_members
  ADD COLUMN IF NOT EXISTS joined_at timestamptz NOT NULL DEFAULT now();

CREATE OR REPLACE FUNCTION public.update_team_space(p_team uuid, p_description text, p_announcement text,
                                                   p_color text DEFAULT NULL, p_logo_url text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid; v_old text;
BEGIN
  SELECT org_id, announcement INTO v_org, v_old FROM public.teams WHERE id = p_team;
  IF v_org IS NULL OR NOT public.has_perm(v_org, 'roster.manage', p_team) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF p_color IS NOT NULL AND p_color !~ '^#[0-9A-Fa-f]{6}$' THEN RAISE EXCEPTION 'invalid_color'; END IF;
  IF nullif(btrim(p_logo_url), '') IS NOT NULL AND p_logo_url !~* '^https://' THEN RAISE EXCEPTION 'invalid_url'; END IF;
  UPDATE public.teams SET
    description = left(nullif(btrim(p_description), ''), 300),
    announcement = left(nullif(btrim(p_announcement), ''), 1000),
    announcement_at = CASE WHEN coalesce(nullif(btrim(p_announcement), ''), '') IS DISTINCT FROM coalesce(v_old, '') THEN now() ELSE announcement_at END,
    color = coalesce(p_color, color),
    logo_url = CASE WHEN p_logo_url IS NULL THEN logo_url ELSE nullif(btrim(p_logo_url), '') END
  WHERE id = p_team;
  PERFORM public.log_activity(v_org, 'teams.space', p_team, (SELECT name FROM public.teams WHERE id = p_team), '{}', p_team);
END;
$$;

-- Notes internes de l'équipe (manager / staff de l'équipe uniquement)
CREATE TABLE public.team_notes (
  team_id    uuid PRIMARY KEY REFERENCES public.teams(id) ON DELETE CASCADE,
  org_id     uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  body       text NOT NULL DEFAULT '' CHECK (char_length(body) <= 20000),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.team_notes ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON public.team_notes TO authenticated;
CREATE TRIGGER check_team_org BEFORE INSERT OR UPDATE ON public.team_notes FOR EACH ROW EXECUTE FUNCTION public.tg_check_team_org();
CREATE POLICY tnotes_all ON public.team_notes FOR ALL TO authenticated
  USING (public.has_perm(org_id, 'roster.manage', team_id) OR public.has_perm(org_id, 'coaching.manage', team_id))
  WITH CHECK (public.has_perm(org_id, 'roster.manage', team_id) OR public.has_perm(org_id, 'coaching.manage', team_id));
CREATE TRIGGER stamp BEFORE INSERT OR UPDATE ON public.team_notes FOR EACH ROW EXECUTE FUNCTION public.tg_stamp_author();

-- ── Compositions : alternatives, côtés, notes par onglet ───────────
-- slots : [{ position, side?, user_id, pick, alts: [pick|null…] , order? }]
-- bans  : [{ side: 'us'|'them', slot, pick }]
ALTER TABLE public.compositions
  ADD COLUMN IF NOT EXISTS side       text CHECK (side IS NULL OR side ~ '^[a-z_]{1,16}$'),
  ADD COLUMN IF NOT EXISTS notes_tabs jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(notes_tabs) = 'object' AND pg_column_size(notes_tabs) <= 40000);
ALTER TABLE public.compositions DROP CONSTRAINT IF EXISTS compositions_slots_check;
ALTER TABLE public.compositions ADD CONSTRAINT compositions_slots_check
  CHECK (jsonb_typeof(slots) = 'array' AND jsonb_array_length(slots) <= 12 AND pg_column_size(slots) <= 20000);

-- Matchs : côté de départ, placement (battle royale)
ALTER TABLE public.matches
  ADD COLUMN IF NOT EXISTS side      text CHECK (side IS NULL OR side ~ '^[a-z_]{1,16}$'),
  ADD COLUMN IF NOT EXISTS placement int  CHECK (placement BETWEEN 1 AND 100),
  ADD COLUMN IF NOT EXISTS kills     int  CHECK (kills BETWEEN 0 AND 999);

-- ── Pools de personnages par joueur et par jeu ────────────────────
CREATE TABLE public.pool_entries (
  org_id     uuid NOT NULL,
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  game_id    uuid NOT NULL REFERENCES public.games(id) ON DELETE CASCADE,
  char_id    text NOT NULL CHECK (char_id ~ '^[a-z0-9-]{1,40}$'),
  tier       text NOT NULL CHECK (tier IN ('S', 'A', 'B', 'C')),
  sort       int  NOT NULL DEFAULT 0 CHECK (sort BETWEEN 0 AND 1000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id, game_id, char_id),
  FOREIGN KEY (org_id, user_id) REFERENCES public.org_members(org_id, user_id) ON DELETE CASCADE
);
CREATE INDEX ON public.pool_entries (org_id, game_id);
ALTER TABLE public.pool_entries ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pool_entries TO authenticated;

-- Modifier le pool d'un joueur : lui-même, ou un manager d'une de ses équipes
CREATE OR REPLACE FUNCTION public.can_edit_pool(p_org uuid, p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT (p_user = auth.uid() AND public.is_org_member(p_org))
      OR public.has_perm(p_org, 'roster.manage')
      OR EXISTS (SELECT 1 FROM public.team_members tm WHERE tm.org_id = p_org AND tm.user_id = p_user
                 AND public.has_perm(p_org, 'roster.manage', tm.team_id))
$$;
-- Lecture : le joueur, l'administration, ou les équipes de CE jeu dont il fait partie
CREATE POLICY pool_read ON public.pool_entries FOR SELECT TO authenticated USING (
  user_id = auth.uid() OR public.has_admin_area(org_id)
  OR EXISTS (SELECT 1 FROM public.team_members tm JOIN public.teams t ON t.id = tm.team_id
             WHERE tm.org_id = pool_entries.org_id AND tm.user_id = pool_entries.user_id
               AND t.game_id = pool_entries.game_id AND public.can_access_team(t.id)));
CREATE POLICY pool_write ON public.pool_entries FOR ALL TO authenticated
  USING (public.can_edit_pool(org_id, user_id)) WITH CHECK (public.can_edit_pool(org_id, user_id));

-- Le personnage doit exister dans le catalogue du jeu
CREATE OR REPLACE FUNCTION public.tg_pool_check()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.games g, jsonb_array_elements(g.characters) c
                 WHERE g.id = NEW.game_id AND c ->> 'id' = NEW.char_id) THEN
    RAISE EXCEPTION 'unknown_character';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
CREATE TRIGGER pool_check BEFORE INSERT OR UPDATE ON public.pool_entries FOR EACH ROW EXECUTE FUNCTION public.tg_pool_check();

-- Remplace le pool d'un joueur pour un jeu, en une fois
CREATE OR REPLACE FUNCTION public.save_pool(p_org uuid, p_user uuid, p_game uuid, p_entries jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE e jsonb; i int := 0;
BEGIN
  IF NOT public.can_edit_pool(p_org, p_user) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(p_entries) <> 'array' OR jsonb_array_length(p_entries) > 80 THEN RAISE EXCEPTION 'invalid_pool'; END IF;
  DELETE FROM public.pool_entries WHERE org_id = p_org AND user_id = p_user AND game_id = p_game;
  FOR e IN SELECT * FROM jsonb_array_elements(p_entries) LOOP
    i := i + 1;
    INSERT INTO public.pool_entries (org_id, user_id, game_id, char_id, tier, sort)
    VALUES (p_org, p_user, p_game, e ->> 'char_id', e ->> 'tier', i)
    ON CONFLICT DO NOTHING;
  END LOOP;
END;
$$;

-- Catalogue de personnages d'un jeu (chargé à la demande : la liste LoL est longue)
CREATE OR REPLACE FUNCTION public.game_characters(p_game uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('characters', characters, 'roles', character_roles) FROM public.games WHERE id = p_game AND is_active
$$;

-- ── Coaching : notes de VOD review, axes de travail ───────────────
CREATE TABLE public.coaching_notes (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  team_id    uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  player_id  uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  kind       text NOT NULL DEFAULT 'review' CHECK (kind IN ('review', 'goal', 'note')),
  -- team : toute l'équipe · player : le joueur concerné + staff · staff : staff uniquement
  visibility text NOT NULL DEFAULT 'team' CHECK (visibility IN ('team', 'player', 'staff')),
  title      text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  body       text NOT NULL DEFAULT '' CHECK (char_length(body) <= 8000),
  vod_url    text CHECK (vod_url IS NULL OR vod_url ~* '^https?://'),
  status     text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (visibility <> 'player' OR player_id IS NOT NULL)
);
CREATE INDEX ON public.coaching_notes (team_id, created_at DESC);
ALTER TABLE public.coaching_notes ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.coaching_notes TO authenticated;
CREATE TRIGGER check_team_org BEFORE INSERT OR UPDATE ON public.coaching_notes FOR EACH ROW EXECUTE FUNCTION public.tg_check_team_org();
CREATE TRIGGER stamp BEFORE INSERT OR UPDATE ON public.coaching_notes FOR EACH ROW EXECUTE FUNCTION public.tg_stamp_author();
CREATE POLICY coach_read ON public.coaching_notes FOR SELECT TO authenticated USING (
  public.has_perm(org_id, 'coaching.manage', team_id)
  OR (public.can_access_team(team_id) AND (visibility = 'team' OR (visibility = 'player' AND player_id = auth.uid()))));
CREATE POLICY coach_write ON public.coaching_notes FOR ALL TO authenticated
  USING (public.has_perm(org_id, 'coaching.manage', team_id))
  WITH CHECK (public.has_perm(org_id, 'coaching.manage', team_id)
              AND (player_id IS NULL OR EXISTS (SELECT 1 FROM public.team_members WHERE team_id = coaching_notes.team_id AND user_id = coaching_notes.player_id)));
-- Le joueur concerné peut marquer un axe de travail comme fait
CREATE OR REPLACE FUNCTION public.set_coaching_status(p_id uuid, p_status text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n public.coaching_notes;
BEGIN
  SELECT * INTO n FROM public.coaching_notes WHERE id = p_id;
  IF NOT FOUND OR p_status NOT IN ('open', 'done') THEN RAISE EXCEPTION 'not_found'; END IF;
  IF NOT (public.has_perm(n.org_id, 'coaching.manage', n.team_id)
          OR (n.player_id = auth.uid() AND public.can_access_team(n.team_id))) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  UPDATE public.coaching_notes SET status = p_status, updated_at = now() WHERE id = p_id;
END;
$$;

-- ── Invitations par un manager d'équipe (pour SES équipes) ────────
CREATE OR REPLACE FUNCTION public.create_invitation(p_org uuid, p_role uuid, p_teams jsonb DEFAULT '[]'::jsonb,
                                                    p_email text DEFAULT NULL, p_max_uses int DEFAULT 1,
                                                    p_days int DEFAULT 7, p_label text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_token text; v_key text; v_me text; v_clean jsonb := '[]'::jsonb; a jsonb;
  v_full boolean := public.has_perm(p_org, 'members.manage');
BEGIN
  IF NOT v_full AND NOT public.is_org_member(p_org) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  SELECT system_key INTO v_key FROM public.org_roles WHERE id = p_role AND org_id = p_org;
  IF NOT FOUND THEN RAISE EXCEPTION 'role_not_found'; END IF;
  IF v_key = 'owner' THEN RAISE EXCEPTION 'use_transfer_ownership'; END IF;
  SELECT r.system_key INTO v_me FROM public.org_members m JOIN public.org_roles r ON r.id = m.role_id
   WHERE m.org_id = p_org AND m.user_id = auth.uid();
  IF v_key = 'admin' AND v_me <> 'owner' THEN RAISE EXCEPTION 'owner_only' USING ERRCODE = '42501'; END IF;
  -- Sans members.manage : rôle « membre » uniquement, et au moins une équipe gérée
  IF NOT v_full THEN
    IF v_key IS DISTINCT FROM 'member' OR jsonb_array_length(coalesce(p_teams, '[]'::jsonb)) = 0 THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF (SELECT count(*) FROM public.invitations WHERE org_id = p_org AND revoked_at IS NULL AND expires_at > now()) >= 100 THEN
    RAISE EXCEPTION 'too_many_invitations';
  END IF;

  FOR a IN SELECT * FROM jsonb_array_elements(coalesce(p_teams, '[]'::jsonb)) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.teams WHERE id = (a ->> 'team_id')::uuid AND org_id = p_org) THEN
      RAISE EXCEPTION 'invalid_team';
    END IF;
    IF coalesce(a ->> 'team_role', 'player') NOT IN ('player', 'substitute', 'coach', 'analyst', 'manager', 'staff') THEN
      RAISE EXCEPTION 'invalid_team_role';
    END IF;
    IF NOT v_full AND NOT public.has_perm(p_org, 'roster.manage', (a ->> 'team_id')::uuid) THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
    END IF;
    IF a ->> 'team_role' = 'manager' AND NOT v_full AND NOT public.has_perm(p_org, 'teams.manage', (a ->> 'team_id')::uuid) THEN
      RAISE EXCEPTION 'forbidden_manager' USING ERRCODE = '42501';
    END IF;
    v_clean := v_clean || jsonb_build_array(jsonb_build_object(
      'team_id', a ->> 'team_id', 'team_role', coalesce(a ->> 'team_role', 'player'),
      'position', left(nullif(a ->> 'position', ''), 32)));
  END LOOP;

  v_token := translate(encode(decode(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'hex'), 'base64'), '+/=', '-_');
  INSERT INTO public.invitations (org_id, token_hash, label, email, role_id, team_assignments, max_uses, expires_at, created_by)
  VALUES (p_org, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), nullif(btrim(p_label), ''),
          nullif(lower(btrim(p_email)), ''), p_role, v_clean,
          greatest(1, least(coalesce(p_max_uses, 1), 500)),
          now() + make_interval(days => greatest(1, least(coalesce(p_days, 7), 90))), auth.uid());
  PERFORM public.log_activity(p_org, 'invitations.create', NULL, coalesce(p_label, p_email));
  RETURN v_token;
END;
$$;

DROP POLICY IF EXISTS invitations_read ON public.invitations;
CREATE POLICY invitations_read ON public.invitations FOR SELECT TO authenticated
  USING (public.has_perm(org_id, 'members.manage') OR (created_by = auth.uid() AND public.is_org_member(org_id)));

CREATE OR REPLACE FUNCTION public.revoke_invitation(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid; v_by uuid;
BEGIN
  SELECT org_id, created_by INTO v_org, v_by FROM public.invitations WHERE id = p_id;
  IF v_org IS NULL OR NOT (public.has_perm(v_org, 'members.manage') OR (v_by = auth.uid() AND public.is_org_member(v_org))) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  UPDATE public.invitations SET revoked_at = now() WHERE id = p_id AND revoked_at IS NULL;
END;
$$;

-- ── Vue d'ensemble de l'administration ────────────────────────────
CREATE OR REPLACE FUNCTION public.admin_overview(p_org uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT public.has_admin_area(p_org) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'teams', (SELECT count(*) FROM public.teams WHERE org_id = p_org AND archived_at IS NULL),
    'members', (SELECT count(*) FROM public.org_members WHERE org_id = p_org),
    'players', (SELECT count(DISTINCT user_id) FROM public.team_members WHERE org_id = p_org AND team_role IN ('player', 'substitute')),
    'events_7d', (SELECT count(*) FROM public.events WHERE org_id = p_org AND status <> 'cancelled'
                  AND starts_at >= date_trunc('day', now()) AND starts_at < date_trunc('day', now()) + interval '7 days'),
    'open_tasks', (SELECT count(*) FROM public.tasks WHERE org_id = p_org AND status <> 'done'),
    'pending_invitations', (SELECT count(*) FROM public.invitations WHERE org_id = p_org AND revoked_at IS NULL
                            AND expires_at > now() AND uses < max_uses),
    -- Points à traiter
    'teams_without_manager', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) ORDER BY t.sort, t.name)
      FROM public.teams t WHERE t.org_id = p_org AND t.archived_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.team_members tm WHERE tm.team_id = t.id AND tm.team_role = 'manager')), '[]'::jsonb),
    'teams_incomplete', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'players', x.n, 'size', g.team_size) ORDER BY t.sort, t.name)
      FROM public.teams t JOIN public.games g ON g.id = t.game_id
      CROSS JOIN LATERAL (SELECT count(*) n FROM public.team_members tm WHERE tm.team_id = t.id AND tm.team_role = 'player') x
      WHERE t.org_id = p_org AND t.archived_at IS NULL AND x.n < g.team_size), '[]'::jsonb),
    'members_without_team', (SELECT count(*) FROM public.org_members m JOIN public.org_roles r ON r.id = m.role_id
      WHERE m.org_id = p_org AND r.system_key = 'member' AND cardinality(r.permissions) = 0
        AND NOT EXISTS (SELECT 1 FROM public.team_members tm WHERE tm.org_id = p_org AND tm.user_id = m.user_id)),
    'teams_no_event', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) ORDER BY t.sort, t.name)
      FROM public.teams t WHERE t.org_id = p_org AND t.archived_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.event_teams et JOIN public.events e ON e.id = et.event_id
                        WHERE et.team_id = t.id AND e.status <> 'cancelled'
                          AND e.starts_at >= now() AND e.starts_at < now() + interval '7 days')), '[]'::jsonb)
  );
END;
$$;

-- Taux de réponse / présence par événement (supervision)
CREATE OR REPLACE FUNCTION public.events_report(p_org uuid, p_from timestamptz, p_to timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT (public.has_admin_area(p_org) AND public.has_perm_any(p_org, 'events.manage')) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_to - p_from > interval '400 days' THEN RAISE EXCEPTION 'range_too_large'; END IF;
  RETURN coalesce((SELECT jsonb_agg(x ORDER BY x ->> 'starts_at' DESC) FROM (
    SELECT jsonb_build_object('id', e.id, 'title', e.title, 'starts_at', e.starts_at, 'ends_at', e.ends_at, 'status', e.status,
      'category_id', e.category_id,
      'teams', coalesce((SELECT jsonb_agg(et.team_id) FROM public.event_teams et WHERE et.event_id = e.id), '[]'::jsonb),
      'invited', (SELECT count(*) FROM public.event_participants p WHERE p.event_id = e.id),
      'answered', (SELECT count(*) FROM public.event_participants p WHERE p.event_id = e.id AND p.response <> 'pending'),
      'accepted', (SELECT count(*) FROM public.event_participants p WHERE p.event_id = e.id AND p.response = 'accepted'),
      'checked', (SELECT count(*) FROM public.event_participants p WHERE p.event_id = e.id AND p.attendance IS NOT NULL),
      'present', (SELECT count(*) FROM public.event_participants p WHERE p.event_id = e.id AND p.attendance IN ('present', 'late'))) x
    FROM public.events e
    WHERE e.org_id = p_org AND e.starts_at >= p_from AND e.starts_at < p_to AND public.can_view_event(e.id)) s), '[]'::jsonb);
END;
$$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.invitation_preview(text), public.paywall_enabled(), public.is_org_member(uuid) TO anon;
GRANT EXECUTE ON FUNCTION public.has_admin_area(uuid), public.can_see_member(uuid, uuid), public.update_team_space(uuid, text, text, text, text),
  public.can_edit_pool(uuid, uuid), public.save_pool(uuid, uuid, uuid, jsonb), public.game_characters(uuid),
  public.set_coaching_status(uuid, text), public.admin_overview(uuid), public.events_report(uuid, timestamptz, timestamptz)
  TO authenticated;

-- ── Une équipe ne peut être créée que sur un jeu proposé ─────────────
CREATE OR REPLACE FUNCTION public.tg_team_game_check()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.game_id IS DISTINCT FROM OLD.game_id THEN
    IF NOT EXISTS (SELECT 1 FROM public.games WHERE id = NEW.game_id AND is_active AND (org_id IS NULL OR org_id = NEW.org_id)) THEN
      RAISE EXCEPTION 'invalid_game';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER team_game_check BEFORE INSERT OR UPDATE OF game_id ON public.teams FOR EACH ROW EXECUTE FUNCTION public.tg_team_game_check();
REVOKE EXECUTE ON FUNCTION public.tg_team_game_check() FROM PUBLIC, anon;

-- ── Versions des compositions (comme sur la plateforme Kensei) ──────
-- Chaque modification conserve l'état précédent (30 dernières versions par composition).
CREATE TABLE public.composition_versions (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  composition_id uuid NOT NULL REFERENCES public.compositions(id) ON DELETE CASCADE,
  team_id        uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  snapshot       jsonb NOT NULL,
  saved_by       uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  saved_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON public.composition_versions (composition_id, saved_at DESC);
ALTER TABLE public.composition_versions ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.composition_versions TO authenticated;
CREATE POLICY cver_read ON public.composition_versions FOR SELECT TO authenticated USING (public.can_access_team(team_id));

CREATE OR REPLACE FUNCTION public.tg_composition_version()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF (OLD.name, OLD.map, OLD.status, OLD.side, OLD.slots, OLD.bans, OLD.notes_tabs)
     IS DISTINCT FROM (NEW.name, NEW.map, NEW.status, NEW.side, NEW.slots, NEW.bans, NEW.notes_tabs) THEN
    INSERT INTO public.composition_versions (composition_id, team_id, snapshot, saved_by)
    VALUES (OLD.id, OLD.team_id, jsonb_build_object('name', OLD.name, 'map', OLD.map, 'status', OLD.status, 'side', OLD.side,
            'slots', OLD.slots, 'bans', OLD.bans, 'notes_tabs', OLD.notes_tabs), auth.uid());
    DELETE FROM public.composition_versions WHERE composition_id = OLD.id AND id NOT IN (
      SELECT id FROM public.composition_versions WHERE composition_id = OLD.id ORDER BY saved_at DESC, id DESC LIMIT 30);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER composition_version AFTER UPDATE ON public.compositions FOR EACH ROW EXECUTE FUNCTION public.tg_composition_version();

-- ── Pools : les jeux à bibliothèque officielle (config.live) acceptent les nouveaux personnages ──
CREATE OR REPLACE FUNCTION public.tg_pool_check()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.char_id !~ '^[a-z0-9][a-z0-9-]{0,39}$' THEN RAISE EXCEPTION 'unknown_character'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.games g WHERE g.id = NEW.game_id
                 AND (coalesce((g.config ->> 'live')::boolean, false)
                      OR EXISTS (SELECT 1 FROM jsonb_array_elements(g.characters) c WHERE c ->> 'id' = NEW.char_id))) THEN
    RAISE EXCEPTION 'unknown_character';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- ── Disponibilités : un manager peut saisir celles des joueurs de son équipe (comme sur Kensei) ──
DROP FUNCTION IF EXISTS public.save_availability(uuid, jsonb);
CREATE OR REPLACE FUNCTION public.save_availability(p_org uuid, p_slots jsonb, p_user uuid DEFAULT NULL)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s jsonb; n int := 0; v_user uuid := coalesce(p_user, auth.uid());
BEGIN
  IF NOT public.is_org_member(p_org) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF v_user <> auth.uid() AND NOT (
       public.has_perm(p_org, 'roster.manage')
       OR EXISTS (SELECT 1 FROM public.team_members tm WHERE tm.org_id = p_org AND tm.user_id = v_user
                  AND public.has_perm(p_org, 'roster.manage', tm.team_id))) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.org_members WHERE org_id = p_org AND user_id = v_user) THEN RAISE EXCEPTION 'not_member'; END IF;
  IF jsonb_typeof(p_slots) <> 'array' OR jsonb_array_length(p_slots) > 24 * 14 THEN RAISE EXCEPTION 'too_many_slots'; END IF;
  FOR s IN SELECT * FROM jsonb_array_elements(p_slots) LOOP
    IF (s ->> 'status') IS NULL THEN
      DELETE FROM public.availability_slots
       WHERE org_id = p_org AND user_id = v_user AND slot_start = (s ->> 'slot_start')::timestamptz;
    ELSE
      INSERT INTO public.availability_slots (org_id, user_id, slot_start, status)
      VALUES (p_org, v_user, date_trunc('hour', (s ->> 'slot_start')::timestamptz), s ->> 'status')
      ON CONFLICT (org_id, user_id, slot_start) DO UPDATE SET status = EXCLUDED.status, updated_at = now();
    END IF;
    n := n + 1;
  END LOOP;
  RETURN n;
END;
$$;

-- ── Logos : fichiers dans Supabase Storage (bucket « logos », lecture publique) ──
-- Chemins : <org_id>/org/<fichier> (logo de la structure) · <org_id>/teams/<team_id>/<fichier>
-- logo_url peut contenir une URL https ou une référence « storage:logos/<chemin> ».
ALTER TABLE public.organizations DROP CONSTRAINT IF EXISTS organizations_logo_url_check;
ALTER TABLE public.organizations ADD CONSTRAINT organizations_logo_url_check
  CHECK (logo_url IS NULL OR logo_url ~* '^https://' OR logo_url ~ '^storage:logos/[0-9a-f-]{36}/org/[A-Za-z0-9._-]{1,80}$');
ALTER TABLE public.teams DROP CONSTRAINT IF EXISTS teams_logo_url_check;
ALTER TABLE public.teams ADD CONSTRAINT teams_logo_url_check
  CHECK (logo_url IS NULL OR logo_url ~* '^https://' OR logo_url ~ '^storage:logos/[0-9a-f-]{36}/teams/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,80}$');

-- Droit d'écrire un fichier de logo à ce chemin (utilisé par les règles du bucket)
CREATE OR REPLACE FUNCTION public.can_write_logo(p_name text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE parts text[] := string_to_array(p_name, '/'); v_org uuid; v_team uuid;
BEGIN
  IF p_name !~ '^[0-9a-f-]{36}/(org/[A-Za-z0-9._-]{1,80}|teams/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,80})$' THEN RETURN false; END IF;
  v_org := parts[1]::uuid;
  IF parts[2] = 'org' THEN RETURN public.has_perm(v_org, 'org.manage'); END IF;
  v_team := parts[3]::uuid;
  RETURN EXISTS (SELECT 1 FROM public.teams WHERE id = v_team AND org_id = v_org)
     AND (public.has_perm(v_org, 'teams.manage', v_team) OR public.has_perm(v_org, 'roster.manage', v_team));
END;
$$;
GRANT EXECUTE ON FUNCTION public.can_write_logo(text) TO authenticated;

-- update_team_space accepte aussi un logo stocké
CREATE OR REPLACE FUNCTION public.update_team_space(p_team uuid, p_description text, p_announcement text,
                                                   p_color text DEFAULT NULL, p_logo_url text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid; v_old text;
BEGIN
  SELECT org_id, announcement INTO v_org, v_old FROM public.teams WHERE id = p_team;
  IF v_org IS NULL OR NOT public.has_perm(v_org, 'roster.manage', p_team) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF p_color IS NOT NULL AND p_color !~ '^#[0-9A-Fa-f]{6}$' THEN RAISE EXCEPTION 'invalid_color'; END IF;
  IF nullif(btrim(p_logo_url), '') IS NOT NULL AND p_logo_url !~* '^https://'
     AND p_logo_url NOT LIKE 'storage:logos/' || v_org || '/teams/' || p_team || '/%' THEN RAISE EXCEPTION 'invalid_url'; END IF;
  UPDATE public.teams SET
    description = left(nullif(btrim(p_description), ''), 300),
    announcement = left(nullif(btrim(p_announcement), ''), 1000),
    announcement_at = CASE WHEN coalesce(nullif(btrim(p_announcement), ''), '') IS DISTINCT FROM coalesce(v_old, '') THEN now() ELSE announcement_at END,
    color = coalesce(p_color, color),
    logo_url = CASE WHEN p_logo_url IS NULL THEN logo_url ELSE nullif(btrim(p_logo_url), '') END
  WHERE id = p_team;
  PERFORM public.log_activity(v_org, 'teams.space', p_team, (SELECT name FROM public.teams WHERE id = p_team), '{}', p_team);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.tg_composition_version(), public.tg_pool_check() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_availability(uuid, jsonb, uuid) TO authenticated;
