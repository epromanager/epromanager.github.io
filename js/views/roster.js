// Effectif de l'équipe : joueurs puis staff, compte de jeu + rang + lien tracker,
// aperçu du pool (jeux à personnages). Le manager ajoute, modifie, retire, invite.
import { sb, q, rpc } from '../core/api.js';
import { t, fmt } from '../core/i18n.js';
import { state, teamById, can, directory, person } from '../core/store.js';
import { esc, icon, avatar, safeUrl, openModal, closeModal, confirmDialog, busy, formData, toast, toastError, loading, emptyState } from '../core/ui.js';
import { characters, charTile, accountOf, accountLabel, rankPill } from '../core/game.js';
import { accountUrl, accountSpec, multiLink, fetchStats, syncStats, isStale, rankText, rankIcon, recentHtml, winLoss, syncStatusText } from '../core/accounts.js';
import { teamHref } from '../app.js';

export const TEAM_ROLES = ['player', 'substitute', 'coach', 'analyst', 'manager', 'staff'];
export const PLAYER_ROLES = ['player', 'substitute'];

export const rosterOf = team => (state.directory || [])
  .map(p => ({ ...p, tm: p.teams.find(x => x.team_id === team.id) }))
  .filter(p => p.tm)
  .sort((a, b) => TEAM_ROLES.indexOf(a.tm.team_role) - TEAM_ROLES.indexOf(b.tm.team_role)
    || posIndex(team, a.tm.position) - posIndex(team, b.tm.position)
    || (a.tm.ign || a.display_name).localeCompare(b.tm.ign || b.display_name));
const posIndex = (team, key) => { const i = team.game.positions.findIndex(p => p.key === key); return i < 0 ? 99 : i; };
export const posLabel = (team, key) => team.game.positions.find(p => p.key === key)?.label || key || '';

