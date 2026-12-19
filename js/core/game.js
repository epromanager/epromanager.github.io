// ─────────────────────────────────────────────────────────────────
// Spécialisation par jeu : personnages, rôles, libellés, liens de profil.
// Le catalogue vient de la table games (voir tools/games.py).
// ─────────────────────────────────────────────────────────────────
import { rpc } from './api.js';
import { t } from './i18n.js';
import { esc, safeColor } from './ui.js';

const cache = new Map();

/** Identifiant stable d'un personnage, calculé comme dans tools/games.py. */
export const charSlug = name => String(name).toLowerCase().replace(/&/g, 'and').replace(/ø/g, 'o')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const withTimeout = (p, ms = 6000) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
const getJson = url => withTimeout(fetch(url, { credentials: 'omit' })).then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); });

// Bibliothèques d'images par jeu, comme sur la plateforme Kensei :
//  - LoL : Data Dragon (Riot) · Valorant : valorant-api.com · Overwatch 2 : OverFast API
//    → portraits officiels, et nouveaux personnages ajoutés automatiquement dès leur sortie.
//  - Rainbow Six Siege : icônes d'opérateurs hébergées avec le site (paquet r6operators, licence MIT).
//  - Apex Legends : portraits carrés du wiki communautaire Apex Legends (apexlegends.wiki.gg).
//  - CS2, Rocket League : pas de personnages.
// En cas d'échec réseau, le catalogue de la base (tools/games.py) prend le relais, sans images.
const ASSETS = new URL('../../assets/games/', import.meta.url).href;
const LIVE = {
  'league-of-legends': async () => {
    const [v] = await getJson('https://ddragon.leagueoflegends.com/api/versions.json');
    const json = await getJson(`https://ddragon.leagueoflegends.com/cdn/${v}/data/en_US/champion.json`);
    return Object.values(json.data).map(c => ({ id: charSlug(c.name), name: c.name, key: c.key, img: `https://ddragon.leagueoflegends.com/cdn/${v}/img/champion/${c.image.full}` }));
  },
  valorant: async () => {
    const json = await getJson('https://valorant-api.com/v1/agents?isPlayableCharacter=true');
    return (json.data || []).map(a => ({ id: charSlug(a.displayName), name: a.displayName, uuid: a.uuid, img: a.displayIcon, role: a.role?.displayName?.toLowerCase() }));
  },
  'overwatch-2': async () => {
    const json = await getJson('https://overfast-api.tekrop.fr/heroes');
    return (Array.isArray(json) ? json : []).map(h => ({ id: charSlug(h.name), name: h.name, img: h.portrait, role: h.role }));
  },
};
// Icônes livrées avec le site (pas d'appel réseau)
const STATIC_IMG = {
  'rainbow-six-siege': { ids: new Set('ace alibi amaru aruni ash azami bandit blackbeard blitz brava buck capitao castle caveira clash deimos denari doc dokkaebi echo ela fenrir finka flores frost fuze glaz goyo gridlock grim hibana iana iq jackal jager kaid kali kapkan lesion lion maestro maverick melusi mira montagne mozzie mute nokk nomad oryx osa pulse ram rauora rook sens sentry skopos sledge smoke solis striker tachanka thatcher thermite thorn thunderbird tubarao twitch valkyrie vigil wamai warden ying zero zofia'.split(' ')),
    img: id => `${ASSETS}r6/${id}.svg`, cls: 'is-icon' },
};
// Portraits chargés à partir du nom du personnage
const NAMED_IMG = {
  'apex-legends': name => `https://apexlegends.wiki.gg/images/thumb/Portrait_${encodeURIComponent(name.replace(/ /g, '_'))}_square.png/120px-Portrait_${encodeURIComponent(name.replace(/ /g, '_'))}_square.png`,
};
const COMPETITIVE_OW = new Set(['control', 'escort', 'hybrid', 'push', 'flashpoint', 'clash']);
const LIVE_MAPS = {
  valorant: async () => {
    const json = await getJson('https://valorant-api.com/v1/maps');
    return (json.data || []).filter(m => m.tacticalDescription && /sites?/i.test(m.tacticalDescription))
      .map(m => ({ name: m.displayName, img: m.listViewIcon || m.splash }));
  },
  'overwatch-2': async () => {
    const json = await getJson('https://overfast-api.tekrop.fr/maps');
    return (Array.isArray(json) ? json : []).filter(m => (m.gamemodes || []).some(g => COMPETITIVE_OW.has(g)))
      .map(m => ({ name: m.name, img: m.screenshot }));
  },
};

