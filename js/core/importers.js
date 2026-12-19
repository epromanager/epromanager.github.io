// Import de parties : lit les fichiers exportés par les jeux ou par les outils de la communauté
// et les ramène à un format commun. Tout se passe dans le navigateur : le fichier n'est jamais envoyé,
// seul le tableau de scores retenu est enregistré.
//
// Format commun :
// { source, ext_id, map, duration (s), played_at (ISO), rounds,
//   teams: [{ key, label, won, score, players: [{ name, account, character, k, d, a, stats: {…} }] }] }
//
// Formats reconnus :
//   League of Legends  · replay .rofl (parties personnalisées comprises)
//                      · JSON Match-V5 de l'API Riot · JSON de fin de partie du client (eog-stats-block)
//   Valorant           · JSON de match HenrikDev (v2/v3/v4) · JSON VAL-MATCH-V1 de l'API Riot
//   Rainbow Six Siege  · JSON produit par r6-dissect à partir des replays (.rec) du match
//   Rocket League      · JSON d'un replay ballchasing.com · JSON produit par rrrocket (.replay)
//   Tous les jeux      · tableau CSV / collé depuis un tableur (équipe, joueur, personnage, K, D, A, …)

const num = v => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
const int = v => { const n = num(v); return n == null ? null : Math.round(n); };
const clean = v => String(v ?? '').trim().slice(0, 60);
const iso = ms => { const d = new Date(ms); return Number.isFinite(d.getTime()) && d.getFullYear() > 2010 ? d.toISOString() : null; };
const compact = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== '' && !Number.isNaN(v)));

export class ImportError extends Error {}

// ═══════════════ League of Legends ═══════════════
function lolFromStatsJson(rows, meta = {}) {
  const get = (p, ...k) => { for (const x of k) if (p[x] !== undefined && p[x] !== '') return p[x]; return null; };
  const teams = { 100: [], 200: [] };
  let win100 = null;
  for (const p of rows) {
    const team = String(get(p, 'TEAM') || '100') === '200' ? 200 : 100;
    const gameName = get(p, 'RIOT_ID_GAME_NAME', 'riotIdGameName'), tag = get(p, 'RIOT_ID_TAG_LINE', 'riotIdTagLine');
    const name = gameName || get(p, 'NAME', 'summonerName') || '?';
    if (team === 100 && get(p, 'WIN') != null) win100 = String(get(p, 'WIN')).toLowerCase() === 'win';
    teams[team].push({
      name: clean(name), account: gameName && tag ? `${gameName}#${tag}` : clean(name),
      character: clean(get(p, 'SKIN', 'championName')), k: int(get(p, 'CHAMPIONS_KILLED')), d: int(get(p, 'NUM_DEATHS')), a: int(get(p, 'ASSISTS')),
      stats: compact({ cs: (int(get(p, 'MINIONS_KILLED')) || 0) + (int(get(p, 'NEUTRAL_MINIONS_KILLED')) || 0), gold: int(get(p, 'GOLD_EARNED')),
        dmg: int(get(p, 'TOTAL_DAMAGE_DEALT_TO_CHAMPIONS')), vision: int(get(p, 'VISION_SCORE')), pinks: int(get(p, 'VISION_WARDS_BOUGHT_IN_GAME')),
        role: clean(get(p, 'TEAM_POSITION', 'INDIVIDUAL_POSITION')).toLowerCase() || null }),
    });
  }
  const kills = list => list.reduce((s, p) => s + (p.k || 0), 0);
  return {
    ...meta, map: "Summoner's Rift",
    teams: [
      { key: 'blue', label: 'Blue side', won: win100, score: null, objectives: { kills: kills(teams[100]) }, players: teams[100] },
      { key: 'red', label: 'Red side', won: win100 == null ? null : !win100, score: null, objectives: { kills: kills(teams[200]) }, players: teams[200] },
    ],
  };
}

