-- ════════════════════════════════════════════════════════════════
-- E-Team Manager — stockage des logos (Supabase Storage)
-- Bucket public « logos » : lecture libre (images affichées sur le site),
-- écriture uniquement là où can_write_logo() l'autorise. 1 Mo max, images seulement.
-- Ignoré si le schéma storage n'existe pas (base de test locale).
-- ════════════════════════════════════════════════════════════════
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'storage') THEN
    RAISE NOTICE 'schéma storage absent : migration des logos ignorée';
    RETURN;
  END IF;

  INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  VALUES ('logos', 'logos', true, 1048576, ARRAY['image/webp', 'image/png', 'image/jpeg'])
  ON CONFLICT (id) DO UPDATE SET public = true, file_size_limit = 1048576, allowed_mime_types = ARRAY['image/webp', 'image/png', 'image/jpeg'];

  EXECUTE 'DROP POLICY IF EXISTS logos_insert ON storage.objects';
  EXECUTE 'DROP POLICY IF EXISTS logos_update ON storage.objects';
  EXECUTE 'DROP POLICY IF EXISTS logos_delete ON storage.objects';
  EXECUTE $p$CREATE POLICY logos_insert ON storage.objects FOR INSERT TO authenticated
            WITH CHECK (bucket_id = 'logos' AND public.can_write_logo(name))$p$;
  EXECUTE $p$CREATE POLICY logos_update ON storage.objects FOR UPDATE TO authenticated
            USING (bucket_id = 'logos' AND public.can_write_logo(name)) WITH CHECK (bucket_id = 'logos' AND public.can_write_logo(name))$p$;
  EXECUTE $p$CREATE POLICY logos_delete ON storage.objects FOR DELETE TO authenticated
            USING (bucket_id = 'logos' AND public.can_write_logo(name))$p$;
END $$;
