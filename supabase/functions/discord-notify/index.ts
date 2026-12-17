// ════════════════════════════════════════════════════════════════
// Edge Function « discord-notify » — envoie les messages Discord dus
// (nouveaux événements, rappels avant les événements, relances des convoqués sans réponse,
// rappel hebdomadaire des disponibilités). Les messages d'événement portent des boutons de réponse.
// Appelée toutes les 5 minutes par pg_cron (voir supabase/setup/discord-cron.sql), avec l'en-tête
// « x-cron-secret » : secret généré dans le coffre de la base (Vault, nom « discord_cron »), vérifié
// par la fonction cron_secret_ok. Le secret CRON_SECRET reste accepté. Déployer avec --no-verify-jwt.
// Secrets : DISCORD_BOT_TOKEN, SITE_URL (CRON_SECRET facultatif)
// ════════════════════════════════════════════════════════════════
import { serviceClient, SITE_URL } from '../_shared/http.ts';
import { ACCENT, bot, mentions, ts } from '../_shared/discord.ts';

const CRON_SECRET = Deno.env.get('CRON_SECRET') || '';
const MAX_PER_RUN = 40;

function message(row: any) {
  const p = row.payload || {};
  const link = p.org_slug ? `${SITE_URL}/app/#/o/${p.org_slug}` : SITE_URL;
  if (row.kind === 'availability') {
    const missing: string[] = p.missing || [];
    const linked: string[] = p.linked || [];
    const who = missing.map(m => (/^\d{5,25}$/.test(m) ? `<@${m}>` : `**${m}**`)).join(' ');
    return {
      content: missing.length ? `${who} — pensez à remplir vos disponibilités de la semaine prochaine.` : undefined,
      embeds: [{ color: ACCENT, title: `Disponibilités · ${p.team}`, url: `${link}/t/${p.team_id}/availability/mine`,
        description: missing.length ? `${missing.length} joueur(s) n'ont pas encore indiqué leurs disponibilités pour la semaine prochaine.` : 'Tout le monde a rempli ses disponibilités pour la semaine prochaine. Merci !' }],
      allowed_mentions: { users: missing.filter(m => linked.includes(m)) },
    };
  }
  const ids: string[] = row.kind === 'rsvp_nudge' ? (p.pending || []) : (p.mentions || []);
  const when = `${ts(p.starts_at)} (${ts(p.starts_at, 'R')})`;
  const head = row.kind === 'event_new' ? 'Nouvel événement'
    : row.kind === 'rsvp_nudge' ? 'Réponse attendue'
    : `Rappel · ${p.minutes >= 1440 ? `dans ${Math.round(p.minutes / 1440)} j` : p.minutes >= 60 ? `dans ${Math.round(p.minutes / 60)} h` : `dans ${p.minutes} min`}`;
  const url = `${link}/admin/planning?ev=${p.event_id}`;
  return {
    content: ids.length ? `${mentions(ids)}${row.kind === 'rsvp_nudge' ? ' — le staff attend votre réponse.' : ''}` : undefined,
    embeds: [{ color: ACCENT, title: `${head} : ${p.title}`, url,
      fields: [{ name: 'Quand', value: when, inline: false },
        ...(p.teams?.length ? [{ name: 'Équipe', value: p.teams.join(', '), inline: true }] : []),
        ...(p.location ? [{ name: 'Lieu', value: String(p.location).slice(0, 100), inline: true }] : []),
        ...(p.invited ? [{ name: 'Confirmés', value: `${p.confirmed}/${p.invited}`, inline: true }] : []),
        ...(p.link_url ? [{ name: 'Lien', value: String(p.link_url).slice(0, 200), inline: false }] : [])],
      footer: { text: 'Répondez avec les boutons ci-dessous (compte Discord relié requis).' } }],
    // Boutons de réponse : traités par la fonction discord-interactions
    components: [{ type: 1, components: [
      { type: 2, style: 3, label: 'Présent', custom_id: `rsvp:${p.event_id}:accepted` },
      { type: 2, style: 2, label: 'En retard', custom_id: `rsvp:${p.event_id}:late` },
      { type: 2, style: 4, label: 'Absent', custom_id: `rsvp:${p.event_id}:declined` },
      { type: 2, style: 5, label: 'Ouvrir', url },
    ] }],
    allowed_mentions: { users: ids.slice(0, 50) },
  };
}

Deno.serve(async (req) => {
  const given = req.headers.get('x-cron-secret') || '';
  const admin = serviceClient();
  const okEnv = !!CRON_SECRET && given === CRON_SECRET;
  const okVault = !okEnv && given.length >= 32 && (await admin.rpc('cron_secret_ok', { p_secret: given })).data === true;
  if (!okEnv && !okVault) return new Response('forbidden', { status: 403 });
  const { data: rows, error } = await admin.rpc('discord_due');
  if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500 });
  let sent = 0, failed = 0;
  for (const row of (rows || []).slice(0, MAX_PER_RUN)) {
    try {
      await bot(`/channels/${row.channel_id}/messages`, { method: 'POST', body: JSON.stringify(message(row)) });
      await admin.from('discord_sent').insert({ kind: row.kind, ref: row.ref });
      sent++;
    } catch (e) {
      failed++;
      console.error('discord-notify', row.kind, row.ref, e instanceof Error ? e.message : e);
      // Salon supprimé ou bot retiré : on marque comme traité pour ne pas réessayer en boucle
      if (e instanceof Error && /Discord (403|404)/.test(e.message)) await admin.from('discord_sent').insert({ kind: row.kind, ref: row.ref });
    }
  }
  return new Response(JSON.stringify({ ok: true, sent, failed }), { headers: { 'Content-Type': 'application/json' } });
});
