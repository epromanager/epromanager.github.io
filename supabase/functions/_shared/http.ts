// Outils communs aux fonctions serveur : CORS limité au site, réponses JSON, client Supabase.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';

export const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
// Clés du projet : nouvelles clés (publishable / secret) si présentes, sinon anciennes (anon / service_role)
const envKey = (json: string, legacy: string) => {
  try { const k = JSON.parse(Deno.env.get(json) || '{}').default; if (k) return k as string; } catch { /* format inattendu */ }
  return Deno.env.get(legacy)!;
};
export const ANON_KEY = envKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY');
export const SERVICE_KEY = envKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY');
export const SITE_URL = (Deno.env.get('SITE_URL') || '').replace(/\/+$/, '');
const EXTRA_ORIGINS = (Deno.env.get('EXTRA_ORIGINS') || '').split(',').map(s => s.trim()).filter(Boolean);

export function cors(req: Request) {
  const origin = req.headers.get('Origin') || '';
  const allowed = [SITE_URL ? new URL(SITE_URL).origin : '', ...EXTRA_ORIGINS].filter(Boolean);
  return {
    'Access-Control-Allow-Origin': allowed.includes(origin) ? origin : allowed[0] || 'null',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Vary': 'Origin',
  };
}
export const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } });

/** Client agissant AVEC les droits de l'appelant (RLS appliquée). */
export const userClient = (req: Request) => createClient(SUPABASE_URL, ANON_KEY, {
  global: { headers: { Authorization: req.headers.get('Authorization') || '' } }, auth: { persistSession: false },
});
/** Client serveur (rôle service) : à n'utiliser qu'après les vérifications de droits. */
export const serviceClient = () => createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
