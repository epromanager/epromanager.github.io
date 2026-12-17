-- Planifie l'envoi des notifications Discord toutes les 5 minutes.
-- À exécuter une fois dans l'éditeur SQL de Supabase, en mettant la référence du projet dans l'URL ci-dessous.
-- Le secret partagé entre le cron et la fonction est généré et rangé dans le coffre (Vault) :
-- personne n'a à le copier.
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;
SELECT vault.create_secret(encode(gen_random_bytes(32), 'hex'), 'discord_cron', 'Secret du cron discord-notify')
 WHERE NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'discord_cron');
SELECT cron.unschedule('discord-notify') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'discord-notify');
SELECT cron.schedule('discord-notify', '*/5 * * * *', $$
  SELECT net.http_post(
    url := 'https://<PROJET>.supabase.co/functions/v1/discord-notify',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'discord_cron')),
    body := '{}'::jsonb);
$$);
-- Pour arrêter : SELECT cron.unschedule('discord-notify');
