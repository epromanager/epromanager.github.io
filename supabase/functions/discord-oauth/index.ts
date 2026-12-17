// ════════════════════════════════════════════════════════════════
// Edge Function « discord-oauth » — retour de Discord après autorisation
//   · install : le chef de structure a ajouté le bot à son serveur  → discord_installs
//   · link    : un membre a relié son compte Discord                 → discord_links
// Discord redirige ici (GET ?code&state[&guild_id]) ; on renvoie ensuite vers l'application.
// À déployer sans vérification de JWT :  supabase functions deploy discord-oauth --no-verify-jwt
// Secrets : DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, SITE_URL
// URL de redirection à déclarer dans le portail Discord : https://<projet>.supabase.co/functions/v1/discord-oauth
// ════════════════════════════════════════════════════════════════
import { serviceClient, SITE_URL, SUPABASE_URL } from '../_shared/http.ts';
import { CLIENT_ID, CLIENT_SECRET, DISCORD_API } from '../_shared/discord.ts';

const REDIRECT = `${SUPABASE_URL}/functions/v1/discord-oauth`;
const back = (hash: string, status: string) => Response.redirect(`${SITE_URL}/app/#${hash}${hash.includes('?') ? '&' : '?'}discord=${status}`, 302);

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const state = url.searchParams.get('state') || '';
  const code = url.searchParams.get('code') || '';
  const admin = serviceClient();
  const { data: st } = await admin.from('discord_states').select('*').eq('state', state).maybeSingle();
  if (!st || Date.now() - new Date(st.created_at).getTime() > 15 * 60 * 1000) return back('/account/connections', 'expired');
  await admin.from('discord_states').delete().eq('state', state);
  const { data: org } = st.org_id ? await admin.from('organizations').select('id, slug').eq('id', st.org_id).maybeSingle() : { data: null };
  const home = st.kind === 'install' && org ? `/o/${org.slug}/admin/integrations` : '/account/connections';
  if (url.searchParams.get('error') || !code) return back(home, 'cancelled');

  const tokenRes = await fetch(`${DISCORD_API}/oauth2/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, grant_type: 'authorization_code', code, redirect_uri: REDIRECT }),
  });
  if (!tokenRes.ok) return back(home, 'error');
  const token = await tokenRes.json();

  if (st.kind === 'install') {
    // Toujours membre de la structure ? (le droit org.manage a été vérifié à la création du « state »)
    const { data: still } = await admin.from('org_members').select('user_id').eq('org_id', st.org_id).eq('user_id', st.user_id).maybeSingle();
    const guild = token.guild || {};
    const guildId = String(guild.id || url.searchParams.get('guild_id') || '');
    if (!still || !/^\d{5,25}$/.test(guildId)) return back(home, 'error');
    const { error } = await admin.from('discord_installs').upsert({
      org_id: st.org_id, guild_id: guildId, guild_name: String(guild.name || '').slice(0, 100) || null,
      installed_by: st.user_id, installed_at: new Date().toISOString(),
    }, { onConflict: 'org_id' });
    return back(home, error ? 'error' : 'installed');
  }

  // Liaison du compte : identité Discord de la personne
  const me = await fetch(`${DISCORD_API}/users/@me`, { headers: { Authorization: `Bearer ${token.access_token}` } }).then(r => r.ok ? r.json() : null);
  if (!me?.id) return back(home, 'error');
  await admin.from('discord_links').delete().eq('discord_id', String(me.id)).neq('user_id', st.user_id);
  const { error } = await admin.from('discord_links').upsert({ user_id: st.user_id, discord_id: String(me.id), username: String(me.global_name || me.username || '').slice(0, 64), linked_at: new Date().toISOString() }, { onConflict: 'user_id' });
  return back(home, error ? 'error' : 'linked');
});