/** Replay .rofl : les statistiques de fin de partie sont stockées en JSON dans le fichier. */
export async function parseRofl(buffer) {
  const bytes = new Uint8Array(buffer);
  const dec = new TextDecoder('latin1');
  const parts = [dec.decode(bytes.subarray(0, Math.min(bytes.length, 2_000_000)))];
  if (bytes.length > 2_000_000) parts.push(dec.decode(bytes.subarray(Math.max(0, bytes.length - 4_000_000))));
  for (const text of parts) {
    const start = text.lastIndexOf('{"gameLength"');
    if (start < 0) continue;
    let depth = 0, inStr = false, esc = false, end = -1;
    for (let i = start; i < text.length; i++) {
      const c = text[i];
      if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true; else if (c === '{') depth++; else if (c === '}' && --depth === 0) { end = i; break; }
    }
    if (end < 0) continue;
    const meta = JSON.parse(new TextDecoder('utf-8').decode(Uint8Array.from(text.slice(start, end + 1), ch => ch.charCodeAt(0))));
    const rows = typeof meta.statsJson === 'string' ? JSON.parse(meta.statsJson) : meta.statsJson;
    if (!Array.isArray(rows) || !rows.length) break;
    return lolFromStatsJson(rows, { source: 'lol_rofl', duration: Math.round((meta.gameLength || 0) / 1000) || null, ext_id: null });
  }
  throw new ImportError('rofl');
}

function lolMatchV5(o) {
  const info = o.info;
  const byTeam = id => info.participants.filter(p => p.teamId === id);
  const team = (id, key) => {
    const tm = (info.teams || []).find(x => x.teamId === id) || {};
    const players = byTeam(id).map(p => ({
      name: clean(p.riotIdGameName || p.summonerName), account: p.riotIdGameName ? `${p.riotIdGameName}#${p.riotIdTagline || p.riotIdTagLine || ''}` : clean(p.summonerName),
      character: clean(p.championName), k: p.kills, d: p.deaths, a: p.assists,
      stats: compact({ cs: (p.totalMinionsKilled || 0) + (p.neutralMinionsKilled || 0), gold: p.goldEarned, dmg: p.totalDamageDealtToChampions, vision: p.visionScore, pinks: p.visionWardsBoughtInGame,
        role: (p.teamPosition || p.individualPosition || '').toLowerCase().replace('invalid', '') || null }),
    }));
    return { key, label: key === 'blue' ? 'Blue side' : 'Red side', won: tm.win ?? null, score: null, players,
      objectives: compact({ kills: players.reduce((s, p) => s + (p.k || 0), 0), towers: tm.objectives?.tower?.kills, dragons: tm.objectives?.dragon?.kills, barons: tm.objectives?.baron?.kills,
        first_tower: tm.objectives?.tower?.first, first_blood: tm.objectives?.champion?.first }) };
  };
  const dur = info.gameDuration > 100000 ? Math.round(info.gameDuration / 1000) : info.gameDuration;
  return { source: 'lol_api', ext_id: o.metadata?.matchId || null, map: "Summoner's Rift", duration: dur || null,
    played_at: iso(info.gameStartTimestamp || info.gameCreation), teams: [team(100, 'blue'), team(200, 'red')] };
}

/** JSON de l'historique du client LoL (LCU /lol-match-history/v1/games/{gameId}), récupéré avec Needlework.
 *  Seul moyen d'obtenir les parties personnalisées (scrims) : l'API publique de Riot ne les expose pas. */
const LCU_POS = (lane, role) => {
  const l = String(lane || '').toUpperCase(), r = String(role || '').toUpperCase();
  if (l === 'TOP') return 'top';
  if (l === 'JUNGLE') return 'jungle';
  if (l === 'MIDDLE' || l === 'MID') return 'middle';
  if (l === 'BOTTOM' || l === 'BOT') return r === 'DUO_SUPPORT' || r === 'SUPPORT' ? 'utility' : 'bottom';
  return null;
};
function lolLcuHistory(o, lib) {
  const ident = new Map((o.participantIdentities || []).map(x => [x.participantId, x.player || {}]));
  const champ = id => (lib && id != null ? lib.list.find(c => String(c.key) === String(id))?.name : '') || (id != null ? `#${id}` : '');
  const team = (id, key) => {
    const tm = (o.teams || []).find(x => x.teamId === id) || {};
    const players = o.participants.filter(p => p.teamId === id).map(p => {
      const who = ident.get(p.participantId) || {}, s = p.stats || {};
      const name = who.gameName || who.summonerName || `#${p.participantId}`;
      return { name: clean(name), account: who.gameName ? `${who.gameName}#${who.tagLine || ''}` : clean(name), character: clean(champ(p.championId)),
        k: s.kills, d: s.deaths, a: s.assists,
        stats: compact({ cs: (s.totalMinionsKilled || 0) + (s.neutralMinionsKilled || 0), gold: s.goldEarned, dmg: s.totalDamageDealtToChampions,
          vision: s.visionScore, pinks: s.visionWardsBoughtInGame, role: LCU_POS(p.timeline?.lane, p.timeline?.role) }) };
    });
    const won = tm.win == null ? (players.length ? !!o.participants.find(p => p.teamId === id)?.stats?.win : null) : String(tm.win).toLowerCase() === 'win' || tm.win === true;
    return { key, label: key === 'blue' ? 'Blue side' : 'Red side', won, score: null, players,
      objectives: compact({ kills: players.reduce((x, p) => x + (p.k || 0), 0), towers: tm.towerKills, dragons: tm.dragonKills, barons: tm.baronKills, first_tower: tm.firstTower, first_blood: tm.firstBlood }) };
  };
  const platform = (o.participantIdentities || [])[0]?.player?.platformId || o.platformId;
  return { source: 'lol_lcu', ext_id: o.gameId ? (platform ? `${String(platform).toUpperCase()}_${o.gameId}` : `lcu-${o.gameId}`) : null,
    map: "Summoner's Rift", duration: o.gameDuration > 100000 ? Math.round(o.gameDuration / 1000) : o.gameDuration || null,
    played_at: iso(o.gameCreation), teams: [team(100, 'blue'), team(200, 'red')] };
}

