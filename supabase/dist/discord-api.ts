// @ts-nocheck
// Fichier généré à partir de supabase/functions/discord-api (tools : esbuild). Pour l'éditeur de fonctions de Supabase.

// supabase/functions/_shared/http.ts
import { createClient } from "npm:@supabase/supabase-js@2.120.0";
var SUPABASE_URL = Deno.env.get("SUPABASE_URL");
var envKey = (json2, legacy) => {
  try {
    const k = JSON.parse(Deno.env.get(json2) || "{}").default;
    if (k) return k;
  } catch {
  }
  return Deno.env.get(legacy);
};
var ANON_KEY = envKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
var SERVICE_KEY = envKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
var SITE_URL = (Deno.env.get("SITE_URL") || "").replace(/\/+$/, "");
var EXTRA_ORIGINS = (Deno.env.get("EXTRA_ORIGINS") || "").split(",").map((s) => s.trim()).filter(Boolean);
function cors(req) {
  const origin = req.headers.get("Origin") || "";
  const allowed = [SITE_URL ? new URL(SITE_URL).origin : "", ...EXTRA_ORIGINS].filter(Boolean);
  return {
    "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : allowed[0] || "null",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Vary": "Origin"
  };
}
var json = (req, body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });
var userClient = (req) => createClient(SUPABASE_URL, ANON_KEY, {
  global: { headers: { Authorization: req.headers.get("Authorization") || "" } },
  auth: { persistSession: false }
});
var serviceClient = () => createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// supabase/functions/_shared/discord.ts
var DISCORD_API = "https://discord.com/api/v10";
var BOT_TOKEN = Deno.env.get("DISCORD_BOT_TOKEN") || "";
var CLIENT_ID = Deno.env.get("DISCORD_CLIENT_ID") || "";
var CLIENT_SECRET = Deno.env.get("DISCORD_CLIENT_SECRET") || "";
var PUBLIC_KEY = Deno.env.get("DISCORD_PUBLIC_KEY") || "";
var ACCENT = 16739098;
async function bot(path, init = {}) {
  if (!BOT_TOKEN) throw new Error("DISCORD_BOT_TOKEN manquant");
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
    if (!res.ok) throw new Error(`Discord ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return res.status === 204 ? null : res.json();
  }
  throw new Error("Discord : trop de requ\xEAtes");
}

// supabase/functions/discord-api/index.ts
var COMMANDS = [
  { name: "planning", description: "Prochains \xE9v\xE9nements (matchs, entra\xEEnements)", description_localizations: { "en-US": "Upcoming events (matches, practice)", "en-GB": "Upcoming events (matches, practice)" } },
  { name: "dispos", description: "O\xF9 en sont mes disponibilit\xE9s de la semaine prochaine ?", description_localizations: { "en-US": "My availability for next week", "en-GB": "My availability for next week" } },
  { name: "lier", description: "Relier mon compte Discord \xE0 E-Team Manager", description_localizations: { "en-US": "Link my Discord account to E-Team Manager", "en-GB": "Link my Discord account to E-Team Manager" } }
];
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  const uc = userClient(req);
  const { data: { user } } = await uc.auth.getUser();
  if (!user) return json(req, { error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  if (body.action === "register_commands") {
    const { data: staff } = await uc.rpc("is_platform_staff");
    if (staff !== true) return json(req, { error: "forbidden" }, 403);
    if (!CLIENT_ID) return json(req, { error: "not_configured" }, 400);
    try {
      const out = await bot(`/applications/${CLIENT_ID}/commands`, { method: "PUT", body: JSON.stringify(COMMANDS) });
      return json(req, { ok: true, count: Array.isArray(out) ? out.length : COMMANDS.length });
    } catch (e) {
      return json(req, { error: "discord", message: e instanceof Error ? e.message.slice(0, 200) : "Erreur" }, 502);
    }
  }
  if (!UUID.test(String(body.org_id || ""))) return json(req, { error: "bad_request" }, 400);
  const { data: allowed } = await uc.rpc("has_perm", { p_org: body.org_id, p_perm: "org.manage" });
  if (allowed !== true) return json(req, { error: "forbidden" }, 403);
  const { data: inst } = await serviceClient().from("discord_installs").select("*").eq("org_id", body.org_id).maybeSingle();
  if (!inst) return json(req, { error: "not_installed" }, 404);
  try {
    if (body.action === "channels") {
      const list = await bot(`/guilds/${inst.guild_id}/channels`);
      return json(req, { channels: (list || []).filter((c) => c.type === 0 || c.type === 5).sort((a, b) => a.position - b.position).map((c) => ({ id: c.id, name: c.name })) });
    }
    if (body.action === "test") {
      if (!inst.channel_id) return json(req, { error: "no_channel" }, 400);
      await bot(`/channels/${inst.channel_id}/messages`, { method: "POST", body: JSON.stringify({ embeds: [{ color: ACCENT, title: "E-Team Manager est connect\xE9", description: "Les rappels d'\xE9v\xE9nements et de disponibilit\xE9s arriveront dans ce salon." }] }) });
      return json(req, { ok: true });
    }
  } catch (e) {
    return json(req, { error: "discord", message: e instanceof Error ? e.message.slice(0, 200) : "Erreur" }, 502);
  }
  return json(req, { error: "bad_action" }, 400);
});
