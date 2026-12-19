// ─────────────────────────────────────────────────────────────────
// État de l'application : session, profil, structures, structure active.
// Les droits affichés ici ne servent qu'à l'interface : la base les
// revérifie à chaque requête (RLS + RPC).
// ─────────────────────────────────────────────────────────────────
import { sb, q, rpc } from './api.js';
import { setHourFormat } from './i18n.js';

export const state = {
  session: null,
  profile: null,
  orgs: [],          // structures de l'utilisateur
  ctx: null,         // contexte de la structure active (org_context)
  directory: null,   // annuaire (cache par structure)
  categories: null,  // catégories d'événements (cache)
  prefs: {},         // réglages personnels (notifications, affichage)
  staff: false,      // membre de l'équipe support de la plateforme
  counts: { unread: 0, pending: 0 },
};

// Réglages personnels par défaut
export const DEFAULT_PREFS = { notify: { event: true, ticket: true, idea: true, scrim: true }, discord_mentions: true, hour_format: 'auto', reduce_motion: false, compact: false };
export const pref = (path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), state.prefs) ?? path.split('.').reduce((o, k) => o?.[k], DEFAULT_PREFS);

/** Applique les préférences d'affichage (format horaire, animations réduites, densité). */
export function applyPrefs() {
  setHourFormat(pref('hour_format'));
  document.documentElement.dataset.motion = pref('reduce_motion') ? 'reduce' : '';
  document.documentElement.dataset.density = pref('compact') ? 'compact' : '';
}

export async function savePrefs(patch) {
  const next = { ...state.prefs, ...patch };
  await q(sb.from('user_settings').upsert({ user_id: state.session.user.id, prefs: next }, { onConflict: 'user_id' }));
  state.prefs = next;
  applyPrefs();
}

export async function loadSession() {
  const { data } = await sb.auth.getSession();
  state.session = data.session;
  return state.session;
}

export async function loadProfile() {
  if (!state.session) { state.profile = null; return null; }
  const [profile, settings, staff] = await Promise.all([
    q(sb.from('profiles').select('*').eq('id', state.session.user.id).maybeSingle()),
    q(sb.from('user_settings').select('prefs').eq('user_id', state.session.user.id).maybeSingle()).catch(() => null),
    rpc('is_platform_staff').catch(() => false),
  ]);
  state.profile = profile;
  state.prefs = settings?.prefs || {};
  state.staff = staff === true;
  applyPrefs();
  return state.profile;
}

export async function loadOrgs() {
  state.orgs = state.session ? await rpc('my_organizations') : [];
  return state.orgs;
}

export async function loadOrg(slug, { force = false } = {}) {
  const org = state.orgs.find(o => o.slug === slug);
  if (!org) return null;
  if (!force && state.ctx?.org?.id === org.id) return state.ctx;
  state.ctx = await rpc('org_context', { p_org: org.id });
  state.directory = null;
  state.categories = null;
  applyAccent(state.ctx.org.accent_color);
  return state.ctx;
}

export async function directory({ force = false } = {}) {
  if (!state.ctx) return [];
  if (!state.directory || force) state.directory = await rpc('org_directory', { p_org: state.ctx.org.id });
  return state.directory;
}

export async function categories({ force = false } = {}) {
  if (!state.ctx) return [];
  if (!state.categories || force) {
    state.categories = await q(sb.from('event_categories').select('*').eq('org_id', state.ctx.org.id).order('sort'));
  }
  return state.categories;
}

export const person = id => state.directory?.find(p => p.user_id === id) || null;
export const teamById = id => state.ctx?.teams.find(t => t.id === id) || null;
export const activeTeams = () => (state.ctx?.teams || []).filter(t => !t.archived);
export const myTeams = () => activeTeams().filter(t => t.my_role);
export const uid = () => state.session?.user?.id || null;

// ── Droits (affichage uniquement) ─────────────────────────────────
export function can(perm, teamId = null) {
  const c = state.ctx;
  if (!c) return false;
  if (c.perms.includes(perm)) return true;
  if (teamId) return !!c.teams.find(t => t.id === teamId)?.perms.includes(perm);
  return false;
}
// Droit sur au moins une équipe
export const canAny = perm => can(perm) || (state.ctx?.teams || []).some(t => t.perms.includes(perm));
// Équipes sur lesquelles on a un droit donné
export const teamsWith = perm => activeTeams().filter(t => can(perm, t.id));

// ── Paywall ───────────────────────────────────────────────────────
// Tant que paywall_enabled = false (réglage en base), tout est inclus.
export function feature(key) {
  const c = state.ctx;
  if (!c || !c.paywall_enabled) return true;
  return c.plan?.features?.[key] === true;
}
export function limit(key) {
  const c = state.ctx;
  if (!c || !c.paywall_enabled) return null;
  const v = c.plan?.limits?.[key];
  return v === undefined ? null : v;
}
export function atLimit(key, usageKey) {
  const max = limit(key);
  return max !== null && (state.ctx?.usage?.[usageKey] ?? 0) >= max;
}

// Couleur d'accent de la structure → variables CSS
export function applyAccent(hex) {
  const c = /^#[0-9a-f]{6}$/i.test(hex || '') ? hex : '#FF6B1A';
  const r = parseInt(c.slice(1, 3), 16), g = parseInt(c.slice(3, 5), 16), b = parseInt(c.slice(5, 7), 16);
  // Texte lisible sur l'accent : on garde celui (blanc ou encre) qui contraste le plus
  const lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const L = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const vsWhite = 1.05 / (L + 0.05), vsInk = (L + 0.05) / (0.0068 + 0.05);
  const root = document.documentElement.style;
  root.setProperty('--accent', c);
  root.setProperty('--accent-rgb', `${r} ${g} ${b}`);
  root.setProperty('--on-accent', vsWhite >= vsInk ? '#FFFFFF' : '#0D1020');
}

export function resetOrg() {
  state.ctx = null; state.directory = null; state.categories = null;
  applyAccent('#FF6B1A');
}
