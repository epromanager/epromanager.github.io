// Aide & support : centre d'aide, demandes au support, idées (votes), nouveautés, file du support
import { sb, q, rpc } from '../core/api.js';
import { t, fmt, getLocale } from '../core/i18n.js';
import { state } from '../core/store.js';
import { esc, icon, busy, formData, toast, toastError, confirmDialog, openModal, closeModal, loading, emptyState } from '../core/ui.js';
import { go } from '../app.js';
import { VERSION } from '../data/version.js';
import { FAQ } from '../data/faq.js';
import { CONFIG } from '../config.js';

const CATS = [['bug', 'activity'], ['question', 'help'], ['account', 'user'], ['billing', 'star'], ['other', 'message']];
const IDEA_STATUS = ['new', 'review', 'planned', 'progress', 'done', 'declined'];
const IDEA_CATS = ['planning', 'availability', 'team', 'stats', 'integrations', 'mobile', 'other'];
const lang = () => (getLocale().startsWith('fr') ? 'fr' : 'en');

export async function render(el, r) {
  const [sec, id] = r.params;
  const page = sec || 'help';
  if (page === 'help') return help(el);
  if (page === 'tickets') return id === 'new' ? newTicket(el, r) : id ? ticket(el, id, false) : tickets(el);
  if (page === 'ideas') return ideas(el, r);
  if (page === 'inbox') {
    if (!state.staff) return go('#/support/help');
    return id ? ticket(el, id, true) : inbox(el, r);
  }
  go('#/support/help');
}

const head = (title, sub, actions = '') => `<div class="page-head"><div><h1>${esc(title)}</h1>${sub ? `<p>${esc(sub)}</p>` : ''}</div>${actions ? `<div class="page-head__actions">${actions}</div>` : ''}</div>`;
export const ticketStatus = s => `<span class="tstat tstat--${esc(s)}">${esc(t(`support.status.${s}`))}</span>`;

// ── Centre d'aide ─────────────────────────────────────────────────
async function help(el) {
  const faq = FAQ[lang()];
  const mine = await q(sb.from('support_tickets').select('id, number, subject, status, updated_at').eq('user_id', state.session.user.id).order('updated_at', { ascending: false }).limit(3)).catch(() => []);
  el.innerHTML = `
    <div class="page page--mid">
      <section class="helphero">
        <h1>${esc(t('support.help.title'))}</h1>
        <p>${esc(t('support.help.subtitle'))}</p>
        <label class="helpsearch">${icon('search')}<span class="sr-only">${esc(t('support.help.search'))}</span>
          <input type="search" id="faqQ" placeholder="${esc(t('support.help.search'))}" autocomplete="off"></label>
      </section>
      <div class="hcards">
        <a class="hcard" href="#/support/tickets/new">${icon('message')}<strong>${esc(t('support.help.contact'))}</strong><span>${esc(t('support.help.contact_text'))}</span></a>
        <button type="button" class="hcard" id="discordHelp">${icon('discord')}<strong>${esc(t('support.discord.title'))}</strong><span>${esc(t('support.discord.text'))}</span></button>
        <a class="hcard" href="#/support/ideas">${icon('bulb')}<strong>${esc(t('support.help.ideas'))}</strong><span>${esc(t('support.help.ideas_text'))}</span></a>
      </div>
      <div class="grid grid--main">
        <section class="panel"><div class="panel__head"><h2>${esc(t('support.help.faq'))}</h2></div>
          <div class="faq" id="faq">${faq.map((f, i) => `
            <details class="faq__item" data-text="${esc((f.q + ' ' + f.a).toLowerCase())}"${i === 0 ? ' open' : ''}>
              <summary><span>${esc(f.q)}</span>${icon('chevronDown')}</summary><p>${esc(f.a)}</p></details>`).join('')}
            <p class="faint faq__none" hidden>${esc(t('support.help.no_result'))} <a class="link" href="#/support/tickets/new">${esc(t('support.help.ask'))}</a></p>
          </div></section>
        <div class="stack">
          <section class="panel"><div class="panel__head"><h2>${esc(t('support.help.my_requests'))}</h2>
            <a class="btn btn--sm btn--ghost" href="#/support/tickets">${esc(t('dashboard.see_all'))}</a></div>
            ${mine.length ? `<ul class="list list--click">${mine.map(x => `<li data-href="#/support/tickets/${esc(x.id)}"><div class="list__main"><div class="list__title">${esc(x.subject)}</div>
              <div class="list__meta"><span class="num">#${esc(x.number)}</span><span>${esc(fmt.relative(x.updated_at))}</span></div></div>${ticketStatus(x.status)}</li>`).join('')}</ul>`
              : `<div class="panel__body"><p class="faint" style="margin:0">${esc(t('support.help.no_requests'))}</p></div>`}</section>
          <section class="panel"><div class="panel__body stack" style="gap:8px">
            <p class="label" style="margin:0">${esc(t('support.help.response_time'))}</p>
            <p class="muted small" style="margin:0">${esc(t('support.help.response_text'))}</p>
          </div></section>
        </div>
      </div>
    </div>`;
  el.querySelector('#discordHelp')?.addEventListener('click', discordHelp);
  const qIn = el.querySelector('#faqQ');
  qIn.addEventListener('input', () => {
    const v = qIn.value.trim().toLowerCase();
    let shown = 0;
    el.querySelectorAll('.faq__item').forEach(d => { const ok = !v || d.dataset.text.includes(v); d.hidden = !ok; if (ok) shown++; if (v && ok) d.open = true; });
    el.querySelector('.faq__none').hidden = shown > 0;
  });
  el.querySelectorAll('[data-href]').forEach(li => li.addEventListener('click', () => go(li.dataset.href)));
}

