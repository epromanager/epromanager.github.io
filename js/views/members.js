// Membres de la structure : rôles, périmètre, équipes
import { sb, q, rpc } from '../core/api.js';
import { t, fmt } from '../core/i18n.js';
import { state, can, directory, activeTeams, uid, feature } from '../core/store.js';
import { esc, icon, avatar, safeColor, openModal, closeModal, confirmDialog, busy, formData, toast, toastError, loading, emptyState, lockBadge, teamMark } from '../core/ui.js';
import { TEAM_ROLES } from './roster.js';
import { orgHref, refreshOrg, go } from '../app.js';

export async function render(el) {
  el.innerHTML = `<div class="page">${loading()}</div>`;
  const [people, roles] = await Promise.all([directory({ force: true }), q(sb.from('org_roles').select('*').eq('org_id', state.ctx.org.id).order('sort'))]);
  let search = '', roleF = '', teamF = '';

  const draw = () => {
    const list = people.filter(p =>
      (!search || `${p.display_name} ${p.email || ''}`.toLowerCase().includes(search)) &&
      (!roleF || p.role_id === roleF) && (!teamF || p.teams.some(x => x.team_id === teamF)));
    el.innerHTML = `
      <div class="page">
        <div class="page-head"><div><h1>${esc(t('members.title'))}</h1><p>${esc(t('members.subtitle', { n: people.length }))}</p></div>
          <div class="page-head__actions"><a class="btn btn--primary" href="${orgHref('invitations')}">${icon('link')}${esc(t('members.invite'))}</a></div></div>
        <div class="cal-toolbar">
          <input class="input" id="q" type="search" placeholder="${esc(t('members.search'))}" value="${esc(search)}" style="max-width:260px;height:34px">
          <select class="input" id="roleF" aria-label="${esc(t('members.all_roles'))}" style="width:auto;height:34px"><option value="">${esc(t('members.all_roles'))}</option>
            ${roles.map(r => `<option value="${esc(r.id)}"${roleF === r.id ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}</select>
          <select class="input" id="teamF" aria-label="${esc(t('planning.all_teams'))}" style="width:auto;height:34px"><option value="">${esc(t('planning.all_teams'))}</option>
            ${activeTeams().map(x => `<option value="${esc(x.id)}"${teamF === x.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
        </div>
        <section class="panel">${list.length ? `<div class="table-wrap"><table class="table">
          <thead><tr><th>${esc(t('members.member'))}</th><th>${esc(t('members.role'))}</th><th>${esc(t('members.teams'))}</th><th>${esc(t('members.joined'))}</th><th><span class="sr-only">${esc(t('a11y.actions'))}</span></th></tr></thead>
          <tbody>${list.map(p => `<tr>
            <td><div class="person">${avatar(p, 34)}<div class="person__txt"><strong>${esc(p.display_name)}${p.user_id === uid() ? ` <span class="faint">(${esc(t('members.you'))})</span>` : ''}</strong>
              <small>${esc(p.email || p.title || '')}</small></div></div></td>
            <td><span class="role-tag" style="--c:${safeColor(p.role_color)}">${esc(p.role_name)}</span>
              ${p.team_scope ? `<div class="faint small">${esc(t('members.scoped', { n: p.team_scope.length }))}</div>` : ''}</td>
            <td><div class="row row--wrap" style="gap:4px">${p.teams.map(x => {
              const tm = state.ctx.teams.find(y => y.id === x.team_id);
              return tm ? `<span class="pill" style="--c:${safeColor(tm.game.color)}"><i class="sw"></i>${esc(tm.name)}<span class="faint">${esc(t(`team_roles.${x.team_role}`))}</span></span>` : '';
            }).join('') || '<span class="faint">—</span>'}</div></td>
            <td class="faint small">${esc(fmt.date(p.joined_at, { day: 'numeric', month: 'short', year: 'numeric' }))}</td>
            <td style="text-align:right">${p.role_key === 'owner' && p.user_id !== uid() ? '' : `<button class="btn btn--sm btn--ghost" data-edit="${esc(p.user_id)}">${esc(t('common.manage'))}</button>`}</td>
          </tr>`).join('')}</tbody></table></div>` : emptyState(t('members.none'))}</section>
      </div>`;
    const qEl = el.querySelector('#q');
    qEl.addEventListener('input', () => { search = qEl.value.trim().toLowerCase(); const pos = qEl.selectionStart; draw(); const n = el.querySelector('#q'); n.focus(); n.setSelectionRange(pos, pos); });
    el.querySelector('#roleF').addEventListener('change', e => { roleF = e.target.value; draw(); });
    el.querySelector('#teamF').addEventListener('change', e => { teamF = e.target.value; draw(); });
    el.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => editMember(people.find(p => p.user_id === b.dataset.edit), roles, () => render(el))));
  };
  draw();
}

