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

// supabase/functions/discord-api/index.ts
var COMMANDS = [
  { name: "planning", description: "Prochains \xE9v\xE9nements (matchs, entra\xEEnements)", description_localizations: { "en-US": "Upcoming events (matches, practice)", "en-GB": "Upcoming events (matches, practice)" } },
  { name: "dispos", description: "O\xF9 en sont mes disponibilit\xE9s de la semaine prochaine ?", description_localizations: { "en-US": "My availability for next week", "en-GB": "My availability for next week" } },
  { name: "lier", description: "Relier mon compte Discord \xE0 E-Team Manager", description_localizations: { "en-US": "Link my Discord account to E-Team Manager", "en-GB": "Link my Discord account to E-Team Manager" } }
];
var ADMINISTRATOR = 1n << 3n;
var VIEW_CHANNEL = 1n << 10n;
var SEND_MESSAGES = 1n << 11n;
var EMBED_LINKS = 1n << 14n;
var NEEDED = VIEW_CHANNEL | SEND_MESSAGES | EMBED_LINKS;
function codeOf(e, scope) {
  if (e instanceof DiscordError) {
    const detail = `HTTP ${e.status}${e.code ? ` \xB7 code ${e.code}` : ""}`;
    if (e.status === 401) return { code: "bot_token", status: 502, detail };
    if (e.code === 10004) return { code: "bot_not_in_guild", status: 409, detail };
    if (e.code === 10003) return { code: "unknown_channel", status: 404, detail };
    if (e.code === 50013) return { code: "missing_permissions", status: 403, detail };
    if (e.status === 403 || e.code === 50001) return { code: scope === "guild" ? "bot_not_in_guild" : "missing_access", status: 403, detail };
    if (e.status === 404) return { code: scope === "guild" ? "bot_not_in_guild" : "unknown_channel", status: 404, detail };
    return { code: "discord_down", status: 502, detail };
  }
  return { code: e instanceof Error && e.message === "no_token" ? "bot_token" : "discord_down", status: 502, detail: e instanceof Error ? e.message.slice(0, 120) : "error" };
}
function channelPerms(base, ch, guildId, botId, botRoles) {
  if (base & ADMINISTRATOR) return NEEDED;
  let p = base;
  const ow = ch.permission_overwrites || [];
  const everyone = ow.find((o) => o.id === guildId);
  if (everyone) {
    p &= ~BigInt(everyone.deny);
    p |= BigInt(everyone.allow);
  }
  let allow = 0n, deny = 0n;
  for (const o of ow) if (o.type === 0 && botRoles.has(o.id)) {
    allow |= BigInt(o.allow);
    deny |= BigInt(o.deny);
  }
  p &= ~deny;
  p |= allow;
  const member = ow.find((o) => o.type === 1 && o.id === botId);
  if (member) {
    p &= ~BigInt(member.deny);
    p |= BigInt(member.allow);
  }
  return p;
}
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
      const c = codeOf(e, "guild");
      return json(req, { error: "discord", code: c.code, detail: c.detail }, c.status);
    }
  }
  if (!UUID.test(String(body.org_id || ""))) return json(req, { error: "bad_request" }, 400);
  const { data: allowed } = await uc.rpc("has_perm", { p_org: body.org_id, p_perm: "org.manage" });
  if (allowed !== true) return json(req, { error: "forbidden" }, 403);
  const { data: inst } = await serviceClient().from("discord_installs").select("*").eq("org_id", body.org_id).maybeSingle();
  if (!inst) return json(req, { error: "not_installed", code: "not_installed" }, 404);
  if (body.action === "channels") {
    try {
      const me = await bot("/users/@me");
      const [guildChannels, roles, member] = await Promise.all([
        bot(`/guilds/${inst.guild_id}/channels`),
        bot(`/guilds/${inst.guild_id}/roles`),
        bot(`/guilds/${inst.guild_id}/members/${me.id}`)
      ]);
      const botRoles = new Set(member.roles || []);
      let base = 0n;
      for (const r of roles || []) if (r.id === inst.guild_id || botRoles.has(r.id)) base |= BigInt(r.permissions);
      const all = guildChannels || [];
      const categories = all.filter((c) => c.type === 4).sort((a, b) => a.position - b.position).map((c) => ({ id: c.id, name: c.name }));
      const channels = all.filter((c) => c.type === 0 || c.type === 5).sort((a, b) => a.position - b.position).map((c) => {
        const p = channelPerms(base, c, inst.guild_id, me.id, botRoles);
        return { id: c.id, name: c.name, parent_id: c.parent_id || null, can_send: (p & NEEDED) === NEEDED, can_view: (p & VIEW_CHANNEL) === VIEW_CHANNEL };
      });
      return json(req, { categories, channels });
    } catch (e) {
      const c = codeOf(e, "guild");
      return json(req, { error: "discord", code: c.code, detail: c.detail }, c.status);
    }
  }
  if (body.action === "test") {
    const channelId = /^\d{5,25}$/.test(String(body.channel_id || "")) ? String(body.channel_id) : inst.channel_id;
    if (!channelId) return json(req, { error: "no_channel", code: "no_channel" }, 400);
    try {
      const ch = await bot(`/channels/${channelId}`);
      if (ch.guild_id !== inst.guild_id) return json(req, { error: "discord", code: "wrong_guild" }, 400);
      await bot(`/channels/${channelId}/messages`, { method: "POST", body: JSON.stringify({ embeds: [{ color: ACCENT, title: "E-Team Manager est connect\xE9", description: "Les rappels d'\xE9v\xE9nements et de disponibilit\xE9s arriveront dans ce salon." }] }) });
      return json(req, { ok: true });
    } catch (e) {
      const c = codeOf(e, "channel");
      return json(req, { error: "discord", code: c.code, detail: c.detail }, c.status);
    }
  }
  return json(req, { error: "bad_action" }, 400);
});
