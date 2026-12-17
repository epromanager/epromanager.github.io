-- Rappels Discord : secret du cron conservé dans le coffre de la base (Vault).
-- Le secret est généré côté serveur (supabase/setup/discord-cron.sql) : personne n'a à le voir ni à le copier.
CREATE OR REPLACE FUNCTION public.cron_secret_ok(p_secret text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF p_secret IS NULL OR length(p_secret) < 32 THEN RETURN false; END IF;
  RETURN EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'discord_cron' AND decrypted_secret = p_secret);
EXCEPTION WHEN undefined_table OR invalid_schema_name THEN
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.cron_secret_ok(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cron_secret_ok(text) TO service_role;
