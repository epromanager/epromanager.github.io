// Coaching : reviews de VOD, axes de travail par joueur, notes du staff.
// Visibilité : toute l'équipe · le joueur concerné (+ staff) · staff uniquement.
import { sb, q, rpc } from '../core/api.js';
import { t, fmt } from '../core/i18n.js';
import { state, teamById, can, directory, person, uid } from '../core/store.js';
import { esc, icon, avatar, safeUrl, openModal, closeModal, confirmDialog, busy, formData, toast, toastError, loading, emptyState } from '../core/ui.js';
import { rosterOf, PLAYER_ROLES } from './roster.js';
import { richView } from '../core/rich.js';

const KINDS = ['review', 'goal', 'note'];
const KIND_ICON = { review: 'video', goal: 'flag', note: 'doc' };
const VIS_ICON = { team: 'users', player: 'user', staff: 'lock' };

export async function render(el, r) {
  const team = teamById(r.teamId);
  el.innerHTML = `<div class="page">${loading()}</div>`;
  await directory();
  const manage = can('coaching.manage', team.id);
  const players = rosterOf(team).filter(p => PLAYER_ROLES.includes(p.tm.team_role));
  let kind = sessionStorage.getItem('etm_coach_kind') || 'all', who = '', showDone = false;

  async function draw() {
    const notes = await q(sb.from('coaching_notes').select('*').eq('team_id', team.id).order('created_at', { ascending: false }).limit(200));
    const shown = notes.filter(n => (kind === 'all' || n.kind === kind) && (!who || n.player_id === who) && (showDone || n.status === 'open' || n.kind !== 'goal'));
    const openGoals = notes.filter(n => n.kind === 'goal' && n.status === 'open');
    el.innerHTML = `
      <div class="page">
        <div class="page-head"><div><h1>${esc(t('nav.team.coaching'))}</h1><p>${esc(t('coaching.subtitle'))}</p></div>
          <div class="page-head__actions">${manage ? `<button class="btn btn--primary" id="newN">${icon('plus')}${esc(t('coaching.new'))}</button>` : ''}</div></div>
        <div class="cal-toolbar">
          <div class="seg">${['all', ...KINDS].map(k => `<button data-k="${k}" class="${kind === k ? 'active' : ''}">${esc(t(`coaching.kind.${k}`))}</button>`).join('')}</div>
          <select class="input input--sm" id="who" style="width:auto" aria-label="${esc(t('coaching.player'))}"><option value="">${esc(t('coaching.everyone'))}</option>
            ${players.map(p => `<option value="${esc(p.user_id)}"${who === p.user_id ? ' selected' : ''}>${esc(p.tm.ign || p.display_name)}</option>`).join('')}</select>
          <label class="check"><input type="checkbox" id="done"${showDone ? ' checked' : ''}>${esc(t('coaching.show_done'))}</label>
        </div>
        <div class="coach-grid">
          <div class="stack">${shown.map(n => card(n, manage)).join('') || emptyState(t('coaching.empty'), manage ? t('coaching.empty_text') : '')}</div>
          <aside class="stack">
            <section class="panel"><div class="panel__head"><h2>${esc(t('coaching.goals_by_player'))}</h2></div>
              <ul class="list">${players.map(p => {
                const n = openGoals.filter(g => g.player_id === p.user_id).length;
                return `<li>${avatar(p, 28)}<div class="list__main"><div class="list__title">${esc(p.tm.ign || p.display_name)}</div></div>
                  <span class="${n ? '' : 'faint'} small num">${esc(t('coaching.n_goals', { n }))}</span></li>`;
              }).join('') || `<li class="faint">${esc(t('roster.no_players'))}</li>`}</ul></section>
            <p class="faint small">${esc(t('coaching.visibility_help'))}</p>
          </aside>
        </div>
      </div>`;
    el.querySelectorAll('[data-k]').forEach(b => b.addEventListener('click', () => { kind = b.dataset.k; sessionStorage.setItem('etm_coach_kind', kind); draw(); }));
    el.querySelector('#who').addEventListener('change', e => { who = e.target.value; draw(); });
    el.querySelector('#done').addEventListener('change', e => { showDone = e.target.checked; draw(); });
    el.querySelector('#newN')?.addEventListener('click', () => form(null));
    el.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => form(notes.find(n => n.id === b.dataset.edit))));
    el.querySelectorAll('[data-status]').forEach(b => b.addEventListener('click', async () => {
      try { await rpc('set_coaching_status', { p_id: b.dataset.status, p_status: b.dataset.to }); draw(); } catch (err) { toastError(err); }
    }));
  }

  function card(n, editable) {
    const p = n.player_id ? person(n.player_id) : null;
    const author = n.created_by ? person(n.created_by) : null;
    const canToggle = n.kind === 'goal' && (editable || n.player_id === uid());
    const vod = safeUrl(n.vod_url);
    return `<article class="note-card${n.status === 'done' ? ' is-done' : ''}">
      <div class="note-card__head">
        <div class="row" style="gap:10px;min-width:0">${icon(KIND_ICON[n.kind])}<strong>${esc(n.title)}</strong></div>
        <div class="row" style="gap:6px">
          <span class="vis" title="${esc(t(`coaching.vis.${n.visibility}`))}">${icon(VIS_ICON[n.visibility])}${esc(t(`coaching.vis.${n.visibility}`))}</span>
          ${canToggle ? `<button class="btn btn--sm${n.status === 'done' ? ' btn--ghost' : ''}" data-status="${esc(n.id)}" data-to="${n.status === 'done' ? 'open' : 'done'}">${icon('check')}${esc(t(n.status === 'done' ? 'coaching.reopen' : 'coaching.mark_done'))}</button>` : ''}
          ${editable ? `<button class="icon-btn" data-edit="${esc(n.id)}" aria-label="${esc(t('common.edit'))}">${icon('edit')}</button>` : ''}
        </div></div>
      ${n.body ? richView(n.body, 'note-card__body') : ''}
      <div class="row faint small" style="gap:12px;flex-wrap:wrap">
        ${p ? `<span class="row" style="gap:6px">${avatar(p, 20)}${esc(p.display_name)}</span>` : ''}
        ${vod ? `<a class="link" href="${esc(vod)}" target="_blank" rel="noopener noreferrer">${icon('video')}VOD</a>` : ''}
        <span>${esc(author ? `${author.display_name} · ` : '')}${esc(fmt.relative(n.created_at))}</span></div>
    </article>`;
  }

  function form(n) {
    const m = openModal({
      title: n ? n.title : t('coaching.new'), wide: true,
      body: `<form class="form" id="cForm" novalidate>
        <div class="form__row--3 form__row">
          <label class="field"><span>${esc(t('coaching.type'))}</span><select name="kind">${KINDS.map(k => `<option value="${k}"${(n?.kind || 'review') === k ? ' selected' : ''}>${esc(t(`coaching.kind.${k}`))}</option>`).join('')}</select></label>
          <label class="field"><span>${esc(t('coaching.player'))}</span><select name="player_id"><option value="">${esc(t('coaching.whole_team'))}</option>
            ${players.map(p => `<option value="${esc(p.user_id)}"${n?.player_id === p.user_id ? ' selected' : ''}>${esc(p.tm.ign || p.display_name)}</option>`).join('')}</select></label>
          <label class="field"><span>${esc(t('coaching.visibility'))}</span><select name="visibility">${['team', 'player', 'staff'].map(v => `<option value="${v}"${(n?.visibility || 'team') === v ? ' selected' : ''}>${esc(t(`coaching.vis.${v}`))}</option>`).join('')}</select></label>
        </div>
        <label class="field"><span>${esc(t('tasks.field_title'))}</span><input name="title" required maxlength="120" value="${esc(n?.title || '')}" autofocus></label>
        <label class="field"><span>${esc(t('coaching.vod'))}</span><input type="url" name="vod_url" maxlength="300" placeholder="https://" value="${esc(n?.vod_url || '')}"></label>
        <label class="field"><span>${esc(t('coaching.body'))}</span><textarea name="body" data-rich rows="8" maxlength="30000" placeholder="${esc(t('coaching.body_ph'))}">${esc(n?.body || '')}</textarea></label>
      </form>`,
      footer: `${n ? `<button class="btn btn--danger" data-del aria-label="${esc(t('common.delete'))}">${icon('trash')}</button><span class="spacer"></span>` : ''}
        <button class="btn btn--ghost" data-close>${esc(t('common.cancel'))}</button><button class="btn btn--primary" data-ok>${esc(t('common.save'))}</button>`,
    });
    m.querySelector('[data-ok]').addEventListener('click', e => {
      const f = m.querySelector('#cForm'); if (!f.reportValidity()) return;
      const v = formData(f);
      if (v.visibility === 'player' && !v.player_id) return toast(t('coaching.need_player'), 'error');
      if (v.vod_url && !/^https?:\/\//i.test(v.vod_url)) return toast(t('errors.invalid_url'), 'error');
      const row = { kind: v.kind, player_id: v.player_id || null, visibility: v.visibility, title: v.title, vod_url: v.vod_url || null, body: v.body || '' };
      busy(e.currentTarget, async () => {
        try {
          if (n) await q(sb.from('coaching_notes').update(row).eq('id', n.id));
          else await q(sb.from('coaching_notes').insert({ ...row, org_id: state.ctx.org.id, team_id: team.id }));
          closeModal(); toast(t('common.saved')); draw();
        } catch (err) { toastError(err); }
      });
    });
    m.querySelector('[data-del]')?.addEventListener('click', async () => {
      if (!await confirmDialog({ title: t('common.delete'), text: t('coaching.delete_text'), confirm: t('common.delete'), danger: true })) return;
      try { await q(sb.from('coaching_notes').delete().eq('id', n.id)); toast(t('common.deleted')); draw(); } catch (err) { toastError(err); }
    });
  }

  await draw();
}
