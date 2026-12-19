// @ts-nocheck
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

// supabase/functions/match-fetch/index.ts
var RIOT = Deno.env.get("RIOT_API_KEY") || "";
var HENRIK = Deno.env.get("HENRIK_API_KEY") || "";
var RECENT = 8;
var LOL_ROUTE = {
  EUW1: "europe",
  EUN1: "europe",
  TR1: "europe",
  RU: "europe",
  ME1: "europe",
  NA1: "americas",
  BR1: "americas",
  LA1: "americas",
  LA2: "americas",
  KR: "asia",
  JP1: "asia",
  OC1: "sea",
  SG2: "sea",
  TW2: "sea",
  VN2: "sea",
  PH2: "sea",
  TH2: "sea"
};
var SERVER_ROUTE = { euw: "europe", eune: "europe", tr: "europe", ru: "europe", me: "europe", na: "americas", br: "americas", lan: "americas", las: "americas", kr: "asia", jp: "asia", oce: "sea", sea: "sea", tw: "sea", vn: "sea" };
var ACCOUNT_ROUTE = { euw: "europe", eune: "europe", tr: "europe", ru: "europe", me: "europe", na: "americas", br: "americas", lan: "americas", las: "americas", kr: "asia", jp: "asia", oce: "asia", sea: "asia", tw: "asia", vn: "asia" };
var HENRIK_REGION = { euw: "eu", eune: "eu", tr: "eu", ru: "eu", me: "eu", na: "na", br: "br", lan: "latam", las: "latam", kr: "kr", jp: "ap", oce: "ap", sea: "ap", tw: "ap", vn: "ap" };
var ApiError = class extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
  code;
};
async function getJson(url, headers) {
  const res = await fetch(url, { headers: { Accept: "application/json", ...headers } });
  if (res.status === 404) throw new ApiError("not_found");
  if (res.status === 401 || res.status === 403) throw new ApiError("bad_key");
  if (res.status === 429) throw new ApiError("rate_limited");
  if (!res.ok) throw new ApiError("api_error");
  return res.json();
}
var riotH = () => ({ "X-Riot-Token": RIOT });
var henrikH = () => ({ Authorization: HENRIK });
async function lolMatch(id) {
  const m = id.trim().toUpperCase().match(/^([A-Z]{2,4}\d?)_(\d{6,14})$/);
  if (!m || !LOL_ROUTE[m[1]]) throw new ApiError("bad_id");
  return getJson(`https://${LOL_ROUTE[m[1]]}.api.riotgames.com/lol/match/v5/matches/${m[1]}_${m[2]}`, riotH());
}
async function valoMatch(id, region) {
  if (!/^[0-9a-f-]{36}$/i.test(id.trim())) throw new ApiError("bad_id");
  const r = await getJson(`https://api.henrikdev.xyz/valorant/v4/match/${HENRIK_REGION[region] || "eu"}/${id.trim()}`, henrikH());
  return r.data || r;
}
var riotId = (s) => {
  const m = String(s).trim().match(/^(.{1,32})#([^#\s]{2,6})$/);
  return m ? { name: m[1].trim(), tag: m[2] } : null;
};
async function recentLol(accounts) {
  const seen = /* @__PURE__ */ new Map();
  for (const acc of accounts.slice(0, 2)) {
    const rid = riotId(acc.id);
    if (!rid) continue;
    const srv = acc.region || "euw";
    const { puuid } = await getJson(`https://${ACCOUNT_ROUTE[srv] || "europe"}.api.riotgames.com/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(rid.name)}/${encodeURIComponent(rid.tag)}`, riotH());
    const ids = await getJson(`https://${SERVER_ROUTE[srv] || "europe"}.api.riotgames.com/lol/match/v5/matches/by-puuid/${puuid}/ids?start=0&count=${RECENT}`, riotH());
    for (const id of ids) if (!seen.has(id)) seen.set(id, null);
  }
  const out = [];
  for (const id of [...seen.keys()].slice(0, RECENT)) {
    try {
      const m = await lolMatch(id);
      out.push({
        id,
        played_at: new Date(m.info.gameStartTimestamp || m.info.gameCreation).toISOString(),
        mode: m.info.gameMode,
        queue: m.info.queueId,
        custom: m.info.gameType === "CUSTOM_GAME",
        duration: m.info.gameDuration,
        players: m.info.participants.map((p) => `${p.riotIdGameName}#${p.riotIdTagline}`)
      });
    } catch (e) {
      if (e instanceof ApiError && (e.code === "rate_limited" || e.code === "bad_key")) throw e;
    }
  }
  return out.sort((a, b) => b.played_at.localeCompare(a.played_at));
}
async function recentValo(accounts) {
  const out = /* @__PURE__ */ new Map();
  for (const acc of accounts.slice(0, 2)) {
    const rid = riotId(acc.id);
    if (!rid) continue;
    const region = HENRIK_REGION[acc.region || "euw"] || "eu";
    const r = await getJson(`https://api.henrikdev.xyz/valorant/v4/matches/${region}/pc/${encodeURIComponent(rid.name)}/${encodeURIComponent(rid.tag)}?size=${RECENT}`, henrikH());
    for (const m of r.data || []) {
      const id = m.metadata?.match_id;
      if (!id || out.has(id)) continue;
      out.set(id, {
        id,
        played_at: m.metadata.started_at,
        mode: m.metadata.queue?.name || m.metadata.mode,
        map: m.metadata.map?.name,
        custom: /custom/i.test(m.metadata.queue?.id || ""),
        duration: Math.round((m.metadata.game_length_in_ms || 0) / 1e3),
        players: (m.players || []).map((p) => `${p.name}#${p.tag}`)
      });
    }
  }
  return [...out.values()].sort((a, b) => String(b.played_at).localeCompare(String(a.played_at))).slice(0, RECENT);
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "method_not_allowed" }, 405);
  const uc = userClient(req);
  const { data: { user } } = await uc.auth.getUser();
  if (!user) return json(req, { error: "unauthorized" }, 401);
  let body = {};
  try {
    body = await req.json();
  } catch {
    return json(req, { error: "bad_request" }, 400);
  }
  if (body.ping) return json(req, { ok: true, configured: { "league-of-legends": !!RIOT, valorant: !!HENRIK } });
  if (!UUID.test(String(body.team_id || ""))) return json(req, { error: "bad_team" }, 400);
  const admin = serviceClient();
  const { data: team } = await admin.from("teams").select("id, org_id, game:games(slug)").eq("id", body.team_id).maybeSingle();
  if (!team) return json(req, { error: "forbidden" }, 403);
  const { data: allowed } = await uc.rpc("has_perm", { p_org: team.org_id, p_perm: "matches.manage", p_team: team.id });
  if (allowed !== true) return json(req, { error: "forbidden" }, 403);
  const slug = team.game?.slug;
  if (slug !== "league-of-legends" && slug !== "valorant") return json(req, { error: "unsupported" }, 400);
  if (slug === "league-of-legends" && !RIOT || slug === "valorant" && !HENRIK) return json(req, { error: "not_configured" }, 503);
  try {
    if (body.recent) {
      const { data: rows } = await admin.from("team_members").select("user_id").eq("team_id", team.id).in("team_role", ["player", "substitute"]);
      const { data: profs } = await admin.from("profiles").select("game_accounts").in("id", (rows || []).map((r) => r.user_id));
      const accounts = (profs || []).map((p) => {
        const a = p.game_accounts?.[slug];
        return typeof a === "string" ? { id: a } : a;
      }).filter((a) => a?.id);
      if (!accounts.length) return json(req, { error: "no_accounts" }, 400);
      return json(req, { ok: true, matches: slug === "valorant" ? await recentValo(accounts) : await recentLol(accounts) });
    }
    const id = String(body.match_id || "").slice(0, 64);
    const match = slug === "valorant" ? await valoMatch(id, String(body.region || "euw")) : await lolMatch(id);
    return json(req, { ok: true, match });
  } catch (e) {
    return json(req, { error: e instanceof ApiError ? e.code : "api_error" }, e instanceof ApiError && e.code === "not_found" ? 404 : 502);
  }
});
