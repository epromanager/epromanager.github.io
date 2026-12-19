// Matchs & statistiques de l'équipe : historique, résultats par map / composition / côté / type,
// assiduité. Battle royale (Apex) : placement et éliminations au lieu d'un score.
import { sb, q, rpc } from '../core/api.js';
import { t, fmt } from '../core/i18n.js';
import { state, teamById, can, directory, person, feature, categories } from '../core/store.js';
import { esc, icon, avatar, safeUrl, openModal, closeModal, confirmDialog, busy, formData, toast, toastError, loading, emptyState, lockBadge, toLocalInput, fromLocalInput } from '../core/ui.js';
import { matchSides, isBattleRoyale, sideLabel, characters, charTile } from '../core/game.js';
import { importMatch, matchDetail, colsFor, statLabel } from './match-import.js';
import { lolAnalysis } from './lol-analysis.js';

const KINDS = ['scrim', 'official', 'tournament', 'training'];
export const resultOf = mt => (mt.score_us == null || mt.score_them == null ? null : mt.score_us > mt.score_them ? 'w' : mt.score_us < mt.score_them ? 'l' : 'd');

export function matchRow(team, mt) {
  const br = isBattleRoyale(team.game);
  const res = br ? (mt.placement === 1 ? 'w' : null) : resultOf(mt);
  const score = br ? (mt.placement ? `#${mt.placement}` : '–') : `${mt.score_us ?? '–'}:${mt.score_them ?? '–'}`;
  return `<li data-id="${esc(mt.id)}"><span class="result ${res ? `result--${res}` : ''}">${esc(score)}</span>
    <div class="list__main"><div class="list__title">${esc(br ? (mt.competition || mt.opponent) : t('team.vs', { opponent: mt.opponent }))}</div>
      <div class="list__meta"><span>${esc(t(`matches.kind.${mt.kind}`))}</span>${mt.map ? `<span>${esc(mt.map)}</span>` : ''}
        ${mt.side ? `<span>${esc(sideLabel(mt.side))}</span>` : ''}${br && mt.kills != null ? `<span>${esc(t('matches.kills_n', { n: mt.kills }))}</span>` : ''}
        <span>${esc(fmt.date(mt.played_at))}</span></div></div>
    ${safeUrl(mt.vod_url) ? `<a class="icon-btn" href="${esc(safeUrl(mt.vod_url))}" target="_blank" rel="noopener noreferrer" aria-label="VOD">${icon('video')}</a>` : ''}</li>`;
}