// ── Mes demandes ──────────────────────────────────────────────────
async function tickets(el) {
  el.innerHTML = `<div class="page page--mid">${loading()}</div>`;
  const rows = await q(sb.from('support_tickets').select('*').eq('user_id', state.session.user.id).order('updated_at', { ascending: false }));
  let filter = 'active';
  const draw = () => {
    const list = rows.filter(x => filter === 'all' || (filter === 'active' ? ['open', 'answered'].includes(x.status) : ['resolved', 'closed'].includes(x.status)));
    el.querySelector('#tList').innerHTML = list.length
      ? `<ul class="tlist">${list.map(x => `<li><a href="#/support/tickets/${esc(x.id)}">
          <span class="tlist__ic">${icon((CATS.find(c => c[0] === x.category) || CATS[4])[1])}</span>
          <span class="tlist__main"><strong>${esc(x.subject)}</strong>
            <small><span class="num">#${esc(x.number)}</span> · ${esc(t(`support.cat.${x.category}`))} · ${esc(t('support.updated', { when: fmt.relative(x.updated_at) }))}</small></span>
          ${x.status === 'answered' ? `<span class="tlist__new">${esc(t('support.new_reply'))}</span>` : ''}
          ${ticketStatus(x.status)}</a></li>`).join('')}</ul>`
      : emptyState(t(filter === 'active' ? 'support.tickets.empty_active' : 'support.tickets.empty'), t('support.tickets.empty_text'),
        `<a class="btn btn--primary" href="#/support/tickets/new">${icon('plus')}${esc(t('support.tickets.new'))}</a>`);
    el.querySelectorAll('[data-f]').forEach(b => b.classList.toggle('active', b.dataset.f === filter));
  };
  el.innerHTML = `
    <div class="page page--mid">
      ${head(t('support.tickets.title'), t('support.tickets.subtitle'), `<a class="btn btn--primary" href="#/support/tickets/new">${icon('plus')}${esc(t('support.tickets.new'))}</a>`)}
      <div class="seg" style="margin-bottom:14px">${['active', 'done', 'all'].map(f => `<button data-f="${f}">${esc(t(`support.tickets.f_${f}`))}</button>`).join('')}</div>
      <section class="panel" id="tList"></section>
    </div>`;
  el.querySelectorAll('[data-f]').forEach(b => b.addEventListener('click', () => { filter = b.dataset.f; draw(); }));
  draw();
}

