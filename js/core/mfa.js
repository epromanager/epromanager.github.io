// Double authentification (TOTP) via Supabase Auth
import { sb } from './api.js';

// true si l'utilisateur a activé l'A2F mais que la session n'est pas encore validée par code
export async function needsMfa() {
  const { data, error } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error) return false;
  return data.nextLevel === 'aal2' && data.currentLevel !== 'aal2';
}

export async function verifiedTotp() {
  const { data, error } = await sb.auth.mfa.listFactors();
  if (error) throw error;
  return (data.totp || []).filter(f => f.status === 'verified');
}

export async function verifyCode(factorId, code) {
  const { error } = await sb.auth.mfa.challengeAndVerify({ factorId, code: String(code).replace(/\s/g, '') });
  if (error) throw error;
}

// Supprime les inscriptions TOTP abandonnées (non vérifiées) avant d'en créer une nouvelle
export async function enrollTotp(label) {
  const { data: list } = await sb.auth.mfa.listFactors();
  for (const f of (list?.all || []).filter(x => x.status !== 'verified')) await sb.auth.mfa.unenroll({ factorId: f.id });
  const { data, error } = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: label || 'E-Team Manager', issuer: 'E-Team Manager' });
  if (error) throw error;
  return data;   // { id, totp: { qr_code, secret, uri } }
}

export async function unenroll(factorId) {
  const { error } = await sb.auth.mfa.unenroll({ factorId });
  if (error) throw error;
  await sb.auth.refreshSession();
}
