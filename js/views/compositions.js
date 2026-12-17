// Compositions — même fonctionnement que la plateforme Kensei, étendu aux 7 jeux.
//
// Routes : …/compositions · …/compositions/new · …/compositions/<id>
// Plateau : une colonne par poste = pick principal (grand cercle) + 3 alternatives (petits cercles),
// ligne de bans (nos bans | bans adverses), bibliothèque de personnages dans l'onglet « Picks ».
// Glisser-déposer (souris ou appui long au doigt), ou clic sur un cercle puis sur un personnage.
// LoL : côté Blue / Red et ordre de draft (bans 1-2-3 → picks 1-2-3 → bans 4-5 → picks 4-5).
// R6 : une lineup attaque et une lineup défense · CS2 / Rocket League : rôle libre par poste.
//
// Stockage : slots [{ position, side?, user_id, pick, pick_name, alts: [id|null ×3], order }]
//            bans  [{ side: 'us'|'them', slot, pick }] · notes_tabs { <onglet>: texte, _draft: bool } · side
import { sb, q } from '../core/api.js';
import { t, fmt } from '../core/i18n.js';
import { state, teamById, can, directory, uid } from '../core/store.js';
import { esc, icon, busy, toast, toastError, loading, emptyState, confirmDialog, openModal, closeModal, help } from '../core/ui.js';
import { characters, gameMaps, compConfig, charWord, sideLabel, noteLabel } from '../core/game.js';
import { enableDnD } from '../core/dnd.js';
import { teamHref, go } from '../app.js';
import { rosterOf, posLabel, PLAYER_ROLES } from './roster.js';

const STATUSES = ['active', 'draft', 'archived'];
const ALTS = 3;

// Draft LoL (format tournoi) : 20 tours. B = blue side, R = red side.
const DRAFT_SEQ = [
  ['ban', 'B'], ['ban', 'R'], ['ban', 'B'], ['ban', 'R'], ['ban', 'B'], ['ban', 'R'],
  ['pick', 'B'], ['pick', 'R'], ['pick', 'R'], ['pick', 'B'], ['pick', 'B'], ['pick', 'R'],
  ['ban', 'R'], ['ban', 'B'], ['ban', 'R'], ['ban', 'B'],
  ['pick', 'R'], ['pick', 'B'], ['pick', 'B'], ['pick', 'R'],
];
const DRAFT_PHASES = [{ k: 'bans1', from: 0, to: 6 }, { k: 'picks1', from: 6, to: 12 }, { k: 'bans2', from: 12, to: 16 }, { k: 'picks2', from: 16, to: 20 }];
export function draftTurn(type, sideLetter, k) {
  let n = 0;
  for (let i = 0; i < DRAFT_SEQ.length; i++) if (DRAFT_SEQ[i][0] === type && DRAFT_SEQ[i][1] === sideLetter && ++n === k) return i + 1;
  return null;
}