// ── Nouvelle demande ──────────────────────────────────────────────
async function newTicket(el, r) {
  const pre = CATS.some(c => c[0] === r.query?.get('cat')) ? r.query.get('cat') : 'question';
  let last = null; try { last = localStorage.getItem('etm_last_org'); } catch { /* ignore */ }
  const from = sessionStorage.getItem('etm_last_team') || sessionStorage.getItem('etm_last_admin') || '';
  el.innerHTML = `
    <div class="page page--narrow">
      ${head(t('support.new.title'), t('support.new.subtitle'))}
      <form class="panel" id="tForm" novalidate><div class="panel__body form">
        <div class="field"><span>${esc(t('support.new.category'))}</span>
          <div class="catpick" role="radiogroup">${CATS.map(([c, ic]) => `
            <label class="catpick__opt"><input type="radio" name="category" value="${c}"${c === pre ? ' checked' : ''}>
              <span>${icon(ic)}<strong>${esc(t(`support.cat.${c}`))}</strong><small>${esc(t(`support.cat_help.${c}`))}</small></span></label>`).join('')}</div></div>
        <p class="note small" id="ideaHint" hidden>${icon('bulb')} ${esc(t('support.new.idea_hint'))} <a class="link" href="#/support/ideas">${esc(t('support.help.ideas'))}</a></p>
        <label class="field"><span>${esc(t('support.new.subject'))}</span><input name="subject" required minlength="3" maxlength="120" placeholder="${esc(t('support.new.subject_ph'))}"></label>
        <label class="field"><span>${esc(t('support.new.body'))}</span><textarea name="body" required minlength="10" maxlength="5000" rows="7" placeholder="${esc(t('support.new.body_ph'))}"></textarea></label>
        <div class="form__row">
          <label class="field"><span>${esc(t('support.new.org'))}</span><select name="org"><option value="">${esc(t('support.new.no_org'))}</option>
            ${state.orgs.map(o => `<option value="${esc(o.id)}"${o.slug === last ? ' selected' : ''}>${esc(o.name)}</option>`).join('')}</select></label>
          <label class="field"><span>${esc(t('support.new.priority'))}</span><select name="priority">
            ${['low', 'normal', 'high'].map(p => `<option value="${p}"${p === 'normal' ? ' selected' : ''}>${esc(t(`support.priority.${p}`))}</option>`).join('')}</select></label>
        </div>
        <label class="check"><input type="checkbox" name="tech" checked>${esc(t('support.new.tech'))}</label>
        <small class="faint">${esc(t('support.new.tech_help'))}</small>
      </div>
      <div class="panel__foot"><a class="btn btn--ghost" href="#/support/help">${esc(t('common.cancel'))}</a><button class="btn btn--primary" type="submit">${icon('send')}${esc(t('support.new.send'))}</button></div></form>
    </div>`;
  const form = el.querySelector('#tForm');
  const syncHint = () => { el.querySelector('#ideaHint').hidden = form.category.value !== 'other'; };
  form.addEventListener('change', syncHint); syncHint();
  form.addEventListener('submit', e => {
    e.preventDefault(); if (!form.reportValidity()) return;
    const v = formData(form);
    const context = v.tech ? { page: from.slice(0, 200), version: VERSION, browser: navigator.userAgent.slice(0, 220),
      screen: `${innerWidth}×${innerHeight}`, lang: getLocale(), tz: Intl.DateTimeFormat().resolvedOptions().timeZone } : {};
    busy(form.querySelector('[type=submit]'), async () => {
      try {
        const res = await rpc('create_ticket', { p_category: v.category, p_subject: v.subject, p_body: v.body, p_org: v.org || null, p_priority: v.priority, p_context: context });
        toast(t('support.new.sent', { n: res.number }));
        go(`#/support/tickets/${res.id}`);
      } catch (err) { toastError(err); }
    });
  });
}

