// @ts-nocheck
// Fichier généré à partir de supabase/functions/account-sync (tools : esbuild). Pour l'éditeur de fonctions de Supabase.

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

// supabase/functions/account-sync/index.ts
var MAX_USERS = 12;
var RECENT = 5;
var FRESH_MS = 10 * 60 * 1e3;
var FORCE_FRESH_MS = 2 * 60 * 1e3;
var KEYS = {
  riot: Deno.env.get("RIOT_API_KEY") || "",
  henrik: Deno.env.get("HENRIK_API_KEY") || "",
  faceit: Deno.env.get("FACEIT_API_KEY") || "",
  overfast: "public",
  apexstatus: Deno.env.get("APEX_STATUS_API_KEY") || ""
};
var SOURCE_OF = {
  "league-of-legends": "riot",
  valorant: "henrik",
  "counter-strike-2": "faceit",
  "overwatch-2": "overfast",
  "apex-legends": "apexstatus"
};
var PLATFORM = { euw: "euw1", eune: "eun1", na: "na1", kr: "kr", br: "br1", lan: "la1", las: "la2", oce: "oc1", tr: "tr1", ru: "ru", jp: "jp1", me: "me1", sea: "sg2", tw: "tw2", vn: "vn2" };
var MATCH_REGION = { euw: "europe", eune: "europe", tr: "europe", ru: "europe", me: "europe", na: "americas", br: "americas", lan: "americas", las: "americas", kr: "asia", jp: "asia", oce: "sea", sea: "sea", tw: "sea", vn: "sea" };
var ACCOUNT_REGION = { euw: "europe", eune: "europe", tr: "europe", ru: "europe", me: "europe", na: "americas", br: "americas", lan: "americas", las: "americas", kr: "asia", jp: "asia", oce: "asia", sea: "asia", tw: "asia", vn: "asia" };
var HENRIK_REGION = { euw: "eu", eune: "eu", tr: "eu", ru: "eu", me: "eu", na: "na", br: "br", lan: "latam", las: "latam", kr: "kr", jp: "ap", oce: "ap", sea: "ap", tw: "ap", vn: "ap" };
var ROMAN = { I: 1, II: 2, III: 3, IV: 4 };
var ApiError = class extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
  status;
};
async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers: { Accept: "application/json", ...headers } });
  if (res.status === 404) throw new ApiError("not_found", "Compte introuvable");
  if (res.status === 401 || res.status === 403) throw new ApiError("bad_key", "Cl\xE9 d'API refus\xE9e (expir\xE9e ou invalide)");
  if (res.status === 429) throw new ApiError("rate_limited", "Trop de requ\xEAtes, r\xE9essayez dans quelques minutes");
  if (!res.ok) throw new ApiError("error", `Erreur ${res.status} de l'API`);
  return res.json();
}
var riotId = (id) => {
  const m = String(id).trim().match(/^(.{1,32})#([^#\s]{2,6})$/);
  if (!m) throw new ApiError("not_found", "Format attendu : Nom#TAG");
  return { name: m[1].trim(), tag: m[2] };
};
async function lol(acc, prev) {
  const h = { "X-Riot-Token": KEYS.riot };
  const region = acc.region || "euw";
  const { name, tag } = riotId(acc.id);
  const puuid = prev?.extra?.puuid && prev.account_id === acc.id ? prev.extra.puuid : (await getJson(`https://${ACCOUNT_REGION[region] || "europe"}.api.riotgames.com/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(name)}/${encodeURIComponent(tag)}`, h)).puuid;
  const platform = PLATFORM[region] || "euw1";
  const summoner = await getJson(`https://${platform}.api.riotgames.com/lol/summoner/v4/summoners/by-puuid/${puuid}`, h);
  const entries = await getJson(`https://${platform}.api.riotgames.com/lol/league/v4/entries/by-puuid/${puuid}`, h);
  const solo = (entries || []).find((e) => e.queueType === "RANKED_SOLO_5x5");
  const rank = solo ? { tier: String(solo.tier).toLowerCase(), division: ["MASTER", "GRANDMASTER", "CHALLENGER"].includes(solo.tier) ? null : ROMAN[solo.rank] ?? null, points: solo.leaguePoints ?? 0, wins: solo.wins ?? 0, losses: solo.losses ?? 0 } : { tier: "unranked", division: null, points: null, wins: 0, losses: 0 };
  const mr = MATCH_REGION[region] || "europe";
  const ids = await getJson(`https://${mr}.api.riotgames.com/lol/match/v5/matches/by-puuid/${puuid}/ids?queue=420&start=0&count=${RECENT}`, h);
  const known = new Map((prev?.account_id === acc.id && prev?.recent || []).map((m) => [m.id, m]));
  const recent = [];
  for (const id of ids) {
    if (known.has(id)) {
      recent.push(known.get(id));
      continue;
    }
    const m = await getJson(`https://${mr}.api.riotgames.com/lol/match/v5/matches/${id}`, h);
    const p = (m.info?.participants || []).find((x) => x.puuid === puuid);
    if (!p) continue;
    recent.push({
      id,
      char: p.championName,
      win: !!p.win,
      k: p.kills,
      d: p.deaths,
      a: p.assists,
      cs: (p.totalMinionsKilled || 0) + (p.neutralMinionsKilled || 0),
      duration: m.info.gameDuration,
      ts: m.info.gameEndTimestamp || m.info.gameCreation,
      remake: (m.info.gameDuration || 0) < 300
    });
  }
  return { rank, level: summoner.summonerLevel ?? null, recent, extra: { puuid, profile_icon: summoner.profileIconId ?? null } };
}
function valoTier(n) {
  const s = String(n || "").trim().toLowerCase();
  if (!s || s.startsWith("unrank") || s.startsWith("unrated")) return { tier: "unranked", division: null };
  const [t, d] = s.split(/\s+/);
  return { tier: t, division: t === "radiant" ? null : Number(d) || null };
}
async function valorant(acc) {
  const h = { Authorization: KEYS.henrik };
  const reg = HENRIK_REGION[acc.region || "euw"] || "eu";
  const { name, tag } = riotId(acc.id);
  const n = encodeURIComponent(name), t = encodeURIComponent(tag);
  const account = (await getJson(`https://api.henrikdev.xyz/valorant/v2/account/${n}/${t}`, h))?.data || {};
  let rank = { tier: "unranked", division: null, points: null };
  try {
    const cur = (await getJson(`https://api.henrikdev.xyz/valorant/v3/mmr/${reg}/pc/${n}/${t}`, h))?.data?.current;
    if (cur) rank = { ...valoTier(cur.tier?.name), points: cur.rr ?? null };
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== "not_found") throw e;
  }
  const matches = (await getJson(`https://api.henrikdev.xyz/valorant/v3/matches/${reg}/${n}/${t}?mode=competitive&size=${RECENT}`, h))?.data || [];
  const recent = matches.slice(0, RECENT).map((m) => {
    const me = (m.players?.all_players || []).find((p) => p.puuid === account.puuid || String(p.name).toLowerCase() === name.toLowerCase() && String(p.tag).toLowerCase() === tag.toLowerCase());
    if (!me) return null;
    const team = String(me.team || "").toLowerCase();
    const mine = m.teams?.[team] || {}, theirs = m.teams?.[team === "red" ? "blue" : "red"] || {};
    return {
      id: m.metadata?.matchid,
      char: me.character,
      win: !!mine.has_won,
      k: me.stats?.kills,
      d: me.stats?.deaths,
      a: me.stats?.assists,
      score: `${mine.rounds_won ?? "?"}-${theirs.rounds_won ?? "?"}`,
      map: m.metadata?.map || null,
      ts: (m.metadata?.game_start || 0) * 1e3
    };
  }).filter(Boolean);
  return { rank, level: account.account_level ?? null, recent, extra: { puuid: account.puuid || null } };
}
async function cs2(acc) {
  const h = { Authorization: `Bearer ${KEYS.faceit}` };
  const p = await getJson(`https://open.faceit.com/data/v4/players?nickname=${encodeURIComponent(acc.id.trim())}&game=cs2`, h);
  const g = p.games?.cs2 || {};
  const rank = g.skill_level ? { tier: `level-${g.skill_level}`, label: `FACEIT ${g.skill_level}`, points: g.faceit_elo ?? null, division: null } : { tier: "unranked", division: null, points: null };
  let recent = [];
  try {
    const st = await getJson(`https://open.faceit.com/data/v4/players/${p.player_id}/games/cs2/stats?limit=${RECENT}`, h);
    recent = (st.items || []).slice(0, RECENT).map((it) => {
      const s = it.stats || {};
      return {
        id: s["Match Id"] || null,
        win: String(s.Result) === "1",
        k: Number(s.Kills) || 0,
        d: Number(s.Deaths) || 0,
        a: Number(s.Assists) || 0,
        map: s.Map || null,
        score: s.Score || null,
        ts: s["Match Finished At"] ? Number(s["Match Finished At"]) : null
      };
    });
  } catch {
  }
  return { rank, level: g.skill_level ?? null, recent, extra: { player_id: p.player_id, avatar: p.avatar || null } };
}
async function overwatch(acc) {
  const id = acc.id.trim().replace("#", "-");
  const s = await getJson(`https://overfast-api.tekrop.fr/players/${encodeURIComponent(id)}/summary`);
  if (s.privacy && s.privacy !== "public") throw new ApiError("private", "Profil priv\xE9 : rendez-le public dans les options du jeu");
  const comp = s.competitive?.[acc.platform === "console" ? "console" : "pc"] || {};
  const roles = ["tank", "damage", "support", "open"].map((r) => comp[r] ? { role: r, tier: comp[r].division, division: comp[r].tier, icon: comp[r].rank_icon } : null).filter(Boolean);
  const order = ["bronze", "silver", "gold", "platinum", "diamond", "master", "grandmaster", "champion", "ultimate"];
  const best = roles.sort((a, b) => order.indexOf(b.tier) - order.indexOf(a.tier) || a.division - b.division)[0];
  const rank = best ? { tier: best.tier, division: best.division, points: null, icon: best.icon, roles } : { tier: "unranked", division: null, points: null };
  return { rank, level: null, recent: [], extra: { avatar: s.avatar || null, endorsement: s.endorsement?.level ?? null } };
}
async function apex(acc) {
  const plat = { pc: "PC", playstation: "PS4", xbox: "X1", switch: "SWITCH" }[acc.platform || "pc"] || "PC";
  const d = await getJson(`https://api.mozambiquehe.re/bridge?auth=${encodeURIComponent(KEYS.apexstatus)}&player=${encodeURIComponent(acc.id.trim())}&platform=${plat}`);
  if (d.Error) throw new ApiError(/not found/i.test(d.Error) ? "not_found" : "error", String(d.Error).slice(0, 200));
  const r = d.global?.rank || {};
  const rank = r.rankName ? { tier: String(r.rankName).toLowerCase().replace(/\s+/g, "-"), division: r.rankDiv || null, points: r.rankScore ?? null, icon: r.rankImg || null } : { tier: "unranked", division: null, points: null };
  return { rank, level: d.global?.level ?? null, recent: [], extra: { legend: d.legends?.selected?.LegendName || null } };
}
var RUN = { riot: lol, henrik: valorant, faceit: cs2, overfast: overwatch, apexstatus: apex };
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
  if (body.ping) return json(req, { ok: true, configured: Object.fromEntries(Object.entries(KEYS).map(([k, v]) => [k, !!v])) });
  if (!UUID.test(String(body.game_id || ""))) return json(req, { error: "bad_game" }, 400);
  const admin = serviceClient();
  const { data: game } = await admin.from("games").select("id, slug").eq("id", body.game_id).maybeSingle();
  const source = game ? SOURCE_OF[game.slug] : void 0;
  if (!source) return json(req, { ok: true, configured: false, supported: false, results: [] });
  if (!KEYS[source]) return json(req, { ok: true, configured: false, supported: true, results: [] });
  const ids = [...new Set((Array.isArray(body.user_ids) ? body.user_ids : []).filter((x) => typeof x === "string" && UUID.test(x)))].slice(0, MAX_USERS);
  const allowed = [];
  for (const id of ids) {
    const { data } = await uc.rpc("can_see_user", { p_user: id });
    if (data === true) allowed.push(id);
  }
  if (!allowed.length) return json(req, { error: "forbidden" }, 403);
  const [{ data: profiles }, { data: prevRows }] = await Promise.all([
    admin.from("profiles").select("id, game_accounts").in("id", allowed),
    admin.from("account_stats").select("*").in("user_id", allowed).eq("game_id", game.id)
  ]);
  const minAge = body.force ? FORCE_FRESH_MS : FRESH_MS;
  const results = [];
  let stop = false;
  for (const p of profiles || []) {
    const raw = p.game_accounts?.[game.slug];
    const acc = typeof raw === "string" ? { id: raw } : raw;
    if (!acc?.id) {
      results.push({ user_id: p.id, status: "no_account" });
      continue;
    }
    const prev = (prevRows || []).find((r) => r.user_id === p.id);
    const same = prev && prev.account_id === acc.id;
    if (stop || same && prev.status === "ok" && Date.now() - new Date(prev.fetched_at).getTime() < minAge) {
      results.push({ user_id: p.id, status: stop ? "skipped" : "cached" });
      continue;
    }
    try {
      const s = await RUN[source](acc, same ? prev : null);
      await admin.from("account_stats").upsert({
        user_id: p.id,
        game_id: game.id,
        account_id: acc.id,
        source,
        status: "ok",
        error: null,
        rank: s.rank,
        level: s.level,
        recent: (s.recent || []).slice(0, RECENT),
        extra: s.extra || {},
        fetched_at: (/* @__PURE__ */ new Date()).toISOString()
      }, { onConflict: "user_id,game_id" });
      results.push({ user_id: p.id, status: "ok" });
    } catch (e) {
      const status = e instanceof ApiError ? e.status : "error";
      await admin.from("account_stats").upsert({
        user_id: p.id,
        game_id: game.id,
        account_id: acc.id,
        source,
        status,
        error: e instanceof Error ? e.message.slice(0, 200) : "Erreur",
        fetched_at: (/* @__PURE__ */ new Date()).toISOString(),
        ...same ? {} : { rank: null, recent: [], extra: {} }
      }, { onConflict: "user_id,game_id" });
      results.push({ user_id: p.id, status });
      if (status === "rate_limited" || status === "bad_key") stop = true;
    }
  }
  return json(req, { ok: true, configured: true, supported: true, results });
});