function lolEog(o, lib) {
  const rows = [];
  for (const tm of o.teams) for (const p of tm.players || []) {
    const s = p.stats || {};
    const champ = p.championName || (lib && p.championId != null ? lib.list.find(c => String(c.key) === String(p.championId))?.name : '') || '';
    rows.push({ TEAM: String(tm.teamId), WIN: tm.isWinningTeam ? 'Win' : 'Fail', RIOT_ID_GAME_NAME: p.riotIdGameName || p.summonerName, RIOT_ID_TAG_LINE: p.riotIdTagLine,
      NAME: p.summonerName, SKIN: champ, ...s });
  }
  return lolFromStatsJson(rows, { source: 'lol_lcu', ext_id: o.gameId ? `lcu-${o.gameId}` : null, duration: o.gameLength || null });
}

// ═══════════════ Valorant ═══════════════
const VALO_CODENAMES = { Ascent: 'Ascent', Duality: 'Bind', Bonsai: 'Split', Triad: 'Haven', Port: 'Icebox', Foxtrot: 'Breeze', Canyon: 'Fracture',
  Pitt: 'Pearl', Jam: 'Lotus', Juliett: 'Sunset', Infinity: 'Abyss', Rook: 'Corrode', Range: 'The Range' };
function valorant(o, lib) {
  const d = o.data || o;
  // HenrikDev v4
  if (Array.isArray(d.players) && Array.isArray(d.teams) && d.metadata?.match_id) {
    const rounds = (d.teams[0]?.rounds?.won || 0) + (d.teams[0]?.rounds?.lost || 0) || null;
    const team = tm => ({ key: String(tm.team_id).toLowerCase(), label: tm.team_id, won: !!tm.won, score: tm.rounds?.won ?? null,
      players: d.players.filter(p => p.team_id === tm.team_id).map(p => valoPlayer(p.name, p.tag, p.agent?.name, p.stats, rounds, p.stats?.damage?.dealt)) });
    return { source: 'valorant', ext_id: d.metadata.match_id, map: d.metadata.map?.name || null, rounds,
      duration: Math.round((d.metadata.game_length_in_ms || 0) / 1000) || null, played_at: iso(Date.parse(d.metadata.started_at)), teams: d.teams.map(team) };
  }
  // HenrikDev v2 / v3
  if (d.players?.all_players && d.metadata) {
    const rounds = d.metadata.rounds_played || null;
    const team = key => ({ key, label: key === 'red' ? 'Red' : 'Blue', won: !!d.teams?.[key]?.has_won, score: d.teams?.[key]?.rounds_won ?? null,
      players: d.players.all_players.filter(p => String(p.team).toLowerCase() === key).map(p => valoPlayer(p.name, p.tag, p.character, p.stats, rounds, p.damage_made)) });
    const len = d.metadata.game_length || 0;
    return { source: 'valorant', ext_id: d.metadata.matchid || null, map: d.metadata.map || null, rounds,
      duration: Math.round(len > 10000 ? len / 1000 : len) || null, played_at: iso((d.metadata.game_start || 0) * 1000), teams: [team('blue'), team('red')] };
  }
  // API Riot VAL-MATCH-V1
  if (d.matchInfo && Array.isArray(d.players)) {
    const code = String(d.matchInfo.mapId || '').split('/').filter(Boolean).pop();
    const rounds = d.roundResults?.length || null;
    const agent = id => lib?.list.find(c => c.uuid && c.uuid.toLowerCase() === String(id).toLowerCase())?.name || '';
    const team = tm => ({ key: String(tm.teamId).toLowerCase(), label: tm.teamId, won: !!tm.won, score: tm.roundsWon ?? null,
      players: d.players.filter(p => p.teamId === tm.teamId).map(p => valoPlayer(p.gameName, p.tagLine, agent(p.characterId), p.stats, rounds)) });
    return { source: 'valorant', ext_id: d.matchInfo.matchId || null, map: VALO_CODENAMES[code] || code || null, rounds,
      duration: Math.round((d.matchInfo.gameLengthMillis || 0) / 1000) || null, played_at: iso(d.matchInfo.gameStartMillis), teams: (d.teams || []).map(team) };
  }
  return null;
}
function valoPlayer(name, tag, agent, s = {}, rounds, damage) {
  const shots = (s.headshots || 0) + (s.bodyshots || 0) + (s.legshots || 0);
  return { name: clean(name), account: tag ? `${name}#${tag}` : clean(name), character: clean(agent), k: int(s.kills), d: int(s.deaths), a: int(s.assists),
    stats: compact({ acs: rounds && s.score != null ? Math.round(s.score / rounds) : null, adr: rounds && damage ? Math.round(damage / rounds) : null,
      hs: shots ? Math.round((s.headshots || 0) / shots * 100) : null, score: s.score }) };
}