function editMember(p, roles, onDone) {
  const me = uid() === p.user_id;
  const iAmOwner = state.ctx.role.key === 'owner';
  const assignable = roles.filter(r => r.system_key !== 'owner' && (r.system_key !== 'admin' || iAmOwner));
  const scopedOk = feature('team_scoped_roles');
  const teams = activeTeams();
  const roleIsSystem = p.role_key === 'owner';

  const m = openModal({
    title: p.display_name, wide: true,
    body: `<form class="form" id="memForm" novalidate>
      ${roleIsSystem ? `<p class="note">${esc(t('members.owner_note'))}</p>` : `
      <div class="form__row">
        <label class="field"><span>${esc(t('members.role'))}</span><select name="role_id">
          ${assignable.map(r => `<option value="${esc(r.id)}"${p.role_id === r.id ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}
          ${!assignable.some(r => r.id === p.role_id) ? `<option value="${esc(p.role_id)}" selected disabled>${esc(p.role_name)}</option>` : ''}</select></label>
        <label class="field"><span>${esc(t('members.title_field'))}</span><input name="title" maxlength="40" value="${esc(p.title || '')}" placeholder="${esc(t('members.title_ph'))}"></label>
      </div>
      <div class="field"><span>${esc(t('members.scope'))} ${scopedOk ? '' : lockBadge()}</span>
        <small>${esc(t('members.scope_help'))}</small>
        <div class="pick-chips">${teams.map(tm => `<label class="pick-chip"><input type="checkbox" name="scope" value="${esc(tm.id)}" data-multi${p.team_scope?.includes(tm.id) ? ' checked' : ''}${scopedOk ? '' : ' disabled'}>${teamMark(tm, 22)}${esc(tm.name)}</label>`).join('')}</div></div>`}
      <div class="field"><span>${esc(t('members.team_roles'))}</span>
        <div class="stack" style="gap:6px">${teams.map(tm => {
          const cur = p.teams.find(x => x.team_id === tm.id);
          const allowed = tm.perms.includes('roster.manage');
          return `<div class="row"><span class="spacer">${esc(tm.name)} <span class="faint small">${esc(tm.game.name)}</span></span>
            <select class="input" data-team="${esc(tm.id)}" style="width:180px;height:34px"${allowed ? '' : ' disabled'}>
              <option value="">${esc(t('members.not_in_team'))}</option>
              ${TEAM_ROLES.map(r => `<option value="${r}"${cur?.team_role === r ? ' selected' : ''}>${esc(t(`team_roles.${r}`))}</option>`).join('')}</select></div>`;
        }).join('') || `<p class="faint">${esc(t('dashboard.no_teams'))}</p>`}</div></div>
    </form>`,
    footer: `
      ${!roleIsSystem ? `<button class="btn btn--danger" data-rm>${esc(t(me ? 'members.leave' : 'members.remove'))}</button>` : ''}
      ${iAmOwner && !me ? `<button class="btn btn--ghost" data-owner>${esc(t('members.make_owner'))}</button>` : ''}
      <span class="spacer"></span>
      <button class="btn btn--ghost" data-close>${esc(t('common.cancel'))}</button>
      <button class="btn btn--primary" data-ok>${esc(t('common.save'))}</button>`,
  });

  m.querySelector('[data-ok]').addEventListener('click', e => busy(e.currentTarget, async () => {
    const v = formData(m.querySelector('#memForm'));
    try {
      if (!roleIsSystem && can('members.manage')) {
        const scope = scopedOk && v.scope?.length ? v.scope : null;
        const changed = v.role_id !== p.role_id || (v.title || null) !== (p.title || null) || JSON.stringify(scope) !== JSON.stringify(p.team_scope);
        if (changed && v.role_id) await rpc('set_member_role', { p_org: state.ctx.org.id, p_user: p.user_id, p_role: v.role_id, p_team_scope: scope, p_title: v.title });
      }
      for (const sel of m.querySelectorAll('[data-team]:not(:disabled)')) {
        const cur = p.teams.find(x => x.team_id === sel.dataset.team);
        if ((cur?.team_role || '') === sel.value) continue;
        if (!sel.value) await rpc('remove_team_member', { p_team: sel.dataset.team, p_user: p.user_id });
        else await rpc('set_team_member', { p_team: sel.dataset.team, p_user: p.user_id, p_team_role: sel.value, p_position: cur?.position || null, p_ign: cur?.ign || null });
      }
      closeModal(); toast(t('common.saved'));
      await refreshOrg(); onDone();
    } catch (err) { toastError(err); }
  }));

  m.querySelector('[data-rm]')?.addEventListener('click', async () => {
    const ok = await confirmDialog({ title: t(me ? 'members.leave' : 'members.remove'), text: t(me ? 'members.leave_text' : 'members.remove_text', { name: p.display_name, org: state.ctx.org.name }), confirm: t(me ? 'members.leave' : 'members.remove'), danger: true });
    if (!ok) return;
    try {
      await rpc('remove_member', { p_org: state.ctx.org.id, p_user: p.user_id });
      toast(t('common.saved'));
      if (me) { await refreshOrg(); go('#/'); } else onDone();
    } catch (err) { toastError(err); }
  });
  m.querySelector('[data-owner]')?.addEventListener('click', async () => {
    const ok = await confirmDialog({ title: t('members.make_owner'), text: t('members.make_owner_text', { name: p.display_name }), confirm: t('members.make_owner'), danger: true });
    if (!ok) return;
    try { await rpc('transfer_ownership', { p_org: state.ctx.org.id, p_new_owner: p.user_id }); toast(t('common.saved')); await refreshOrg(); onDone(); }
    catch (err) { toastError(err); }
  });
}
