// ─────────────────────────────────────────────────────────────────
// Point d'entrée unique du paiement (non branché pour l'instant).
//
// Pour activer les offres payantes plus tard :
//   1. Créer les prix chez le prestataire (ex. Stripe) et renseigner
//      plans.external_price_id dans la base.
//   2. Écrire une Edge Function « create-checkout » qui vérifie
//      has_perm(org, 'billing.manage') puis crée la session de paiement.
//   3. Un webhook du prestataire met à jour organizations.plan_id
//      (avec la clé service_role, jamais depuis le navigateur).
//   4. Passer app_settings.billing.paywall_enabled à true.
// Le changement d'offre n'est JAMAIS possible depuis le client :
// la colonne plan_id n'est pas modifiable par les utilisateurs (RLS + GRANT).
// ─────────────────────────────────────────────────────────────────
import { sb } from './api.js';
import { t } from './i18n.js';
import { toast, toastError } from './ui.js';

export async function startCheckout(orgId, planId, period = 'month') {
  try {
    const { data, error } = await sb.functions.invoke('create-checkout', { body: { org_id: orgId, plan_id: planId, period, return_url: location.href } });
    if (error) throw error;
    if (data?.url && /^https:\/\//.test(data.url)) location.assign(data.url);
    else toast(t('plans.soon'));
  } catch (err) {
    if (/not found|404|Failed to send/i.test(String(err?.message))) toast(t('plans.soon'));
    else toastError(err);
  }
}
