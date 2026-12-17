-- Fonctions serveur (Edge Functions, clé secrète) : le rôle service doit pouvoir appeler les fonctions
-- réservées au serveur (discord_due, discord_respond, user_exists_by_email…). Il contourne déjà la RLS ;
-- ce droit explicite évite les « permission denied » quand les droits par défaut du projet ne le couvrent pas.
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO service_role;
