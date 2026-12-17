// Tâches : tableau À faire / En cours / Terminé, glisser-déposer
import { sb, q } from '../core/api.js';
import { t, fmt } from '../core/i18n.js';
import { state, uid, can, activeTeams, directory, person, teamById } from '../core/store.js';
import { esc, icon, avatar, openModal, closeModal, confirmDialog, busy, formData, toast, toastError, loading } from '../core/ui.js';
export const prioColor = p => ({ low: '#6E7596', normal: '#5AA9FF', high: '#FFB547', urgent: '#FF5C7A' }[p] || '#6E7596');

const COLS = [['todo', '#6E7596'], ['doing', '#5AA9FF'], ['done', '#3DD68C']];
const PRIOS = ['low', 'normal', 'high', 'urgent'];

// Espace d'équipe : tâches de l'équipe ; administration : tâches de la structure
export async function render(el, r, opts = {}) {
  const teamId = opts.teamId || null;
  const team = teamId ? teamById(teamId) : null;
  el.innerHTML = `<div class="page">${loading()}</div>`;
  await directory();
  const staffRole = ['manager', 'coach', 'analyst', 'staff'].includes(team?.my_role);
  const canCreate = teamId ? can('tasks.manage', teamId) || staffRole : state.ctx.admin_area;
  // Personnes assignables : l'effectif de l'équipe, ou toute la structure
  const people = teamId ? (state.directory || []).filter(p => p.teams.some(x => x.team_id === teamId)) : (state.directory || []);
  let scope = sessionStorage.getItem('etm_task_scope') === 'mine' ? 'mine' : 'all';
  let search = '';
  let tasks = [], assignees = [];

  async function load() {
    const since = new Date(Date.now() - 30 * 864e5).toISOString();
    let tq = sb.from('tasks').select('*').eq('org_id', state.ctx.org.id);
    tq = teamId ? tq.eq('team_id', teamId) : tq.is('team_id', null);
    tasks = await q(tq.order('position').order('created_at'));
    tasks = tasks.filter(x => x.status !== 'done' || !x.completed_at || x.completed_at > since);
    assignees = tasks.length ? await q(sb.from('task_assignees').select('task_id, user_id').in('task_id', tasks.map(x => x.id))) : [];
    draw();
  }
  const whoFor = id => assignees.filter(a => a.task_id === id).map(a => a.user_id);

  function visible() {
    return tasks.filter(x =>
      (scope === 'all' || (scope === 'mine' && (whoFor(x.id).includes(uid()) || x.created_by === uid())) || (scope === 'org' && !x.team_id) || x.team_id === scope) &&
      (!search || x.title.toLowerCase().includes(search)));
  }

  function draw() {
    const list = visible();
    const today = new Date(); today.setHours(0, 0, 0, 0);
    el.innerHTML = `
      <div class="page">
        <div class="page-head"><div><h1>${esc(t('tasks.title'))}</h1><p>${esc(t(teamId ? 'tasks.subtitle_team' : 'tasks.subtitle_org'))}</p></div>
          <div class="page-head__actions">${canCreate ? `<button class="btn btn--primary" id="newTask">${icon('plus')}${esc(t('tasks.new'))}</button>` : ''}</div></div>
        <div class="cal-toolbar">
          <select class="input" id="scope" aria-label="${esc(t('a11y.scope'))}" style="width:auto;height:34px">
            <option value="all">${esc(t('tasks.scope.all'))}</option><option value="mine">${esc(t('tasks.scope.mine'))}</option></select>
          <input class="input" type="search" id="tq" placeholder="${esc(t('tasks.search'))}" value="${esc(search)}" style="max-width:240px;height:34px">
        </div>
        <div class="kanban">${COLS.map(([s, c]) => {
          const items = list.filter(x => x.status === s);
          return `<section class="kcol" data-col="${s}" aria-label="${esc(t(`tasks.status.${s}`))}">
            <div class="kcol__head"><i style="--c:${c}"></i>${esc(t(`tasks.status.${s}`))}<small>${items.length}</small></div>
            ${items.map(x => {
              const who = whoFor(x.id).map(person).filter(Boolean);
              const late = x.due_date && new Date(x.due_date) < today && s !== 'done';
              return `<button class="task${s === 'done' ? ' done' : ''}" draggable="true" data-id="${esc(x.id)}">
                <div class="task__title">${esc(x.title)}</div>
                <div class="task__meta"><span class="prio" style="--c:${prioColor(x.priority)}" title="${esc(t(`tasks.prio.${x.priority}`))}"></span>
                  
                  ${teamId && x.audience === 'staff' ? `<span class="pill">${esc(t('tasks.staff_only'))}</span>` : ''}
                  ${x.due_date ? `<span class="due${late ? ' late' : ''}">${esc(fmt.date(x.due_date))}</span>` : ''}
                  <span class="spacer"></span><span class="avatars">${who.slice(0, 3).map(p => avatar(p, 22)).join('')}</span></div></button>`;
            }).join('')}
            ${canCreate && s !== 'done' ? `<form class="quick-add" data-add="${s}"><input maxlength="120" placeholder="${esc(t('tasks.quick_add'))}" aria-label="${esc(t('tasks.quick_add'))}"></form>` : ''}
          </section>`;
        }).join('')}</div>
      </div>`;

    el.querySelector('#scope').value = scope;
    el.querySelector('#scope').addEventListener('change', e => { scope = e.target.value; sessionStorage.setItem('etm_task_scope', scope); draw(); });
    const tq = el.querySelector('#tq');
    tq.addEventListener('input', () => { search = tq.value.trim().toLowerCase(); draw(); const n = el.querySelector('#tq'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); });
    el.querySelector('#newTask')?.addEventListener('click', () => taskForm(null));
    el.querySelectorAll('.task').forEach(b => b.addEventListener('click', () => taskForm(tasks.find(x => x.id === b.dataset.id))));
    el.querySelectorAll('[data-add]').forEach(f => f.addEventListener('submit', async e => {
      e.preventDefault();
      const title = f.querySelector('input').value.trim(); if (!title) return;
      
      try {
        const [row] = await q(sb.from('tasks').insert({ org_id: state.ctx.org.id, team_id: teamId, title, status: f.dataset.add, audience: teamId ? 'all' : 'staff', position: Date.now() / 1e6 }).select());
        if (scope === 'mine') await q(sb.from('task_assignees').insert({ task_id: row.id, user_id: uid() }));
        await load();
        el.querySelector(`[data-add="${f.dataset.add}"] input`)?.focus();
      } catch (err) { toastError(err); }
    }));

    // Glisser-déposer entre colonnes
    let dragId = null;
    el.querySelectorAll('.task').forEach(b => {
      b.addEventListener('dragstart', e => { dragId = b.dataset.id; b.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
      b.addEventListener('dragend', () => b.classList.remove('dragging'));
    });
    el.querySelectorAll('.kcol').forEach(col => {
      col.addEventListener('dragover', e => { e.preventDefault(); col.classList.add('drop'); });
      col.addEventListener('dragleave', () => col.classList.remove('drop'));
      col.addEventListener('drop', async e => {
        e.preventDefault(); col.classList.remove('drop');
        const task = tasks.find(x => x.id === dragId); if (!task || task.status === col.dataset.col) return;
        const prev = task.status; task.status = col.dataset.col; draw();
        try { await q(sb.from('tasks').update({ status: task.status, position: Date.now() / 1e6 }).eq('id', task.id)); }
        catch (err) { task.status = prev; draw(); toastError(err); }
      });
    });
  }

  function taskForm(task) {
    const editable = !task || task.created_by === uid() || can('tasks.manage', task.team_id);
    const statusOnly = task && !editable && whoFor(task.id).includes(uid());
    const dis = editable ? '' : ' disabled';
    const cur = task ? whoFor(task.id) : [uid()];
    const m = openModal({
      title: task ? task.title : t('tasks.new'), wide: true,
      body: `<form class="form" id="tkForm" novalidate>
        <label class="field"><span>${esc(t('tasks.field_title'))}</span><input name="title" required maxlength="120" value="${esc(task?.title || '')}"${dis} autofocus></label>
        <label class="field"><span>${esc(t('tasks.description'))}</span><textarea name="description" data-rich="compact" maxlength="12000" rows="4"${dis}>${esc(task?.description || '')}</textarea></label>
        <div class="form__row--3 form__row">
          <label class="field"><span>${esc(t('tasks.status_label'))}</span><select name="status"${editable || statusOnly ? '' : ' disabled'}>${COLS.map(([s]) => `<option value="${s}"${(task?.status || 'todo') === s ? ' selected' : ''}>${esc(t(`tasks.status.${s}`))}</option>`).join('')}</select></label>
          <label class="field"><span>${esc(t('tasks.priority'))}</span><select name="priority"${dis}>${PRIOS.map(p => `<option value="${p}"${(task?.priority || 'normal') === p ? ' selected' : ''}>${esc(t(`tasks.prio.${p}`))}</option>`).join('')}</select></label>
          <label class="field"><span>${esc(t('tasks.due'))}</span><input type="date" name="due_date" value="${esc(task?.due_date || '')}"${dis}></label>
        </div>
        <div class="form__row">
          <label class="field"${teamId ? '' : ' hidden'}><span>${esc(t('tasks.audience'))}</span><select name="audience"${dis}>
            <option value="staff"${(task?.audience || (teamId ? 'all' : 'staff')) === 'staff' ? ' selected' : ''}>${esc(t('tasks.audience_staff'))}</option>
            <option value="all"${(task?.audience || (teamId ? 'all' : 'staff')) === 'all' ? ' selected' : ''}>${esc(t('tasks.audience_all'))}</option></select></label>
        </div>
        <div class="field"><span>${esc(t('tasks.assignees'))}</span>
          <div class="pick-chips">${people.map(p => `<label class="pick-chip"><input type="checkbox" name="assignees" value="${esc(p.user_id)}" data-multi${cur.includes(p.user_id) ? ' checked' : ''}${dis}>${avatar(p, 22)}${esc(p.display_name)}</label>`).join('')}</div></div>
      </form>`,
      footer: `${task && editable ? `<button class="btn btn--danger" data-del>${icon('trash')}</button><span class="spacer"></span>` : ''}
        <button class="btn btn--ghost" data-close>${esc(t('common.cancel'))}</button>
        ${editable || statusOnly ? `<button class="btn btn--primary" data-ok>${esc(t('common.save'))}</button>` : ''}`,
    });
    m.querySelector('[data-ok]')?.addEventListener('click', e => {
      const form = m.querySelector('#tkForm'); if (!form.reportValidity()) return;
      const v = formData(form);
      busy(e.currentTarget, async () => {
        try {
          if (statusOnly) { await q(sb.from('tasks').update({ status: v.status }).eq('id', task.id)); }
          else {
            const row = { title: v.title, description: v.description, status: v.status, priority: v.priority, due_date: v.due_date, team_id: teamId, audience: teamId ? v.audience : 'staff' };
            let id = task?.id;
            if (task) await q(sb.from('tasks').update(row).eq('id', id));
            else id = (await q(sb.from('tasks').insert({ ...row, org_id: state.ctx.org.id, position: Date.now() / 1e6 }).select()))[0].id;
            const want = v.assignees || [];
            const del = cur.filter(x => !want.includes(x)), add = want.filter(x => !cur.includes(x) || !task);
            if (task && del.length) await q(sb.from('task_assignees').delete().eq('task_id', id).in('user_id', del));
            if (add.length) await q(sb.from('task_assignees').insert(add.map(user_id => ({ task_id: id, user_id }))));
          }
          closeModal(); toast(t('common.saved')); load();
        } catch (err) { toastError(err); }
      });
    });
    m.querySelector('[data-del]')?.addEventListener('click', async () => {
      if (!await confirmDialog({ title: t('common.delete'), text: t('tasks.delete_text', { title: task.title }), confirm: t('common.delete'), danger: true })) return;
      try { await q(sb.from('tasks').delete().eq('id', task.id)); toast(t('common.deleted')); load(); } catch (err) { toastError(err); }
    });
  }

  await load();
}
