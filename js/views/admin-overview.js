// Administration — vue d'ensemble : chiffres clés, points à traiter, équipes, semaine, activité récente.
import { sb, q, rpc } from '../core/api.js';
import { t, fmt } from '../core/i18n.js';
import { state, activeTeams, can, directory, person } from '../core/store.js';
import { esc, icon, avatar, teamMark, loading, emptyState, safeColor } from '../core/ui.js';
import { listEvents, colorOf, openEventDetails } from '../core/events.js';
import { teamHref, adminHref } from '../app.js';
import { startOfWeek } from './planning.js';

export async function render(el, r) {
  el.innerHTML = `<div class="page">${loading()}</div>`;
  const now = new Date();
  const week = startOfWeek(now);
  const [ov, events, activity] = await Promise.all([
    rpc('admin_overview', { p_org: state.ctx.org.id }),
    listEvents(week, new Date(week.getTime() + 7 * 864e5)),
    can('activity.view') ? q(sb.from('activity_log').select('*').eq('org_id', state.ctx.org.id).order('created_at', { ascending: false }).limit(8)) : [],
    directory(),
  ]);
  const teams = activeTeams();
  const counts = id => (state.directory || []).filter(p => p.teams.some(x => x.team_id === id && x.team_role === 'player')).length;
  const issues = [
    ...ov.teams_without_manager.map(x => ({ team: x, text: t('overview.no_manager', { team: x.name }), href: teamHref(x.id, 'roster') })),
    ...ov.teams_incomplete.map(x => ({ team: x, text: t('overview.incomplete', { team: x.name, n: x.players, size: x.size }), href: teamHref(x.id, 'roster') })),
    ...ov.teams_no_event.map(x => ({ team: x, text: t('overview.no_event', { team: x.name }), href: teamHref(x.id, 'planning') })),
    ...(ov.members_without_team ? [{ text: t('overview.no_team_members', { n: ov.members_without_team }), href: adminHref('members') }] : []),
  ];
  const upcoming = events.filter(e => e.status !== 'cancelled' && new Date(e.ends_at) > now);

  el.innerHTML = `
    <div class="page">
      <div class="page-head"><div><h1>${esc(t('nav.admin.overview'))}</h1><p>${esc(t('overview.subtitle', { org: state.ctx.org.name }))}</p></div>
        <div class="page-head__actions">
          ${can('members.manage') ? `<a class="btn" href="${adminHref('invitations')}">${icon('link')}${esc(t('invitations.new'))}</a>` : ''}
          ${can('teams.manage') ? `<a class="btn btn--primary" href="${adminHref('teams')}">${icon('plus')}${esc(t('teams.new'))}</a>` : ''}</div></div>

      <div class="big-stats">
        <div><b>${ov.teams}</b><span>${esc(t('overview.teams'))}</span></div>
        <div><b>${ov.players}</b><span>${esc(t('overview.players'))}</span></div>
        <div><b>${ov.events_7d}</b><span>${esc(t('overview.events_7d'))}</span></div>
        <div><b class="${ov.pending_invitations ? 'text-warn' : ''}">${ov.pending_invitations}</b><span>${esc(t('overview.pending_inv'))}</span></div>
      </div>

      <div class="grid grid--main">
        <div class="stack">
          <section class="panel"><div class="panel__head"><h2>${esc(t('overview.teams_title'))}</h2>
            ${can('teams.manage') ? `<a class="btn btn--sm btn--ghost" href="${adminHref('teams')}">${esc(t('overview.manage_teams'))}</a>` : ''}</div>
            <div class="panel__body">${teams.length ? `<div class="team-tiles">${teams.map(x => `
              <a class="team-tile2" href="${teamHref(x.id)}" style="--g:${safeColor(x.color || x.game.color)}">${teamMark(x, 40)}
                <div><strong>${esc(x.name)}</strong><small>${esc(x.game.name)} · ${esc(t('overview.n_players', { n: counts(x.id), size: x.game.team_size }))}</small></div>${icon('chevronRight')}</a>`).join('')}</div>`
              : emptyState(t('overview.no_teams'), t('overview.no_teams_text'), can('teams.manage') ? `<a class="btn btn--primary" href="${adminHref('teams')}">${icon('plus')}${esc(t('teams.new'))}</a>` : '')}</div></section>

          <section class="panel"><div class="panel__head"><h2>${esc(t('overview.week'))}</h2>
            <a class="btn btn--sm btn--ghost" href="${adminHref('planning')}">${esc(t('dashboard.see_planning'))}</a></div>
            ${upcoming.length ? `<ul class="list list--click agenda">${upcoming.slice(0, 10).map(ev => `
              <li data-id="${esc(ev.id)}" tabindex="0"><div class="agenda__date"><small>${esc(fmt.weekday(ev.starts_at))}</small><b>${new Date(ev.starts_at).getDate()}</b></div>
                <i class="agenda__bar" style="--c:${colorOf(ev)}"></i>
                <div class="list__main"><div class="list__title">${esc(ev.title)}</div>
                  <div class="list__meta num">${esc(fmt.time(ev.starts_at))}${ev.team_ids?.length ? ` · ${esc(ev.team_ids.map(id => teams.find(x => x.id === id)?.name).filter(Boolean).join(', '))}` : ''}</div></div></li>`).join('')}</ul>`
            : emptyState(t('dashboard.no_events'))}</section>
        </div>

        <div class="stack">
          <section class="panel"><div class="panel__head"><h2>${esc(t('overview.todo'))}</h2><span class="faint small">${issues.length}</span></div>
            ${issues.length ? `<ul class="list list--click issues">${issues.slice(0, 6).map(i => `<li><a class="row spacer" href="${esc(i.href)}" style="gap:10px">${icon('flag')}<span class="list__main">${esc(i.text)}</span></a></li>`).join('')}
              ${issues.length > 6 ? `<li class="faint small">${esc(t('overview.more', { n: issues.length - 6 }))}</li>` : ''}</ul>`
              : `<div class="panel__body"><p class="faint">${esc(t('overview.all_good'))}</p></div>`}</section>
          ${activity.length ? `<section class="panel"><div class="panel__head"><h2>${esc(t('nav.admin.activity'))}</h2>
            <a class="btn btn--sm btn--ghost" href="${adminHref('activity')}">${esc(t('dashboard.see_all'))}</a></div>
            <ul class="list">${activity.map(a => { const p = person(a.actor_id); return `<li>${avatar(p || {}, 26)}<div class="list__main">
              <div class="list__title small">${esc(p?.display_name || t('activity.someone'))} · ${esc((l => (l.startsWith('activity.') ? a.action : l))(t(`activity.actions.${a.action.replace('.', '_')}`)))}${a.label ? ` <span class="faint">${esc(a.label)}</span>` : ''}</div>
              <div class="list__meta">${esc(fmt.relative(a.created_at))}</div></div></li>`; }).join('')}</ul></section>` : ''}
        </div>
      </div>
    </div>`;
  el.querySelectorAll('.agenda > li').forEach(li => li.addEventListener('click', () => openEventDetails(upcoming.find(x => x.id === li.dataset.id), () => render(el, r))));
}
