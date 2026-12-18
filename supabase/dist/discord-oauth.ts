// @ts-nocheck
// Fichier généré à partir de supabase/functions/discord-oauth (tools : esbuild). Pour l'éditeur de fonctions de Supabase.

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

// supabase/functions/discord-oauth/index.ts
var REDIRECT = `${SUPABASE_URL}/functions/v1/discord-oauth`;
var back = (hash, status) => Response.redirect(`${SITE_URL}/app/#${hash}${hash.includes("?") ? "&" : "?"}discord=${status}`, 302);
Deno.serve(async (req) => {
  const url = new URL(req.url);
  const state = url.searchParams.get("state") || "";
  const code = url.searchParams.get("code") || "";
  const admin = serviceClient();
  const { data: st } = await admin.from("discord_states").select("*").eq("state", state).maybeSingle();
  if (!st || Date.now() - new Date(st.created_at).getTime() > 15 * 60 * 1e3) return back("/account/connections", "expired");
  await admin.from("discord_states").delete().eq("state", state);
  const { data: org } = st.org_id ? await admin.from("organizations").select("id, slug").eq("id", st.org_id).maybeSingle() : { data: null };
  const home = st.kind === "install" && org ? `/o/${org.slug}/admin/integrations` : "/account/connections";
  if (url.searchParams.get("error") || !code) return back(home, "cancelled");
  const tokenRes = await fetch(`${DISCORD_API}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, grant_type: "authorization_code", code, redirect_uri: REDIRECT })
  });
  if (!tokenRes.ok) return back(home, "error");
  const token = await tokenRes.json();
  if (st.kind === "install") {
    const { data: still } = await admin.from("org_members").select("user_id").eq("org_id", st.org_id).eq("user_id", st.user_id).maybeSingle();
    const guild = token.guild || {};
    const guildId = String(guild.id || url.searchParams.get("guild_id") || "");
    if (!still || !/^\d{5,25}$/.test(guildId)) return back(home, "error");
    const { error: error2 } = await admin.from("discord_installs").upsert({
      org_id: st.org_id,
      guild_id: guildId,
      guild_name: String(guild.name || "").slice(0, 100) || null,
      installed_by: st.user_id,
      installed_at: (/* @__PURE__ */ new Date()).toISOString()
    }, { onConflict: "org_id" });
    return back(home, error2 ? "error" : "installed");
  }
  const me = await fetch(`${DISCORD_API}/users/@me`, { headers: { Authorization: `Bearer ${token.access_token}` } }).then((r) => r.ok ? r.json() : null);
  if (!me?.id) return back(home, "error");
  await admin.from("discord_links").delete().eq("discord_id", String(me.id)).neq("user_id", st.user_id);
  const { error } = await admin.from("discord_links").upsert({ user_id: st.user_id, discord_id: String(me.id), username: String(me.global_name || me.username || "").slice(0, 64), linked_at: (/* @__PURE__ */ new Date()).toISOString() }, { onConflict: "user_id" });
  return back(home, error ? "error" : "linked");
});
