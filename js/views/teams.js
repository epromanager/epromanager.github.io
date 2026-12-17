// Gestion des équipes de la structure (créer, modifier, archiver) + jeux personnalisés
import { sb, q } from '../core/api.js';
import { t } from '../core/i18n.js';
import { state, can, limit, atLimit, directory } from '../core/store.js';
import { logoField, bindLogoField } from '../core/logo.js';
import { esc, icon, safeColor, gameChip, openModal, closeModal, confirmDialog, busy, formData, toast, toastError, loading
  , emptyState, teamMark } from '../core/ui.js';
import { orgHref, refreshOrg } from '../app.js';

export async function render(el) {
  el.innerHTML = `<div class="page">${loading()}</div>`;
  const [games] = await Promise.all([q(sb.from('games').select('*').eq('is_active', true).order('sort')), directory()]);
  const manage = can('teams.manage');
  const teams = state.ctx.teams;
  const full = atLimit('max_teams', 'teams');
  const counts = Object.fromEntries(teams.map(tm => [tm.id, (state.directory || []).filter(p => p.teams.some(x => x.team_id === tm.id)).length]));

  el.innerHTML = `
    <div class="page">
      <div class="page-head"><div><h1>${esc(t('teams.title'))}</h1><p>${esc(t('teams.subtitle'))}</p></div>
        <div class="page-head__actions">
          ${manage ? `<button class="btn" id="newGame">${icon('gamepad')}${esc(t('teams.custom_game'))}</button>
          <button class="btn btn--primary" id="newTeam"${full ? ' disabled' : ''}>${icon('plus')}${esc(t('teams.new'))}</button>` : ''}</div></div>
      ${full ? `<p class="note note--warn" style="margin-bottom:16px">${esc(t('plans.limit_reached', { n: limit('max_teams') }))} <a class="link" href="${orgHref('plan')}">${esc(t('plans.upgrade'))}</a></p>` : ''}
      ${teams.length ? `<section class="panel"><div class="table-wrap"><table class="table">
        <thead><tr><th>${esc(t('teams.team'))}</th><th>${esc(t('teams.game'))}</th><th>${esc(t('teams.members'))}</th><th></th></tr></thead>
        <tbody>${teams.map(tm => `
          <tr${tm.archived ? ' class="faint"' : ''}>
            <td><a class="person" href="${orgHref('team', tm.id)}"><span class="org-mark org-mark--ph" style="--s:32px;--c:${safeColor(tm.color || tm.game.color)}">${esc(tm.tag || tm.game.short_name || '')}</span>
              <span class="person__txt"><strong>${esc(tm.name)}</strong>${tm.archived ? `<small>${esc(t('teams.archived'))}</small>` : ''}</span></a></td>
            <td>${gameChip(tm.game)} <span class="muted small">${esc(tm.game.name)}</span></td>
            <td class="num">${counts[tm.id] ?? '—'}</td>
            <td style="text-align:right">${manage || tm.perms.includes('teams.manage') ? `<button class="btn btn--sm btn--ghost" data-edit="${esc(tm.id)}">${icon('edit')}${esc(t('common.edit'))}</button>` : ''}</td>
          </tr>`).join('')}</tbody></table></div></section>`
      : emptyState(t('teams.empty'), t('teams.empty_text'))}
    </div>`;

  el.querySelector('#newTeam')?.addEventListener('click', () => teamForm(null, games, () => render(el)));
  el.querySelector('#newGame')?.addEventListener('click', () => gameForm(() => render(el)));
  el.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => teamForm(teams.find(x => x.id === b.dataset.edit), games, () => render(el))));
}