export async function render(el, r) {
  const team = teamById(r.teamId);
  el.innerHTML = `<div class="page">${loading()}</div>`;
  await directory({ force: true });
  const roster = rosterOf(team);
  const manage = can('roster.manage', team.id);
  const g = team.game;
  let pools = [], chars = null;
  if (g.has_characters && roster.length) {
    [pools, chars] = await Promise.all([
      q(sb.from('pool_entries').select('user_id, char_id, tier, sort').eq('org_id', state.ctx.org.id).eq('game_id', g.id)
        .in('user_id', roster.map(p => p.user_id)).in('tier', ['S', 'A']).order('sort')),
      characters(g),
    ]);
  }
  if (!chars && g.has_characters) chars = await characters(g).catch(() => null);
  const spec = accountSpec(g);
  let stats = {};
  if (spec.sync && roster.length) stats = await fetchStats(roster.map(p => p.user_id), g).catch(() => ({}));
  const players = roster.filter(p => PLAYER_ROLES.includes(p.tm.team_role));
  const staff = roster.filter(p => !PLAYER_ROLES.includes(p.tm.team_role));

  const card = p => {
    const acc = accountOf(p, g);
    const link = accountUrl(g, acc);
    const st = stats[p.user_id];
    const synced = st?.status === 'ok' && st.account_id === acc?.id ? st : null;
    const mine = pools.filter(x => x.user_id === p.user_id).sort((a, b) => (a.tier > b.tier) - (a.tier < b.tier) || a.sort - b.sort).slice(0, 5);
    return `<article class="player${PLAYER_ROLES.includes(p.tm.team_role) ? '' : ' player--staff'}">
      <div class="player__top">${avatar(p, 44)}
        <div class="spacer" style="min-width:0">
          <div class="player__ign">${esc(p.tm.ign || p.display_name)}</div>
          <div class="player__pos">${esc(t(`team_roles.${p.tm.team_role}`))}${p.tm.position ? ` · ${esc(posLabel(team, p.tm.position))}` : ''}</div>
        </div>
        ${manage ? `<button class="icon-btn" data-edit="${esc(p.user_id)}" aria-label="${esc(t('common.edit'))} ${esc(p.display_name)}">${icon('edit')}</button>` : ''}
      </div>
      ${acc || mine.length ? `<div class="player__meta">
        ${acc?.id ? `<span class="player__acc" title="${esc(accountLabel(g))}">${esc(acc.id)}</span>` : ''}
        ${synced?.rank ? `<span class="rank-live" title="${esc(t('accounts.synced'))}">${rankIcon(g, synced.rank)}${esc(rankText(g, synced.rank))}</span>` : rankPill(g, acc?.rank)}
        ${link ? `<a class="link small" href="${esc(link)}" target="_blank" rel="noopener noreferrer">${icon('external')}${esc(spec.site || t('roster.profile_link'))}</a>` : ''}
      </div>` : ''}
      ${synced ? `<div class="player__recent">${recentHtml(synced, chars)}<span class="faint small">${esc(winLoss(synced.rank))}</span></div>` : ''}
      ${st && st.status !== 'ok' && acc?.id ? `<p class="player__warn small">${esc(syncStatusText(st.status))}</p>` : ''}
      ${mine.length && chars ? `<div class="player__pool">${mine.map(x => charTile(chars.byId[x.char_id], chars.roles, { size: 30 })).join('')}
        <a class="link small" href="${teamHref(team.id, 'pools', p.user_id)}">${esc(t('roster.see_pool'))}</a></div>` : ''}
      <div class="player__foot faint small">${p.tm.ign && p.tm.ign !== p.display_name ? `${esc(p.display_name)} · ` : ''}${p.tm.joined_at ? esc(t('roster.since', { date: fmt.date(p.tm.joined_at, { month: 'short', year: 'numeric' }) })) : ''}</div>
    </article>`;
  };

  const multi = multiLink(g, players.map(p => accountOf(p, g)).filter(Boolean));
  el.innerHTML = `
    <div class="page">
      <div class="page-head"><div><h1>${esc(t('nav.team.roster'))}</h1>
        <p>${esc(t('roster.subtitle', { n: players.length, size: g.team_size }))}</p></div>
        <div class="page-head__actions">
          ${multi ? `<a class="btn" href="${esc(multi.url)}" target="_blank" rel="noopener noreferrer">${icon('external')}${esc(multi.site)}</a>` : ''}
          ${players.length ? `<button class="btn" id="copyTr" title="${esc(t('roster.copy_help'))}">${icon('copy')}${esc(t('roster.copy_trackers'))}</button>` : ''}
          ${spec.sync && players.some(p => accountOf(p, g)?.id) ? `<button class="btn" id="syncP" title="${esc(t('accounts.refresh_help'))}">${icon('swap')}${esc(t('accounts.refresh'))}</button>` : ''}
          ${manage && state.ctx.admin_area ? `<button class="btn" id="addP">${icon('plus')}${esc(t('team.add_member'))}</button>` : ''}
          ${manage ? `<button class="btn btn--primary" id="inviteP">${icon('link')}${esc(t('roster.invite'))}</button>` : ''}
        </div></div>
      ${!roster.length ? emptyState(t('team.roster_empty'), t('team.roster_empty_text')) : `
        <h2 class="section-title">${esc(t('roster.players'))} <span class="faint">${players.length}</span></h2>
        <div class="roster-grid">${players.map(card).join('') || `<p class="faint">${esc(t('roster.no_players'))}</p>`}</div>
        ${staff.length ? `<h2 class="section-title">${esc(t('roster.staff'))} <span class="faint">${staff.length}</span></h2>
          <div class="roster-grid">${staff.map(card).join('')}</div>` : ''}`}
    </div>`;

  const reload = () => render(el, r);
  const withAcc = roster.filter(p => accountOf(p, g)?.id).map(p => p.user_id);
  const doSync = async force => {
    const res = await syncStats(withAcc, g, force);
    if (res.configured === false && force) toast(t('accounts.not_configured'), 'info');
    if (res.results?.some(x => x.status === 'ok') && el.isConnected) reload();
  };
  el.querySelector('#copyTr')?.addEventListener('click', async () => {
    const rows = players.map(p => {
      const acc = accountOf(p, g);
      const url = accountUrl(g, acc);
      const name = p.tm.ign || p.display_name;
      return `${name}${acc?.id ? ` (${acc.id})` : ''} : ${url || t('roster.no_tracker')}`;
    });
    if (!players.some(p => accountUrl(g, accountOf(p, g)))) return toast(t('roster.no_accounts'), 'info');
    const text = [`${team.name} · ${g.name}`, ...rows, ...(multi ? ['', `${multi.site} : ${multi.url}`] : [])].join('\n');
    try { await navigator.clipboard.writeText(text); toast(t('roster.copied')); }
    catch { const ta = Object.assign(document.createElement('textarea'), { value: text }); document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove(); toast(t('roster.copied')); }
  });
  el.querySelector('#syncP')?.addEventListener('click', e => busy(e.currentTarget, () => doSync(true)));
  // Actualisation automatique en arrière-plan si les données ont plus de 10 minutes
  if (spec.sync && withAcc.some(id => isStale(stats[id])) && !r._synced) { r._synced = true; doSync(false); }
  el.querySelector('#addP')?.addEventListener('click', () => memberForm(team, null, reload));
  el.querySelector('#inviteP')?.addEventListener('click', async () => (await import('./invitations.js')).inviteForm({ teamId: team.id, onDone: reload }));
  el.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => memberForm(team, person(b.dataset.edit), reload)));
}

