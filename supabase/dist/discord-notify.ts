// @ts-nocheck
// Fichier généré à partir de supabase/functions/discord-notify (tools : esbuild). Pour l'éditeur de fonctions de Supabase.

// supabase/functions/_shared/http.ts
import { createClient } from "npm:@supabase/supabase-js@2.120.0";
var SUPABASE_URL = Deno.env.get("SUPABASE_URL");
var envKey = (json, legacy) => {
  try {
    const k = JSON.parse(Deno.env.get(json) || "{}").default;
    if (k) return k;
  } catch {
  }
  return Deno.env.get(legacy);
};
var ANON_KEY = envKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
var SERVICE_KEY = envKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
var SITE_URL = (Deno.env.get("SITE_URL") || "").replace(/\/+$/, "");
var EXTRA_ORIGINS = (Deno.env.get("EXTRA_ORIGINS") || "").split(",").map((s) => s.trim()).filter(Boolean);
var serviceClient = () => createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

// supabase/functions/_shared/discord.ts
var DISCORD_API = "https://discord.com/api/v10";
var BOT_TOKEN = (Deno.env.get("DISCORD_BOT_TOKEN") || "").trim().replace(/^["']|["']$/g, "").replace(/^Bot\s+/i, "").trim();
var CLIENT_ID = Deno.env.get("DISCORD_CLIENT_ID") || "";
var CLIENT_SECRET = Deno.env.get("DISCORD_CLIENT_SECRET") || "";
var PUBLIC_KEY = Deno.env.get("DISCORD_PUBLIC_KEY") || "";
var ACCENT = 16739098;
var DiscordError = class extends Error {
  constructor(status, code, body) {
    super(`Discord ${status}: ${body.slice(0, 200)}`);
    this.status = status;
    this.code = code;
  }
  status;
  code;
};
async function bot(path, init = {}) {
  if (!BOT_TOKEN) throw new Error("no_token");
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`${DISCORD_API}${path}`, {
      ...init,
      headers: { Authorization: `Bot ${BOT_TOKEN}`, "Content-Type": "application/json", "User-Agent": "E-Team Manager (https://github.com, 1.0)", ...init.headers || {} }
    });
    if (res.status === 429) {
      const r = await res.json().catch(() => ({}));
      await new Promise((ok) => setTimeout(ok, Math.min(5e3, (r.retry_after || 1) * 1e3)));
      continue;
    }
    if (!res.ok) {
      const text = await res.text();
      let code = null;
      try {
        code = JSON.parse(text).code ?? null;
      } catch {
      }
      throw new DiscordError(res.status, code, text);
    }
    return res.status === 204 ? null : res.json();
  }
  throw new Error("Discord : trop de requ\xEAtes");
}
var ts = (iso, style = "F") => `<t:${Math.floor(new Date(iso).getTime() / 1e3)}:${style}>`;
var mentions = (ids = []) => ids.filter((id) => /^\d{5,25}$/.test(id)).map((id) => `<@${id}>`).join(" ");

