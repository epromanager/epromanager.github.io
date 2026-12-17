// Disponibilités heure par heure — même fonctionnement que la plateforme Kensei.
//  - « Mes disponibilités » : grille éditable, pinceau, glisser pour peindre, clic sur un jour / une heure
//    pour remplir la colonne / la ligne, enregistrement automatique, copie de semaine. Le manager peut
//    saisir les disponibilités de ses joueurs.
//  - « Vue d'équipe » : X / N disponibles par créneau, détail au survol, joueurs pris en compte, staff en option.
//  - Administration : vue globale de toutes les équipes, filtrable par jeu et par équipe.
// Créneaux d'une heure en heure locale du navigateur (stockés en UTC).
import { sb, q, rpc } from '../core/api.js';
import { t, fmt } from '../core/i18n.js';
import { state, uid, activeTeams, directory, can, teamById } from '../core/store.js';
import { esc, icon, toast, loading, emptyState, confirmDialog, errorMessage, teamMark, help } from '../core/ui.js';
import { openEventForm } from '../core/events.js';
import { startOfWeek } from './planning.js';
import { orgHref } from '../app.js';
import { rosterOf as teamRoster } from './roster.js';

const ROSTER_ROLES = ['player', 'substitute'];
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const slotOf = (day, h) => { const s = new Date(day); s.setHours(h, 0, 0, 0); return s; };
const keyOf = (day, h) => slotOf(day, h).toISOString();
const weekDays = monday => [...Array(7)].map((_, i) => addDays(monday, i));
const hourLabel = h => `${String(h).padStart(2, '0')}h`;
const weekLabel = monday => `${fmt.date(monday)} – ${fmt.date(addDays(monday, 6))}`;
const sameDay = (a, b) => a.toDateString() === b.toDateString();

function hours() {
  const cfg = state.ctx?.org?.settings?.availability || {};
  const start = Math.max(0, Math.min(23, Number(cfg.start_hour ?? 10)));
  const end = Math.max(start + 1, Math.min(24, Number(cfg.end_hour ?? 24)));
  return Array.from({ length: end - start }, (_, i) => start + i);
}

async function fetchAvail(userIds, monday) {
  if (!userIds.length) return [];
  return q(sb.from('availability_slots').select('user_id, slot_start, status')
    .eq('org_id', state.ctx.org.id).in('user_id', userIds)
    .gte('slot_start', monday.toISOString()).lt('slot_start', addDays(monday, 7).toISOString()));
}

let tipEl = null;
function tip() {
  if (!tipEl) { tipEl = document.createElement('div'); tipEl.className = 'pf-tip'; tipEl.setAttribute('aria-hidden', 'true'); document.body.appendChild(tipEl); }
  return tipEl;
}
const hideTip = () => tipEl?.classList.remove('show');

// Une seule grille éditable à la fois : on prévient avant de quitter la page avec des cases non enregistrées
let pendingFlush = null;
window.addEventListener('beforeunload', e => { if (pendingFlush?.hasPending()) { e.preventDefault(); e.returnValue = ''; } });
let docPointerUp = null;

// ════════════════ Point d'entrée ════════════════
export async function render(el, r, opts = {}) {
  hideTip();
  if (opts.admin) return renderGlobal(el);
  const team = teamById(opts.teamId);
  await directory();
  const me = ROSTER_ROLES.includes(team.my_role) || !!team.my_role;
  const canEditOthers = can('roster.manage', team.id);
  const tabs = [];
  if (me || canEditOthers) tabs.push({ k: 'mine', l: canEditOthers && !me ? t('availability.enter_players') : t('availability.mine') });
  tabs.push({ k: 'team', l: t('availability.team') });
  let tab = tabs.some(x => x.k === r.params[0]) ? r.params[0] : (sessionStorage.getItem('etm_av_tab') || tabs[0].k);
  if (!tabs.some(x => x.k === tab)) tab = tabs[0].k;

  el.innerHTML = `
    <div class="page page--wide">
      <div class="page-head"><div><h1>${esc(t('availability.title'))}</h1><p>${esc(team.name)} · ${esc(t('availability.local_hours'))}</p></div></div>
      <nav class="tabs" id="avTabs" role="tablist">${tabs.map(x => `<button type="button" role="tab" data-t="${x.k}" class="${x.k === tab ? 'active' : ''}" aria-selected="${x.k === tab}">${esc(x.l)}</button>`).join('')}</nav>
      <div id="avBody"></div>
    </div>`;
  const body = el.querySelector('#avBody');
  const show = async k => {
    tab = k;
    sessionStorage.setItem('etm_av_tab', k);
    history.replaceState(null, '', orgHref('availability', k));
    el.querySelectorAll('#avTabs button').forEach(b => { b.classList.toggle('active', b.dataset.t === k); b.setAttribute('aria-selected', b.dataset.t === k); });
    body.innerHTML = loading();
    if (k === 'mine') await renderEditor(body, { team, canEditOthers, me });
    else await renderTeamView(body, { teams: [team], allowPlayerFilter: true });
  };
  el.querySelectorAll('#avTabs button').forEach(b => b.addEventListener('click', async () => {
    if (pendingFlush?.hasPending() && !(await pendingFlush.ensureSaved())) return;
    show(b.dataset.t);
  }));
  await show(tab);
}