// ── Fil d'une demande (utilisateur ou support) ────────────────────
async function ticket(el, id, staffView) {
  el.innerHTML = `<div class="page page--mid">${loading()}</div>`;
  let tk;
  try { tk = await rpc('get_ticket', { p_ticket: id }); } catch (err) { toastError(err); return go(staffView ? '#/support/inbox' : '#/support/tickets'); }
  const staff = staffView && tk.is_staff_view;
  const closed = tk.status === 'closed';
  const back = staff ? '#/support/inbox' : '#/support/tickets';
  const ctx = tk.context || {};

  el.innerHTML = `
    <div class="page page--wide">
      <a class="backlink" href="${back}">${icon('chevronLeft')}${esc(t(staff ? 'support.inbox.title' : 'support.tickets.title'))}</a>
      <div class="page-head"><div><h1 class="row" style="gap:12px">${esc(tk.subject)}</h1>
        <p><span class="num">#${esc(tk.number)}</span> · ${esc(t(`support.cat.${tk.category}`))} · ${esc(t('support.opened', { when: fmt.relative(tk.created_at) }))}</p></div>
        <div class="page-head__actions">${ticketStatus(tk.status)}</div></div>
      <div class="tgrid">
        <div class="stack">
          <ol class="thread">${tk.messages.map(m => `
            <li class="msg${m.is_staff ? ' msg--staff' : ''}${m.internal ? ' msg--internal' : ''}${m.mine ? ' msg--mine' : ''}">
              <div class="msg__head"><span class="msg__av">${m.is_staff ? icon('shield') : esc((m.author || '?').slice(0, 1).toUpperCase())}</span>
                <strong>${esc(m.is_staff ? (staff ? `${m.author || ''} · ${t('support.team')}` : t('support.team')) : (m.mine ? t('events.you') : m.author || tk.author?.display_name || '—'))}</strong>
                ${m.internal ? `<span class="pill pill--warn">${esc(t('support.internal'))}</span>` : ''}
                <time datetime="${esc(m.created_at)}" title="${esc(fmt.dateTime(m.created_at))}">${esc(fmt.relative(m.created_at))}</time></div>
              <div class="msg__body">${esc(m.body)}</div></li>`).join('')}</ol>
          ${closed && !staff ? `<p class="note small">${esc(t('support.closed_note'))} <a class="link" href="#/support/tickets/new">${esc(t('support.tickets.new'))}</a></p>` : `
          <form class="panel composer" id="rForm" novalidate>
            <label class="sr-only" for="rBody">${esc(t('support.reply'))}</label>
            <textarea id="rBody" name="body" required maxlength="5000" rows="4" placeholder="${esc(t(staff ? 'support.reply_ph_staff' : 'support.reply_ph'))}"></textarea>
            <div class="composer__foot">
              ${staff ? `<label class="check small"><input type="checkbox" name="internal">${esc(t('support.internal_note'))}</label>` : `<span class="faint small">${esc(t('support.shortcut'))}</span>`}
              <span class="spacer"></span>
              <button class="btn btn--primary" type="submit">${icon('send')}${esc(t('support.send'))}</button></div>
          </form>`}
        </div>
        <aside class="stack">
          <section class="panel"><div class="panel__body tside">
            ${staff ? `
              <label class="field"><span>${esc(t('support.status_label'))}</span><select id="stSel">${['open', 'answered', 'resolved', 'closed'].map(s => `<option value="${s}"${s === tk.status ? ' selected' : ''}>${esc(t(`support.status.${s}`))}</option>`).join('')}</select></label>
              <label class="field"><span>${esc(t('support.new.priority'))}</span><select id="prSel">${['low', 'normal', 'high', 'urgent'].map(s => `<option value="${s}"${s === tk.priority ? ' selected' : ''}>${esc(t(`support.priority.${s}`))}</option>`).join('')}</select></label>
              <div class="kvs">
                <div><span>${esc(t('support.author'))}</span><strong>${esc(tk.author?.display_name || '—')}</strong><small>${esc(tk.author?.email || '')}</small></div>
                ${tk.org_name ? `<div><span>${esc(t('support.new.org'))}</span><strong>${esc(tk.org_name)}</strong></div>` : ''}
                ${Object.keys(ctx).length ? `<div><span>${esc(t('support.context'))}</span><code class="code small">${esc(Object.entries(ctx).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`).join('\n'))}</code></div>` : ''}
              </div>` : `
              <div class="kvs">
                <div><span>${esc(t('support.status_label'))}</span><strong>${esc(t(`support.status_help.${tk.status}`))}</strong></div>
                <div><span>${esc(t('support.new.priority'))}</span><strong>${esc(t(`support.priority.${tk.priority}`))}</strong></div>
                ${tk.org_name ? `<div><span>${esc(t('support.new.org'))}</span><strong>${esc(tk.org_name)}</strong></div>` : ''}
                <div><span>${esc(t('support.last_activity'))}</span><strong>${esc(fmt.dateTime(tk.last_reply_at))}</strong></div>
              </div>
              ${['open', 'answered'].includes(tk.status) ? `<button class="btn btn--block" id="resolve">${icon('tick')}${esc(t('support.mark_resolved'))}</button>` : ''}
              ${tk.status === 'resolved' ? `<button class="btn btn--ghost btn--block" id="reopen">${esc(t('support.reopen'))}</button>` : ''}`}
          </div></section>
          ${!staff && ['resolved', 'closed'].includes(tk.status) ? `<section class="panel"><div class="panel__body">
            <p class="label" style="margin:0 0 8px">${esc(t(tk.rating ? 'support.rated' : 'support.rate'))}</p>
            <div class="stars" role="radiogroup" aria-label="${esc(t('support.rate'))}">${[1, 2, 3, 4, 5].map(n => `<button type="button" data-n="${n}" class="${tk.rating >= n ? 'on' : ''}" aria-label="${n}/5" aria-pressed="${tk.rating === n}">${icon('star')}</button>`).join('')}</div>
          </div></section>` : ''}
        </aside>
      </div>
    </div>`;

  const reload = () => ticket(el, id, staffView);
  const form = el.querySelector('#rForm');
  form?.addEventListener('submit', e => {
    e.preventDefault(); if (!form.reportValidity()) return;
    busy(form.querySelector('[type=submit]'), async () => {
      try { await rpc('reply_ticket', { p_ticket: id, p_body: form.body.value, p_internal: !!form.internal?.checked }); toast(t('support.sent')); reload(); }
      catch (err) { toastError(err); }
    });
  });
  form?.body.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) form.requestSubmit(); });
  const setStatus = async (s, p = null) => {
    try { await rpc('set_ticket_status', { p_ticket: id, p_status: s, p_priority: p }); toast(t('common.saved')); reload(); } catch (err) { toastError(err); }
  };
  el.querySelector('#resolve')?.addEventListener('click', () => setStatus('resolved'));
  el.querySelector('#reopen')?.addEventListener('click', () => setStatus('open'));
  el.querySelector('#stSel')?.addEventListener('change', e => setStatus(e.target.value, el.querySelector('#prSel').value));
  el.querySelector('#prSel')?.addEventListener('change', e => setStatus(el.querySelector('#stSel').value, e.target.value));
  el.querySelectorAll('.stars button').forEach(b => b.addEventListener('click', async () => {
    try { await rpc('rate_ticket', { p_ticket: id, p_rating: Number(b.dataset.n) }); toast(t('support.thanks')); reload(); } catch (err) { toastError(err); }
  }));
  el.querySelector('.thread li:last-child')?.scrollIntoView({ block: 'nearest' });
}

// ── File du support (équipe E-Team Manager) ──────────────────────
async function inbox(el, r) {
  let status = r.query?.get('s') || 'open';
  el.innerHTML = `
    <div class="page page--wide">
      ${head(t('support.inbox.title'), t('support.inbox.subtitle'))}
      <div class="seg" style="margin-bottom:14px">${['open', 'answered', 'resolved', 'closed', 'all'].map(s => `<button data-s="${s}">${esc(s === 'all' ? t('support.tickets.f_all') : t(`support.status.${s}`))}</button>`).join('')}</div>
      <section class="panel" id="qBox">${loading()}</section>
    </div>`;
  const draw = async () => {
    el.querySelectorAll('[data-s]').forEach(b => b.classList.toggle('active', b.dataset.s === status));
    const box = el.querySelector('#qBox');
    box.innerHTML = loading();
    const rows = await rpc('support_queue', { p_status: status === 'all' ? null : status });
    box.innerHTML = rows.length ? `<div class="table-wrap"><table class="table">
      <thead><tr><th>#</th><th>${esc(t('support.new.subject'))}</th><th>${esc(t('support.author'))}</th><th>${esc(t('support.new.category'))}</th><th>${esc(t('support.new.priority'))}</th><th>${esc(t('support.status_label'))}</th><th>${esc(t('support.last_activity'))}</th></tr></thead>
      <tbody>${rows.map(x => `<tr class="row-click" data-id="${esc(x.id)}" tabindex="0">
        <td class="num faint">${esc(x.number)}</td><td><strong>${esc(x.subject)}</strong><br><small class="faint">${esc(x.org_name || '')}</small></td>
        <td>${esc(x.author || '—')}</td><td>${esc(t(`support.cat.${x.category}`))}</td>
        <td><span class="prio prio--${esc(x.priority)}">${esc(t(`support.priority.${x.priority}`))}</span></td>
        <td>${ticketStatus(x.status)}</td><td class="faint">${esc(fmt.relative(x.updated_at))}</td></tr>`).join('')}</tbody></table></div>`
      : emptyState(t('support.inbox.empty'));
    box.querySelectorAll('[data-id]').forEach(tr => {
      const open = () => go(`#/support/inbox/${tr.dataset.id}`);
      tr.addEventListener('click', open); tr.addEventListener('keydown', e => { if (e.key === 'Enter') open(); });
    });
  };
  el.querySelectorAll('[data-s]').forEach(b => b.addEventListener('click', () => { status = b.dataset.s; draw(); }));
  draw().catch(toastError);
}