// ═══════════════ Rainbow Six Siege (r6-dissect) ═══════════════
// ═══════════════ Counter-Strike 2 (FACEIT) ═══════════════
/** Statistiques d'un match FACEIT (Data API /matches/{id}/stats) : une entrée par map jouée, la première est retenue. */
function faceit(o) {
  const round = o.rounds?.[0];
  if (!round?.teams?.[0]?.players?.[0]?.player_stats) return null;
  const st = round.round_stats || {};
  const score = String(st.Score || '').split('/').map(x => int(x));
  const team = (tm, i) => ({
    key: `t${i + 1}`, label: clean(tm.team_stats?.Team || tm.team_id || `Team ${i + 1}`),
    won: tm.team_stats?.['Team Win'] != null ? String(tm.team_stats['Team Win']) === '1' : (st.Winner ? st.Winner === tm.team_id : null),
    score: int(tm.team_stats?.['Final Score']) ?? score[i] ?? null,
    players: (tm.players || []).map(p => {
      const s = p.player_stats || {};
      return { name: clean(p.nickname), account: clean(p.nickname), character: '', k: int(s.Kills), d: int(s.Deaths), a: int(s.Assists),
        stats: compact({ adr: int(s.ADR), hs: int(s['Headshots %']), kd: num(s['K/D Ratio']), mvp: int(s.MVPs) }) };
    }),
  });
  return { source: 'cs_faceit', ext_id: round.match_id || null, map: (st.Map || '').replace(/^de_/, '').replace(/^./, c => c.toUpperCase()) || null,
    rounds: int(st.Rounds), duration: null, played_at: null, teams: round.teams.map(team) };
}

function r6(o) {
  const rounds = Array.isArray(o.rounds) ? o.rounds : [];
  const totals = Array.isArray(o.stats) ? o.stats : null;
  if (!rounds.length || !totals) return null;
  const last = rounds[rounds.length - 1];
  const teamIndex = new Map(), ops = new Map();
  for (const r of rounds) for (const p of r.players || []) {
    teamIndex.set(p.username, p.teamIndex);
    const name = p.operator?.name || p.operator;
    if (name && typeof name === 'string') { const m = ops.get(p.username) || new Map(); m.set(name, (m.get(name) || 0) + 1); ops.set(p.username, m); }
  }
  const mainOp = u => { const m = ops.get(u); return m ? [...m.entries()].sort((a, b) => b[1] - a[1])[0][0] : ''; };
  const players = idx => totals.filter(s => teamIndex.get(s.username) === idx).map(s => ({
    name: clean(s.username), account: clean(s.username), character: clean(mainOp(s.username)), k: int(s.kills), d: int(s.deaths ?? s.died), a: int(s.assists),
    stats: compact({ hs: s.headshotPercentage != null ? Math.round(num(s.headshotPercentage)) : null, rounds: int(s.rounds) }) }));
  const teams = (last.teams || []).slice(0, 2).map((tm, i) => ({ key: `t${i}`, label: tm.name || `Équipe ${i + 1}`, won: null, score: int(tm.score), players: players(i) }));
  if (teams.length === 2 && teams[0].score != null && teams[1].score != null) { teams[0].won = teams[0].score > teams[1].score; teams[1].won = teams[1].score > teams[0].score; }
  const mapName = rounds[0].map?.name || rounds[0].map;
  return { source: 'r6_dissect', ext_id: rounds[0].matchID || null, map: typeof mapName === 'string' ? mapName.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, c => c.toUpperCase()) : null,
    rounds: rounds.length, duration: null, played_at: iso(Date.parse(rounds[0].timestamp)), teams };
}