// ════════════════ Éditeur individuel ════════════════
async function renderEditor(root, { team, canEditOthers, me }) {
  const members = canEditOthers ? teamRoster(team).filter(m => m.user_id !== uid()) : [];
  let userId = me ? uid() : (members[0]?.user_id || null);
  if (!userId) { root.innerHTML = `<section class="panel">${emptyState(t('availability.no_player'), t('availability.no_player_text'))}</section>`; return; }

  let monday = startOfWeek(new Date());
  let brush = 'available';
  const data = new Map();     // clé → statut enregistré
  const pending = new Map();  // clé → statut (null = effacer)
  let saveTimer = null;
  const HOURS = hours();
  const myName = state.profile?.display_name || '';

  root.innerHTML = `
    <section class="panel"><div class="panel__body">
      <div class="cal-toolbar">
        <div class="seg"><button type="button" id="avPrev" aria-label="${esc(t('planning.prev'))}">${icon('chevronLeft')}</button><button type="button" id="avToday">${esc(t('availability.this_week'))}</button><button type="button" id="avNext" aria-label="${esc(t('planning.next'))}">${icon('chevronRight')}</button></div>
        <strong class="cal-title" id="avWeek"></strong>
        <span class="spacer"></span>
        ${members.length ? `<label class="inline-field"><span>${esc(t('availability.player'))}</span><select class="input input--sm" id="avUser">
          ${me ? `<option value="${esc(uid())}">${esc(t('availability.me', { name: myName }))}</option>` : ''}
          ${members.map(m => `<option value="${esc(m.user_id)}">${esc(m.tm.ign || m.display_name)} · ${esc(t(`team_roles.${m.tm.team_role}`))}</option>`).join('')}
        </select></label>` : ''}
        <span class="pf-save-state" id="avSave" aria-live="polite"></span>
      </div>
      <div class="cal-toolbar">
        <div class="pf-brush" role="radiogroup" aria-label="${esc(t('availability.brush'))}">
          ${['available', 'maybe', 'unavailable', 'clear'].map(b => `<button type="button" data-b="${b}" role="radio" aria-checked="${b === brush}" class="${b === brush ? 'active' : ''}"><i class="pf-dot pf-dot--${b}"></i>${esc(t(`availability.brush_${b}`))}</button>`).join('')}
        </div>
        <span class="faint small hide-sm">${esc(t('availability.paint_hint'))}</span>
        <span class="spacer"></span>
        <button type="button" class="btn btn--sm" id="avCopyPrev">${icon('copy')}${esc(t('availability.copy_prev'))}</button>
        <button type="button" class="btn btn--sm" id="avCopyNext">${icon('chevronRight')}${esc(t('availability.copy_next'))}</button>
        <button type="button" class="btn btn--sm btn--ghost" id="avClear">${esc(t('availability.clear_week'))}</button>
      </div>
      <div class="pf-av-wrap"><div class="pf-av-grid" id="avGrid" style="--hours:${HOURS.length}"></div></div>
      <div class="pf-av-legend">
        <span><i class="pf-dot pf-dot--available"></i>${esc(t('availability.available'))}</span>
        <span><i class="pf-dot pf-dot--maybe"></i>${esc(t('availability.maybe'))}</span>
        <span><i class="pf-dot pf-dot--unavailable"></i>${esc(t('availability.unavailable'))}</span>
        <span><i class="pf-dot pf-dot--none"></i>${esc(t('availability.unset'))}</span>
        <span><i class="pf-dot pf-dot--dirty"></i>${esc(t('availability.dirty'))}</span>
      </div>
    </div></section>`;

  const grid = root.querySelector('#avGrid');
  const saveEl = root.querySelector('#avSave');
  function setSaveState(s, msg) {
    saveEl.className = `pf-save-state ${s}`;
    saveEl.innerHTML = s === 'saving' ? `<span class="spinner spinner--sm"></span>${esc(t('common.saving'))}`
      : s === 'saved' ? `${icon('tick')}${esc(t('common.saved'))}` : s === 'error' ? `${esc(msg || t('errors.generic'))} <button type="button" class="btn btn--sm" id="avRetry">${esc(t('common.retry'))}</button>` : '';
    root.querySelector('#avRetry')?.addEventListener('click', flush);
  }
  const statusOf = k => (pending.has(k) ? pending.get(k) : data.get(k)) || null;

  function draw() {
    const days = weekDays(monday);
    const now = new Date();
    root.querySelector('#avWeek').textContent = weekLabel(monday);
    let html = '<div class="pf-av-corner"></div>';
    days.forEach(d => {
      html += `<button type="button" class="pf-av-grid__head pf-av-grid__head--btn${sameDay(d, now) ? ' today' : ''}" data-col="${d.toISOString()}" title="${esc(t('availability.fill_day'))}">${esc(fmt.weekday(d))}<small>${d.getDate()}/${d.getMonth() + 1}</small></button>`;
    });
    for (const h of HOURS) {
      html += `<button type="button" class="pf-av-hour pf-av-hour--btn" data-row="${h}" title="${esc(t('availability.fill_hour'))}"><span>${hourLabel(h)}</span></button>`;
      for (const d of days) {
        const k = keyOf(d, h);
        const s = statusOf(k);
        const past = slotOf(d, h).getTime() + 3600e3 <= now.getTime();
        html += `<div role="img" class="pf-av-cell pf-av-cell--edit${pending.has(k) ? ' dirty' : ''}${past ? ' past' : ''}" data-k="${k}"${s ? ` data-s="${s}"` : ''} aria-label="${esc(`${fmt.dateLong(d)} ${hourLabel(h)} — ${s ? t(`availability.${s}`) : t('availability.unset')}`)}"></div>`;
      }
    }
    html += `<div class="pf-av-hour pf-av-hour--end" aria-hidden="true"><span>${hourLabel((HOURS[HOURS.length - 1] + 1) % 24)}</span></div>`;
    grid.innerHTML = html;
  }

  function paintCell(cell, status) {
    const k = cell.dataset.k;
    const value = status === 'clear' ? null : status;
    if ((data.get(k) || null) === value) pending.delete(k); else pending.set(k, value);
    if (value) cell.dataset.s = value; else delete cell.dataset.s;
    cell.classList.toggle('dirty', pending.has(k));
    scheduleSave();
  }
  function scheduleSave() {
    clearTimeout(saveTimer);
    if (pending.size) setSaveState('saving');
    saveTimer = setTimeout(flush, 700);
  }

  let inflight = null;
  async function flush() {
    clearTimeout(saveTimer);
    while (inflight) await inflight;
    if (!pending.size) return;
    inflight = doFlush();
    try { await inflight; } finally { inflight = null; }
  }
  async function ensureSaved() {
    if (pending.size || inflight) await flush();
    if (pending.size) { toast(t('availability.unsaved_warn'), 'error'); return false; }
    return true;
  }
  async function doFlush() {
    setSaveState('saving');
    const batch = new Map(pending);
    const who = userId;
    try {
      await rpc('save_availability', { p_org: state.ctx.org.id, p_slots: [...batch].map(([slot_start, status]) => ({ slot_start, status })), p_user: who === uid() ? null : who });
      if (who !== userId) return;
      for (const [k, s] of batch) {
        if (s) data.set(k, s); else data.delete(k);
        if (pending.get(k) === s) pending.delete(k);
      }
      grid.querySelectorAll('.pf-av-cell.dirty').forEach(c => { if (!pending.has(c.dataset.k)) c.classList.remove('dirty'); });
      setSaveState(pending.size ? 'saving' : 'saved');
      if (pending.size) scheduleSave();
    } catch (err) {
      setSaveState('error', errorMessage(err));
      toast(t('availability.not_saved', { msg: errorMessage(err) }), 'error');
    }
  }
  pendingFlush = { hasPending: () => pending.size > 0, ensureSaved };

  let loadSeq = 0;
  async function load() {
    const my = ++loadSeq;
    grid.innerHTML = `<div style="grid-column:1/-1">${loading()}</div>`;
    data.clear(); pending.clear();
    try {
      const rows = await fetchAvail([userId], monday);
      if (my !== loadSeq) return;
      rows.forEach(x => data.set(new Date(x.slot_start).toISOString(), x.status));
      setSaveState('');
    } catch (err) { toast(errorMessage(err), 'error'); }
    draw();
  }

  root.querySelectorAll('.pf-brush button').forEach(b => b.addEventListener('click', () => {
    brush = b.dataset.b;
    root.querySelectorAll('.pf-brush button').forEach(x => { x.classList.toggle('active', x === b); x.setAttribute('aria-checked', x === b); });
  }));

  // Peinture souris / tactile
  let painting = false, dragged = false, startCell = null;
  grid.addEventListener('pointerdown', e => {
    const cell = e.target.closest('.pf-av-cell--edit');
    if (!cell || e.button > 0) return;
    painting = true; dragged = false; startCell = cell;
    if (e.pointerType === 'mouse') e.preventDefault();
  });
  grid.addEventListener('pointermove', e => {
    if (!painting || e.pointerType !== 'mouse') return;
    const cell = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.pf-av-cell--edit');
    if (!cell) return;
    if (!dragged && cell !== startCell) { dragged = true; paintCell(startCell, brush); }
    if (dragged) paintCell(cell, brush);
  });
  const endPaint = e => {
    if (!painting) return;
    painting = false;
    if (!dragged && startCell && e.target.closest?.('.pf-av-cell--edit') === startCell) {
      const cur = statusOf(startCell.dataset.k);
      paintCell(startCell, cur === brush ? 'clear' : brush);
    }
    startCell = null;
  };
  if (docPointerUp) document.removeEventListener('pointerup', docPointerUp);
  docPointerUp = endPaint;
  document.addEventListener('pointerup', endPaint);
  grid.addEventListener('pointercancel', () => { painting = false; startCell = null; });

  grid.addEventListener('click', e => {
    const col = e.target.closest('[data-col]');
    const row = e.target.closest('[data-row]');
    if (col) { const d = new Date(col.dataset.col); grid.querySelectorAll('.pf-av-cell--edit').forEach(c => { if (sameDay(new Date(c.dataset.k), d)) paintCell(c, brush); }); }
    if (row) grid.querySelectorAll('.pf-av-cell--edit').forEach(c => { if (new Date(c.dataset.k).getHours() === Number(row.dataset.row)) paintCell(c, brush); });
  });

  const goWeek = async m => { if (await ensureSaved()) { monday = m; load(); } };
  root.querySelector('#avPrev').addEventListener('click', () => goWeek(addDays(monday, -7)));
  root.querySelector('#avNext').addEventListener('click', () => goWeek(addDays(monday, 7)));
  root.querySelector('#avToday').addEventListener('click', () => goWeek(startOfWeek(new Date())));
  root.querySelector('#avUser')?.addEventListener('change', async e => {
    if (!(await ensureSaved())) { e.target.value = userId; return; }
    userId = e.target.value; load();
  });

  async function copyWeek(fromMonday, toMonday) {
    const src = await fetchAvail([userId], fromMonday);
    const srcMap = new Map(src.map(x => { const d = new Date(x.slot_start); return [`${(d.getDay() + 6) % 7}|${d.getHours()}`, x.status]; }));
    const target = sameDay(toMonday, monday) ? data : new Map((await fetchAvail([userId], toMonday)).map(x => [new Date(x.slot_start).toISOString(), x.status]));
    if (target.size && !(await confirmDialog({ title: t('availability.replace_week'), text: t('availability.replace_week_text', { week: weekLabel(toMonday) }), confirm: t('availability.replace') }))) return false;
    const slots = [];
    weekDays(toMonday).forEach((d, i) => HOURS.forEach(h => {
      const s = srcMap.get(`${i}|${h}`) || null;
      const k = keyOf(d, h);
      if (s) slots.push({ slot_start: k, status: s });
      else if (target.has(k)) slots.push({ slot_start: k, status: null });
    }));
    if (!slots.some(s => s.status)) { toast(t('availability.nothing_to_copy'), 'info'); return false; }
    setSaveState('saving');
    try {
      await rpc('save_availability', { p_org: state.ctx.org.id, p_slots: slots, p_user: userId === uid() ? null : userId });
      toast(t('availability.copied'));
      return true;
    } catch (err) { setSaveState('error', errorMessage(err)); toast(errorMessage(err), 'error'); return false; }
  }
  root.querySelector('#avCopyPrev').addEventListener('click', async () => {
    if (!(await ensureSaved())) return;
    if (await copyWeek(addDays(monday, -7), monday)) load();
  });
  root.querySelector('#avCopyNext').addEventListener('click', async () => {
    if (!(await ensureSaved())) return;
    if (await copyWeek(monday, addDays(monday, 7))) { monday = addDays(monday, 7); load(); }
  });
  root.querySelector('#avClear').addEventListener('click', async () => {
    if (!(await confirmDialog({ title: t('availability.clear_week'), text: t('availability.clear_week_text', { week: weekLabel(monday) }), confirm: t('availability.clear'), danger: true }))) return;
    grid.querySelectorAll('.pf-av-cell--edit').forEach(c => { if (statusOf(c.dataset.k)) paintCell(c, 'clear'); });
    flush();
  });

  await load();
}

