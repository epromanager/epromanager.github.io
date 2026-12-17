-- Fonctions serveur (Edge Functions, clé secrète) : le rôle service doit pouvoir lire et écrire les tables
-- et appeler les fonctions réservées au serveur (discord_due, discord_respond, user_exists_by_email…).
-- Sur les projets Supabase récents, les droits par défaut ne lui donnent plus rien sur les objets créés
-- par les migrations : on les accorde explicitement. Le rôle service contourne déjà la RLS.
GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO service_role;
