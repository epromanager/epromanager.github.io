// Journal d'activité de la structure
import { sb, q } from '../core/api.js';
import { t, fmt } from '../core/i18n.js';
import { state, directory, person, teamById, feature } from '../core/store.js';
import { esc, avatar, loading, emptyState, lockBadge } from '../core/ui.js';

export async function render(el) {
  el.innerHTML = `<div class="page">${loading()}</div>`;
  if (!feature('activity_log')) {
    el.innerHTML = `<div class="page page--narrow"><div class="page-head"><div><h1>${esc(t('activity.title'))}</h1></div>${lockBadge()}</div>
      ${emptyState(t('plans.locked'), t('activity.locked_text'))}</div>`;
    return;
  }
  await directory();
  const rows = await q(sb.from('activity_log').select('*').eq('org_id', state.ctx.org.id).order('created_at', { ascending: false }).limit(200));
  el.innerHTML = `
    <div class="page page--narrow">
      <div class="page-head"><div><h1>${esc(t('activity.title'))}</h1><p>${esc(t('activity.subtitle'))}</p></div></div>
      <section class="panel">${rows.length ? `<ul class="list feed">${rows.map(a => {
        const who = person(a.actor_id);
        const label = t(`activity.actions.${a.action.replace('.', '_')}`);
        const known = !label.startsWith('activity.actions.');
        return `<li>${avatar(who || { display_name: '?' }, 30)}
          <div class="list__main"><div>${esc(who?.display_name || t('activity.someone'))} <span class="muted">${esc(known ? label : a.action)}</span>
            ${a.label ? `<strong>${esc(a.label)}</strong>` : ''}</div>
            ${a.team_id && teamById(a.team_id) ? `<div class="faint small">${esc(teamById(a.team_id).name)}</div>` : ''}</div>
          <time datetime="${esc(a.created_at)}" title="${esc(fmt.dateTime(a.created_at))}">${esc(fmt.relative(a.created_at))}</time></li>`;
      }).join('')}</ul>` : emptyState(t('activity.empty'))}</section>
    </div>`;
}
