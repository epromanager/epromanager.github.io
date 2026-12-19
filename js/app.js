// ─────────────────────────────────────────────────────────────────
// E-Team Manager — point d'entrée de l'application (/app/)
//
// Deux espaces par structure, comme sur une plateforme d'équipe :
//   #/o/<structure>/t/<équipe>/<section>[/…]   espace privé d'une équipe
//   #/o/<structure>/admin/<section>[/…]        administration de la structure
// Un joueur n'a que l'espace de ses équipes. L'administration n'apparaît que
// pour les rôles de structure qui ont des droits (propriétaire, admin, staff).
// ─────────────────────────────────────────────────────────────────
import { ARRIVAL } from './core/boot.js';
import { sb, isConfigured } from './core/api.js';
import { initI18n, t, onLocaleChange, getLanguages, getLocale, setLocale } from './core/i18n.js';
import { state, loadSession, loadProfile, loadOrgs, loadOrg, resetOrg, can, canAny, activeTeams, feature, teamById } from './core/store.js';
import { bindTopbar, refreshCounts } from './core/topbar.js';
import { esc, icon, avatar, orgMark, teamMark, toast, toastError, openModal, closeModal, busy, $, $$ } from './core/ui.js';
import { needsMfa } from './core/mfa.js';
import { poolsLabel, scrimRanks } from './core/game.js';
import { watchRich } from './core/rich.js';
import { legalHref } from './core/legal.js';
import { announcePending } from './core/announce.js';
import { maybeWelcome, maybeTour } from './core/tour.js';

// ── Pages hors structure ──────────────────────────────────────────
const SOLO = {
  login: () => import('./views/auth.js'), signup: () => import('./views/auth.js'),
  forgot: () => import('./views/auth.js'), reset: () => import('./views/auth.js'), mfa: () => import('./views/auth.js'),
  invite: () => import('./views/invite.js'), new: () => import('./views/onboarding.js'),
  account: () => import('./views/account.js'),
  support: () => import('./views/support.js'),
};
// Pages hors structure affichées dans la coquille « compte & support »
const ACCOUNT_AREA = new Set(['account', 'support']);
const PUBLIC = new Set(['login', 'signup', 'forgot', 'reset', 'invite']);

// ── Espace d'équipe ───────────────────────────────────────────────
// group : team (haut du menu) · manage (« Équipe ») · work (« Espace de travail »)
// Jeux sans compositions à préparer (pas de personnages à choisir avant le match)
const NO_COMPOSITIONS = new Set(['counter-strike-2', 'rocket-league']);
const TEAM_SECTIONS = [
  { key: 'home',         icon: 'home',     group: 'team', tab: true, load: () => import('./views/team-home.js') },
  { key: 'planning',     icon: 'calendar', group: 'team', tab: true, load: () => import('./views/planning.js') },
  { key: 'availability', icon: 'clock',    group: 'team', tab: true, load: () => import('./views/availability.js') },
  { key: 'compositions', icon: 'layers',   group: 'team', tab: true, need: team => !NO_COMPOSITIONS.has(team.game.slug), load: () => import('./views/compositions.js') },
  { key: 'pools',        icon: 'star',     group: 'team', need: team => team.game.has_characters, load: () => import('./views/pools.js') },
  { key: 'stats',        icon: 'chart',    group: 'team', load: () => import('./views/team-stats.js') },
  { key: 'coaching',     icon: 'target',   group: 'team', load: () => import('./views/coaching.js') },
  { key: 'scrims',       icon: 'swords',   group: 'find', need: team => scrimRanks(team.game).length > 0, load: () => import('./views/finder.js') },
  { key: 'roster',       icon: 'users',    group: 'manage', load: () => import('./views/roster.js') },
  { key: 'manage',       icon: 'settings', group: 'manage', need: team => can('roster.manage', team.id), load: () => import('./views/team-manage.js') },
  { key: 'tasks',        icon: 'check',    group: 'work', load: () => import('./views/tasks.js') },
  { key: 'docs',         icon: 'doc',      group: 'work', load: () => import('./views/docs.js') },
];

// ── Administration ───────────────────────────────────────────────
const ADMIN_GROUPS = ['home', 'people', 'org', 'work', 'config'];
const ADMIN_SECTIONS = [
  { key: 'overview',     icon: 'grid',     group: 'home',   tab: true, load: () => import('./views/admin-overview.js') },
  { key: 'teams',        icon: 'shield',   group: 'people', tab: true, need: () => can('teams.manage'), load: () => import('./views/teams.js') },
  { key: 'members',      icon: 'users',    group: 'people', tab: true, need: () => can('members.manage'), load: () => import('./views/members.js') },
  { key: 'invitations',  icon: 'link',     group: 'people', need: () => can('members.manage'), load: () => import('./views/invitations.js') },
  { key: 'roles',        icon: 'key',      group: 'people', need: () => can('roles.manage'), load: () => import('./views/roles.js') },
  { key: 'planning',     icon: 'calendar', group: 'org', tab: true, load: () => import('./views/planning.js') },
  { key: 'availability', icon: 'clock',    group: 'org',    need: () => canAny('availability.view'), load: () => import('./views/availability.js') },
  { key: 'events',       icon: 'list',     group: 'org',    need: () => canAny('events.manage'), load: () => import('./views/admin-events.js') },
  { key: 'stats',        icon: 'chart',    group: 'org',    load: () => import('./views/admin-stats.js') },
  { key: 'tasks',        icon: 'check',    group: 'work',   load: () => import('./views/tasks.js') },
  { key: 'docs',         icon: 'doc',      group: 'work',   load: () => import('./views/docs.js') },
  { key: 'settings',     icon: 'settings', group: 'config', need: () => can('org.manage'), load: () => import('./views/settings.js') },
  { key: 'integrations', icon: 'discord',  group: 'config', need: () => can('org.manage'), load: () => import('./views/integrations.js') },
  { key: 'activity',     icon: 'activity', group: 'config', need: () => can('activity.view'), load: () => import('./views/activity.js') },
  { key: 'plan',         icon: 'star',     group: 'config', need: () => can('org.manage') || can('billing.manage'), load: () => import('./views/plan.js') },
];

