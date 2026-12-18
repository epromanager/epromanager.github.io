// ════════════════════════════════════════════════════════════════
// Edge Function « discord-api » — actions du panneau Intégrations (appel authentifié)
//   POST { action: 'channels', org_id }              → salons textuels du serveur, rangés par catégorie,
//                                                      avec, pour chacun, si le bot peut y écrire
//   POST { action: 'test', org_id, channel_id? }     → message de test (salon du formulaire ou salon enregistré)
//   POST { action: 'register_commands' }             → enregistre les commandes slash du bot (équipe E-Team Manager)
// Réservé à la direction de la structure (droit org.manage, vérifié avec le jeton de l'appelant).
// En cas d'échec, la réponse porte un `code` stable que l'interface traduit pour l'utilisateur :
//   bot_token · bot_not_in_guild · missing_access · missing_permissions · unknown_channel · wrong_guild · discord_down
// Secrets : DISCORD_BOT_TOKEN
// ════════════════════════════════════════════════════════════════
import { cors, json, serviceClient, userClient, UUID } from '../_shared/http.ts';
import { ACCENT, bot, CLIENT_ID, DiscordError } from '../_shared/discord.ts';

const COMMANDS = [
  { name: 'planning', description: 'Prochains événements (matchs, entraînements)', description_localizations: { 'en-US': 'Upcoming events (matches, practice)', 'en-GB': 'Upcoming events (matches, practice)' } },
  { name: 'dispos', description: 'Où en sont mes disponibilités de la semaine prochaine ?', description_localizations: { 'en-US': 'My availability for next week', 'en-GB': 'My availability for next week' } },
  { name: 'lier', description: 'Relier mon compte Discord à E-Team Manager', description_localizations: { 'en-US': 'Link my Discord account to E-Team Manager', 'en-GB': 'Link my Discord account to E-Team Manager' } },
];

// Permissions Discord utiles (bits)
const ADMINISTRATOR = 1n << 3n, VIEW_CHANNEL = 1n << 10n, SEND_MESSAGES = 1n << 11n, EMBED_LINKS = 1n << 14n;
const NEEDED = VIEW_CHANNEL | SEND_MESSAGES | EMBED_LINKS;

/** Traduit une erreur de l'API Discord en code compréhensible par l'interface. */
function codeOf(e: unknown, scope: 'guild' | 'channel'): { code: string; status: number; detail: string } {
  if (e instanceof DiscordError) {
    const detail = `HTTP ${e.status}${e.code ? ` · code ${e.code}` : ''}`;
    if (e.status === 401) return { code: 'bot_token', status: 502, detail };
    if (e.code === 10004) return { code: 'bot_not_in_guild', status: 409, detail };
    if (e.code === 10003) return { code: 'unknown_channel', status: 404, detail };
    if (e.code === 50013) return { code: 'missing_permissions', status: 403, detail };
    if (e.status === 403 || e.code === 50001) return { code: scope === 'guild' ? 'bot_not_in_guild' : 'missing_access', status: 403, detail };
    if (e.status === 404) return { code: scope === 'guild' ? 'bot_not_in_guild' : 'unknown_channel', status: 404, detail };
    return { code: 'discord_down', status: 502, detail };
  }
  return { code: e instanceof Error && e.message === 'no_token' ? 'bot_token' : 'discord_down', status: 502, detail: e instanceof Error ? e.message.slice(0, 120) : 'error' };
}