export function memberForm(team, p, onDone) {
  const tm = p?.teams.find(x => x.team_id === team.id);
  const candidates = (state.directory || []).filter(x => !x.teams.some(y => y.team_id === team.id));
  if (!p && !candidates.length) return toast(t('team.everyone_in'), 'error');
  const canManager = can('teams.manage', team.id) || can('members.manage');
  openModal({
    title: p ? p.display_name : t('team.add_member'),
    body: `<form class="form" id="mForm" novalidate>
      ${p ? '' : `<label class="field"><span>${esc(t('team.member'))}</span><select name="user_id" required>
        ${candidates.map(c => `<option value="${esc(c.user_id)}">${esc(c.display_name)}</option>`).join('')}</select>
        <small>${esc(t('team.member_help'))}</small></label>`}
      <div class="form__row">
        <label class="field"><span>${esc(t('team.team_role'))}</span><select name="team_role">
          ${TEAM_ROLES.filter(x => x !== 'manager' || canManager || tm?.team_role === 'manager').map(x => `<option value="${x}"${(tm?.team_role || 'player') === x ? ' selected' : ''}>${esc(t(`team_roles.${x}`))}</option>`).join('')}</select></label>
        <label class="field"><span>${esc(t('team.position'))}</span><select name="position"><option value="">—</option>
          ${team.game.positions.map(x => `<option value="${esc(x.key)}"${tm?.position === x.key ? ' selected' : ''}>${esc(x.label)}</option>`).join('')}</select></label>
      </div>
      <label class="field"><span>${esc(t('team.ign'))}</span><input name="ign" maxlength="40" value="${esc(tm?.ign || '')}" placeholder="${esc(p?.display_name || '')}"></label>
      <p class="faint small">${esc(t('roster.perm_help'))}</p>
    </form>`,
    footer: `${p ? `<button class="btn btn--danger" data-rm>${esc(t('team.remove'))}</button><span class="spacer"></span>` : ''}
      <button class="btn btn--ghost" data-close>${esc(t('common.cancel'))}</button>
      <button class="btn btn--primary" data-ok>${esc(t('common.save'))}</button>`,
  });
  const m = document.querySelector('.modal');
  m.querySelector('[data-ok]').addEventListener('click', e => busy(e.currentTarget, async () => {
    const v = formData(m.querySelector('#mForm'));
    try {
      await rpc('set_team_member', { p_team: team.id, p_user: p?.user_id || v.user_id, p_team_role: v.team_role, p_position: v.position, p_ign: v.ign });
      closeModal(); toast(t('common.saved')); onDone();
    } catch (err) { toastError(err); }
  }));
  m.querySelector('[data-rm]')?.addEventListener('click', async () => {
    if (!await confirmDialog({ title: t('team.remove'), text: t('team.remove_text', { name: p.display_name, team: team.name }), confirm: t('team.remove'), danger: true })) return;
    try { await rpc('remove_team_member', { p_team: team.id, p_user: p.user_id }); toast(t('common.saved')); onDone(); } catch (err) { toastError(err); }
  });
}
