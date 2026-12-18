-- ════════════════════════════════════════════════════════════════
-- Discord relié comme identité de connexion (Mon compte → Connexions → linkIdentity)
--  · la liaison au bot suit l'identité Discord du compte (mise à jour si un autre identifiant était relié) ;
--  · retirer l'identité Discord retire aussi la liaison au bot.
-- ════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.handle_discord_identity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  d jsonb;
  v_id text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.provider = 'discord' THEN
      DELETE FROM public.discord_links WHERE user_id = OLD.user_id AND discord_id = OLD.provider_id;
    END IF;
    RETURN OLD;
  END IF;
  d := coalesce(NEW.identity_data, '{}'::jsonb);
  v_id := coalesce(NEW.provider_id, d ->> 'provider_id', d ->> 'sub');
  IF NEW.provider = 'discord' AND v_id ~ '^[0-9]{5,25}$' THEN
    INSERT INTO public.discord_links (user_id, discord_id, username)
    VALUES (NEW.user_id, v_id, left(coalesce(d -> 'custom_claims' ->> 'global_name', regexp_replace(coalesce(d ->> 'name', d ->> 'full_name', ''), '#0$', '')), 64))
    ON CONFLICT (user_id) DO UPDATE SET discord_id = EXCLUDED.discord_id, username = EXCLUDED.username, linked_at = now();
  END IF;
  RETURN NEW;
EXCEPTION WHEN others THEN
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;  -- ne jamais bloquer une connexion pour la liaison au bot
END;
$$;
REVOKE ALL ON FUNCTION public.handle_discord_identity() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF to_regclass('auth.identities') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS on_auth_identity_discord ON auth.identities;
    CREATE TRIGGER on_auth_identity_discord AFTER INSERT ON auth.identities
      FOR EACH ROW EXECUTE FUNCTION public.handle_discord_identity();
    DROP TRIGGER IF EXISTS on_auth_identity_discord_removed ON auth.identities;
    CREATE TRIGGER on_auth_identity_discord_removed AFTER DELETE ON auth.identities
      FOR EACH ROW EXECUTE FUNCTION public.handle_discord_identity();
  END IF;
END $$;