/** Droits effectifs du bot dans un salon (rôles du serveur + surcharges du salon). */
function channelPerms(base: bigint, ch: any, guildId: string, botId: string, botRoles: Set<string>): bigint {
  if (base & ADMINISTRATOR) return NEEDED;
  let p = base;
  const ow: any[] = ch.permission_overwrites || [];
  const everyone = ow.find(o => o.id === guildId);
  if (everyone) { p &= ~BigInt(everyone.deny); p |= BigInt(everyone.allow); }
  let allow = 0n, deny = 0n;
  for (const o of ow) if (o.type === 0 && botRoles.has(o.id)) { allow |= BigInt(o.allow); deny |= BigInt(o.deny); }
  p &= ~deny; p |= allow;
  const member = ow.find(o => o.type === 1 && o.id === botId);
  if (member) { p &= ~BigInt(member.deny); p |= BigInt(member.allow); }
  return p;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  const uc = userClient(req);
  const { data: { user } } = await uc.auth.getUser();
  if (!user) return json(req, { error: 'unauthorized' }, 401);
  const body = await req.json().catch(() => ({}));
  if (body.action === 'register_commands') {
    const { data: staff } = await uc.rpc('is_platform_staff');
    if (staff !== true) return json(req, { error: 'forbidden' }, 403);
    if (!CLIENT_ID) return json(req, { error: 'not_configured' }, 400);
    try {
      const out = await bot(`/applications/${CLIENT_ID}/commands`, { method: 'PUT', body: JSON.stringify(COMMANDS) });
      return json(req, { ok: true, count: Array.isArray(out) ? out.length : COMMANDS.length });
    } catch (e) {
      const c = codeOf(e, 'guild');
      return json(req, { error: 'discord', code: c.code, detail: c.detail }, c.status);
    }
  }
  if (!UUID.test(String(body.org_id || ''))) return json(req, { error: 'bad_request' }, 400);
  const { data: allowed } = await uc.rpc('has_perm', { p_org: body.org_id, p_perm: 'org.manage' });
  if (allowed !== true) return json(req, { error: 'forbidden' }, 403);
  const { data: inst } = await serviceClient().from('discord_installs').select('*').eq('org_id', body.org_id).maybeSingle();
  if (!inst) return json(req, { error: 'not_installed', code: 'not_installed' }, 404);

  if (body.action === 'channels') {
    try {
      const me = await bot('/users/@me');
      const [guildChannels, roles, member] = await Promise.all([
        bot(`/guilds/${inst.guild_id}/channels`),
        bot(`/guilds/${inst.guild_id}/roles`),
        bot(`/guilds/${inst.guild_id}/members/${me.id}`),
      ]);
      const botRoles = new Set<string>(member.roles || []);
      let base = 0n;
      for (const r of roles || []) if (r.id === inst.guild_id || botRoles.has(r.id)) base |= BigInt(r.permissions);
      const all: any[] = guildChannels || [];
      const categories = all.filter(c => c.type === 4).sort((a, b) => a.position - b.position).map(c => ({ id: c.id, name: c.name }));
      const channels = all.filter(c => c.type === 0 || c.type === 5)
        .sort((a, b) => a.position - b.position)
        .map(c => {
          const p = channelPerms(base, c, inst.guild_id, me.id, botRoles);
          return { id: c.id, name: c.name, parent_id: c.parent_id || null, can_send: (p & NEEDED) === NEEDED, can_view: (p & VIEW_CHANNEL) === VIEW_CHANNEL };
        });
      return json(req, { categories, channels });
    } catch (e) {
      const c = codeOf(e, 'guild');
      return json(req, { error: 'discord', code: c.code, detail: c.detail }, c.status);
    }
  }

  if (body.action === 'test') {
    const channelId = /^\d{5,25}$/.test(String(body.channel_id || '')) ? String(body.channel_id) : inst.channel_id;
    if (!channelId) return json(req, { error: 'no_channel', code: 'no_channel' }, 400);
    try {
      // Le salon doit appartenir au serveur où le bot a été ajouté pour cette structure
      const ch = await bot(`/channels/${channelId}`);
      if (ch.guild_id !== inst.guild_id) return json(req, { error: 'discord', code: 'wrong_guild' }, 400);
      await bot(`/channels/${channelId}/messages`, { method: 'POST', body: JSON.stringify({ embeds: [{ color: ACCENT, title: 'E-Team Manager est connecté', description: 'Les rappels d\'événements et de disponibilités arriveront dans ce salon.' }] }) });
      return json(req, { ok: true });
    } catch (e) {
      const c = codeOf(e, 'channel');
      return json(req, { error: 'discord', code: c.code, detail: c.detail }, c.status);
    }
  }
  return json(req, { error: 'bad_action' }, 400);
});