// ═══════════════ Rocket League ═══════════════
function rocketLeague(o) {
  if (o.blue && o.orange) {   // ballchasing.com
    const team = (k, label) => {
      const tm = o[k];
      return { key: k, label: tm.name || label, score: int(tm.stats?.core?.goals), won: null,
        players: (tm.players || []).map(p => { const c = p.stats?.core || {}; return { name: clean(p.name), account: clean(p.id?.id || p.name), character: '', k: int(c.goals), d: null, a: int(c.assists),
          stats: compact({ score: c.score, goals: c.goals, assists: c.assists, saves: c.saves, shots: c.shots, demos: p.stats?.demo?.inflicted }) }; }) };
    };
    const teams = [team('blue', 'Blue'), team('orange', 'Orange')];
    teams[0].won = teams[0].score > teams[1].score; teams[1].won = teams[1].score > teams[0].score;
    return { source: 'rl_ballchasing', ext_id: o.id || null, map: o.map_name || o.map_code || null, duration: int(o.duration), played_at: iso(Date.parse(o.date)), teams };
  }
  const pr = o.properties;
  if (pr && Array.isArray(pr.PlayerStats)) {   // rrrocket
    const team = i => ({ key: i ? 'orange' : 'blue', label: i ? 'Orange' : 'Blue', score: int(pr[`Team${i}Score`]) ?? 0, won: null,
      players: pr.PlayerStats.filter(p => Number(p.Team) === i).map(p => ({ name: clean(p.Name), account: clean(p.OnlineID || p.Name), character: '', k: int(p.Goals), d: null, a: int(p.Assists),
        stats: compact({ score: p.Score, goals: p.Goals, assists: p.Assists, saves: p.Saves, shots: p.Shots }) })) });
    const teams = [team(0), team(1)];
    teams[0].won = teams[0].score > teams[1].score; teams[1].won = teams[1].score > teams[0].score;
    return { source: 'rl_rrrocket', ext_id: pr.Id || null, map: pr.MapName || null, duration: int(pr.TotalSecondsPlayed), played_at: iso(Date.parse(String(pr.Date || '').replace(/(\d{4})-(\d\d)-(\d\d) (\d\d)-(\d\d)-(\d\d)/, '$1-$2-$3T$4:$5:$6'))), teams };
  }
  return null;
}

// ═══════════════ Tableau générique (CSV, copier-coller depuis un tableur) ═══════════════
const COLS = {
  team: ['team', 'equipe', 'équipe', 'side', 'camp'], name: ['name', 'player', 'joueur', 'pseudo', 'nom'],
  character: ['character', 'champion', 'agent', 'hero', 'héros', 'heros', 'operator', 'opérateur', 'legend', 'légende', 'perso'],
  k: ['k', 'kills', 'kill', 'elims', 'eliminations', 'éliminations', 'goals', 'buts'], d: ['d', 'deaths', 'death', 'morts', 'mort'],
  a: ['a', 'assists', 'assist', 'assistances', 'passes'],
};
export function parseTable(text) {
  const lines = String(text).split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (lines.length < 2) throw new ImportError('table');
  const sep = [';', '\t', ','].find(s => lines[0].split(s).length > 2) || ',';
  const split = l => l.split(sep).map(x => x.trim().replace(/^"|"$/g, ''));
  const head = split(lines[0]).map(h => h.toLowerCase());
  const idx = Object.fromEntries(Object.entries(COLS).map(([k, names]) => [k, head.findIndex(h => names.includes(h))]));
  if (idx.name < 0) throw new ImportError('table');
  const extra = head.map((h, i) => ({ h, i })).filter(x => !Object.values(idx).includes(x.i));
  const groups = new Map();
  for (const l of lines.slice(1)) {
    const c = split(l);
    const tk = idx.team >= 0 ? c[idx.team] || '1' : '1';
    if (!groups.has(tk)) groups.set(tk, []);
    groups.get(tk).push({ name: clean(c[idx.name]), account: clean(c[idx.name]), character: idx.character >= 0 ? clean(c[idx.character]) : '',
      k: idx.k >= 0 ? int(c[idx.k]) : null, d: idx.d >= 0 ? int(c[idx.d]) : null, a: idx.a >= 0 ? int(c[idx.a]) : null,
      stats: compact(Object.fromEntries(extra.slice(0, 8).map(x => [x.h.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9_]/g, '').slice(0, 16) || `c${x.i}`, num(c[x.i])]))) });
  }
  const teams = [...groups.entries()].slice(0, 20).map(([k, players], i) => ({ key: `t${i}`, label: k, won: null, score: null, players }));
  return { source: 'table', ext_id: null, map: null, duration: null, played_at: null, teams };
}

