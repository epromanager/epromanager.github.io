// Invitations : liens ciblés (rôle + équipes), à usage unique ou multiple
import { sb, q, rpc } from '../core/api.js';
import { t, fmt, getLocale } from '../core/i18n.js';
import { state, activeTeams, atLimit, limit, can } from '../core/store.js';
import { appUrl, esc, icon, safeColor, openModal, confirmDialog, busy, formData, toast, toastError, loading, emptyState, teamMark } from '../core/ui.js';
import { TEAM_ROLES } from './roster.js';
import { orgHref } from '../app.js';

export async function render(el) {
  el.innerHTML = `<div class="page">${loading()}</div>`;
  const [invs, roles] = await Promise.all([
    q(sb.from('invitations_public').select('*').eq('org_id', state.ctx.org.id).order('created_at', { ascending: false })),
    q(sb.from('org_roles').select('id, name, color, system_key').eq('org_id', state.ctx.org.id).order('sort')),
  ]);
  const roleOf = id => roles.find(r => r.id === id);
  const full = atLimit('max_members', 'members');
  const active = invs.filter(i => i.is_active);
  const past = invs.filter(i => !i.is_active).slice(0, 20);

  const row = i => `<li>
    <div class="list__main"><div class="list__title">${esc(i.label || i.email || t('invitations.untitled'))}</div>
      <div class="list__meta">
        <span class="role-tag" style="--c:${safeColor(roleOf(i.role_id)?.color)}">${esc(roleOf(i.role_id)?.name || '—')}</span>
        ${i.team_assignments.map(a => `<span>${esc(state.ctx.teams.find(x => x.id === a.team_id)?.name || '?')} · ${esc(t(`team_roles.${a.team_role}`))}</span>`).join('')}
        ${i.email ? `<span>${icon('lock')} ${esc(i.email)}</span>` : ''}
        <span class="num">${esc(t('invitations.uses', { n: i.uses, max: i.max_uses }))}</span>
        <span>${i.revoked_at ? esc(t('invitations.revoked')) : new Date(i.expires_at) < new Date() ? esc(t('invitations.expired')) : esc(t('invitations.expires', { when: fmt.relative(i.expires_at) }))}</span>
      </div></div>
    ${i.is_active ? `<button class="btn btn--sm btn--ghost" data-revoke="${esc(i.id)}">${esc(t('invitations.revoke'))}</button>` : ''}</li>`;

  el.innerHTML = `
    <div class="page page--narrow">
      <div class="page-head"><div><h1>${esc(t('invitations.title'))}</h1><p>${esc(t('invitations.subtitle'))}</p></div>
        <div class="page-head__actions"><button class="btn btn--primary" id="newInv"${full ? ' disabled' : ''}>${icon('plus')}${esc(t('invitations.new'))}</button></div></div>
      ${full ? `<p class="note note--warn" style="margin-bottom:16px">${esc(t('plans.member_limit', { n: limit('max_members') }))} <a class="link" href="${orgHref('plan')}">${esc(t('plans.upgrade'))}</a></p>` : ''}
      <section class="panel"><div class="panel__head"><h2>${esc(t('invitations.active'))}</h2><span class="faint small">${active.length}</span></div>
        ${active.length ? `<ul class="list">${active.map(row).join('')}</ul>` : emptyState(t('invitations.none'), t('invitations.none_text'))}</section>
      ${past.length ? `<section class="panel" style="margin-top:16px"><div class="panel__head"><h2>${esc(t('invitations.history'))}</h2></div>
        <ul class="list faint">${past.map(row).join('')}</ul></section>` : ''}
    </div>`;

  el.querySelector('#newInv')?.addEventListener('click', () => inviteForm({ roles, onDone: () => render(el) }));
  el.querySelectorAll('[data-revoke]').forEach(b => b.addEventListener('click', async () => {
    if (!await confirmDialog({ title: t('invitations.revoke'), text: t('invitations.revoke_text'), confirm: t('invitations.revoke'), danger: true })) return;
    try { await rpc('revoke_invitation', { p_id: b.dataset.revoke }); toast(t('invitations.revoked')); render(el); } catch (err) { toastError(err); }
  }));
}

/**
 * Formulaire d'invitation. Avec teamId (depuis la gestion d'une équipe) : rôle « membre »,
 * uniquement cette équipe — c'est ce qu'un manager d'équipe a le droit de faire.
 */
