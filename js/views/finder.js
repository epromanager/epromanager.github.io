// Recherche de scrims : créneaux publiés par les équipes du même jeu, jour par jour, filtrés par niveau.
// Demande → l'autre équipe accepte, refuse ou discute. Accepté : le scrim arrive dans le planning des deux équipes.
import { rpc } from '../core/api.js';
import { t, fmt, getLocale } from '../core/i18n.js';
import { teamById, can } from '../core/store.js';
import { esc, icon, avatar, teamMark, safeColor, openModal, closeModal, busy, toast, toastError, loading, emptyState, toLocalInput, fromLocalInput } from '../core/ui.js';
import { scrimRanks, SCRIM_REGIONS, SCRIM_FORMATS } from '../core/game.js';
import { rankText, rankIcon } from '../core/accounts.js';

const DAYS = 14;
const startOfDay = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const hm = d => new Intl.DateTimeFormat(getLocale(), { hour: '2-digit', minute: '2-digit' }).format(new Date(d));
const errKey = e => { const m = String(e?.message || ''); const k = ['post_closed', 'own_post', 'other_game', 'already_requested', 'not_pending', 'bad_date', 'too_many_posts', 'rate_limited'].find(x => m.includes(x)); return k ? t(`scrims.err.${k}`) : null; };
const fail = e => { const k = errKey(e); if (k) toast(k, 'error'); else toastError(e); };

