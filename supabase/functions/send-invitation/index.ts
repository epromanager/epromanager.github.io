// ════════════════════════════════════════════════════════════════
// Edge Function « send-invitation »
// Envoie par e-mail un lien d'invitation déjà créé (create_invitation).
//
// Sécurité :
//   • appel authentifié obligatoire, droit members.manage (ou invitation créée par l'appelant) vérifié AVEC son jeton ;
//   • l'e-mail doit correspondre à une invitation ACTIVE de la structure, réservée à cette adresse
//     et créée il y a moins de 15 minutes (empêche d'utiliser la fonction pour spammer) ;
//   • le lien envoyé doit pointer vers SITE_URL.
//
// Envoi :
//   • si RESEND_API_KEY est défini → e-mail soigné via Resend (recommandé en production) ;
//   • sinon → e-mails intégrés de Supabase (invitation pour un nouveau compte,
//     lien de connexion pour un compte existant), redirigés vers le lien d'invitation.
//
// Secrets (Supabase > Edge Functions > Secrets) : SITE_URL, (optionnel) RESEND_API_KEY, MAIL_FROM
// ════════════════════════════════════════════════════════════════
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
// Clés du projet : nouvelles clés (publishable / secret) si présentes, sinon anciennes (anon / service_role)
const envKey = (json: string, legacy: string) => {
  try { const k = JSON.parse(Deno.env.get(json) || '{}').default; if (k) return k as string; } catch { /* format inattendu */ }
  return Deno.env.get(legacy)!;
};
const ANON_KEY = envKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY');
const SERVICE_KEY = envKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY');
const SITE_URL = (Deno.env.get('SITE_URL') || '').replace(/\/+$/, '');
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') || '';
const MAIL_FROM = Deno.env.get('MAIL_FROM') || 'E-Team Manager <no-reply@example.com>';
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function cors(req: Request) {
  const origin = req.headers.get('Origin') || '';
  const allowed = SITE_URL ? new URL(SITE_URL).origin : '';
  return {
    'Access-Control-Allow-Origin': origin && origin === allowed ? origin : allowed || 'null',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}
const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } });

const escHtml = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== 'POST') return json(req, { error: 'method_not_allowed' }, 405);
  if (!SITE_URL) return json(req, { error: 'site_url_not_configured' }, 500);

  const auth = req.headers.get('Authorization') || '';
  const userClient = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return json(req, { error: 'unauthorized' }, 401);

  let body: { org_id?: string; email?: string; invite_url?: string; locale?: string } = {};
  try { body = await req.json(); } catch { return json(req, { error: 'bad_request' }, 400); }
  const email = String(body.email || '').trim().toLowerCase();
  const url = String(body.invite_url || '');
  if (!EMAIL_RE.test(email) || email.length > 200) return json(req, { error: 'bad_email' }, 400);
  if (!url.startsWith(`${SITE_URL}/`) || !/[?&]invite=[A-Za-z0-9_-]{20,100}$/.test(url) || url.length > 500) return json(req, { error: 'bad_url' }, 400);

  // Droit vérifié avec les droits de l'appelant : gestion des membres, ou manager d'équipe
  // (dans ce cas, seulement pour une invitation qu'il vient de créer lui-même)
  const { data: allowed } = await userClient.rpc('has_perm', { p_org: body.org_id, p_perm: 'members.manage', p_team: null });
  const { data: member } = await userClient.rpc('is_org_member', { p_org: body.org_id });
  if (allowed !== true && member !== true) return json(req, { error: 'forbidden' }, 403);

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
  const since = new Date(Date.now() - 15 * 60_000).toISOString();
  let invQuery = admin.from('invitations').select('id')
    .eq('org_id', body.org_id).eq('email', email).is('revoked_at', null).gte('created_at', since);
  if (allowed !== true) invQuery = invQuery.eq('created_by', user.id);
  const { data: inv } = await invQuery.limit(1).maybeSingle();
  if (!inv) return json(req, { error: 'no_matching_invitation' }, 403);

  const { data: org } = await admin.from('organizations').select('name').eq('id', body.org_id).single();
  const { data: me } = await admin.from('profiles').select('display_name').eq('id', user.id).single();
  const fr = (body.locale || 'en').startsWith('fr');
  const orgName = org?.name || 'E-Team Manager';
  const inviter = me?.display_name || '';

  if (RESEND_API_KEY) {
    const subject = fr ? `${inviter} vous invite à rejoindre ${orgName}` : `${inviter} invited you to join ${orgName}`;
    const cta = fr ? 'Rejoindre l’équipe' : 'Join the team';
    const intro = fr ? `${escHtml(inviter)} vous invite à rejoindre <strong>${escHtml(orgName)}</strong> sur E-Team Manager.`
                     : `${escHtml(inviter)} invited you to join <strong>${escHtml(orgName)}</strong> on E-Team Manager.`;
    const note = fr ? 'Ce lien est personnel et expire bientôt.' : 'This link is personal and expires soon.';
    const html = `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;padding:24px;color:#0F1324">
      <p style="font-size:16px;line-height:1.5">${intro}</p>
      <p><a href="${escHtml(url)}" style="display:inline-block;background:#7C5CFF;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600">${cta}</a></p>
      <p style="font-size:13px;color:#6E7596">${note}</p></div>`;
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: MAIL_FROM, to: [email], subject, html, text: `${subject}\n\n${url}` }),
    });
    if (!r.ok) return json(req, { error: 'send_failed' }, 502);
    return json(req, { ok: true, via: 'resend' });
  }

  // Sans prestataire : e-mails intégrés de Supabase
  const { data: existing } = await admin.rpc('user_exists_by_email', { p_email: email });
  if (existing === true) {
    const anon = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });
    const { error } = await anon.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: url } });
    if (error) return json(req, { error: 'send_failed', detail: error.message }, 502);
  } else {
    const { error } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo: url, data: { invited_to: orgName } });
    if (error) return json(req, { error: 'send_failed', detail: error.message }, 502);
  }
  return json(req, { ok: true, via: 'supabase' });
});
