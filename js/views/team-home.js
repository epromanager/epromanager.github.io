// Accueil de l'équipe : annonce, prochains événements (réponses), dispos de la semaine,
// effectif, derniers résultats, objectifs de coaching du joueur.
import { sb, q, rpc } from '../core/api.js';
import { t, fmt } from '../core/i18n.js';
import { state, teamById, directory, uid, can } from '../core/store.js';
import { esc, icon, avatar, teamMark, gameChip, loading, emptyState, safeColor } from '../core/ui.js';
import { richView } from '../core/rich.js';
import { listEvents, colorOf, rsvpButtons, bindRsvp, openEventDetails, myPart, availabilityOn } from '../core/events.js';
import { startOfWeek } from './planning.js';
import { teamHref } from '../app.js';
import { rosterOf, posLabel } from './roster.js';
import { matchRow } from './team-stats.js';
import { prioColor } from './tasks.js';

export async function render(el, r) {
  const team = teamById(r.teamId);
  el.innerHTML = `<div class="page">${loading()}</div>`;
  const now = new Date(); const from = new Date(now); from.setHours(0, 0, 0, 0);
  const week = startOfWeek(now);
  const [events, recent, stats, goals, mySlots, myTasks] = await Promise.all([
    listEvents(from, new Date(from.getTime() + 14 * 864e5), team.id),
    q(sb.from('matches').select('*').eq('team_id', team.id).order('played_at', { ascending: false }).limit(4)),
    rpc('team_stats', { p_team: team.id }),
    q(sb.from('coaching_notes').select('id, title, kind, status, player_id, created_at').eq('team_id', team.id).eq('kind', 'goal').eq('status', 'open').order('created_at', { ascending: false }).limit(6)),
    q(sb.from('availability_slots').select('slot_start').eq('org_id', state.ctx.org.id).eq('user_id', uid()).eq('status', 'available')
      .gte('slot_start', week.toISOString()).lt('slot_start', new Date(week.getTime() + 7 * 864e5).toISOString())),
    myOpenTasks(team.id),
    directory(),
  ]);
  if (!el.isConnected || !state.ctx) return;   // page quittée pendant le chargement
  const roster = rosterOf(team);
  const players = roster.filter(p => p.tm.team_role === 'player');
  const upcoming = events.filter(e => e.status !== 'cancelled' && new Date(e.ends_at) > now);
  const toAnswer = upcoming.filter(e => myPart(e)?.response === 'pending');
  const m = stats.matches;
  const myGoals = goals.filter(g => g.player_id === uid());
  const isPlayer = ['player', 'substitute'].includes(team.my_role);
  // Mes dispos sur chaque convocation sans réponse (aide à répondre)
  const myAv = new Map();
  await Promise.all(toAnswer.slice(0, 5).map(async ev => {
    try { myAv.set(ev.id, (await availabilityOn(ev.starts_at, ev.ends_at, [uid()])).get(uid()) || 'unknown'); } catch { /* sans dispo */ }
  }));
  if (!el.isConnected) return;

  el.innerHTML = `
    <div class="page" style="--g:${safeColor(team.color || team.game.color)}">
      <div class="team-head">
        ${teamMark(team, 64)}
        <div class="team-head__txt"><span class="team-head__eyebrow" style="--g:${esc(team.game.color)}">${esc(team.game.name)}</span><h1>${esc(team.name)}</h1>
          <p>${team.my_role ? `<span class="role-badge">${esc(t(`team_roles.${team.my_role}`))}</span>` : ''}
            ${team.description ? `<span>${esc(team.description)}</span>` : ''}</p></div>
      </div>

      ${team.announcement ? `<section class="announce">${icon('megaphone')}<div>${richView(team.announcement)}
        ${team.announcement_at ? `<small>${esc(fmt.relative(team.announcement_at))}</small>` : ''}</div></section>` : ''}

      ${toAnswer.length ? `<section class="confirm" aria-labelledby="cfTitle">
        <div class="confirm__head">${icon('clock')}<div><h2 id="cfTitle">${esc(t('home.confirm_title', { n: toAnswer.length }))}</h2>
          <p>${esc(t('home.confirm_text'))}</p></div></div>
        <ul class="confirm__list">${toAnswer.slice(0, 5).map(ev => `
          <li data-id="${esc(ev.id)}">
            <div class="confirm__when"><b>${esc(fmt.weekday(ev.starts_at))} ${new Date(ev.starts_at).getDate()}</b><span class="num">${esc(fmt.time(ev.starts_at))} – ${esc(fmt.time(ev.ends_at))}</span></div>
            <div class="confirm__main"><button type="button" class="link confirm__title" data-open="${esc(ev.id)}">${esc(ev.title)}</button>
              ${myAv.get(ev.id) ? `<small class="faint">${esc(t(`events.av_hint.${myAv.get(ev.id)}`))}</small>` : ''}</div>
            ${rsvpButtons(ev)}
          </li>`).join('')}</ul>
      </section>` : ''}

      <div class="big-stats">
        <div><b>${upcoming.length}</b><span>${esc(t('team.stats.events_14d'))}</span></div>
        <div><b class="${toAnswer.length ? 'text-warn' : ''}">${toAnswer.length}</b><span>${esc(t('home.to_answer'))}</span></div>
        <div><b>${players.length}<span class="faint" style="font-size:1rem">/${team.game.team_size}</span></b><span>${esc(t('team.stats.starters'))}</span></div>
        <div><b>${m.total ? fmt.percent(m.wins / m.total) : '—'}</b><span>${esc(t('team.stats.winrate'))}</span></div>
      </div>

      <div class="grid grid--main">
        <section class="panel"><div class="panel__head"><h2>${esc(t('dashboard.upcoming'))}</h2>
          <a class="btn btn--sm btn--ghost" href="${teamHref(team.id, 'planning')}">${esc(t('dashboard.see_planning'))}</a></div>
          ${upcoming.length ? `<ul class="list list--click agenda">${upcoming.slice(0, 8).map(ev => `
            <li data-id="${esc(ev.id)}" tabindex="0" style="--c:${colorOf(ev)}"><div class="agenda__date"><small>${esc(fmt.weekday(ev.starts_at))}</small><b>${new Date(ev.starts_at).getDate()}</b></div>
              <i class="agenda__bar" style="--c:${colorOf(ev)}"></i>
              <div class="list__main"><div class="list__title">${esc(ev.title)}</div>
                <div class="list__meta num">${esc(fmt.time(ev.starts_at))} – ${esc(fmt.time(ev.ends_at))}${ev.location ? ` · ${esc(ev.location)}` : ''}</div>
                ${myPart(ev) ? `<div style="margin-top:8px">${rsvpButtons(ev)}</div>` : ''}</div></li>`).join('')}</ul>`
          : emptyState(t('dashboard.no_events'), can('events.manage', team.id) ? t('home.plan_hint') : '',
              can('events.manage', team.id) ? `<a class="btn" href="${teamHref(team.id, 'planning')}">${icon('plus')}${esc(t('planning.new'))}</a>` : '')}</section>

        <div class="stack">
          ${isPlayer ? `<section class="panel"><div class="panel__head"><h2>${esc(t('home.my_week'))}</h2>
            <a class="btn btn--sm btn--ghost" href="${teamHref(team.id, 'availability')}">${esc(t(mySlots.length ? 'common.edit' : 'home.fill'))}</a></div>
            <div class="panel__body">${mySlots.length
              ? `<p><b class="num">${mySlots.length}</b> ${esc(t('home.hours_available', { n: mySlots.length }))}</p>`
              : `<p class="faint">${esc(t('home.no_availability'))}</p>`}</div></section>` : ''}

          ${myTasks.length ? `<section class="panel"><div class="panel__head"><h2>${esc(t('home.my_tasks'))} <span class="faint">${myTasks.length}</span></h2>
            <a class="btn btn--sm btn--ghost" href="${teamHref(team.id, 'tasks')}" data-mine>${esc(t('dashboard.see_all'))}</a></div>
            <ul class="list">${myTasks.slice(0, 6).map(x => {
              const late = x.due_date && new Date(x.due_date) < new Date(new Date().toDateString());
              return `<li><span class="prio" style="--c:${prioColor(x.priority)}" title="${esc(t(`tasks.prio.${x.priority}`))}"></span>
                <div class="list__main"><div class="list__title">${esc(x.title)}</div>
                <div class="list__meta">${esc(t(`tasks.status.${x.status}`))}${x.team_id ? '' : ` · ${esc(t('home.org_task'))}`}${x.due_date ? ` · <span class="${late ? 'text-warn' : ''}">${esc(fmt.date(x.due_date, { day: 'numeric', month: 'short' }))}</span>` : ''}</div></div></li>`;
            }).join('')}</ul></section>` : ''}

          ${myGoals.length ? `<section class="panel"><div class="panel__head"><h2>${esc(t('home.my_goals'))}</h2>
            <a class="btn btn--sm btn--ghost" href="${teamHref(team.id, 'coaching')}">${esc(t('dashboard.see_all'))}</a></div>
            <ul class="list">${myGoals.map(g => `<li>${icon('flag')}<div class="list__main"><div class="list__title">${esc(g.title)}</div></div></li>`).join('')}</ul></section>` : ''}

          <section class="panel"><div class="panel__head"><h2>${esc(t('nav.team.roster'))}</h2>
            <a class="btn btn--sm btn--ghost" href="${teamHref(team.id, 'roster')}">${esc(t('dashboard.see_all'))}</a></div>
            <ul class="list">${roster.slice(0, 7).map(p => `<li>${avatar(p, 30)}<div class="list__main"><div class="list__title">${esc(p.tm.ign || p.display_name)}</div>
              <div class="list__meta">${esc(t(`team_roles.${p.tm.team_role}`))}${p.tm.position ? ` · ${esc(posLabel(team, p.tm.position))}` : ''}</div></div></li>`).join('')
              || `<li class="faint">${esc(t('team.roster_empty'))}</li>`}</ul></section>

          <section class="panel"><div class="panel__head"><h2>${esc(t('team.recent'))}</h2>
            <a class="btn btn--sm btn--ghost" href="${teamHref(team.id, 'stats')}">${esc(t('dashboard.see_all'))}</a></div>
            <ul class="list">${recent.map(x => matchRow(team, x)).join('') || `<li class="faint">${esc(t('team.no_matches'))}</li>`}</ul></section>
        </div>
      </div>
    </div>`;

  const reload = () => { window.dispatchEvent(new Event('etm:counts')); render(el, r); };
  bindRsvp(el, reload);
  el.querySelector('[data-mine]')?.addEventListener('click', () => sessionStorage.setItem('etm_task_scope', 'mine'));
  el.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => openEventDetails(upcoming.find(x => x.id === b.dataset.open), reload)));
  el.querySelectorAll('.agenda > li').forEach(li => {
    const open = () => openEventDetails(upcoming.find(x => x.id === li.dataset.id), reload);
    li.addEventListener('click', e => { if (!e.target.closest('button')) open(); });
    li.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target === li) open(); });
  });
}

// Tâches ouvertes qui me sont attribuées : celles de l'équipe et celles de la structure
async function myOpenTasks(teamId) {
  const mine = await q(sb.from('task_assignees').select('task_id').eq('user_id', uid()));
  if (!mine.length) return [];
  const PR = { urgent: 0, high: 1, normal: 2, low: 3 };
  const rows = await q(sb.from('tasks').select('id, title, status, priority, due_date, team_id').eq('org_id', state.ctx.org.id)
    .neq('status', 'done').in('id', mine.map(x => x.task_id)));
  return rows.filter(x => !x.team_id || x.team_id === teamId).sort((a, b) => (a.due_date || '9').localeCompare(b.due_date || '9') || PR[a.priority] - PR[b.priority]);
}
