// Administration — supervision des événements : taux de réponse et de présence, toutes équipes.
import { rpc } from '../core/api.js';
import { t, fmt } from '../core/i18n.js';
import { state, activeTeams, categories } from '../core/store.js';
import { esc, icon, loading, emptyState, safeColor } from '../core/ui.js';
import { listEvents, openEventDetails, openEventForm } from '../core/events.js';

export async function render(el) {
  el.innerHTML = `<div class="page">${loading()}</div>`;
  await categories();
  let range = sessionStorage.getItem('etm_ev_range') || 'past';
  let team = '';

  async function draw() {
    const now = new Date();
    const from = range === 'past' ? new Date(now.getTime() - 30 * 864e5) : now;
    const to = range === 'past' ? now : new Date(now.getTime() + 30 * 864e5);
    const rows = (await rpc('events_report', { p_org: state.ctx.org.id, p_from: from.toISOString(), p_to: to.toISOString() }))
      .filter(e => !team || e.teams.includes(team));
    if (range === 'next') rows.reverse();
    const teams = activeTeams();
    const pct = (a, b) => (b ? fmt.percent(a / b) : '—');
    const bar = (a, b) => (b ? `<span class="wr__bar" style="width:70px"><i style="width:${Math.round(a / b * 100)}%"></i></span>` : '');
    const answered = rows.reduce((s, e) => s + e.answered, 0), invited = rows.reduce((s, e) => s + e.invited, 0);
    const present = rows.reduce((s, e) => s + e.present, 0), checked = rows.reduce((s, e) => s + e.checked, 0);

    el.innerHTML = `
      <div class="page">
        <div class="page-head"><div><h1>${esc(t('nav.admin.events'))}</h1><p>${esc(t('admin_events.subtitle'))}</p></div>
          <div class="page-head__actions"><button class="btn btn--primary" id="newEv">${icon('plus')}${esc(t('events.new'))}</button></div></div>
        <div class="cal-toolbar">
          <div class="seg"><button data-r="past" class="${range === 'past' ? 'active' : ''}">${esc(t('admin_events.past'))}</button>
            <button data-r="next" class="${range === 'next' ? 'active' : ''}">${esc(t('admin_events.next'))}</button></div>
          <select class="input input--sm" id="tF" aria-label="${esc(t('planning.all_teams'))}" style="width:auto"><option value="">${esc(t('planning.all_teams'))}</option>
            ${teams.map(x => `<option value="${esc(x.id)}"${team === x.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
        </div>
        <div class="big-stats">
          <div><b>${rows.length}</b><span>${esc(t('admin_events.count'))}</span></div>
          <div><b>${pct(answered, invited)}</b><span>${esc(t('admin_events.answer_rate'))}</span></div>
          <div><b>${pct(present, checked)}</b><span>${esc(t('admin_events.presence_rate'))}</span></div>
          <div><b>${rows.filter(e => e.status === 'cancelled').length}</b><span>${esc(t('admin_events.cancelled'))}</span></div>
        </div>
        <section class="panel">${rows.length ? `<div class="table-wrap"><table class="table">
          <thead><tr><th>${esc(t('admin_events.event'))}</th><th>${esc(t('admin_events.teams'))}</th><th>${esc(t('admin_events.answers'))}</th><th>${esc(t('admin_events.presence'))}</th></tr></thead>
          <tbody>${rows.map(e => {
            const cat = state.categories.find(c => c.id === e.category_id);
            return `<tr data-id="${esc(e.id)}" class="clickable"><td><div class="row" style="gap:10px"><i class="dot" style="--c:${safeColor(cat?.color, '#64748B')}"></i>
              <div><strong${e.status === 'cancelled' ? ' class="faint" style="text-decoration:line-through"' : ''}>${esc(e.title)}</strong>
              <div class="faint small num">${esc(fmt.dateTime(e.starts_at))}</div></div></div></td>
              <td class="small">${esc(e.teams.map(id => teams.find(x => x.id === id)?.name).filter(Boolean).join(', ') || t('events.org_wide'))}</td>
              <td><div class="row" style="gap:8px">${bar(e.answered, e.invited)}<span class="num small">${e.answered}/${e.invited}</span></div></td>
              <td><div class="row" style="gap:8px">${e.checked ? `${bar(e.present, e.checked)}<span class="num small">${e.present}/${e.checked}</span>` : `<span class="faint small">${esc(t('admin_events.not_checked'))}</span>`}</div></td></tr>`;
          }).join('')}</tbody></table></div>` : emptyState(t('admin_events.empty'))}</section>
      </div>`;
    el.querySelectorAll('[data-r]').forEach(b => b.addEventListener('click', () => { range = b.dataset.r; sessionStorage.setItem('etm_ev_range', range); draw(); }));
    el.querySelector('#tF').addEventListener('change', e => { team = e.target.value; draw(); });
    el.querySelector('#newEv').addEventListener('click', () => openEventForm({ onSaved: draw }));
    el.querySelectorAll('tr[data-id]').forEach(tr => tr.addEventListener('click', async () => {
      const d = new Date(rows.find(x => x.id === tr.dataset.id).starts_at);
      const evs = await listEvents(new Date(d.getTime() - 864e5), new Date(d.getTime() + 864e5));
      const ev = evs.find(x => x.id === tr.dataset.id); if (ev) openEventDetails(ev, draw);
    }));
  }
  await draw();
}
