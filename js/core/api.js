// ─────────────────────────────────────────────────────────────────
// Accès aux données. Client Supabase embarqué (version figée dans
// js/vendor/supabase.js) : aucun script tiers chargé à l'exécution.
// ─────────────────────────────────────────────────────────────────
import { createClient } from '../vendor/supabase.js';
import { CONFIG } from '../config.js';

export const isConfigured = () => !CONFIG.supabaseUrl.startsWith('__') && !CONFIG.supabaseAnonKey.startsWith('__');

export const sb = isConfigured()
  ? createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
    })
  : null;

// Lève l'erreur Supabase pour la gérer avec try/catch côté vues
export async function q(promise) {
  const { data, error } = await promise;
  if (error) throw error;
  return data;
}

export const rpc = (fn, args = {}) => q(sb.rpc(fn, args));
