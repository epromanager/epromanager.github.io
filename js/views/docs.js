// Documents internes (Markdown simple, rendu sécurisé)
import { sb, q } from '../core/api.js';
import { t, fmt } from '../core/i18n.js';
import { state, uid, can, activeTeams, teamById, person, directory } from '../core/store.js';
import { esc, icon, busy, formData, toast, toastError, loading, emptyState, confirmDialog } from '../core/ui.js';
import { orgHref, go } from '../app.js';

const CATS = ['note', 'meeting', 'guide', 'strategy', 'other'];

// Markdown minimal : on échappe TOUT d'abord, puis on ajoute un balisage limité.
export function md(src) {
  const lines = esc(src || '').split('\n');
  const out = []; let list = null;
  const inline = s => s
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const l of lines) {
    let m;
    if ((m = l.match(/^(#{1,3})\s+(.*)$/))) { close(); out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); }
    else if ((m = l.match(/^\s*[-*]\s+(.*)$/))) { if (list !== 'ul') { close(); out.push('<ul>'); list = 'ul'; } out.push(`<li>${inline(m[1])}</li>`); }
    else if ((m = l.match(/^\s*\d+\.\s+(.*)$/))) { if (list !== 'ol') { close(); out.push('<ol>'); list = 'ol'; } out.push(`<li>${inline(m[1])}</li>`); }
    else if (!l.trim()) close();
    else { close(); out.push(`<p>${inline(l)}</p>`); }
  }
  close();
  return out.join('');
}

// Espace d'équipe : documents de l'équipe ; administration : documents de la structure
let scopeTeam = null;
export async function render(el, r, opts = {}) {
  scopeTeam = opts.teamId || null;
  el.innerHTML = `<div class="page">${loading()}</div>`;
  await directory();
  let dq = sb.from('docs').select('id, title, category, team_id, audience, pinned, created_by, updated_by, updated_at').eq('org_id', state.ctx.org.id);
  dq = scopeTeam ? dq.eq('team_id', scopeTeam) : dq.is('team_id', null);
  const docs = await q(dq.order('updated_at', { ascending: false }));
  docs.sort((a, b) => Number(b.pinned) - Number(a.pinned));
  const canCreate = scopeTeam ? can('docs.manage', scopeTeam) || ['manager', 'coach', 'analyst', 'staff'].includes(teamById(scopeTeam)?.my_role) : state.ctx.admin_area;
  const sel = r.params[0] || null;
  const editing = r.params[1] === 'edit' || sel === 'new';
  let search = '';

  el.innerHTML = `
    <div class="page">
      <div class="page-head"><div><h1>${esc(t('docs.title'))}</h1><p>${esc(t(scopeTeam ? 'docs.subtitle_team' : 'docs.subtitle_org'))}</p></div>
        <div class="page-head__actions">${canCreate ? `<a class="btn btn--primary" href="${orgHref('docs', 'new')}">${icon('plus')}${esc(t('docs.new'))}</a>` : ''}</div></div>
      <div class="docs">
        <aside class="panel"><div class="panel__body" style="padding:10px">
          <input class="input" type="search" id="dq" placeholder="${esc(t('docs.search'))}" style="height:34px;margin-bottom:8px">
          <div class="doc-list" id="docList"></div></div></aside>
        <section class="panel" id="docPane"></section>
      </div>
    </div>`;

  const drawList = () => {
    const list = docs.filter(d => !search || d.title.toLowerCase().includes(search));
    el.querySelector('#docList').innerHTML = list.map(d => `
      <a class="doc-item${d.id === sel ? ' active' : ''}" href="${orgHref('docs', d.id)}">
        <strong>${d.pinned ? '★ ' : ''}${esc(d.title)}</strong>
        <small>${esc(t(`docs.cat.${d.category}`))}${d.team_id ? ` · ${esc(teamById(d.team_id)?.name || '')}` : ''} · ${esc(fmt.relative(d.updated_at))}</small></a>`).join('')
      || `<p class="faint small" style="padding:8px">${esc(t('docs.empty'))}</p>`;
  };
  el.querySelector('#dq').addEventListener('input', e => { search = e.target.value.trim().toLowerCase(); drawList(); });
  drawList();

  const pane = el.querySelector('#docPane');
  if (sel === 'new') return editor(pane, null);
  if (!sel) { pane.innerHTML = emptyState(t('docs.pick'), docs.length ? '' : t('docs.empty_text')); return; }
  const doc = await q(sb.from('docs').select('*').eq('id', sel).maybeSingle());
  if (!doc) { pane.innerHTML = emptyState(t('docs.not_found')); return; }
  const canEdit = doc.created_by === uid() || can('docs.manage', doc.team_id);
  if (editing && canEdit) return editor(pane, doc);

  pane.innerHTML = `
    <div class="panel__head"><div><h2 style="font-size:1.3rem">${esc(doc.title)}</h2>
      <p class="faint small">${esc(t(`docs.cat.${doc.category}`))} · ${esc(doc.team_id ? teamById(doc.team_id)?.name || '' : t('tasks.whole_org'))} ·
        ${esc(t('docs.updated_by', { who: person(doc.updated_by || doc.created_by)?.display_name || '—', when: fmt.relative(doc.updated_at) }))}</p></div>
      ${canEdit ? `<a class="btn btn--sm" href="${orgHref('docs', doc.id, 'edit')}">${icon('edit')}${esc(t('common.edit'))}</a>` : ''}</div>
    <div class="panel__body doc-body">${md(doc.body) || `<p class="faint">${esc(t('docs.blank'))}</p>`}</div>`;
}

function editor(pane, doc) {
  pane.innerHTML = `
    <form class="panel__body form" id="docForm" novalidate>
      <label class="field"><span>${esc(t('tasks.field_title'))}</span><input name="title" required maxlength="120" value="${esc(doc?.title || '')}" autofocus></label>
      <div class="form__row--3 form__row">
        <label class="field"><span>${esc(t('docs.category'))}</span><select name="category">${CATS.map(c => `<option value="${c}"${(doc?.category || 'note') === c ? ' selected' : ''}>${esc(t(`docs.cat.${c}`))}</option>`).join('')}</select></label>
        <label class="field"${scopeTeam ? '' : ' hidden'}><span>${esc(t('tasks.audience'))}</span><select name="audience">
          <option value="all"${(doc?.audience || 'all') === 'all' ? ' selected' : ''}>${esc(t('tasks.audience_all'))}</option>
          <option value="staff"${doc?.audience === 'staff' ? ' selected' : ''}>${esc(t('tasks.audience_staff'))}</option></select></label>
      </div>
      <label class="check"><input type="checkbox" name="pinned"${doc?.pinned ? ' checked' : ''}>${esc(t('docs.pinned'))}</label>
      <div class="field"><div class="row"><span class="label spacer">${esc(t('docs.content'))}</span>
        <div class="seg"><button type="button" data-m="write" class="active">${esc(t('docs.write'))}</button><button type="button" data-m="preview">${esc(t('docs.preview'))}</button></div></div>
        <textarea name="body" class="doc-editor" maxlength="50000" placeholder="${esc(t('docs.md_help'))}">${esc(doc?.body || '')}</textarea>
        <div class="doc-body note" id="preview" hidden></div></div>
      <div class="row">${doc ? `<button type="button" class="btn btn--danger" id="delDoc">${icon('trash')}</button>` : ''}<span class="spacer"></span>
        <a class="btn btn--ghost" href="${orgHref('docs', doc?.id || '')}">${esc(t('common.cancel'))}</a>
        <button class="btn btn--primary" type="submit">${esc(t('common.save'))}</button></div>
    </form>`;
  const form = pane.querySelector('#docForm');
  pane.querySelectorAll('[data-m]').forEach(b => b.addEventListener('click', () => {
    const prev = b.dataset.m === 'preview';
    pane.querySelectorAll('[data-m]').forEach(x => x.classList.toggle('active', x === b));
    form.body.hidden = prev; const p = pane.querySelector('#preview'); p.hidden = !prev;
    if (prev) p.innerHTML = md(form.body.value) || `<p class="faint">${esc(t('docs.blank'))}</p>`;
  }));
  form.addEventListener('submit', e => {
    e.preventDefault(); if (!form.reportValidity()) return;
    const v = formData(form);
    const row = { title: v.title, category: v.category, team_id: scopeTeam, audience: scopeTeam ? v.audience : 'staff', pinned: !!v.pinned, body: form.body.value };
    busy(form.querySelector('[type=submit]'), async () => {
      try {
        let id = doc?.id;
        if (doc) await q(sb.from('docs').update(row).eq('id', id));
        else id = (await q(sb.from('docs').insert({ ...row, org_id: state.ctx.org.id }).select()))[0].id;
        toast(t('common.saved')); go(orgHref('docs', id));
      } catch (err) { toastError(err); }
    });
  });
  pane.querySelector('#delDoc')?.addEventListener('click', async () => {
    if (!await confirmDialog({ title: t('common.delete'), text: t('docs.delete_text', { title: doc.title }), confirm: t('common.delete'), danger: true })) return;
    try { await q(sb.from('docs').delete().eq('id', doc.id)); toast(t('common.deleted')); go(orgHref('docs')); } catch (err) { toastError(err); }
  });
}
