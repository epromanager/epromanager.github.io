// ─────────────────────────────────────────────────────────────────
// Petits outils d'interface : échappement, icônes, toasts, modales.
// Toute donnée venant de la base passe par esc() avant d'entrer dans du HTML.
// ─────────────────────────────────────────────────────────────────
import { t } from './i18n.js';
import { CONFIG } from '../config.js';

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };
export const esc = v => String(v ?? '').replace(/[&<>"'`]/g, c => ESC[c]);

// N'autorise que http(s) (ou une URL relative au site) dans href / src
export function safeUrl(u) {
  const s = String(u || '').trim();
  return /^https?:\/\//i.test(s) || s.startsWith('/') ? s : '';
}

// Couleur hexadécimale sûre (pour les attributs style)
/** Adresse affichable d'un logo : URL https, ou fichier du bucket « logos » (référence storage:logos/…). */
export function logoSrc(v) {
  const s = String(v || '');
  if (s.startsWith('storage:logos/') && /^[0-9a-f-]{36}\/(org|teams\/[0-9a-f-]{36})\/[A-Za-z0-9._-]{1,80}$/.test(s.slice(14))) return `${CONFIG.supabaseUrl.replace(/\/$/, '')}/storage/v1/object/public/logos/${s.slice(14)}`;
  return safeUrl(s);
}
export const safeColor = (c, fb = '#8B8B98') => (/^#[0-9a-f]{6}$/i.test(String(c || '')) ? c : fb);

// Adresse absolue de l'application (fonctionne aussi dans un sous-dossier, ex. GitHub Pages de projet)
export const appUrl = (hash = '') => new URL(hash, new URL('./', location.href.split('#')[0])).href;

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// ── Icônes (traits 1.75, 24×24) ──────────────────────────────────
const P = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  calendar: '<rect x="3" y="4.5" width="18" height="16.5" rx="2"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  check: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="m8 12 3 3 5-6"/>',
  doc: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5a6.5 6.5 0 0 1 3.5 5.5"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  shield: '<path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6z"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3M15 8l2 2"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7L11.5 6.8"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.5-1.5"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  activity: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  map: '<path d="m9 4-6 2.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5z"/><path d="M9 4v13.5m6-11v13.5"/>',
  discord: '<path d="M8.5 7.5c2.3-.7 4.7-.7 7 0M8 16.5c2.6 1 5.4 1 8 0"/><path d="M15.5 7.5 17 5c1.8.4 3.3 1.2 4.5 2.3 1.1 3 1.6 6.3 1.2 9.7-1.5 1.2-3.2 2-5 2.5l-1.2-2.3M8.5 7.5 7 5c-1.8.4-3.3 1.2-4.5 2.3-1.1 3-1.6 6.3-1.2 9.7 1.5 1.2 3.2 2 5 2.5L7.5 17.2"/><circle cx="9" cy="12.5" r="1.2"/><circle cx="15" cy="12.5" r="1.2"/>',
  pen: '<path d="m4 20 4-1L19 8a2.1 2.1 0 0 0-3-3L5 16z"/>',
  arrow: '<path d="M5 19 19 5m0 0h-8m8 0v8"/>',
  circle: '<circle cx="12" cy="12" r="8"/>',
  type: '<path d="M5 6V4h14v2M12 4v16m-3 0h6"/>',
  cursor: '<path d="m5 3 14 7-6 2-2 6z"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>',
  swords: '<path d="M14.5 17.5 3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4M19 21l2-2M9.5 6.5 14 2h3v3l-4.5 4.5M5 14l-1.5 1.5M7 17l-3 3M3 19l2 2"/>',
  userPlus: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M19 8v6M16 11h6"/>',
  tick: '<path d="m5 12.5 4.5 4.5L19 7"/>',
  upload: '<path d="M12 15V4m0 0-4 4m4-4 4 4"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  chevronLeft: '<path d="m15 6-6 6 6 6"/>',
  chevronRight: '<path d="m9 6 6 6-6 6"/>',
  logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H3"/>',
  copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M5 7l1 13a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1l1-13M9 7V4h6v3"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13 7 4 4"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  sparkle: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>',
  megaphone: '<path d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>',
  video: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3z"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  swap: '<path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  trophy: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a4 4 0 0 1-4 4M7 5H4v2a4 4 0 0 0 4 4"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10.3 20a2 2 0 0 0 3.4 0"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.2a2.6 2.6 0 0 1 5 .9c0 1.8-2.5 2.4-2.5 3.9M12 17h.01"/>',
  message: '<path d="M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9l-5 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/><path d="M8 10h8M8 13h5"/>',
  bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1.1 2V16h5v-.2c.1-.8.5-1.5 1.1-2A6 6 0 0 0 12 3z"/>',
  inbox: '<path d="M3 13h5l1.5 3h5L16 13h5"/><path d="M5.5 5h13L21 13v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6z"/>',
  download: '<path d="M12 4v11m0 0-4-4m4 4 4-4"/><path d="M4 17v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2"/>',
  send: '<path d="M21 3 10 14M21 3l-7 18-4-7-7-4z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  arrowUp: '<path d="M12 19V5m0 0-6 6m6-6 6 6"/>',
  devices: '<rect x="2" y="4" width="14" height="10" rx="1.5"/><path d="M6 18h6M9 14v4"/><rect x="17" y="8" width="5" height="12" rx="1"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  gamepad: '<rect x="2" y="7" width="20" height="11" rx="5"/><path d="M7 10.5v4M5 12.5h4M15.5 11.5h.01M18 13.5h.01"/>',
};
export const icon = (name, cls = '') =>
  `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;

// Initiales pour les avatars sans image
export const initials = name => String(name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';

const hueOf = s => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };

export function avatar(person, size = 32) {
  const url = safeUrl(person?.avatar_url);
  const name = person?.display_name || person?.name || '';
  return url
    ? `<img class="avatar" src="${esc(url)}" alt="" width="${size}" height="${size}" style="--s:${size}px" loading="lazy">`
    : `<span class="avatar avatar--ph" style="--s:${size}px;--hue:${hueOf(person?.user_id || person?.id || name)}" aria-hidden="true">${esc(initials(name))}</span>`;
}

export function orgMark(org, size = 40) {
  const url = logoSrc(org?.logo_url);
  return url
    ? `<img class="org-mark" src="${esc(url)}" alt="" style="--s:${size}px">`
    : `<span class="org-mark org-mark--ph${(org?.tag || '').length > 3 ? ' org-mark--long' : ''}" style="--s:${size}px;--c:${safeColor(org?.accent_color, '#FF6B1A')}">${esc(org?.tag || initials(org?.name))}</span>`;
}

// Logos officiels des jeux (blanc, recadrés à l'identique) : assets/games/logos/<slug>.svg
const GAME_LOGOS = new Set(['league-of-legends', 'valorant', 'counter-strike-2', 'overwatch-2', 'rainbow-six-siege', 'apex-legends', 'rocket-league']);
const LOGO_BASE = new URL('../../assets/games/logos/', import.meta.url).href;
export const gameLogoUrl = game => (game?.slug && GAME_LOGOS.has(game.slug) ? `${LOGO_BASE}${game.slug}.svg` : null);

/** Pastille d'un jeu : son logo blanc sur sa couleur (ou son sigle si le logo manque). */
export function gameMark(game, size = 32) {
  const url = gameLogoUrl(game);
  const c = safeColor(game?.color, '#64748B');
  return url
    ? `<span class="org-mark game-mark" style="--s:${size}px;--c:${c}" title="${esc(game?.name || '')}"><img src="${esc(url)}" alt="" draggable="false"></span>`
    : `<span class="org-mark org-mark--ph" style="--s:${size}px;--c:${c}">${esc(game?.short_name || initials(game?.name))}</span>`;
}

export function teamMark(team, size = 32) {
  const url = logoSrc(team?.logo_url);
  if (url) return `<img class="org-mark team-mark" src="${esc(url)}" alt="" style="--s:${size}px">`;
  // Sans logo d'équipe : le logo du jeu sur sa couleur
  if (gameLogoUrl(team?.game)) return gameMark({ ...team.game, color: team?.color || team?.game?.color }, size).replace('class="org-mark game-mark"', 'class="org-mark game-mark team-mark"');
  const label = (team?.tag && team.tag.length <= 3 ? team.tag : team?.game?.short_name) || initials(team?.name);
  return `<span class="org-mark org-mark--ph team-mark${label.length > 3 ? ' org-mark--long' : ''}" style="--s:${size}px;--c:${safeColor(team?.color || team?.game?.color, '#64748B')}">${esc(label)}</span>`;
}

export const gameChip = game => {
  const url = gameLogoUrl(game);
  return `<span class="game-chip" style="--g:${safeColor(game?.color)}">${url ? `<img src="${esc(url)}" alt="" draggable="false">` : ''}${esc(game?.short_name || game?.name || '')}</span>`;
};

// ── Erreurs serveur → messages lisibles ─────────────────────────
export function errorMessage(err) {
  const raw = String(err?.message || err || '');
  const m = raw.match(/plan_limit:(\w+)/);
  if (m) return t('errors.plan_limit', { limit: t(`plans.limits.${m[1]}`) });
  const f = raw.match(/feature_locked:(\w+)/);
  if (f) return t('errors.feature_locked', { feature: t(`plans.features.${f[1]}`) });
  const code = raw.split(/[\s:]/)[0];
  const known = t(`errors.${code}`);
  if (known !== `errors.${code}`) return known;
  if (/JWT|not_authenticated/i.test(raw)) return t('errors.not_authenticated');
  if (/permission denied|forbidden|row-level security|42501/i.test(raw) || err?.code === '42501') return t('errors.forbidden');
  if (/Failed to fetch|NetworkError/i.test(raw)) return t('errors.network');
  console.error(err);
  return t('errors.generic');
}

// ── Toasts ───────────────────────────────────────────────────────
export function toast(msg, type = 'ok') {
  let box = $('#toasts');
  if (!box) { box = document.createElement('div'); box.id = 'toasts'; box.setAttribute('role', 'status'); document.body.append(box); }
  const el = document.createElement('div');
  el.className = `toast toast--${type}`;
  el.textContent = msg;
  box.append(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 250); }, type === 'error' ? 6000 : 3200);
}
export const toastError = err => toast(errorMessage(err), 'error');

// ── Modales ──────────────────────────────────────────────────────
let lastFocus = null;
let modalKey = null;
export function openModal({ title, body, footer = '', wide = false, onClose } = {}) {
  closeModal();
  lastFocus = document.activeElement;
  const wrap = document.createElement('div');
  wrap.className = 'modal-back';
  wrap.innerHTML = `
    <div class="modal${wide ? ' modal--wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
      <header class="modal__head"><h2 id="modalTitle">${esc(title)}</h2>
        <button class="icon-btn" data-close aria-label="${esc(t('common.close'))}">${icon('x')}</button></header>
      <div class="modal__body">${body}</div>
      ${footer ? `<footer class="modal__foot">${footer}</footer>` : ''}
    </div>`;
  document.body.append(wrap);
  document.body.classList.add('no-scroll');
  const close = () => { closeModal(); onClose?.(); };
  wrap.addEventListener('mousedown', e => { if (e.target === wrap) close(); });
  wrap.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', close));
  // Échap ferme la modale même si le focus est sorti (bouton désactivé pendant une action)
  modalKey = e => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); close(); } };
  document.addEventListener('keydown', modalKey);
  wrap.addEventListener('keydown', e => {
    if (e.key === 'Tab') {   // garde le focus dans la modale
      const f = $$('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])', wrap).filter(x => !x.disabled && x.offsetParent);
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1).focus(); }
      else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); }
    }
  });
  setTimeout(() => {   // focus initial, sauf si l'utilisateur est déjà dans la modale
    if (wrap.isConnected && !wrap.contains(document.activeElement)) ($('[autofocus]', wrap) || $('input, select, textarea, button:not([data-close])', wrap))?.focus();
  }, 30);
  return wrap.querySelector('.modal');
}
export function closeModal() {
  if (modalKey) { document.removeEventListener('keydown', modalKey); modalKey = null; }
  const m = $('.modal-back');
  if (!m) return;
  m.remove();
  document.body.classList.remove('no-scroll');
  lastFocus?.focus?.();
}

export function confirmDialog({ title, text, confirm, danger = false }) {
  return new Promise(resolve => {
    let done = false;
    const m = openModal({
      title,
      body: `<p class="muted">${esc(text)}</p>`,
      footer: `<button class="btn btn--ghost" data-close>${esc(t('common.cancel'))}</button>
               <button class="btn ${danger ? 'btn--danger' : 'btn--primary'}" data-ok>${esc(confirm || t('common.confirm'))}</button>`,
      onClose: () => { if (!done) resolve(false); },
    });
    m.querySelector('[data-ok]').addEventListener('click', () => { done = true; closeModal(); resolve(true); });
  });
}

/** Petite saisie de texte dans une fenêtre (remplace prompt()). Renvoie le texte ou null. */
export function promptDialog({ title, label, value = '', max = 60, confirm }) {
  return new Promise(resolve => {
    let done = false;
    const m = openModal({
      title,
      body: `<form id="pdForm"><label class="field"><span>${esc(label)}</span><input name="v" maxlength="${max}" value="${esc(value)}" autofocus></label></form>`,
      footer: `<button class="btn btn--ghost" data-close>${esc(t('common.cancel'))}</button><button class="btn btn--primary" data-ok>${esc(confirm || t('common.confirm'))}</button>`,
      onClose: () => { if (!done) resolve(null); },
    });
    const ok = () => { done = true; const v = m.querySelector('[name=v]').value.trim(); closeModal(); resolve(v || null); };
    m.querySelector('[data-ok]').addEventListener('click', ok);
    m.querySelector('#pdForm').addEventListener('submit', e => { e.preventDefault(); ok(); });
  });
}

// Bouton occupé pendant une action asynchrone
export async function busy(btn, fn) {
  if (!btn || btn.disabled) return;
  btn.disabled = true; btn.classList.add('is-busy');
  try { return await fn(); } finally { btn.disabled = false; btn.classList.remove('is-busy'); }
}

// Lecture d'un formulaire en objet (champs vides → null)
export function formData(form) {
  const o = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled) continue;
    if (el.type === 'checkbox') {
      if (el.dataset.multi !== undefined) { (o[el.name] ||= []); if (el.checked) o[el.name].push(el.value); }
      else o[el.name] = el.checked;
    } else if (el.type === 'radio') { if (el.checked) o[el.name] = el.value; }
    else o[el.name] = el.value.trim() === '' ? null : el.value.trim();
  }
  return o;
}

export const emptyState = (title, text = '', action = '') =>
  `<div class="empty"><p class="empty__title">${esc(title)}</p>${text ? `<p class="empty__text">${esc(text)}</p>` : ''}${action}</div>`;

export const loading = () => `<div class="loading" aria-busy="true"><span class="spinner"></span></div>`;

// Bandeau « fonctionnalité payante » (n'apparaît que si le paywall est actif)
export const lockBadge = () => `<span class="lock-badge" title="${esc(t('plans.locked'))}">${icon('lock')}${esc(t('plans.upgrade'))}</span>`;

// Dates locales <input type="datetime-local"> ↔ ISO
export function toLocalInput(d) {
  const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset());
  return x.toISOString().slice(0, 16);
}
export const fromLocalInput = v => (v ? new Date(v).toISOString() : null);

/** Petite aide « ? » au survol ou au focus (comme sur la plateforme Kensei). */
export const help = text => `<span class="hint" tabindex="0" role="note" aria-label="${esc(text)}"><i aria-hidden="true">?</i><span class="hint__tip" aria-hidden="true">${esc(text)}</span></span>`;