const root = document.getElementById('app');
let renderToken = 0;

// ── Routes ────────────────────────────────────────────────────────
function parseRoute() {
  const parts = location.hash.replace(/^#\/?/, '').split('?')[0].split('/').filter(Boolean).map(p => { try { return decodeURIComponent(p); } catch { return p; } });
  const query = new URLSearchParams(location.hash.split('?')[1] || '');
  if (parts[0] === 'o' && parts[1]) {
    if (parts[2] === 't' && parts[3]) return { slug: parts[1], area: 'team', teamId: parts[3], name: parts[4] || 'home', params: parts.slice(5), query };
    if (parts[2] === 'admin') return { slug: parts[1], area: 'admin', name: parts[3] || 'overview', params: parts.slice(4), query };
    return { slug: parts[1], area: null, name: '', params: [], query };
  }
  return { name: parts[0] || '', params: parts.slice(1), query };
}

export const go = hash => { if (location.hash !== hash) location.hash = hash; else route(); };
const enc = x => encodeURIComponent(x);
// (une vue encore en cours de rendu après un changement de page peut l'appeler sans structure active)
const base = () => (state.ctx ? `#/o/${enc(state.ctx.org.slug)}` : '#');
export const teamHref = (teamId, section = 'home', ...rest) => `${base()}/t/${enc(teamId)}/${[section, ...rest].map(enc).join('/')}`;
export const adminHref = (section = 'overview', ...rest) => `${base()}/admin/${[section, ...rest].map(enc).join('/')}`;
/**
 * Lien vers une page de la structure, dans l'espace courant :
 * depuis une équipe, « planning » mène au planning de cette équipe ;
 * depuis l'administration, au planning global.
 */
export function orgHref(page = 'home', ...rest) {
  if (page === 'team') return teamHref(rest[0], rest[1] || 'home', ...rest.slice(2));
  const r = state.route;
  if (r?.area === 'team' && TEAM_SECTIONS.some(s => s.key === page)) return teamHref(r.teamId, page, ...rest);
  if (page === 'home') return adminHref('overview');
  return adminHref(page, ...rest);
}
/** Espace courant : { area: 'team', teamId } ou { area: 'admin' }. */
export const space = () => ({ area: state.route?.area || null, teamId: state.route?.area === 'team' ? state.route.teamId : null });

const hasAdminArea = () => !!state.ctx?.admin_area;
const teamsForSwitch = () => activeTeams().filter(x => x.perms.includes('teams.view'));
const teamSectionOk = (s, team) => !s.need || s.need(team);
const adminSectionOk = s => hasAdminArea() && (!s.need || s.need());

function lastTeamKey() { return `etm_team_${state.ctx.org.id}`; }
// Équipe à ouvrir : la dernière consultée, sinon une des miennes, sinon la première
function pickTeam({ anyTeam = false } = {}) {
  const teams = teamsForSwitch();
  let last = null;
  try { last = localStorage.getItem(lastTeamKey()); } catch { /* ignore */ }
  const mine = teams.filter(x => x.my_role);
  return teams.find(x => x.id === last) || mine[0] || (anyTeam || !hasAdminArea() ? teams[0] : null) || null;
}
function defaultOrgHash() {
  // Le staff sans équipe à lui arrive sur l'administration ; les joueurs sur leur équipe
  const team = pickTeam();
  if (team) return teamHref(team.id, 'home');
  if (hasAdminArea()) return adminHref('overview');
  return null;
}

async function route() {
  const token = ++renderToken;
  const r = parseRoute();
  state.route = r;

  if (!isConfigured()) { root.innerHTML = setupNeeded(); root.querySelector('#setupRetry')?.addEventListener('click', () => location.reload()); return; }
  if (!state.session && !PUBLIC.has(r.name)) {
    sessionStorage.setItem('etm_after_login', location.hash);
    return go('#/login');
  }
  // A2F activée mais pas encore validée pour cette session : seul l'écran de code est accessible
  if (state.session && state.mfaPending && r.name !== 'mfa') return go('#/mfa');
  if (r.name === 'mfa' && (!state.session || !state.mfaPending)) return go(state.session ? defaultHash() : '#/login');
  if (state.session && ['login', 'signup', 'forgot'].includes(r.name)) return go(defaultHash());
  if (!r.slug && !r.name) return go(state.session ? defaultHash() : '#/login');

  // Ancienne adresse du profil
  if (r.name === 'me') { const qs = location.hash.split('?')[1]; return go(`#/account/${qs ? `connections?${qs}` : 'profile'}`); }

  // Pages hors structure (écran centré, coquille « compte & support », ou création de structure)
  if (!r.slug) {
    resetOrg();
    const mod = await (SOLO[r.name] || SOLO.login)();
    if (token !== renderToken) return;
    paintShell(root, (ACCOUNT_AREA.has(r.name) || r.name === 'new') && state.session ? shell(null, r) : '<main id="view" class="solo"></main>');
    bindShell(r);
    try {
      await mod.render($('#view'), { ...r, kind: r.name });
    } catch (e) {
      $('#view').innerHTML = `<div class="page"><p class="muted">${esc(t('errors.page_load'))}</p></div>`;
      toastError(e);
    }
    if (ACCOUNT_AREA.has(r.name)) document.title = `${t(`account_nav.${r.params[0] || (r.name === 'account' ? 'profile' : 'help')}`)} — E-Team Manager`;
    else document.title = `${t(`nav.${r.name}`, {}) === `nav.${r.name}` ? t(`auth.${r.name}.title`) : t(`nav.${r.name}`)} — E-Team Manager`;
    if (ACCOUNT_AREA.has(r.name) || r.name === 'new') announcePending();
    if (r.name === 'new') maybeWelcome();
    return;
  }

  // Pages d'une structure (le contexte est rechargé à chaque navigation : droits à jour)
  try {
    if (!state.orgs.length) await loadOrgs();
    let ctx = await loadOrg(r.slug, { force: true });
    if (!ctx) { await loadOrgs(); ctx = await loadOrg(r.slug, { force: true }); }
    if (!ctx) return go(defaultHash());
  } catch (e) { toastError(e); return; }
  if (token !== renderToken) return;
  try { localStorage.setItem('etm_last_org', r.slug); } catch { /* ignore */ }

  if (!r.area) {
    const target = defaultOrgHash();
    if (target) return go(target);
    paintShell(root, shell(state.ctx, r));
    bindShell(r);
    $('#view').innerHTML = `<div class="page">${noAccess()}</div>`;
    return;
  }

  let section;
  if (r.area === 'team') {
    const team = teamById(r.teamId);
    if (!team || !team.perms.includes('teams.view')) {
      toast(t('errors.team_access'), 'error');
      return go(defaultOrgHash() || '#/me');
    }
    section = TEAM_SECTIONS.find(s => s.key === r.name);
    if (!section || !teamSectionOk(section, team)) return go(teamHref(team.id, 'home'));
    try { localStorage.setItem(lastTeamKey(), team.id); } catch { /* ignore */ }
  } else {
    section = ADMIN_SECTIONS.find(s => s.key === r.name);
    if (!section || !adminSectionOk(section)) {
      if (hasAdminArea() && r.name !== 'overview') return go(adminHref('overview'));
      toast(t('errors.admin_access'), 'error');
      return go(defaultOrgHash() || '#/me');
    }
  }
  sessionStorage.setItem(`etm_last_${r.area}`, location.hash);

  paintShell(root, shell(state.ctx, r));
  bindShell(r);
  const mod = await section.load();
  if (token !== renderToken) return;
  const view = $('#view');
  try {
    await mod.render(view, r, r.area === 'team' ? { teamId: r.teamId } : { admin: true });
  } catch (e) {
    view.innerHTML = `<div class="page"><p class="muted">${esc(t('errors.page_load'))}</p></div>`;
    toastError(e);
  }
  const team = r.area === 'team' ? teamById(r.teamId) : null;
  document.title = `${sectionLabel(r.area, r.name, team)}${team ? ` · ${team.name}` : ''} — ${state.ctx.org.name}`;
  view.focus({ preventScroll: true });
  announcePending();
  maybeTour();
}

function defaultHash() {
  if (!state.orgs.length) return '#/new';
  let last = null;
  try { last = localStorage.getItem('etm_last_org'); } catch { /* ignore */ }
  const org = state.orgs.find(o => o.slug === last) || state.orgs[0];
  return `#/o/${enc(org.slug)}`;
}

const sectionLabel = (area, key, team) => key === 'pools' && team ? poolsLabel(team.game) : t(`nav.${area}.${key}`);

// ── Coquille ──────────────────────────────────────────────────────
/** Redessine le cadre de l'app en gardant la position de défilement du menu latéral
 *  (sinon chaque clic dans le bas du menu le faisait remonter tout en haut). */
function paintShell(root, html) {
  const nav = root.querySelector('.side__nav');
  const y = nav ? nav.scrollTop : 0;
  root.innerHTML = html;
  const next = root.querySelector('.side__nav');
  if (next && y) next.scrollTop = y;
}

function shell(ctx, r) {
  return `
    <a class="skip" href="#view">${esc(t('nav.skip'))}</a>
    <div class="shell">
      ${ctx ? sidebar(ctx, r) : ACCOUNT_AREA.has(r.name) ? accountSidebar(r) : `
        <aside class="side" id="side"><div class="side__brand">${brand()}</div>
          <div class="side__nav"><p class="side__hint">${esc(t(state.orgs.length ? 'nav.pick_org' : 'nav.no_org'))}</p>
            ${state.orgs.map(o => `<a class="nav-link" href="#/o/${enc(o.slug)}">${orgMark(o, 22)}<span>${esc(o.name)}</span></a>`).join('')}
            <a class="nav-link nav-link--muted" href="#/new">${icon('plus')}<span>${esc(t('nav.new'))}</span></a></div>
          ${sideFoot(null)}</aside>`}
      <div class="main">
        <header class="topbar">
          <button class="icon-btn topbar__menu" id="navToggle" aria-label="${esc(t('nav.menu'))}" aria-expanded="false">${icon('menu')}</button>
          <div class="topbar__ctx">${crumbs(ctx, r)}</div>
          <div class="topbar__right">${topbarRight()}</div>
        </header>
        <main id="view" tabindex="-1"></main>
      </div>
      ${ctx && r.area ? tabbar(r) : ''}
      <div class="side-back" id="sideBack"></div>
    </div>`;
}

const brand = () => `<a class="brand" href="#/"><svg class="brand__mark" viewBox="0 0 32 32" aria-hidden="true"><rect x="7.6" y="1.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/><rect x="13.6" y="1.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/><rect x="19.6" y="1.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/><rect x="7.6" y="7.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/><rect x="13.6" y="7.6" width="4.8" height="4.8" rx="1.2" fill="currentColor" fill-opacity=".2"/><rect x="19.6" y="7.6" width="4.8" height="4.8" rx="1.2" fill="currentColor" fill-opacity=".2"/><rect x="7.6" y="13.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/><rect x="13.6" y="13.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/><rect x="19.6" y="13.6" width="4.8" height="4.8" rx="1.2" fill="currentColor" fill-opacity=".2"/><rect x="7.6" y="19.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/><rect x="13.6" y="19.6" width="4.8" height="4.8" rx="1.2" fill="currentColor" fill-opacity=".2"/><rect x="19.6" y="19.6" width="4.8" height="4.8" rx="1.2" fill="currentColor" fill-opacity=".2"/><rect x="7.6" y="25.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/><rect x="13.6" y="25.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/><rect x="19.6" y="25.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/></svg><span>E-Team Manager</span></a>`;

function sidebar(ctx, r) {
  const teams = teamsForSwitch();
  const admin = hasAdminArea();
  const area = r.area || (teams.length ? 'team' : 'admin');
  const team = area === 'team' ? (teamById(r.teamId) || null) : null;

  // Bascule Équipes / Administration (seulement si les deux espaces existent)
  const lastTeam = sessionStorage.getItem('etm_last_team');
  const teamLink = lastTeam && lastTeam.startsWith(base() + '/t/') ? lastTeam : (pickTeam({ anyTeam: true }) ? teamHref(pickTeam({ anyTeam: true }).id) : '#/');
  const lastAdmin = sessionStorage.getItem('etm_last_admin');
  const adminLink = lastAdmin && lastAdmin.startsWith(base() + '/admin/') ? lastAdmin : adminHref('overview');
  const mode = teams.length && admin ? `
    <div class="mode" role="tablist" aria-label="${esc(t('nav.space'))}">
      <a role="tab" href="${esc(area === 'team' ? location.hash : teamLink)}" class="${area === 'team' ? 'active' : ''}" aria-selected="${area === 'team'}">${icon('users')}${esc(t('nav.mode_teams'))}</a>
      <a role="tab" href="${esc(area === 'admin' ? location.hash : adminLink)}" class="${area === 'admin' ? 'active' : ''}" aria-selected="${area === 'admin'}">${icon('shield')}${esc(t('nav.mode_admin'))}</a>
    </div>` : '';

  // Sélecteur d'équipe
  const switcher = area === 'team' && team ? `
    <div class="tswitch">
      <button class="tswitch__btn" id="teamBtn" aria-haspopup="listbox" aria-expanded="false" ${teams.length > 1 ? '' : 'disabled'} style="--g:${esc(team.game.color)}">
        ${teamMark(team, 34)}
        <span class="tswitch__txt"><small>${esc(team.game.name)}${teams.length > 1 ? ` · ${esc(t('nav.n_teams', { n: teams.length }))}` : ''}</small><strong>${esc(team.name)}</strong></span>
        ${teams.length > 1 ? icon('chevronDown') : ''}
      </button>
      <div class="tswitch__menu" id="teamMenu" role="listbox" hidden>
        ${(() => {
          const item = x => `<a class="tswitch__item${x.id === team.id ? ' active' : ''}" role="option" href="${teamHref(x.id, TEAM_SECTIONS.some(s => s.key === r.name && teamSectionOk(s, x)) ? r.name : 'home')}">
            ${teamMark(x, 26)}<span><strong>${esc(x.name)}</strong><small>${esc(x.game.name)}${x.my_role ? ` · ${esc(t(`team_roles.${x.my_role}`))}` : ''}</small></span></a>`;
          const mine = teams.filter(x => x.my_role), others = teams.filter(x => !x.my_role);
          return `${mine.length ? `<p class="tswitch__group">${esc(t('nav.my_teams'))}</p>${mine.map(item).join('')}` : ''}
            ${others.length ? `<p class="tswitch__group">${esc(t(mine.length ? 'nav.other_teams' : 'nav.all_teams'))}</p>${others.map(item).join('')}` : ''}`;
        })()}
      </div>
    </div>` : '';

  // Sections
  let nav = '';
  if (area === 'team' && team) {
    const link = s => {
      const active = r.area === 'team' && r.name === s.key;
      return `<a class="nav-link${active ? ' active' : ''}" href="${teamHref(team.id, s.key)}" data-key="${s.key}"${active ? ' aria-current="page"' : ''}>${icon(s.icon)}<span>${esc(sectionLabel('team', s.key, team))}</span>${s.soon ? `<span class="nav-soon">${esc(t('finder.soon_short'))}</span>` : ''}</a>`;
    };
    const vis = TEAM_SECTIONS.filter(s => teamSectionOk(s, team));
    nav += vis.filter(s => s.group === 'team').map(link).join('');
    if (vis.some(s => s.group === 'find')) nav += `<p class="nav-group">${esc(t('nav.group.find'))}</p>` + vis.filter(s => s.group === 'find').map(link).join('');
    nav += `<p class="nav-group">${esc(t('nav.group.team'))}</p>` + vis.filter(s => s.group === 'manage').map(link).join('');
    nav += `<p class="nav-group">${esc(t('nav.group.work'))}</p>` + vis.filter(s => s.group === 'work').map(link).join('');
  } else if (area === 'team') {
    nav += `<p class="side__hint">${esc(t('nav.no_team'))}</p>`;
  } else {
    const vis = ADMIN_SECTIONS.filter(adminSectionOk);
    for (const g of ADMIN_GROUPS) {
      const items = vis.filter(s => s.group === g);
      if (!items.length) continue;
      if (g !== 'home') nav += `<p class="nav-group">${esc(t(`nav.group.${g}`))}</p>`;
      nav += items.map(s => {
        const active = r.name === s.key;
        return `<a class="nav-link${active ? ' active' : ''}" href="${adminHref(s.key)}" data-key="${s.key}"${active ? ' aria-current="page"' : ''}>${icon(s.icon)}<span>${esc(t(`nav.admin.${s.key}`))}</span></a>`;
      }).join('');
    }
  }

  return `
    <aside class="side" id="side" aria-label="${esc(t('nav.menu'))}">
      <div class="side__brand">${brand()}</div>
      <div class="oswitch">
        <button class="oswitch__btn" id="orgBtn" aria-haspopup="menu" aria-expanded="false">
          ${orgMark(ctx.org, 30)}<span class="oswitch__txt"><strong>${esc(ctx.org.name)}</strong>
          <small><i style="--c:${esc(ctx.role?.color || '#64748B')}"></i>${esc(ctx.role?.name || '')}</small></span>${icon('chevronDown')}
        </button>
        <div class="oswitch__menu" id="orgMenu" role="menu" hidden>
          ${state.orgs.map(o => `<a role="menuitem" class="tswitch__item${o.id === ctx.org.id ? ' active' : ''}" href="#/o/${enc(o.slug)}">${orgMark(o, 24)}<span><strong>${esc(o.name)}</strong></span></a>`).join('')}
          <a role="menuitem" class="tswitch__item tswitch__item--add" href="#/new">${icon('plus')}<span><strong>${esc(t('nav.new'))}</strong></span></a>
        </div>
      </div>
      ${mode}
      ${switcher}
      <nav class="side__nav" aria-label="${esc(t('nav.sections'))}">${nav}</nav>
      ${sideFoot(ctx, team)}
    </aside>`;
}

function sideFoot(ctx, team) {
  const p = state.profile || {};
  const role = team?.my_role ? t(`team_roles.${team.my_role}`) : ctx?.role?.name || state.session?.user?.email || '';
  return `
    <div class="side__foot">
      <a class="me" href="#/account/profile">${avatar(p, 32)}<span class="me__txt"><strong>${esc(p.display_name || '')}</strong><small>${esc(role)}</small></span></a>
      <button class="icon-btn" id="logoutBtn" aria-label="${esc(t('nav.logout'))}" title="${esc(t('nav.logout'))}">${icon('logout')}</button>
    </div>`;
}

// Coquille « Mon compte & support » : on garde un chemin de retour vers la dernière structure
const ACCOUNT_NAV = [
  { area: 'account', group: 'account', items: [['profile', 'user'], ['games', 'trophy'], ['connections', 'link'], ['notifications', 'bell'], ['preferences', 'settings'], ['security', 'shield'], ['privacy', 'lock']] },
  { area: 'support', group: 'support', items: [['help', 'help'], ['tickets', 'message'], ['ideas', 'bulb']] },
];
function accountSidebar(r) {
  let last = null;
  try { last = localStorage.getItem('etm_last_org'); } catch { /* ignore */ }
  const org = state.orgs.find(o => o.slug === last) || state.orgs[0];
  const cur = r.params[0] || (r.name === 'account' ? 'profile' : 'help');
  const link = (area, key, ic) => {
    const active = r.name === area && cur === key;
    return `<a class="nav-link${active ? ' active' : ''}" href="#/${area}/${key}"${active ? ' aria-current="page"' : ''}>${icon(ic)}<span>${esc(t(`account_nav.${key}`))}</span></a>`;
  };
  return `
    <aside class="side" id="side" aria-label="${esc(t('nav.menu'))}">
      <div class="side__brand">${brand()}</div>
      ${org ? `<a class="back-org" href="#/o/${enc(org.slug)}">${icon('chevronLeft')}${orgMark(org, 30)}<span><small>${esc(t('account_nav.back'))}</small><strong>${esc(org.name)}</strong></span></a>`
        : `<a class="back-org" href="#/new">${icon('plus')}<span><strong>${esc(t('nav.new'))}</strong></span></a>`}
      <nav class="side__nav" aria-label="${esc(t('nav.sections'))}">
        ${ACCOUNT_NAV.map(g => `<p class="nav-group">${esc(t(`account_nav.${g.group}`))}</p>${g.items.map(([k, ic]) => link(g.area, k, ic)).join('')}`).join('')}
        ${state.staff ? `<p class="nav-group">${esc(t('account_nav.staff'))}</p>${link('support', 'inbox', 'inbox')}` : ''}
      </nav>
      ${sideFoot(null)}
    </aside>`;
}

// Haut de page : aide, notifications, menu du compte (langue, déconnexion)
function topbarRight() {
  if (!state.session) return '';
  const p = state.profile || {};
  return `
    <div class="tb-pop">
      <button class="icon-btn tb-btn" id="helpBtn" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(t('topbar.help'))}" title="${esc(t('topbar.help'))}">${icon('help')}</button>
      <div class="menu" id="helpMenu" role="menu" hidden>
        <a role="menuitem" href="#/support/help">${icon('help')}<span>${esc(t('topbar.help_center'))}</span></a>
        <a role="menuitem" href="#/support/tickets/new">${icon('message')}<span>${esc(t('topbar.contact'))}</span></a>
        <a role="menuitem" href="#/support/ideas">${icon('bulb')}<span>${esc(t('topbar.idea'))}</span></a>
        <div class="menu__sep" role="separator"></div>
        <a role="menuitem" class="menu__small" href="${legalHref('terms')}" target="_blank" rel="noopener"><span>${esc(t('legal.terms_title'))}</span></a>
        <a role="menuitem" class="menu__small" href="${legalHref('privacy')}" target="_blank" rel="noopener"><span>${esc(t('legal.privacy_title'))}</span></a>
        <a role="menuitem" class="menu__small" href="${legalHref('legal')}" target="_blank" rel="noopener"><span>${esc(t('legal.legal'))}</span></a>
      </div>
    </div>
    <div class="tb-pop">
      <button class="icon-btn tb-btn" id="bellBtn" aria-haspopup="dialog" aria-expanded="false" aria-label="${esc(t('notif.title'))}" title="${esc(t('notif.title'))}">${icon('bell')}<i class="tb-badge" id="bellBadge" hidden></i></button>
      <div class="notif" id="notifPanel" role="dialog" aria-label="${esc(t('notif.title'))}" hidden></div>
    </div>
    <div class="tb-pop">
      <button class="tb-me" id="meBtn" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(t('topbar.account'))}">${avatar(p, 30)}${icon('chevronDown')}</button>
      <div class="menu menu--me" id="meMenu" role="menu" hidden>
        <div class="menu__who">${avatar(p, 36)}<span><strong>${esc(p.display_name || '')}</strong><small>${esc(state.session.user.email || '')}</small></span></div>
        <a role="menuitem" href="#/account/profile">${icon('user')}<span>${esc(t('account_nav.profile'))}</span></a>
        <a role="menuitem" href="#/account/notifications">${icon('bell')}<span>${esc(t('account_nav.notifications'))}</span></a>
        <a role="menuitem" href="#/account/security">${icon('shield')}<span>${esc(t('account_nav.security'))}</span></a>
        <label class="menu__lang">${icon('globe')}<span>${esc(t('nav.language'))}</span>
          <select id="langSel">${getLanguages().map(l => `<option value="${esc(l.code)}"${l.code === getLocale() ? ' selected' : ''}>${esc(l.name)}</option>`).join('')}</select></label>
        <button role="menuitem" type="button" id="logoutMenu">${icon('logout')}<span>${esc(t('nav.logout'))}</span></button>
      </div>
    </div>`;
}

function crumbs(ctx, r) {
  if (!ctx && ACCOUNT_AREA.has(r.name)) {
    const sub = r.params[0] || (r.name === 'account' ? 'profile' : 'help');
    return `<nav class="crumbs" aria-label="breadcrumb"><a class="crumbs__root" href="#/${r.name}" aria-label="${esc(t(`account_nav.${r.name}`))}">${icon(r.name === 'account' ? 'user' : 'help')}<span>${esc(t(`account_nav.${r.name}`))}</span></a>
      <span class="sep" aria-hidden="true">›</span><strong aria-current="page">${esc(t(`account_nav.${sub}`))}</strong></nav>`;
  }
  if (!ctx) return `<nav class="crumbs" aria-label="breadcrumb"><strong>${esc(t(`nav.${r.name}`))}</strong></nav>`;
  if (!r.area) return `<nav class="crumbs">${orgMark(ctx.org, 22)}<strong>${esc(ctx.org.name)}</strong></nav>`;
  const team = r.area === 'team' ? teamById(r.teamId) : null;
  const rootLink = team
    ? `<a href="${teamHref(team.id)}" class="crumbs__root" aria-label="${esc(team.name)}">${teamMark(team, 22)}<span>${esc(team.name)}</span></a>`
    : `<a href="${adminHref()}" class="crumbs__root" aria-label="${esc(t('nav.mode_admin'))}">${icon('shield')}<span>${esc(t('nav.mode_admin'))}</span></a>`;
  const home = r.name === (team ? 'home' : 'overview');
  return `<nav class="crumbs" aria-label="breadcrumb">${rootLink}${home ? '' : `<span class="sep" aria-hidden="true">›</span><strong aria-current="page">${esc(sectionLabel(r.area, r.name, team))}</strong>`}</nav>`;
}

// Barre d'onglets en bas (mobile)
function tabbar(r) {
  let items = [];
  if (r.area === 'team') {
    const team = teamById(r.teamId);
    if (team) items = TEAM_SECTIONS.filter(s => s.tab && teamSectionOk(s, team)).map(s => ({ href: teamHref(team.id, s.key), label: sectionLabel('team', s.key, team), icon: s.icon, active: r.name === s.key }));
  } else {
    items = ADMIN_SECTIONS.filter(s => s.tab && adminSectionOk(s)).slice(0, 4).map(s => ({ href: adminHref(s.key), label: t(`nav.admin.${s.key}`), icon: s.icon, active: r.name === s.key }));
  }
  return `<nav class="tabbar" aria-label="${esc(t('nav.quick'))}">${items.map(i => `<a href="${esc(i.href)}" class="${i.active ? 'active' : ''}"${i.active ? ' aria-current="page"' : ''}>${icon(i.icon)}<span>${esc(i.label)}</span></a>`).join('')}
    <button type="button" id="tabMore" aria-label="${esc(t('nav.menu'))}">${icon('menu')}<span>${esc(t('nav.menu_short'))}</span></button></nav>`;
}

function popover(btnSel, menuSel) {
  const btn = $(btnSel), menu = $(menuSel);
  if (!btn || !menu || btn.disabled) return;
  const close = () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); document.removeEventListener('click', outside, true); document.removeEventListener('keydown', onKey); };
  const outside = e => { if (!menu.contains(e.target) && !btn.contains(e.target)) close(); };
  const onKey = e => { if (e.key === 'Escape') { close(); btn.focus(); } };
  btn.addEventListener('click', () => {
    if (!menu.hidden) return close();
    menu.hidden = false; btn.setAttribute('aria-expanded', 'true');
    document.addEventListener('click', outside, true); document.addEventListener('keydown', onKey);
    menu.querySelector('.active, a')?.focus();
  });
}