export async function render(el, r) {
  const team = teamById(r.teamId);
  const g = team.game;
  const br = isBattleRoyale(g);
  const sides = matchSides(g);
  let days = Number(sessionStorage.getItem('etm_stats_days') || 90);
  el.innerHTML = `<div class="page">${loading()}</div>`;
  await directory();

  async function draw() {
    const since = days ? new Date(Date.now() - days * 864e5) : null;
    let mq = sb.from('matches').select('*').eq('team_id', team.id).order('played_at', { ascending: false }).limit(300);
    if (since) mq = mq.gte('played_at', since.toISOString());
    const [list, stats, comps, pstats, lib, rel, lol] = await Promise.all([
      q(mq),
      rpc('team_stats', { p_team: team.id, ...(since ? { p_since: since.toISOString() } : { p_since: '2000-01-01T00:00:00Z' }) }),
      q(sb.from('compositions').select('id, name').eq('team_id', team.id)),
      rpc('player_match_stats', { p_team: team.id, p_since: since ? since.toISOString() : '2000-01-01T00:00:00Z' }).catch(() => []),
      g.has_characters ? characters(g).catch(() => null) : null,
      rpc('team_reliability', { p_team: team.id, p_days: days || 365 }).catch(() => []),
      g.slug === 'league-of-legends' ? rpc('team_lol_analysis', { p_team: team.id, p_since: since ? since.toISOString() : '2000-01-01T00:00:00Z' }).catch(() => null) : null,
    ]);
    const cols = colsFor(g, pstats || []);
    const pRows = (pstats || []).map(x => ({ ...x, who: person(x.user_id) })).filter(x => x.who);
    const charIcon = name => { const c = lib?.list.find(x => x.name.toLowerCase() === String(name).toLowerCase()); return c ? charTile(c, lib.roles, { size: 26 }) : `<span class="chip">${esc(name)}</span>`; };
    const manage = can('matches.manage', team.id);
    const adv = feature('advanced_stats');
    const scored = list.filter(x => resultOf(x));
    const wins = scored.filter(x => resultOf(x) === 'w').length, losses = scored.filter(x => resultOf(x) === 'l').length;
    const group = (key, label = k => k) => {
      const m = new Map();
      for (const x of (br ? list : scored)) {
        const k = key(x); if (!k) continue;
        if (!m.has(k)) m.set(k, { label: label(k), total: 0, wins: 0, place: 0, kills: 0 });
        const o = m.get(k); o.total++;
        if (br) { o.place += x.placement || 0; o.kills += x.kills || 0; if (x.placement === 1) o.wins++; } else if (resultOf(x) === 'w') o.wins++;
      }
      return [...m.values()].sort((a, b) => b.total - a.total);
    };
    const wr = o => br
      ? `<div class="wr"><span class="num" style="width:68px">${o.total ? `#${(o.place / o.total).toFixed(1)}` : '—'}</span><span class="faint small num">${esc(t('matches.avg_kills', { n: o.total ? (o.kills / o.total).toFixed(1) : '0' }))} · ${o.total}</span></div>`
      : `<div class="wr"><span class="num" style="width:44px">${o.total ? fmt.percent(o.wins / o.total) : '—'}</span><span class="wr__bar"><i style="width:${o.total ? Math.round(o.wins / o.total * 100) : 0}%"></i></span><span class="faint small num">${o.wins}/${o.total}</span></div>`;
    const block = (title, rows, locked = false) => `<section class="panel"><div class="panel__head"><h2>${esc(title)}</h2>${locked ? lockBadge() : ''}</div>
      <div class="panel__body stack" style="gap:10px">${locked ? `<p class="faint">${esc(t('plans.locked'))}</p>`
        : rows.map(o => `<div><div class="small">${esc(o.label)}</div>${wr(o)}</div>`).join('') || `<p class="faint">${esc(t('matches.no_data'))}</p>`}</div></section>`;
    const relRows = (rel || []).map(a => ({ ...a, who: person(a.user_id) })).filter(a => a.who && a.invited)
      .sort((a, b) => ((b.present + b.late) / (b.checked || 1)) - ((a.present + a.late) / (a.checked || 1)) || b.invited - a.invited);
    const avgPlace = br && list.filter(x => x.placement).length ? (list.reduce((s, x) => s + (x.placement || 0), 0) / list.filter(x => x.placement).length).toFixed(1) : null;

    el.innerHTML = `
      <div class="page">
        <div class="page-head"><div><h1>${esc(t('nav.team.stats'))}</h1><p>${esc(t('matches.subtitle'))}</p></div>
          <div class="page-head__actions">
            <div class="seg">${[30, 90, 0].map(d => `<button data-days="${d}" class="${days === d ? 'active' : ''}">${esc(d ? t('matches.last_days', { n: d }) : t('matches.all_time'))}</button>`).join('')}</div>
            ${manage ? `<button class="btn" id="impM">${icon('upload')}${esc(t('import.button'))}</button><button class="btn btn--primary" id="newM">${icon('plus')}${esc(t('matches.new'))}</button>` : ''}</div></div>
        <div class="big-stats">${br ? `
          <div><b>${list.length}</b><span>${esc(t('matches.games'))}</span></div>
          <div><b>${avgPlace ? `#${avgPlace}` : '—'}</b><span>${esc(t('matches.avg_place'))}</span></div>
          <div><b class="result--w">${list.filter(x => x.placement === 1).length}</b><span>${esc(t('matches.br_wins'))}</span></div>
          <div><b>${list.length ? (list.reduce((s, x) => s + (x.kills || 0), 0) / list.length).toFixed(1) : '—'}</b><span>${esc(t('matches.kills_avg'))}</span></div>` : `
          <div><b>${scored.length}</b><span>${esc(t('matches.played'))}</span></div>
          <div><b class="result--w">${wins}</b><span>${esc(t('team.stats.wins'))}</span></div>
          <div><b class="result--l">${losses}</b><span>${esc(t('team.stats.losses'))}</span></div>
          <div><b>${scored.length ? fmt.percent(wins / scored.length) : '—'}</b><span>${esc(t('team.stats.winrate'))}</span></div>`}
        </div>
        ${g.slug === 'league-of-legends' ? lolAnalysis(lol) : ''}
        ${pRows.length ? `<section class="panel" style="margin-bottom:16px"><div class="panel__head"><h2>${esc(t('import.player_stats'))}</h2><span class="faint small">${esc(t('import.player_stats_help'))}</span></div>
          <div class="table-wrap"><table class="table"><thead><tr><th>${esc(t('matches.player'))}</th><th class="num">${esc(t('matches.games'))}</th><th class="num">${esc(t('team.stats.winrate'))}</th>
            <th class="num">K / D / A</th><th class="num">KDA</th>${cols.map(c => `<th class="num">${esc(statLabel(c))}</th>`).join('')}${g.has_characters ? `<th>${esc(t('import.most_played'))}</th>` : ''}</tr></thead>
          <tbody>${pRows.map(x => `<tr><td><div class="person">${avatar(x.who, 24)}<div class="person__txt"><strong>${esc(x.who.display_name)}</strong></div></div></td>
            <td class="num">${x.games}</td><td class="num">${fmt.percent(x.wins / x.games)}</td>
            <td class="num">${x.k ?? '—'} / ${x.d ?? '—'} / ${x.a ?? '—'}</td><td class="num"><strong>${x.kda ?? '—'}</strong></td>
            ${cols.map(c => `<td class="num">${x.avg?.[c] ?? '—'}</td>`).join('')}
            ${g.has_characters ? `<td><span class="row" style="gap:4px">${(x.chars || []).slice(0, 4).map(c => `<span title="${esc(`${c.name} · ${c.n} · ${c.w}V`)}">${charIcon(c.name)}</span>`).join('')}</span></td>` : ''}</tr>`).join('')}</tbody></table></div></section>` : ''}
        <div class="grid grid--main">
          <section class="panel"><div class="panel__head"><h2>${esc(t('matches.history'))}</h2><span class="faint small">${list.length}</span></div>
            ${list.length ? `<ul class="list list--click" id="mList">${list.map(x => matchRow(team, x)).join('')}</ul>`
              : emptyState(t('team.no_matches'), t('matches.empty_text'), manage ? `<button class="btn" id="newM2">${icon('plus')}${esc(t('matches.new'))}</button>` : '')}</section>
          <div class="stack">
            ${g.maps.length ? block(t('matches.by_map'), group(x => x.map), !adv) : ''}
            ${sides.length ? block(t('matches.by_side'), group(x => x.side, sideLabel), !adv) : ''}
            ${block(t('matches.by_comp'), group(x => x.composition_id, id => comps.find(c => c.id === id)?.name || '—'), !adv)}
            ${block(t('matches.by_kind'), group(x => x.kind, k => t(`matches.kind.${k}`)))}
            <section class="panel"><div class="panel__head"><h2>${esc(t('matches.attendance'))}</h2><span class="faint small">${esc(t('reliability.period', { n: days || 365 }))}</span></div>
              ${relRows.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>${esc(t('matches.player'))}</th>
                <th class="num" title="${esc(t('reliability.answered_help'))}">${esc(t('matches.answered'))}</th><th class="num">${esc(t('matches.present'))}</th>
                <th class="num">${esc(t('reliability.late'))}</th><th class="num">${esc(t('reliability.absent'))}</th></tr></thead>
                <tbody>${relRows.map(a => `<tr><td><div class="person">${avatar(a.who, 24)}<div class="person__txt"><strong>${esc(a.who.display_name)}</strong></div></div></td>
                  <td class="num">${a.invited ? fmt.percent(a.answered / a.invited) : '—'}</td>
                  <td class="num"><strong class="${a.checked && (a.present + a.late) / a.checked < .75 ? 'text-warn' : ''}">${a.checked ? fmt.percent((a.present + a.late) / a.checked) : '—'}</strong></td>
                  <td class="num">${a.late || '—'}</td><td class="num">${a.absent ? `<span class="text-bad">${a.absent}</span>` : '—'}</td></tr>`).join('')}</tbody></table></div>`
              : `<div class="panel__body"><p class="faint">${esc(t('matches.attendance_empty'))}</p></div>`}</section>
          </div>
        </div>
      </div>`;
    el.querySelectorAll('[data-days]').forEach(b => b.addEventListener('click', () => { days = Number(b.dataset.days); sessionStorage.setItem('etm_stats_days', days); draw(); }));
    const open = mt => matchForm(team, mt, comps.filter(c => c.id === mt?.composition_id || true), draw);
    el.querySelector('#newM')?.addEventListener('click', () => open(null));
    el.querySelector('#newM2')?.addEventListener('click', () => open(null));
    el.querySelector('#impM')?.addEventListener('click', () => importMatch(team, comps, draw));
    // Arrivée depuis la notification « rentrez le résultat » : formulaire prérempli avec le scrim
    const evId = r.query?.get('result');
    if (evId && manage && !resultOpened) {
      resultOpened = true;
      history.replaceState(null, '', location.hash.split('?')[0]);
      openResultFor(evId).catch(toastError);
    }
    el.querySelectorAll('#mList > li').forEach(li => li.addEventListener('click', e => {
      if (e.target.closest('a')) return;
      const mt = list.find(x => x.id === li.dataset.id);
      if (mt.source && mt.source !== 'manual') matchDetail(team, mt, { onEdit: manage ? () => open(mt) : null });
      else if (manage) open(mt); else matchDetail(team, mt);
    }));
  }
  let resultOpened = false;
  async function openResultFor(evId) {
    const [ev] = await q(sb.from('events').select('id, title, starts_at, ends_at, category_id').eq('id', evId).limit(1));
    if (!ev) return;
    const cats = ev.category_id ? await categories() : [];
    const [already] = await q(sb.from('matches').select('id').eq('team_id', team.id).eq('event_id', ev.id).limit(1));
    if (already) return toast(t('matches.result_done'));
    const comps = await q(sb.from('compositions').select('id, name').eq('team_id', team.id));
    const cat = cats.find(c => c.id === ev.category_id)?.name || '';
    const kind = /match|official|officiel/i.test(cat) ? 'official' : /tournoi|tournament/i.test(cat) ? 'tournament' : 'scrim';
    const opp = (ev.title.match(/(?:\bvs\.?|\bcontre|\bversus|\bagainst)\s+(.+)$/i)?.[1] || ev.title).trim().slice(0, 60);
    matchForm(team, null, comps, draw, { event_id: ev.id, opponent: opp, played_at: ev.starts_at, kind, title: ev.title });
  }
  await draw();
}

function matchForm(team, mt, comps, onDone, prefill = null) {
  const g = team.game, br = isBattleRoyale(g), sides = matchSides(g);
  const m = openModal({
    title: mt ? (br ? (mt.competition || mt.opponent) : t('team.vs', { opponent: mt.opponent })) : prefill ? t('matches.result_title') : t('matches.new'), wide: true,
    body: `<form class="form" id="mtForm" novalidate>
      ${prefill ? `<p class="callout">${icon('trophy')}<span>${esc(t('matches.result_for', { title: prefill.title }))}</span></p>` : ''}
      <div class="form__row">
        <label class="field"><span>${esc(t(br ? 'matches.lobby' : 'matches.opponent'))}</span><input name="opponent" required maxlength="60" value="${esc(mt?.opponent || prefill?.opponent || '')}" placeholder="${esc(br ? t('matches.lobby_ph') : '')}" autofocus></label>
        <label class="field"><span>${esc(t('matches.kind_label'))}</span><select name="kind">${KINDS.map(k =>
          `<option value="${k}"${(mt?.kind || prefill?.kind || 'scrim') === k ? ' selected' : ''}>${esc(t(`matches.kind.${k}`))}</option>`).join('')}</select></label>
      </div>
      <div class="form__row--3 form__row">
        <label class="field"><span>${esc(t('matches.date'))}</span><input type="datetime-local" name="played_at" required value="${toLocalInput(mt?.played_at || prefill?.played_at || new Date())}"></label>
        ${br ? `
          <label class="field"><span>${esc(t('matches.placement'))}</span><input type="number" name="placement" min="1" max="100" value="${mt?.placement ?? ''}"></label>
          <label class="field"><span>${esc(t('matches.kills'))}</span><input type="number" name="kills" min="0" max="999" value="${mt?.kills ?? ''}"></label>` : `
          <label class="field"><span>${esc(t('matches.score_us'))}</span><input type="number" name="score_us" min="0" max="999" value="${mt?.score_us ?? ''}"></label>
          <label class="field"><span>${esc(t('matches.score_them'))}</span><input type="number" name="score_them" min="0" max="999" value="${mt?.score_them ?? ''}"></label>`}
      </div>
      <div class="form__row--3 form__row">
        ${g.maps.length ? `<label class="field"><span>${esc(t('compositions.map'))}</span><select name="map"><option value="">—</option>${g.maps.map(x => `<option${mt?.map === x ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></label>` : ''}
        ${sides.length ? `<label class="field"><span>${esc(t('matches.side'))}</span><select name="side"><option value="">—</option>${sides.map(x => `<option value="${x}"${mt?.side === x ? ' selected' : ''}>${esc(sideLabel(x))}</option>`).join('')}</select></label>` : ''}
        <label class="field"><span>${esc(t('matches.composition'))}</span><select name="composition_id"><option value="">—</option>
          ${comps.map(c => `<option value="${esc(c.id)}"${mt?.composition_id === c.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
      </div>
      <div class="form__row">
        <label class="field"><span>${esc(t('matches.competition'))}</span><input name="competition" maxlength="60" value="${esc(mt?.competition || '')}"></label>
        <label class="field"><span>${esc(t('matches.vod'))}</span><input type="url" name="vod_url" maxlength="300" placeholder="https://" value="${esc(mt?.vod_url || '')}"></label>
      </div>
      <label class="field"><span>${esc(t('matches.notes'))}</span><textarea name="notes" data-rich="compact" maxlength="12000">${esc(mt?.notes || '')}</textarea></label>
    </form>`,
    footer: `${prefill ? `<button class="btn" data-imp>${icon('upload')}${esc(t('import.button'))}</button><span class="spacer"></span>` : ''}${mt ? `<button class="btn btn--danger" data-del aria-label="${esc(t('common.delete'))}">${icon('trash')}</button><span class="spacer"></span>` : ''}
      <button class="btn btn--ghost" data-close>${esc(t('common.cancel'))}</button>
      <button class="btn btn--primary" data-ok>${esc(t('common.save'))}</button>`,
  });
  m.querySelector('[data-imp]')?.addEventListener('click', () => { closeModal(); importMatch(team, comps, onDone, prefill); });
  const num = v => (v === null || v === undefined || v === '' ? null : Number(v));
  m.querySelector('[data-ok]').addEventListener('click', e => {
    const form = m.querySelector('#mtForm'); if (!form.reportValidity()) return;
    const v = formData(form);
    if (v.vod_url && !/^https?:\/\//i.test(v.vod_url)) return toast(t('errors.invalid_url'), 'error');
    const row = { ...v, played_at: fromLocalInput(v.played_at), score_us: num(v.score_us), score_them: num(v.score_them), placement: num(v.placement), kills: num(v.kills) };
    busy(e.currentTarget, async () => {
      try {
        if (mt) await q(sb.from('matches').update(row).eq('id', mt.id));
        else await q(sb.from('matches').insert({ ...row, org_id: state.ctx.org.id, team_id: team.id, ...(prefill?.event_id ? { event_id: prefill.event_id } : {}) }));
        closeModal(); toast(t('common.saved')); onDone();
      } catch (err) { toastError(err); }
    });
  });
  m.querySelector('[data-del]')?.addEventListener('click', async () => {
    if (!await confirmDialog({ title: t('common.delete'), text: t('matches.delete_text'), confirm: t('common.delete'), danger: true })) return;
    try { await q(sb.from('matches').delete().eq('id', mt.id)); toast(t('common.deleted')); onDone(); } catch (err) { toastError(err); }
  });
}
