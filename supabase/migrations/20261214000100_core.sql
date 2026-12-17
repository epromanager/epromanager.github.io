-- ════════════════════════════════════════════════════════════════
-- E-Team Manager — 001 · Socle multi-structures
--
-- Modèle :
--   organizations (la structure, ex. « Kensei »)
--     ├─ org_roles      rôles dynamiques (propriétaire, admin, membre + rôles perso)
--     ├─ org_members    qui fait partie de la structure, avec quel rôle
--     ├─ teams          équipes par jeu (LoL, Valorant…)
--     │    └─ team_members  roster + rôle dans l'équipe (joueur, coach…)
--     └─ invitations    liens d'invitation ciblés (rôle + équipes)
--
-- Sécurité :
--   • RLS activée partout ; anon ne lit que le catalogue public (offres, jeux, permissions).
--   • Toute décision de droit passe par public.has_perm() (SECURITY DEFINER, search_path figé).
--   • Les écritures sensibles (structure, membres, rôles, invitations) passent par des RPC
--     qui valident tout côté serveur.
--   • Paywall : public.has_feature() / public.check_limit() — désactivés tant que
--     app_settings.billing.paywall_enabled = false.
-- ════════════════════════════════════════════════════════════════

-- ── Réglages globaux & offres (paywall) ─────────────────────────
CREATE TABLE public.app_settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.plans (
  id                  text PRIMARY KEY CHECK (id ~ '^[a-z0-9_]{2,32}$'),
  name                text NOT NULL,
  sort                int  NOT NULL DEFAULT 0,
  price_monthly_cents int  CHECK (price_monthly_cents IS NULL OR price_monthly_cents >= 0),
  price_yearly_cents  int  CHECK (price_yearly_cents  IS NULL OR price_yearly_cents  >= 0),
  currency            text NOT NULL DEFAULT 'EUR',
  -- limites : { "max_teams": 3, ... } ; null = illimité
  limits              jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- fonctionnalités : { "custom_roles": true, ... }
  features            jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_public           boolean NOT NULL DEFAULT true,
  -- identifiant côté prestataire de paiement (Stripe price id…), rempli plus tard
  external_price_id   text
);

-- Catalogue des permissions (affiché dynamiquement dans l'éditeur de rôles)
CREATE TABLE public.permission_catalog (
  key       text PRIMARY KEY CHECK (key ~ '^[a-z_]+\.[a-z_]+$'),
  category  text NOT NULL,
  sort      int  NOT NULL DEFAULT 0,
  team_scopable boolean NOT NULL DEFAULT true
);

-- ── Profils ─────────────────────────────────────────────────────
CREATE TABLE public.profiles (
  id           uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name text NOT NULL DEFAULT '' CHECK (char_length(display_name) <= 40),
  avatar_url   text CHECK (avatar_url IS NULL OR avatar_url ~* '^https://'),
  locale       text NOT NULL DEFAULT 'fr' CHECK (locale ~ '^[a-z]{2}(-[A-Z]{2})?$'),
  timezone     text NOT NULL DEFAULT 'Europe/Paris' CHECK (char_length(timezone) <= 64),
  -- comptes de jeu : { "riot": "Name#TAG", "steam": "..." }
  game_accounts jsonb NOT NULL DEFAULT '{}'::jsonb
               CHECK (jsonb_typeof(game_accounts) = 'object' AND pg_column_size(game_accounts) <= 4000),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO public.profiles (id, display_name, locale)
  VALUES (
    NEW.id,
    left(coalesce(nullif(btrim(NEW.raw_user_meta_data ->> 'display_name'), ''), split_part(coalesce(NEW.email, ''), '@', 1), 'Player'), 40),
    CASE WHEN (NEW.raw_user_meta_data ->> 'locale') ~ '^[a-z]{2}$' THEN NEW.raw_user_meta_data ->> 'locale' ELSE 'fr' END
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ── Structures ──────────────────────────────────────────────────
CREATE TABLE public.organizations (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 60),
  slug          text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9](-?[a-z0-9])*$' AND char_length(slug) BETWEEN 2 AND 40),
  tag           text CHECK (tag IS NULL OR tag ~ '^[A-Za-z0-9]{1,6}$'),
  description   text CHECK (char_length(description) <= 500),
  logo_url      text CHECK (logo_url IS NULL OR logo_url ~* '^https://'),
  accent_color  text NOT NULL DEFAULT '#FF6B1A' CHECK (accent_color ~ '^#[0-9A-Fa-f]{6}$'),
  timezone      text NOT NULL DEFAULT 'Europe/Paris' CHECK (char_length(timezone) <= 64),
  -- Exige la double authentification pour toute action de gestion
  require_mfa   boolean NOT NULL DEFAULT false,
  plan_id       text NOT NULL DEFAULT 'free' REFERENCES public.plans(id),
  plan_renews_at timestamptz,
  owner_id      uuid NOT NULL REFERENCES auth.users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.org_roles (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 40),
  description text CHECK (char_length(description) <= 200),
  color       text NOT NULL DEFAULT '#8B8B98' CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  permissions text[] NOT NULL DEFAULT '{}',
  system_key  text CHECK (system_key IN ('owner', 'admin', 'member')),
  sort        int NOT NULL DEFAULT 100,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, system_key)
);
CREATE INDEX ON public.org_roles (org_id);

CREATE TABLE public.org_members (
  org_id     uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role_id    uuid NOT NULL REFERENCES public.org_roles(id),
  -- null = le rôle s'applique à toutes les équipes ; sinon uniquement à celles-ci
  team_scope uuid[],
  title      text CHECK (char_length(title) <= 40),
  joined_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id)
);
CREATE INDEX ON public.org_members (user_id);

