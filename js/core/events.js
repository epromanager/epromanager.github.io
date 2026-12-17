// Événements : chargement, convocations (présent / en retard / absent), fiche détaillée,
// formulaire avec les dispos des convoqués (partagé par planning, accueil, équipe)
import { rpc } from './api.js';
import { t, fmt } from './i18n.js';
import { state, categories, directory, person, teamById, teamsWith, can, uid } from './store.js';
import { esc, icon, avatar, safeUrl, safeColor, openModal, closeModal, confirmDialog, busy, formData, toast, toastError, toLocalInput, fromLocalInput, teamMark } from './ui.js';
import { richView } from './rich.js';

export const listEvents = (from, to, teamId = null) =>
  rpc('list_events', { p_org: state.ctx.org.id, p_from: new Date(from).toISOString(), p_to: new Date(to).toISOString(), p_team: teamId });

export const catOf = ev => state.categories?.find(c => c.id === ev.category_id) || null;
export const colorOf = ev => safeColor(catOf(ev)?.color, '#64748B');
export const myPart = ev => ev.participants?.find(p => p.user_id === uid()) || null;
export const isOver = ev => new Date(ev.ends_at) < new Date();
export const isOpen = ev => ev.status !== 'cancelled' && !isOver(ev);

// Réponses proposées (« peut-être » reste lisible pour les anciennes réponses)
export const RESPONSES = ['accepted', 'late', 'declined'];
const R_ICON = { accepted: 'tick', late: 'clock', declined: 'x', maybe: 'circle', pending: 'circle' };
export const responsePill = (r, note = '') =>
  `<span class="rpill rpill--${esc(r)}">${icon(R_ICON[r] || 'circle')}${esc(t(`events.rsvp.${r}`))}</span>${note ? `<small class="rnote" title="${esc(note)}">« ${esc(note)} »</small>` : ''}`;

export function rsvpButtons(ev, { label = false } = {}) {
  const me = myPart(ev);
  if (!me || !isOpen(ev)) return '';
  return `<div class="rsvp" data-ev="${esc(ev.id)}" role="group" aria-label="${esc(t('events.your_answer'))}">
    ${label ? `<span class="rsvp__label">${esc(t('events.your_answer'))}</span>` : ''}
    ${RESPONSES.map(r => `<button type="button" data-r="${r}" class="${me.response === r ? 'on' : ''}" aria-pressed="${me.response === r}">${icon(R_ICON[r])}${esc(t(`events.rsvp.${r}`))}</button>`).join('')}
    ${me.note && me.response !== 'accepted' ? `<small class="rnote">« ${esc(me.note)} »</small>` : ''}</div>`;
}

