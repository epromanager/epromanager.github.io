// Administration — statistiques comparées des équipes (90 jours) : résultats, assiduité.
import { rpc } from '../core/api.js';
import { t, fmt } from '../core/i18n.js';
import { activeTeams } from '../core/store.js';
import { esc, icon, teamMark, loading, emptyState, safeColor } from '../core/ui.js';
import { isBattleRoyale } from '../core/game.js';
import { teamHref } from '../app.js';

export async function render(el) {
  el.innerHTML = `<div class="page">${loading()}</div>`;
  const teams = activeTeams();
  const stats = await Promise.all(teams.map(x => rpc('team_stats', { p_team: x.id }).catch(() => null)));
  const rows = teams.map((x, i) => {
    const s = stats[i]; if (!s) return null;
    const att = s.attendance || [];
    const checked = att.reduce((n, a) => n + a.checked, 0), present = att.reduce((n, a) => n + a.present + a.late, 0);
    const invited = att.reduce((n, a) => n + a.invited, 0), noAnswer = att.reduce((n, a) => n + a.no_answer, 0);
    return { team: x, m: s.matches, presence: checked ? present / checked : null, answers: invited ? (invited - noAnswer) / invited : null };
  }).filter(Boolean);
  const pct = v => (v == null ? '—' : fmt.percent(v));
  const bar = v => (v == null ? '' : `<span class="wr__bar" style="width:90px"><i style="width:${Math.round(v * 100)}%"></i></span>`);

  el.innerHTML = `
    <div class="page">
      <div class="page-head"><div><h1>${esc(t('nav.admin.stats'))}</h1><p>${esc(t('admin_stats.subtitle'))}</p></div></div>
      ${rows.length ? `<section class="panel"><div class="table-wrap"><table class="table">
        <thead><tr><th>${esc(t('admin_stats.team'))}</th><th>${esc(t('matches.played'))}</th><th>${esc(t('team.stats.winrate'))}</th><th>${esc(t('admin_events.answer_rate'))}</th><th>${esc(t('admin_events.presence_rate'))}</th><th></th></tr></thead>
        <tbody>${rows.map(x => `<tr>
          <td><div class="row" style="gap:10px">${teamMark(x.team, 30)}<div><strong>${esc(x.team.name)}</strong><div class="faint small">${esc(x.team.game.name)}</div></div></div></td>
          <td class="num">${x.m.total}</td>
          <td>${isBattleRoyale(x.team.game) ? '<span class="faint small">BR</span>' : `<div class="row" style="gap:8px">${bar(x.m.total ? x.m.wins / x.m.total : null)}<span class="num small">${pct(x.m.total ? x.m.wins / x.m.total : null)}</span></div>`}</td>
          <td><div class="row" style="gap:8px">${bar(x.answers)}<span class="num small">${pct(x.answers)}</span></div></td>
          <td><div class="row" style="gap:8px">${bar(x.presence)}<span class="num small">${pct(x.presence)}</span></div></td>
          <td><a class="icon-btn" href="${teamHref(x.team.id, 'stats')}" aria-label="${esc(t('admin_stats.open', { team: x.team.name }))}">${icon('chevronRight')}</a></td></tr>`).join('')}</tbody></table></div></section>`
      : emptyState(t('overview.no_teams'))}
      <p class="faint small" style="margin-top:10px">${esc(t('admin_stats.period'))}</p>
    </div>`;
}
