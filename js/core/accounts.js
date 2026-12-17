// Comptes de jeu : région / plateforme, liens de profil (OP.GG, tracker…), multi-recherche,
// rang synchronisé et dernières parties (fonction serveur account-sync, comme sur Kensei).
import { sb, q } from './api.js';
import { t } from './i18n.js';
import { esc, safeUrl } from './ui.js';

export const REGIONS = [
  ['euw', 'EUW'], ['eune', 'EUNE'], ['na', 'NA'], ['kr', 'KR'], ['br', 'BR'], ['lan', 'LAN'], ['las', 'LAS'],
  ['oce', 'OCE'], ['tr', 'TR'], ['ru', 'RU'], ['jp', 'JP'], ['me', 'ME'], ['sea', 'SEA'], ['tw', 'TW'], ['vn', 'VN'],
];
const PLATFORMS = {
  'apex-legends': [['pc', 'PC'], ['playstation', 'PlayStation'], ['xbox', 'Xbox'], ['switch', 'Switch']],
  'rocket-league': [['epic', 'Epic'], ['steam', 'Steam'], ['psn', 'PlayStation'], ['xbl', 'Xbox'], ['switch', 'Switch']],
  'overwatch-2': [['pc', 'PC'], ['console', 'Console']],
};
const enc = encodeURIComponent;
const riotParts = id => { const m = String(id || '').trim().match(/^(.{1,32})#([^#\s]{2,6})$/); return m ? { name: m[1].trim(), tag: m[2] } : null; };

/** Ce que chaque jeu sait faire : synchro automatique, région, plateforme, liens. */
export const GAME_ACCOUNTS = {
  'league-of-legends': {
    sync: 'riot', region: true, site: 'OP.GG',
    url: a => { const r = riotParts(a.id); return r ? `https://op.gg/lol/summoners/${enc(a.region || 'euw')}/${enc(r.name)}-${enc(r.tag)}` : null; },
    multi: list => list.length ? { site: 'Multi OP.GG', url: `https://op.gg/lol/multisearch/${enc((list[0].region || 'euw').toUpperCase())}?summoners=${enc(list.map(a => a.id).join(','))}` } : null,
  },
  valorant: {
    sync: 'henrik', region: true, site: 'tracker.gg',
    url: a => riotParts(a.id) ? `https://tracker.gg/valorant/profile/riot/${enc(a.id.trim())}/overview` : null,
  },
  'counter-strike-2': { sync: 'faceit', site: 'FACEIT', url: a => `https://www.faceit.com/en/players/${enc(a.id.trim())}` },
  'overwatch-2': { sync: 'overfast', platform: true, site: 'Overbuff', url: a => `https://www.overbuff.com/players/${enc(a.id.trim().replace('#', '-'))}` },
  'rainbow-six-siege': { site: 'R6 Tracker', url: a => `https://r6.tracker.network/r6siege/profile/ubi/${enc(a.id.trim())}/overview` },
  'apex-legends': { sync: 'apexstatus', platform: true, site: 'Apex Legends Status', url: a => `https://apexlegendsstatus.com/profile/${enc(({ pc: 'PC', playstation: 'PS4', xbox: 'X1', switch: 'SWITCH' })[a.platform || 'pc'])}/${enc(a.id.trim())}` },
  'rocket-league': { platform: true, site: 'RL Tracker', url: a => `https://rocketleague.tracker.network/rocket-league/profile/${enc(a.platform || 'epic')}/${enc(a.id.trim())}/overview` },
};
export const accountSpec = game => GAME_ACCOUNTS[game?.slug] || {};
export const platformsOf = game => (accountSpec(game).platform ? PLATFORMS[game.slug] || [] : []);

/** Lien vers le profil public (lien personnalisé du joueur en priorité). */
export function accountUrl(game, acc) {
  if (!acc?.id && !acc?.url) return null;
  if (acc.url && /^https:\/\//i.test(acc.url)) return safeUrl(acc.url);
  const u = accountSpec(game).url?.(acc);
  return u ? safeUrl(u) : null;
}
export const multiLink = (game, accs) => accountSpec(game).multi?.(accs.filter(a => a?.id)) || null;

// ── Rangs ───────────────────────────────────────────────────────
const LOL_APEX = ['master', 'grandmaster', 'challenger', 'unranked'];
const ROMAN = ['', 'I', 'II', 'III', 'IV'];
const VALO_BASE = { iron: 3, bronze: 6, silver: 9, gold: 12, platinum: 15, diamond: 18, ascendant: 21, immortal: 24, radiant: 27 };
const cap = s => String(s || '').replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

export function rankText(game, rank) {
  if (!rank?.tier) return '';
  if (rank.tier === 'unranked') return t('accounts.unranked');
  if (rank.label) return `${rank.label}${rank.points != null ? ` · ${rank.points} elo` : ''}`;
  const slug = game?.slug;
  let div = '';
  if (rank.division) div = slug === 'league-of-legends' ? (LOL_APEX.includes(rank.tier) ? '' : ` ${ROMAN[rank.division] || rank.division}`) : ` ${rank.division}`;
  const pts = rank.points != null ? ` · ${rank.points} ${slug === 'league-of-legends' ? 'LP' : slug === 'valorant' ? 'RR' : 'RP'}` : '';
  return `${cap(rank.tier)}${div}${pts}`;
}
export function rankIcon(game, rank, size = 22) {
  if (!rank?.tier || rank.tier === 'unranked') return '';
  let src = rank.icon || '';
  if (!src && game?.slug === 'league-of-legends') src = `https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests/${rank.tier}.svg`;
  if (!src && game?.slug === 'valorant') {
    const n = (VALO_BASE[rank.tier] ?? 0) + (rank.tier === 'radiant' ? 0 : (rank.division || 1) - 1);
    src = `https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/${n}/smallicon.png`;
  }
  if (!src && game?.slug === 'counter-strike-2' && /^level-\d+$/.test(rank.tier)) {
    const lv = Number(rank.tier.slice(6));
    return `<span class="faceit-lv faceit-lv--${lv >= 8 ? 'hi' : lv >= 4 ? 'mid' : 'lo'}" style="--s:${size}px" aria-hidden="true">${lv}</span>`;
  }
  return src && /^https:\/\//.test(src) ? `<img class="rank-ic" src="${esc(src)}" alt="" width="${size}" height="${size}" loading="lazy">` : '';
}
export function winLoss(rank) {
  if (!rank || (!rank.wins && !rank.losses)) return '';
  const total = rank.wins + rank.losses;
  return t('accounts.winloss', { w: rank.wins, l: rank.losses, pct: Math.round((rank.wins / total) * 100) });
}

// ── Dernières parties ───────────────────────────────────────────
function ago(ts) {
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 60) return t('accounts.ago_min', { n: Math.max(1, m) });
  const h = Math.round(m / 60);
  return h < 48 ? t('accounts.ago_h', { n: h }) : t('accounts.ago_d', { n: Math.round(h / 24) });
}
const findChar = (lib, name) => {
  if (!lib || !name) return null;
  const k = String(name).toLowerCase().replace(/[^a-z0-9]/g, '');
  return lib.byId[name] || lib.list.find(c => c.id.replace(/-/g, '') === k || c.name.toLowerCase().replace(/[^a-z0-9]/g, '') === k) || null;
};
export function recentHtml(stats, lib, size = 28) {
  const list = stats?.recent || [];
  if (!list.length) return '';
  return `<span class="recent">${list.map(g => {
    const c = findChar(lib, g.char);
    const res = g.remake ? 'remake' : g.win ? 'win' : 'loss';
    const label = [t(`accounts.${res}`), c?.name || g.char, `${g.k ?? '?'}/${g.d ?? '?'}/${g.a ?? '?'}`, g.score, g.map, g.ts ? ago(g.ts) : ''].filter(Boolean).join(' · ');
    return `<span class="recent__g recent__g--${res}" style="--s:${size}px" title="${esc(label)}">${c?.img ? `<img src="${esc(c.img)}" alt="" loading="lazy">` : esc(String(g.char || g.map || '?').slice(0, 2))}</span>`;
  }).join('')}</span>`;
}

// ── Données ─────────────────────────────────────────────────────
export async function fetchStats(userIds, game) {
  if (!userIds.length) return {};
  const rows = await q(sb.from('account_stats').select('*').eq('game_id', game.id).in('user_id', userIds));
  return Object.fromEntries(rows.map(r => [r.user_id, r]));
}
export const STALE_MS = 10 * 60 * 1000;
export const isStale = s => !s || Date.now() - new Date(s.fetched_at).getTime() > STALE_MS;

/** Demande au serveur d'actualiser rangs et parties. Ne lève jamais : la synchro est un bonus. */
export async function syncStats(userIds, game, force = false) {
  if (!userIds.length || !accountSpec(game).sync) return { configured: false, results: [] };
  try {
    const { data, error } = await sb.functions.invoke('account-sync', { body: { game_id: game.id, user_ids: userIds.slice(0, 12), force } });
    if (error) return { configured: null, results: [], error: error.message };
    return data || { configured: null, results: [] };
  } catch (e) { return { configured: null, results: [], error: e?.message }; }
}
export const syncStatusText = s => (['not_found', 'bad_key', 'rate_limited', 'private', 'error'].includes(s) ? t(`accounts.status.${s}`) : '');
