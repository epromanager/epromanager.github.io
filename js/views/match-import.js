// Import d'une partie (replay / JSON / tableau) et fiche de match avec tableau de scores.
import { sb, q, rpc } from '../core/api.js';
import { t, fmt } from '../core/i18n.js';
import { state, directory } from '../core/store.js';
import { esc, icon, openModal, closeModal, busy, toast, toastError, toLocalInput, fromLocalInput, errorMessage } from '../core/ui.js';
import { characters, charTile, accountOf, isBattleRoyale, matchSides, sideLabel } from '../core/game.js';
import { parseMatch, matchDetails, ImportError, IMPORT_HELP, IMPORT_LINKS } from '../core/importers.js';
import { rosterOf } from './roster.js';
import { richView } from '../core/rich.js';
import { lolCustomGuide, guideSeen } from './import-guide.js';

const KINDS = ['scrim', 'official', 'tournament', 'training'];
const FETCHABLE = new Set(['league-of-legends', 'valorant']);
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9#]/g, '');

/** Libellé d'une colonne de statistique (clé traduite si connue, sinon la clé telle quelle). */
export const statLabel = k => { const v = t(`import.stat.${k}`); return v === `import.stat.${k}` ? k : v; };
/** Colonnes à afficher : celles du jeu, sinon celles présentes dans les données (tableau importé). */
export const colsFor = (game, rows) => STAT_COLS[game.slug] || [...new Set(rows.flatMap(r => Object.keys(r.stats || r.avg || {})))].filter(k => k !== 'role').slice(0, 5);
/** Colonnes de statistiques affichées selon le jeu. */
export const STAT_COLS = {
  'league-of-legends': ['cs', 'gold', 'dmg', 'vision', 'pinks'],
  valorant: ['acs', 'adr', 'hs'],
  'counter-strike-2': ['adr', 'hs', 'kd'],
  'rainbow-six-siege': ['hs'],
  'rocket-league': ['score', 'saves', 'shots'],
};

/** Retrouve le joueur de l'équipe correspondant à une ligne importée (compte de jeu, pseudo, nom). */
function matchRoster(team, row) {
  const g = team.game;
  const acc = norm(row.account), nm = norm(row.name);
  return rosterOf(team).find(p => {
    const a = accountOf(p, g);
    const ids = [a?.id, a?.id?.split('#')[0], p.tm.ign, p.display_name].filter(Boolean).map(norm);
    return ids.includes(acc) || ids.includes(nm);
  }) || null;
}