// supabase/functions/discord-notify/index.ts
var CRON_SECRET = Deno.env.get("CRON_SECRET") || "";
var MAX_PER_RUN = 40;
function message(row) {
  const p = row.payload || {};
  const link = p.org_slug ? `${SITE_URL}/app/#/o/${p.org_slug}` : SITE_URL;
  if (row.kind === "availability") {
    const missing = p.missing || [];
    const linked = p.linked || [];
    const who = missing.map((m) => /^\d{5,25}$/.test(m) ? `<@${m}>` : `**${m}**`).join(" ");
    return {
      content: missing.length ? `${who} \u2014 pensez \xE0 remplir vos disponibilit\xE9s de la semaine prochaine.` : void 0,
      embeds: [{
        color: ACCENT,
        title: `Disponibilit\xE9s \xB7 ${p.team}`,
        url: `${link}/t/${p.team_id}/availability/mine`,
        description: missing.length ? `${missing.length} joueur(s) n'ont pas encore indiqu\xE9 leurs disponibilit\xE9s pour la semaine prochaine.` : "Tout le monde a rempli ses disponibilit\xE9s pour la semaine prochaine. Merci !"
      }],
      allowed_mentions: { users: missing.filter((m) => linked.includes(m)) }
    };
  }
  const ids = row.kind === "rsvp_nudge" ? p.pending || [] : p.mentions || [];
  const when = `${ts(p.starts_at)} (${ts(p.starts_at, "R")})`;
  const head = row.kind === "event_new" ? "Nouvel \xE9v\xE9nement" : row.kind === "rsvp_nudge" ? "R\xE9ponse attendue" : `Rappel \xB7 ${p.minutes >= 1440 ? `dans ${Math.round(p.minutes / 1440)} j` : p.minutes >= 60 ? `dans ${Math.round(p.minutes / 60)} h` : `dans ${p.minutes} min`}`;
  const url = `${link}/admin/planning?ev=${p.event_id}`;
  return {
    content: ids.length ? `${mentions(ids)}${row.kind === "rsvp_nudge" ? " \u2014 le staff attend votre r\xE9ponse." : ""}` : void 0,
    embeds: [{
      color: ACCENT,
      title: `${head} : ${p.title}`,
      url,
      fields: [
        { name: "Quand", value: when, inline: false },
        ...p.teams?.length ? [{ name: "\xC9quipe", value: p.teams.join(", "), inline: true }] : [],
        ...p.location ? [{ name: "Lieu", value: String(p.location).slice(0, 100), inline: true }] : [],
        ...p.invited ? [{ name: "Confirm\xE9s", value: `${p.confirmed}/${p.invited}`, inline: true }] : [],
        ...p.link_url ? [{ name: "Lien", value: String(p.link_url).slice(0, 200), inline: false }] : []
      ],
      footer: { text: "R\xE9pondez avec les boutons ci-dessous (compte Discord reli\xE9 requis)." }
    }],
    // Boutons de réponse : traités par la fonction discord-interactions
    components: [{ type: 1, components: [
      { type: 2, style: 3, label: "Pr\xE9sent", custom_id: `rsvp:${p.event_id}:accepted` },
      { type: 2, style: 2, label: "En retard", custom_id: `rsvp:${p.event_id}:late` },
      { type: 2, style: 4, label: "Absent", custom_id: `rsvp:${p.event_id}:declined` },
      { type: 2, style: 5, label: "Ouvrir", url }
    ] }],
    allowed_mentions: { users: ids.slice(0, 50) }
  };
}
Deno.serve(async (req) => {
  const given = req.headers.get("x-cron-secret") || "";
  const admin = serviceClient();
  const okEnv = !!CRON_SECRET && given === CRON_SECRET;
  const okVault = !okEnv && given.length >= 32 && (await admin.rpc("cron_secret_ok", { p_secret: given })).data === true;
  if (!okEnv && !okVault) return new Response("forbidden", { status: 403 });
  const { data: rows, error } = await admin.rpc("discord_due");
  if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500 });
  let sent = 0, failed = 0;
  for (const row of (rows || []).slice(0, MAX_PER_RUN)) {
    try {
      await bot(`/channels/${row.channel_id}/messages`, { method: "POST", body: JSON.stringify(message(row)) });
      await admin.from("discord_sent").insert({ kind: row.kind, ref: row.ref });
      sent++;
    } catch (e) {
      failed++;
      console.error("discord-notify", row.kind, row.ref, e instanceof Error ? e.message : e);
      if (e instanceof Error && /Discord (403|404)/.test(e.message)) await admin.from("discord_sent").insert({ kind: row.kind, ref: row.ref });
    }
  }
  return new Response(JSON.stringify({ ok: true, sent, failed }), { headers: { "Content-Type": "application/json" } });
});
