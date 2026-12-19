-- ════════════════════════════════════════════════════════════════
-- Tests de sécurité (RLS + RPC) — à lancer sur une base locale de test
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/00_local_stub.sql -f supabase/migrations/*.sql -f supabase/tests/security.test.sql
-- Chaque test lève une exception s'il échoue.
-- ════════════════════════════════════════════════════════════════
\set QUIET on
SET client_min_messages = warning;

-- Utilisateurs de test
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-00000000000a', 'owner@alpha.gg',  '{"display_name":"Owner A"}'),
  ('00000000-0000-0000-0000-00000000000b', 'admin@alpha.gg',  '{"display_name":"Admin B"}'),
  ('00000000-0000-0000-0000-00000000000c', 'coach@alpha.gg',  '{"display_name":"Coach C"}'),
  ('00000000-0000-0000-0000-000000000001', 'p1@alpha.gg',     '{"display_name":"Player 1"}'),
  ('00000000-0000-0000-0000-000000000002', 'p2@alpha.gg',     '{"display_name":"Player 2"}'),
  ('00000000-0000-0000-0000-000000000005', 'staff@alpha.gg',  '{"display_name":"Staff S"}'),
  ('00000000-0000-0000-0000-0000000000ff', 'x@beta.gg',       '{"display_name":"Outsider X"}');

CREATE OR REPLACE FUNCTION pg_temp.as_user(p uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, false);
  EXECUTE 'SET ROLE authenticated';
END $$;
CREATE OR REPLACE FUNCTION pg_temp.as_user_aal2(p uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated', 'aal', 'aal2')::text, false);
  EXECUTE 'SET ROLE authenticated';
END $$;
CREATE OR REPLACE FUNCTION pg_temp.as_anon() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', false);
  EXECUTE 'SET ROLE anon';
END $$;
CREATE OR REPLACE FUNCTION pg_temp.reset() RETURNS void LANGUAGE plpgsql AS $$
BEGIN EXECUTE 'RESET ROLE'; PERFORM set_config('request.jwt.claims', '{}', false); END $$;

-- Table de passage des identifiants entre étapes
CREATE TABLE pg_temp.ids (k text PRIMARY KEY, v text);
GRANT ALL ON pg_temp.ids TO PUBLIC;

-- Helper : vérifie qu'une instruction échoue
CREATE OR REPLACE FUNCTION pg_temp.must_fail(p_sql text, p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'ok   (refusé) %', p_label; RETURN;
  END;
  RAISE EXCEPTION 'ÉCHEC : aurait dû être refusé → %', p_label;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.ok(p_cond boolean, p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'ÉCHEC : %', p_label; END IF;
  RAISE NOTICE 'ok   %', p_label;
END $$;
SET client_min_messages = notice;

-- ── 1. Création de structure ─────────────────────────────────────
SELECT pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
INSERT INTO pg_temp.ids SELECT 'alpha', public.create_organization('Alpha Esport', 'ALP', 'fr')::text;
SELECT pg_temp.ok((SELECT count(*) FROM public.org_roles WHERE org_id = (SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha')) = 5, 'structure créée avec 5 rôles');
SELECT pg_temp.ok(jsonb_array_length(public.my_organizations()) = 1, 'le propriétaire voit sa structure');
SELECT pg_temp.ok((public.org_context((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha')) -> 'perms') ? 'org.delete', 'le propriétaire a org.delete');

WITH t AS (
  INSERT INTO public.teams (org_id, game_id, name) SELECT (SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), id, 'Alpha Valorant'
  FROM public.games WHERE slug = 'valorant' RETURNING id)
INSERT INTO pg_temp.ids SELECT 'valo', id::text FROM t;
WITH t AS (
  INSERT INTO public.teams (org_id, game_id, name) SELECT (SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), id, 'Alpha LoL'
  FROM public.games WHERE slug = 'league-of-legends' RETURNING id)
INSERT INTO pg_temp.ids SELECT 'lol', id::text FROM t;
SELECT pg_temp.ok((SELECT count(*) FROM public.teams) = 2, 'deux équipes créées');
SELECT pg_temp.reset(); UPDATE public.games SET is_active = false WHERE slug = 'rocket-league';
SELECT pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
SELECT pg_temp.must_fail(format($$INSERT INTO public.teams (org_id, game_id, name) SELECT %L, id, 'RL' FROM public.games WHERE slug = 'rocket-league'$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'alpha')), 'équipe sur un jeu non proposé');
SELECT pg_temp.reset(); UPDATE public.games SET is_active = true WHERE slug = 'rocket-league';
SELECT pg_temp.as_user('00000000-0000-0000-0000-00000000000a');

-- Invitations (jetons bruts conservés pour la suite)
INSERT INTO pg_temp.ids SELECT 'inv_admin', public.create_invitation((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'),
  (SELECT id FROM public.org_roles WHERE system_key = 'admin'), '[]', NULL, 1, 7, 'Admin');
INSERT INTO pg_temp.ids SELECT 'inv_coach', public.create_invitation((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'),
  (SELECT id FROM public.org_roles WHERE system_key = 'member'),
  jsonb_build_array(jsonb_build_object('team_id', (SELECT v FROM pg_temp.ids WHERE k = 'valo'), 'team_role', 'coach')), NULL, 1, 7, 'Coach');
INSERT INTO pg_temp.ids SELECT 'inv_valo', public.create_invitation((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'),
  (SELECT id FROM public.org_roles WHERE system_key = 'member'),
  jsonb_build_array(jsonb_build_object('team_id', (SELECT v FROM pg_temp.ids WHERE k = 'valo'), 'team_role', 'player', 'position', 'duelist')), NULL, 1, 7, 'P1');
INSERT INTO pg_temp.ids SELECT 'inv_lol', public.create_invitation((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'),
  (SELECT id FROM public.org_roles WHERE system_key = 'member'),
  jsonb_build_array(jsonb_build_object('team_id', (SELECT v FROM pg_temp.ids WHERE k = 'lol'), 'team_role', 'player')), 'p2@alpha.gg', 1, 7, 'P2');
INSERT INTO pg_temp.ids SELECT 'inv_staff', public.create_invitation((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'),
  (SELECT id FROM public.org_roles WHERE org_id = (SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha') AND name = 'Contenu / communauté'), '[]', NULL, 1, 7, 'Staff');
SELECT pg_temp.must_fail($$SELECT token_hash FROM public.invitations$$, 'lecture du hash des jetons');
SELECT pg_temp.ok((SELECT count(*) FROM public.invitations_public WHERE is_active) = 5, 'invitations listées sans hash');
SELECT pg_temp.reset();

-- ── 2. Aperçu anonyme & acceptation ───────────────────────────────
SELECT pg_temp.as_anon();
SELECT pg_temp.ok((public.invitation_preview((SELECT v FROM pg_temp.ids WHERE k = 'inv_valo')) ->> 'valid')::boolean, 'aperçu anonyme d''une invitation valide');
SELECT pg_temp.ok(NOT (public.invitation_preview('nimportequoi-nimportequoi-123') ->> 'valid')::boolean, 'jeton inconnu refusé');
SELECT pg_temp.must_fail($$SELECT * FROM public.organizations$$, 'anon lit les structures');
SELECT pg_temp.must_fail($$SELECT public.accept_invitation('x')$$, 'anon accepte une invitation');
SELECT pg_temp.reset();

SELECT pg_temp.as_user('00000000-0000-0000-0000-00000000000b'); SELECT public.accept_invitation((SELECT v FROM pg_temp.ids WHERE k = 'inv_admin')); SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-00000000000c'); SELECT public.accept_invitation((SELECT v FROM pg_temp.ids WHERE k = 'inv_coach')); SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000001'); SELECT public.accept_invitation((SELECT v FROM pg_temp.ids WHERE k = 'inv_valo')); SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000005'); SELECT public.accept_invitation((SELECT v FROM pg_temp.ids WHERE k = 'inv_staff')); SELECT pg_temp.reset();

-- Invitation liée à un e-mail : X ne peut pas l'utiliser, P2 oui
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000ff');
SELECT pg_temp.must_fail(format('SELECT public.accept_invitation(%L)', (SELECT v FROM pg_temp.ids WHERE k = 'inv_lol')), 'invitation e-mail utilisée par un autre compte');
SELECT pg_temp.must_fail(format('SELECT public.accept_invitation(%L)', (SELECT v FROM pg_temp.ids WHERE k = 'inv_valo')), 'invitation à usage unique réutilisée');
SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000002'); SELECT public.accept_invitation((SELECT v FROM pg_temp.ids WHERE k = 'inv_lol')); SELECT pg_temp.reset();

SELECT pg_temp.ok((SELECT count(*) FROM public.org_members) = 6, '6 membres dans Alpha');
SELECT pg_temp.ok((SELECT team_role FROM public.team_members WHERE user_id = '00000000-0000-0000-0000-00000000000c') = 'coach', 'coach rattaché à Valorant');

-- ── 3. Isolation entre structures ─────────────────────────────────
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000ff');
INSERT INTO pg_temp.ids SELECT 'beta', public.create_organization('Beta Gaming', NULL, 'en')::text;
WITH t AS (
  INSERT INTO public.teams (org_id, game_id, name) SELECT (SELECT v::uuid FROM pg_temp.ids WHERE k = 'beta'), id, 'Beta CS'
  FROM public.games WHERE slug = 'counter-strike-2' RETURNING id)
INSERT INTO pg_temp.ids SELECT 'beta_team', id::text FROM t;
SELECT pg_temp.ok((SELECT count(*) FROM public.organizations) = 1, 'X ne voit que sa structure');
SELECT pg_temp.ok((SELECT count(*) FROM public.teams) = 1, 'X ne voit que ses équipes');
SELECT pg_temp.ok((SELECT count(*) FROM public.org_members) = 1, 'X ne voit pas les membres d''Alpha');
SELECT pg_temp.ok((SELECT count(*) FROM public.profiles) = 1, 'X ne voit pas les profils d''Alpha');
SELECT pg_temp.must_fail(format('SELECT public.org_context(%L)', (SELECT v FROM pg_temp.ids WHERE k = 'alpha')), 'X lit le contexte d''Alpha');
SELECT pg_temp.must_fail(format('SELECT public.org_directory(%L)', (SELECT v FROM pg_temp.ids WHERE k = 'alpha')), 'X lit l''annuaire d''Alpha');
SELECT pg_temp.must_fail(format($$INSERT INTO public.teams (org_id, game_id, name) SELECT %L, id, 'Pirate' FROM public.games LIMIT 1$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'alpha')), 'X crée une équipe dans Alpha');
SELECT pg_temp.must_fail(format($$INSERT INTO public.compositions (org_id, team_id, name) VALUES (%L, %L, 'x')$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'beta'), (SELECT v FROM pg_temp.ids WHERE k = 'valo')), 'X rattache une compo à une équipe d''Alpha');
SELECT pg_temp.must_fail(format($$SELECT public.save_event(%L, jsonb_build_object('title','x','starts_at',now(),'ends_at',now()+interval '1 hour','team_ids',jsonb_build_array(%L)))$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'beta'), (SELECT v FROM pg_temp.ids WHERE k = 'valo')), 'X planifie un événement sur une équipe d''Alpha');
SELECT pg_temp.must_fail(format($$INSERT INTO public.org_members (org_id, user_id, role_id) SELECT %L, '00000000-0000-0000-0000-0000000000ff', id FROM public.org_roles LIMIT 1$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'alpha')), 'X s''ajoute lui-même dans Alpha');
SELECT pg_temp.reset();

-- ── 4. Droits d'un joueur ─────────────────────────────────────────
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000001');
SELECT pg_temp.must_fail(format($$INSERT INTO public.teams (org_id, game_id, name) SELECT %L, id, 'Nope' FROM public.games LIMIT 1$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'alpha')), 'joueur crée une équipe');
SELECT pg_temp.must_fail(format($$SELECT public.create_invitation(%L, (SELECT id FROM public.org_roles WHERE system_key = 'admin' AND org_id = %L))$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'alpha'), (SELECT v FROM pg_temp.ids WHERE k = 'alpha')), 'joueur crée une invitation');
SELECT pg_temp.must_fail(format($$SELECT public.set_member_role(%L, '00000000-0000-0000-0000-000000000001', (SELECT id FROM public.org_roles WHERE system_key = 'admin' AND org_id = %L))$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'alpha'), (SELECT v FROM pg_temp.ids WHERE k = 'alpha')), 'joueur se nomme admin');
UPDATE public.organizations SET name = 'Hacked';
SELECT pg_temp.ok((SELECT name FROM public.organizations) = 'Alpha Esport', 'joueur ne peut pas renommer la structure');
SELECT pg_temp.must_fail($$UPDATE public.organizations SET plan_id = 'organization'$$, 'joueur change l''offre');
SELECT pg_temp.must_fail($$SELECT * FROM public.activity_log$$, 'joueur lit le journal (aucune ligne ou refus)') WHERE false;
SELECT pg_temp.ok((SELECT count(*) FROM public.activity_log) = 0, 'joueur ne voit pas le journal');
SELECT pg_temp.ok((SELECT count(*) FROM public.invitations_public) = 0, 'joueur ne voit pas les invitations');
SELECT pg_temp.ok((public.org_directory((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha')) -> 0 ->> 'email') IS NULL, 'joueur ne voit pas les e-mails');
SELECT pg_temp.reset();

-- ── 5. Coach : droits limités à son équipe ────────────────────────
SELECT pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
INSERT INTO pg_temp.ids SELECT 'ev_valo', public.save_event((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), jsonb_build_object(
  'title', 'Scrim', 'starts_at', now() - interval '2 days', 'ends_at', now() - interval '2 days' + interval '2 hours',
  'team_ids', jsonb_build_array((SELECT v FROM pg_temp.ids WHERE k = 'valo'))))::text;
SELECT pg_temp.ok((SELECT count(*) FROM public.event_participants WHERE event_id = (SELECT v::uuid FROM pg_temp.ids WHERE k = 'ev_valo')) = 2,
  'roster Valorant convoqué (coach + joueur)');
SELECT pg_temp.must_fail(format($$SELECT public.save_event(%L, jsonb_build_object('title','x','starts_at',now(),'ends_at',now()+interval '1 hour','team_ids',jsonb_build_array(%L)))$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'alpha'), (SELECT v FROM pg_temp.ids WHERE k = 'lol')), 'coach Valorant planifie pour LoL');
SELECT pg_temp.must_fail(format($$SELECT public.save_event(%L, jsonb_build_object('title','x','starts_at',now(),'ends_at',now()+interval '1 hour','team_ids','[]'::jsonb))$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'alpha')), 'coach crée un événement de structure');
INSERT INTO public.compositions (org_id, team_id, name, created_by) VALUES
  ((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), (SELECT v::uuid FROM pg_temp.ids WHERE k = 'valo'), 'Default Ascent',
   '00000000-0000-0000-0000-0000000000ff');
SELECT pg_temp.ok((SELECT created_by FROM public.compositions LIMIT 1) = '00000000-0000-0000-0000-00000000000c', 'auteur forcé côté serveur');
SELECT pg_temp.must_fail(format($$INSERT INTO public.compositions (org_id, team_id, name) VALUES (%L, %L, 'x')$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'alpha'), (SELECT v FROM pg_temp.ids WHERE k = 'lol')), 'coach Valorant crée une compo LoL');
INSERT INTO public.matches (org_id, team_id, opponent, score_us, score_them, map) VALUES
  ((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), (SELECT v::uuid FROM pg_temp.ids WHERE k = 'valo'), 'Team Z', 13, 9, 'Ascent');
SELECT public.set_attendance((SELECT v::uuid FROM pg_temp.ids WHERE k = 'ev_valo'), '00000000-0000-0000-0000-000000000001', 'present');
SELECT pg_temp.must_fail(format($$SELECT public.set_team_member(%L, '00000000-0000-0000-0000-000000000002', 'player')$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'valo')), 'coach gère le roster (réservé au manager)');
SELECT pg_temp.reset();

-- ── 6. Visibilité entre équipes ───────────────────────────────────
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000001');
SELECT pg_temp.ok((SELECT count(*) FROM public.events) = 1, 'joueur Valorant voit l''événement de son équipe');
SELECT pg_temp.ok((SELECT count(*) FROM public.compositions) = 1, 'joueur Valorant voit les compos de son équipe');
SELECT pg_temp.must_fail(format($$SELECT public.respond_event(%L, 'accepted')$$, (SELECT v FROM pg_temp.ids WHERE k = 'ev_valo')), 'répondre après la fin de l''événement');
SELECT pg_temp.must_fail(format($$SELECT public.set_attendance(%L, '00000000-0000-0000-0000-000000000001', 'present')$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'ev_valo')), 'joueur pointe sa propre présence');
SELECT pg_temp.must_fail(format($$INSERT INTO public.matches (org_id, team_id, opponent) VALUES (%L, %L, 'x')$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'alpha'), (SELECT v FROM pg_temp.ids WHERE k = 'valo')), 'joueur saisit un match');
SELECT public.save_availability((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'),
  jsonb_build_array(jsonb_build_object('slot_start', date_trunc('hour', now() + interval '1 day'), 'status', 'available'),
                    jsonb_build_object('slot_start', date_trunc('hour', now() + interval '1 day 1 hour'), 'status', 'maybe')));
SELECT pg_temp.ok((SELECT (r ->> 'maybe')::int = 1 AND (r ->> 'available')::int = 1 FROM jsonb_array_elements(public.event_availability(
  (SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), date_trunc('hour', now() + interval '1 day'), date_trunc('hour', now() + interval '1 day 2 hours'),
  ARRAY['00000000-0000-0000-0000-000000000001'::uuid])) r), 'dispo « pas sûr » comptée à part');
SELECT pg_temp.must_fail(format($$SELECT public.save_availability(%L, '[{"slot_start":"2030-01-01T10:00:00Z","status":"bof"}]')$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'alpha')), 'statut de dispo inconnu refusé');
SELECT pg_temp.ok(((public.team_stats((SELECT v::uuid FROM pg_temp.ids WHERE k = 'valo')) -> 'matches' ->> 'wins')::int) = 1, 'stats d''équipe calculées');
SELECT pg_temp.reset();

SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000002');
SELECT pg_temp.ok((SELECT count(*) FROM public.events) = 0, 'joueur LoL ne voit pas les événements Valorant');
SELECT pg_temp.ok((SELECT count(*) FROM public.compositions) = 0, 'joueur LoL ne voit pas les compos Valorant');
SELECT pg_temp.ok((SELECT count(*) FROM public.matches) = 0, 'joueur LoL ne voit pas les matchs Valorant');
SELECT pg_temp.ok((SELECT count(*) FROM public.availability_slots) = 0, 'joueur LoL ne voit pas les dispos Valorant');
SELECT pg_temp.must_fail(format('SELECT public.team_stats(%L)', (SELECT v FROM pg_temp.ids WHERE k = 'valo')), 'joueur LoL lit les stats Valorant');
SELECT pg_temp.ok((SELECT count(*) FROM public.teams) = 1, 'joueur LoL ne voit que son équipe dans la liste');
SELECT pg_temp.ok(jsonb_array_length(public.org_context((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha')) -> 'teams') = 1, 'contexte : une seule équipe pour le joueur');
SELECT pg_temp.ok(NOT (public.org_context((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha')) ->> 'admin_area')::boolean, 'joueur : pas d''espace d''administration');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.org_directory((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'))) d WHERE d ->> 'user_id' = '00000000-0000-0000-0000-000000000001'), 'joueur LoL ne voit pas les joueurs Valorant dans l''annuaire');
SELECT pg_temp.reset();

SELECT pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
SELECT pg_temp.ok((SELECT count(DISTINCT user_id) FROM public.availability_slots) = 1, 'coach voit les dispos de son joueur');
SELECT pg_temp.reset();

-- ── 7. Tâches & documents : audience staff ────────────────────────
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000005');   -- rôle « Contenu / communauté »
INSERT INTO public.tasks (org_id, title, audience) VALUES ((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), 'Budget 2027', 'staff');
INSERT INTO public.tasks (org_id, title, audience) VALUES ((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), 'Photo d''équipe', 'all');
INSERT INTO public.docs (org_id, title, audience) VALUES ((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), 'Règlement intérieur', 'all');
SELECT pg_temp.must_fail(format($$INSERT INTO public.compositions (org_id, team_id, name) VALUES (%L, %L, 'x')$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'alpha'), (SELECT v FROM pg_temp.ids WHERE k = 'valo')), 'staff contenu crée une compo');
SELECT pg_temp.ok((SELECT count(*) FROM public.compositions) = 0, 'staff contenu ne voit pas l''espace des équipes (pas de teams.view)');
SELECT pg_temp.reset();

SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000001');
SELECT pg_temp.ok((SELECT count(*) FROM public.tasks) = 0, 'joueur ne voit pas les tâches de la structure (espace admin)');
SELECT pg_temp.ok((SELECT count(*) FROM public.docs) = 0, 'joueur ne voit pas les documents de la structure');
SELECT pg_temp.must_fail($$INSERT INTO public.tasks (org_id, title) SELECT org_id, 'x' FROM public.teams LIMIT 1$$, 'joueur crée une tâche de structure');
UPDATE public.tasks SET title = 'Hacked';
SELECT pg_temp.reset();

-- Assigné : peut changer le statut, pas le reste
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000005');
INSERT INTO public.task_assignees (task_id, user_id) SELECT id, '00000000-0000-0000-0000-000000000001' FROM public.tasks WHERE title = 'Budget 2027';
SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000001');
UPDATE public.tasks SET status = 'doing' WHERE title = 'Budget 2027';
SELECT pg_temp.ok((SELECT status FROM public.tasks WHERE title = 'Budget 2027') = 'doing', 'assigné change le statut');
SELECT pg_temp.must_fail($$UPDATE public.tasks SET audience = 'all' WHERE title = 'Budget 2027'$$, 'assigné change autre chose que le statut');
SELECT pg_temp.reset();

-- ── 8. Admin vs propriétaire ──────────────────────────────────────
SELECT pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
SELECT pg_temp.ok((SELECT count(*) FROM public.activity_log) > 0, 'admin lit le journal');
SELECT pg_temp.ok((public.org_directory((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha')) -> 0 ->> 'email') IS NOT NULL, 'admin voit les e-mails');
SELECT pg_temp.must_fail(format($$SELECT public.delete_organization(%L, 'alpha-esport')$$, (SELECT v FROM pg_temp.ids WHERE k = 'alpha')), 'admin supprime la structure');
SELECT pg_temp.must_fail(format($$SELECT public.set_member_role(%L, '00000000-0000-0000-0000-000000000001', (SELECT id FROM public.org_roles WHERE system_key = 'admin' AND org_id = %L))$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'alpha'), (SELECT v FROM pg_temp.ids WHERE k = 'alpha')), 'admin nomme un autre admin');
SELECT pg_temp.must_fail(format($$SELECT public.remove_member(%L, '00000000-0000-0000-0000-00000000000a')$$, (SELECT v FROM pg_temp.ids WHERE k = 'alpha')), 'admin retire le propriétaire');
SELECT public.set_team_member((SELECT v::uuid FROM pg_temp.ids WHERE k = 'lol'), '00000000-0000-0000-0000-000000000001', 'substitute');
SELECT pg_temp.ok((SELECT count(*) FROM public.team_members WHERE user_id = '00000000-0000-0000-0000-000000000001') = 2, 'admin ajoute P1 en remplaçant LoL');
SELECT pg_temp.reset();

-- Rôle limité à une équipe : le staff ne gère que Valorant
SELECT pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
INSERT INTO pg_temp.ids SELECT 'role_valo', public.save_role((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), NULL, 'Analyste Valorant',
  ARRAY['teams.view', 'compositions.manage', 'org.delete', 'billing.manage'])::text;
SELECT pg_temp.ok(NOT ((SELECT permissions FROM public.org_roles WHERE id = (SELECT v::uuid FROM pg_temp.ids WHERE k = 'role_valo')) && ARRAY['org.delete','billing.manage']),
  'permissions réservées au propriétaire filtrées');
SELECT public.set_member_role((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), '00000000-0000-0000-0000-000000000005',
  (SELECT v::uuid FROM pg_temp.ids WHERE k = 'role_valo'), ARRAY[(SELECT v::uuid FROM pg_temp.ids WHERE k = 'valo')]);
SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000005');
INSERT INTO public.compositions (org_id, team_id, name) VALUES ((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), (SELECT v::uuid FROM pg_temp.ids WHERE k = 'valo'), 'Scoped');
SELECT pg_temp.must_fail(format($$INSERT INTO public.compositions (org_id, team_id, name) VALUES (%L, %L, 'x')$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'alpha'), (SELECT v FROM pg_temp.ids WHERE k = 'lol')), 'rôle limité à Valorant agit sur LoL');
SELECT pg_temp.reset();

-- ── 9. Paywall (activé temporairement) ────────────────────────────
SELECT pg_temp.ok((SELECT founder AND plan_id = 'organization' FROM public.organizations WHERE id = (SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha')),
  'structure créée pendant la période gratuite : fondatrice, offre Organization');
UPDATE public.app_settings SET value = jsonb_set(value, '{paywall_enabled}', 'true') WHERE key = 'billing';
SELECT pg_temp.ok(public.has_feature((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), 'custom_roles'), 'fondatrice : toutes les fonctions même avec paywall');
UPDATE public.organizations SET plan_id = 'free' WHERE id = (SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha');
SELECT pg_temp.ok((SELECT plan_id = 'organization' FROM public.organizations WHERE id = (SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha')), 'fondatrice : l''offre ne peut pas être rétrogradée');
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000ee', 'late@gamma.gg');
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000ee');
INSERT INTO pg_temp.ids SELECT 'gamma', public.create_organization('Gamma Late', NULL, 'fr')::text;
SELECT pg_temp.reset();
SELECT pg_temp.ok((SELECT NOT founder AND plan_id = 'free' FROM public.organizations WHERE id = (SELECT v::uuid FROM pg_temp.ids WHERE k = 'gamma')), 'structure créée après activation du paiement : offre Free');
DELETE FROM public.organizations WHERE id = (SELECT v::uuid FROM pg_temp.ids WHERE k = 'gamma');
DELETE FROM auth.users WHERE id = '00000000-0000-0000-0000-0000000000ee';
-- Pour tester les limites, Alpha perd temporairement son statut de fondatrice
UPDATE public.organizations SET founder = false WHERE id = (SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha');
UPDATE public.organizations SET plan_id = 'free' WHERE id = (SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha');
SELECT pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
SELECT pg_temp.must_fail(format($$INSERT INTO public.teams (org_id, game_id, name) SELECT %L, id, 'Team 3' FROM public.games WHERE slug = 'apex-legends'$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'alpha')), 'offre Free : 3e équipe bloquée');
SELECT pg_temp.must_fail(format($$SELECT public.save_role(%L, NULL, 'Nouveau', ARRAY['teams.view'])$$, (SELECT v FROM pg_temp.ids WHERE k = 'alpha')),
  'offre Free : rôle personnalisé bloqué');
SELECT pg_temp.ok(NOT public.has_feature((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), 'custom_roles'), 'has_feature = false avec paywall');
SELECT pg_temp.reset();
UPDATE public.app_settings SET value = jsonb_set(value, '{paywall_enabled}', 'false') WHERE key = 'billing';
SELECT pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
INSERT INTO public.teams (org_id, game_id, name) SELECT (SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), id, 'Team 3' FROM public.games WHERE slug = 'apex-legends';
SELECT pg_temp.ok((SELECT count(*) FROM public.teams) = 3, 'paywall désactivé : pas de limite');
SELECT pg_temp.reset();
UPDATE public.organizations SET plan_id = 'organization', founder = true WHERE id = (SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha');

-- ── 12. Espaces d'équipe : pools, coaching, notes, invitations par un manager ──
SELECT pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
SELECT public.set_team_member((SELECT v::uuid FROM pg_temp.ids WHERE k = 'lol'), '00000000-0000-0000-0000-00000000000c', 'manager');
INSERT INTO public.tasks (org_id, team_id, title, audience) VALUES ((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), (SELECT v::uuid FROM pg_temp.ids WHERE k = 'valo'), 'Review VOD', 'all');
INSERT INTO public.tasks (org_id, team_id, title, audience) VALUES ((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), (SELECT v::uuid FROM pg_temp.ids WHERE k = 'lol'), 'Scrims LoL', 'all');
SELECT pg_temp.ok((public.admin_overview((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha')) ->> 'teams')::int >= 2, 'propriétaire : vue d''ensemble admin');
SELECT pg_temp.reset();

-- Joueur Valorant : son pool, pas celui des autres ; espace de son équipe seulement
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000001');
SELECT public.save_pool((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), '00000000-0000-0000-0000-000000000001',
  (SELECT id FROM public.games WHERE slug = 'valorant'), '[{"char_id":"jett","tier":"S"},{"char_id":"raze","tier":"A"}]');
SELECT pg_temp.ok((SELECT count(*) FROM public.pool_entries WHERE user_id = '00000000-0000-0000-0000-000000000001') = 2, 'joueur enregistre son pool');
SELECT pg_temp.must_fail(format($$SELECT public.save_pool(%L, '00000000-0000-0000-0000-000000000002', (SELECT id FROM public.games WHERE slug = 'league-of-legends'), '[]')$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'alpha')), 'joueur modifie le pool d''un autre');
SELECT pg_temp.must_fail(format($$SELECT public.save_pool(%L, '00000000-0000-0000-0000-000000000001', (SELECT id FROM public.games WHERE slug = 'valorant'), '[{"char_id":"<b>x</b>","tier":"S"}]')$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'alpha')), 'identifiant de personnage invalide dans le pool');
SELECT pg_temp.must_fail(format($$SELECT public.save_pool(%L, '00000000-0000-0000-0000-000000000001', (SELECT id FROM public.games WHERE slug = 'apex-legends'), '[{"char_id":"inconnu","tier":"S"}]')$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'alpha')), 'personnage inexistant dans le pool (jeu sans bibliothèque officielle)');
SELECT pg_temp.must_fail(format($$SELECT public.admin_overview(%L)$$, (SELECT v FROM pg_temp.ids WHERE k = 'alpha')), 'joueur lit la vue d''ensemble admin');
SELECT pg_temp.must_fail(format($$SELECT public.update_team_space(%L, 'x', 'Annonce pirate')$$, (SELECT v FROM pg_temp.ids WHERE k = 'valo')), 'joueur modifie la fiche de son équipe');
SELECT pg_temp.must_fail(format($$SELECT public.create_invitation(%L, (SELECT id FROM public.org_roles WHERE system_key = 'member' AND org_id = %L), jsonb_build_array(jsonb_build_object('team_id', %L, 'team_role', 'player')))$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'alpha'), (SELECT v FROM pg_temp.ids WHERE k = 'alpha'), (SELECT v FROM pg_temp.ids WHERE k = 'valo')), 'joueur crée une invitation');
SELECT pg_temp.reset();

-- Coach Valorant (et manager LoL) : coaching, notes internes, invitations pour SES équipes
SELECT pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
INSERT INTO public.coaching_notes (org_id, team_id, title, visibility) VALUES ((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), (SELECT v::uuid FROM pg_temp.ids WHERE k = 'valo'), 'Review Ascent', 'team');
INSERT INTO public.coaching_notes (org_id, team_id, title, visibility) VALUES ((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), (SELECT v::uuid FROM pg_temp.ids WHERE k = 'valo'), 'Évaluation staff', 'staff');
INSERT INTO public.coaching_notes (org_id, team_id, player_id, kind, title, visibility) VALUES ((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), (SELECT v::uuid FROM pg_temp.ids WHERE k = 'valo'),
  '00000000-0000-0000-0000-000000000001', 'goal', 'Travailler les entry', 'player');
SELECT pg_temp.must_fail(format($$INSERT INTO public.coaching_notes (org_id, team_id, player_id, title, visibility) VALUES (%L, %L, '00000000-0000-0000-0000-000000000002', 'x', 'player')$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'alpha'), (SELECT v FROM pg_temp.ids WHERE k = 'valo')), 'note de coaching pour un joueur hors de l''équipe');
INSERT INTO public.team_notes (org_id, team_id, body) VALUES ((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), (SELECT v::uuid FROM pg_temp.ids WHERE k = 'valo'), 'Contrats à renouveler');
SELECT public.update_team_space((SELECT v::uuid FROM pg_temp.ids WHERE k = 'lol'), 'Équipe principale', 'Scrims à 20h toute la semaine');
INSERT INTO pg_temp.ids SELECT 'inv_mgr', public.create_invitation((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'),
  (SELECT id FROM public.org_roles WHERE system_key = 'member' AND org_id = (SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha')),
  jsonb_build_array(jsonb_build_object('team_id', (SELECT v FROM pg_temp.ids WHERE k = 'lol'), 'team_role', 'player')));
SELECT pg_temp.ok((SELECT count(*) FROM public.invitations_public) = 1, 'manager ne voit que ses invitations');
SELECT pg_temp.must_fail(format($$SELECT public.create_invitation(%L, (SELECT id FROM public.org_roles WHERE system_key = 'admin' AND org_id = %L), jsonb_build_array(jsonb_build_object('team_id', %L)))$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'alpha'), (SELECT v FROM pg_temp.ids WHERE k = 'alpha'), (SELECT v FROM pg_temp.ids WHERE k = 'lol')), 'manager invite un admin');
SELECT pg_temp.must_fail(format($$SELECT public.create_invitation(%L, (SELECT id FROM public.org_roles WHERE system_key = 'member' AND org_id = %L), '[]')$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'alpha'), (SELECT v FROM pg_temp.ids WHERE k = 'alpha')), 'manager invite sans équipe');
SELECT pg_temp.must_fail(format($$SELECT public.create_invitation(%L, (SELECT id FROM public.org_roles WHERE system_key = 'member' AND org_id = %L), jsonb_build_array(jsonb_build_object('team_id', %L, 'team_role', 'manager')))$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'alpha'), (SELECT v FROM pg_temp.ids WHERE k = 'alpha'), (SELECT v FROM pg_temp.ids WHERE k = 'lol')), 'manager nomme un manager par invitation');
SELECT pg_temp.ok((SELECT count(*) FROM public.tasks WHERE team_id IS NULL) = 0, 'staff d''équipe ne voit pas les tâches de la structure');
SELECT public.save_availability((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'),
  jsonb_build_array(jsonb_build_object('slot_start', date_trunc('hour', now()) + interval '1 day', 'status', 'available')), '00000000-0000-0000-0000-000000000002');
SELECT pg_temp.ok(public.can_write_logo((SELECT v FROM pg_temp.ids WHERE k = 'alpha') || '/teams/' || (SELECT v FROM pg_temp.ids WHERE k = 'lol') || '/logo.webp'), 'manager peut envoyer le logo de son équipe');
SELECT pg_temp.ok(NOT public.can_write_logo((SELECT v FROM pg_temp.ids WHERE k = 'alpha') || '/teams/' || (SELECT v FROM pg_temp.ids WHERE k = 'valo') || '/logo.webp'), 'coach ne peut pas changer le logo d''une équipe qu''il ne gère pas');
SELECT pg_temp.ok(NOT public.can_write_logo((SELECT v FROM pg_temp.ids WHERE k = 'alpha') || '/org/logo.webp'), 'manager ne change pas le logo de la structure');
SELECT pg_temp.ok(NOT public.can_write_logo('../../etc/passwd'), 'chemin de logo invalide refusé');
SELECT pg_temp.reset();

SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000001');
SELECT pg_temp.ok((SELECT count(*) FROM public.coaching_notes) = 2, 'joueur voit les notes d''équipe et celles qui le concernent');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.coaching_notes WHERE visibility = 'staff'), 'joueur ne voit pas les notes staff');
SELECT public.set_coaching_status((SELECT id FROM public.coaching_notes WHERE kind = 'goal'), 'done');
SELECT pg_temp.ok((SELECT count(*) FROM public.team_notes) = 0, 'joueur ne voit pas les notes internes');
SELECT pg_temp.must_fail(format($$SELECT public.save_availability(%L, '[]', '00000000-0000-0000-0000-000000000002')$$, (SELECT v FROM pg_temp.ids WHERE k = 'alpha')), 'joueur saisit les dispos d''un autre');
UPDATE public.coaching_notes SET title = 'Piraté';
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.coaching_notes WHERE title = 'Piraté'), 'joueur ne modifie pas une note de coaching');
SELECT pg_temp.reset();

SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000002');
SELECT pg_temp.ok((SELECT count(*) FROM public.coaching_notes) = 0, 'joueur LoL ne voit pas le coaching Valorant');
SELECT pg_temp.ok((SELECT count(*) FROM public.pool_entries) = 0, 'joueur LoL ne voit pas les pools Valorant');
SELECT pg_temp.ok((SELECT count(*) FROM public.tasks) = 1 AND (SELECT title FROM public.tasks) = 'Scrims LoL', 'joueur LoL ne voit que les tâches de son équipe');
SELECT pg_temp.ok((SELECT announcement FROM public.teams) = 'Scrims à 20h toute la semaine', 'joueur LoL lit l''annonce de son équipe');
SELECT pg_temp.reset();

-- ── 10. Départ, suppression ───────────────────────────────────────
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000002');
SELECT public.remove_member((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), '00000000-0000-0000-0000-000000000002');
SELECT pg_temp.ok(jsonb_array_length(public.my_organizations()) = 0, 'un membre peut quitter la structure');
SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000ff');
SELECT public.delete_organization((SELECT v::uuid FROM pg_temp.ids WHERE k = 'beta'), 'beta-gaming');
SELECT pg_temp.ok(jsonb_array_length(public.my_organizations()) = 0, 'le propriétaire supprime sa structure');
SELECT pg_temp.reset();

-- ── 13. Import de parties, stratégies, comptes, Discord ──────────
-- Import d'une partie : réservé au staff technique de l'équipe
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000001');
SELECT pg_temp.must_fail(format($$SELECT public.import_match(%L, '{"opponent":"X","source":"table"}', '[]')$$, (SELECT v FROM pg_temp.ids WHERE k = 'valo')), 'joueur importe une partie');
SELECT pg_temp.must_fail(format($$SELECT public.discord_start('install', %L)$$, (SELECT v FROM pg_temp.ids WHERE k = 'alpha')), 'joueur installe le bot Discord');
SELECT pg_temp.ok(char_length(public.discord_start('link')) = 48, 'joueur lance la liaison de son compte Discord');
SELECT pg_temp.must_fail($$SELECT * FROM public.discord_due()$$, 'un membre lit la file des notifications Discord');
SELECT pg_temp.reset();

SELECT pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
INSERT INTO pg_temp.ids SELECT 'imp1', public.import_match((SELECT v::uuid FROM pg_temp.ids WHERE k = 'valo'),
  '{"opponent":"Solar","source":"valorant","ext_id":"m-1","score_us":13,"score_them":9,"map":"Ascent"}',
  jsonb_build_array(
    jsonb_build_object('side','us','user_id','00000000-0000-0000-0000-000000000001','name','P1','character','Jett','k',20,'d',10,'a',5,'stats',jsonb_build_object('acs',250)),
    jsonb_build_object('side','us','user_id','00000000-0000-0000-0000-000000000002','name','P2','character','Sova','k',10,'d',12,'a',8),
    jsonb_build_object('side','them','user_id','00000000-0000-0000-0000-000000000001','name','E1','character','Raze','k',15,'d',14,'a',2)))::text;
SELECT pg_temp.ok((SELECT count(*) FROM public.match_players WHERE match_id = (SELECT v::uuid FROM pg_temp.ids WHERE k = 'imp1')) = 3, 'coach importe une partie (3 joueurs)');
SELECT pg_temp.ok((SELECT count(*) FROM public.match_players WHERE match_id = (SELECT v::uuid FROM pg_temp.ids WHERE k = 'imp1') AND user_id IS NOT NULL) = 1,
  'seul un membre de l''équipe, côté « nous », est relié');
SELECT pg_temp.must_fail(format($$SELECT public.import_match(%L, '{"opponent":"Solar","ext_id":"m-1"}', '[]')$$, (SELECT v FROM pg_temp.ids WHERE k = 'valo')), 'même partie importée deux fois');
SELECT pg_temp.ok(jsonb_array_length(public.player_match_stats((SELECT v::uuid FROM pg_temp.ids WHERE k = 'valo'))) = 1, 'statistiques par joueur');
SELECT pg_temp.reset();

-- Rôle limité à Valorant (analyste) : rien sur LoL
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000005');
SELECT pg_temp.must_fail(format($$SELECT public.import_match(%L, '{"opponent":"X"}', '[]')$$, (SELECT v FROM pg_temp.ids WHERE k = 'lol')), 'rôle limité à Valorant importe pour LoL');
SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000001');
SELECT pg_temp.ok((SELECT count(*) FROM public.match_players) = 3, 'joueur Valorant lit le tableau de scores');
SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000002');
SELECT pg_temp.ok((SELECT count(*) FROM public.match_players) = 0, 'joueur LoL ne voit pas les parties Valorant');
SELECT pg_temp.ok(jsonb_array_length(public.player_match_stats((SELECT v::uuid FROM pg_temp.ids WHERE k = 'valo'))) = 0, 'joueur LoL ne lit pas les stats Valorant');
SELECT pg_temp.reset();

-- Rangs synchronisés : écrits par le serveur, visibles comme le joueur lui-même
INSERT INTO public.account_stats (user_id, game_id, account_id, source, rank)
  SELECT '00000000-0000-0000-0000-000000000001', game_id, 'P1#EUW', 'henrik', '{"tier":"gold"}' FROM public.teams WHERE id = (SELECT v::uuid FROM pg_temp.ids WHERE k = 'valo');
SELECT pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
SELECT pg_temp.ok((SELECT count(*) FROM public.account_stats) = 1, 'coach voit le rang de son joueur');
SELECT pg_temp.must_fail($$UPDATE public.account_stats SET rank = '{"tier":"radiant"}'$$, 'un membre modifie un rang synchronisé');
SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000002');
SELECT pg_temp.ok((SELECT count(*) FROM public.account_stats) = 0, 'joueur LoL ne voit pas le rang d''un joueur Valorant');
SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000ff');
SELECT pg_temp.ok((SELECT count(*) FROM public.account_stats) = 0, 'personne extérieure ne voit aucun rang');
SELECT pg_temp.reset();

-- Discord : installation (simulée côté serveur), réglages, file des notifications
INSERT INTO public.discord_installs (org_id, guild_id, guild_name, channel_id) VALUES ((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), '111111111111', 'Alpha', '222222222222');
SELECT pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
SELECT pg_temp.ok(char_length(public.discord_start('install', (SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'))) = 48, 'propriétaire lance l''installation du bot');
SELECT public.discord_configure((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), '333333333333', 'general', jsonb_build_object('reminders', jsonb_build_array(60),
  'team_channels', jsonb_build_object((SELECT v FROM pg_temp.ids WHERE k = 'valo'), '444444444444')));
SELECT pg_temp.must_fail(format($$SELECT public.discord_configure(%L, 'pas-un-id', NULL, '{}')$$, (SELECT v FROM pg_temp.ids WHERE k = 'alpha')), 'salon Discord invalide');
SELECT pg_temp.must_fail(format($$SELECT public.discord_configure(%L, '333333333333', NULL, '{"team_channels":{"00000000-0000-0000-0000-000000000000":"555555555555"}}')$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'alpha')), 'salon rattaché à une équipe d''une autre structure');
SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
SELECT pg_temp.must_fail(format($$SELECT public.discord_configure(%L, '333333333333', NULL, '{}')$$, (SELECT v FROM pg_temp.ids WHERE k = 'alpha')), 'coach modifie les réglages Discord');
SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
INSERT INTO pg_temp.ids SELECT 'ev_next', public.save_event((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), jsonb_build_object(
  'title', 'Officiel', 'starts_at', now() + interval '1 day', 'ends_at', now() + interval '1 day 2 hours',
  'team_ids', jsonb_build_array((SELECT v FROM pg_temp.ids WHERE k = 'valo'))))::text;
SELECT pg_temp.reset();
INSERT INTO public.discord_links (user_id, discord_id, username) VALUES ('00000000-0000-0000-0000-000000000001', '999999999999', 'p1');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM public.discord_due() d WHERE d.kind = 'event_new' AND d.ref = (SELECT v FROM pg_temp.ids WHERE k = 'ev_next')
  AND d.channel_id = '444444444444' AND d.payload -> 'mentions' ? '999999999999'), 'nouvel événement : salon de l''équipe et mention du joueur relié');
INSERT INTO public.discord_sent (kind, ref) VALUES ('event_new', (SELECT v FROM pg_temp.ids WHERE k = 'ev_next'));
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.discord_due() d WHERE d.kind = 'event_new' AND d.ref = (SELECT v FROM pg_temp.ids WHERE k = 'ev_next')), 'pas de doublon après envoi');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM public.discord_due((SELECT starts_at - interval '30 minutes' FROM public.events WHERE id = (SELECT v::uuid FROM pg_temp.ids WHERE k = 'ev_next'))) d
  WHERE d.kind = 'event_reminder' AND d.payload ->> 'minutes' = '60'), 'rappel 1 h avant l''événement');

-- ── 12. Convocations, notifications, support, idées, réglages ─────
INSERT INTO public.platform_staff (user_id) VALUES ('00000000-0000-0000-0000-000000000005');
SELECT pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
INSERT INTO pg_temp.ids SELECT 'ev_rsvp', public.save_event((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), jsonb_build_object(
  'title', 'Scrim RSVP', 'starts_at', date_trunc('hour', now()) + interval '2 days', 'ends_at', date_trunc('hour', now()) + interval '2 days 2 hours',
  'team_ids', jsonb_build_array((SELECT v FROM pg_temp.ids WHERE k = 'valo'))))::text;
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.notifications), 'le créateur n''est pas notifié de sa propre convocation');
SELECT pg_temp.reset();

SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000001');
SELECT pg_temp.ok((SELECT count(*) FROM public.notifications WHERE kind = 'event_invite' AND data ->> 'event_id' = (SELECT v FROM pg_temp.ids WHERE k = 'ev_rsvp')) = 1, 'joueur notifié de sa convocation');
SELECT pg_temp.must_fail($$INSERT INTO public.notifications (user_id, kind) VALUES ('00000000-0000-0000-0000-000000000001', 'event_invite')$$, 'créer une notification depuis le client');
SELECT pg_temp.must_fail($$SELECT public.notify(ARRAY['00000000-0000-0000-0000-000000000002'::uuid], NULL, 'event_invite', '{}')$$, 'appeler notify() depuis le client');
SELECT pg_temp.ok(jsonb_array_length(public.my_pending_events((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'))) >= 1, 'convocation listée « à confirmer »');
SELECT public.respond_event((SELECT v::uuid FROM pg_temp.ids WHERE k = 'ev_rsvp'), 'late', 'Fin de cours à 20h15');
SELECT pg_temp.must_fail(format($$SELECT public.respond_event(%L, 'bogus')$$, (SELECT v FROM pg_temp.ids WHERE k = 'ev_rsvp')), 'réponse inconnue');
SELECT pg_temp.must_fail(format($$SELECT public.remind_event(%L)$$, (SELECT v FROM pg_temp.ids WHERE k = 'ev_rsvp')), 'joueur relance les convoqués');
SELECT public.mark_notifications_read();
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.notifications WHERE read_at IS NULL), 'notifications marquées lues');
-- Dispos du joueur sur le créneau
SELECT public.save_availability((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), jsonb_build_array(
  jsonb_build_object('slot_start', date_trunc('hour', now()) + interval '2 days', 'status', 'available'),
  jsonb_build_object('slot_start', date_trunc('hour', now()) + interval '2 days 1 hour', 'status', 'available')));
SELECT pg_temp.reset();

SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000002');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.notifications WHERE user_id = '00000000-0000-0000-0000-000000000001'), 'notifications d''autrui invisibles');
SELECT pg_temp.must_fail(format($$SELECT public.respond_event(%L, 'accepted')$$, (SELECT v FROM pg_temp.ids WHERE k = 'ev_rsvp')), 'répondre à un événement où l''on n''est pas convoqué');
SELECT pg_temp.must_fail(format('SELECT public.team_reliability(%L)', (SELECT v FROM pg_temp.ids WHERE k = 'valo')), 'fiabilité d''une équipe dont on ne fait pas partie');
SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000005');
SELECT pg_temp.ok(jsonb_array_length(public.event_availability((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), now(), now() + interval '3 hours',
  ARRAY['00000000-0000-0000-0000-000000000001'::uuid])) = 0, 'dispos d''un joueur masquées hors de son équipe');
SELECT pg_temp.reset();

SELECT pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
SELECT pg_temp.ok((SELECT (p ->> 'note') = 'Fin de cours à 20h15' AND p ->> 'response' = 'late'
  FROM jsonb_array_elements(public.list_events((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), now(), now() + interval '5 days')) e,
       jsonb_array_elements(e -> 'participants') p
  WHERE e ->> 'id' = (SELECT v FROM pg_temp.ids WHERE k = 'ev_rsvp') AND p ->> 'user_id' = '00000000-0000-0000-0000-000000000001'), 'le staff voit « en retard » et la raison');
SELECT pg_temp.ok((SELECT (a ->> 'available')::int = 2 AND (a ->> 'total')::int = 2
  FROM jsonb_array_elements(public.event_availability((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'),
       date_trunc('hour', now()) + interval '2 days', date_trunc('hour', now()) + interval '2 days 2 hours',
       ARRAY['00000000-0000-0000-0000-000000000001'::uuid])) a), 'dispos du joueur sur le créneau de l''événement');
SELECT pg_temp.must_fail(format($$SELECT public.event_availability(%L, now(), now() + interval '10 days', '{}')$$, (SELECT v FROM pg_temp.ids WHERE k = 'alpha')), 'plage de dispos trop longue');
SELECT pg_temp.ok((public.remind_event((SELECT v::uuid FROM pg_temp.ids WHERE k = 'ev_rsvp')) ->> 'sent')::int = 0, 'pas de relance pour qui a déjà répondu');
-- L'horaire change : la réponse est remise à zéro et le joueur prévenu
UPDATE pg_temp.ids SET v = v WHERE false;
SELECT public.save_event((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), jsonb_build_object('id', (SELECT v FROM pg_temp.ids WHERE k = 'ev_rsvp'),
  'title', 'Scrim RSVP', 'starts_at', date_trunc('hour', now()) + interval '2 days 1 hour', 'ends_at', date_trunc('hour', now()) + interval '2 days 3 hours',
  'team_ids', jsonb_build_array((SELECT v FROM pg_temp.ids WHERE k = 'valo'))));
SELECT pg_temp.ok((SELECT response FROM public.event_participants WHERE event_id = (SELECT v::uuid FROM pg_temp.ids WHERE k = 'ev_rsvp')
  AND user_id = '00000000-0000-0000-0000-000000000001') = 'pending', 'horaire modifié : réponse remise à « en attente »');
SELECT pg_temp.ok((public.remind_event((SELECT v::uuid FROM pg_temp.ids WHERE k = 'ev_rsvp')) ->> 'sent')::int = 1, 'relance envoyée au joueur sans réponse');
SELECT pg_temp.ok((public.remind_event((SELECT v::uuid FROM pg_temp.ids WHERE k = 'ev_rsvp')) ->> 'sent')::int = 0, 'relance limitée (une fois toutes les 6 h)');
SELECT pg_temp.ok(jsonb_array_length(public.team_reliability((SELECT v::uuid FROM pg_temp.ids WHERE k = 'valo'))) >= 2, 'fiabilité calculée pour le staff');
SELECT pg_temp.reset();
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM public.discord_due() d WHERE d.kind = 'rsvp_nudge' AND d.payload ->> 'event_id' = (SELECT v FROM pg_temp.ids WHERE k = 'ev_rsvp')
  AND jsonb_array_length(d.payload -> 'pending') >= 1), 'relance publiée sur Discord avec les joueurs sans réponse');
SELECT pg_temp.ok((public.discord_respond('999999999999', (SELECT v::uuid FROM pg_temp.ids WHERE k = 'ev_rsvp'), 'late', 'Bus en retard') ->> 'ok')::boolean, 'réponse « en retard » depuis un bouton Discord');
SELECT pg_temp.ok((public.discord_respond('111111111111', (SELECT v::uuid FROM pg_temp.ids WHERE k = 'ev_rsvp'), 'accepted') ->> 'error') = 'not_linked', 'bouton Discord d''un compte non relié refusé');

SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000001');
SELECT pg_temp.ok((SELECT count(*) FROM public.notifications WHERE kind IN ('event_moved', 'event_nudge')) = 2, 'joueur prévenu du changement d''horaire et relancé');
-- Préférences : couper les notifications d'événements
INSERT INTO public.user_settings (user_id, prefs) VALUES ('00000000-0000-0000-0000-000000000001', '{"notify":{"event":false}}');
SELECT pg_temp.must_fail($$INSERT INTO public.user_settings (user_id, prefs) VALUES ('00000000-0000-0000-0000-000000000002', '{}')$$, 'écrire les réglages d''un autre');
SELECT pg_temp.ok((public.export_my_data() #>> '{account,email}') = 'p1@alpha.gg', 'export de ses propres données');
SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000002');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.user_settings), 'réglages d''autrui invisibles');
SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
SELECT public.save_event((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), jsonb_build_object('id', (SELECT v FROM pg_temp.ids WHERE k = 'ev_rsvp'),
  'title', 'Scrim RSVP', 'starts_at', date_trunc('hour', now()) + interval '2 days 1 hour', 'ends_at', date_trunc('hour', now()) + interval '2 days 3 hours',
  'team_ids', jsonb_build_array((SELECT v FROM pg_temp.ids WHERE k = 'valo')), 'status', 'cancelled'));
SELECT pg_temp.reset();
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.notifications WHERE user_id = '00000000-0000-0000-0000-000000000001' AND kind = 'event_cancelled'), 'préférence respectée : pas de notification d''événement');
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000001');
SELECT pg_temp.must_fail(format($$SELECT public.respond_event(%L, 'accepted')$$, (SELECT v FROM pg_temp.ids WHERE k = 'ev_rsvp')), 'répondre à un événement annulé');
SELECT pg_temp.must_fail(format($$SELECT public.discord_respond('999999999999', %L, 'accepted')$$, (SELECT v FROM pg_temp.ids WHERE k = 'ev_rsvp')), 'discord_respond appelé depuis le client');

-- Support
INSERT INTO pg_temp.ids SELECT 'ticket', (public.create_ticket('bug', 'Le planning ne charge pas', 'Depuis ce matin la page reste blanche.', (SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha')) ->> 'id');
SELECT pg_temp.must_fail($$SELECT public.create_ticket('bug', 'Sujet', 'court')$$, 'ticket au message trop court');
SELECT pg_temp.must_fail($$SELECT public.create_ticket('bug', 'Sujet valide', 'Message assez long pour passer', NULL, 'urgent')$$, 'utilisateur choisit la priorité « urgente »');
SELECT pg_temp.must_fail($$INSERT INTO public.support_tickets (user_id, category, subject) VALUES ('00000000-0000-0000-0000-000000000001', 'bug', 'Direct')$$, 'écrire un ticket sans passer par la fonction');
SELECT pg_temp.must_fail(format($$SELECT public.reply_ticket(%L, 'note', true)$$, (SELECT v FROM pg_temp.ids WHERE k = 'ticket')), 'utilisateur écrit une note interne');
SELECT pg_temp.must_fail(format($$SELECT public.set_ticket_status(%L, 'answered')$$, (SELECT v FROM pg_temp.ids WHERE k = 'ticket')), 'utilisateur passe sa demande en « répondu »');
SELECT pg_temp.must_fail('SELECT public.support_queue()', 'utilisateur lit la file du support');
SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000002');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.support_tickets), 'tickets d''autrui invisibles');
SELECT pg_temp.must_fail(format('SELECT public.get_ticket(%L)', (SELECT v FROM pg_temp.ids WHERE k = 'ticket')), 'lire le fil d''un ticket d''autrui');
SELECT pg_temp.must_fail(format($$SELECT public.reply_ticket(%L, 'intrus')$$, (SELECT v FROM pg_temp.ids WHERE k = 'ticket')), 'répondre au ticket d''autrui');
SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000005');
SELECT pg_temp.must_fail($$INSERT INTO public.platform_staff (user_id) VALUES ('00000000-0000-0000-0000-000000000002')$$, 'se nommer membre du support');
SELECT pg_temp.ok(jsonb_array_length(public.support_queue('open')) = 1, 'le support voit la demande');
SELECT pg_temp.ok((SELECT count(*) FROM public.notifications WHERE kind = 'ticket_new') = 1, 'le support est notifié du nouveau ticket');
SELECT public.reply_ticket((SELECT v::uuid FROM pg_temp.ids WHERE k = 'ticket'), 'Note interne : vérifier les logs', true);
SELECT public.reply_ticket((SELECT v::uuid FROM pg_temp.ids WHERE k = 'ticket'), 'Bonjour, pouvez-vous vider le cache ?');
SELECT pg_temp.ok((SELECT status FROM public.support_tickets WHERE id = (SELECT v::uuid FROM pg_temp.ids WHERE k = 'ticket')) = 'answered', 'réponse du support : statut « répondu »');
SELECT pg_temp.ok((public.get_ticket((SELECT v::uuid FROM pg_temp.ids WHERE k = 'ticket')) #>> '{author,email}') = 'p1@alpha.gg', 'le support voit l''e-mail de l''auteur');
SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000001');
SELECT pg_temp.ok((SELECT count(*) FROM public.support_messages) = 2, 'note interne invisible de l''utilisateur');
SELECT pg_temp.ok((public.get_ticket((SELECT v::uuid FROM pg_temp.ids WHERE k = 'ticket')) #>> '{author,email}') IS NULL, 'pas d''e-mail exposé dans la vue utilisateur');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM public.notifications WHERE kind = 'ticket_reply'), 'utilisateur notifié de la réponse du support');
SELECT public.set_ticket_status((SELECT v::uuid FROM pg_temp.ids WHERE k = 'ticket'), 'resolved');
SELECT public.rate_ticket((SELECT v::uuid FROM pg_temp.ids WHERE k = 'ticket'), 5);
SELECT pg_temp.ok((SELECT rating FROM public.support_tickets) = 5, 'demande résolue et notée');

-- Idées
INSERT INTO pg_temp.ids SELECT 'idea', public.create_idea('Synchroniser le planning avec Google Agenda', 'Export iCal', 'planning')::text;
SELECT pg_temp.must_fail(format($$UPDATE public.feature_requests SET votes = 999 WHERE id = %L$$, (SELECT v FROM pg_temp.ids WHERE k = 'idea')), 'gonfler les votes en direct');
SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000002');
SELECT pg_temp.ok(public.vote_idea((SELECT v::uuid FROM pg_temp.ids WHERE k = 'idea'), true) = 2, 'vote ajouté');
SELECT pg_temp.ok(public.vote_idea((SELECT v::uuid FROM pg_temp.ids WHERE k = 'idea'), true) = 2, 'un seul vote par personne');
SELECT pg_temp.must_fail(format($$SELECT public.set_idea_status(%L, 'planned')$$, (SELECT v FROM pg_temp.ids WHERE k = 'idea')), 'utilisateur change le statut d''une idée');
SELECT pg_temp.must_fail(format('SELECT public.delete_idea(%L)', (SELECT v FROM pg_temp.ids WHERE k = 'idea')), 'supprimer l''idée d''un autre');
SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000005');
SELECT public.set_idea_status((SELECT v::uuid FROM pg_temp.ids WHERE k = 'idea'), 'done', 'Disponible dans la v5');
SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000002');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM public.notifications WHERE kind = 'idea_status'), 'votant prévenu du changement de statut');
SELECT pg_temp.must_fail(format($$SELECT public.vote_idea(%L, false)$$, (SELECT v FROM pg_temp.ids WHERE k = 'idea')), 'vote fermé sur une idée livrée');
SELECT pg_temp.reset();
SELECT pg_temp.as_anon();
SELECT pg_temp.must_fail($$SELECT public.list_ideas()$$, 'visiteur non connecté lit les idées');
SELECT pg_temp.reset();

-- ── 14. Version 1.1 : messages de la plateforme, panel, pages publiques, résultats, analyse LoL ──
-- Panel : réservé à l'équipe E-Team Manager
SELECT pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
SELECT pg_temp.must_fail($$SELECT public.staff_orgs()$$, 'propriétaire de structure ouvre le panel plateforme');
SELECT pg_temp.must_fail($$SELECT public.staff_send_message('message','all',NULL,NULL,'x','y')$$, 'propriétaire envoie un message à tout le monde');
SELECT pg_temp.must_fail($$SELECT * FROM public.platform_messages$$, 'lecture directe de la table des messages');
SELECT pg_temp.reset();
SELECT pg_temp.as_anon();
SELECT pg_temp.must_fail($$SELECT public.staff_platform_overview()$$, 'visiteur ouvre le panel plateforme');
SELECT pg_temp.must_fail($$SELECT public.my_platform_messages()$$, 'visiteur lit les messages');
SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000005');
SELECT pg_temp.ok(jsonb_array_length(public.staff_orgs()) >= 1, 'panel : liste des structures');
SELECT pg_temp.ok((public.staff_platform_overview() ->> 'orgs')::int >= 1, 'panel : chiffres clés');
SELECT pg_temp.ok(jsonb_array_length(public.staff_org_detail((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha')) -> 'members') >= 4, 'panel : membres d''une structure');
SELECT pg_temp.must_fail(format($$SELECT public.staff_remove_member(%L, '00000000-0000-0000-0000-00000000000a')$$, (SELECT v FROM pg_temp.ids WHERE k = 'alpha')), 'panel : retirer le propriétaire');
INSERT INTO pg_temp.ids SELECT 'msg_all', public.staff_send_message('patch_note', 'all', NULL, NULL, 'Version 1.1', '<p>Nouveautés</p>', '1.1.0')::text;
INSERT INTO pg_temp.ids SELECT 'msg_lol', public.staff_send_message('message', 'team', NULL, (SELECT v::uuid FROM pg_temp.ids WHERE k = 'lol'), 'Bienvenue LoL', '<p>Merci</p>')::text;
SELECT pg_temp.must_fail($$SELECT public.staff_send_message('patch_note','org',NULL,NULL,'x','y')$$, 'note de version ciblée sans structure');
SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000001');
SELECT pg_temp.ok(jsonb_array_length(public.my_platform_messages()) = 2, 'P1 (remplaçant LoL) : note de version + message d''équipe');
SELECT pg_temp.ok((SELECT count(*) FROM public.notifications WHERE kind = 'platform_message') = 2, 'P1 (remplaçant LoL) : deux notifications dans la cloche');
SELECT public.dismiss_platform_messages(ARRAY[(SELECT v::uuid FROM pg_temp.ids WHERE k = 'msg_all')]);
SELECT pg_temp.ok(jsonb_array_length(public.my_platform_messages()) = 1, 'note de version fermée : elle ne se rouvre plus');
SELECT pg_temp.ok((SELECT count(*) FROM public.notifications WHERE kind = 'platform_message' AND read_at IS NULL) = 1, 'notification correspondante lue');
SELECT pg_temp.ok(public.get_platform_message((SELECT v::uuid FROM pg_temp.ids WHERE k = 'msg_all')) ->> 'title' = 'Version 1.1', 'message déjà lu : relisible depuis la cloche');
SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000ff');
SELECT pg_temp.ok(jsonb_array_length(public.my_platform_messages()) = 1, 'hors équipe LoL : seulement la note de version');
SELECT pg_temp.ok(public.get_platform_message((SELECT v::uuid FROM pg_temp.ids WHERE k = 'msg_lol')) IS NULL, 'hors équipe LoL : ne lit pas pas le message de l''équipe LoL');
SELECT pg_temp.reset();

-- Pages publiques : fermées par défaut, ouvertes par le propriétaire, sans e-mails
SELECT pg_temp.as_anon();
SELECT pg_temp.ok(public.public_org('alpha-esport') IS NULL, 'page publique fermée par défaut');
SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000001');
UPDATE public.organizations SET public_enabled = true;
SELECT pg_temp.reset();
SELECT pg_temp.ok(NOT (SELECT public_enabled FROM public.organizations WHERE id = (SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha')), 'un joueur ne peut pas ouvrir la page publique');
SELECT pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
UPDATE public.organizations SET public_enabled = true, public_bio = 'Structure test', socials = '{"x":"https://x.com/alpha"}' WHERE id = (SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha');
SELECT pg_temp.must_fail(format($$UPDATE public.organizations SET socials = '{"x":"javascript:alert(1)"}' WHERE id = %L$$, (SELECT v FROM pg_temp.ids WHERE k = 'alpha')), 'lien social non https refusé');
SELECT pg_temp.reset();
SELECT pg_temp.as_anon();
SELECT pg_temp.ok(jsonb_array_length(public.public_org('alpha-esport') -> 'teams') >= 2, 'page publique : équipes visibles');
SELECT pg_temp.ok(jsonb_array_length(public.public_team('alpha-esport', (SELECT v::uuid FROM pg_temp.ids WHERE k = 'lol')) -> 'roster') >= 1, 'page d''équipe publique : roster');
SELECT pg_temp.ok(public.public_team('alpha-esport', (SELECT v::uuid FROM pg_temp.ids WHERE k = 'lol'))::text NOT LIKE '%@alpha.gg%', 'page publique : aucun e-mail');
SELECT pg_temp.ok(public.public_team('alpha-esport', gen_random_uuid()) IS NULL, 'équipe inconnue invisible');
SELECT pg_temp.must_fail($$SELECT count(*) FROM public.teams WHERE public_hidden = false$$, 'visiteur lit la table des équipes');
SELECT pg_temp.reset();

-- Rappel de saisie du résultat après un scrim terminé
WITH e AS (
  INSERT INTO public.events (org_id, category_id, title, starts_at, ends_at)
  SELECT (SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), c.id, 'Scrim vs Test', now() - interval '3 hours', now() - interval '30 minutes'
  FROM public.event_categories c WHERE c.org_id = (SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha') AND c.name = 'Scrim' RETURNING id)
INSERT INTO public.event_teams (event_id, team_id) SELECT id, (SELECT v::uuid FROM pg_temp.ids WHERE k = 'valo') FROM e;
SELECT pg_temp.ok(public.results_due_notify() = 1, 'scrim terminé sans résultat détecté');
SELECT pg_temp.ok(public.results_due_notify() = 0, 'rappel envoyé une seule fois');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM public.notifications WHERE kind = 'result_due' AND user_id = '00000000-0000-0000-0000-00000000000c'), 'le coach reçoit « rentrer le résultat »');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.notifications WHERE kind = 'result_due' AND user_id = '00000000-0000-0000-0000-000000000001'), 'le joueur ne reçoit pas le rappel');
SELECT pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
SELECT pg_temp.must_fail($$SELECT public.results_due_notify()$$, 'un membre déclenche le rappel à la main');
SELECT pg_temp.reset();

-- Analyse LoL
WITH m AS (
  INSERT INTO public.matches (org_id, team_id, opponent, played_at, score_us, score_them, duration, source, details)
  VALUES ((SELECT v::uuid FROM pg_temp.ids WHERE k = 'alpha'), (SELECT v::uuid FROM pg_temp.ids WHERE k = 'lol'), 'Test', now(), 1, 0, 1800, 'lol_api', '{"first_tower":"us"}')
  RETURNING id, org_id, team_id)
INSERT INTO public.match_players (match_id, org_id, team_id, side, name, kills, deaths, assists, stats)
SELECT m.id, m.org_id, m.team_id, 'us', r.n, r.k, r.d, r.a, jsonb_build_object('gold', r.g, 'dmg', r.dm, 'cs', r.cs, 'vision', r.v, 'role', r.role, 'pinks', r.p)
FROM m, (VALUES ('T', 'TOP', 3, 2, 4, 12000, 20000, 250, 20, 1), ('J', 'JUNGLE', 4, 1, 8, 11000, 15000, 180, 40, 4), ('M', 'MIDDLE', 6, 2, 5, 13000, 26000, 270, 25, 2),
             ('A', 'BOTTOM', 7, 1, 4, 14000, 28000, 300, 18, 1), ('S', 'UTILITY', 0, 3, 15, 7000, 8000, 40, 80, 8)) r(n, role, k, d, a, g, dm, cs, v, p);
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000001');
SELECT pg_temp.ok((public.team_lol_analysis((SELECT v::uuid FROM pg_temp.ids WHERE k = 'lol')) ->> 'gold_per_min')::int = 1900, 'analyse LoL : or par minute');
SELECT pg_temp.ok((public.team_lol_analysis((SELECT v::uuid FROM pg_temp.ids WHERE k = 'lol')) ->> 'first_tower_pct')::int = 100, 'analyse LoL : première tourelle');
SELECT pg_temp.ok((public.team_lol_analysis((SELECT v::uuid FROM pg_temp.ids WHERE k = 'lol')) #>> '{roles,support,kp_pct}')::numeric = 75, 'analyse LoL : participation aux kills du support');
SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000ff');
SELECT pg_temp.ok((public.team_lol_analysis((SELECT v::uuid FROM pg_temp.ids WHERE k = 'lol')) ->> 'games')::int = 0, 'analyse LoL : rien pour une autre structure');
SELECT pg_temp.reset();

-- ── 15. Recherche de scrims ──────────────────────────────────────
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000ff');
INSERT INTO pg_temp.ids SELECT 'delta', public.create_organization('Delta Gaming', 'DLT', 'fr')::text;
WITH t AS (INSERT INTO public.teams (org_id, game_id, name) SELECT (SELECT v::uuid FROM pg_temp.ids WHERE k = 'delta'), id, 'Delta LoL' FROM public.games WHERE slug = 'league-of-legends' RETURNING id)
INSERT INTO pg_temp.ids SELECT 'delta_lol', id::text FROM t;
SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
INSERT INTO pg_temp.ids SELECT 'post', public.scrim_post_save((SELECT v::uuid FROM pg_temp.ids WHERE k = 'lol'),
  jsonb_build_object('starts_at', now() + interval '1 day', 'ends_at', now() + interval '1 day 2 hours', 'format', '3 games', 'region', 'euw', 'rank', 5, 'note', 'Fearless'))::text;
SELECT pg_temp.must_fail(format($$SELECT public.scrim_request_send(%L, %L)$$, (SELECT v FROM pg_temp.ids WHERE k = 'post'), (SELECT v FROM pg_temp.ids WHERE k = 'lol')), 'scrim : demande sur son propre créneau');
SELECT pg_temp.must_fail(format($$SELECT public.scrim_request_send(%L, %L)$$, (SELECT v FROM pg_temp.ids WHERE k = 'post'), (SELECT v FROM pg_temp.ids WHERE k = 'valo')), 'scrim : équipe d''un autre jeu');
SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000001');
SELECT pg_temp.must_fail(format($$SELECT public.scrim_post_save(%L, jsonb_build_object('starts_at', now() + interval '1 day', 'ends_at', now() + interval '1 day 2 hours'))$$, (SELECT v FROM pg_temp.ids WHERE k = 'lol')), 'scrim : un joueur publie un créneau');
SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000ff');
SELECT pg_temp.ok(jsonb_array_length(public.scrim_board((SELECT v::uuid FROM pg_temp.ids WHERE k = 'delta_lol'), now(), now() + interval '3 days')) = 1, 'scrim : créneau visible par une autre structure du même jeu');
SELECT pg_temp.ok(jsonb_array_length(public.scrim_board((SELECT v::uuid FROM pg_temp.ids WHERE k = 'delta_lol'), now(), now() + interval '3 days', 6, 9)) = 0, 'scrim : filtre de niveau');
SELECT pg_temp.ok(public.scrim_board((SELECT v::uuid FROM pg_temp.ids WHERE k = 'delta_lol'), now(), now() + interval '3 days')::text NOT LIKE '%@alpha.gg%', 'scrim : aucune adresse e-mail dans le tableau');
SELECT pg_temp.must_fail(format($$SELECT public.scrim_board(%L, now(), now() + interval '3 days')$$, (SELECT v FROM pg_temp.ids WHERE k = 'lol')), 'scrim : lire le tableau au nom d''une équipe d''une autre structure');
INSERT INTO pg_temp.ids SELECT 'sreq', public.scrim_request_send((SELECT v::uuid FROM pg_temp.ids WHERE k = 'post'), (SELECT v::uuid FROM pg_temp.ids WHERE k = 'delta_lol'), 'Dispo pour 3 games ?')::text;
SELECT pg_temp.must_fail(format($$SELECT public.scrim_request_respond(%L, true)$$, (SELECT v FROM pg_temp.ids WHERE k = 'sreq')), 'scrim : le demandeur accepte sa propre demande');
SELECT pg_temp.reset();
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM public.notifications WHERE kind = 'scrim_request' AND user_id = '00000000-0000-0000-0000-00000000000a'), 'scrim : le staff de l''équipe est notifié de la demande');
SELECT pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
SELECT pg_temp.ok(jsonb_array_length(public.scrim_inbox((SELECT v::uuid FROM pg_temp.ids WHERE k = 'lol')) #> '{posts,0,requests}') = 1, 'scrim : demande reçue dans la boîte');
SELECT public.scrim_message_send((SELECT v::uuid FROM pg_temp.ids WHERE k = 'sreq'), 'Oui, 20h ?');
SELECT pg_temp.ok(jsonb_array_length(public.scrim_thread((SELECT v::uuid FROM pg_temp.ids WHERE k = 'sreq')) -> 'messages') = 2, 'scrim : discussion entre les deux équipes');
SELECT public.scrim_request_respond((SELECT v::uuid FROM pg_temp.ids WHERE k = 'sreq'), true);
SELECT pg_temp.reset();
SELECT pg_temp.ok((SELECT status FROM public.scrim_posts WHERE id = (SELECT v::uuid FROM pg_temp.ids WHERE k = 'post')) = 'matched', 'scrim : créneau réservé');
SELECT pg_temp.ok((SELECT count(*) FROM public.events e JOIN public.event_teams et ON et.event_id = e.id
                   WHERE et.team_id IN ((SELECT v::uuid FROM pg_temp.ids WHERE k = 'lol'), (SELECT v::uuid FROM pg_temp.ids WHERE k = 'delta_lol')) AND e.title LIKE 'Scrim vs %') = 2, 'scrim : ajouté au planning des deux équipes');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM public.notifications WHERE kind = 'scrim_accepted' AND user_id = '00000000-0000-0000-0000-0000000000ff'), 'scrim : le demandeur est prévenu');
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000002');
SELECT pg_temp.must_fail(format($$SELECT public.scrim_thread(%L)$$, (SELECT v FROM pg_temp.ids WHERE k = 'sreq')), 'scrim : un tiers lit la discussion');
SELECT pg_temp.reset();

-- ── 11. Double authentification ───────────────────────────────────
INSERT INTO auth.mfa_factors (user_id, status) VALUES ('00000000-0000-0000-0000-000000000001', 'verified');
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000001');
SELECT pg_temp.ok(jsonb_array_length(public.my_organizations()) = 0, 'A2F activée + session non validée : aucune donnée');
SELECT pg_temp.ok((SELECT count(*) FROM public.teams) = 0, 'A2F activée + session non validée : RLS ferme l''accès');
SELECT pg_temp.reset();
SELECT pg_temp.as_user_aal2('00000000-0000-0000-0000-000000000001');
SELECT pg_temp.ok(jsonb_array_length(public.my_organizations()) = 1, 'A2F validée (aal2) : accès rétabli');
SELECT pg_temp.reset();

-- Structure qui exige l'A2F pour la gestion
SELECT pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
SELECT pg_temp.must_fail($$UPDATE public.organizations SET require_mfa = true$$, 'activer « A2F obligatoire » sans session A2F');
SELECT pg_temp.reset();
SELECT pg_temp.as_user_aal2('00000000-0000-0000-0000-00000000000a');
UPDATE public.organizations SET require_mfa = true;
SELECT pg_temp.reset();
SELECT pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
SELECT pg_temp.must_fail(format($$SELECT public.save_event(%L, jsonb_build_object('title','x','starts_at',now(),'ends_at',now()+interval '1 hour','team_ids',jsonb_build_array(%L)))$$,
  (SELECT v FROM pg_temp.ids WHERE k = 'alpha'), (SELECT v FROM pg_temp.ids WHERE k = 'valo')), 'A2F exigée : le coach sans A2F ne peut plus gérer');
SELECT pg_temp.ok((SELECT count(*) FROM public.compositions) > 0, 'A2F exigée : la consultation reste possible');
SELECT pg_temp.reset();

\echo '✔ Tous les tests de sécurité sont passés.'
