-- Éditeur de texte enrichi (titres, listes, cases à cocher, liens) : le contenu est stocké en HTML
-- nettoyé côté navigateur (liste blanche de balises). Les limites tiennent compte du balisage.
ALTER TABLE public.events         DROP CONSTRAINT IF EXISTS events_description_check;
ALTER TABLE public.events         ADD  CONSTRAINT events_description_check   CHECK (char_length(description) <= 8000);
ALTER TABLE public.matches        DROP CONSTRAINT IF EXISTS matches_notes_check;
ALTER TABLE public.matches        ADD  CONSTRAINT matches_notes_check        CHECK (char_length(notes) <= 12000);
ALTER TABLE public.tasks          DROP CONSTRAINT IF EXISTS tasks_description_check;
ALTER TABLE public.tasks          ADD  CONSTRAINT tasks_description_check    CHECK (char_length(description) <= 12000);
ALTER TABLE public.docs           DROP CONSTRAINT IF EXISTS docs_body_check;
ALTER TABLE public.docs           ADD  CONSTRAINT docs_body_check            CHECK (char_length(body) <= 150000);
ALTER TABLE public.teams          DROP CONSTRAINT IF EXISTS teams_announcement_check;
ALTER TABLE public.teams          ADD  CONSTRAINT teams_announcement_check   CHECK (char_length(announcement) <= 4000);
ALTER TABLE public.team_notes     DROP CONSTRAINT IF EXISTS team_notes_body_check;
ALTER TABLE public.team_notes     ADD  CONSTRAINT team_notes_body_check      CHECK (char_length(body) <= 60000);
ALTER TABLE public.coaching_notes DROP CONSTRAINT IF EXISTS coaching_notes_body_check;
ALTER TABLE public.coaching_notes ADD  CONSTRAINT coaching_notes_body_check  CHECK (char_length(body) <= 30000);

-- Annonce épinglée : jusqu'à 4000 caractères (HTML compris)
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
    announcement = left(nullif(btrim(p_announcement), ''), 4000),
    announcement_at = CASE WHEN coalesce(nullif(btrim(p_announcement), ''), '') IS DISTINCT FROM coalesce(v_old, '') THEN now() ELSE announcement_at END,
    color = coalesce(p_color, color),
    logo_url = CASE WHEN p_logo_url IS NULL THEN logo_url ELSE nullif(btrim(p_logo_url), '') END
  WHERE id = p_team;
  PERFORM public.log_activity(v_org, 'teams.space', p_team, (SELECT name FROM public.teams WHERE id = p_team), '{}', p_team);
END;
$$;
