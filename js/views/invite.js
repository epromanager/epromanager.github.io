// Page d'invitation : #/invite/<jeton>
import { rpc } from '../core/api.js';
import { t } from '../core/i18n.js';
import { esc, orgMark, busy, toastError, loading } from '../core/ui.js';
import { state, loadOrgs } from '../core/store.js';
import { go } from '../app.js';

export async function render(el, r) {
  const token = r.params[0] || '';
  el.innerHTML = loading();
  let p;
  try { p = await rpc('invitation_preview', { p_token: token }); } catch (e) { toastError(e); p = { valid: false }; }

  if (!p?.valid) {
    el.innerHTML = `<div class="panel card--narrow"><div class="panel__body stack">
      <h1 class="h2">${esc(t('invite.invalid.title'))}</h1>
      <p class="muted">${esc(t('invite.invalid.text'))}</p>
      <a class="btn" href="${state.session ? '#/' : '#/login'}">${esc(t('common.continue'))}</a></div></div>`;
    return;
  }

  const teams = (p.teams || []).map(x => `<li><strong>${esc(x.name)}</strong> <span class="faint">${esc(x.game)} · ${esc(t(`team_roles.${x.team_role}`))}</span></li>`).join('');
  const q = `?invite=${encodeURIComponent(token)}`;
  el.innerHTML = `
    <div class="panel card--narrow" style="max-width:480px">
      <div class="panel__body stack">
        <div class="row">${orgMark(p.org, 56)}<div><p class="faint small">${esc(t('invite.you_are_invited'))}</p><h1 class="h2">${esc(p.org.name)}</h1></div></div>
        <p class="muted">${esc(t('invite.role', { role: p.role }))}</p>
        ${teams ? `<div><p class="label">${esc(t('invite.teams'))}</p><ul class="stack" style="gap:6px;padding-left:18px;margin:8px 0 0">${teams}</ul></div>` : ''}
        ${p.email_locked ? `<p class="note">${esc(t('invite.email_locked'))}</p>` : ''}
        ${state.session
          ? (p.already_member
              ? `<p class="note">${esc(t('invite.already_member'))}</p><button class="btn btn--primary btn--lg" id="acceptBtn">${esc(t('invite.open'))}</button>`
              : `<button class="btn btn--primary btn--lg" id="acceptBtn">${esc(t('invite.accept'))}</button>`)
          : `<a class="btn btn--primary btn--lg" href="#/signup${q}">${esc(t('invite.create_account'))}</a>
             <a class="btn btn--lg" href="#/login${q}">${esc(t('invite.have_account'))}</a>`}
      </div>
    </div>`;

  el.querySelector('#acceptBtn')?.addEventListener('click', e => busy(e.currentTarget, async () => {
    try {
      const orgId = await rpc('accept_invitation', { p_token: token });
      await loadOrgs();
      const org = state.orgs.find(o => o.id === orgId);
      go(org ? `#/o/${encodeURIComponent(org.slug)}` : '#/');
    } catch (err) { toastError(err); }
  }));
}
