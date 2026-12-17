// ════════════════════════════════════════════════════════════════
// Edge Function « account-sync » — rang et dernières parties des joueurs
// (même principe que la plateforme Kensei, étendu aux autres jeux).
//
// POST { game_id, user_ids: uuid[], force?: boolean }  → met à jour account_stats
// POST { ping: true }                                   → quelles sources sont configurées
//
// Sources (clés dans Supabase > Edge Functions > Secrets, jamais envoyées au navigateur) :
//   League of Legends  API Riot officielle          RIOT_API_KEY
//   Valorant           HenrikDev (non officielle)    HENRIK_API_KEY
//   Counter-Strike 2   FACEIT Data API               FACEIT_API_KEY
//   Overwatch 2        OverFast API (profils publics) — sans clé
//   Apex Legends       Apex Legends Status            APEX_STATUS_API_KEY
//   Rainbow Six, Rocket League : pas d'API publique fiable → rang saisi à la main + lien tracker.
//
// Sécurité : appel authentifié ; chaque joueur demandé doit être visible de l'appelant
// (can_see_user, évalué avec SES droits) ; 12 joueurs max ; cache 10 min (2 min si force).
// ════════════════════════════════════════════════════════════════
import { cors, json, serviceClient, userClient, UUID } from '../_shared/http.ts';

const MAX_USERS = 12, RECENT = 5;
const FRESH_MS = 10 * 60 * 1000, FORCE_FRESH_MS = 2 * 60 * 1000;
const KEYS = {
  riot: Deno.env.get('RIOT_API_KEY') || '',
  henrik: Deno.env.get('HENRIK_API_KEY') || '',
  faceit: Deno.env.get('FACEIT_API_KEY') || '',
  overfast: 'public',
  apexstatus: Deno.env.get('APEX_STATUS_API_KEY') || '',
};
type Source = keyof typeof KEYS;
const SOURCE_OF: Record<string, Source> = {
  'league-of-legends': 'riot', valorant: 'henrik', 'counter-strike-2': 'faceit', 'overwatch-2': 'overfast', 'apex-legends': 'apexstatus',
};

const PLATFORM: Record<string, string> = { euw: 'euw1', eune: 'eun1', na: 'na1', kr: 'kr', br: 'br1', lan: 'la1', las: 'la2', oce: 'oc1', tr: 'tr1', ru: 'ru', jp: 'jp1', me: 'me1', sea: 'sg2', tw: 'tw2', vn: 'vn2' };
const MATCH_REGION: Record<string, string> = { euw: 'europe', eune: 'europe', tr: 'europe', ru: 'europe', me: 'europe', na: 'americas', br: 'americas', lan: 'americas', las: 'americas', kr: 'asia', jp: 'asia', oce: 'sea', sea: 'sea', tw: 'sea', vn: 'sea' };
const ACCOUNT_REGION: Record<string, string> = { euw: 'europe', eune: 'europe', tr: 'europe', ru: 'europe', me: 'europe', na: 'americas', br: 'americas', lan: 'americas', las: 'americas', kr: 'asia', jp: 'asia', oce: 'asia', sea: 'asia', tw: 'asia', vn: 'asia' };
const HENRIK_REGION: Record<string, string> = { euw: 'eu', eune: 'eu', tr: 'eu', ru: 'eu', me: 'eu', na: 'na', br: 'br', lan: 'latam', las: 'latam', kr: 'kr', jp: 'ap', oce: 'ap', sea: 'ap', tw: 'ap', vn: 'ap' };
const ROMAN: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4 };

