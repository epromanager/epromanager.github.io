// Planning : semaine / mois, filtres par équipe et catégorie
import { t, fmt } from '../core/i18n.js';
import { state, can, activeTeams, categories } from '../core/store.js';
import { esc, icon, safeColor, loading } from '../core/ui.js';
import { listEvents, colorOf, openEventDetails, openEventForm, openEventById, rsvpButtons, bindRsvp, myPart, isOpen, responsePill } from '../core/events.js';

const H_START = 8, H_END = 24, ROW = 48;   // grille de 8h à minuit, 48 px / heure

export function startOfWeek(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const sameDay = (a, b) => a.toDateString() === b.toDateString();

export async function render(el, r, opts = {}) {
  const fixedTeam = opts.teamId || null;   // utilisé depuis la page d'une équipe
  let view = sessionStorage.getItem('etm_cal_view') || 'week';
  let anchor = new Date();
  let teamFilter = fixedTeam || r.query?.get?.('team') || '';
  let catFilter = '';
  const canCreate = fixedTeam ? can('events.manage', fixedTeam) : (can('events.manage') || activeTeams().some(x => x.perms.includes('events.manage')));

  el.innerHTML = opts.embedded ? '<div id="cal"></div>' : `
    <div class="page">
      <div class="page-head"><div><h1>${esc(t('planning.title'))}</h1><p>${esc(t(fixedTeam ? 'planning.subtitle_team' : 'planning.subtitle'))}</p></div>
        <div class="page-head__actions">${canCreate ? `<button class="btn btn--primary" id="newEv">${icon('plus')}${esc(t('events.new'))}</button>` : ''}</div></div>
      <div id="cal"></div>
    </div>`;
  const box = el.querySelector('#cal');
  await categories();

  async function draw() {
    box.innerHTML = loading();
    const from = view === 'month' ? startOfWeek(new Date(anchor.getFullYear(), anchor.getMonth(), 1)) : startOfWeek(anchor);
    const to = view === 'week' ? addDays(from, 7) : view === 'list' ? addDays(from, 28) : addDays(from, 42);
    let events = await listEvents(from, to, teamFilter || null);
    if (catFilter) events = events.filter(e => e.category_id === catFilter);
    const title = view === 'month' ? fmt.month(anchor)
      : `${fmt.date(from, { day: 'numeric', month: 'short' })} – ${fmt.date(addDays(to, -1), { day: 'numeric', month: 'short', year: 'numeric' })}`;

    box.innerHTML = `
      <div class="cal-toolbar">
        <div class="seg"><button data-nav="-1" aria-label="${esc(t('planning.prev'))}">${icon('chevronLeft')}</button>
          <button data-nav="0">${esc(t('planning.today'))}</button>
          <button data-nav="1" aria-label="${esc(t('planning.next'))}">${icon('chevronRight')}</button></div>
        <span class="cal-title">${esc(title)}</span>
        <span class="spacer"></span>
        ${fixedTeam ? '' : `<select class="input" id="teamF" aria-label="${esc(t('planning.all_teams'))}" style="width:auto;height:34px"><option value="">${esc(t('planning.all_teams'))}</option>
          ${activeTeams().map(x => `<option value="${esc(x.id)}"${teamFilter === x.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`}
        <select class="input" id="catF" aria-label="${esc(t('planning.all_categories'))}" style="width:auto;height:34px"><option value="">${esc(t('planning.all_categories'))}</option>
          ${state.categories.map(c => `<option value="${esc(c.id)}"${catFilter === c.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
        <div class="seg"><button data-view="week" class="${view === 'week' ? 'active' : ''}">${esc(t('planning.week'))}</button>
          <button data-view="month" class="${view === 'month' ? 'active' : ''}">${esc(t('planning.month'))}</button>
          <button data-view="list" class="${view === 'list' ? 'active' : ''}">${esc(t('planning.list'))}</button></div>
      </div>
      ${view === 'week' ? week(from, events) : view === 'month' ? month(from, events) : agenda(from, events)}
      <div class="legend" style="margin-top:12px">${state.categories.map(c => `<span><i style="--c:${safeColor(c.color)}"></i>${esc(c.name)}</span>`).join('')}</div>`;

    // Fait défiler la grille vers le premier événement de la semaine (ou 17 h)
    const wrap = box.querySelector('.week-wrap');
    if (wrap) {
      const first = events.filter(e => e.status !== 'cancelled').map(e => new Date(e.starts_at).getHours()).sort((a, b) => a - b)[0];
      wrap.scrollTop = Math.max(0, ((first ?? 17) - H_START - 1) * ROW);
    }
    box.querySelectorAll('[data-nav]').forEach(b => b.addEventListener('click', () => {
      const n = Number(b.dataset.nav);
      anchor = n === 0 ? new Date() : view === 'week' ? addDays(anchor, 7 * n) : view === 'list' ? addDays(anchor, 28 * n) : new Date(anchor.getFullYear(), anchor.getMonth() + n, 1);
      draw();
    }));
    box.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => { view = b.dataset.view; sessionStorage.setItem('etm_cal_view', view); draw(); }));
    box.querySelector('#teamF')?.addEventListener('change', e => { teamFilter = e.target.value; draw(); });
    box.querySelector('#catF').addEventListener('change', e => { catFilter = e.target.value; draw(); });
    box.querySelectorAll('[data-ev]:not(.rsvp)').forEach(b => b.addEventListener('click', e => {
      if (e.target.closest('.rsvp')) return;
      e.stopPropagation(); openEventDetails(events.find(x => x.id === b.dataset.ev), draw);
    }));
    bindRsvp(box, () => { draw(); window.dispatchEvent(new Event('etm:counts')); });
    if (canCreate) {
      box.querySelectorAll('.week__col').forEach(col => col.addEventListener('click', e => {
        if (e.target.closest('[data-ev]')) return;
        const rect = col.getBoundingClientRect();
        const h = Math.max(H_START, Math.min(H_END - 1, H_START + Math.floor((e.clientY - rect.top) / ROW)));
        const d = new Date(col.dataset.day); d.setHours(h, 0, 0, 0);
        openEventForm({ start: d, teamId: teamFilter || null, onSaved: draw });
      }));
      box.querySelectorAll('.month__day').forEach(day => day.addEventListener('dblclick', () => {
        const d = new Date(day.dataset.day); d.setHours(20, 0, 0, 0);
        openEventForm({ start: d, teamId: teamFilter || null, onSaved: draw });
      }));
    }
  }

  function week(from, events) {
    const days = [...Array(7)].map((_, i) => addDays(from, i));
    const today = new Date();
    let html = `<div class="week-wrap"><div class="week"><div class="week__corner"></div>`;
    html += days.map(d => `<div class="week__dh${sameDay(d, today) ? ' today' : ''}">${esc(fmt.weekday(d))}<b>${d.getDate()}</b></div>`).join('');
    html += `<div class="week__hours">${[...Array(H_END - H_START)].map((_, i) => `<div class="week__h">${String(H_START + i).padStart(2, '0')}:00</div>`).join('')}</div>`;
    for (const d of days) {
      const dayEnd = addDays(d, 1);
      const evs = events.filter(e => new Date(e.starts_at) < dayEnd && new Date(e.ends_at) > d);
      html += `<div class="week__col${sameDay(d, today) ? ' today' : ''}${canCreate ? ' week__col--click' : ''}" data-day="${d.toISOString()}" style="height:${(H_END - H_START) * ROW}px">`;
      // Événements qui se chevauchent : répartis en colonnes côte à côte
      const lanes = []; const laneOf = new Map(); let group = []; let groupEnd = 0; const groups = [];
      for (const e of [...evs].sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at))) {
        const st = +new Date(e.starts_at), en = +new Date(e.ends_at);
        if (group.length && st >= groupEnd) { groups.push(group); group = []; lanes.length = 0; }
        let li = lanes.findIndex(end => end <= st);
        if (li === -1) { li = lanes.length; lanes.push(en); } else lanes[li] = en;
        laneOf.set(e.id, li); group.push(e); groupEnd = Math.max(groupEnd, en);
      }
      if (group.length) groups.push(group);
      const width = new Map();
      groups.forEach(g => { const n = Math.max(...g.map(e => laneOf.get(e.id))) + 1; g.forEach(e => width.set(e.id, n)); });
      for (const e of evs) {
        const n = width.get(e.id) || 1, li = laneOf.get(e.id) || 0;
        const s = Math.max(new Date(e.starts_at), new Date(d.getTime() + H_START * 3600e3));
        const en = Math.min(new Date(e.ends_at), dayEnd);
        const top = ((s - d) / 3600e3 - H_START) * ROW;
        const hgt = Math.max(22, ((en - s) / 3600e3) * ROW - 2);
        if (top + hgt < 0) continue;
        html += `<button class="ev${e.status === 'cancelled' ? ' cancelled' : ''}" data-ev="${esc(e.id)}" style="top:${Math.max(0, top)}px;height:${hgt}px;--c:${colorOf(e)};left:calc(${(li / n) * 100}% + 3px);right:auto;width:calc(${100 / n}% - 6px)">
          <b>${esc(e.title)}</b><span class="num">${esc(fmt.time(e.starts_at))}–${esc(fmt.time(e.ends_at))}</span></button>`;
      }
      if (sameDay(d, today)) {
        const top = (today.getHours() + today.getMinutes() / 60 - H_START) * ROW;
        if (top > 0) html += `<div class="now-line" style="top:${top}px"></div>`;
      }
      html += '</div>';
    }
    return `${html}</div></div>`;
  }

  function month(from, events) {
    const today = new Date();
    const m = anchor.getMonth();
    let html = '<div class="month">';
    html += [...Array(7)].map((_, i) => `<div class="month__dow">${esc(fmt.weekday(addDays(from, i)))}</div>`).join('');
    for (let i = 0; i < 42; i++) {
      const d = addDays(from, i);
      const evs = events.filter(e => sameDay(new Date(e.starts_at), d));
      html += `<div class="month__day${d.getMonth() !== m ? ' out' : ''}${sameDay(d, today) ? ' today' : ''}" data-day="${d.toISOString()}">
        <span class="month__n">${d.getDate()}</span>
        ${evs.slice(0, 3).map(e => `<button class="chip-ev" data-ev="${esc(e.id)}" style="--c:${colorOf(e)}">${esc(fmt.time(e.starts_at))} ${esc(e.title)}</button>`).join('')}
        ${evs.length > 3 ? `<span class="faint small">+${evs.length - 3}</span>` : ''}</div>`;
    }
    return `${html}</div>`;
  }

  // Vue liste : les 4 semaines à venir, jour par jour, avec les réponses
  function agenda(from, events) {
    const days = [...Array(28)].map((_, i) => addDays(from, i));
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const html = days.map(d => {
      const evs = events.filter(e => sameDay(new Date(e.starts_at), d));
      if (!evs.length) return '';
      return `<section class="aglist__day${sameDay(d, new Date()) ? ' today' : ''}${d < today ? ' past' : ''}">
        <h3 class="aglist__date"><span>${esc(fmt.weekday(d))}</span><b>${d.getDate()}</b><small>${esc(fmt.date(d, { month: 'long' }))}</small></h3>
        <ul class="aglist__list">${evs.map(e => {
          const me = myPart(e);
          const yes = e.participants.filter(p => p.response === 'accepted' || p.response === 'late').length;
          const pend = e.participants.filter(p => p.response === 'pending').length;
          return `<li class="aglist__ev${e.status === 'cancelled' ? ' cancelled' : ''}" data-ev="${esc(e.id)}" tabindex="0" style="--c:${colorOf(e)}">
            <div class="aglist__time num">${esc(fmt.time(e.starts_at))}<small>${esc(fmt.time(e.ends_at))}</small></div>
            <div class="aglist__main"><strong>${esc(e.title)}</strong>
              <div class="list__meta">${e.status === 'cancelled' ? `<span class="pill pill--bad">${esc(t('events.status.cancelled'))}</span>` : ''}
                <span>${icon('users')} ${esc(t('events.confirmed_n', { yes, n: e.participants.length }))}</span>
                ${e.can_manage && pend && isOpen(e) ? `<span class="warn-txt">${esc(t('events.pending_n', { n: pend }))}</span>` : ''}
                ${e.location ? `<span>${esc(e.location)}</span>` : ''}</div></div>
            <div class="aglist__me">${me ? (isOpen(e) ? rsvpButtons(e) : responsePill(me.response)) : ''}</div>
          </li>`;
        }).join('')}</ul></section>`;
    }).join('');
    return `<div class="aglist">${html || `<div class="empty"><p class="empty__title">${esc(t('planning.list_empty'))}</p></div>`}</div>`;
  }

  el.querySelector('#newEv')?.addEventListener('click', () => openEventForm({ teamId: teamFilter || null, onSaved: draw }));
  await draw();
  // Lien direct vers un événement (notification, Discord) : #/…/planning?ev=<id>&d=<date>
  const evId = r.query?.get?.('ev');
  if (evId && /^[0-9a-f-]{36}$/.test(evId)) openEventById(evId, r.query.get('d'), draw);
  box.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches?.('.aglist__ev')) e.target.click(); });
  return { refresh: draw };
}
