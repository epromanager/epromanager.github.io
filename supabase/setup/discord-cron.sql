-- Planifie l'envoi des notifications Discord toutes les 5 minutes (à exécuter une fois dans l'éditeur SQL
-- de Supabase, après avoir activé les extensions pg_cron et pg_net dans Database > Extensions).
-- Remplacez <PROJET> et <CRON_SECRET> (même valeur que le secret CRON_SECRET des Edge Functions).
SELECT cron.schedule('discord-notify', '*/5 * * * *', $$
  SELECT net.http_post(
    url := 'https://<PROJET>.supabase.co/functions/v1/discord-notify',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', '<CRON_SECRET>'),
    body := '{}'::jsonb);
$$);
-- Pour arrêter : SELECT cron.unschedule('discord-notify');
