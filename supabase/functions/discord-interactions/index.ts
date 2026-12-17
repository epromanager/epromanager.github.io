// ════════════════════════════════════════════════════════════════
// Edge Function « discord-interactions » — commandes slash du bot
//   /planning   prochains événements de la structure liée à ce serveur
//   /dispos     lien vers ses disponibilités + état de la semaine prochaine
//   /lier       lien pour relier son compte Discord à E-Team Manager
// Boutons « Présent / En retard / Absent » des annonces et rappels : réponse à la convocation
// (retard et absence ouvrent une fenêtre pour donner une raison).
// URL à déclarer dans le portail Discord (« Interactions Endpoint URL ») :
//   https://<projet>.supabase.co/functions/v1/discord-interactions   — déployer avec --no-verify-jwt
// Chaque requête est authentifiée par la signature Ed25519 de Discord (DISCORD_PUBLIC_KEY).
// ════════════════════════════════════════════════════════════════
import { serviceClient, SITE_URL } from '../_shared/http.ts';
import { ACCENT, PUBLIC_KEY, ts } from '../_shared/discord.ts';

const hex = (h: string) => new Uint8Array(h.match(/.{1,2}/g)!.map(b => parseInt(b, 16)));
let keyP: Promise<CryptoKey> | null = null;
async function verify(req: Request, body: string) {
  const sig = req.headers.get('X-Signature-Ed25519'), time = req.headers.get('X-Signature-Timestamp');
  if (!sig || !time || !PUBLIC_KEY) return false;
  keyP ||= crypto.subtle.importKey('raw', hex(PUBLIC_KEY), { name: 'Ed25519' }, false, ['verify']);
  try { return await crypto.subtle.verify('Ed25519', await keyP, hex(sig), new TextEncoder().encode(time + body)); } catch { return false; }
}
const reply = (data: unknown) => new Response(JSON.stringify({ type: 4, data: { flags: 64, ...(data as object) } }), { headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  const raw = await req.text();
  if (!(await verify(req, raw))) return new Response('invalid request signature', { status: 401 });
  const i = JSON.parse(raw);
  if (i.type === 1) return new Response(JSON.stringify({ type: 1 }), { headers: { 'Content-Type': 'application/json' } });
  const admin = serviceClient();
  const discordId = String(i.member?.user?.id || i.user?.id || '');

  // Bouton de réponse (type 3) ou fenêtre « raison » validée (type 5)
  if (i.type === 3 || i.type === 5) {
    const m = String(i.data?.custom_id || '').match(/^(rsvp|rsvpm):([0-9a-f-]{36}):(accepted|late|declined)$/);
    if (!m) return reply({ content: 'Action inconnue.' });
    const [, kind, eventId, response] = m;
    if (kind === 'rsvp' && response !== 'accepted') {
      return new Response(JSON.stringify({ type: 9, data: {
        custom_id: `rsvpm:${eventId}:${response}`,
        title: response === 'late' ? 'Vous serez en retard ?' : 'Vous serez absent ?',
        components: [{ type: 1, components: [{ type: 4, custom_id: 'note', style: 1, label: 'Raison (visible du staff seulement)', required: false, max_length: 140,
          placeholder: response === 'late' ? 'Ex. j\'arrive vers 20h20' : 'Ex. examen le lendemain' }] }],
      } }), { headers: { 'Content-Type': 'application/json' } });
    }
    const note = kind === 'rsvpm' ? String(i.data?.components?.[0]?.components?.[0]?.value || '').slice(0, 140) : null;
    const { data: res, error } = await admin.rpc('discord_respond', { p_discord_id: discordId, p_event: eventId, p_response: response, p_note: note });
    if (error) return reply({ content: 'Impossible d\'enregistrer la réponse pour le moment.' });
    const label = { accepted: 'présent ✅', late: 'en retard ⏱️', declined: 'absent ❌' }[response];
    const msg: Record<string, string> = {
      not_linked: `Reliez d'abord votre compte Discord à E-Team Manager : ${SITE_URL}/app/#/account/connections`,
      not_invited: 'Vous n\'êtes pas convoqué à cet événement.',
      event_closed: 'Cet événement est terminé ou annulé.',
    };
    return reply({ content: res?.ok ? `C'est noté : vous êtes **${label}** pour « ${res.title} ».` : (msg[res?.error] || 'Réponse impossible.') });
  }
  if (i.type !== 2) return reply({ content: 'Action inconnue.' });

  const { data: inst } = i.guild_id ? await admin.from('discord_installs').select('org_id').eq('guild_id', i.guild_id).maybeSingle() : { data: null };
  const { data: org } = inst ? await admin.from('organizations').select('id, slug, name').eq('id', inst.org_id).maybeSingle() : { data: null };
  const { data: link } = await admin.from('discord_links').select('user_id').eq('discord_id', discordId).maybeSingle();
  const app = `${SITE_URL}/app/#`;

  switch (i.data?.name) {
    case 'lier':
      return reply({ content: link ? 'Votre compte Discord est déjà relié. ✅' : `Reliez votre compte depuis votre profil : ${app}/account/connections` });
    case 'planning': {
      if (!org) return reply({ content: 'Ce serveur n\'est relié à aucune structure E-Team Manager.' });
      // Joueur relié : seulement les événements où il est convoqué ; sinon les événements de la structure
      let ids: string[] | null = null;
      if (link) {
        const { data: mine } = await admin.from('event_participants').select('event_id').eq('user_id', link.user_id);
        ids = (mine || []).map((r: any) => r.event_id);
      }
      let q = admin.from('events').select('id, title, starts_at, location').eq('org_id', org.id).eq('status', 'scheduled').gte('starts_at', new Date().toISOString()).order('starts_at').limit(6);
      if (ids) q = q.in('id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']);
      const { data: evs } = await q;
      return reply({ embeds: [{ color: ACCENT, title: `Planning · ${org.name}`, url: `${app}/o/${org.slug}`,
        description: (evs || []).length ? evs!.map((e: any) => `**${e.title}** — ${ts(e.starts_at, 'f')} (${ts(e.starts_at, 'R')})${e.location ? ` · ${e.location}` : ''}`).join('\n') : 'Aucun événement à venir.' }] });
    }
    case 'dispos': {
      if (!link) return reply({ content: `Reliez d'abord votre compte Discord : ${app}/account/connections` });
      const next = new Date(); next.setUTCDate(next.getUTCDate() + ((8 - next.getUTCDay()) % 7 || 7)); next.setUTCHours(0, 0, 0, 0);
      const end = new Date(next.getTime() + 7 * 864e5);
      const { count } = await admin.from('availability_slots').select('*', { count: 'exact', head: true }).eq('user_id', link.user_id)
        .gte('slot_start', next.toISOString()).lt('slot_start', end.toISOString()).eq('status', 'available');
      return reply({ content: `${count ? `✅ ${count} créneau(x) disponible(s) la semaine prochaine.` : '⚠️ Rien de rempli pour la semaine prochaine.'}\nModifier : ${org ? `${app}/o/${org.slug}` : `${app}/`}` });
    }
  }
  return reply({ content: 'Commande inconnue.' });
});