// ── Idées & votes ─────────────────────────────────────────────────
async function ideas(el, r) {
  let sort = 'top', status = 'open', search = '';
  const focus = r.query?.get('id');
  el.innerHTML = `
    <div class="page page--mid">
      ${head(t('ideas.title'), t('ideas.subtitle'), `<button class="btn btn--primary" id="newIdea">${icon('plus')}${esc(t('ideas.new'))}</button>`)}
      <div class="ibar">
        <div class="seg">${['open', 'planned', 'done', 'all'].map(s => `<button data-st="${s}">${esc(t(`ideas.filter.${s}`))}</button>`).join('')}</div>
        <label class="isearch">${icon('search')}<input type="search" id="iq" placeholder="${esc(t('ideas.search'))}" maxlength="60"></label>
        <span class="spacer"></span>
        <div class="seg">${['top', 'new'].map(s => `<button data-so="${s}">${esc(t(`ideas.sort.${s}`))}</button>`).join('')}</div>
      </div>
      <div id="iList">${loading()}</div>
    </div>`;
  let timer = null;
  const draw = async () => {
    el.querySelectorAll('[data-st]').forEach(b => b.classList.toggle('active', b.dataset.st === status));
    el.querySelectorAll('[data-so]').forEach(b => b.classList.toggle('active', b.dataset.so === sort));
    const rows = await rpc('list_ideas', { p_sort: sort, p_status: status === 'all' ? null : status, p_search: search || null });
    const box = el.querySelector('#iList');
    box.innerHTML = rows.length ? `<ul class="ideas">${rows.map(x => `
      <li class="idea${x.id === focus ? ' idea--focus' : ''}" id="idea-${esc(x.id)}">
        <button class="vote${x.voted ? ' on' : ''}" data-vote="${esc(x.id)}" aria-pressed="${x.voted}" ${['done', 'declined'].includes(x.status) ? 'disabled' : ''}
          aria-label="${esc(t(x.voted ? 'ideas.unvote' : 'ideas.vote'))}">${icon('arrowUp')}<b>${x.votes}</b></button>
        <div class="idea__main">
          <div class="idea__top"><strong>${esc(x.title)}</strong>${istat(x.status)}</div>
          ${x.body ? `<p class="idea__body">${esc(x.body)}</p>` : ''}
          ${x.staff_note ? `<p class="idea__note">${icon('shield')}<span><b>${esc(t('support.team'))}</b> · ${esc(x.staff_note)}</span></p>` : ''}
          <div class="list__meta"><span class="chip-cat">${esc(t(`ideas.cat.${x.category}`))}</span>
            <span>${esc(x.mine ? t('ideas.by_you') : t('ideas.by', { name: x.author || '—' }))}</span><span>${esc(fmt.relative(x.created_at))}</span>
            ${state.staff ? `<button class="link small" data-manage="${esc(x.id)}">${esc(t('ideas.manage'))}</button>` : ''}
            ${(x.mine && x.status === 'new' && x.votes <= 1) || state.staff ? `<button class="link small danger-txt" data-del="${esc(x.id)}">${esc(t('common.delete'))}</button>` : ''}</div>
        </div></li>`).join('')}</ul>`
      : emptyState(t('ideas.empty'), t('ideas.empty_text'), `<button class="btn" data-new>${icon('plus')}${esc(t('ideas.new'))}</button>`);
    box.querySelector('[data-new]')?.addEventListener('click', () => ideaForm(draw));
    box.querySelectorAll('[data-vote]').forEach(b => b.addEventListener('click', async () => {
      const on = !b.classList.contains('on');
      try { const n = await rpc('vote_idea', { p_id: b.dataset.vote, p_on: on }); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); b.querySelector('b').textContent = n; }
      catch (err) { toastError(err); }
    }));
    box.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => {
      if (!await confirmDialog({ title: t('ideas.delete_title'), text: t('ideas.delete_text'), confirm: t('common.delete'), danger: true })) return;
      try { await rpc('delete_idea', { p_id: b.dataset.del }); toast(t('common.deleted')); draw(); } catch (err) { toastError(err); }
    }));
    box.querySelectorAll('[data-manage]').forEach(b => b.addEventListener('click', () => manageIdea(rows.find(x => x.id === b.dataset.manage), draw)));
    if (focus) el.querySelector(`#idea-${CSS.escape(focus)}`)?.scrollIntoView({ block: 'center' });
  };
  el.querySelector('#newIdea').addEventListener('click', () => ideaForm(draw));
  el.querySelectorAll('[data-st]').forEach(b => b.addEventListener('click', () => { status = b.dataset.st; draw().catch(toastError); }));
  el.querySelectorAll('[data-so]').forEach(b => b.addEventListener('click', () => { sort = b.dataset.so; draw().catch(toastError); }));
  el.querySelector('#iq').addEventListener('input', e => { clearTimeout(timer); timer = setTimeout(() => { search = e.target.value.trim(); draw().catch(toastError); }, 250); });
  if (focus) status = 'all';
  draw().catch(toastError);
}
const istat = s => `<span class="istat istat--${esc(s)}">${esc(t(`ideas.status.${s}`))}</span>`;