// ════════════════ Vue agrégée (une ou plusieurs équipes) ════════════════
async function renderTeamView(root, { teams, allowPlayerFilter, multi = false }) {
  let monday = startOfWeek(new Date());
  let includeStaff = sessionStorage.getItem('etm_av_staff') === '1';
  const excluded = new Set();
  const HOURS = hours();
  await directory();
  const canPlan = teams.length === 1 && can('events.manage', teams[0].id);

  root.innerHTML = `
    <section class="panel"><div class="panel__body">
      <div class="cal-toolbar">
        <div class="seg"><button type="button" id="tvPrev" aria-label="${esc(t('planning.prev'))}">${icon('chevronLeft')}</button><button type="button" id="tvToday">${esc(t('availability.this_week'))}</button><button type="button" id="tvNext" aria-label="${esc(t('planning.next'))}">${icon('chevronRight')}</button></div>
        <strong class="cal-title" id="tvWeek"></strong>
        <span class="spacer"></span>
        <label class="switch"><input type="checkbox" id="tvStaff"${includeStaff ? ' checked' : ''}><span class="switch__ui"></span><span>${esc(t('availability.include_staff'))}</span></label>
      </div>
      <div id="tvFilter"></div>
      <div class="pf-av-legend pf-av-legend--top">
        <span><i class="pf-dot pf-dot--available"></i>${esc(t('availability.players_available'))}</span>
        <span><i class="pf-dot pf-dot--maybe"></i>${esc(t('availability.maybe'))}</span>
        <span><i class="pf-dot pf-dot--unavailable"></i>${esc(t('availability.unavailable'))}</span>
        <span><i class="pf-dot pf-dot--none"></i>${esc(t('availability.unset'))}</span>
        <span class="faint small">${esc(t(canPlan ? 'availability.hover_plan' : 'availability.hover'))}</span>
      </div>
      <div id="tvGrids"></div>
    </div></section>`;

  const rosterOf = team => teamRoster(team).filter(m => includeStaff || ROSTER_ROLES.includes(m.tm.team_role));
  const nameOf = m => m.tm.ign || m.display_name;

  function drawFilter() {
    const box = root.querySelector('#tvFilter');
    if (!allowPlayerFilter || teams.length !== 1) { box.innerHTML = ''; return; }
    const roster = rosterOf(teams[0]);
    if (!roster.length) { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="cal-toolbar pf-av-filter"><span class="faint small">${esc(t('availability.counted'))}</span>
      ${roster.map(m => `<button type="button" class="chip chip--toggle${excluded.has(m.user_id) ? '' : ' is-on'}" data-u="${esc(m.user_id)}" aria-pressed="${!excluded.has(m.user_id)}">${esc(nameOf(m))}</button>`).join('')}
    </div>`;
    box.querySelectorAll('[data-u]').forEach(b => b.addEventListener('click', () => {
      excluded.has(b.dataset.u) ? excluded.delete(b.dataset.u) : excluded.add(b.dataset.u);
      drawFilter(); load();
    }));
  }

  let map = new Map();
  let loadSeq = 0;
  async function load() {
    const my = ++loadSeq;
    root.querySelector('#tvWeek').textContent = weekLabel(monday);
    const grids = root.querySelector('#tvGrids');
    grids.innerHTML = loading();
    const ids = new Set();
    teams.forEach(tm => rosterOf(tm).forEach(m => ids.add(m.user_id)));
    let rows = [];
    try { rows = await fetchAvail([...ids], monday); }
    catch (err) { if (my === loadSeq) grids.innerHTML = `<p class="faint">${esc(errorMessage(err))}</p>`; return; }
    if (my !== loadSeq) return;
    map = new Map(rows.map(x => [`${x.user_id}|${new Date(x.slot_start).toISOString()}`, x.status]));
    grids.innerHTML = teams.map(team => {
      const roster = rosterOf(team).filter(m => !excluded.has(m.user_id));
      const title = multi ? `<div class="pf-av-team__title">${teamMark(team, 26)}<strong>${esc(team.name)}</strong><span class="faint small">${esc(team.game.name)} · ${esc(t('availability.n_players', { n: roster.length }))}</span></div>` : '';
      if (!roster.length) return `<div class="pf-av-team">${title}${emptyState(t('availability.nobody'), t('availability.nobody_text'))}</div>`;
      return `<div class="pf-av-team">${title}<div class="pf-av-wrap"><div class="pf-av-grid">${aggGrid(team, roster)}</div></div></div>`;
    }).join('');
  }

  function aggGrid(team, roster) {
    const days = weekDays(monday);
    const now = new Date();
    let html = '<div class="pf-av-corner"></div>';
    days.forEach(d => { html += `<div class="pf-av-grid__head${sameDay(d, now) ? ' today' : ''}">${esc(fmt.weekday(d))}<small>${d.getDate()}/${d.getMonth() + 1}</small></div>`; });
    const total = roster.length;
    for (const h of HOURS) {
      html += `<div class="pf-av-hour"><span>${hourLabel(h)}</span></div>`;
      for (const d of days) {
        const k = keyOf(d, h);
        let a = 0, y = 0, u = 0;
        roster.forEach(m => { const s = map.get(`${m.user_id}|${k}`); if (s === 'available') a++; else if (s === 'maybe') y++; else if (s === 'unavailable') u++; });
        const n = total - a - y - u;
        const level = a ? (a === total ? 'full' : 'some') : y ? 'maybe' : u ? 'none' : 'empty';
        html += `<div role="img" class="pf-av-cell pf-av-cell--agg pf-av-cell--${level}" data-team="${esc(team.id)}" data-k="${k}" style="--r:${(a / total).toFixed(2)}"${canPlan ? ' tabindex="0" role="button"' : ''}
          aria-label="${esc(`${fmt.dateLong(d)} ${hourLabel(h)} : ${a} / ${total}${y ? ` · ${t('availability.maybe')} ${y}` : ''}`)}">
          <span class="n">${a} / ${total}${y ? `<em title="${esc(t('availability.maybe'))}">+${y}</em>` : ''}</span>
          <span class="bar"><b class="g" style="width:${(a / total) * 100}%"></b><b class="y" style="width:${(y / total) * 100}%"></b><b class="r" style="width:${(u / total) * 100}%"></b><b class="x" style="width:${(n / total) * 100}%"></b></span>
        </div>`;
      }
    }
    html += `<div class="pf-av-hour pf-av-hour--end" aria-hidden="true"><span>${hourLabel((HOURS[HOURS.length - 1] + 1) % 24)}</span></div>`;
    return html;
  }

  const grids = root.querySelector('#tvGrids');
  grids.addEventListener('mouseover', e => {
    const cell = e.target.closest('.pf-av-cell--agg');
    if (!cell) return;
    const team = teams.find(x => x.id === cell.dataset.team);
    const roster = rosterOf(team).filter(m => !excluded.has(m.user_id));
    const groups = { available: [], maybe: [], unavailable: [], none: [] };
    roster.forEach(m => groups[map.get(`${m.user_id}|${cell.dataset.k}`) || 'none'].push(nameOf(m)));
    const list = arr => `<ul>${arr.length ? arr.map(x => `<li>${esc(x)}</li>`).join('') : `<li>${esc(t('availability.none'))}</li>`}</ul>`;
    const s = new Date(cell.dataset.k);
    const tp = tip();
    tp.innerHTML = `<strong class="pf-tip__h">${esc(fmt.weekday(s))} ${s.getDate()}/${s.getMonth() + 1} — ${hourLabel(s.getHours())}</strong>
      <p class="g">${esc(t('availability.available'))} (${groups.available.length})</p>${list(groups.available)}
      ${groups.maybe.length ? `<p class="y">${esc(t('availability.maybe'))} (${groups.maybe.length})</p>${list(groups.maybe)}` : ''}
      <p class="r">${esc(t('availability.unavailable'))} (${groups.unavailable.length})</p>${list(groups.unavailable)}
      <p class="n">${esc(t('availability.unset'))} (${groups.none.length})</p>${list(groups.none)}`;
    const rc = cell.getBoundingClientRect();
    tp.classList.add('show');
    const tw = tp.offsetWidth, th = tp.offsetHeight;
    let left = rc.right + 8;
    if (left + tw > window.innerWidth - 8) left = rc.left - tw - 8;
    tp.style.left = `${Math.max(8, left)}px`;
    tp.style.top = `${Math.max(8, Math.min(rc.top, window.innerHeight - th - 8))}px`;
  });
  grids.addEventListener('mouseleave', hideTip);
  grids.addEventListener('mouseout', e => { if (!e.relatedTarget?.closest?.('.pf-av-cell--agg')) hideTip(); });
  if (canPlan) {
    const plan = cell => { hideTip(); openEventForm({ start: new Date(cell.dataset.k), teamId: teams[0].id, onSaved: load }); };
    grids.addEventListener('click', e => { const c = e.target.closest('.pf-av-cell--agg'); if (c) plan(c); });
    grids.addEventListener('keydown', e => { const c = e.target.closest('.pf-av-cell--agg'); if (c && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); plan(c); } });
  }

  root.querySelector('#tvPrev').addEventListener('click', () => { monday = addDays(monday, -7); load(); });
  root.querySelector('#tvNext').addEventListener('click', () => { monday = addDays(monday, 7); load(); });
  root.querySelector('#tvToday').addEventListener('click', () => { monday = startOfWeek(new Date()); load(); });
  root.querySelector('#tvStaff').addEventListener('change', e => { includeStaff = e.target.checked; sessionStorage.setItem('etm_av_staff', includeStaff ? '1' : '0'); drawFilter(); load(); });

  drawFilter();
  await load();
}

// ════════════════ Vue globale (administration) ════════════════
async function renderGlobal(el) {
  const teams = activeTeams().filter(x => can('availability.view', x.id) || can('availability.view'));
  const games = [...new Map(teams.map(x => [x.game.id, x.game])).values()];
  let game = 'all', teamId = 'all';
  el.innerHTML = `
    <div class="page page--wide">
      <div class="page-head"><div><h1>${esc(t('availability.global'))} ${help(t('availability.global_help'))}</h1><p>${esc(t('availability.subtitle_admin'))}</p></div></div>
      <div class="cal-toolbar">
        <select class="input input--sm" id="gvGame" aria-label="${esc(t('availability.filter_game'))}" style="width:auto"><option value="all">${esc(t('availability.all_games'))}</option>${games.map(g => `<option value="${esc(g.id)}">${esc(g.name)}</option>`).join('')}</select>
        <select class="input input--sm" id="gvTeam" aria-label="${esc(t('availability.filter_team'))}" style="width:auto"></select>
      </div>
      <div id="gvBody"></div>
    </div>`;
  function fillTeams() {
    const list = teams.filter(x => game === 'all' || x.game.id === game);
    if (!list.some(x => x.id === teamId)) teamId = 'all';
    el.querySelector('#gvTeam').innerHTML = `<option value="all">${esc(t('availability.all_teams', { n: list.length }))}</option>`
      + list.map(x => `<option value="${esc(x.id)}"${x.id === teamId ? ' selected' : ''}>${esc(x.name)}</option>`).join('');
  }
  async function draw() {
    const list = teams.filter(x => (game === 'all' || x.game.id === game) && (teamId === 'all' || x.id === teamId));
    const body = el.querySelector('#gvBody');
    if (!list.length) { body.innerHTML = `<section class="panel">${emptyState(t('availability.no_team'), t('availability.no_team_text'))}</section>`; return; }
    await renderTeamView(body, { teams: list, allowPlayerFilter: true, multi: true });
  }
  el.querySelector('#gvGame').addEventListener('change', e => { game = e.target.value; fillTeams(); draw(); });
  el.querySelector('#gvTeam').addEventListener('change', e => { teamId = e.target.value; draw(); });
  fillTeams();
  await draw();
}