export async function importMatch(team, comps, onDone, opts = {}) {
  const g = team.game;
  // Première fois sur LoL : guide des parties personnalisées (Needlework), comme sur Lolineup
  if (g.slug === 'league-of-legends' && !guideSeen()) return lolCustomGuide(() => importMatch(team, comps, onDone, opts));
  await directory();
  const lib = g.has_characters ? await characters(g).catch(() => null) : null;
  const formats = IMPORT_HELP[g.slug] || ['table'];
  let parsed = null;

  const m = openModal({
    title: t('import.title'), wide: true,
    body: `<div id="impBody">
      ${g.slug === 'league-of-legends' ? `<p class="callout">${icon('bulb')}<span>${esc(t('guide.lol.callout'))} <button type="button" class="link" id="impGuide">${esc(t('guide.lol.open'))}</button></span></p>` : ''}
      ${FETCHABLE.has(g.slug) ? `<section class="imp-fetch">
        <label class="field"><span>${esc(t(`import.fetch.label_${g.slug === 'valorant' ? 'valo' : 'lol'}`))}</span>
          <span class="row"><input class="input" id="impId" maxlength="64" placeholder="${esc(g.slug === 'valorant' ? 'a1b2c3d4-…' : 'EUW1_7012345678')}" autocomplete="off">
          <button type="button" class="btn" id="impFetch">${esc(t('import.fetch.get'))}</button>
          <button type="button" class="btn btn--ghost" id="impRecent">${icon('clock')}${esc(t('import.fetch.recent'))}</button></span></label>
        <div id="impList"></div>
        <p class="faint small imp-or">${esc(t('import.fetch.or'))}</p>
      </section>` : ''}
      <div class="drop" id="impDrop" tabindex="0" role="button" aria-label="${esc(t('import.choose'))}">
        ${icon('upload')}<strong>${esc(t('import.drop'))}</strong><span class="faint small">${esc(t('import.drop_help'))}</span>
        <input type="file" id="impFile" accept=".json,.rofl,.csv,.txt,application/json,text/csv" hidden>
      </div>
      <details class="imp-formats"><summary>${esc(t('import.formats', { game: g.name }))}</summary>
        <ul>${formats.map(f => `<li><strong>${esc(t(`import.src.${f}`))}</strong> — ${esc(t(`import.how.${f}`))}${IMPORT_LINKS[f] ? ` <a class="link" href="${esc(IMPORT_LINKS[f])}" target="_blank" rel="noopener noreferrer">${icon('external')}</a>` : ''}</li>`).join('')}</ul>
      </details>
      <label class="field" style="margin-top:12px"><span>${esc(t('import.paste'))}</span>
        <textarea id="impText" rows="5" placeholder="${esc(t('import.paste_ph'))}"></textarea></label>
      <div class="row"><span class="spacer"></span><button class="btn" id="impRead">${esc(t('import.read'))}</button></div>
    </div>`,
    footer: `<button class="btn btn--ghost" data-close>${esc(t('common.cancel'))}</button><button class="btn btn--primary" data-ok disabled>${esc(t('import.save'))}</button>`,
  });
  const body = m.querySelector('#impBody');
  const fileIn = m.querySelector('#impFile');
  const drop = m.querySelector('#impDrop');
  const read = async input => {
    try {
      parsed = await parseMatch(input, { game: g, lib });
      if (!parsed.teams?.length || !parsed.teams.some(x => x.players.length)) throw new ImportError('empty');
      review();
    } catch (err) {
      const code = err instanceof ImportError ? err.message.split(':')[0] : 'unknown';
      toast(t(`import.err.${code}`, { game: g.name }) || errorMessage(err), 'error');
    }
  };
  drop.addEventListener('click', () => fileIn.click());
  drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileIn.click(); } });
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('is-over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
  drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('is-over'); if (e.dataTransfer.files[0]) read(e.dataTransfer.files[0]); });
  fileIn.addEventListener('change', () => { if (fileIn.files[0]) read(fileIn.files[0]); });
  m.querySelector('#impRead').addEventListener('click', () => read(m.querySelector('#impText').value));
  m.querySelector('#impGuide')?.addEventListener('click', () => { closeModal(); lolCustomGuide(() => importMatch(team, comps, onDone, opts)); });
  // Import par identifiant de partie (API Riot / HenrikDev, côté serveur)
  const fetchErr = code => toast(t(`import.fetch.err.${code}`) === `import.fetch.err.${code}` ? t('import.fetch.err.api_error') : t(`import.fetch.err.${code}`), 'error');
  const call = async payload => {
    const { data, error } = await sb.functions.invoke('match-fetch', { body: { team_id: team.id, ...payload } });
    if (error) { let code = 'api_error'; try { code = (await error.context?.json())?.error || code; } catch { /* ignore */ } throw new Error(code); }
    return data;
  };
  const getOne = async (id, btn) => busy(btn, async () => {
    try { const d = await call({ match_id: id }); await read(JSON.stringify(d.match)); } catch (err) { fetchErr(err.message); }
  });
  m.querySelector('#impFetch')?.addEventListener('click', e => { const id = m.querySelector('#impId').value.trim(); if (id) getOne(id, e.currentTarget); });
  m.querySelector('#impRecent')?.addEventListener('click', e => busy(e.currentTarget, async () => {
    try {
      const d = await call({ recent: true });
      const box = m.querySelector('#impList');
      box.innerHTML = d.matches?.length ? `<ul class="list list--click imp-recent">${d.matches.map(x => `<li data-mid="${esc(x.id)}"><div class="list__main">
          <div class="list__title">${esc(x.custom ? t('import.fetch.custom') : (x.mode || ''))}${x.map ? ` · ${esc(x.map)}` : ''}</div>
          <div class="list__meta"><span>${esc(fmt.dateTime(x.played_at))}</span><span>${esc(Math.round((x.duration || 0) / 60))} min</span></div></div>
          <button type="button" class="btn btn--sm">${esc(t('import.fetch.pick'))}</button></li>`).join('')}</ul>` : `<p class="faint small">${esc(t('import.fetch.none'))}</p>`;
      box.querySelectorAll('[data-mid]').forEach(li => li.querySelector('button').addEventListener('click', ev => getOne(li.dataset.mid, ev.currentTarget)));
    } catch (err) { fetchErr(err.message); }
  }));

  function review() {
    const roster = rosterOf(team);
    // Notre équipe = celle qui contient le plus de joueurs reconnus
    const scoreOf = tm => tm.players.filter(p => matchRoster(team, p)).length;
    let ours = parsed.teams.reduce((best, tm, i) => (scoreOf(tm) > scoreOf(parsed.teams[best]) ? i : best), 0);
    const cols = colsFor(g, parsed.teams.flatMap(x => x.players));
    const br = isBattleRoyale(g);
    const draw = () => {
      const us = parsed.teams[ours];
      const them = parsed.teams.filter((_, i) => i !== ours);
      const opp = them.map(x => x.label).filter(x => x && !/^(blue|red|orange|t\d|\d+)( side)?$/i.test(x)).join(' / ');
      body.innerHTML = `
        <div class="imp-head">
          <span class="chip">${esc(t(`import.src.${parsed.source}`))}</span>
          ${parsed.map ? `<span class="chip">${esc(parsed.map)}</span>` : ''}
          ${parsed.duration ? `<span class="chip">${esc(fmt.duration ? fmt.duration(parsed.duration) : `${Math.round(parsed.duration / 60)} min`)}</span>` : ''}
          ${parsed.rounds ? `<span class="chip">${esc(t('import.rounds', { n: parsed.rounds }))}</span>` : ''}
        </div>
        <form class="form" id="impForm" novalidate>
          <div class="form__row">
            <label class="field"><span>${esc(t('import.our_team'))}</span><select id="impOurs">${parsed.teams.map((x, i) => `<option value="${i}"${i === ours ? ' selected' : ''}>${esc(x.label)} — ${esc(x.players.map(p => p.name).slice(0, 5).join(', '))}</option>`).join('')}</select></label>
            <label class="field"><span>${esc(t(br ? 'matches.lobby' : 'matches.opponent'))}</span><input name="opponent" required maxlength="60" value="${esc(opp || opts.opponent || '')}"></label>
          </div>
          <div class="form__row form__row--3">
            <label class="field"><span>${esc(t('matches.kind_label'))}</span><select name="kind">${KINDS.map(k => `<option value="${k}"${(opts.kind || 'scrim') === k ? ' selected' : ''}>${esc(t(`matches.kind.${k}`))}</option>`).join('')}</select></label>
            <label class="field"><span>${esc(t('matches.date'))}</span><input type="datetime-local" name="played_at" required value="${toLocalInput(parsed.played_at || opts.played_at || new Date())}"></label>
            <label class="field"><span>${esc(t('matches.composition'))}</span><select name="composition_id"><option value="">—</option>${comps.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select></label>
          </div>
          <div class="form__row form__row--3">
            ${br ? `<label class="field"><span>${esc(t('matches.placement'))}</span><input type="number" name="placement" min="1" max="100"></label>`
              : `<label class="field"><span>${esc(t('matches.score_us'))}</span><input type="number" name="score_us" min="0" max="999" value="${us.score ?? (us.won === true ? 1 : us.won === false ? 0 : '')}"></label>
                 <label class="field"><span>${esc(t('matches.score_them'))}</span><input type="number" name="score_them" min="0" max="999" value="${them[0]?.score ?? (us.won === false ? 1 : us.won === true ? 0 : '')}"></label>`}
            ${g.maps.length ? `<label class="field"><span>${esc(t('compositions.map'))}</span><select name="map"><option value="">—</option>${[...new Set([...(parsed.map ? [parsed.map] : []), ...g.maps])].map(x => `<option${(parsed.map || '').toLowerCase() === x.toLowerCase() ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></label>` : ''}
          </div>
          ${matchSides(g).length ? `<label class="field"><span>${esc(t('matches.side'))}</span><select name="side"><option value="">—</option>${matchSides(g).map(x => `<option value="${x}"${us.key === x ? ' selected' : ''}>${esc(sideLabel(x))}</option>`).join('')}</select></label>` : ''}
          ${us.won === null && !br ? `<p class="faint small">${esc(t('import.no_result'))}</p>` : us.won != null ? `<p class="small"><span class="result result--${us.won ? 'w' : 'l'}">${esc(t(us.won ? 'import.won' : 'import.lost'))}</span></p>` : ''}
        </form>
        <h3 class="section-title">${esc(t('import.players_us'))}</h3>
        ${board(us, true)}
        ${them.map(x => `<h3 class="section-title">${esc(x.label)}</h3>${board(x, false)}`).join('')}`;
      body.querySelector('#impOurs').addEventListener('change', e => { ours = Number(e.target.value); draw(); });
      m.querySelector('[data-ok]').disabled = false;
    };
    const board = (tm, mine) => `<div class="table-wrap"><table class="table scoreboard"><thead><tr>
        ${mine ? `<th>${esc(t('import.member'))}</th>` : ''}<th>${esc(t('matches.player'))}</th>${g.has_characters ? `<th>${esc(t('import.character'))}</th>` : ''}
        <th class="num">K</th><th class="num">D</th><th class="num">A</th>${cols.map(c => `<th class="num">${esc(statLabel(c))}</th>`).join('')}</tr></thead>
      <tbody>${tm.players.map((p, i) => {
        const auto = mine ? matchRoster(team, p) : null;
        const c = lib && p.character ? lib.list.find(x => norm(x.name) === norm(p.character) || x.id === p.character) : null;
        return `<tr>${mine ? `<td><select class="input input--sm" data-link="${i}"><option value="">${esc(t('import.not_member'))}</option>${rosterOf(team).map(r => `<option value="${esc(r.user_id)}"${auto?.user_id === r.user_id ? ' selected' : ''}>${esc(r.tm.ign || r.display_name)}</option>`).join('')}</select></td>` : ''}
          <td><strong>${esc(p.name)}</strong></td>
          ${g.has_characters ? `<td><span class="row" style="gap:6px">${c ? charTile(c, lib.roles, { size: 24 }) : ''}${esc(c?.name || p.character || '—')}</span></td>` : ''}
          <td class="num">${p.k ?? '—'}</td><td class="num">${p.d ?? '—'}</td><td class="num">${p.a ?? '—'}</td>
          ${cols.map(k => `<td class="num">${p.stats?.[k] ?? '—'}</td>`).join('')}</tr>`;
      }).join('')}</tbody></table></div>`;
    draw();
  }

  m.querySelector('[data-ok]').addEventListener('click', e => {
    const form = m.querySelector('#impForm'); if (!form || !form.reportValidity()) return;
    const v = Object.fromEntries(new FormData(form));
    const ours = Number(m.querySelector('#impOurs').value);
    const links = [...m.querySelectorAll('[data-link]')].map(s => s.value || null);
    const players = parsed.teams.flatMap((tm, ti) => tm.players.map((p, i) => ({
      side: ti === ours ? 'us' : 'them', user_id: ti === ours ? links[i] : null, name: p.name, character: p.character, k: p.k, d: p.d, a: p.a, stats: p.stats || {},
    })));
    const n = x => (x === '' || x == null ? null : Number(x));
    const match = {
      opponent: v.opponent, kind: v.kind, played_at: fromLocalInput(v.played_at), composition_id: v.composition_id || null, map: v.map || parsed.map || null,
      side: v.side || null, score_us: n(v.score_us), score_them: n(v.score_them), placement: n(v.placement),
      source: parsed.source, ext_id: parsed.ext_id, duration: parsed.duration,
      details: matchDetails(parsed, ours),
      ...(opts.event_id ? { event_id: opts.event_id } : {}),
    };
    busy(e.currentTarget, async () => {
      try {
        await rpc('import_match', { p_team: team.id, p_match: match, p_players: players });
        closeModal(); toast(t('import.saved')); onDone();
      } catch (err) {
        if (/already_imported/.test(err.message || '')) toast(t('import.err.already'), 'error'); else toastError(err);
      }
    });
  });
}

/** Fiche d'un match : résumé + tableau de scores importé. */
export async function matchDetail(team, mt, { onEdit } = {}) {
  const g = team.game;
  const [rows, lib] = await Promise.all([
    q(sb.from('match_players').select('*').eq('match_id', mt.id).order('sort')),
    g.has_characters ? characters(g).catch(() => null) : null,
  ]);
  await directory();
  const cols = colsFor(g, rows);
  const side = s => rows.filter(r => r.side === s);
  const table = list => `<div class="table-wrap"><table class="table scoreboard"><thead><tr><th>${esc(t('matches.player'))}</th>${g.has_characters ? `<th>${esc(t('import.character'))}</th>` : ''}
      <th class="num">K</th><th class="num">D</th><th class="num">A</th>${cols.map(c => `<th class="num">${esc(statLabel(c))}</th>`).join('')}</tr></thead>
    <tbody>${list.map(p => {
      const c = lib && p.character ? lib.list.find(x => norm(x.name) === norm(p.character)) : null;
      return `<tr${p.user_id ? ' class="is-member"' : ''}><td><strong>${esc(p.name)}</strong></td>
        ${g.has_characters ? `<td><span class="row" style="gap:6px">${c ? charTile(c, lib.roles, { size: 24 }) : ''}${esc(c?.name || p.character || '—')}</span></td>` : ''}
        <td class="num">${p.kills ?? '—'}</td><td class="num">${p.deaths ?? '—'}</td><td class="num">${p.assists ?? '—'}</td>
        ${cols.map(k => `<td class="num">${p.stats?.[k] ?? '—'}</td>`).join('')}</tr>`;
    }).join('')}</tbody></table></div>`;
  const res = mt.score_us != null && mt.score_them != null ? (mt.score_us > mt.score_them ? 'w' : mt.score_us < mt.score_them ? 'l' : 'd') : null;
  const m = openModal({
    title: t('team.vs', { opponent: mt.opponent }), wide: true,
    body: `<div class="imp-head">
        ${res ? `<span class="result result--${res}">${mt.score_us}:${mt.score_them}</span>` : ''}
        <span class="chip">${esc(t(`matches.kind.${mt.kind}`))}</span>${mt.map ? `<span class="chip">${esc(mt.map)}</span>` : ''}
        ${mt.duration ? `<span class="chip">${Math.round(mt.duration / 60)} min</span>` : ''}
        <span class="chip">${esc(fmt.dateTime(mt.played_at))}</span>
        ${mt.source && mt.source !== 'manual' ? `<span class="chip">${esc(t(`import.src.${mt.source}`))}</span>` : ''}
      </div>
      ${rows.length ? `<h3 class="section-title">${esc(state.ctx.org.name)} · ${esc(team.name)}</h3>${table(side('us'))}
        <h3 class="section-title">${esc(mt.opponent)}</h3>${table(side('them'))}` : `<p class="faint">${esc(t('import.no_board'))}</p>`}
      ${mt.notes ? richView(mt.notes, 'small') : ''}`,
    footer: `${onEdit ? `<button class="btn" data-edit>${icon('edit')}${esc(t('common.edit'))}</button>` : ''}<span class="spacer"></span><button class="btn btn--ghost" data-close>${esc(t('common.close'))}</button>`,
  });
  m.querySelector('[data-edit]')?.addEventListener('click', () => { closeModal(); onEdit(); });
}