function bindShell() {
  const logout = async () => {
    await sb.auth.signOut();
    state.session = null; state.orgs = []; resetOrg();
    go('#/login');
  };
  $('#logoutBtn')?.addEventListener('click', logout);
  $('#logoutMenu')?.addEventListener('click', logout);
  popover('#helpBtn', '#helpMenu');
  popover('#meBtn', '#meMenu');
  if (state.session) { bindTopbar({ go }); refreshCounts(); }
  $('#langSel')?.addEventListener('change', e => setLocale(e.target.value));
  popover('#teamBtn', '#teamMenu');
  popover('#orgBtn', '#orgMenu');
  const toggle = $('#navToggle');
  const close = () => { document.body.classList.remove('nav-open'); toggle?.setAttribute('aria-expanded', 'false'); };
  const open = () => { document.body.classList.add('nav-open'); toggle?.setAttribute('aria-expanded', 'true'); };
  toggle?.addEventListener('click', () => (document.body.classList.contains('nav-open') ? close() : open()));
  $('#tabMore')?.addEventListener('click', open);
  $('#sideBack')?.addEventListener('click', close);
  $('#side')?.addEventListener('click', e => { if (e.target.closest('a')) close(); });
}

function noAccess() {
  return `<div class="empty"><div class="empty__ic">${icon('lock')}</div><h3>${esc(t('nav.no_access'))}</h3><p>${esc(t('nav.no_access_text'))}</p></div>`;
}

