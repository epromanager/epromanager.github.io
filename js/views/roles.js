// Rôles & permissions de la structure (rôles système + rôles personnalisés)
import { sb, q, rpc } from '../core/api.js';
import { t } from '../core/i18n.js';
import { state, feature, directory } from '../core/store.js';
import { esc, icon, safeColor, openModal, closeModal, confirmDialog, busy, formData, toast, toastError, loading, lockBadge } from '../core/ui.js';
import { refreshOrg } from '../app.js';
import { ACCENTS } from './onboarding.js';

export async function render(el) {
  el.innerHTML = `<div class="page">${loading()}</div>`;
  const [roles, catalog, people] = await Promise.all([
    q(sb.from('org_roles').select('*').eq('org_id', state.ctx.org.id).order('sort')),
    q(sb.from('permission_catalog').select('*').order('category').order('sort')),
    directory({ force: true }),
  ]);
  const canCustom = feature('custom_roles');
  const count = id => people.filter(p => p.role_id === id).length;

  el.innerHTML = `
    <div class="page page--narrow">
      <div class="page-head"><div><h1>${esc(t('roles.title'))}</h1><p>${esc(t('roles.subtitle'))}</p></div>
        <div class="page-head__actions">${canCustom ? '' : lockBadge()}
          <button class="btn btn--primary" id="newRole"${canCustom ? '' : ' disabled'}>${icon('plus')}${esc(t('roles.new'))}</button></div></div>
      <section class="panel"><ul class="list list--click">${roles.map(r => `
        <li data-id="${esc(r.id)}" tabindex="0"><div class="role-row spacer"><span class="sw" style="--c:${safeColor(r.color)}"></span>
          <div class="list__main"><div class="list__title">${esc(r.name)} ${r.system_key ? `<span class="pill">${esc(t('roles.system'))}</span>` : ''}</div>
            <div class="list__meta">${esc(r.description || '')}</div>
            <div class="perm-tags">${permSummary(r).map(p => `<span class="pill">${esc(p)}</span>`).join('')}</div></div></div>
          <span class="faint small num">${esc(t('roles.members', { n: count(r.id) }))}</span>${icon('chevronRight')}</li>`).join('')}</ul></section>
      <p class="faint small" style="margin-top:14px">${esc(t('roles.team_roles_note'))}</p>
    </div>`;

  const open = r => roleForm(r, catalog, () => render(el));
  el.querySelector('#newRole')?.addEventListener('click', () => open(null));
  el.querySelectorAll('[data-id]').forEach(li => {
    const r = roles.find(x => x.id === li.dataset.id);
    li.addEventListener('click', () => open(r));
    li.addEventListener('keydown', e => { if (e.key === 'Enter') open(r); });
  });
}

function permSummary(r) {
  if (r.system_key === 'owner') return [t('roles.all_perms')];
  if (r.system_key === 'admin') return [t('roles.admin_perms')];
  if (!r.permissions.length) return [t('roles.no_perms')];
  return r.permissions.map(p => t(`perm.${p}.t`));
}

function roleForm(r, catalog, onDone) {
  const locked = r?.system_key === 'owner' || r?.system_key === 'admin';
  const cats = [...new Set(catalog.map(c => c.category))];
  const m = openModal({
    title: r ? r.name : t('roles.new'), wide: true,
    body: `<form class="form" id="rForm" novalidate>
      <div class="form__row">
        <label class="field"><span>${esc(t('roles.name'))}</span><input name="name" required maxlength="40" value="${esc(r?.name || '')}" autofocus></label>
        <label class="field"><span>${esc(t('roles.description'))}</span><input name="description" maxlength="200" value="${esc(r?.description || '')}"></label>
      </div>
      <div class="field"><span>${esc(t('teams.color'))}</span><div class="swatches">${ACCENTS.map(c => `
        <label><input type="radio" name="color" value="${c}"${(r?.color || ACCENTS[0]).toUpperCase() === c ? ' checked' : ''} aria-label="${c}"><span style="--c:${c}"></span></label>`).join('')}</div></div>
      ${locked ? `<p class="note">${esc(t(r.system_key === 'owner' ? 'roles.owner_locked' : 'roles.admin_locked'))}</p>` : `
      <div class="field"><span>${esc(t('roles.permissions'))}</span><small>${esc(t('roles.permissions_help'))}</small></div>
      ${cats.map(c => `<div class="perm-cat"><h3>${esc(t(`perm_cat.${c}`))}</h3>${catalog.filter(x => x.category === c).map(p => `
        <label class="perm"><input type="checkbox" name="permissions" value="${esc(p.key)}" data-multi${r?.permissions.includes(p.key) ? ' checked' : ''}>
          <span><b>${esc(t(`perm.${p.key}.t`))}</b><small>${esc(t(`perm.${p.key}.d`))}</small></span></label>`).join('')}</div>`).join('')}`}
    </form>`,
    footer: `${r && !r.system_key ? `<button class="btn btn--danger" data-del>${icon('trash')}${esc(t('common.delete'))}</button><span class="spacer"></span>` : ''}
      <button class="btn btn--ghost" data-close>${esc(t('common.cancel'))}</button><button class="btn btn--primary" data-ok>${esc(t('common.save'))}</button>`,
  });
  m.querySelector('[data-ok]').addEventListener('click', e => {
    const form = m.querySelector('#rForm'); if (!form.reportValidity()) return;
    const v = formData(form);
    busy(e.currentTarget, async () => {
      try {
        await rpc('save_role', { p_org: state.ctx.org.id, p_id: r?.id || null, p_name: v.name, p_permissions: v.permissions || r?.permissions || [], p_color: v.color, p_description: v.description });
        closeModal(); toast(t('common.saved')); await refreshOrg(); onDone();
      } catch (err) { toastError(err); }
    });
  });
  m.querySelector('[data-del]')?.addEventListener('click', async () => {
    if (!await confirmDialog({ title: t('common.delete'), text: t('roles.delete_text', { name: r.name }), confirm: t('common.delete'), danger: true })) return;
    try { await rpc('delete_role', { p_org: state.ctx.org.id, p_id: r.id }); toast(t('common.deleted')); onDone(); } catch (err) { toastError(err); }
  });
}
