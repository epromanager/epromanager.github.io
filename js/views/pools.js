// Pools de personnages — même fonctionnement que la plateforme Kensei.
// Route : …/pools[/<userId>]
// Par joueur : 4 niveaux (S Main · A Bon niveau · B Correct · C À travailler). Glisser-déposer depuis la
// bibliothèque, entre niveaux, pour réordonner, ou hors des colonnes pour retirer. Enregistrement automatique.
// Droits (vérifiés en base par save_pool) : le joueur lui-même, le manager de l'équipe, un admin.
import { sb, q, rpc } from '../core/api.js';
import { t } from '../core/i18n.js';
import { state, teamById, can, directory, uid } from '../core/store.js';
import { esc, icon, toast, toastError, loading, emptyState, help, errorMessage } from '../core/ui.js';
import { characters, poolsLabel, charWord } from '../core/game.js';
import { enableDnD } from '../core/dnd.js';
import { teamHref } from '../app.js';
import { rosterOf, posLabel } from './roster.js';

export const POOL_TIERS = [
  { key: 'S', color: '#F5C451' }, { key: 'A', color: '#4ADE80' }, { key: 'B', color: '#60A5FA' }, { key: 'C', color: '#A1A1AA' },
];
const MAX = 80;

export async function render(el, r) {
  const team = teamById(r.teamId);
  const g = team.game;
  const base = teamHref(team.id, 'pools');
  const title = poolsLabel(g);
  el.innerHTML = `<div class="page">${loading()}</div>`;

  if (!g.has_characters) {
    el.innerHTML = `<div class="page"><div class="page-head"><div><h1>${esc(title)}</h1><p>${esc(team.name)}</p></div></div>
      <section class="panel">${emptyState(t('pools.no_library'), t('pools.no_library_text', { game: g.name }))}</section></div>`;
    return;
  }
  let lib = null;
  try { lib = await characters(g); } catch (err) { toastError(err); }
  await directory();
  if (!el.isConnected) return;

  const members = rosterOf(team);
  const core = members.filter(m => m.tm.team_role === 'player');
  const subs = members.filter(m => m.tm.team_role === 'substitute');
  const others = members.filter(m => !['player', 'substitute'].includes(m.tm.team_role) && m.user_id === uid());
  const all = [...core, ...subs, ...others];
  if (!all.length) {
    el.innerHTML = `<div class="page"><div class="page-head"><div><h1>${esc(title)}</h1><p>${esc(team.name)}</p></div></div>
      <section class="panel">${emptyState(t('roster.no_players'), t('pools.no_players_text'))}</section></div>`;
    return;
  }

  const pools = {};
  async function fetchPools(ids) {
    const rows = await q(sb.from('pool_entries').select('user_id, char_id, tier, sort').eq('org_id', state.ctx.org.id).eq('game_id', g.id).in('user_id', ids).order('sort'));
    ids.forEach(id => { pools[id] = []; });
    rows.forEach(x => pools[x.user_id].push({ char_id: x.char_id, tier: x.tier, sort: x.sort }));
  }
  try { await fetchPools(all.map(m => m.user_id)); } catch (err) { toastError(err); }
  if (!el.isConnected) return;

  let selected = all.find(m => m.user_id === r.params[0])?.user_id
    || all.find(m => m.user_id === uid() && ['player', 'substitute'].includes(m.tm.team_role))?.user_id
    || all[0].user_id;
  let search = '', roleF = 'all', addTier = 'S';
  const canEdit = id => id === uid() || can('roster.manage', team.id);
  const listOf = id => (pools[id] ||= []);
  const nameOf = m => m.tm.ign || m.display_name;
  const charName = id => lib?.byId[id]?.name || id;
  const tierLabel = k => t(`pools.tier.${k}`);

  el.innerHTML = `
    <div class="page page--wide">
      <div class="page-head"><div><h1>${esc(title)} ${help(t('pools.help', { what: charWord(g, 2) }))}</h1><p>${esc(team.name)} · ${esc(g.name)}</p></div></div>
      <div class="pf-pools">
        <aside class="panel pf-pools__side" id="plSide" aria-label="${esc(t('pools.players'))}"></aside>
        <section class="pf-pools__main">
          <div class="panel" id="plBoard"></div>
          <div class="panel" id="plLib"></div>
        </section>
      </div>
    </div>`;

  function drawSide() {
    const item = m => `<a class="pf-pools__player${m.user_id === selected ? ' active' : ''}" href="${base}/${esc(m.user_id)}" data-u="${esc(m.user_id)}"${m.user_id === selected ? ' aria-current="true"' : ''}>
      <span>${esc(nameOf(m))}</span><small>${esc(m.tm.position ? posLabel(team, m.tm.position) : t(`team_roles.${m.tm.team_role}`))}</small><em>${listOf(m.user_id).length}</em></a>`;
    el.querySelector('#plSide').innerHTML = `
      ${core.length ? `<p class="pf-pools__group">${esc(t('pools.starters'))}</p>${core.map(item).join('')}` : ''}
      ${subs.length ? `<p class="pf-pools__group">${esc(t('pools.subs'))}</p>${subs.map(item).join('')}` : ''}
      ${others.length ? `<p class="pf-pools__group">${esc(t('roster.staff'))}</p>${others.map(item).join('')}` : ''}`;
    el.querySelectorAll('[data-u]').forEach(a => a.addEventListener('click', e => {
      e.preventDefault();
      selected = a.dataset.u;
      history.replaceState(null, '', `${base}/${selected}`);
      drawSide(); drawBoard(); drawLib();
    }));
  }

  function drawBoard() {
    const m = all.find(x => x.user_id === selected);
    const ed = canEdit(selected);
    const list = listOf(selected);
    el.querySelector('#plBoard').innerHTML = `
      <div class="pf-pools__head"><h2>${esc(nameOf(m))}</h2>
        ${m.tm.position ? `<span class="chip">${esc(posLabel(team, m.tm.position))}</span>` : ''}
        ${m.tm.team_role === 'substitute' ? `<span class="chip">${esc(t('team_roles.substitute'))}</span>` : ''}
        <span class="spacer"></span>
        <span class="pf-save-state" id="plSave" aria-live="polite"></span>
        ${ed ? '' : `<span class="faint small">${esc(t('pools.read_only'))}</span>`}</div>
      <div class="pf-tiers">${POOL_TIERS.map(tr => {
        const rows = list.filter(x => x.tier === tr.key).sort((a, b) => a.sort - b.sort);
        return `<div class="pf-tier" data-drop="tier:${tr.key}" style="--tc:${tr.color}">
          <div class="pf-tier__head"><b>${tr.key}</b><span>${esc(tierLabel(tr.key))}</span><small>${rows.length}</small></div>
          <div class="pf-tier__list">
            ${rows.map(x => {
              const img = lib?.byId[x.char_id]?.img;
              const name = charName(x.char_id);
              return `<div class="pf-tier__row" data-drop="row:${esc(x.char_id)}"${ed ? ` data-champ="${esc(x.char_id)}" data-from="pool:${esc(x.char_id)}" data-name="${esc(name)}"` : ''}>
                ${img ? `<img src="${esc(img)}" alt="" draggable="false">` : `<span class="pf-tier__ph">${esc(name.slice(0, 2).toUpperCase())}</span>`}<span>${esc(name)}</span>
                ${ed ? `<button type="button" class="pf-tier__x" data-remove="${esc(x.char_id)}" aria-label="${esc(t('pools.remove_x', { name }))}">×</button>` : ''}</div>`;
            }).join('')}
            ${ed ? `<div class="pf-tier__slot"><span class="pf-tier__ph"></span>${esc(t('pools.drag_one', { what: charWord(g, 1) }))}</div>` : (rows.length ? '' : '<p class="faint small">—</p>')}
          </div></div>`;
      }).join('')}</div>`;
  }

  function drawLib() {
    const box = el.querySelector('#plLib');
    if (!canEdit(selected)) { box.hidden = true; return; }
    box.hidden = false;
    if (!lib) { box.innerHTML = `<p class="faint">${esc(t('pools.lib_error'))}</p>`; return; }
    box.innerHTML = `
      <div class="cal-toolbar">
        <input class="input input--sm" id="plSearch" type="search" placeholder="${esc(t('compositions.search', { what: charWord(g, 1) }))}" value="${esc(search)}" style="max-width:240px">
        ${lib.roles.length > 1 ? `<select class="input input--sm" id="plRole" aria-label="${esc(t('pools.role_filter'))}" style="width:auto"><option value="all">${esc(t('pools.role_all'))}</option>${lib.roles.map(rr => `<option value="${esc(rr.key)}"${rr.key === roleF ? ' selected' : ''}>${esc(rr.label)}</option>`).join('')}</select>` : ''}
        <span class="spacer"></span>
        <span class="faint small">${esc(t('pools.click_adds'))}</span>
        <div class="seg seg--tiers" id="plAddTier">${POOL_TIERS.map(tr => `<button type="button" data-t="${tr.key}" class="${tr.key === addTier ? 'active' : ''}" title="${esc(tierLabel(tr.key))}" style="--tc:${tr.color}">${tr.key}</button>`).join('')}</div>
        ${help(t('pools.lib_help', { what: charWord(g, 1) }))}
      </div>
      <div class="pf-picker__grid pf-pool-lib" id="plGrid" data-drop="library"></div>`;
    drawGrid();
    box.querySelector('#plSearch').addEventListener('input', e => { search = e.target.value; drawGrid(); });
    box.querySelector('#plRole')?.addEventListener('change', e => { roleF = e.target.value; drawGrid(); });
    box.querySelectorAll('#plAddTier button').forEach(b => b.addEventListener('click', () => {
      addTier = b.dataset.t;
      box.querySelectorAll('#plAddTier button').forEach(x => x.classList.toggle('active', x === b));
    }));
  }
  function drawGrid() {
    const grid = el.querySelector('#plGrid');
    if (!grid || !lib) return;
    const inPool = new Set(listOf(selected).map(x => x.char_id));
    const qq = search.trim().toLowerCase();
    const list = lib.list.filter(c => (roleF === 'all' || c.roles.includes(roleF)) && (!qq || c.name.toLowerCase().includes(qq)));
    grid.innerHTML = list.length ? list.map(c => `<div class="pf-pick${inPool.has(c.id) ? ' used' : ''}" data-champ="${esc(c.id)}" data-name="${esc(c.name)}" role="button" tabindex="0" title="${esc(c.name)}">
        ${c.img ? `<img src="${esc(c.img)}" alt="" loading="lazy" draggable="false">` : `<span class="pf-pick__ph" style="--c:${esc(lib.roles.find(x => x.key === c.role)?.color || '#555')}">${esc(c.name.slice(0, 2).toUpperCase())}</span>`}<span>${esc(c.name)}</span></div>`).join('')
      : `<p class="faint small">${esc(t('compositions.no_result'))}</p>`;
  }

  // ── Modifications (enregistrées automatiquement, l'une après l'autre) ──
  let saving = Promise.resolve();
  function setSave(s, msg = '') {
    const x = el.querySelector('#plSave'); if (!x) return;
    x.className = `pf-save-state ${s}`;
    x.innerHTML = s === 'saving' ? `<span class="spinner spinner--sm"></span>${esc(t('common.saving'))}` : s === 'saved' ? `${icon('tick')}${esc(t('common.saved'))}` : s === 'error' ? esc(msg) : '';
  }
  function placeChamp(champId, tier, beforeId = null) {
    const id = selected;
    if (!canEdit(id) || !lib?.byId[champId]) return;
    const list = listOf(id);
    if (!list.some(x => x.char_id === champId) && list.length >= MAX) return toast(t('pools.full'), 'error');
    const rest = list.filter(x => x.char_id !== champId);
    const column = rest.filter(x => x.tier === tier).sort((a, b) => a.sort - b.sort);
    const idx = beforeId ? column.findIndex(x => x.char_id === beforeId) : -1;
    column.splice(idx >= 0 ? idx : column.length, 0, { char_id: champId, tier, sort: 0 });
    column.forEach((x, i) => { x.sort = i; });
    pools[id] = [...rest.filter(x => x.tier !== tier), ...column];
    drawSide(); drawBoard(); drawGrid();
    persist(id);
  }
  function removeChamp(champId) {
    const id = selected;
    if (!canEdit(id)) return;
    pools[id] = listOf(id).filter(x => x.char_id !== champId);
    drawSide(); drawBoard(); drawGrid();
    persist(id);
  }
  function persist(id) {
    setSave('saving');
    const entries = POOL_TIERS.flatMap(tr => listOf(id).filter(x => x.tier === tr.key).sort((a, b) => a.sort - b.sort).map(x => ({ char_id: x.char_id, tier: x.tier })));
    saving = saving.then(async () => {
      await rpc('save_pool', { p_org: state.ctx.org.id, p_user: id, p_game: g.id, p_entries: entries });
      if (id === selected) setSave('saved');
    }).catch(async err => {
      setSave('error', errorMessage(err));
      toast(t('pools.not_saved', { msg: errorMessage(err) }), 'error');
      try { await fetchPools([id]); } catch { /* hors ligne */ }
      if (id === selected && el.isConnected) { drawSide(); drawBoard(); drawGrid(); }
    });
  }

  drawSide(); drawBoard(); drawLib();

  enableDnD(el, (dropId, champ, from) => {
    if (!dropId || dropId === 'library') { if (from?.startsWith('pool:')) removeChamp(champ); return; }
    if (dropId.startsWith('tier:')) placeChamp(champ, dropId.slice(5));
    else if (dropId.startsWith('row:')) {
      const before = dropId.slice(4);
      if (before === champ) return;
      const tier = listOf(selected).find(x => x.char_id === before)?.tier;
      if (tier) placeChamp(champ, tier, before);
    }
  });
  el.addEventListener('click', e => {
    const rm = e.target.closest('[data-remove]');
    if (rm) { removeChamp(rm.dataset.remove); return; }
    const pick = e.target.closest('#plGrid .pf-pick[data-champ]');
    if (pick) placeChamp(pick.dataset.champ, addTier);
  });
  el.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('#plGrid .pf-pick')) { e.preventDefault(); e.target.click(); }
  });
}