export async function inviteForm({ roles = null, teamId = null, onDone = () => {} } = {}) {
  roles = roles || await q(sb.from('org_roles').select('id, name, color, system_key').eq('org_id', state.ctx.org.id).order('sort'));
  const iAmOwner = state.ctx.role.key === 'owner';
  const member = roles.find(r => r.system_key === 'member');
  const assignable = teamId && !can('members.manage') ? [member]
    : roles.filter(r => r.system_key !== 'owner' && (r.system_key !== 'admin' || iAmOwner));
  const teams = teamId ? activeTeams().filter(x => x.id === teamId) : activeTeams();
  const roleChoices = tm => TEAM_ROLES.filter(x => x !== 'manager' || can('members.manage') || can('teams.manage', tm.id));
  const m = openModal({
    title: t('invitations.new'), wide: true,
    body: `<form class="form" id="iForm" novalidate>
      <div class="form__row">
        <label class="field"><span>${esc(t('invitations.label'))}</span><input name="label" maxlength="60" placeholder="${esc(t('invitations.label_ph'))}" autofocus></label>
        <label class="field"${assignable.length < 2 ? ' hidden' : ''}><span>${esc(t('members.role'))}</span><select name="role_id">
          ${assignable.map(r => `<option value="${esc(r.id)}"${r.id === member?.id ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}</select></label>
      </div>
      <div class="field"><span>${esc(t('invitations.teams'))}</span><small>${esc(t('invitations.teams_help'))}</small>
        <div class="team-picks">${teams.map(tm => `
          <div class="team-pick">
            <label class="team-pick__main"><input type="checkbox" data-team="${esc(tm.id)}"${teamId ? ' checked disabled' : ''}>
              ${teamMark(tm, 34)}<span class="pick-card__txt"><strong>${esc(tm.name)}</strong><small>${esc(tm.game.name)}</small></span>
              <span class="pick-card__tick" aria-hidden="true">${icon('tick')}</span></label>
            <div class="team-pick__opts">
              <select class="input input--sm" data-role-for="${esc(tm.id)}" aria-label="${esc(t('team.role'))} — ${esc(tm.name)}">${roleChoices(tm).map(r => `<option value="${r}">${esc(t(`team_roles.${r}`))}</option>`).join('')}</select>
              ${tm.game.positions.length ? `<select class="input input--sm" data-pos-for="${esc(tm.id)}" aria-label="${esc(t('team.position'))} — ${esc(tm.name)}"><option value="">${esc(t('team.position'))}</option>
                ${tm.game.positions.map(p => `<option value="${esc(p.key)}">${esc(p.label)}</option>`).join('')}</select>` : ''}
            </div>
          </div>`).join('') || `<p class="faint">${esc(t('dashboard.no_teams'))}</p>`}</div></div>
      <div class="form__row--3 form__row">
        <label class="field"><span>${esc(t('invitations.email'))}</span><input type="email" name="email" maxlength="120" placeholder="${esc(t('invitations.optional'))}"><small>${esc(t('invitations.email_help'))}</small></label>
        <label class="field"><span>${esc(t('invitations.max_uses'))}</span><input type="number" name="max_uses" min="1" max="500" value="1"></label>
        <label class="field"><span>${esc(t('invitations.days'))}</span><select name="days">${[1, 3, 7, 14, 30, 90].map(d => `<option value="${d}"${d === 7 ? ' selected' : ''}>${esc(t('invitations.n_days', { n: d }))}</option>`).join('')}</select></label>
      </div>
    </form>`,
    footer: `<button class="btn btn--ghost" data-close>${esc(t('common.cancel'))}</button><button class="btn btn--primary" data-ok>${esc(t('invitations.create'))}</button>`,
  });
  m.querySelector('[data-ok]').addEventListener('click', e => {
    const form = m.querySelector('#iForm'); if (!form.reportValidity()) return;
    const v = formData(form);
    const teamsSel = [...m.querySelectorAll('[data-team]')].filter(c => c.checked).map(c => ({
      team_id: c.dataset.team,
      team_role: m.querySelector(`[data-role-for="${c.dataset.team}"]`).value,
      position: m.querySelector(`[data-pos-for="${c.dataset.team}"]`)?.value || null,
    }));
    busy(e.currentTarget, async () => {
      try {
        const token = await rpc('create_invitation', { p_org: state.ctx.org.id, p_role: v.role_id, p_teams: teamsSel, p_email: v.email,
          p_max_uses: Number(v.max_uses) || 1, p_days: Number(v.days) || 7, p_label: v.label });
        const url = appUrl(`?invite=${encodeURIComponent(token)}`);
        let mailed = null;
        if (v.email) {
          const { data, error } = await sb.functions.invoke('send-invitation', { body: { org_id: state.ctx.org.id, email: v.email, invite_url: url, locale: getLocale() } });
          mailed = !error && data?.ok;
        }
        showLink(token, onDone, v.email, mailed);
      } catch (err) { toastError(err); }
    });
  });
}

function showLink(token, onDone, email = null, mailed = null) {
  const url = appUrl(`?invite=${encodeURIComponent(token)}`);
  const m = openModal({
    title: t('invitations.ready'),
    body: `<div class="stack">${email ? `<p class="note ${mailed ? 'note--accent' : 'note--warn'}">${esc(t(mailed ? 'invitations.emailed' : 'invitations.email_failed', { email }))}</p>` : ''}
      <p class="muted">${esc(t('invitations.ready_text'))}</p>
      <div class="copy-field"><input class="input" readonly value="${esc(url)}" id="invUrl"><button class="btn btn--primary" id="copyBtn">${icon('copy')}${esc(t('common.copy'))}</button></div>
      <p class="note note--warn">${esc(t('invitations.once'))}</p></div>`,
    footer: `<button class="btn" data-close>${esc(t('common.done'))}</button>`,
    onClose: onDone,
  });
  const input = m.querySelector('#invUrl');
  input.addEventListener('focus', () => input.select());
  m.querySelector('#copyBtn').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(url); toast(t('common.copied')); } catch { input.select(); document.execCommand('copy'); toast(t('common.copied')); }
  });
}
