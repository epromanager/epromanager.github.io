// @ts-nocheck
// Fichier généré à partir de supabase/functions/discord-interactions (tools : esbuild). Pour l'éditeur de fonctions de Supabase.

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
var BOT_TOKEN = (Deno.env.get("DISCORD_BOT_TOKEN") || "").trim().replace(/^["']|["']$/g, "").replace(/^Bot\s+/i, "").trim();
var CLIENT_ID = Deno.env.get("DISCORD_CLIENT_ID") || "";
var CLIENT_SECRET = Deno.env.get("DISCORD_CLIENT_SECRET") || "";
var PUBLIC_KEY = Deno.env.get("DISCORD_PUBLIC_KEY") || "";
var ACCENT = 16739098;
var ts = (iso, style = "F") => `<t:${Math.floor(new Date(iso).getTime() / 1e3)}:${style}>`;

// supabase/functions/discord-interactions/index.ts
var hex = (h) => new Uint8Array(h.match(/.{1,2}/g).map((b) => parseInt(b, 16)));
var keyP = null;
async function verify(req, body) {
  const sig = req.headers.get("X-Signature-Ed25519"), time = req.headers.get("X-Signature-Timestamp");
  if (!sig || !time || !PUBLIC_KEY) return false;
  keyP ||= crypto.subtle.importKey("raw", hex(PUBLIC_KEY), { name: "Ed25519" }, false, ["verify"]);
  try {
    return await crypto.subtle.verify("Ed25519", await keyP, hex(sig), new TextEncoder().encode(time + body));
  } catch {
    return false;
  }
}
var reply = (data) => new Response(JSON.stringify({ type: 4, data: { flags: 64, ...data } }), { headers: { "Content-Type": "application/json" } });
Deno.serve(async (req) => {
  const raw = await req.text();
  if (!await verify(req, raw)) return new Response("invalid request signature", { status: 401 });
  const i = JSON.parse(raw);
  if (i.type === 1) return new Response(JSON.stringify({ type: 1 }), { headers: { "Content-Type": "application/json" } });
  const admin = serviceClient();
  const discordId = String(i.member?.user?.id || i.user?.id || "");
  if (i.type === 3 || i.type === 5) {
    const m = String(i.data?.custom_id || "").match(/^(rsvp|rsvpm):([0-9a-f-]{36}):(accepted|late|declined)$/);
    if (!m) return reply({ content: "Action inconnue." });
    const [, kind, eventId, response] = m;
    if (kind === "rsvp" && response !== "accepted") {
      return new Response(JSON.stringify({ type: 9, data: {
        custom_id: `rsvpm:${eventId}:${response}`,
        title: response === "late" ? "Vous serez en retard ?" : "Vous serez absent ?",
        components: [{ type: 1, components: [{
          type: 4,
          custom_id: "note",
          style: 1,
          label: "Raison (visible du staff seulement)",
          required: false,
          max_length: 140,
          placeholder: response === "late" ? "Ex. j'arrive vers 20h20" : "Ex. examen le lendemain"
        }] }]
      } }), { headers: { "Content-Type": "application/json" } });
    }
    const note = kind === "rsvpm" ? String(i.data?.components?.[0]?.components?.[0]?.value || "").slice(0, 140) : null;
    const { data: res, error } = await admin.rpc("discord_respond", { p_discord_id: discordId, p_event: eventId, p_response: response, p_note: note });
    if (error) return reply({ content: "Impossible d'enregistrer la r\xE9ponse pour le moment." });
    const label = { accepted: "pr\xE9sent \u2705", late: "en retard \u23F1\uFE0F", declined: "absent \u274C" }[response];
    const msg = {
      not_linked: `Reliez d'abord votre compte Discord \xE0 E-Team Manager : ${SITE_URL}/app/#/account/connections`,
      not_invited: "Vous n'\xEAtes pas convoqu\xE9 \xE0 cet \xE9v\xE9nement.",
      event_closed: "Cet \xE9v\xE9nement est termin\xE9 ou annul\xE9."
    };
    return reply({ content: res?.ok ? `C'est not\xE9 : vous \xEAtes **${label}** pour \xAB ${res.title} \xBB.` : msg[res?.error] || "R\xE9ponse impossible." });
  }
  if (i.type !== 2) return reply({ content: "Action inconnue." });
  const { data: inst } = i.guild_id ? await admin.from("discord_installs").select("org_id").eq("guild_id", i.guild_id).maybeSingle() : { data: null };
  const { data: org } = inst ? await admin.from("organizations").select("id, slug, name").eq("id", inst.org_id).maybeSingle() : { data: null };
  const { data: link } = await admin.from("discord_links").select("user_id").eq("discord_id", discordId).maybeSingle();
  const app = `${SITE_URL}/app/#`;
  switch (i.data?.name) {
    case "lier":
      return reply({ content: link ? "Votre compte Discord est d\xE9j\xE0 reli\xE9. \u2705" : `Reliez votre compte depuis votre profil : ${app}/account/connections` });
    case "planning": {
      if (!org) return reply({ content: "Ce serveur n'est reli\xE9 \xE0 aucune structure E-Team Manager." });
      let ids = null;
      if (link) {
        const { data: mine } = await admin.from("event_participants").select("event_id").eq("user_id", link.user_id);
        ids = (mine || []).map((r) => r.event_id);
      }
      let q = admin.from("events").select("id, title, starts_at, location").eq("org_id", org.id).eq("status", "scheduled").gte("starts_at", (/* @__PURE__ */ new Date()).toISOString()).order("starts_at").limit(6);
      if (ids) q = q.in("id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]);
      const { data: evs } = await q;
      return reply({ embeds: [{
        color: ACCENT,
        title: `Planning \xB7 ${org.name}`,
        url: `${app}/o/${org.slug}`,
        description: (evs || []).length ? evs.map((e) => `**${e.title}** \u2014 ${ts(e.starts_at, "f")} (${ts(e.starts_at, "R")})${e.location ? ` \xB7 ${e.location}` : ""}`).join("\n") : "Aucun \xE9v\xE9nement \xE0 venir."
      }] });
    }
    case "dispos": {
      if (!link) return reply({ content: `Reliez d'abord votre compte Discord : ${app}/account/connections` });
      const next = /* @__PURE__ */ new Date();
      next.setUTCDate(next.getUTCDate() + ((8 - next.getUTCDay()) % 7 || 7));
      next.setUTCHours(0, 0, 0, 0);
      const end = new Date(next.getTime() + 7 * 864e5);
      const { count } = await admin.from("availability_slots").select("*", { count: "exact", head: true }).eq("user_id", link.user_id).gte("slot_start", next.toISOString()).lt("slot_start", end.toISOString()).eq("status", "available");
      return reply({ content: `${count ? `\u2705 ${count} cr\xE9neau(x) disponible(s) la semaine prochaine.` : "\u26A0\uFE0F Rien de rempli pour la semaine prochaine."}
Modifier : ${org ? `${app}/o/${org.slug}` : `${app}/`}` });
    }
  }
  return reply({ content: "Commande inconnue." });
});