function ideaForm(onDone) {
  const m = openModal({
    title: t('ideas.new'),
    body: `<form class="form" id="iForm" novalidate>
      <p class="muted small" style="margin:0">${esc(t('ideas.form_help'))}</p>
      <label class="field"><span>${esc(t('ideas.f_title'))}</span><input name="title" required minlength="5" maxlength="120" placeholder="${esc(t('ideas.f_title_ph'))}" autofocus></label>
      <label class="field"><span>${esc(t('ideas.f_body'))}</span><textarea name="body" maxlength="3000" rows="5" placeholder="${esc(t('ideas.f_body_ph'))}"></textarea></label>
      <label class="field"><span>${esc(t('ideas.f_cat'))}</span><select name="category">${IDEA_CATS.map(c => `<option value="${c}">${esc(t(`ideas.cat.${c}`))}</option>`).join('')}</select></label>
    </form>`,
    footer: `<button class="btn btn--ghost" data-close>${esc(t('common.cancel'))}</button><button class="btn btn--primary" data-ok>${esc(t('ideas.submit'))}</button>`,
  });
  m.querySelector('[data-ok]').addEventListener('click', e => {
    const f = m.querySelector('#iForm'); if (!f.reportValidity()) return;
    const v = formData(f);
    busy(e.currentTarget, async () => {
      try { await rpc('create_idea', { p_title: v.title, p_body: v.body, p_category: v.category }); closeModal(); toast(t('ideas.created')); onDone(); }
      catch (err) { toastError(err); }
    });
  });
}

