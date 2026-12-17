// ════════════════════════════════════════════════════════════════
// Edge Function « discord-api » — actions du panneau Intégrations (appel authentifié)
//   POST { action: 'channels', org_id }  → salons textuels du serveur installé
//   POST { action: 'test', org_id }      → message de test dans le salon choisi
// Réservé à la direction de la structure (droit org.manage, vérifié avec le jeton de l'appelant).
// Secrets : DISCORD_BOT_TOKEN
// ════════════════════════════════════════════════════════════════
import { cors, json, serviceClient, userClient, UUID } from '../_shared/http.ts';
import { ACCENT, bot } from '../_shared/discord.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  const uc = userClient(req);
  const { data: { user } } = await uc.auth.getUser();
  if (!user) return json(req, { error: 'unauthorized' }, 401);
  const body = await req.json().catch(() => ({}));
  if (!UUID.test(String(body.org_id || ''))) return json(req, { error: 'bad_request' }, 400);
  const { data: allowed } = await uc.rpc('has_perm', { p_org: body.org_id, p_perm: 'org.manage' });
  if (allowed !== true) return json(req, { error: 'forbidden' }, 403);
  const { data: inst } = await serviceClient().from('discord_installs').select('*').eq('org_id', body.org_id).maybeSingle();
  if (!inst) return json(req, { error: 'not_installed' }, 404);
  try {
    if (body.action === 'channels') {
      const list = await bot(`/guilds/${inst.guild_id}/channels`);
      return json(req, { channels: (list || []).filter((c: any) => c.type === 0 || c.type === 5).sort((a: any, b: any) => a.position - b.position).map((c: any) => ({ id: c.id, name: c.name })) });
    }
    if (body.action === 'test') {
      if (!inst.channel_id) return json(req, { error: 'no_channel' }, 400);
      await bot(`/channels/${inst.channel_id}/messages`, { method: 'POST', body: JSON.stringify({ embeds: [{ color: ACCENT, title: 'E-Team Manager est connecté', description: 'Les rappels d\'événements et de disponibilités arriveront dans ce salon.' }] }) });
      return json(req, { ok: true });
    }
  } catch (e) {
    return json(req, { error: 'discord', message: e instanceof Error ? e.message.slice(0, 200) : 'Erreur' }, 502);
  }
  return json(req, { error: 'bad_action' }, 400);
});