function teamForm(tm, games, onDone) {
  const m = openModal({
    title: tm ? tm.name : t('teams.new'),
    body: `<form class="form" id="tForm" novalidate>
      <label class="field"><span>${esc(t('teams.name'))}</span><input name="name" required minlength="2" maxlength="50" value="${esc(tm?.name || '')}" placeholder="${esc(t('teams.name_ph'))}" autofocus></label>
      <div class="form__row">
        <label class="field"><span>${esc(t('teams.game'))}</span><select name="game_id" required>
          ${games.map(g => `<option value="${esc(g.id)}"${tm?.game.id === g.id ? ' selected' : ''}>${esc(g.name)}${g.org_id ? ' ★' : ''}</option>`).join('')}</select></label>
        <label class="field"><span>${esc(t('onboarding.tag'))}</span><input name="tag" maxlength="6" pattern="[A-Za-z0-9]{1,6}" value="${esc(tm?.tag || '')}"></label>
      </div>
      <div class="form__row">
        <label class="field"><span>${esc(t('teams.color'))}</span><input type="color" name="color" value="${safeColor(tm?.color, '#FF6B1A')}"></label>
        ${tm ? logoField({ value: tm.logo_url, label: t('teams.logo'), mark: teamMark({ ...tm, logo_url: null }, 56) })
          : `<div class="field"><span>${esc(t('teams.logo'))}</span><small>${esc(t('logo.after_create'))}</small></div>`}
      </div>
      <label class="field"><span>${esc(t('teams.description'))}</span><textarea name="description" maxlength="300" rows="3">${esc(tm?.description || '')}</textarea></label>
    </form>`,
    footer: `${tm ? `<button class="btn ${tm.archived ? '' : 'btn--danger'}" data-arch>${esc(t(tm.archived ? 'teams.unarchive' : 'teams.archive'))}</button>
      ${tm.archived ? `<button class="btn btn--danger" data-del>${icon('trash')}</button>` : ''}<span class="spacer"></span>` : ''}
      <button class="btn btn--ghost" data-close>${esc(t('common.cancel'))}</button>
      <button class="btn btn--primary" data-ok>${esc(t(tm ? 'common.save' : 'teams.create'))}</button>`,
  });
  const done = async msg => { closeModal(); toast(msg); await refreshOrg(); onDone(); };
  if (tm) bindLogoField(m, { folder: `${state.ctx.org.id}/teams/${tm.id}` });
  m.querySelector('[data-ok]').addEventListener('click', e => {
    const form = m.querySelector('#tForm'); if (!form.reportValidity()) return;
    const v = formData(form);
    if (v.logo_url === '') v.logo_url = null;
    busy(e.currentTarget, async () => {
      try {
        if (tm) await q(sb.from('teams').update(v).eq('id', tm.id));
        else await q(sb.from('teams').insert({ ...v, org_id: state.ctx.org.id }));
        await done(t(tm ? 'common.saved' : 'teams.created'));
      } catch (err) { toastError(err); }
    });
  });
  m.querySelector('[data-arch]')?.addEventListener('click', e => busy(e.currentTarget, async () => {
    try { await q(sb.from('teams').update({ archived_at: tm.archived ? null : new Date().toISOString() }).eq('id', tm.id)); await done(t('common.saved')); }
    catch (err) { toastError(err); }
  }));
  m.querySelector('[data-del]')?.addEventListener('click', async () => {
    if (!await confirmDialog({ title: t('teams.delete'), text: t('teams.delete_text', { name: tm.name }), confirm: t('common.delete'), danger: true })) return;
    try { await q(sb.from('teams').delete().eq('id', tm.id)); await done(t('common.deleted')); } catch (err) { toastError(err); }
  });
}

function gameForm(onDone) {
  const m = openModal({
    title: t('teams.custom_game'),
    body: `<form class="form" id="gForm" novalidate>
      <p class="muted small">${esc(t('teams.custom_game_help'))}</p>
      <div class="form__row">
        <label class="field"><span>${esc(t('teams.game_name'))}</span><input name="name" required maxlength="40" autofocus></label>
        <label class="field"><span>${esc(t('teams.game_short'))}</span><input name="short_name" maxlength="8"></label>
      </div>
      <div class="form__row">
        <label class="field"><span>${esc(t('teams.team_size'))}</span><input type="number" name="team_size" min="1" max="12" value="5"></label>
        <label class="field"><span>${esc(t('teams.color'))}</span><input type="color" name="color" value="#8B8B98"></label>
      </div>
      <label class="field"><span>${esc(t('teams.positions'))}</span><input name="positions" maxlength="300" placeholder="Top, Jungle, Mid"><small>${esc(t('teams.comma_help'))}</small></label>
      <label class="field"><span>${esc(t('teams.maps'))}</span><input name="maps" maxlength="600" placeholder="Map 1, Map 2"><small>${esc(t('teams.comma_help'))}</small></label>
    </form>`,
    footer: `<button class="btn btn--ghost" data-close>${esc(t('common.cancel'))}</button><button class="btn btn--primary" data-ok>${esc(t('common.create'))}</button>`,
  });
  m.querySelector('[data-ok]').addEventListener('click', e => {
    const form = m.querySelector('#gForm'); if (!form.reportValidity()) return;
    const v = formData(form);
    const list = s => (s || '').split(',').map(x => x.trim()).filter(Boolean).slice(0, 20);
    const slug = (v.name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'game').slice(0, 32).padEnd(2, '0');
    busy(e.currentTarget, async () => {
      try {
        await q(sb.from('games').insert({
          org_id: state.ctx.org.id, slug, name: v.name, short_name: v.short_name, color: v.color, team_size: Number(v.team_size) || 5,
          positions: list(v.positions).map(l => ({ key: l.toLowerCase().replace(/[^a-z0-9]+/g, '-'), label: l })), maps: list(v.maps),
        }));
        closeModal(); toast(t('teams.game_created')); onDone();
      } catch (err) { toastError(err); }
    });
  });
}