/** Personnages et rôles d'un jeu (chargés une fois par session) : { list, roles, byId }. */
export async function characters(game) {
  if (!game?.id) return { list: [], roles: [], byId: {} };
  if (!cache.has(game.id)) {
    cache.set(game.id, (async () => {
      const res = await rpc('game_characters', { p_game: game.id });
      const base = res?.characters || [];
      const roles = res?.roles || [];
      let list = base.map(c => ({ ...c }));
      if (LIVE[game.slug]) {
        try {
          const live = await LIVE[game.slug]();
          const byId = Object.fromEntries(list.map(c => [c.id, c]));
          for (const c of live) {
            if (byId[c.id]) Object.assign(byId[c.id], { img: c.img, key: c.key, uuid: c.uuid });
            else list.push({ id: c.id, name: c.name, role: roles.some(r => r.key === c.role) ? c.role : null, img: c.img, key: c.key, uuid: c.uuid });
          }
        } catch { /* hors ligne : catalogue local */ }
      }
      const named = NAMED_IMG[game.slug];
      if (named) list.forEach(c => { if (!c.img) c.img = named(c.name); });
      const st = STATIC_IMG[game.slug];
      if (st) list.forEach(c => { if (!c.img && st.ids.has(c.id)) { c.img = st.img(c.id); c.icon = true; } });
      list.sort((a, b) => a.name.localeCompare(b.name));
      list.forEach(c => { c.roles = c.role ? [c.role] : []; });
      return { list, roles, byId: Object.fromEntries(list.map(c => [c.id, c])) };
    })().catch(err => { cache.delete(game.id); throw err; }));
  }
  return cache.get(game.id);
}

/** Maps du jeu, avec visuel quand une source officielle existe : [{ name, img }]. */
const mapCache = new Map();
export async function gameMaps(game) {
  if (!game) return [];
  if (!mapCache.has(game.slug)) {
    mapCache.set(game.slug, (async () => {
      const base = (game.maps || []).map(name => ({ name, img: null }));
      if (!LIVE_MAPS[game.slug]) return base;
      try {
        const live = await LIVE_MAPS[game.slug]();
        const key = n => charSlug(String(n).replace(/[’']/g, ''));
        const byName = Object.fromEntries(live.map(m => [key(m.name), m]));
        const out = base.map(m => ({ ...m, img: byName[key(m.name)]?.img || null }));
        live.forEach(m => { if (!out.some(x => key(x.name) === key(m.name))) out.push(m); });
        return out.sort((a, b) => a.name.localeCompare(b.name));
      } catch { return base; }
    })());
  }
  return mapCache.get(game.slug);
}

const cfg = game => game?.config || {};
export const compConfig = game => ({ alts: 0, bans: [], notes: ['gameplan', 'notes'], ...(cfg(game).comp || {}) });
export const charKind = game => cfg(game).character_label || null;            // champion, agent, hero, operator, legend
export const charWord = (game, n = 1) => t(`game.char.${charKind(game) || 'character'}`, { n });
export const poolsLabel = game => t(`game.pools.${charKind(game) || 'character'}`);
export const accountLabel = game => cfg(game).account_label || t('profile.game_id');
export const accountPlaceholder = game => cfg(game).account_placeholder || '';
export const matchSides = game => cfg(game).match_sides || [];
export const isBattleRoyale = game => !!cfg(game).placement;
export const sideLabel = key => t(`game.side.${key}`);
export const noteLabel = key => t(`game.note.${key}`);

/** Lien de profil public (tracker) à partir de l'identifiant du joueur, si le jeu en a un. */
export function profileUrl(game, id, own) {
  if (own && /^https:\/\//i.test(own)) return own;
  const tpl = cfg(game).profile_url;
  if (!tpl || !id) return null;
  return tpl.replace('{id}', encodeURIComponent(id.trim()));
}

const roleOf = (roles, key) => roles.find(r => r.key === key) || null;
export const roleColor = (roles, key) => safeColor(roleOf(roles, key)?.color, '#6E7596');
export const roleLabel = (roles, key) => roleOf(roles, key)?.label || key || '';

/** Portrait rond (image officielle si disponible, sinon initiales sur la couleur du rôle). */
export function portrait(c, roles, size = 38, extra = '') {
  if (!c) return `<span class="por por--empty" style="--s:${size}px" ${extra}></span>`;
  if (c.img) return `<img class="por" src="${esc(c.img)}" alt="" loading="lazy" draggable="false" style="--s:${size}px" ${extra}>`;
  return `<span class="por por--txt" style="--s:${size}px;--c:${roleColor(roles, c.role)}" ${extra}>${esc(initialsOf(c.name))}</span>`;
}
const initialsOf = name => { const w = name.replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/); return (w.length > 1 ? w[0][0] + w[1][0] : name.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2)).toUpperCase(); };

/** Vignette d'un personnage : initiales sur la couleur de son rôle (pas d'images tierces). */
export function charTile(c, roles, { size = 40, title = true, extra = '' } = {}) {
  if (!c) return `<span class="char char--empty" style="--s:${size}px" aria-hidden="true"></span>`;
  if (c.img) return `<img class="char char--img" src="${esc(c.img)}" alt="${title ? esc(c.name) : ''}"${title ? ` title="${esc(c.name)}"` : ''} loading="lazy" draggable="false" style="--s:${size}px" ${extra}>`;
  const words = c.name.replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/);
  const ini = (words.length > 1 ? words[0][0] + words[1][0] : c.name.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2)).toUpperCase();
  return `<span class="char" style="--s:${size}px;--c:${roleColor(roles, c.role)}"${title ? ` title="${esc(c.name)}"` : ''} ${extra}>${esc(ini)}</span>`;
}

