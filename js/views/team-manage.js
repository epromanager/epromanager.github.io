// Gestion de l'équipe (manager) : fiche, annonce épinglée, notes internes, invitations de l'équipe.
import { sb, q, rpc } from '../core/api.js';
import { t, fmt } from '../core/i18n.js';
import { state, teamById, can } from '../core/store.js';
import { logoField, bindLogoField } from '../core/logo.js';
import { esc, icon, teamMark, safeColor, busy, formData, toast, toastError, loading, confirmDialog, emptyState } from '../core/ui.js';
import { refreshOrg, teamHref, adminHref, reloadView } from '../app.js';

export async function render(el, r) {
  const team = teamById(r.teamId);
  el.innerHTML = `<div class="page">${loading()}</div>`;
  const [notes, invs] = await Promise.all([
    q(sb.from('team_notes').select('body, updated_at, updated_by').eq('team_id', team.id).maybeSingle()),
    q(sb.from('invitations_public').select('*').eq('org_id', state.ctx.org.id).order('created_at', { ascending: false })),
  ]);
  const mine = invs.filter(i => i.is_active && i.team_assignments.some(a => a.team_id === team.id));

  el.innerHTML = `
    <div class="page page--narrow">
      <div class="page-head"><div><h1>${esc(t('nav.team.manage'))}</h1><p>${esc(t('manage.subtitle'))}</p></div>
        <div class="page-head__actions">${can('teams.manage') && state.ctx.admin_area ? `<a class="btn btn--ghost" href="${adminHref('teams')}">${icon('settings')}${esc(t('manage.admin_settings'))}</a>` : ''}</div></div>
      <div class="stack">
        <section class="panel"><div class="panel__head"><h2>${esc(t('manage.announcement'))}</h2></div>
          <form class="panel__body form" id="annForm" novalidate>
            <p class="faint small">${esc(t('manage.announcement_help'))}</p>
            <textarea class="input" name="announcement" data-rich="compact" rows="3" maxlength="4000" placeholder="${esc(t('manage.announcement_ph'))}">${esc(team.announcement || '')}</textarea>
            <div class="row"><span class="faint small spacer">${team.announcement_at ? esc(t('manage.published', { when: fmt.relative(team.announcement_at) })) : ''}</span>
              ${team.announcement ? `<button class="btn btn--ghost" type="button" id="clearAnn">${esc(t('manage.clear'))}</button>` : ''}
              <button class="btn btn--primary" type="submit">${esc(t('manage.publish'))}</button></div>
          </form></section>

        <section class="panel"><div class="panel__head"><h2>${esc(t('manage.card'))}</h2></div>
          <form class="panel__body form" id="cardForm" novalidate>
            <div class="row">${teamMark(team, 56)}<div><strong>${esc(team.name)}</strong><div class="faint small">${esc(team.game.name)}</div></div></div>
            <label class="field"><span>${esc(t('teams.description'))}</span><input name="description" maxlength="300" value="${esc(team.description || '')}"></label>
            <div class="form__row">
              ${logoField({ value: team.logo_url, label: t('teams.logo'), mark: teamMark({ ...team, logo_url: null }, 64) })}
              <label class="field"><span>${esc(t('teams.color'))}</span><input type="color" name="color" value="${safeColor(team.color || team.game.color)}"></label>
            </div>
            <div class="row"><span class="spacer"></span><button class="btn btn--primary" type="submit">${esc(t('common.save'))}</button></div>
          </form></section>

        <section class="panel"><div class="panel__head"><h2>${esc(t('manage.invitations'))}</h2>
          <button class="btn btn--sm btn--primary" id="inv">${icon('link')}${esc(t('roster.invite'))}</button></div>
          ${mine.length ? `<ul class="list">${mine.map(i => `<li><div class="list__main"><div class="list__title">${esc(i.label || i.email || t('invitations.untitled'))}</div>
            <div class="list__meta">${i.team_assignments.filter(a => a.team_id === team.id).map(a => `<span>${esc(t(`team_roles.${a.team_role}`))}</span>`).join('')}
              <span class="num">${esc(t('invitations.uses', { n: i.uses, max: i.max_uses }))}</span><span>${esc(t('invitations.expires', { when: fmt.relative(i.expires_at) }))}</span></div></div>
            <button class="btn btn--sm btn--ghost" data-revoke="${esc(i.id)}">${esc(t('invitations.revoke'))}</button></li>`).join('')}</ul>`
          : emptyState(t('manage.no_invitations'), t('manage.no_invitations_text'))}</section>

        <section class="panel"><div class="panel__head"><h2>${esc(t('manage.notes'))}</h2>${icon('lock')}</div>
          <form class="panel__body form" id="notesForm" novalidate>
            <p class="faint small">${esc(t('manage.notes_help'))}</p>
            <textarea class="input" name="body" data-rich rows="10" maxlength="60000" placeholder="${esc(t('manage.notes_ph'))}">${esc(notes?.body || '')}</textarea>
            <div class="row"><span class="faint small spacer">${notes?.updated_at ? esc(t('compositions.updated', { when: fmt.relative(notes.updated_at) })) : ''}</span>
              <button class="btn btn--primary" type="submit">${esc(t('common.save'))}</button></div>
          </form></section>
      </div>
    </div>`;

  const saveSpace = async (patch, btn) => busy(btn, async () => {
    const cur = { description: team.description || '', announcement: team.announcement || '', color: null, logo_url: null, ...patch };
    try {
      await rpc('update_team_space', { p_team: team.id, p_description: cur.description, p_announcement: cur.announcement, p_color: cur.color, p_logo_url: cur.logo_url });
      await refreshOrg(); toast(t('common.saved')); reloadView();
    } catch (err) { toastError(err); }
  });
  el.querySelector('#annForm').addEventListener('submit', e => { e.preventDefault(); saveSpace({ announcement: e.target.announcement.value }, e.target.querySelector('[type=submit]')); });
  el.querySelector('#clearAnn')?.addEventListener('click', e => saveSpace({ announcement: '' }, e.currentTarget));
  bindLogoField(el.querySelector('#cardForm'), { folder: `${state.ctx.org.id}/teams/${team.id}` });
  el.querySelector('#cardForm').addEventListener('submit', e => {
    e.preventDefault(); const v = formData(e.target);
    saveSpace({ description: v.description || '', color: v.color, logo_url: v.logo_url || '' }, e.target.querySelector('[type=submit]'));
  });
  el.querySelector('#notesForm').addEventListener('submit', e => {
    e.preventDefault();
    busy(e.target.querySelector('[type=submit]'), async () => {
      try {
        await q(sb.from('team_notes').upsert({ team_id: team.id, org_id: state.ctx.org.id, body: e.target.body.value }, { onConflict: 'team_id' }));
        toast(t('common.saved'));
      } catch (err) { toastError(err); }
    });
  });
  el.querySelector('#inv').addEventListener('click', async () => (await import('./invitations.js')).inviteForm({ teamId: team.id, onDone: () => render(el, r) }));
  el.querySelectorAll('[data-revoke]').forEach(b => b.addEventListener('click', async () => {
    if (!await confirmDialog({ title: t('invitations.revoke'), text: t('invitations.revoke_text'), confirm: t('invitations.revoke'), danger: true })) return;
    try { await rpc('revoke_invitation', { p_id: b.dataset.revoke }); toast(t('invitations.revoked')); render(el, r); } catch (err) { toastError(err); }
  }));
}
