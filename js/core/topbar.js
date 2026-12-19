// Haut de page : cloche de notifications et compteurs (non lues, convocations à confirmer)
import { sb, q, rpc } from './api.js';
import { t, fmt } from './i18n.js';
import { state } from './store.js';
import { esc, icon, $ } from './ui.js';
import { openPlatformMessage } from './announce.js';

const KIND_ICON = { event_invite: 'calendar', event_moved: 'clock', event_cancelled: 'x', event_nudge: 'megaphone',
  ticket_new: 'inbox', ticket_update: 'message', ticket_reply: 'message', ticket_status: 'tick', idea_status: 'bulb',
  platform_message: 'megaphone', result_due: 'trophy',
  scrim_request: 'swords', scrim_accepted: 'tick', scrim_declined: 'x', scrim_message: 'message' };

/** Lien vers ce que concerne une notification. */
export function notifHref(n) {
  const d = n.data || {};
  if (n.kind.startsWith('event_') && d.org_slug) {
    const qs = `?ev=${encodeURIComponent(d.event_id)}&d=${encodeURIComponent(d.starts_at || '')}`;
    return d.team_id ? `#/o/${encodeURIComponent(d.org_slug)}/t/${encodeURIComponent(d.team_id)}/planning${qs}` : `#/o/${encodeURIComponent(d.org_slug)}`;
  }
  if (n.kind === 'ticket_new' || n.kind === 'ticket_update') return `#/support/inbox/${encodeURIComponent(d.ticket_id)}`;
  if (n.kind.startsWith('ticket_')) return `#/support/tickets/${encodeURIComponent(d.ticket_id)}`;
  if (n.kind === 'idea_status') return `#/support/ideas?id=${encodeURIComponent(d.idea_id)}`;
  if (n.kind === 'result_due' && d.org_slug && d.team_id) return `#/o/${encodeURIComponent(d.org_slug)}/t/${encodeURIComponent(d.team_id)}/stats?result=${encodeURIComponent(d.event_id)}`;
  if (n.kind === 'platform_message') return '#/';
  if (n.kind.startsWith('scrim_') && d.org_slug && d.team_id) return `#/o/${encodeURIComponent(d.org_slug)}/t/${encodeURIComponent(d.team_id)}/scrims?req=${encodeURIComponent(d.request_id)}`;
  return '#/';
}

export function notifText(n) {
  const d = n.data || {};
  const when = d.starts_at ? fmt.dateTime(d.starts_at) : '';
  const key = n.kind === 'platform_message' && d.kind === 'patch_note' ? 'patch_note' : n.kind;
  return t(`notif.kind.${key}`, {
    title: d.title || '', when, org: d.org_name || '', team: d.team_name || '', version: d.version || '', other: d.other || '', other_org: d.other_org || '', number: d.number || '', subject: d.subject || '',
    status: d.status ? t(n.kind === 'idea_status' ? `ideas.status.${d.status}` : `support.status.${d.status}`) : '',
  });
}

let timer = null;
export async function refreshCounts() {
  if (!state.session || state.mfaPending) return;
  try {
    const [unread, pending] = await Promise.all([
      q(sb.from('notifications').select('id').is('read_at', null).limit(100)),
      state.ctx ? rpc('my_pending_events', { p_org: state.ctx.org.id }) : Promise.resolve(null),
    ]);
    state.counts.unread = unread.length;
    if (pending) state.counts.pending = pending.length;
    paint();
  } catch { /* hors ligne : on garde les derniers compteurs */ }
}

function paint() {
  const b = $('#bellBadge');
  if (b) { b.hidden = !state.counts.unread; b.textContent = state.counts.unread > 9 ? '9+' : String(state.counts.unread || ''); }
  document.querySelectorAll('.nav-link[data-key="planning"], .nav-link[data-key="home"]').forEach(a => {
    a.querySelector('.nav-badge')?.remove();
    if (a.dataset.key === 'planning' && state.ctx && state.counts.pending) {
      a.insertAdjacentHTML('beforeend', `<span class="nav-badge" title="${esc(t('home.confirm_title', { n: state.counts.pending }))}">${state.counts.pending}</span>`);
    }
  });
}

export function bindTopbar({ go }) {
  const btn = $('#bellBtn'), panel = $('#notifPanel');
  if (!btn || !panel) return;
  paint();
  const close = () => { panel.hidden = true; btn.setAttribute('aria-expanded', 'false'); document.removeEventListener('click', outside, true); document.removeEventListener('keydown', onKey); };
  const outside = e => { if (!panel.contains(e.target) && !btn.contains(e.target)) close(); };
  const onKey = e => { if (e.key === 'Escape') { close(); btn.focus(); } };

  async function draw() {
    panel.innerHTML = `<div class="notif__head"><strong>${esc(t('notif.title'))}</strong></div><div class="notif__body"><div class="loading"><span class="spinner"></span></div></div>`;
    let rows = [];
    try { rows = await q(sb.from('notifications').select('*').order('created_at', { ascending: false }).limit(30)); } catch { /* ignore */ }
    const unread = rows.filter(n => !n.read_at).length;
    panel.innerHTML = `
      <div class="notif__head"><strong>${esc(t('notif.title'))}</strong>
        ${unread ? `<button type="button" class="link small" id="readAll">${esc(t('notif.read_all'))}</button>` : ''}</div>
      <div class="notif__body">${rows.length ? `<ul class="notif__list">${rows.map(n => `
        <li><a href="${esc(notifHref(n))}" data-id="${esc(n.id)}" class="${n.read_at ? '' : 'unread'}">
          <span class="notif__ic notif__ic--${esc(n.kind.split('_')[0])}">${icon(KIND_ICON[n.kind] || 'bell')}</span>
          <span class="notif__txt"><span>${esc(notifText(n))}</span><small>${esc(fmt.relative(n.created_at))}</small></span>
        </a></li>`).join('')}</ul>`
        : `<div class="notif__empty">${icon('bell')}<p>${esc(t('notif.empty'))}</p></div>`}</div>
      <div class="notif__foot"><a href="#/account/notifications">${icon('settings')}${esc(t('notif.settings'))}</a></div>`;
    panel.querySelector('#readAll')?.addEventListener('click', async () => {
      await rpc('mark_notifications_read', { p_ids: null }).catch(() => {});
      state.counts.unread = 0; paint(); draw();
    });
    panel.querySelectorAll('a[data-id]').forEach(a => a.addEventListener('click', e => {
      e.preventDefault();
      rpc('mark_notifications_read', { p_ids: [a.dataset.id] }).catch(() => {}).finally(refreshCounts);
      close();
      const n = rows.find(x => x.id === a.dataset.id);
      if (n?.kind === 'platform_message') return openPlatformMessage(n.data?.message_id);
      go(a.getAttribute('href'));
    }));
  }

  btn.addEventListener('click', () => {
    if (!panel.hidden) return close();
    panel.hidden = false; btn.setAttribute('aria-expanded', 'true');
    document.addEventListener('click', outside, true); document.addEventListener('keydown', onKey);
    draw();
  });
}

// Compteurs à jour : après une réponse, au retour sur l'onglet, et toutes les 2 minutes
window.addEventListener('etm:counts', () => refreshCounts());
window.addEventListener('focus', () => refreshCounts());
if (!timer) timer = setInterval(() => { if (document.visibilityState === 'visible') refreshCounts(); }, 120000);