class ApiError extends Error {
  constructor(public status: 'not_found' | 'bad_key' | 'rate_limited' | 'private' | 'error', message: string) { super(message); }
}
async function getJson(url: string, headers: Record<string, string> = {}) {
  const res = await fetch(url, { headers: { Accept: 'application/json', ...headers } });
  if (res.status === 404) throw new ApiError('not_found', 'Compte introuvable');
  if (res.status === 401 || res.status === 403) throw new ApiError('bad_key', 'Clé d\'API refusée (expirée ou invalide)');
  if (res.status === 429) throw new ApiError('rate_limited', 'Trop de requêtes, réessayez dans quelques minutes');
  if (!res.ok) throw new ApiError('error', `Erreur ${res.status} de l'API`);
  return res.json();
}
const riotId = (id: string) => { const m = String(id).trim().match(/^(.{1,32})#([^#\s]{2,6})$/); if (!m) throw new ApiError('not_found', 'Format attendu : Nom#TAG'); return { name: m[1].trim(), tag: m[2] }; };

// ── League of Legends ───────────────────────────────────────────
async function lol(acc: any, prev: any) {
  const h = { 'X-Riot-Token': KEYS.riot };
  const region = acc.region || 'euw';
  const { name, tag } = riotId(acc.id);
  const puuid = prev?.extra?.puuid && prev.account_id === acc.id ? prev.extra.puuid
    : (await getJson(`https://${ACCOUNT_REGION[region] || 'europe'}.api.riotgames.com/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(name)}/${encodeURIComponent(tag)}`, h)).puuid;
  const platform = PLATFORM[region] || 'euw1';
  const summoner = await getJson(`https://${platform}.api.riotgames.com/lol/summoner/v4/summoners/by-puuid/${puuid}`, h);
  const entries = await getJson(`https://${platform}.api.riotgames.com/lol/league/v4/entries/by-puuid/${puuid}`, h);
  const solo = (entries || []).find((e: any) => e.queueType === 'RANKED_SOLO_5x5');
  const rank = solo
    ? { tier: String(solo.tier).toLowerCase(), division: ['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(solo.tier) ? null : ROMAN[solo.rank] ?? null, points: solo.leaguePoints ?? 0, wins: solo.wins ?? 0, losses: solo.losses ?? 0 }
    : { tier: 'unranked', division: null, points: null, wins: 0, losses: 0 };
  const mr = MATCH_REGION[region] || 'europe';
  const ids: string[] = await getJson(`https://${mr}.api.riotgames.com/lol/match/v5/matches/by-puuid/${puuid}/ids?queue=420&start=0&count=${RECENT}`, h);
  const known = new Map(((prev?.account_id === acc.id && prev?.recent) || []).map((m: any) => [m.id, m]));
  const recent = [];
  for (const id of ids) {
    if (known.has(id)) { recent.push(known.get(id)); continue; }
    const m = await getJson(`https://${mr}.api.riotgames.com/lol/match/v5/matches/${id}`, h);
    const p = (m.info?.participants || []).find((x: any) => x.puuid === puuid);
    if (!p) continue;
    recent.push({ id, char: p.championName, win: !!p.win, k: p.kills, d: p.deaths, a: p.assists,
      cs: (p.totalMinionsKilled || 0) + (p.neutralMinionsKilled || 0), duration: m.info.gameDuration,
      ts: m.info.gameEndTimestamp || m.info.gameCreation, remake: (m.info.gameDuration || 0) < 300 });
  }
  return { rank, level: summoner.summonerLevel ?? null, recent, extra: { puuid, profile_icon: summoner.profileIconId ?? null } };
}

// ── Valorant (HenrikDev) ────────────────────────────────────────
function valoTier(n: string | undefined) {
  const s = String(n || '').trim().toLowerCase();
  if (!s || s.startsWith('unrank') || s.startsWith('unrated')) return { tier: 'unranked', division: null };
  const [t, d] = s.split(/\s+/);
  return { tier: t, division: t === 'radiant' ? null : (Number(d) || null) };
}
async function valorant(acc: any) {
  const h = { Authorization: KEYS.henrik };
  const reg = HENRIK_REGION[acc.region || 'euw'] || 'eu';
  const { name, tag } = riotId(acc.id);
  const n = encodeURIComponent(name), t = encodeURIComponent(tag);
  const account = (await getJson(`https://api.henrikdev.xyz/valorant/v2/account/${n}/${t}`, h))?.data || {};
  let rank: any = { tier: 'unranked', division: null, points: null };
  try {
    const cur = (await getJson(`https://api.henrikdev.xyz/valorant/v3/mmr/${reg}/pc/${n}/${t}`, h))?.data?.current;
    if (cur) rank = { ...valoTier(cur.tier?.name), points: cur.rr ?? null };
  } catch (e) { if (!(e instanceof ApiError) || e.status !== 'not_found') throw e; }
  const matches = (await getJson(`https://api.henrikdev.xyz/valorant/v3/matches/${reg}/${n}/${t}?mode=competitive&size=${RECENT}`, h))?.data || [];
  const recent = matches.slice(0, RECENT).map((m: any) => {
    const me = (m.players?.all_players || []).find((p: any) => p.puuid === account.puuid
      || (String(p.name).toLowerCase() === name.toLowerCase() && String(p.tag).toLowerCase() === tag.toLowerCase()));
    if (!me) return null;
    const team = String(me.team || '').toLowerCase();
    const mine = m.teams?.[team] || {}, theirs = m.teams?.[team === 'red' ? 'blue' : 'red'] || {};
    return { id: m.metadata?.matchid, char: me.character, win: !!mine.has_won, k: me.stats?.kills, d: me.stats?.deaths, a: me.stats?.assists,
      score: `${mine.rounds_won ?? '?'}-${theirs.rounds_won ?? '?'}`, map: m.metadata?.map || null, ts: (m.metadata?.game_start || 0) * 1000 };
  }).filter(Boolean);
  return { rank, level: account.account_level ?? null, recent, extra: { puuid: account.puuid || null } };
}

// ── Counter-Strike 2 (FACEIT) ───────────────────────────────────
async function cs2(acc: any) {
  const h = { Authorization: `Bearer ${KEYS.faceit}` };
  const p = await getJson(`https://open.faceit.com/data/v4/players?nickname=${encodeURIComponent(acc.id.trim())}&game=cs2`, h);
  const g = p.games?.cs2 || {};
  const rank = g.skill_level ? { tier: `level-${g.skill_level}`, label: `FACEIT ${g.skill_level}`, points: g.faceit_elo ?? null, division: null } : { tier: 'unranked', division: null, points: null };
  let recent: any[] = [];
  try {
    const st = await getJson(`https://open.faceit.com/data/v4/players/${p.player_id}/games/cs2/stats?limit=${RECENT}`, h);
    recent = (st.items || []).slice(0, RECENT).map((it: any) => {
      const s = it.stats || {};
      return { id: s['Match Id'] || null, win: String(s.Result) === '1', k: Number(s.Kills) || 0, d: Number(s.Deaths) || 0, a: Number(s.Assists) || 0,
        map: s.Map || null, score: s.Score || null, ts: s['Match Finished At'] ? Number(s['Match Finished At']) : null };
    });
  } catch { /* historique facultatif */ }
  return { rank, level: g.skill_level ?? null, recent, extra: { player_id: p.player_id, avatar: p.avatar || null } };
}

// ── Overwatch 2 (OverFast, profils publics) ─────────────────────
async function overwatch(acc: any) {
  const id = acc.id.trim().replace('#', '-');
  const s = await getJson(`https://overfast-api.tekrop.fr/players/${encodeURIComponent(id)}/summary`);
  if (s.privacy && s.privacy !== 'public') throw new ApiError('private', 'Profil privé : rendez-le public dans les options du jeu');
  const comp = s.competitive?.[acc.platform === 'console' ? 'console' : 'pc'] || {};
  const roles = ['tank', 'damage', 'support', 'open'].map(r => comp[r] ? { role: r, tier: comp[r].division, division: comp[r].tier, icon: comp[r].rank_icon } : null).filter(Boolean) as any[];
  const order = ['bronze', 'silver', 'gold', 'platinum', 'diamond', 'master', 'grandmaster', 'champion', 'ultimate'];
  const best = roles.sort((a, b) => order.indexOf(b.tier) - order.indexOf(a.tier) || a.division - b.division)[0];
  const rank = best ? { tier: best.tier, division: best.division, points: null, icon: best.icon, roles } : { tier: 'unranked', division: null, points: null };
  return { rank, level: null, recent: [], extra: { avatar: s.avatar || null, endorsement: s.endorsement?.level ?? null } };
}

// ── Apex Legends (Apex Legends Status) ──────────────────────────
async function apex(acc: any) {
  const plat = ({ pc: 'PC', playstation: 'PS4', xbox: 'X1', switch: 'SWITCH' } as Record<string, string>)[acc.platform || 'pc'] || 'PC';
  const d = await getJson(`https://api.mozambiquehe.re/bridge?auth=${encodeURIComponent(KEYS.apexstatus)}&player=${encodeURIComponent(acc.id.trim())}&platform=${plat}`);
  if (d.Error) throw new ApiError(/not found/i.test(d.Error) ? 'not_found' : 'error', String(d.Error).slice(0, 200));
  const r = d.global?.rank || {};
  const rank = r.rankName ? { tier: String(r.rankName).toLowerCase().replace(/\s+/g, '-'), division: r.rankDiv || null, points: r.rankScore ?? null, icon: r.rankImg || null } : { tier: 'unranked', division: null, points: null };
  return { rank, level: d.global?.level ?? null, recent: [], extra: { legend: d.legends?.selected?.LegendName || null } };
}

const RUN: Record<Source, (acc: any, prev: any) => Promise<any>> = { riot: lol, henrik: valorant, faceit: cs2, overfast: overwatch, apexstatus: apex };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== 'POST') return json(req, { error: 'method_not_allowed' }, 405);
  const uc = userClient(req);
  const { data: { user } } = await uc.auth.getUser();
  if (!user) return json(req, { error: 'unauthorized' }, 401);
  let body: any = {};
  try { body = await req.json(); } catch { return json(req, { error: 'bad_request' }, 400); }
  if (body.ping) return json(req, { ok: true, configured: Object.fromEntries(Object.entries(KEYS).map(([k, v]) => [k, !!v])) });

  if (!UUID.test(String(body.game_id || ''))) return json(req, { error: 'bad_game' }, 400);
  const admin = serviceClient();
  const { data: game } = await admin.from('games').select('id, slug').eq('id', body.game_id).maybeSingle();
  const source = game ? SOURCE_OF[game.slug] : undefined;
  if (!source) return json(req, { ok: true, configured: false, supported: false, results: [] });
  if (!KEYS[source]) return json(req, { ok: true, configured: false, supported: true, results: [] });

  const ids = [...new Set((Array.isArray(body.user_ids) ? body.user_ids : []).filter((x: unknown) => typeof x === 'string' && UUID.test(x)))].slice(0, MAX_USERS) as string[];
  const allowed: string[] = [];
  for (const id of ids) { const { data } = await uc.rpc('can_see_user', { p_user: id }); if (data === true) allowed.push(id); }
  if (!allowed.length) return json(req, { error: 'forbidden' }, 403);

  const [{ data: profiles }, { data: prevRows }] = await Promise.all([
    admin.from('profiles').select('id, game_accounts').in('id', allowed),
    admin.from('account_stats').select('*').in('user_id', allowed).eq('game_id', game!.id),
  ]);
  const minAge = body.force ? FORCE_FRESH_MS : FRESH_MS;
  const results: any[] = [];
  let stop = false;
  for (const p of profiles || []) {
    const raw = p.game_accounts?.[game!.slug];
    const acc = typeof raw === 'string' ? { id: raw } : raw;
    if (!acc?.id) { results.push({ user_id: p.id, status: 'no_account' }); continue; }
    const prev = (prevRows || []).find((r: any) => r.user_id === p.id);
    const same = prev && prev.account_id === acc.id;
    if (stop || (same && prev.status === 'ok' && Date.now() - new Date(prev.fetched_at).getTime() < minAge)) {
      results.push({ user_id: p.id, status: stop ? 'skipped' : 'cached' }); continue;
    }
    try {
      const s = await RUN[source](acc, same ? prev : null);
      await admin.from('account_stats').upsert({ user_id: p.id, game_id: game!.id, account_id: acc.id, source, status: 'ok', error: null,
        rank: s.rank, level: s.level, recent: (s.recent || []).slice(0, RECENT), extra: s.extra || {}, fetched_at: new Date().toISOString() }, { onConflict: 'user_id,game_id' });
      results.push({ user_id: p.id, status: 'ok' });
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 'error';
      await admin.from('account_stats').upsert({ user_id: p.id, game_id: game!.id, account_id: acc.id, source, status,
        error: e instanceof Error ? e.message.slice(0, 200) : 'Erreur', fetched_at: new Date().toISOString(),
        ...(same ? {} : { rank: null, recent: [], extra: {} }) }, { onConflict: 'user_id,game_id' });
      results.push({ user_id: p.id, status });
      if (status === 'rate_limited' || status === 'bad_key') stop = true;
    }
  }
  return json(req, { ok: true, configured: true, supported: true, results });
});