/** Fenêtre « pourquoi ? » pour un retard ou une absence. Renvoie la raison (peut être vide) ou null si annulé. */
export function reasonDialog(kind, current = '') {
  const quick = t(`events.reason.quick_${kind}`).split('|');
  return new Promise(resolve => {
    let done = false;
    const m = openModal({
      title: t(`events.reason.title_${kind}`),
      body: `<form class="form" id="rsForm" novalidate>
        <p class="muted small">${esc(t(`events.reason.help_${kind}`))}</p>
        <div class="chips-quick">${quick.map(q => `<button type="button" class="chip-q" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>
        <label class="field"><span>${esc(t('events.reason.label'))}</span>
          <input name="note" maxlength="140" value="${esc(current)}" placeholder="${esc(t(`events.reason.ph_${kind}`))}" autofocus></label>
      </form>`,
      footer: `<button class="btn btn--ghost" data-close>${esc(t('common.cancel'))}</button>
               <button class="btn btn--primary" data-ok>${esc(t(`events.reason.send_${kind}`))}</button>`,
      onClose: () => { if (!done) resolve(null); },
    });
    const input = m.querySelector('[name=note]');
    m.querySelectorAll('[data-q]').forEach(b => b.addEventListener('click', () => { input.value = b.dataset.q; input.focus(); }));
    const ok = () => { done = true; const v = input.value.trim(); closeModal(); resolve(v); };
    m.querySelector('[data-ok]').addEventListener('click', ok);
    m.querySelector('#rsForm').addEventListener('submit', e => { e.preventDefault(); ok(); });
  });
}

/** Enregistre une réponse (avec la raison si besoin). Renvoie true si c'est fait. */
export async function answer(evId, response, currentNote = '') {
  let note = null;
  if (response === 'late' || response === 'declined') {
    note = await reasonDialog(response, currentNote);
    if (note === null) return false;
  }
  try {
    await rpc('respond_event', { p_event: evId, p_response: response, p_note: note });
    toast(t(`events.answered.${response}`));
    return true;
  } catch (err) { toastError(err); return false; }
}

// Branche les boutons de réponse dans un conteneur
export function bindRsvp(root, onDone) {
  root.querySelectorAll('.rsvp button[data-r]').forEach(b => b.addEventListener('click', async e => {
    e.stopPropagation();
    const box = b.closest('.rsvp');
    const note = box.querySelector('.rnote')?.textContent.replace(/^« | »$/g, '') || '';
    if (await answer(box.dataset.ev, b.dataset.r, note)) {
      box.querySelectorAll('button[data-r]').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
      onDone?.();
    }
  }));
}

// ── Dispos des personnes sur un créneau ──────────────────────────
/** { user_id → 'available' | 'partial' | 'maybe' | 'unavailable' | 'unknown' } */
export async function availabilityOn(from, to, users) {
  const out = new Map();
  if (!users.length || new Date(to) <= new Date(from) || new Date(to) - new Date(from) > 3 * 864e5) return out;
  const rows = await rpc('event_availability', { p_org: state.ctx.org.id, p_from: new Date(from).toISOString(), p_to: new Date(to).toISOString(), p_users: users });
  for (const r of rows) {
    const maybe = r.maybe || 0;
    const s = r.available >= r.total && r.total > 0 ? 'available'
      : r.available > 0 ? 'partial'
      : maybe > 0 ? 'maybe'
      : r.unavailable > 0 ? 'unavailable'
      : 'unknown';
    out.set(r.user_id, s);
  }
  return out;
}
export const avDot = (status = 'unknown') =>
  `<span class="avdot avdot--${esc(status)}" title="${esc(t(`events.av.${status}`))}"><i></i>${esc(t(`events.av.${status}`))}</span>`;

const teamNames = ev => ev.team_ids.map(id => teamById(id)?.name).filter(Boolean).join(', ') || t('events.org_wide');

// ── Fiche d'un événement ─────────────────────────────────────────
export async function openEventDetails(ev, onChange) {
  await Promise.all([directory(), categories()]);
  const cat = catOf(ev);
  const past = isOver(ev);
  const open = isOpen(ev);
  const me = myPart(ev);
  const link = safeUrl(ev.link_url);
  const n = r => ev.participants.filter(p => p.response === r).length;
  const counts = { accepted: n('accepted'), late: n('late'), declined: n('declined'), pending: n('pending') + n('maybe') };
  const total = ev.participants.length || 1;
  const av = await availabilityOn(ev.starts_at, ev.ends_at, ev.participants.map(p => p.user_id)).catch(() => new Map());

  const order = { accepted: 0, late: 1, maybe: 2, pending: 3, declined: 4 };
  const rows = ev.participants
    .map(p => ({ ...p, who: person(p.user_id) }))
    .sort((a, b) => (order[a.response] - order[b.response]) || (a.who?.display_name || '').localeCompare(b.who?.display_name || ''))
    .map(p => `
      <div class="prow">
        <div class="person">${avatar(p.who, 28)}<div class="person__txt"><strong>${esc(p.who?.display_name || '—')}</strong>
          ${p.user_id === uid() ? `<small>${esc(t('events.you'))}</small>` : ''}</div></div>
        <div class="prow__av">${avDot(av.get(p.user_id) || 'unknown')}</div>
        <div class="prow__r">${responsePill(p.response, p.note || '')}</div>
        ${ev.can_manage && past ? `<div class="att" data-user="${esc(p.user_id)}">${['present', 'late', 'absent'].map(a =>
          `<button type="button" data-a="${a}" class="${p.attendance === a ? 'on' : ''}">${esc(t(`events.attendance.${a}`))}</button>`).join('')}</div>` : ''}
      </div>`).join('');

  const myAv = me ? av.get(me.user_id) : null;
  const m = openModal({
    title: ev.title,
    wide: true,
    body: `
      <div class="stack">
        <div class="evhead">
          <div class="evhead__date"><span>${esc(fmt.weekday(ev.starts_at))}</span><b>${new Date(ev.starts_at).getDate()}</b><span>${esc(fmt.date(ev.starts_at, { month: 'short' }))}</span></div>
          <div class="evhead__info">
            <div class="row row--wrap" style="gap:6px">
              <span class="pill" style="--c:${colorOf(ev)}"><i class="sw"></i>${esc(cat?.name || t('events.no_category'))}</span>
              ${ev.status === 'cancelled' ? `<span class="pill pill--bad">${esc(t('events.status.cancelled'))}</span>` : past ? `<span class="pill">${esc(t('events.status.past'))}</span>` : ''}
            </div>
            <p class="evhead__time num">${esc(fmt.time(ev.starts_at))} – ${esc(fmt.time(ev.ends_at))}</p>
            <div class="list__meta"><span>${icon('users')} ${esc(teamNames(ev))}</span>
              ${ev.location ? `<span>${icon('map')} ${esc(ev.location)}</span>` : ''}
              ${link ? `<a class="link" href="${esc(link)}" target="_blank" rel="noopener noreferrer">${icon('link')} ${esc(t('events.open_link'))}</a>` : ''}</div>
          </div>
        </div>
        ${ev.description ? richView(ev.description, 'muted') : ''}
        ${me && open ? `<div class="myanswer">
          <div class="myanswer__txt"><p class="label">${esc(t('events.your_answer'))}</p>
            ${myAv ? `<p class="faint small">${esc(t(`events.av_hint.${myAv}`))}</p>` : ''}</div>
          ${rsvpButtons(ev)}</div>` : ''}
        <div>
          <div class="row" style="margin-bottom:8px"><p class="label spacer" style="margin:0">${esc(t('events.participants'))} <span class="faint">· ${ev.participants.length}</span></p>
            ${ev.can_manage && open && counts.pending ? `<button class="btn btn--sm" id="nudge">${icon('megaphone')}${esc(t('events.nudge', { n: counts.pending }))}</button>` : ''}</div>
          <div class="rbar" aria-hidden="true">${['accepted', 'late', 'declined', 'pending'].map(k => counts[k] ? `<i class="rbar--${k}" style="flex:${counts[k] / total}"></i>` : '').join('')}</div>
          <p class="rsum">${['accepted', 'late', 'declined', 'pending'].map(k => `<span class="rsum--${k}"><b>${counts[k]}</b> ${esc(t(`events.sum.${k}`))}</span>`).join('')}</p>
          ${ev.can_manage && past ? `<p class="faint small" style="margin:4px 0 8px">${esc(t('events.attendance_help'))}</p>` : ''}
          <div class="plist">${rows || `<p class="faint">${esc(t('events.no_participants'))}</p>`}</div>
          ${ev.can_manage ? `<p class="faint small" style="margin-top:8px">${icon('lock')} ${esc(t('events.notes_private'))}</p>` : ''}
        </div>
      </div>`,
    footer: ev.can_manage ? `
      <button class="btn btn--danger" data-del>${icon('trash')}${esc(t('common.delete'))}</button><span class="spacer"></span>
      <button class="btn" data-edit>${icon('edit')}${esc(t('common.edit'))}</button>` : '',
  });

  bindRsvp(m, async () => { onChange?.(); });
  m.querySelector('#nudge')?.addEventListener('click', e => busy(e.currentTarget, async () => {
    try {
      const r = await rpc('remind_event', { p_event: ev.id });
      toast(r.sent ? t('events.nudged', { n: r.sent }) : t('events.nudge_recent'), r.sent ? 'ok' : 'error');
    } catch (err) { toastError(err); }
  }));
  m.querySelectorAll('.att button').forEach(b => b.addEventListener('click', async () => {
    const box = b.closest('.att');
    const next = b.classList.contains('on') ? null : b.dataset.a;
    try {
      await rpc('set_attendance', { p_event: ev.id, p_user: box.dataset.user, p_attendance: next });
      box.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b && next !== null));
      onChange?.();
    } catch (err) { toastError(err); }
  }));
  m.querySelector('[data-edit]')?.addEventListener('click', () => openEventForm({ event: ev, onSaved: onChange }));
  m.querySelector('[data-del]')?.addEventListener('click', async () => {
    if (!await confirmDialog({ title: t('events.delete_title'), text: t('events.delete_text', { title: ev.title }), confirm: t('common.delete'), danger: true })) return;
    try { await rpc('delete_event', { p_event: ev.id }); toast(t('events.deleted')); onChange?.(); } catch (err) { toastError(err); }
  });
}

// ── Formulaire de création / modification ────────────────────────
export async function openEventForm({ event = null, start = null, teamId = null, onSaved } = {}) {
  const [cats, people] = await Promise.all([categories(), directory()]);
  const orgWide = can('events.manage');
  const teams = teamsWith('events.manage');
  if (!orgWide && !teams.length) return toast(t('errors.forbidden'), 'error');

  const s = event ? new Date(event.starts_at) : (start ? new Date(start) : nextHour());
  const e = event ? new Date(event.ends_at) : new Date(s.getTime() + 2 * 3600e3);
  const selTeams = event ? event.team_ids : (teamId ? [teamId] : (teams.length === 1 && !orgWide ? [teams[0].id] : []));
  const custom = event && event.participants.length && !sameSet(event.participants.map(p => p.user_id), rosterOf(event.team_ids));
  const answered = event ? event.participants.filter(p => p.response !== 'pending').length : 0;

  const m = openModal({
    title: event ? t('events.edit_title') : t('events.new_title'),
    wide: true,
    body: `
      <form class="form" id="evForm" novalidate>
        <label class="field"><span>${esc(t('events.title'))}</span>
          <input name="title" required maxlength="80" value="${esc(event?.title || '')}" placeholder="${esc(t('events.title_ph'))}" autofocus></label>
        <div class="form__row--3 form__row">
          <label class="field"><span>${esc(t('events.category'))}</span><select name="category_id">
            <option value="">${esc(t('events.no_category'))}</option>
            ${cats.map(c => `<option value="${esc(c.id)}"${event?.category_id === c.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
          <label class="field"><span>${esc(t('events.start'))}</span><input type="datetime-local" name="starts_at" required value="${toLocalInput(s)}"></label>
          <label class="field"><span>${esc(t('events.end'))}</span><input type="datetime-local" name="ends_at" required value="${toLocalInput(e)}"></label>
        </div>
        ${event && answered ? `<p class="note note--warn small" id="resetWarn" hidden>${icon('clock')} ${esc(t('events.reset_warning', { n: answered }))}</p>` : ''}
        <div class="field"><span>${esc(t('events.teams'))}</span>
          <div class="pick-chips">${teams.map(tm => `
            <label class="pick-chip"><input type="checkbox" name="team_ids" value="${esc(tm.id)}" data-multi${selTeams.includes(tm.id) ? ' checked' : ''}>${teamMark(tm, 22)}${esc(tm.name)}</label>`).join('')}</div>
          <small>${esc(orgWide ? t('events.teams_help_org') : t('events.teams_help'))}</small></div>
        <div class="field"><span>${esc(t('events.invite'))}</span>
          <div class="seg seg--radio" role="radiogroup">
            <label><input type="radio" name="mode" value="roster"${custom ? '' : ' checked'}>${esc(t('events.invite_roster'))}</label>
            <label><input type="radio" name="mode" value="custom"${custom ? ' checked' : ''}>${esc(t('events.invite_custom'))}</label>
          </div>
          <div id="peoplePick" class="pick-chips" style="margin-top:8px;${custom ? '' : 'display:none'}">
            ${people.map(p => `<label class="pick-chip"><input type="checkbox" name="participant_ids" value="${esc(p.user_id)}" data-multi${event?.participants.some(x => x.user_id === p.user_id) ? ' checked' : ''}>${avatar(p, 22)}${esc(p.display_name)}</label>`).join('')}
          </div></div>
        <section class="avpanel" aria-live="polite">
          <div class="avpanel__head"><strong>${esc(t('events.av_title'))}</strong><span class="faint small" id="avSum"></span></div>
          <div class="avpanel__list" id="avList"></div>
        </section>
        <div class="form__row">
          <label class="field"><span>${esc(t('events.location'))}</span><input name="location" maxlength="80" value="${esc(event?.location || '')}" placeholder="Discord, LAN…"></label>
          <label class="field"><span>${esc(t('events.link'))}</span><input type="url" name="link_url" maxlength="300" value="${esc(event?.link_url || '')}" placeholder="https://"></label>
        </div>
        <label class="field"><span>${esc(t('events.description'))}</span><textarea name="description" data-rich="compact" maxlength="8000">${esc(event?.description || '')}</textarea></label>
        ${event ? `<label class="check"><input type="checkbox" name="cancelled"${event.status === 'cancelled' ? ' checked' : ''}>${esc(t('events.mark_cancelled'))}</label>` : ''}
      </form>`,
    footer: `<button class="btn btn--ghost" data-close>${esc(t('common.cancel'))}</button>
             <button class="btn btn--primary" data-save>${esc(t(event ? 'common.save' : 'events.create'))}</button>`,
  });

  const form = m.querySelector('#evForm');
  // Qui sera convoqué avec les réglages actuels du formulaire
  const invitees = () => {
    const v = formData(form);
    return v.mode === 'custom' ? (v.participant_ids || []) : rosterOf(v.team_ids || []);
  };
  let avTimer = null, avSeq = 0;
  const refreshAv = () => {
    clearTimeout(avTimer);
    avTimer = setTimeout(async () => {
      const seq = ++avSeq;
      const list = m.querySelector('#avList'), sum = m.querySelector('#avSum');
      if (!list) return;
      const users = invitees();
      const from = fromLocalInput(form.starts_at.value), to = fromLocalInput(form.ends_at.value);
      if (!users.length) { list.innerHTML = `<p class="faint small">${esc(t('events.av_none'))}</p>`; sum.textContent = ''; return; }
      if (!from || !to || new Date(to) <= new Date(from)) { list.innerHTML = ''; sum.textContent = ''; return; }
      let av;
      try { av = await availabilityOn(from, to, users); } catch { av = new Map(); }
      if (seq !== avSeq) return;
      const order = { available: 0, partial: 1, maybe: 2, unknown: 3, unavailable: 4 };
      const ppl = users.map(u => ({ u, p: person(u), s: av.get(u) || 'unknown' })).sort((a, b) => order[a.s] - order[b.s] || (a.p?.display_name || '').localeCompare(b.p?.display_name || ''));
      const c = k => ppl.filter(x => x.s === k).length;
      sum.textContent = t('events.av_summary', { ok: c('available') + c('partial'), maybe: c('maybe'), no: c('unavailable'), unknown: c('unknown') });
      list.innerHTML = ppl.map(x => `<span class="avchip avchip--${x.s}" title="${esc(t(`events.av.${x.s}`))}">${avatar(x.p, 20)}${esc(x.p?.display_name || '—')}<i></i></span>`).join('');
    }, 220);
  };
  form.addEventListener('change', refreshAv);
  form.addEventListener('input', ev => { if (ev.target.type === 'datetime-local') refreshAv(); });
  refreshAv();
  if (event) {
    const warn = m.querySelector('#resetWarn');
    const changed = () => fromLocalInput(form.starts_at.value) !== new Date(event.starts_at).toISOString() || fromLocalInput(form.ends_at.value) !== new Date(event.ends_at).toISOString();
    form.addEventListener('input', () => { if (warn) warn.hidden = !changed(); });
  }

  form.querySelectorAll('[name=mode]').forEach(r => r.addEventListener('change', () => {
    m.querySelector('#peoplePick').style.display = form.mode.value === 'custom' ? '' : 'none';
  }));
  m.querySelector('[data-save]').addEventListener('click', e => {
    if (!form.reportValidity()) return;
    const v = formData(form);
    const starts = fromLocalInput(v.starts_at), ends = fromLocalInput(v.ends_at);
    if (new Date(ends) <= new Date(starts)) return toast(t('events.end_before_start'), 'error');
    if (v.link_url && !/^https?:\/\//i.test(v.link_url)) return toast(t('errors.invalid_url'), 'error');
    if (!orgWide && !(v.team_ids || []).length) return toast(t('events.pick_team'), 'error');
    const payload = {
      id: event?.id, title: v.title, category_id: v.category_id, starts_at: starts, ends_at: ends,
      location: v.location, link_url: v.link_url, description: v.description, team_ids: v.team_ids || [],
      status: v.cancelled ? 'cancelled' : (event?.status === 'cancelled' ? 'scheduled' : event?.status || 'scheduled'),
    };
    if (v.mode === 'custom') payload.participant_ids = v.participant_ids || [];
    busy(e.currentTarget, async () => {
      try {
        await rpc('save_event', { p_org: state.ctx.org.id, p: payload });
        closeModal();
        toast(t(event ? 'events.saved' : 'events.created'));
        onSaved?.();
      } catch (err) { toastError(err); }
    });
  });
}

/** Ouvre la fiche d'un événement à partir de son identifiant (lien de notification). */
export async function openEventById(id, around, onChange) {
  const d = around ? new Date(around) : new Date();
  const evs = await listEvents(new Date(d.getTime() - 40 * 864e5), new Date(d.getTime() + 40 * 864e5));
  const ev = evs.find(x => x.id === id);
  if (ev) openEventDetails(ev, onChange); else toast(t('events.not_found'), 'error');
}

function nextHour() { const d = new Date(); d.setMinutes(0, 0, 0); d.setHours(d.getHours() + 1); return d; }
const rosterOf = ids => (state.directory || []).filter(p => p.teams.some(x => ids.includes(x.team_id))).map(p => p.user_id);
const sameSet = (a, b) => a.length === b.length && a.every(x => b.includes(x));