export async function render(el, r) {
  const team = teamById(r.teamId);
  const g = team.game;
  const cfg = compConfig(g);
  const editable = can('compositions.manage', team.id);
  const positions = g.positions.length ? g.positions : [{ key: 'p1', label: 'P1' }];
  const isLol = cfg.draft === 'lol';
  const groups = cfg.sides || cfg.side_positions || [null];   // R6 : attaque / défense · CS2 : côté T / CT
  const base = teamHref(team.id, 'compositions');
  el.innerHTML = `<div class="page">${loading()}</div>`;

  const [lib, maps] = await Promise.all([g.has_characters ? characters(g).catch(() => null) : null, gameMaps(g), directory()]);
  const imgFor = id => (id && lib?.byId[id]?.img) || null;
  const nameFor = (id, fallback = '') => (id && lib?.byId[id]?.name) || fallback;

  const param = r.params[0] || '';
  if (!param) return renderList();
  if (param === 'new' && !editable) return go(base);
  return renderDetail(param);

  // ════════════════ Liste ════════════════
  async function renderList() {
    let mapFilter = maps.length ? (sessionStorage.getItem(`etm_map_${team.id}`) || 'all') : 'all';
    let statusFilter = sessionStorage.getItem(`etm_cst_${team.id}`) || 'all';
    el.innerHTML = `
      <div class="page">
        <div class="page-head"><div><h1>${esc(t('nav.team.compositions'))} ${help(t('compositions.help'))}</h1><p>${esc(team.name)} · ${esc(g.name)}</p></div>
          <div class="page-head__actions">${editable ? `<a class="btn btn--primary" href="${base}/new">${icon('plus')}${esc(t('compositions.new'))}</a>` : ''}</div></div>
        <div id="clMaps"></div>
        <div class="cal-toolbar"><div class="seg" id="clStatus">${['all', ...STATUSES].map(k => `<button data-s="${k}" class="${k === statusFilter ? 'active' : ''}">${esc(t(`compositions.filter.${k}`))}</button>`).join('')}</div></div>
        <div id="clGrid">${loading()}</div>
      </div>`;
    const comps = await q(sb.from('compositions').select('*').eq('team_id', team.id).order('updated_at', { ascending: false }));
    if (mapFilter !== 'all' && !maps.some(m => m.name === mapFilter)) mapFilter = 'all';

    const drawMaps = () => {
      const box = el.querySelector('#clMaps');
      if (!maps.length) { box.innerHTML = ''; return; }
      const count = name => comps.filter(c => c.map === name).length;
      box.innerHTML = `<div class="pf-maps">
        <button type="button" class="pf-map pf-map--all${mapFilter === 'all' ? ' active' : ''}" data-map="all"><span>${esc(t('compositions.all'))}</span></button>
        ${maps.map(m => `<button type="button" class="pf-map${mapFilter === m.name ? ' active' : ''}" data-map="${esc(m.name)}">
          ${m.img ? `<img src="${esc(m.img)}" alt="" loading="lazy">` : '<i class="pf-map__ph"></i>'}<span>${esc(m.name)}</span>${count(m.name) ? `<em>${count(m.name)}</em>` : ''}</button>`).join('')}
      </div>`;
      box.querySelectorAll('[data-map]').forEach(b => b.addEventListener('click', () => {
        mapFilter = b.dataset.map; sessionStorage.setItem(`etm_map_${team.id}`, mapFilter); drawMaps(); drawGrid();
      }));
    };
    const drawGrid = () => {
      const list = comps.filter(c => (mapFilter === 'all' || c.map === mapFilter) && (statusFilter === 'all' || c.status === statusFilter));
      const box = el.querySelector('#clGrid');
      if (!list.length) {
        box.innerHTML = `<section class="panel">${emptyState(t('compositions.empty'),
          mapFilter !== 'all' ? t('compositions.empty_map', { map: mapFilter }) : t(editable ? 'compositions.empty_text' : 'compositions.empty_ro'),
          editable ? `<a class="btn btn--primary" href="${base}/new">${icon('plus')}${esc(t('compositions.new'))}</a>` : '')}</section>`;
        return;
      }
      box.innerHTML = `<div class="pf-comp-cards">${list.map(c => {
        const firstSide = groups[0];
        return `<a class="pf-comp-card" href="${base}/${esc(c.id)}">
          <div class="pf-comp-card__head"><strong>${esc(c.name)}</strong>
            <span class="badge badge--${c.status}">${esc(t(`compositions.status.${c.status}`))}</span></div>
          <div class="pf-comp-card__picks">${positions.map(p => {
            const s = (c.slots || []).find(x => x.position === p.key && (x.side || null) === firstSide);
            const img = imgFor(s?.pick);
            const name = nameFor(s?.pick, s?.pick_name || '');
            return img ? `<img src="${esc(img)}" alt="${esc(name)}" title="${esc(`${p.label} : ${name}`)}">`
              : `<span class="pf-comp-card__empty" title="${esc(p.label)}">${esc((name || '').slice(0, 2))}</span>`;
          }).join('')}</div>
          <div class="list__meta">${c.map ? `<span>${esc(c.map)}</span>` : ''}${isLol && c.side ? `<span class="pf-side-tag pf-side-tag--${c.side}">${esc(sideLabel(c.side))}</span>` : ''}
            <span>${esc(t('compositions.updated', { when: fmt.dateTime(c.updated_at) }))}</span></div>
        </a>`;
      }).join('')}</div>`;
    };
    el.querySelectorAll('#clStatus button').forEach(b => b.addEventListener('click', () => {
      statusFilter = b.dataset.s; sessionStorage.setItem(`etm_cst_${team.id}`, statusFilter);
      el.querySelectorAll('#clStatus button').forEach(x => x.classList.toggle('active', x === b)); drawGrid();
    }));
    drawMaps(); drawGrid();
  }

  // ════════════════ Composition ════════════════
  async function renderDetail(id) {
    const roster = rosterOf(team).filter(p => PLAYER_ROLES.includes(p.tm.team_role));
    let current;
    if (id === 'new') {
      const mapPref = sessionStorage.getItem(`etm_map_${team.id}`);
      current = normalize({ id: null, name: '', status: 'draft', map: maps.length ? (maps.some(m => m.name === mapPref) ? mapPref : maps[0].name) : null,
        side: isLol ? 'blue' : null, slots: [], bans: [], notes_tabs: {} });
    } else {
      const data = await q(sb.from('compositions').select('*').eq('id', id).eq('team_id', team.id).maybeSingle());
      if (!data) {
        el.innerHTML = `<div class="page"><a class="back" href="${base}">${icon('chevronLeft')}${esc(t('compositions.back'))}</a><section class="panel">${emptyState(t('compositions.not_found'))}</section></div>`;
        return;
      }
      current = normalize(JSON.parse(JSON.stringify(data)));
    }
    let dirty = id === 'new';
    const ro = !editable;
    let group = groups[0];
    let target = ro || !lib ? null : { kind: 'pick', slot: positions[0].key };
    let tab = !ro && lib ? 'picks' : cfg.notes[0];
    let search = '', roleF = 'all';

    function normalize(c) {
      const slots = [];
      for (const sd of groups) for (const p of positions) {
        const x = (c.slots || []).find(y => y.position === p.key && (y.side || null) === sd)
          || { position: p.key, side: sd, pick: null, pick_name: '', user_id: roster.find(rr => rr.tm.position === p.key && rr.tm.team_role === 'player')?.user_id || null };
        x.side = sd; x.pick_name = x.pick_name || '';
        x.alts = Array.from({ length: ALTS }, (_, i) => (x.alts || [])[i] || null);
        x.order = x.order || null;
        slots.push(x);
      }
      c.slots = slots;
      c.bans = (c.bans || []).map((b, i) => ({ side: b.side || 'us', slot: Number.isInteger(b.slot) ? b.slot : i, pick: b.pick }));
      c.notes_tabs = c.notes_tabs && typeof c.notes_tabs === 'object' ? c.notes_tabs : {};
      if (isLol && !['blue', 'red'].includes(c.side)) c.side = 'blue';
      return c;
    }

    // Cases : pick:<poste> · alt:<poste>:<i> · ban:<us|them>:<i>
    const pickOf = slot => current.slots.find(p => p.position === slot && p.side === group);
    function getCell(dropId) {
      const [kind, a, b] = dropId.split(':');
      if (kind === 'pick') return pickOf(a)?.pick || null;
      if (kind === 'alt') return pickOf(a)?.alts[Number(b)] || null;
      if (kind === 'ban') return current.bans.find(y => y.side === a && y.slot === Number(b))?.pick || null;
      return null;
    }
    function setCell(dropId, val) {
      const [kind, a, b] = dropId.split(':');
      if (kind === 'pick') { const p = pickOf(a); if (p) { p.pick = val || null; p.pick_name = val ? nameFor(val) : ''; } }
      else if (kind === 'alt') { const p = pickOf(a); if (p) p.alts[Number(b)] = val || null; }
      else if (kind === 'ban') {
        current.bans = current.bans.filter(y => !(y.side === a && y.slot === Number(b)));
        if (val) current.bans.push({ side: a, slot: Number(b), pick: val });
      }
    }
    // Un personnage n'apparaît qu'une fois parmi les picks principaux (du côté affiché) et les bans
    function exclusive(keepId, champ) {
      if (!champ || keepId.startsWith('alt:')) return;
      for (const p of current.slots.filter(x => x.side === group)) if (p.pick === champ && `pick:${p.position}` !== keepId) { p.pick = null; p.pick_name = ''; }
      current.bans = current.bans.filter(b => b.pick !== champ || `ban:${b.side}:${b.slot}` === keepId);
    }
    function place(dropId, champId, fromId = null) {
      if (ro || !dropId || fromId === dropId || !lib?.byId[champId]) return;
      const prev = getCell(dropId);
      setCell(dropId, champId);
      if (fromId) setCell(fromId, prev);
      exclusive(dropId, champId);
      if (fromId && prev) exclusive(fromId, prev);
      dirty = true;
      if (!fromId) advance(dropId);
      drawBoard(); drawPickerMarks();
    }
    function clear(dropId) { if (ro) return; setCell(dropId, null); dirty = true; drawBoard(); drawPickerMarks(); }
    function advance(dropId) {
      const [kind, a] = dropId.split(':');
      if (kind === 'pick') { const next = positions.find(p => !pickOf(p.key).pick); target = next ? { kind: 'pick', slot: next.key } : null; }
      else if (kind === 'ban') {
        const grp = cfg.bans.find(x => x.side === a);
        const free = Array.from({ length: grp?.count || 0 }, (_, i) => i).find(i => !getCell(`ban:${a}:${i}`));
        target = free !== undefined ? { kind: 'ban', side: a, i: free } : null;
      } else target = null;
    }
    const targetId = () => (!target ? null : target.kind === 'pick' ? `pick:${target.slot}` : target.kind === 'alt' ? `alt:${target.slot}:${target.i}` : `ban:${target.side}:${target.i}`);

    const side = () => current.side || 'blue';
    const letter = s => (s === 'red' ? 'R' : 'B');
    const enemy = () => (side() === 'blue' ? 'red' : 'blue');
    const draftOn = () => isLol && !!current.notes_tabs._draft;

    function circle(dropId, val, size, label) {
      const img = imgFor(val);
      const name = nameFor(val, '');
      const sel = targetId() === dropId ? ' is-target' : '';
      const title = name ? `${label} : ${name}` : label;
      const drag = !ro && val && lib ? ` data-champ="${esc(val)}" data-from="${esc(dropId)}" data-name="${esc(name)}"` : '';
      return `<div class="pf-cc pf-cc--${size}${val ? ' is-filled' : ''}${sel}" data-drop="${esc(dropId)}"${drag} title="${esc(title)}"${ro || !lib ? '' : ' tabindex="0" role="button"'} aria-label="${esc(title)}">
        ${img ? `<img src="${esc(img)}" alt="" draggable="false">` : name ? `<span class="pf-cc__txt">${esc(name.slice(0, 3))}</span>` : ''}
        ${!ro && lib && val ? `<button type="button" class="pf-cc__x" data-clear aria-label="${esc(t('compositions.remove'))}" tabindex="-1">×</button>` : ''}
      </div>`;
    }

    function boardHtml() {
      const cols = positions.map(pos => {
        const p = pickOf(pos.key);
        const turn = draftOn() && p.order ? draftTurn('pick', letter(side()), p.order) : null;
        return `<div class="pf-ccol">
          <div class="pf-ccol__role">${esc(pos.label)}</div>
          ${draftOn() ? `<div class="pf-order">${ro ? `<span class="pf-order__tag">${p.order ? `Pick ${p.order}` : 'Pick —'}</span>`
            : `<select data-order="${esc(pos.key)}" aria-label="${esc(t('compositions.pick_order'))} ${esc(pos.label)}"><option value="">Pick —</option>${[1, 2, 3, 4, 5].map(n => `<option value="${n}"${p.order === n ? ' selected' : ''}>Pick ${n}</option>`).join('')}</select>`}
            ${turn ? `<span class="pf-order__turn pf-order__turn--${side()}" title="${esc(t('compositions.turn_help', { n: turn }))}">T${turn}</span>` : ''}</div>` : ''}
          ${lib ? `<div class="pf-ccol__board">
              ${circle(`pick:${pos.key}`, p.pick, 'lg', `${pos.label} — ${t('compositions.main_pick')}`)}
              <div class="pf-ccol__alts">${p.alts.map((a, i) => circle(`alt:${pos.key}:${i}`, a, 'sm', `${pos.label} — ${t('compositions.alt_n', { n: i + 1 })}`)).join('')}</div>
            </div>
            <div class="pf-ccol__name">${esc(nameFor(p.pick, ''))}</div>`
          : `<div class="pf-ccol__board">${circle(`pick:${pos.key}`, null, 'lg', pos.label).replace('></div>', `>${p.pick_name ? `<span class="pf-cc__txt">${esc(p.pick_name.slice(0, 3))}</span>` : ''}</div>`)}</div>
             <input class="input pf-ccol__free" data-free="${esc(pos.key)}" value="${esc(p.pick_name || '')}" placeholder="${esc(t('compositions.free_ph'))}" maxlength="60" ${ro ? 'disabled' : ''}>`}
          <select class="pf-ccol__player" data-player="${esc(pos.key)}" ${ro ? 'disabled' : ''} aria-label="${esc(t('compositions.player_for', { pos: pos.label }))}">
            <option value="">${esc(t('compositions.player_ph'))}</option>
            ${roster.map(rr => `<option value="${esc(rr.user_id)}"${rr.user_id === p.user_id ? ' selected' : ''}>${esc(rr.tm.ign || rr.display_name)}</option>`).join('')}
          </select>
        </div>`;
      }).join('');

      const bansRow = lib && cfg.bans.length ? `<div class="pf-bansrow">
        <span class="pf-bansrow__title">${esc(t('compositions.bans'))}</span>
        ${cfg.bans.map((b, gi) => {
          const s = isLol ? (b.side === 'us' ? side() : enemy()) : null;
          const cells = Array.from({ length: b.count }, (_, i) => {
            const turn = draftOn() ? draftTurn('ban', letter(s), i + 1) : null;
            const gap = draftOn() && i === 3 ? '<span class="pf-bansrow__gap" aria-hidden="true"></span>' : '';
            return `${gap}<div class="pf-bancell">${circle(`ban:${b.side}:${i}`, getCell(`ban:${b.side}:${i}`), 'ban', `${t(`compositions.bans_${b.side}`)} ${i + 1}`)}
              ${draftOn() ? `<span class="pf-bancell__n">Ban ${i + 1}<small>T${turn}</small></span>` : ''}</div>`;
          }).join('');
          return `${gi ? '<span class="pf-bansrow__sep" aria-hidden="true"></span>' : ''}
            <div class="pf-bansrow__group${s ? ` pf-bansrow__group--${s}` : ''}">
              <span class="pf-bansrow__lbl">${esc(t(`compositions.bans_${b.side}`))}${s ? ` · ${s === 'blue' ? 'Blue' : 'Red'}` : ''}</span>
              <div class="pf-bansrow__cells">${cells}</div></div>`;
        }).join('')}
      </div>` : '';
      return `<div class="pf-cboard" style="--cols:${positions.length}">${cols}</div>${bansRow}${draftOn() ? timelineHtml() : ''}`;
    }

    function timelineHtml() {
      const me = letter(side());
      const counters = { B: { ban: 0, pick: 0 }, R: { ban: 0, pick: 0 } };
      const step = i => {
        const [type, s] = DRAFT_SEQ[i];
        const k = ++counters[s][type];
        const mine = s === me;
        let val = null;
        if (type === 'ban') val = getCell(`ban:${mine ? 'us' : 'them'}:${k - 1}`);
        else if (mine) val = current.slots.find(x => x.order === k)?.pick || null;
        const img = imgFor(val);
        const who = s === 'B' ? 'blue' : 'red';
        return `<div class="pf-tl__step pf-tl__step--${who}${mine ? ' mine' : ''}" title="${esc(`T${i + 1} · ${type === 'ban' ? 'Ban' : 'Pick'} ${k} ${who}${val ? ` : ${nameFor(val)}` : ''}`)}">
          <span class="pf-tl__turn">${i + 1}</span>
          <span class="pf-tl__img${type === 'ban' ? ' ban' : ''}">${img ? `<img src="${esc(img)}" alt="">` : val ? esc(nameFor(val).slice(0, 3)) : (type === 'pick' && !mine ? '?' : '')}</span>
          <span class="pf-tl__lbl">${type === 'ban' ? 'Ban' : 'Pick'} ${k}</span></div>`;
      };
      return `<div class="pf-tl"><div class="pf-tl__head"><strong>${esc(t('compositions.draft_flow'))}</strong> ${help(t('compositions.draft_help'))}
        <span class="faint small">${esc(t('compositions.you'))} <span class="pf-side-tag pf-side-tag--${side()}">${esc(sideLabel(side()))}</span></span></div>
        <div class="pf-tl__phases">${DRAFT_PHASES.map(ph => `<div class="pf-tl__phase"><span class="pf-tl__ph">${esc(t(`compositions.phase.${ph.k}`))}</span>
          <div class="pf-tl__steps">${Array.from({ length: ph.to - ph.from }, (_, j) => step(ph.from + j)).join('')}</div></div>`).join('')}</div></div>`;
    }

    function drawBoard() {
      const box = el.querySelector('#cdBoard'); if (!box) return;
      box.innerHTML = boardHtml();
      const tg = el.querySelector('#cdTarget'); if (tg) tg.textContent = targetLabel();
    }
    function targetLabel() {
      if (!target) return t('compositions.target_none');
      if (target.kind === 'pick') return t('compositions.target_pick', { pos: posLabel(team, target.slot) });
      if (target.kind === 'alt') return t('compositions.target_alt', { pos: posLabel(team, target.slot), n: target.i + 1 });
      return t('compositions.target_ban', { what: t(`compositions.bans_${target.side}`), n: target.i + 1 });
    }

    function drawTabs() {
      const tabs = [...(!ro && lib ? ['picks'] : []), ...cfg.notes];
      el.querySelector('#cdTabs').innerHTML = tabs.map(k => `<button type="button" role="tab" data-t="${k}" class="${k === tab ? 'active' : ''}" aria-selected="${k === tab}">${esc(k === 'picks' ? t('compositions.picks_tab') : noteLabel(k))}${k !== 'picks' && current.notes_tabs?.[k] ? ' <i class="pf-tab-dot"></i>' : ''}</button>`).join('');
      const panel = el.querySelector('#cdPanel');
      if (tab === 'picks') {
        panel.innerHTML = `
          <div class="cal-toolbar">
            <input class="input input--sm" id="cSearch" type="search" placeholder="${esc(t('compositions.search', { what: charWord(g, 1) }))}" value="${esc(search)}" style="max-width:260px">
            ${lib.roles.length > 1 ? `<div class="seg" id="cRoles"><button data-r="all" class="${roleF === 'all' ? 'active' : ''}">${esc(t('compositions.all'))}</button>${lib.roles.map(rr => `<button data-r="${esc(rr.key)}" class="${roleF === rr.key ? 'active' : ''}">${esc(rr.label)}</button>`).join('')}</div>` : ''}
          </div>
          <p class="faint small" id="cdTarget" style="margin:0 0 10px">${esc(targetLabel())}</p>
          <div class="pf-picker__grid" id="cGrid" data-drop="library"></div>`;
        drawPicker();
        panel.querySelector('#cSearch').addEventListener('input', e => { search = e.target.value; drawPicker(); });
        panel.querySelectorAll('#cRoles button').forEach(b => b.addEventListener('click', () => {
          roleF = b.dataset.r; panel.querySelectorAll('#cRoles button').forEach(x => x.classList.toggle('active', x === b)); drawPicker();
        }));
      } else {
        panel.innerHTML = `<textarea class="input" id="cNote" data-rich rows="9" maxlength="12000" ${ro ? 'disabled' : ''} placeholder="${esc(ro ? t('compositions.no_note') : t('compositions.note_ph', { tab: noteLabel(tab) }))}" style="min-height:200px">${esc(current.notes_tabs?.[tab] || '')}</textarea>`;
        panel.querySelector('#cNote').addEventListener('input', e => { current.notes_tabs[tab] = e.target.value; dirty = true; });
      }
      el.querySelectorAll('#cdTabs button').forEach(b => b.addEventListener('click', () => { tab = b.dataset.t; drawTabs(); }));
    }
    const usedSet = () => new Set([...current.slots.filter(x => x.side === group).map(p => p.pick), ...current.bans.map(b => b.pick)].filter(Boolean));
    function drawPicker() {
      const grid = el.querySelector('#cGrid'); if (!grid || !lib) return;
      const used = usedSet();
      const qq = search.trim().toLowerCase();
      // R6 : seuls les opérateurs du côté affiché
      const list = lib.list.filter(c => (!cfg.sides || c.role === group) && (roleF === 'all' || c.roles.includes(roleF)) && (!qq || c.name.toLowerCase().includes(qq)));
      grid.innerHTML = list.length ? list.map(c => `<div class="pf-pick${used.has(c.id) ? ' used' : ''}" data-champ="${esc(c.id)}" data-name="${esc(c.name)}" title="${esc(c.name)}" role="button" tabindex="0">
          ${c.img ? `<img src="${esc(c.img)}" alt="" loading="lazy" draggable="false">` : `<span class="pf-pick__ph" style="--c:${esc(lib.roles.find(x => x.key === c.role)?.color || '#555')}">${esc(c.name.slice(0, 2).toUpperCase())}</span>`}<span>${esc(c.name)}</span></div>`).join('')
        : `<p class="faint small">${esc(t('compositions.no_result'))}</p>`;
    }
    function drawPickerMarks() {
      const used = usedSet();
      el.querySelectorAll('#cGrid .pf-pick').forEach(x => x.classList.toggle('used', used.has(x.dataset.champ)));
      const tg = el.querySelector('#cdTarget'); if (tg) tg.textContent = targetLabel();
    }

    el.innerHTML = `
      <div class="page page--wide">
        <a class="back" href="${base}">${icon('chevronLeft')}${esc(t('compositions.back'))}</a>
        <header class="pf-cd-head">
          <input class="pf-cd-title" id="cdName" maxlength="60" value="${esc(current.name)}" placeholder="${ro ? '' : esc(t('compositions.name_ph'))}" ${ro ? 'disabled' : ''} aria-label="${esc(t('compositions.name'))}">
          <div class="page-head__actions">
            ${current.id ? `<button class="btn btn--ghost" id="cdHistory">${icon('clock')}${esc(t('compositions.versions'))}</button>` : ''}
            ${current.id ? `<button class="btn btn--ghost" id="cdShare">${icon('link')}${esc(t('compositions.share'))}</button>` : ''}
            ${editable && current.id ? `<button class="btn btn--ghost" id="cdDup">${icon('copy')}${esc(t('compositions.duplicate'))}</button><button class="btn btn--ghost btn--danger-ghost" id="cdDel" aria-label="${esc(t('common.delete'))}">${icon('trash')}</button>` : ''}
            ${editable ? `<button class="btn btn--primary" id="cdSave" title="Ctrl S">${esc(t(current.id ? 'common.save' : 'compositions.create'))}</button>` : ''}
          </div>
        </header>
        <div class="pf-cd-meta">
          ${isLol ? `<div class="seg pf-seg--side" id="cdSide" role="radiogroup" aria-label="${esc(t('compositions.side'))}">
              <button type="button" data-side="blue" class="${side() === 'blue' ? 'active' : ''}" ${ro ? 'disabled' : ''}>Blue side</button>
              <button type="button" data-side="red" class="${side() === 'red' ? 'active' : ''}" ${ro ? 'disabled' : ''}>Red side</button></div>
            ${help(t('compositions.side_help'))}
            <label class="switch"><input type="checkbox" id="cdDraft" ${draftOn() ? 'checked' : ''} ${ro ? 'disabled' : ''}><span class="switch__ui"></span><span>${esc(t('compositions.draft_order'))}</span></label>
            ${help(t('compositions.draft_order_help'))}` : ''}
          ${groups[0] ? `<div class="seg" id="cdGroup">${groups.map(sd => `<button type="button" data-g="${sd}" class="${sd === group ? 'active' : ''}">${esc(sideLabel(sd))}</button>`).join('')}</div>` : ''}
          ${maps.length ? `<label class="inline-field"><span>${esc(t('compositions.map'))}</span><select class="input input--sm" id="cdMap" ${ro ? 'disabled' : ''}>
            <option value="">${esc(t('compositions.any_map'))}</option>${maps.map(m => `<option${m.name === current.map ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>` : ''}
          <label class="inline-field"><span>${esc(t('compositions.state'))}</span><select class="input input--sm" id="cdStatus" ${ro ? 'disabled' : ''}>
            ${STATUSES.map(k => `<option value="${k}"${k === current.status ? ' selected' : ''}>${esc(t(`compositions.status.${k}`))}</option>`).join('')}</select></label>
          ${help(t('compositions.status_help'))}
          <span class="spacer"></span>
          <span class="faint small" id="cdUpdated">${current.id ? esc(t('compositions.updated', { when: fmt.dateTime(current.updated_at) })) : esc(t('compositions.unsaved'))}</span>
        </div>
        <section class="panel pf-cd-board">
          <div id="cdBoard"></div>
          ${lib ? `<p class="faint small pf-cd-legend">${esc(t('compositions.legend'))} ${help(ro ? t('compositions.legend_ro') : t('compositions.legend_help'))}</p>` : ''}
        </section>
        <section class="panel" style="margin-top:16px"><div class="panel__body">
          <div class="tabs" id="cdTabs" role="tablist"></div>
          <div id="cdPanel"></div></div>
        </section>
      </div>`;

    drawBoard(); drawTabs();

    el.querySelectorAll('#cdGroup button').forEach(b => b.addEventListener('click', () => {
      group = b.dataset.g; target = ro || !lib ? null : { kind: 'pick', slot: positions[0].key };
      el.querySelectorAll('#cdGroup button').forEach(x => x.classList.toggle('active', x === b));
      drawBoard(); if (tab === 'picks') drawTabs();
    }));
    el.querySelector('#cdShare')?.addEventListener('click', share);
    el.querySelector('#cdHistory')?.addEventListener('click', openHistory);
    if (ro) return;

    const boardEl = el.querySelector('#cdBoard');
    enableDnD(el, (dropId, champ, from) => {
      if (!dropId || dropId === 'library') { if (from) clear(from); return; }
      place(dropId, champ, from);
    });
    boardEl.addEventListener('click', e => {
      const x = e.target.closest('[data-clear]');
      if (x) { e.stopPropagation(); clear(x.closest('[data-drop]').dataset.drop); return; }
      const cell = e.target.closest('.pf-cc[data-drop]');
      if (!cell || !lib) return;
      const [kind, a, b] = cell.dataset.drop.split(':');
      target = kind === 'pick' ? { kind, slot: a } : kind === 'alt' ? { kind, slot: a, i: Number(b) } : { kind, side: a, i: Number(b) };
      boardEl.querySelectorAll('.pf-cc').forEach(c => c.classList.toggle('is-target', c === cell));
      if (tab !== 'picks') { tab = 'picks'; drawTabs(); }
      drawPickerMarks();
    });
    boardEl.addEventListener('keydown', e => {
      const cell = e.target.closest('.pf-cc[data-drop]'); if (!cell) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); cell.click(); }
      if ((e.key === 'Delete' || e.key === 'Backspace') && cell.classList.contains('is-filled')) { e.preventDefault(); clear(cell.dataset.drop); }
    });
    boardEl.addEventListener('contextmenu', e => { const cell = e.target.closest('.pf-cc.is-filled'); if (cell && lib) { e.preventDefault(); clear(cell.dataset.drop); } });
    boardEl.addEventListener('change', e => {
      const x = e.target;
      if (x.dataset.player) { pickOf(x.dataset.player).user_id = x.value || null; dirty = true; }
      if (x.dataset.order) {
        const p = pickOf(x.dataset.order); const n = x.value ? Number(x.value) : null;
        const other = n ? current.slots.find(y => y !== p && y.side === group && y.order === n) : null;
        if (other) other.order = p.order;
        p.order = n; dirty = true; drawBoard();
      }
    });
    boardEl.addEventListener('input', e => {
      const x = e.target; if (!x.dataset.free) return;
      const p = pickOf(x.dataset.free); p.pick_name = x.value; p.pick = null; dirty = true;
      const c = x.closest('.pf-ccol').querySelector('.pf-cc');
      c.innerHTML = x.value ? `<span class="pf-cc__txt">${esc(x.value.slice(0, 3))}</span>` : '';
      c.classList.toggle('is-filled', !!x.value);
    });
    el.querySelector('#cdPanel').addEventListener('click', e => {
      const p = e.target.closest('.pf-pick[data-champ]'); if (!p) return;
      const tg = targetId();
      if (!tg) return toast(t('compositions.target_first'), 'info');
      place(tg, p.dataset.champ, null);
    });
    el.querySelector('#cdPanel').addEventListener('keydown', e => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.pf-pick[data-champ]')) { e.preventDefault(); e.target.click(); }
    });
    el.querySelector('#cdName').addEventListener('input', e => { current.name = e.target.value; dirty = true; });
    el.querySelector('#cdMap')?.addEventListener('change', e => { current.map = e.target.value || null; dirty = true; });
    el.querySelector('#cdStatus').addEventListener('change', e => { current.status = e.target.value; dirty = true; });
    el.querySelectorAll('#cdSide button').forEach(b => b.addEventListener('click', () => {
      current.side = b.dataset.side; dirty = true;
      el.querySelectorAll('#cdSide button').forEach(x => x.classList.toggle('active', x === b)); drawBoard();
    }));
    el.querySelector('#cdDraft')?.addEventListener('change', e => {
      current.notes_tabs._draft = e.target.checked; dirty = true;
      if (e.target.checked && !current.slots.some(p => p.order)) current.slots.forEach((p, i) => { p.order = i < 5 ? i + 1 : null; });
      drawBoard();
    });
    el.querySelector('#cdSave').addEventListener('click', e => busy(e.currentTarget, save));
    el.querySelector('#cdDel')?.addEventListener('click', remove);
    el.querySelector('#cdDup')?.addEventListener('click', duplicate);

    const onKey = e => {
      if (!el.isConnected || !el.querySelector('#cdSave')) { document.removeEventListener('keydown', onKey); return; }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's' && !document.querySelector('.modal')) { e.preventDefault(); el.querySelector('#cdSave')?.click(); }
    };
    document.addEventListener('keydown', onKey);
    const guard = e => { if (dirty && el.isConnected) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', guard);
    window.addEventListener('hashchange', () => { window.removeEventListener('beforeunload', guard); document.removeEventListener('keydown', onKey); }, { once: true });

    const rowOf = () => ({
      name: (current.name || '').trim(), status: current.status, map: maps.length ? current.map : null, side: isLol ? current.side : null,
      slots: current.slots.filter(s => s.user_id || s.pick || s.pick_name || s.alts.some(Boolean) || s.order)
        .map(s => ({ position: s.position, ...(s.side ? { side: s.side } : {}), user_id: s.user_id || null, pick: s.pick || null,
          ...(s.pick_name && !s.pick ? { pick_name: s.pick_name.slice(0, 60) } : {}), ...(s.alts.some(Boolean) ? { alts: s.alts } : {}), ...(s.order ? { order: s.order } : {}) })),
      bans: current.bans.slice().sort((a, b) => a.side.localeCompare(b.side) || a.slot - b.slot),
      notes_tabs: Object.fromEntries(Object.entries(current.notes_tabs).filter(([k, v]) => k === '_draft' ? v : v && String(v).trim())),
    });
    async function save() {
      const row = rowOf();
      if (!row.name) { toast(t('compositions.name_required'), 'error'); el.querySelector('#cdName')?.focus(); return; }
      try {
        if (current.id) {
          const [saved] = await q(sb.from('compositions').update(row).eq('id', current.id).select('updated_at'));
          dirty = false; toast(t('compositions.saved'));
          current.updated_at = saved?.updated_at || new Date().toISOString();
          el.querySelector('#cdUpdated').textContent = t('compositions.updated', { when: fmt.dateTime(current.updated_at) });
        } else {
          const [created] = await q(sb.from('compositions').insert({ ...row, org_id: state.ctx.org.id, team_id: team.id }).select('id'));
          dirty = false; toast(t('compositions.created')); go(`${base}/${created.id}`);
        }
      } catch (err) { toastError(err); }
    }
    async function remove() {
      if (!await confirmDialog({ title: t('common.delete'), text: t('compositions.delete_text', { name: current.name }), confirm: t('common.delete'), danger: true })) return;
      try { await q(sb.from('compositions').delete().eq('id', current.id)); dirty = false; toast(t('common.deleted')); go(base); } catch (err) { toastError(err); }
    }
    async function duplicate() {
      if (dirty && !(await confirmDialog({ title: t('compositions.duplicate'), text: t('compositions.duplicate_text'), confirm: t('compositions.duplicate') }))) return;
      try {
        const row = rowOf();
        const [created] = await q(sb.from('compositions').insert({ ...row, name: `${(row.name || 'Composition').slice(0, 50)} (${t('compositions.copy')})`, status: 'draft', org_id: state.ctx.org.id, team_id: team.id }).select('id'));
        dirty = false; toast(t('compositions.copied')); go(`${base}/${created.id}`);
      } catch (err) { toastError(err); }
    }
  }

  async function share() {
    const url = location.href;
    try { await navigator.clipboard.writeText(url); toast(t('compositions.link_copied')); }
    catch {
      openModal({ title: t('compositions.share'), body: `<input class="input" id="shUrl" value="${esc(url)}" readonly>`, footer: `<button class="btn" data-close>${esc(t('common.close'))}</button>` });
      document.querySelector('#shUrl')?.select();
    }
  }
  async function openHistory() {
    const compId = r.params[0];
    const rows = await q(sb.from('composition_versions').select('id, snapshot, saved_at, saved_by').eq('composition_id', compId).order('saved_at', { ascending: false }).limit(30));
    const m = openModal({
      title: t('compositions.versions'), wide: true,
      body: rows.length ? `<ul class="list">${rows.map(v => `<li><div class="list__main"><div class="list__title">${esc(v.snapshot.name)}</div>
          <div class="list__meta"><span>${esc(t('compositions.replaced', { when: fmt.dateTime(v.saved_at) }))}</span>${v.snapshot.map ? `<span>${esc(v.snapshot.map)}</span>` : ''}</div>
          <div class="pf-comp-card__picks" style="margin-top:6px">${(v.snapshot.slots || []).filter(s => !s.side || s.side === groups[0]).map(s => imgFor(s.pick) ? `<img src="${esc(imgFor(s.pick))}" alt="" title="${esc(nameFor(s.pick))}">` : `<span class="pf-comp-card__empty">${esc((nameFor(s.pick, s.pick_name || '')).slice(0, 2))}</span>`).join('')}</div></div>
          ${editable ? `<button class="btn btn--sm" data-restore="${v.id}">${esc(t('compositions.load'))}</button>` : ''}</li>`).join('')}</ul>`
        : emptyState(t('compositions.no_versions'), t('compositions.no_versions_text')),
      footer: `<button class="btn btn--ghost" data-close>${esc(t('common.close'))}</button>`,
    });
    m.querySelectorAll('[data-restore]').forEach(b => b.addEventListener('click', async () => {
      const v = rows.find(x => String(x.id) === b.dataset.restore);
      if (!await confirmDialog({ title: t('compositions.load'), text: t('compositions.restore_text'), confirm: t('compositions.load') })) return;
      try { await q(sb.from('compositions').update(v.snapshot).eq('id', compId)); closeModal(); toast(t('compositions.restored')); render(el, r); }
      catch (err) { toastError(err); }
    }));
  }
}