function manageIdea(x, onDone) {
  const m = openModal({
    title: t('ideas.manage'),
    body: `<form class="form" id="mForm">
      <p class="muted" style="margin:0"><strong>${esc(x.title)}</strong></p>
      <label class="field"><span>${esc(t('support.status_label'))}</span><select name="status">${IDEA_STATUS.map(s => `<option value="${s}"${s === x.status ? ' selected' : ''}>${esc(t(`ideas.status.${s}`))}</option>`).join('')}</select></label>
      <label class="field"><span>${esc(t('ideas.staff_note'))}</span><textarea name="note" maxlength="1000" rows="3">${esc(x.staff_note || '')}</textarea></label>
    </form>`,
    footer: `<button class="btn btn--ghost" data-close>${esc(t('common.cancel'))}</button><button class="btn btn--primary" data-ok>${esc(t('common.save'))}</button>`,
  });
  m.querySelector('[data-ok]').addEventListener('click', e => {
    const v = formData(m.querySelector('#mForm'));
    busy(e.currentTarget, async () => {
      try { await rpc('set_idea_status', { p_id: x.id, p_status: v.status, p_note: v.note }); closeModal(); toast(t('common.saved')); onDone(); }
      catch (err) { toastError(err); }
    });
  });
}


// Contacter le support sur Discord : serveur E-Team Manager et pseudo du fondateur
export function discordHelp() {
  const invite = /^https:\/\/(discord\.gg|discord\.com\/invite)\//.test(CONFIG.supportDiscordInvite || '') ? CONFIG.supportDiscordInvite : '';
  const handle = CONFIG.supportDiscordHandle || '';
  const m = openModal({
    title: t('support.discord.title'),
    body: `<div class="stack">
      <p class="muted">${esc(t('support.discord.intro'))}</p>
      <div class="dsc-row">${icon('users')}<div><strong>${esc(t('support.discord.server'))}</strong>
        <small>${esc(invite ? t('support.discord.server_text') : t('support.discord.server_soon'))}</small></div>
        ${invite ? `<a class="btn btn--primary" href="${esc(invite)}" target="_blank" rel="noopener noreferrer">${icon('external')}${esc(t('support.discord.join'))}</a>` : ''}</div>
      ${handle ? `<div class="dsc-row">${icon('discord')}<div><strong>${esc(t('support.discord.direct'))}</strong>
        <small>${esc(t('support.discord.direct_text'))}</small></div>
        <button class="btn" data-copy>${icon('copy')}<span>${esc(handle)}</span></button></div>` : ''}
      <p class="faint small">${esc(t('support.discord.ticket_hint'))}</p></div>`,
    footer: `<a class="btn btn--ghost" href="#/support/tickets/new">${esc(t('support.help.contact'))}</a><button class="btn" data-close>${esc(t('common.close'))}</button>`,
  });
  m.querySelector('[data-copy]')?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(handle); toast(t('support.discord.copied')); } catch { /* ignore */ }
  });
}