/** Pastille de rang (texte), avec une teinte qui monte avec le rang. */
export function rankPill(game, rank) {
  if (!rank) return '';
  const ranks = game?.ranks || [];
  const i = ranks.indexOf(rank);
  const pct = i < 0 || ranks.length < 2 ? 0.5 : i / (ranks.length - 1);
  return `<span class="rank" style="--p:${pct.toFixed(2)}">${esc(rank)}</span>`;
}

/** Compte de jeu d'un membre : { id, rank, url } (profil.game_accounts[slug]). */
export function accountOf(person, game) {
  const a = person?.game_accounts?.[game?.slug];
  if (!a) return null;
  return typeof a === 'string' ? { id: a } : a;
}

// ── Recherche de scrims : niveaux par jeu (l'indice est enregistré) et serveurs ──
const RANKS = {
  'league-of-legends': { fr: ['Fer', 'Bronze', 'Argent', 'Or', 'Platine', 'Émeraude', 'Diamant', 'Maître', 'Grand Maître', 'Challenger'],
    en: ['Iron', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Emerald', 'Diamond', 'Master', 'Grandmaster', 'Challenger'] },
  valorant: { fr: ['Fer', 'Bronze', 'Argent', 'Or', 'Platine', 'Diamant', 'Ascendant', 'Immortel', 'Radiant'],
    en: ['Iron', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Ascendant', 'Immortal', 'Radiant'] },
  'counter-strike-2': { fr: ['FACEIT 1-3', 'FACEIT 4-5', 'FACEIT 6-7', 'FACEIT 8', 'FACEIT 9', 'FACEIT 10', 'FPL / Pro'], en: null },
  'rainbow-six-siege': { fr: ['Cuivre', 'Bronze', 'Argent', 'Or', 'Platine', 'Émeraude', 'Diamant', 'Champion'],
    en: ['Copper', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Emerald', 'Diamond', 'Champion'] },
  'overwatch-2': { fr: ['Bronze', 'Argent', 'Or', 'Platine', 'Diamant', 'Maître', 'Grand Maître', 'Champion', 'Top 500'],
    en: ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Master', 'Grandmaster', 'Champion', 'Top 500'] },
  'rocket-league': { fr: ['Bronze', 'Argent', 'Or', 'Platine', 'Diamant', 'Champion', 'Grand Champion', 'Supersonic Legend'],
    en: ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Champion', 'Grand Champion', 'Supersonic Legend'] },
};
/** Liste des niveaux du jeu pour la recherche de scrims (vide : jeu non pris en charge, ex. Apex). */
export function scrimRanks(game) {
  const r = RANKS[game?.slug];
  if (!r) return [];
  return (document.documentElement.lang?.startsWith('fr') ? r.fr : r.en || r.fr) || r.fr;
}
export const SCRIM_REGIONS = ['euw', 'eune', 'na', 'br', 'lan', 'las', 'kr', 'jp', 'oce', 'tr', 'me'];
/** Formats proposés par défaut selon le jeu. */
export const SCRIM_FORMATS = {
  'league-of-legends': ['1 game', '2 games', '3 games', 'Bo3', '3 games fearless', '5 games'],
  valorant: ['1 map', '2 maps', 'Bo3', '24 rounds'],
  'counter-strike-2': ['1 map', '2 maps', 'Bo3', 'MR12'],
  'rainbow-six-siege': ['1 map', '2 maps', 'Bo3', '12 rounds'],
  'overwatch-2': ['1 heure', '2 heures', 'Bo5', 'FT3'],
  'rocket-league': ['Bo5', 'Bo7', '1 heure'],
};
