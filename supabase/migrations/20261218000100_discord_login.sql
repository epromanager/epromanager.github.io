-- ════════════════════════════════════════════════════════════════
-- Connexion / inscription avec Discord (fournisseur OAuth « discord » de Supabase Auth)
--  · le pseudo Discord devient le nom affiché d'un compte créé par Discord ;
--  · toute identité Discord (nouveau compte ou compte existant relié) relie aussi le compte
--    au bot (discord_links), pour les mentions et les commandes /planning, /dispos.
-- ════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  m jsonb := coalesce(NEW.raw_user_meta_data, '{}'::jsonb);
  v_name text;
BEGIN
  v_name := coalesce(
    nullif(btrim(m ->> 'display_name'), ''),
    nullif(btrim(m -> 'custom_claims' ->> 'global_name'), ''),   -- Discord : nom affiché
    nullif(btrim(regexp_replace(coalesce(m ->> 'full_name', m ->> 'name', ''), '#0$', '')), ''),
    nullif(split_part(coalesce(NEW.email, ''), '@', 1), ''),
    'Player');
  INSERT INTO public.profiles (id, display_name, locale)
  VALUES (
    NEW.id,
    left(v_name, 40),
    CASE WHEN (m ->> 'locale') ~ '^[a-z]{2}$' THEN m ->> 'locale' ELSE 'fr' END
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

-- Identité Discord ajoutée (connexion Discord) → liaison au bot, si ce compte Discord n'est pas déjà relié à un autre
CREATE OR REPLACE FUNCTION public.handle_discord_identity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  d jsonb := coalesce(NEW.identity_data, '{}'::jsonb);
  v_id text := coalesce(NEW.provider_id, d ->> 'provider_id', d ->> 'sub');
BEGIN
  IF NEW.provider = 'discord' AND v_id ~ '^[0-9]{5,25}$' THEN
    INSERT INTO public.discord_links (user_id, discord_id, username)
    VALUES (NEW.user_id, v_id, left(coalesce(d -> 'custom_claims' ->> 'global_name', regexp_replace(coalesce(d ->> 'name', d ->> 'full_name', ''), '#0$', '')), 64))
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
EXCEPTION WHEN others THEN
  RETURN NEW;  -- ne jamais bloquer une connexion pour une liaison au bot
END;
$$;
REVOKE ALL ON FUNCTION public.handle_discord_identity() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF to_regclass('auth.identities') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS on_auth_identity_discord ON auth.identities;
    CREATE TRIGGER on_auth_identity_discord AFTER INSERT ON auth.identities
      FOR EACH ROW EXECUTE FUNCTION public.handle_discord_identity();
  END IF;
END $$;