function setupNeeded() {
  return `<main class="solo"><div class="card card--narrow">
    <h1 class="h2">${esc(t('setup.title'))}</h1>
    <p class="muted">${esc(t('setup.text'))}</p>
    ${/^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? `<pre class="code">js/config.js
supabaseUrl: 'https://xxxx.supabase.co'
supabaseAnonKey: 'sb_publishable_...'</pre>` : `<button class="btn btn--primary" id="setupRetry">${esc(t('common.retry'))}</button>`}</div></main>`;
}

// ── Démarrage ─────────────────────────────────────────────────────
async function start() {
  await initI18n();
  watchRich();
  // Nom de structure saisi sur la page d'accueil (?org=… ou #/signup?org=…) : pré-remplit l'onboarding
  const fromLanding = new URLSearchParams(location.search).has('org');
  const orgDraft = new URLSearchParams(location.search).get('org') || new URLSearchParams(location.hash.split('?')[1] || '').get('org');
  if (orgDraft) sessionStorage.setItem('etm_org_draft', orgDraft.trim().slice(0, 60));
  if (fromLanding) history.replaceState(null, '', location.pathname + (location.hash || '#/signup'));
  if (isConfigured()) {
    await loadSession();
    // Nettoie l'URL : jetons d'authentification et ?invite= ne doivent pas rester dans l'historique
    if (ARRIVAL.invite) sessionStorage.setItem('etm_pending_invite', ARRIVAL.invite);
    // Retour de Discord en erreur (ex. compte Discord déjà utilisé par un autre compte)
    const qs = new URLSearchParams(location.search), hs = new URLSearchParams(location.hash.replace(/^#/, ''));
    const oauthErr = qs.get('error_code') || hs.get('error_code') || ((qs.get('error_description') || hs.get('error_description')) ? 'oauth' : '');
    if (ARRIVAL.invite || /access_token|error_description|[?&]code=/.test(location.href)) {
      const keep = location.hash.startsWith('#/') ? location.hash.split('?')[0] : '';
      history.replaceState(null, '', location.pathname + (ARRIVAL.invite ? `#/invite/${encodeURIComponent(ARRIVAL.invite)}` : keep));
    }
    if (oauthErr) setTimeout(() => toast(t(oauthErr === 'identity_already_exists' ? 'auth.oauth.identity_taken' : 'auth.oauth.failed'), 'error'), 400);
    if (state.session && ARRIVAL.authType === 'invite') state.needsPassword = true;
    if (state.session) {
      state.mfaPending = await needsMfa();
      if (!state.mfaPending) { try { await Promise.all([loadProfile(), loadOrgs()]); } catch (e) { toastError(e); } }
    }
    sb.auth.onAuthStateChange(async (event, session) => {
      if (event === 'PASSWORD_RECOVERY') { state.session = session; return go('#/reset'); }
      if (event === 'SIGNED_OUT') { state.session = null; state.mfaPending = false; state.orgs = []; resetOrg(); return; }
      if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') state.session = session;
    });
  }
  onLocaleChange(() => route());
  window.addEventListener('hashchange', () => { closeModal(); route(); });
  await route();
  if (state.needsPassword) promptPassword();
}

// Compte créé par une invitation e-mail : on demande de choisir un mot de passe
export function promptPassword() {
  const m = openModal({
    title: t('auth.set_password.title'),
    body: `<form class="form" id="spForm" novalidate><p class="muted">${esc(t('auth.set_password.text'))}</p>
      <label class="field"><span>${esc(t('auth.display_name'))}</span><input name="display_name" required maxlength="40" value="${esc(state.profile?.display_name || '')}"></label>
      <label class="field"><span>${esc(t('auth.password'))}</span><input type="password" name="password" required minlength="8" maxlength="72" autocomplete="new-password" autofocus></label>
      <small class="faint">${esc(t('auth.password_rule'))}</small></form>`,
    footer: `<button class="btn btn--primary" data-ok>${esc(t('common.save'))}</button>`,
  });
  m.querySelector('[data-ok]').addEventListener('click', e => {
    const f = m.querySelector('#spForm'); if (!f.reportValidity()) return;
    const pw = f.password.value;
    if (!(/[a-z]/i.test(pw) && /\d/.test(pw))) return toast(t('auth.password_rule'), 'error');
    busy(e.currentTarget, async () => {
      const { error } = await sb.auth.updateUser({ password: pw, data: { display_name: f.display_name.value.trim() } });
      if (error) return toastError(error);
      await sb.from('profiles').update({ display_name: f.display_name.value.trim() }).eq('id', state.session.user.id);
      state.needsPassword = false; await loadProfile(); closeModal(); toast(t('common.saved'));
    });
  });
}

// Appelé par les vues après connexion / création de structure
export async function afterAuth(target) {
  await loadSession();
  state.mfaPending = await needsMfa();
  if (state.mfaPending) { if (target) sessionStorage.setItem('etm_after_login', target); return go('#/mfa'); }
  await Promise.all([loadProfile(), loadOrgs()]);
  const saved = sessionStorage.getItem('etm_after_login');
  sessionStorage.removeItem('etm_after_login');
  const pending = sessionStorage.getItem('etm_pending_invite');
  if (pending && !target) { sessionStorage.removeItem('etm_pending_invite'); target = `#/invite/${encodeURIComponent(pending)}`; }
  go(target || (saved && !/login|signup/.test(saved) ? saved : defaultHash()));
}

export async function refreshOrg() {
  await loadOrgs();
  if (state.ctx) await loadOrg(state.ctx.org.slug, { force: true });
}

// Image de personnage ou de map introuvable (CDN indisponible, personnage renommé) : on affiche
// des initiales à la place d'une icône cassée.
document.addEventListener('error', e => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement)) return;
  if (img.classList.contains('rank-ic')) { img.remove(); return; }
  if (!img.closest('.pf-map, .pf-pick, .pf-cc, .pf-tier__row, .pf-comp-card__picks, .pf-tl__img, .char, .por, .recent__g')) return;
  if (img.closest('.pf-map')) { img.remove(); return; }
  const name = img.alt || img.title || img.closest('[data-name]')?.dataset.name || '';
  const span = document.createElement('span');
  span.className = `${img.className} img-fb`;
  span.style.cssText = img.style.cssText;
  span.textContent = name.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2).toUpperCase();
  img.replaceWith(span);
}, true);

// Bulles d'aide « ? » : placées au-dessus du point d'aide, toujours dans la fenêtre
const placeHint = e => {
  const h = e.target.closest?.('.hint'); if (!h) return;
  const tip = h.querySelector('.hint__tip'); if (!tip) return;
  requestAnimationFrame(() => {
    const r = h.getBoundingClientRect(), w = tip.offsetWidth, th = tip.offsetHeight;
    const left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
    const top = r.top - th - 8 < 8 ? r.bottom + 8 : r.top - th - 8;
    tip.style.left = `${left}px`; tip.style.top = `${top}px`;
  });
};
document.addEventListener('pointerover', placeHint);
document.addEventListener('focusin', placeHint);

export { canAny, feature };
export const reloadView = () => route();
start();