export async function render(el, r) {
  const team = teamById(r.teamId);
  const ranks = scrimRanks(team.game);
  const manage = can('events.manage', team.id) || can('matches.manage', team.id);
  const rankName = i => (i == null || !ranks[i] ? t('scrims.any_rank') : ranks[i]);
  const st = { tab: r.query?.get('tab') === 'mine' || r.query?.get('req') ? 'mine' : 'find', day: startOfDay(new Date()),
    min: '', max: '', region: sessionStorage.getItem('etm_scrim_region') || '' };
  const reqParam = r.query?.get('req');
  if (reqParam) history.replaceState(null, '', location.hash.split('?')[0]);

  // ── Fiche d'équipe (effectif, rangs, bilan) ──
  const mark = tm => teamMark({ ...tm, game: team.game }, 40);
  const rankOf = p => ({ txt: (p.rank_synced && rankText(team.game, p.rank_synced)) || p.rank_manual || '', ic: p.rank_synced ? rankIcon(team.game, p.rank_synced, 16) : '' });
  const roster = tm => `<ul class="sf-roster">${(tm.roster || []).map(p => { const rk = rankOf(p); return `<li>
      ${avatar({ display_name: p.name, avatar_url: p.avatar_url }, 26)}
      <span class="sf-roster__n"><strong>${esc(p.name)}</strong><small>${esc([p.position, p.team_role !== 'player' ? t(`team_roles.${p.team_role}`) : ''].filter(Boolean).join(' · ') || '—')}</small></span>
      <span class="sf-rank${rk.txt ? '' : ' sf-rank--none'}">${rk.ic}${esc(rk.txt || t('scrims.no_rank'))}</span></li>`; }).join('') || `<li class="faint small">${esc(t('scrims.no_roster'))}</li>`}</ul>`;
  const form = rec => (rec?.form?.length ? `<span class="sf-form">${rec.form.map(x => `<i class="sf-form__${x === 'W' ? 'w' : x === 'L' ? 'l' : 'd'}">${esc(x === 'W' ? t('scrims.w') : x === 'L' ? t('scrims.l') : '–')}</i>`).join('')}</span>` : '');
  const teamHead = tm => `<div class="sf-team">${mark(tm)}<div><strong>${esc(tm.name)}</strong>
      <small>${esc(tm.org.name)}${tm.record?.played ? ` · ${tm.record.wins}${t('scrims.w')} ${tm.record.losses}${t('scrims.l')}` : ''}</small></div>${form(tm.record)}</div>`;
  const slotLine = p => `<span class="sf-time">${icon('clock')}${esc(hm(p.starts_at))} – ${esc(hm(p.ends_at))}</span>
      ${p.format ? `<span class="chip">${esc(p.format)}</span>` : ''}<span class="chip">${esc(p.region.toUpperCase())}</span>
      ${p.rank != null ? `<span class="chip chip--accent">${esc(rankName(p.rank))}</span>` : ''}`;

  async function draw() {
    el.innerHTML = `<div class="page">${loading()}</div>`;
    const inbox = await rpc('scrim_inbox', { p_team: team.id }).catch(() => ({ posts: [], sent: [] }));
    const pendingIn = inbox.posts.reduce((n, p) => n + p.requests.filter(x => x.status === 'pending').length, 0);
    el.innerHTML = `
      <div class="page">
        <div class="page-head"><div><h1>${esc(t('nav.team.scrims'))}</h1><p>${esc(t('scrims.subtitle', { game: team.game.name }))}</p></div>
          <div class="page-head__actions">
            <div class="seg"><button data-tab="find" class="${st.tab === 'find' ? 'active' : ''}">${esc(t('scrims.tab_find'))}</button>
              <button data-tab="mine" class="${st.tab === 'mine' ? 'active' : ''}">${esc(t('scrims.tab_mine'))}${pendingIn ? ` <span class="nav-badge">${pendingIn}</span>` : ''}</button></div>
            ${manage ? `<button class="btn btn--primary" id="sfPost">${icon('plus')}${esc(t('scrims.post'))}</button>` : ''}</div></div>
        <div id="sfBody"></div>
      </div>`;
    el.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => { st.tab = b.dataset.tab; draw(); }));
    el.querySelector('#sfPost')?.addEventListener('click', () => postForm(null));
    const body = el.querySelector('#sfBody');
    if (st.tab === 'mine') drawMine(body, inbox); else await drawFind(body);
  }

  // ── Onglet « Trouver » : bandeau des jours, filtres, créneaux ──
  async function drawFind(body) {
    const today = startOfDay(new Date());
    const counts = await rpc('scrim_board_days', { p_team: team.id, p_from: today.toISOString(), p_days: DAYS, p_tz: Intl.DateTimeFormat().resolvedOptions().timeZone }).catch(() => ({}));
    const from = st.day, to = new Date(from.getTime() + 864e5);
    const list = await rpc('scrim_board', { p_team: team.id, p_from: (from < new Date() ? new Date() : from).toISOString(), p_to: to.toISOString(),
      p_rank_min: st.min === '' ? null : Number(st.min), p_rank_max: st.max === '' ? null : Number(st.max), p_region: st.region || null });
    const dayFmt = new Intl.DateTimeFormat(getLocale(), { weekday: 'short' });
    const opt = (v, sel) => `<option value="">${esc(t('scrims.any'))}</option>${ranks.map((n, i) => `<option value="${i}"${String(sel) === String(i) ? ' selected' : ''}>${esc(n)}</option>`).join('')}`;
    body.innerHTML = `
      <div class="sf-days" role="tablist" aria-label="${esc(t('scrims.days'))}">${Array.from({ length: DAYS }, (_, i) => {
        const d = new Date(today.getTime() + i * 864e5); const n = counts[ymd(d)] || 0; const on = ymd(d) === ymd(st.day);
        return `<button role="tab" aria-selected="${on}" class="sf-day${on ? ' active' : ''}" data-day="${d.toISOString()}">
          <small>${esc(i === 0 ? t('scrims.today') : dayFmt.format(d))}</small><b>${d.getDate()}</b><span class="${n ? 'has' : ''}">${n ? t('scrims.n_slots', { n }) : '—'}</span></button>`;
      }).join('')}</div>
      <div class="sf-filters">
        <label class="field"><span>${esc(t('scrims.rank_min'))}</span><select id="fMin">${opt('', st.min)}</select></label>
        <label class="field"><span>${esc(t('scrims.rank_max'))}</span><select id="fMax">${opt('', st.max)}</select></label>
        <label class="field"><span>${esc(t('scrims.region'))}</span><select id="fReg"><option value="">${esc(t('scrims.any'))}</option>${SCRIM_REGIONS.map(x => `<option value="${x}"${st.region === x ? ' selected' : ''}>${x.toUpperCase()}</option>`).join('')}</select></label>
      </div>
      ${list.length ? `<div class="sf-list">${list.map(p => `
        <article class="sf-card${p.mine ? ' sf-card--mine' : ''}" style="--c:${esc(safeColor(p.team.color, safeColor(team.game.color)))}">
          <header class="sf-card__head">${teamHead(p.team)}<div class="sf-card__slot">${slotLine(p)}</div></header>
          ${p.note ? `<p class="sf-note">${esc(p.note)}</p>` : ''}
          <details class="sf-details"><summary>${icon('users')}${esc(t('scrims.see_roster', { n: (p.team.roster || []).filter(x => x.team_role !== 'coach').length }))}</summary>${roster(p.team)}</details>
          <footer class="sf-card__foot">
            ${p.mine ? `<span class="faint small">${esc(t('scrims.your_slot', { n: p.requests || 0 }))}</span><span class="spacer"></span><button class="btn btn--sm" data-tab-mine>${esc(t('scrims.manage'))}</button>`
              : p.my_request ? `<span class="pill pill--${esc(p.my_request.status)}">${esc(t(`scrims.status.${p.my_request.status}`))}</span><span class="spacer"></span>
                  <button class="btn btn--sm" data-thread="${esc(p.my_request.id)}">${icon('message')}${esc(t('scrims.discuss'))}</button>`
              : manage ? `<span class="spacer"></span><button class="btn btn--primary btn--sm" data-ask="${esc(p.id)}">${icon('swords')}${esc(t('scrims.ask'))}</button>`
              : `<span class="faint small">${esc(t('scrims.staff_only'))}</span>`}
          </footer>
        </article>`).join('')}</div>`
        : emptyState(t('scrims.empty_title'), t('scrims.empty_text'), manage ? `<button class="btn btn--primary" id="sfPost2">${icon('plus')}${esc(t('scrims.post'))}</button>` : '')}`;
    body.querySelectorAll('[data-day]').forEach(b => b.addEventListener('click', () => { st.day = startOfDay(new Date(b.dataset.day)); drawFind(body).catch(fail); }));
    body.querySelector('#fMin').addEventListener('change', e => { st.min = e.target.value; drawFind(body).catch(fail); });
    body.querySelector('#fMax').addEventListener('change', e => { st.max = e.target.value; drawFind(body).catch(fail); });
    body.querySelector('#fReg').addEventListener('change', e => { st.region = e.target.value; sessionStorage.setItem('etm_scrim_region', st.region); drawFind(body).catch(fail); });
    body.querySelector('#sfPost2')?.addEventListener('click', () => postForm(null));
    body.querySelectorAll('[data-tab-mine]').forEach(b => b.addEventListener('click', () => { st.tab = 'mine'; draw(); }));
    body.querySelectorAll('[data-thread]').forEach(b => b.addEventListener('click', () => thread(b.dataset.thread)));
    body.querySelectorAll('[data-ask]').forEach(b => b.addEventListener('click', () => ask(list.find(p => p.id === b.dataset.ask))));
  }

  // ── Onglet « Mes scrims » : mes créneaux et demandes reçues, mes demandes envoyées ──
  function drawMine(body, inbox) {
    body.innerHTML = `
      <section class="panel"><div class="panel__head"><h2>${esc(t('scrims.my_posts'))}</h2></div>
        ${inbox.posts.length ? `<ul class="sf-mine">${inbox.posts.map(p => `<li>
          <div class="sf-mine__slot"><strong>${esc(fmt.date(p.starts_at))}</strong>${slotLine(p)}
            <span class="pill pill--${esc(p.status)}">${esc(t(`scrims.post_status.${p.status}`))}</span><span class="spacer"></span>
            ${p.status === 'open' && manage ? `<button class="btn btn--sm btn--ghost" data-edit="${esc(p.id)}">${esc(t('common.edit'))}</button><button class="btn btn--sm btn--ghost" data-cancel="${esc(p.id)}">${esc(t('scrims.cancel_slot'))}</button>` : ''}</div>
          ${p.requests.length ? `<ul class="sf-reqs">${p.requests.map(q => `<li>${teamHead(q.team)}
              ${q.message ? `<p class="sf-note">${esc(q.message)}</p>` : ''}
              <details class="sf-details"><summary>${icon('users')}${esc(t('scrims.see_roster', { n: (q.team.roster || []).filter(x => x.team_role !== 'coach').length }))}</summary>${roster(q.team)}</details>
              <div class="row">${q.status === 'accepted' ? `<span class="pill pill--accepted">${esc(t('scrims.status.accepted'))}</span>` : ''}<span class="spacer"></span>
                <button class="btn btn--sm" data-thread="${esc(q.id)}">${icon('message')}${esc(t('scrims.discuss'))}${q.messages ? ` (${q.messages})` : ''}</button>
                ${q.status === 'pending' && manage ? `<button class="btn btn--sm btn--ghost" data-decline="${esc(q.id)}">${esc(t('scrims.decline'))}</button>
                  <button class="btn btn--sm btn--primary" data-accept="${esc(q.id)}">${esc(t('scrims.accept'))}</button>` : ''}</div></li>`).join('')}</ul>`
            : `<p class="faint small sf-wait">${esc(t('scrims.no_request'))}</p>`}
        </li>`).join('')}</ul>` : `<div class="panel__body"><p class="faint">${esc(t('scrims.no_posts'))}</p></div>`}</section>
      <section class="panel" style="margin-top:16px"><div class="panel__head"><h2>${esc(t('scrims.sent'))}</h2></div>
        ${inbox.sent.length ? `<ul class="sf-reqs sf-reqs--sent">${inbox.sent.map(q => `<li>${teamHead(q.team)}
            <div class="sf-mine__slot"><strong>${esc(fmt.date(q.post.starts_at))}</strong>${slotLine(q.post)}</div>
            <div class="row"><span class="pill pill--${esc(q.status)}">${esc(t(`scrims.status.${q.status}`))}</span><span class="spacer"></span>
              <button class="btn btn--sm" data-thread="${esc(q.id)}">${icon('message')}${esc(t('scrims.discuss'))}${q.messages ? ` (${q.messages})` : ''}</button>
              ${q.status === 'pending' && manage ? `<button class="btn btn--sm btn--ghost" data-withdraw="${esc(q.id)}">${esc(t('scrims.withdraw'))}</button>` : ''}</div></li>`).join('')}</ul>`
          : `<div class="panel__body"><p class="faint">${esc(t('scrims.no_sent'))}</p></div>`}</section>`;
    const act = (sel, fn) => body.querySelectorAll(sel).forEach(b => b.addEventListener('click', e => busy(e.currentTarget, async () => { try { await fn(b); draw(); } catch (err) { fail(err); } })));
    act('[data-accept]', async b => { await rpc('scrim_request_respond', { p_request: b.dataset.accept, p_accept: true }); toast(t('scrims.accepted_toast')); });
    act('[data-decline]', b => rpc('scrim_request_respond', { p_request: b.dataset.decline, p_accept: false }));
    act('[data-withdraw]', b => rpc('scrim_request_withdraw', { p_request: b.dataset.withdraw }));
    act('[data-cancel]', b => rpc('scrim_post_cancel', { p_post: b.dataset.cancel }));
    body.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => postForm(inbox.posts.find(p => p.id === b.dataset.edit))));
    body.querySelectorAll('[data-thread]').forEach(b => b.addEventListener('click', () => thread(b.dataset.thread)));
  }

  // ── Publier / modifier un créneau ──
  function postForm(p) {
    const start = p ? new Date(p.starts_at) : (() => { const d = new Date(st.day); const now = new Date(); d.setHours(Math.max(20, d.toDateString() === now.toDateString() ? now.getHours() + 1 : 20), 0, 0, 0); return d; })();
    const end = p ? new Date(p.ends_at) : new Date(start.getTime() + 2 * 36e5);
    const sel = (name, v, any = true) => `<select name="${name}">${any ? `<option value="">${esc(t('scrims.any'))}</option>` : ''}${ranks.map((n, i) => `<option value="${i}"${String(v ?? '') === String(i) ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
    const formats = SCRIM_FORMATS[team.game.slug] || [];
    const m = openModal({
      title: p ? t('scrims.edit_slot') : t('scrims.post'), wide: true,
      body: `<form class="form" id="spForm" novalidate>
        <p class="faint small">${esc(t('scrims.post_help'))}</p>
        <div class="form__row">
          <label class="field"><span>${esc(t('scrims.start'))}</span><input type="datetime-local" name="starts_at" required value="${toLocalInput(start)}"></label>
          <label class="field"><span>${esc(t('scrims.end'))}</span><input type="datetime-local" name="ends_at" required value="${toLocalInput(end)}"></label>
        </div>
        <div class="form__row">
          <label class="field"><span>${esc(t('scrims.format'))}</span><input name="format" maxlength="40" list="sfFormats" value="${esc(p?.format || formats[0] || '')}"><datalist id="sfFormats">${formats.map(f => `<option value="${esc(f)}">`).join('')}</datalist></label>
          <label class="field"><span>${esc(t('scrims.region'))}</span><select name="region">${SCRIM_REGIONS.map(x => `<option value="${x}"${(p?.region || st.region || 'euw') === x ? ' selected' : ''}>${x.toUpperCase()}</option>`).join('')}</select></label>
        </div>
        <div class="form__row form__row--3">
          <label class="field"><span>${esc(t('scrims.our_rank'))}</span>${sel('rank', p?.rank)}</label>
          <label class="field"><span>${esc(t('scrims.wanted_min'))}</span>${sel('rank_min', p?.rank_min)}</label>
          <label class="field"><span>${esc(t('scrims.wanted_max'))}</span>${sel('rank_max', p?.rank_max)}</label>
        </div>
        <label class="field"><span>${esc(t('scrims.note'))}</span><input name="note" maxlength="300" placeholder="${esc(t('scrims.note_ph'))}" value="${esc(p?.note || '')}"></label>
      </form>`,
      footer: `<button class="btn btn--ghost" data-close>${esc(t('common.cancel'))}</button><button class="btn btn--primary" data-ok>${esc(p ? t('common.save') : t('scrims.publish'))}</button>`,
    });
    m.querySelector('[data-ok]').addEventListener('click', e => {
      const f = m.querySelector('#spForm'); if (!f.reportValidity()) return;
      const v = Object.fromEntries(new FormData(f));
      const s = fromLocalInput(v.starts_at), en = fromLocalInput(v.ends_at);
      if (new Date(en) <= new Date(s)) return toast(t('scrims.err.end_before'), 'error');
      const n = x => (x === '' ? null : Number(x));
      busy(e.currentTarget, async () => {
        try {
          await rpc('scrim_post_save', { p_team: team.id, p: { id: p?.id || null, starts_at: s, ends_at: en, format: v.format, region: v.region, rank: n(v.rank), rank_min: n(v.rank_min), rank_max: n(v.rank_max), note: v.note } });
          closeModal(); toast(t('scrims.published')); st.day = startOfDay(new Date(s)); draw();
        } catch (err) { fail(err); }
      });
    });
  }

  // ── Envoyer une demande ──
  function ask(p) {
    const m = openModal({
      title: t('scrims.ask_title', { team: p.team.name }),
      body: `<div class="stack"><div class="sf-mine__slot"><strong>${esc(fmt.date(p.starts_at))}</strong>${slotLine(p)}</div>
        <label class="field"><span>${esc(t('scrims.message'))}</span><textarea id="askMsg" rows="3" maxlength="500" placeholder="${esc(t('scrims.message_ph'))}"></textarea></label></div>`,
      footer: `<button class="btn btn--ghost" data-close>${esc(t('common.cancel'))}</button><button class="btn btn--primary" data-ok>${icon('swords')}${esc(t('scrims.send_request'))}</button>`,
    });
    m.querySelector('[data-ok]').addEventListener('click', e => busy(e.currentTarget, async () => {
      try { await rpc('scrim_request_send', { p_post: p.id, p_team: team.id, p_message: m.querySelector('#askMsg').value }); closeModal(); toast(t('scrims.request_sent')); draw(); }
      catch (err) { fail(err); }
    }));
  }

  // ── Discussion entre les deux équipes ──
  async function thread(id) {
    let d;
    try { d = await rpc('scrim_thread', { p_request: id }); } catch (err) { return fail(err); }
    const host = d.host_team_id === team.id;
    const other = host ? d.guest : d.host;
    const m = openModal({
      title: t('scrims.thread_title', { team: other.name }), wide: true,
      body: `<div class="sf-thread">
        <aside class="sf-thread__side">${teamHead(other)}<div class="sf-mine__slot"><strong>${esc(fmt.date(d.post.starts_at))}</strong>${slotLine(d.post)}</div>
          <span class="pill pill--${esc(d.request.status)}">${esc(t(`scrims.status.${d.request.status}`))}</span>
          <details class="sf-details"><summary>${icon('users')}${esc(t('scrims.see_roster', { n: (other.roster || []).filter(x => x.team_role !== 'coach').length }))}</summary>${roster(other)}</details></aside>
        <div class="sf-thread__main">
          <ol class="sf-msgs" id="sfMsgs">${d.messages.map(x => `<li class="${x.mine ? 'mine' : ''}"><span>${esc(x.body)}</span><small>${esc(x.author)} · ${esc(fmt.relative(x.created_at))}</small></li>`).join('') || `<li class="sf-msgs__empty faint small">${esc(t('scrims.no_messages'))}</li>`}</ol>
          ${manage ? `<form class="sf-send" id="sfSend"><textarea class="input" name="body" rows="2" maxlength="1000" required placeholder="${esc(t('scrims.write'))}"></textarea><button class="btn btn--primary">${icon('send')}<span class="sr-only">${esc(t('scrims.send'))}</span></button></form>` : ''}
        </div></div>`,
      footer: `${host && d.request.status === 'pending' && manage ? `<button class="btn btn--ghost" data-no>${esc(t('scrims.decline'))}</button><button class="btn btn--primary" data-yes>${esc(t('scrims.accept'))}</button>` : `<button class="btn" data-close>${esc(t('common.close'))}</button>`}`,
      onClose: () => draw(),
    });
    const list = m.querySelector('#sfMsgs'); list.scrollTop = list.scrollHeight;
    m.querySelector('#sfSend')?.addEventListener('submit', e => {
      e.preventDefault();
      const f = e.currentTarget; const body = f.body.value.trim(); if (!body) return;
      busy(f.querySelector('button'), async () => { try { await rpc('scrim_message_send', { p_request: id, p_body: body }); closeModal(); thread(id); } catch (err) { fail(err); } });
    });
    m.querySelector('[data-yes]')?.addEventListener('click', e => busy(e.currentTarget, async () => { try { await rpc('scrim_request_respond', { p_request: id, p_accept: true }); toast(t('scrims.accepted_toast')); closeModal(); draw(); } catch (err) { fail(err); } }));
    m.querySelector('[data-no]')?.addEventListener('click', e => busy(e.currentTarget, async () => { try { await rpc('scrim_request_respond', { p_request: id, p_accept: false }); closeModal(); draw(); } catch (err) { fail(err); } }));
  }

  await draw();
  if (reqParam) thread(reqParam);
}