// ═══════════════ Détection ═══════════════
/** Lit un fichier (ou un texte collé) et renvoie la partie au format commun. */
export async function parseMatch(input, { game, lib } = {}) {
  let text = null;
  if (input instanceof Blob) {
    if (/\.rofl$/i.test(input.name || '')) return parseRofl(await input.arrayBuffer());
    text = await input.text();
  } else text = String(input || '');
  text = text.replace(/^﻿/, '').trim();
  if (!text) throw new ImportError('empty');
  if (text[0] !== '{' && text[0] !== '[') return parseTable(text);
  let o;
  try { o = JSON.parse(text); } catch { throw new ImportError('json'); }
  if (Array.isArray(o) && o[0]?.CHAMPIONS_KILLED !== undefined) return lolFromStatsJson(o, { source: 'lol_rofl' });
  if (o?.info?.participants) return lolMatchV5(o);
  if (Array.isArray(o?.participants) && Array.isArray(o?.participantIdentities)) return lolLcuHistory(o, lib);
  if (Array.isArray(o?.teams) && o.teams[0]?.players?.[0]?.stats?.CHAMPIONS_KILLED !== undefined) return lolEog(o, lib);
  if (typeof o?.statsJson === 'string') return lolFromStatsJson(JSON.parse(o.statsJson), { source: 'lol_rofl', duration: Math.round((o.gameLength || 0) / 1000) || null });
  const v = valorant(o, lib); if (v) return v;
  const fc = faceit(o); if (fc) return fc;
  const r = Array.isArray(o?.rounds) ? r6(o) : null; if (r) return r;
  const rl = rocketLeague(o); if (rl) return rl;
  throw new ImportError(game?.slug ? `unknown:${game.slug}` : 'unknown');
}


/** Détails enregistrés avec la partie : manches, objectifs, et qui a pris la première tourelle (LoL). */
export function matchDetails(parsed, ours) {
  const us = parsed.teams[ours], them = parsed.teams.filter((_, i) => i !== ours);
  const d = { rounds: parsed.rounds || null, objectives: us?.objectives || null };
  if (us?.objectives?.first_tower === true) d.first_tower = 'us';
  else if (them.some(x => x.objectives?.first_tower === true)) d.first_tower = 'them';
  return d;
}

/** Quels formats proposer pour un jeu (aide affichée dans la fenêtre d'import). */
export const IMPORT_HELP = {
  'league-of-legends': ['lol_lcu', 'lol_rofl', 'lol_api', 'table'],
  valorant: ['valorant', 'table'],
  'rainbow-six-siege': ['r6_dissect', 'table'],
  'rocket-league': ['rl_ballchasing', 'rl_rrrocket', 'table'],
  'counter-strike-2': ['cs_faceit', 'table'], 'overwatch-2': ['table'], 'apex-legends': ['table'],
};
export const IMPORT_LINKS = {
  r6_dissect: 'https://github.com/redraskal/r6-dissect',
  cs_faceit: 'https://docs.faceit.com/docs/data-api/data#tag/Matches/operation/getMatchStats',
  lol_lcu: 'https://github.com/BlossomiShymae/Needlework.Net/releases',
  rl_ballchasing: 'https://ballchasing.com',
  rl_rrrocket: 'https://github.com/nickbabcock/rrrocket',
  valorant: 'https://docs.henrikdev.xyz',
  lol_api: 'https://developer.riotgames.com/apis#match-v5',
};