-- ── Jeux (catalogue global + jeux personnalisés d'une structure) ─
CREATE TABLE public.games (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  slug       text NOT NULL CHECK (slug ~ '^[a-z0-9-]{2,32}$'),
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  short_name text CHECK (char_length(short_name) <= 8),
  color      text NOT NULL DEFAULT '#8B8B98' CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  team_size  int  NOT NULL DEFAULT 5 CHECK (team_size BETWEEN 1 AND 12),
  positions  jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{ "key": "top", "label": "Top" }]
  maps       jsonb NOT NULL DEFAULT '[]'::jsonb,   -- ["Ascent", "Bind"]
  -- Spécialisation par jeu (voir 20261214000300_seed.sql)
  characters      jsonb NOT NULL DEFAULT '[]'::jsonb, -- [{ "id": "jett", "name": "Jett", "role": "duelist" }]
  character_roles jsonb NOT NULL DEFAULT '[]'::jsonb, -- [{ "key": "duelist", "label": "Duelist", "color": "#..." }]
  ranks           jsonb NOT NULL DEFAULT '[]'::jsonb, -- ["Iron", "Bronze", …]
  config          jsonb NOT NULL DEFAULT '{}'::jsonb, -- éditeur de compositions, libellés, liens de profil
  sort       int  NOT NULL DEFAULT 100,
  is_active  boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX games_global_slug ON public.games (slug) WHERE org_id IS NULL;
CREATE UNIQUE INDEX games_org_slug ON public.games (org_id, slug) WHERE org_id IS NOT NULL;

-- ── Équipes ─────────────────────────────────────────────────────
CREATE TABLE public.teams (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  game_id     uuid NOT NULL REFERENCES public.games(id),
  name        text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 50),
  tag         text CHECK (tag IS NULL OR tag ~ '^[A-Za-z0-9]{1,6}$'),
  description text CHECK (char_length(description) <= 300),
  logo_url    text CHECK (logo_url IS NULL OR logo_url ~* '^https://'),
  color       text CHECK (color IS NULL OR color ~ '^#[0-9A-Fa-f]{6}$'),
  sort        int NOT NULL DEFAULT 100,
  archived_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON public.teams (org_id);

CREATE TABLE public.team_members (
  team_id    uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  org_id     uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  team_role  text NOT NULL DEFAULT 'player'
             CHECK (team_role IN ('player', 'substitute', 'coach', 'analyst', 'manager', 'staff')),
  position   text CHECK (char_length(position) <= 32),
  ign        text CHECK (char_length(ign) <= 40),   -- pseudo en jeu
  joined_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (team_id, user_id),
  FOREIGN KEY (org_id, user_id) REFERENCES public.org_members(org_id, user_id) ON DELETE CASCADE
);
CREATE INDEX ON public.team_members (user_id);
CREATE INDEX ON public.team_members (org_id);

-- L'org_id d'une ligne de roster doit être celui de l'équipe
CREATE OR REPLACE FUNCTION public.team_members_sync_org()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  SELECT org_id INTO NEW.org_id FROM public.teams WHERE id = NEW.team_id;
  IF NEW.org_id IS NULL THEN RAISE EXCEPTION 'team_not_found'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER team_members_sync_org BEFORE INSERT OR UPDATE OF team_id ON public.team_members
  FOR EACH ROW EXECUTE FUNCTION public.team_members_sync_org();

-- ── Invitations ─────────────────────────────────────────────────
CREATE TABLE public.invitations (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id           uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  token_hash       text NOT NULL UNIQUE,                 -- sha256 du jeton (le jeton brut n'est jamais stocké)
  label            text CHECK (char_length(label) <= 60),
  email            text CHECK (email IS NULL OR email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role_id          uuid NOT NULL REFERENCES public.org_roles(id) ON DELETE CASCADE,
  team_assignments jsonb NOT NULL DEFAULT '[]'::jsonb,  -- [{ "team_id", "team_role", "position" }]
  max_uses         int NOT NULL DEFAULT 1 CHECK (max_uses BETWEEN 1 AND 500),
  uses             int NOT NULL DEFAULT 0,
  expires_at       timestamptz NOT NULL DEFAULT now() + interval '7 days',
  revoked_at       timestamptz,
  created_by       uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON public.invitations (org_id);

-- ════════════════════════════════════════════════════════════════
-- Fonctions de droits
-- ════════════════════════════════════════════════════════════════

-- Paywall actif ?
CREATE OR REPLACE FUNCTION public.paywall_enabled()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce((SELECT (value ->> 'paywall_enabled')::boolean FROM public.app_settings WHERE key = 'billing'), false)
$$;

-- Fonctionnalité incluse dans l'offre de la structure (toujours vrai si paywall désactivé)
CREATE OR REPLACE FUNCTION public.has_feature(p_org uuid, p_feature text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT NOT public.paywall_enabled()
      OR coalesce((SELECT (p.features ->> p_feature)::boolean
                   FROM public.organizations o JOIN public.plans p ON p.id = o.plan_id
                   WHERE o.id = p_org), false)
$$;

-- Lève une erreur « plan_limit:<clé> » si l'ajout dépasse la limite de l'offre
CREATE OR REPLACE FUNCTION public.check_limit(p_org uuid, p_limit text, p_current bigint)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_max bigint;
BEGIN
  IF NOT public.paywall_enabled() THEN RETURN; END IF;
  SELECT (p.limits ->> p_limit)::bigint INTO v_max
  FROM public.organizations o JOIN public.plans p ON p.id = o.plan_id WHERE o.id = p_org;
  IF v_max IS NOT NULL AND p_current >= v_max THEN
    RAISE EXCEPTION 'plan_limit:%', p_limit USING ERRCODE = 'P0001', HINT = v_max::text;
  END IF;
END;
$$;

-- ── Double authentification (A2F) ──────────────────────────────
-- Session « forte » : la session a été validée avec un code A2F (aal2).
CREATE OR REPLACE FUNCTION public.session_is_aal2()
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
$$;

-- Un utilisateur qui a activé l'A2F doit l'avoir validée pour accéder aux données.
CREATE OR REPLACE FUNCTION public.mfa_satisfied()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public.session_is_aal2() OR NOT EXISTS (
    SELECT 1 FROM auth.mfa_factors WHERE user_id = auth.uid() AND status = 'verified')
$$;

CREATE OR REPLACE FUNCTION public.is_org_member(p_org uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public.mfa_satisfied()
     AND EXISTS (SELECT 1 FROM public.org_members WHERE org_id = p_org AND user_id = auth.uid())
$$;

-- Permissions données implicitement par un rôle dans une équipe
CREATE OR REPLACE FUNCTION public.team_role_perms(p_team_role text)
RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_team_role
    WHEN 'manager' THEN ARRAY['roster.manage','events.manage','availability.view','compositions.manage','matches.manage','tasks.manage','docs.manage','teams.view']
    WHEN 'coach'   THEN ARRAY['events.manage','availability.view','compositions.manage','matches.manage','tasks.manage','docs.manage','teams.view']
    WHEN 'analyst' THEN ARRAY['availability.view','compositions.manage','matches.manage','docs.manage','teams.view']
    WHEN 'staff'   THEN ARRAY['availability.view','teams.view']
    ELSE ARRAY['teams.view']   -- joueur / remplaçant : voit l'espace de son équipe
  END
$$;

-- Droit central. p_team = null → action au niveau de la structure.
CREATE OR REPLACE FUNCTION public.has_perm(p_org uuid, p_perm text, p_team uuid DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_key text; v_perms text[]; v_scope uuid[];
  v_trole text;
BEGIN
  IF v_uid IS NULL OR p_org IS NULL OR NOT public.mfa_satisfied() THEN RETURN false; END IF;
  -- Structure qui exige l'A2F : aucune action de gestion sans session validée par code
  IF p_perm NOT IN ('teams.view', 'availability.view') AND NOT public.session_is_aal2()
     AND EXISTS (SELECT 1 FROM public.organizations WHERE id = p_org AND require_mfa) THEN
    RETURN false;
  END IF;
  SELECT r.system_key, r.permissions, m.team_scope INTO v_key, v_perms, v_scope
  FROM public.org_members m JOIN public.org_roles r ON r.id = m.role_id
  WHERE m.org_id = p_org AND m.user_id = v_uid;
  IF NOT FOUND THEN RETURN false; END IF;

  IF v_key = 'owner' THEN RETURN true; END IF;
  IF v_key = 'admin' THEN RETURN p_perm NOT IN ('org.delete', 'billing.manage'); END IF;
  IF p_perm IN ('org.delete', 'billing.manage') THEN RETURN false; END IF;

  -- Rôle de structure (éventuellement limité à certaines équipes)
  IF p_perm = ANY (v_perms) THEN
    IF v_scope IS NULL THEN RETURN true; END IF;
    IF p_team IS NOT NULL AND p_team = ANY (v_scope) THEN RETURN true; END IF;
  END IF;

  -- Rôle dans l'équipe
  IF p_team IS NOT NULL THEN
    SELECT team_role INTO v_trole FROM public.team_members WHERE team_id = p_team AND user_id = v_uid;
    IF FOUND AND p_perm = ANY (public.team_role_perms(v_trole)) THEN RETURN true; END IF;
  END IF;
  RETURN false;
END;
$$;

-- A-t-on la permission sur au moins une équipe (ou au niveau structure) ?
CREATE OR REPLACE FUNCTION public.has_perm_any(p_org uuid, p_perm text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public.has_perm(p_org, p_perm, NULL)
      OR EXISTS (SELECT 1 FROM public.teams t WHERE t.org_id = p_org AND public.has_perm(p_org, p_perm, t.id))
$$;

-- Accès à l'espace interne d'une équipe
CREATE OR REPLACE FUNCTION public.can_access_team(p_team uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.teams t WHERE t.id = p_team AND public.has_perm(t.org_id, 'teams.view', t.id))
$$;

-- « Staff » = toute personne qui a au moins une responsabilité
CREATE OR REPLACE FUNCTION public.is_staff(p_org uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.org_members m JOIN public.org_roles r ON r.id = m.role_id
    WHERE m.org_id = p_org AND m.user_id = auth.uid()
      AND (r.system_key IN ('owner', 'admin') OR cardinality(r.permissions) > 0)
  ) OR EXISTS (
    SELECT 1 FROM public.team_members WHERE org_id = p_org AND user_id = auth.uid()
      AND team_role IN ('manager', 'coach', 'analyst', 'staff')
  )
$$;

-- Deux utilisateurs partagent-ils une structure ? (visibilité des profils)
CREATE OR REPLACE FUNCTION public.shares_org_with(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p_user = auth.uid() OR EXISTS (
    SELECT 1 FROM public.org_members a JOIN public.org_members b ON b.org_id = a.org_id
    WHERE a.user_id = auth.uid() AND b.user_id = p_user
  )
$$;

-- Liste des permissions effectives (pour l'interface)
CREATE OR REPLACE FUNCTION public.effective_perms(p_org uuid, p_team uuid DEFAULT NULL)
RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(array_agg(k ORDER BY k), '{}')
  FROM (SELECT key AS k FROM public.permission_catalog UNION SELECT 'org.delete' UNION SELECT 'billing.manage') c
  WHERE public.has_perm(p_org, c.k, p_team)
$$;

-- ════════════════════════════════════════════════════════════════
-- Journal d'activité (rempli par triggers et RPC)
-- ════════════════════════════════════════════════════════════════
CREATE TABLE public.activity_log (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id     uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  team_id    uuid,
  actor_id   uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  action     text NOT NULL,          -- ex. "events.insert", "members.role"
  entity_id  uuid,
  label      text,                   -- titre lisible de l'objet
  details    jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON public.activity_log (org_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.log_activity(p_org uuid, p_action text, p_entity uuid DEFAULT NULL,
                                               p_label text DEFAULT NULL, p_details jsonb DEFAULT '{}'::jsonb,
                                               p_team uuid DEFAULT NULL)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO public.activity_log (org_id, team_id, actor_id, action, entity_id, label, details)
  VALUES (p_org, p_team, auth.uid(), p_action, p_entity, left(p_label, 120), coalesce(p_details, '{}'::jsonb))
$$;

-- Trigger générique : journalise insert / update / delete d'une table qui a org_id
CREATE OR REPLACE FUNCTION public.tg_log_activity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r jsonb; v_label text; v_team uuid;
BEGIN
  r := to_jsonb(CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END);
  v_label := coalesce(r ->> 'title', r ->> 'name', r ->> 'opponent', r ->> 'label');
  v_team := CASE WHEN TG_TABLE_NAME = 'teams' THEN (r ->> 'id')::uuid ELSE (r ->> 'team_id')::uuid END;
  -- Ignore les mises à jour sans changement visible
  IF TG_OP = 'UPDATE' AND to_jsonb(OLD) - 'updated_at' = to_jsonb(NEW) - 'updated_at' THEN RETURN NULL; END IF;
  -- Ne journalise pas les lignes d'une structure en cours de suppression
  IF NOT EXISTS (SELECT 1 FROM public.organizations WHERE id = (r ->> 'org_id')::uuid) THEN RETURN NULL; END IF;
  INSERT INTO public.activity_log (org_id, team_id, actor_id, action, entity_id, label)
  VALUES ((r ->> 'org_id')::uuid, v_team, auth.uid(), TG_TABLE_NAME || '.' || lower(TG_OP),
          (r ->> 'id')::uuid, left(v_label, 120));
  RETURN NULL;
END;
$$;
CREATE TRIGGER log_teams AFTER INSERT OR UPDATE OR DELETE ON public.teams
  FOR EACH ROW EXECUTE FUNCTION public.tg_log_activity();

-- ════════════════════════════════════════════════════════════════
-- Limites d'offre (déclenchées seulement si le paywall est actif)
-- ════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.tg_limit_teams()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public.check_limit(NEW.org_id, 'max_teams',
    (SELECT count(*) FROM public.teams WHERE org_id = NEW.org_id AND archived_at IS NULL));
  RETURN NEW;
END;
$$;
CREATE TRIGGER limit_teams BEFORE INSERT ON public.teams FOR EACH ROW EXECUTE FUNCTION public.tg_limit_teams();

CREATE OR REPLACE FUNCTION public.tg_limit_members()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public.check_limit(NEW.org_id, 'max_members',
    (SELECT count(*) FROM public.org_members WHERE org_id = NEW.org_id));
  RETURN NEW;
END;
$$;
CREATE TRIGGER limit_members BEFORE INSERT ON public.org_members FOR EACH ROW EXECUTE FUNCTION public.tg_limit_members();

CREATE OR REPLACE FUNCTION public.tg_touch_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at := now(); RETURN NEW; END; $$;
-- Garde-fous sur la mise à jour d'une structure
CREATE OR REPLACE FUNCTION public.tg_org_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;   -- service_role / migrations
  IF NEW.require_mfa IS DISTINCT FROM OLD.require_mfa AND NOT public.session_is_aal2() THEN
    RAISE EXCEPTION 'mfa_required_to_change' USING ERRCODE = '42501';
  END IF;
  IF (NEW.logo_url IS DISTINCT FROM OLD.logo_url) AND NEW.logo_url IS NOT NULL AND NOT public.has_feature(NEW.id, 'branding') THEN
    RAISE EXCEPTION 'feature_locked:branding';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER org_guard BEFORE UPDATE ON public.organizations FOR EACH ROW EXECUTE FUNCTION public.tg_org_guard();
CREATE TRIGGER touch_org BEFORE UPDATE ON public.organizations FOR EACH ROW EXECUTE FUNCTION public.tg_touch_updated_at();
CREATE TRIGGER touch_profile BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.tg_touch_updated_at();

-- ════════════════════════════════════════════════════════════════
-- RLS
-- ════════════════════════════════════════════════════════════════
ALTER TABLE public.app_settings       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plans              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permission_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organizations      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.org_roles          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.org_members        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.games              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teams              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_members       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invitations        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_log       ENABLE ROW LEVEL SECURITY;

-- Par défaut, on retire tout et on rend explicitement ce qui est nécessaire
REVOKE ALL ON public.app_settings, public.plans, public.permission_catalog, public.profiles,
  public.organizations, public.org_roles, public.org_members, public.games, public.teams,
  public.team_members, public.invitations, public.activity_log FROM PUBLIC, anon, authenticated;

-- Catalogue public (page Offres visible sans compte)
GRANT SELECT ON public.plans, public.permission_catalog TO anon, authenticated;
CREATE POLICY plans_read ON public.plans FOR SELECT USING (is_public);
CREATE POLICY perm_catalog_read ON public.permission_catalog FOR SELECT USING (true);
GRANT SELECT ON public.app_settings TO anon, authenticated;
CREATE POLICY settings_read ON public.app_settings FOR SELECT USING (key IN ('billing', 'public'));

-- Profils
GRANT SELECT, UPDATE ON public.profiles TO authenticated;
CREATE POLICY profiles_read ON public.profiles FOR SELECT TO authenticated USING (public.shares_org_with(id));
CREATE POLICY profiles_update ON public.profiles FOR UPDATE TO authenticated USING (id = auth.uid()) WITH CHECK (id = auth.uid());

-- Structures : lecture par les membres, modification via droit org.manage (colonnes limitées)
GRANT SELECT ON public.organizations TO authenticated;
GRANT UPDATE (name, tag, description, logo_url, accent_color, timezone, require_mfa) ON public.organizations TO authenticated;
CREATE POLICY org_read ON public.organizations FOR SELECT TO authenticated USING (public.is_org_member(id));
CREATE POLICY org_update ON public.organizations FOR UPDATE TO authenticated
  USING (public.has_perm(id, 'org.manage')) WITH CHECK (public.has_perm(id, 'org.manage'));

-- Rôles : lecture par les membres ; écriture via RPC uniquement
GRANT SELECT ON public.org_roles TO authenticated;
CREATE POLICY roles_read ON public.org_roles FOR SELECT TO authenticated USING (public.is_org_member(org_id));

-- Membres : lecture par les membres ; écriture via RPC uniquement
GRANT SELECT ON public.org_members TO authenticated;
CREATE POLICY members_read ON public.org_members FOR SELECT TO authenticated USING (public.is_org_member(org_id));

-- Jeux : catalogue global visible de tous ; jeux perso visibles des membres, gérés par teams.manage
GRANT SELECT ON public.games TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.games TO authenticated;
CREATE POLICY games_read ON public.games FOR SELECT USING (org_id IS NULL OR public.is_org_member(org_id));
CREATE POLICY games_write ON public.games FOR ALL TO authenticated
  USING (org_id IS NOT NULL AND public.has_perm(org_id, 'teams.manage'))
  WITH CHECK (org_id IS NOT NULL AND public.has_perm(org_id, 'teams.manage'));

-- Équipes : liste visible de tous les membres ; gestion par teams.manage
GRANT SELECT, INSERT, DELETE ON public.teams TO authenticated;
GRANT UPDATE (game_id, name, tag, description, logo_url, color, sort, archived_at) ON public.teams TO authenticated;
CREATE POLICY teams_read ON public.teams FOR SELECT TO authenticated USING (public.is_org_member(org_id));
CREATE POLICY teams_insert ON public.teams FOR INSERT TO authenticated WITH CHECK (public.has_perm(org_id, 'teams.manage'));
CREATE POLICY teams_update ON public.teams FOR UPDATE TO authenticated
  USING (public.has_perm(org_id, 'teams.manage', id)) WITH CHECK (public.has_perm(org_id, 'teams.manage', id));
CREATE POLICY teams_delete ON public.teams FOR DELETE TO authenticated USING (public.has_perm(org_id, 'teams.manage'));

-- Rosters : visibles de tous les membres de la structure ; écriture via RPC
GRANT SELECT ON public.team_members TO authenticated;
CREATE POLICY team_members_read ON public.team_members FOR SELECT TO authenticated USING (public.is_org_member(org_id));

-- Invitations : visibles de ceux qui gèrent les membres (le hash n'est jamais exposé, cf. vue)
CREATE POLICY invitations_read ON public.invitations FOR SELECT TO authenticated USING (public.has_perm(org_id, 'members.manage'));

-- Journal : visible de ceux qui ont activity.view
GRANT SELECT ON public.activity_log TO authenticated;
CREATE POLICY activity_read ON public.activity_log FOR SELECT TO authenticated USING (public.has_perm(org_id, 'activity.view'));

-- Vue des invitations sans le hash (security_invoker → la RLS de la table s'applique)
CREATE VIEW public.invitations_public WITH (security_invoker = true) AS
  SELECT id, org_id, label, email, role_id, team_assignments, max_uses, uses, expires_at, revoked_at, created_by, created_at,
         (revoked_at IS NULL AND expires_at > now() AND uses < max_uses) AS is_active
  FROM public.invitations;
REVOKE ALL ON public.invitations_public FROM PUBLIC, anon;
GRANT SELECT ON public.invitations_public TO authenticated;
GRANT SELECT (id, org_id, label, email, role_id, team_assignments, max_uses, uses, expires_at, revoked_at, created_by, created_at)
  ON public.invitations TO authenticated;

-- ════════════════════════════════════════════════════════════════
-- RPC — structures
-- ════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.slugify(p text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT trim(both '-' FROM regexp_replace(lower(translate(coalesce(p, ''),
    'àáâãäåçèéêëìíîïñòóôõöùúûüýÿÀÁÂÃÄÅÇÈÉÊËÌÍÎÏÑÒÓÔÕÖÙÚÛÜÝ',
    'aaaaaaceeeeiiiinooooouuuuyyAAAAAACEEEEIIIINOOOOOUUUUY')), '[^a-z0-9]+', '-', 'g'))
$$;

CREATE OR REPLACE FUNCTION public.create_organization(p_name text, p_tag text DEFAULT NULL, p_locale text DEFAULT 'fr',
                                                      p_accent text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_org uuid; v_slug text; v_base text; v_i int := 1;
  v_owner uuid; v_count int;
  v_en boolean := coalesce(p_locale, 'fr') <> 'fr';
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501'; END IF;
  -- Anti-abus : 10 structures max par utilisateur
  SELECT count(*) INTO v_count FROM public.organizations WHERE owner_id = v_uid;
  IF v_count >= 10 THEN RAISE EXCEPTION 'too_many_organizations'; END IF;

  v_base := left(nullif(public.slugify(p_name), ''), 34);
  IF v_base IS NULL OR char_length(v_base) < 2 THEN v_base := 'team'; END IF;
  v_slug := v_base;
  WHILE EXISTS (SELECT 1 FROM public.organizations WHERE slug = v_slug) LOOP
    v_i := v_i + 1; v_slug := v_base || '-' || v_i;
  END LOOP;

  INSERT INTO public.organizations (name, slug, tag, owner_id, accent_color)
  VALUES (btrim(p_name), v_slug, nullif(btrim(p_tag), ''), v_uid,
          CASE WHEN p_accent ~ '^#[0-9A-Fa-f]{6}$' THEN p_accent ELSE '#FF6B1A' END)
  RETURNING id INTO v_org;

  INSERT INTO public.org_roles (org_id, name, system_key, color, sort, description) VALUES
    (v_org, CASE WHEN v_en THEN 'Owner' ELSE 'Propriétaire' END, 'owner', '#F59E0B', 0,
            CASE WHEN v_en THEN 'Full control, billing and deletion.' ELSE 'Contrôle total, offre et suppression.' END),
    (v_org, 'Admin', 'admin', '#EF4444', 10,
            CASE WHEN v_en THEN 'Manages everything except billing.' ELSE 'Gère tout, sauf l''offre et la suppression.' END),
    (v_org, CASE WHEN v_en THEN 'Member' ELSE 'Membre' END, 'member', '#8B8B98', 1000,
            CASE WHEN v_en THEN 'Access to their own teams only.' ELSE 'Accès à ses propres équipes uniquement.' END);
  SELECT id INTO v_owner FROM public.org_roles WHERE org_id = v_org AND system_key = 'owner';
  INSERT INTO public.org_members (org_id, user_id, role_id) VALUES (v_org, v_uid, v_owner);

  -- Rôles staff pré-remplis (modifiables, supprimables)
  INSERT INTO public.org_roles (org_id, name, color, sort, permissions, description) VALUES
    (v_org, CASE WHEN v_en THEN 'Head of esports' ELSE 'Responsable esport' END, '#3B82F6', 20,
       ARRAY['teams.manage','teams.view','roster.manage','members.manage','events.manage','availability.view','compositions.manage','matches.manage','tasks.manage','docs.manage','activity.view'],
       CASE WHEN v_en THEN 'Runs every team day to day.' ELSE 'Pilote toutes les équipes au quotidien.' END),
    (v_org, CASE WHEN v_en THEN 'Content / community' ELSE 'Contenu / communauté' END, '#EC4899', 30,
       ARRAY['events.manage','tasks.manage','docs.manage'],
       CASE WHEN v_en THEN 'Planning, tasks and documents.' ELSE 'Planning, tâches et documents.' END);

  INSERT INTO public.event_categories (org_id, name, color, sort) VALUES
    (v_org, 'Scrim', '#3B82F6', 1),
    (v_org, CASE WHEN v_en THEN 'Official match' ELSE 'Match officiel' END, '#F97316', 2),
    (v_org, CASE WHEN v_en THEN 'Training' ELSE 'Entraînement' END, '#22C55E', 3),
    (v_org, 'Review', '#A855F7', 4),
    (v_org, CASE WHEN v_en THEN 'Meeting' ELSE 'Réunion' END, '#64748B', 5);

  PERFORM public.log_activity(v_org, 'org.create', v_org, p_name);
  RETURN v_org;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_organization(p_org uuid, p_confirm_slug text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT public.has_perm(p_org, 'org.delete') THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.organizations WHERE id = p_org AND slug = p_confirm_slug) THEN
    RAISE EXCEPTION 'confirmation_mismatch';
  END IF;
  DELETE FROM public.organizations WHERE id = p_org;
END;
$$;

-- Contexte de l'utilisateur : ses structures
CREATE OR REPLACE FUNCTION public.my_organizations()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', o.id, 'name', o.name, 'slug', o.slug, 'tag', o.tag, 'logo_url', o.logo_url,
           'accent_color', o.accent_color, 'role_name', r.name, 'role_key', r.system_key,
           'teams', (SELECT count(*) FROM public.teams t WHERE t.org_id = o.id AND t.archived_at IS NULL),
           'members', (SELECT count(*) FROM public.org_members x WHERE x.org_id = o.id))
         ORDER BY o.name), '[]'::jsonb)
  FROM public.org_members m
  JOIN public.organizations o ON o.id = m.org_id
  JOIN public.org_roles r ON r.id = m.role_id
  WHERE m.user_id = auth.uid() AND public.mfa_satisfied()
$$;

-- Contexte complet d'une structure pour l'interface
CREATE OR REPLACE FUNCTION public.org_context(p_org uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v jsonb;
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
    'mfa', jsonb_build_object('aal2', public.session_is_aal2(), 'required', o.require_mfa),
    'teams', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', t.id, 'name', t.name, 'tag', t.tag, 'logo_url', t.logo_url, 'color', t.color,
               'archived', t.archived_at IS NOT NULL, 'sort', t.sort,
               'game', jsonb_build_object('id', g.id, 'slug', g.slug, 'name', g.name, 'short_name', g.short_name,
                                          'color', g.color, 'team_size', g.team_size, 'positions', g.positions, 'maps', g.maps),
               'my_role', (SELECT team_role FROM public.team_members WHERE team_id = t.id AND user_id = auth.uid()),
               'perms', to_jsonb(public.effective_perms(p_org, t.id)))
             ORDER BY t.archived_at NULLS FIRST, t.sort, t.name)
      FROM public.teams t JOIN public.games g ON g.id = t.game_id
      WHERE t.org_id = p_org), '[]'::jsonb)
  ) INTO v
  FROM public.organizations o JOIN public.plans p ON p.id = o.plan_id
  WHERE o.id = p_org;
  RETURN v;
END;
$$;

-- Annuaire des membres (profil + rôle + équipes)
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
      -- l'e-mail n'est visible que de ceux qui gèrent les membres
      'email', CASE WHEN public.has_perm(p_org, 'members.manage') THEN u.email END,
      'teams', coalesce((SELECT jsonb_agg(jsonb_build_object('team_id', tm.team_id, 'team_role', tm.team_role,
                                                             'position', tm.position, 'ign', tm.ign))
                         FROM public.team_members tm WHERE tm.org_id = p_org AND tm.user_id = m.user_id), '[]'::jsonb))
      ORDER BY r.sort, pr.display_name)
    FROM public.org_members m
    JOIN public.org_roles r ON r.id = m.role_id
    JOIN public.profiles pr ON pr.id = m.user_id
    JOIN auth.users u ON u.id = m.user_id
    WHERE m.org_id = p_org), '[]'::jsonb);
END;
$$;

-- ── Membres ──────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.set_member_role(p_org uuid, p_user uuid, p_role uuid,
                                                  p_team_scope uuid[] DEFAULT NULL, p_title text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_new text; v_old text; v_me text;
BEGIN
  IF NOT public.has_perm(p_org, 'members.manage') THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  SELECT system_key INTO v_new FROM public.org_roles WHERE id = p_role AND org_id = p_org;
  IF NOT FOUND THEN RAISE EXCEPTION 'role_not_found'; END IF;
  SELECT r.system_key INTO v_old FROM public.org_members m JOIN public.org_roles r ON r.id = m.role_id
   WHERE m.org_id = p_org AND m.user_id = p_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'member_not_found'; END IF;
  SELECT r.system_key INTO v_me FROM public.org_members m JOIN public.org_roles r ON r.id = m.role_id
   WHERE m.org_id = p_org AND m.user_id = auth.uid();

  -- La propriété ne se transfère que via transfer_ownership
  IF v_new = 'owner' OR v_old = 'owner' THEN RAISE EXCEPTION 'use_transfer_ownership'; END IF;
  -- Seul le propriétaire nomme / retire un admin
  IF (v_new = 'admin' OR v_old = 'admin') AND v_me IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'owner_only' USING ERRCODE = '42501';
  END IF;
  -- Un gestionnaire non admin ne peut pas attribuer de rôle avec « members.manage » ou « roles.manage »
  IF v_me NOT IN ('owner', 'admin') AND EXISTS (
       SELECT 1 FROM public.org_roles WHERE id = p_role AND permissions && ARRAY['members.manage', 'roles.manage']) THEN
    RAISE EXCEPTION 'cannot_grant_admin_perms' USING ERRCODE = '42501';
  END IF;
  -- Le scope ne peut contenir que des équipes de la structure
  IF p_team_scope IS NOT NULL AND EXISTS (
       SELECT 1 FROM unnest(p_team_scope) s WHERE NOT EXISTS (SELECT 1 FROM public.teams t WHERE t.id = s AND t.org_id = p_org)) THEN
    RAISE EXCEPTION 'invalid_team_scope';
  END IF;

  UPDATE public.org_members
     SET role_id = p_role,
         team_scope = CASE WHEN cardinality(p_team_scope) = 0 THEN NULL ELSE p_team_scope END,
         title = nullif(btrim(p_title), '')
   WHERE org_id = p_org AND user_id = p_user;
  PERFORM public.log_activity(p_org, 'members.role', p_user, (SELECT name FROM public.org_roles WHERE id = p_role));
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_member(p_org uuid, p_user uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_target text; v_me text;
BEGIN
  SELECT r.system_key INTO v_target FROM public.org_members m JOIN public.org_roles r ON r.id = m.role_id
   WHERE m.org_id = p_org AND m.user_id = p_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'member_not_found'; END IF;
  IF v_target = 'owner' THEN RAISE EXCEPTION 'cannot_remove_owner'; END IF;

  IF p_user <> auth.uid() THEN   -- quitter soi-même est toujours possible
    IF NOT public.has_perm(p_org, 'members.manage') THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
    SELECT r.system_key INTO v_me FROM public.org_members m JOIN public.org_roles r ON r.id = m.role_id
     WHERE m.org_id = p_org AND m.user_id = auth.uid();
    IF v_target = 'admin' AND v_me <> 'owner' THEN RAISE EXCEPTION 'owner_only' USING ERRCODE = '42501'; END IF;
  END IF;

  PERFORM public.log_activity(p_org, CASE WHEN p_user = auth.uid() THEN 'members.leave' ELSE 'members.remove' END,
                              p_user, (SELECT display_name FROM public.profiles WHERE id = p_user));
  DELETE FROM public.org_members WHERE org_id = p_org AND user_id = p_user;   -- cascade sur les rosters
END;
$$;

CREATE OR REPLACE FUNCTION public.transfer_ownership(p_org uuid, p_new_owner uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_owner_role uuid; v_admin_role uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.organizations WHERE id = p_org AND owner_id = auth.uid()) THEN
    RAISE EXCEPTION 'owner_only' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.org_members WHERE org_id = p_org AND user_id = p_new_owner) THEN
    RAISE EXCEPTION 'member_not_found';
  END IF;
  SELECT id INTO v_owner_role FROM public.org_roles WHERE org_id = p_org AND system_key = 'owner';
  SELECT id INTO v_admin_role FROM public.org_roles WHERE org_id = p_org AND system_key = 'admin';
  UPDATE public.org_members SET role_id = v_admin_role, team_scope = NULL WHERE org_id = p_org AND user_id = auth.uid();
  UPDATE public.org_members SET role_id = v_owner_role, team_scope = NULL WHERE org_id = p_org AND user_id = p_new_owner;
  UPDATE public.organizations SET owner_id = p_new_owner WHERE id = p_org;
  PERFORM public.log_activity(p_org, 'org.transfer', p_new_owner, (SELECT display_name FROM public.profiles WHERE id = p_new_owner));
END;
$$;

-- ── Rôles personnalisés ─────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.save_role(p_org uuid, p_id uuid, p_name text, p_permissions text[],
                                           p_color text DEFAULT '#8B8B98', p_description text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id uuid := p_id; v_key text; v_perms text[];
BEGIN
  IF NOT public.has_perm(p_org, 'roles.manage') THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF v_id IS NULL AND NOT public.has_feature(p_org, 'custom_roles') THEN RAISE EXCEPTION 'feature_locked:custom_roles'; END IF;
  -- On ne garde que des permissions connues (et jamais celles réservées au propriétaire)
  SELECT coalesce(array_agg(DISTINCT x ORDER BY x), '{}') INTO v_perms
  FROM unnest(coalesce(p_permissions, '{}')) x WHERE x IN (SELECT key FROM public.permission_catalog);

  IF v_id IS NULL THEN
    IF (SELECT count(*) FROM public.org_roles WHERE org_id = p_org) >= 30 THEN RAISE EXCEPTION 'too_many_roles'; END IF;
    INSERT INTO public.org_roles (org_id, name, permissions, color, description)
    VALUES (p_org, btrim(p_name), v_perms, coalesce(p_color, '#8B8B98'), nullif(btrim(p_description), ''))
    RETURNING id INTO v_id;
  ELSE
    SELECT system_key INTO v_key FROM public.org_roles WHERE id = v_id AND org_id = p_org;
    IF NOT FOUND THEN RAISE EXCEPTION 'role_not_found'; END IF;
    UPDATE public.org_roles
       SET name = btrim(p_name), color = coalesce(p_color, color), description = nullif(btrim(p_description), ''),
           -- les permissions des rôles système ne sont pas modifiables (sauf « membre »)
           permissions = CASE WHEN v_key IN ('owner', 'admin') THEN permissions ELSE v_perms END
     WHERE id = v_id;
  END IF;
  PERFORM public.log_activity(p_org, 'roles.save', v_id, p_name);
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_role(p_org uuid, p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_member uuid;
BEGIN
  IF NOT public.has_perm(p_org, 'roles.manage') THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF EXISTS (SELECT 1 FROM public.org_roles WHERE id = p_id AND org_id = p_org AND system_key IS NOT NULL) THEN
    RAISE EXCEPTION 'cannot_delete_system_role';
  END IF;
  SELECT id INTO v_member FROM public.org_roles WHERE org_id = p_org AND system_key = 'member';
  UPDATE public.org_members SET role_id = v_member, team_scope = NULL WHERE org_id = p_org AND role_id = p_id;
  DELETE FROM public.invitations WHERE org_id = p_org AND role_id = p_id;
  DELETE FROM public.org_roles WHERE id = p_id AND org_id = p_org;
END;
$$;

-- ── Rosters ─────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.set_team_member(p_team uuid, p_user uuid, p_team_role text,
                                                  p_position text DEFAULT NULL, p_ign text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid;
BEGIN
  SELECT org_id INTO v_org FROM public.teams WHERE id = p_team;
  IF v_org IS NULL THEN RAISE EXCEPTION 'team_not_found'; END IF;
  IF NOT public.has_perm(v_org, 'roster.manage', p_team) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  -- Un manager d'équipe ne peut pas nommer un autre manager (réservé à teams.manage / members.manage)
  IF p_team_role = 'manager' AND NOT (public.has_perm(v_org, 'teams.manage', p_team) OR public.has_perm(v_org, 'members.manage')) THEN
    RAISE EXCEPTION 'forbidden_manager' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.org_members WHERE org_id = v_org AND user_id = p_user) THEN
    RAISE EXCEPTION 'not_org_member';
  END IF;
  INSERT INTO public.team_members (team_id, user_id, org_id, team_role, position, ign)
  VALUES (p_team, p_user, v_org, p_team_role, nullif(btrim(p_position), ''), nullif(btrim(p_ign), ''))
  ON CONFLICT (team_id, user_id) DO UPDATE
    SET team_role = EXCLUDED.team_role, position = EXCLUDED.position, ign = EXCLUDED.ign;
  PERFORM public.log_activity(v_org, 'roster.set', p_user, (SELECT display_name FROM public.profiles WHERE id = p_user),
                              jsonb_build_object('team_role', p_team_role), p_team);
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_team_member(p_team uuid, p_user uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid; v_role text;
BEGIN
  SELECT org_id INTO v_org FROM public.teams WHERE id = p_team;
  SELECT team_role INTO v_role FROM public.team_members WHERE team_id = p_team AND user_id = p_user;
  IF NOT FOUND THEN RETURN; END IF;
  IF NOT public.has_perm(v_org, 'roster.manage', p_team) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF v_role = 'manager' AND p_user <> auth.uid()
     AND NOT (public.has_perm(v_org, 'teams.manage', p_team) OR public.has_perm(v_org, 'members.manage')) THEN
    RAISE EXCEPTION 'forbidden_manager' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.team_members WHERE team_id = p_team AND user_id = p_user;
  PERFORM public.log_activity(v_org, 'roster.remove', p_user, (SELECT display_name FROM public.profiles WHERE id = p_user), '{}', p_team);
END;
$$;

-- ── Invitations ─────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.create_invitation(p_org uuid, p_role uuid, p_teams jsonb DEFAULT '[]'::jsonb,
                                                    p_email text DEFAULT NULL, p_max_uses int DEFAULT 1,
                                                    p_days int DEFAULT 7, p_label text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_token text; v_key text; v_me text; v_clean jsonb := '[]'::jsonb; a jsonb;
BEGIN
  IF NOT public.has_perm(p_org, 'members.manage') THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  SELECT system_key INTO v_key FROM public.org_roles WHERE id = p_role AND org_id = p_org;
  IF NOT FOUND THEN RAISE EXCEPTION 'role_not_found'; END IF;
  IF v_key = 'owner' THEN RAISE EXCEPTION 'use_transfer_ownership'; END IF;
  SELECT r.system_key INTO v_me FROM public.org_members m JOIN public.org_roles r ON r.id = m.role_id
   WHERE m.org_id = p_org AND m.user_id = auth.uid();
  IF v_key = 'admin' AND v_me <> 'owner' THEN RAISE EXCEPTION 'owner_only' USING ERRCODE = '42501'; END IF;
  IF (SELECT count(*) FROM public.invitations WHERE org_id = p_org AND revoked_at IS NULL AND expires_at > now()) >= 100 THEN
    RAISE EXCEPTION 'too_many_invitations';
  END IF;

  -- Équipes : uniquement celles de la structure, rôles d'équipe valides
  FOR a IN SELECT * FROM jsonb_array_elements(coalesce(p_teams, '[]'::jsonb)) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.teams WHERE id = (a ->> 'team_id')::uuid AND org_id = p_org) THEN
      RAISE EXCEPTION 'invalid_team';
    END IF;
    IF coalesce(a ->> 'team_role', 'player') NOT IN ('player', 'substitute', 'coach', 'analyst', 'manager', 'staff') THEN
      RAISE EXCEPTION 'invalid_team_role';
    END IF;
    v_clean := v_clean || jsonb_build_array(jsonb_build_object(
      'team_id', a ->> 'team_id', 'team_role', coalesce(a ->> 'team_role', 'player'),
      'position', left(nullif(a ->> 'position', ''), 32)));
  END LOOP;

  -- Jeton de ~240 bits d'aléa ; on ne stocke que son empreinte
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

CREATE OR REPLACE FUNCTION public.revoke_invitation(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid;
BEGIN
  SELECT org_id INTO v_org FROM public.invitations WHERE id = p_id;
  IF v_org IS NULL OR NOT public.has_perm(v_org, 'members.manage') THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  UPDATE public.invitations SET revoked_at = now() WHERE id = p_id AND revoked_at IS NULL;
END;
$$;

-- Aperçu d'une invitation (accessible sans compte, ne révèle que le strict nécessaire)
CREATE OR REPLACE FUNCTION public.invitation_preview(p_token text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE i public.invitations; v jsonb;
BEGIN
  IF p_token IS NULL OR char_length(p_token) < 20 OR char_length(p_token) > 100 THEN RETURN jsonb_build_object('valid', false); END IF;
  SELECT * INTO i FROM public.invitations WHERE token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  IF NOT FOUND THEN RETURN jsonb_build_object('valid', false); END IF;
  IF i.revoked_at IS NOT NULL OR i.expires_at <= now() OR i.uses >= i.max_uses THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'expired');
  END IF;
  SELECT jsonb_build_object(
    'valid', true,
    'org', jsonb_build_object('name', o.name, 'tag', o.tag, 'logo_url', o.logo_url, 'accent_color', o.accent_color),
    'role', (SELECT name FROM public.org_roles WHERE id = i.role_id),
    'email_locked', i.email IS NOT NULL,
    'teams', coalesce((SELECT jsonb_agg(jsonb_build_object('name', t.name, 'game', g.name, 'team_role', a ->> 'team_role'))
                       FROM jsonb_array_elements(i.team_assignments) a
                       JOIN public.teams t ON t.id = (a ->> 'team_id')::uuid
                       JOIN public.games g ON g.id = t.game_id), '[]'::jsonb),
    'already_member', auth.uid() IS NOT NULL AND EXISTS (SELECT 1 FROM public.org_members WHERE org_id = i.org_id AND user_id = auth.uid()))
  INTO v FROM public.organizations o WHERE o.id = i.org_id;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.accept_invitation(p_token text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE i public.invitations; v_uid uuid := auth.uid(); v_email text; a jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501'; END IF;
  SELECT * INTO i FROM public.invitations
   WHERE token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
   FOR UPDATE;
  IF NOT FOUND OR i.revoked_at IS NOT NULL OR i.expires_at <= now() OR i.uses >= i.max_uses THEN
    RAISE EXCEPTION 'invitation_invalid';
  END IF;
  IF i.email IS NOT NULL THEN
    SELECT lower(email) INTO v_email FROM auth.users WHERE id = v_uid;
    IF v_email IS DISTINCT FROM i.email THEN RAISE EXCEPTION 'invitation_email_mismatch'; END IF;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.org_members WHERE org_id = i.org_id AND user_id = v_uid) THEN
    INSERT INTO public.org_members (org_id, user_id, role_id) VALUES (i.org_id, v_uid, i.role_id);
  END IF;
  FOR a IN SELECT * FROM jsonb_array_elements(i.team_assignments) LOOP
    IF EXISTS (SELECT 1 FROM public.teams WHERE id = (a ->> 'team_id')::uuid AND org_id = i.org_id) THEN
      INSERT INTO public.team_members (team_id, user_id, org_id, team_role, position)
      VALUES ((a ->> 'team_id')::uuid, v_uid, i.org_id, coalesce(a ->> 'team_role', 'player'), a ->> 'position')
      ON CONFLICT (team_id, user_id) DO NOTHING;
    END IF;
  END LOOP;
  UPDATE public.invitations SET uses = uses + 1 WHERE id = i.id;
  PERFORM public.log_activity(i.org_id, 'members.join', v_uid, (SELECT display_name FROM public.profiles WHERE id = v_uid));
  RETURN i.org_id;
END;
$$;

-- ── Droits d'exécution des RPC ──────────────────────────────────
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.create_organization(text, text, text, text), public.delete_organization(uuid, text),
  public.my_organizations(), public.org_context(uuid), public.org_directory(uuid),
  public.set_member_role(uuid, uuid, uuid, uuid[], text), public.remove_member(uuid, uuid),
  public.transfer_ownership(uuid, uuid), public.save_role(uuid, uuid, text, text[], text, text),
  public.delete_role(uuid, uuid), public.set_team_member(uuid, uuid, text, text, text),
  public.remove_team_member(uuid, uuid), public.create_invitation(uuid, uuid, jsonb, text, int, int, text),
  public.revoke_invitation(uuid), public.accept_invitation(text),
  public.has_perm(uuid, text, uuid), public.has_feature(uuid, text), public.paywall_enabled()
TO authenticated;
GRANT EXECUTE ON FUNCTION public.invitation_preview(text), public.paywall_enabled() TO anon, authenticated;
-- Les fonctions utilisées par les politiques RLS doivent rester exécutables par authenticated
GRANT EXECUTE ON FUNCTION public.session_is_aal2(), public.mfa_satisfied(), public.is_org_member(uuid), public.has_perm_any(uuid, text), public.can_access_team(uuid),
  public.is_staff(uuid), public.shares_org_with(uuid), public.effective_perms(uuid, uuid), public.team_role_perms(text)
TO authenticated;
-- Le catalogue des jeux est lisible sans compte : sa politique appelle is_org_member
GRANT EXECUTE ON FUNCTION public.is_org_member(uuid) TO anon;

-- Utilisé uniquement par l'Edge Function send-invitation (clé service_role)
CREATE OR REPLACE FUNCTION public.user_exists_by_email(p_email text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM auth.users WHERE lower(email) = lower(p_email))
$$;
REVOKE EXECUTE ON FUNCTION public.user_exists_by_email(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.user_exists_by_email(text) TO service_role;
