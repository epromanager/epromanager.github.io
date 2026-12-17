// Intégrations de la structure : bot Discord (rappels, nouveaux événements, disponibilités)
// et état de la lecture automatique des rangs.
import { sb, q, rpc } from '../core/api.js';
import { t } from '../core/i18n.js';
import { state, activeTeams } from '../core/store.js';
import { esc, icon, busy, toast, toastError, loading, confirmDialog, help, teamMark } from '../core/ui.js';
import { CONFIG } from '../config.js';

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0];
const REMINDERS = [1440, 180, 60, 15];
export const discordReady = () => !!CONFIG.discordClientId && !String(CONFIG.discordClientId).startsWith('__');
const redirectUri = () => `${CONFIG.supabaseUrl.replace(/\/$/, '')}/functions/v1/discord-oauth`;

/** Envoie vers Discord pour ajouter le bot (install) ou relier son compte (link). */
export async function discordAuthorize(kind, orgId = null) {
  const st = await rpc('discord_start', { p_kind: kind, p_org: orgId });
  const p = new URLSearchParams({ client_id: CONFIG.discordClientId, response_type: 'code', redirect_uri: redirectUri(), state: st });
  if (kind === 'install') { p.set('scope', 'bot applications.commands'); p.set('permissions', '84992'); }
  else { p.set('scope', 'identify'); p.set('prompt', 'none'); }
  location.href = `https://discord.com/oauth2/authorize?${p}`;
}

export async function render(el, r) {
  const org = state.ctx.org;
  el.innerHTML = `<div class="page">${loading()}</div>`;
  const status = r.query?.get('discord');
  if (status) toast(t(`integrations.discord.result.${status}`), status === 'installed' || status === 'linked' ? 'success' : 'error');
  const [inst, links, sync] = await Promise.all([
    q(sb.from('discord_installs').select('*').eq('org_id', org.id).maybeSingle()).catch(() => null),
    q(sb.from('discord_links').select('user_id')).catch(() => []),
    sb.functions.invoke('account-sync', { body: { ping: true } }).then(x => x.data?.configured || null).catch(() => null),
  ]);
  const teams = activeTeams();
  const s = inst?.settings || {};
  let channels = null;
  if (inst) {
    try { const res = await sb.functions.invoke('discord-api', { body: { action: 'channels', org_id: org.id } }); channels = res.data?.channels || null; } catch { channels = null; }
  }
  const chanField = (name, value, label, allowEmpty) => channels
    ? `<select class="input" name="${name}" aria-label="${esc(label)}">${allowEmpty ? `<option value="">${esc(t('integrations.discord.same_channel'))}</option>` : ''}${channels.map(c => `<option value="${esc(c.id)}"${c.id === value ? ' selected' : ''}># ${esc(c.name)}</option>`).join('')}</select>`
    : `<input class="input" name="${name}" inputmode="numeric" pattern="[0-9]{5,25}" placeholder="${esc(t('integrations.discord.channel_id'))}" value="${esc(value || '')}" aria-label="${esc(label)}">`;
  const SOURCES = [['riot', 'League of Legends', 'RIOT_API_KEY'], ['henrik', 'Valorant (HenrikDev)', 'HENRIK_API_KEY'], ['faceit', 'Counter-Strike 2 (FACEIT)', 'FACEIT_API_KEY'],
    ['overfast', 'Overwatch 2 (OverFast)', '—'], ['apexstatus', 'Apex Legends (Apex Legends Status)', 'APEX_STATUS_API_KEY']];

  el.innerHTML = `<div class="page">
    <div class="page-head"><div><h1>${esc(t('nav.admin.integrations'))}</h1><p>${esc(t('integrations.subtitle'))}</p></div></div>
    <div class="stack">
      <section class="panel integ">
        <div class="panel__head"><h2><span class="integ__logo">${icon('discord')}</span>Discord</h2>
          ${inst ? `<span class="badge badge--active">${esc(t('integrations.discord.connected'))}</span>` : !discordReady() ? `<span class="badge">${esc(t('integrations.soon'))}</span>` : ''}</div>
        <div class="panel__body">
          ${!discordReady() ? `
            <p>${esc(t('integrations.discord.pitch'))}</p>
            <ul class="integ__list">${['events', 'reminders', 'availability', 'commands'].map(k => `<li>${icon('tick')}${esc(t(`integrations.discord.feat.${k}`))}</li>`).join('')}</ul>
            <p class="faint small">${esc(t('integrations.discord.soon'))}</p>
            ${state.staff ? `<p class="faint small">${esc(t('integrations.discord.not_ready'))}</p>` : ''}` : !inst ? `
            <p>${esc(t('integrations.discord.pitch'))}</p>
            <ul class="integ__list">${['events', 'reminders', 'availability', 'commands'].map(k => `<li>${icon('tick')}${esc(t(`integrations.discord.feat.${k}`))}</li>`).join('')}</ul>
            <button class="btn btn--primary" id="dInstall">${icon('discord')}${esc(t('integrations.discord.add'))}</button>` : `
            <p class="small">${esc(t('integrations.discord.server', { name: inst.guild_name || inst.guild_id }))} · ${esc(t('integrations.discord.linked_n', { n: links.length }))} ${help(t('integrations.discord.linked_help'))}</p>
            ${channels ? '' : `<p class="faint small">${esc(t('integrations.discord.channels_unavailable'))}</p>`}
            <form class="form" id="dForm" novalidate>
              <label class="field"><span>${esc(t('integrations.discord.channel'))}</span>${chanField('channel_id', inst.channel_id, t('integrations.discord.channel'), false)}</label>
              ${teams.length > 1 ? `<details class="imp-formats"><summary>${esc(t('integrations.discord.team_channels'))}</summary>
                <div class="stack" style="gap:8px;margin-top:10px">${teams.map(tm => `<label class="row" style="gap:10px">${teamMark(tm, 26)}<span style="min-width:140px">${esc(tm.name)}</span>
                  ${chanField(`team_${tm.id}`, s.team_channels?.[tm.id], tm.name, true)}</label>`).join('')}</div></details>` : ''}
              <label class="switch"><input type="checkbox" name="new_events"${s.new_events !== false ? ' checked' : ''}><span>${esc(t('integrations.discord.new_events'))}</span></label>
              <div class="field"><span>${esc(t('integrations.discord.reminders'))}</span>
                <div class="pick-chips">${REMINDERS.map(m => `<label class="pick-chip pick-chip--plain"><input type="checkbox" name="rem" value="${m}"${(s.reminders || []).includes(m) ? ' checked' : ''}>${esc(t(`integrations.discord.rem.${m}`))}</label>`).join('')}</div></div>
              <div class="row row--wrap" style="gap:10px;align-items:center">
                <label class="switch"><input type="checkbox" name="av_enabled"${s.availability?.enabled !== false ? ' checked' : ''}><span>${esc(t('integrations.discord.availability'))}</span></label>
                <select class="input input--sm" name="av_day" aria-label="${esc(t('a11y.weekday'))}" style="width:auto">${WEEKDAYS.map(d => `<option value="${d}"${(s.availability?.weekday ?? 0) === d ? ' selected' : ''}>${esc(new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(new Date(2024, 0, 7 + d)))}</option>`).join('')}</select>
                <select class="input input--sm" name="av_hour" aria-label="${esc(t('a11y.hour'))}" style="width:auto">${Array.from({ length: 24 }, (_, h) => `<option value="${h}"${(s.availability?.hour ?? 18) === h ? ' selected' : ''}>${String(h).padStart(2, '0')}h</option>`).join('')}</select>
              </div>
              <label class="switch"><input type="checkbox" name="mention"${s.mention !== 'none' ? ' checked' : ''}><span>${esc(t('integrations.discord.mention'))}</span></label>
              <div class="row"><button type="button" class="btn btn--ghost btn--danger-ghost" id="dRemove">${esc(t('integrations.discord.remove'))}</button><span class="spacer"></span>
                <button type="button" class="btn" id="dTest">${esc(t('integrations.discord.test'))}</button>
                <button type="submit" class="btn btn--primary">${esc(t('common.save'))}</button></div>
            </form>`}
        </div>
      </section>
      <section class="panel integ">
        <div class="panel__head"><h2><span class="integ__logo">${icon('chart')}</span>${esc(t('integrations.ranks.title'))}</h2></div>
        <div class="panel__body">
          <p class="small">${esc(t('integrations.ranks.help'))}</p>
          <ul class="integ__sources">${SOURCES.map(([k, name, env]) => `<li><span class="integ__dot integ__dot--${sync?.[k] ? 'on' : 'off'}"></span><strong>${esc(name)}</strong>
            <span class="faint small">${sync?.[k] ? esc(t('integrations.ranks.on')) : esc(t('integrations.soon'))}${state.staff && !sync?.[k] ? ` · ${esc(sync === null ? t('integrations.ranks.unknown') : t('integrations.ranks.off', { env }))}` : ''}</span></li>`).join('')}</ul>
          <p class="faint small">${esc(t('integrations.ranks.manual'))}</p>
        </div>
      </section>
      ${state.staff && discordReady() ? `<section class="panel integ">
        <div class="panel__head"><h2>${esc(t('integrations.staff.title'))}</h2></div>
        <div class="panel__body"><p class="small">${esc(t('integrations.staff.commands_help'))}</p>
          <div class="row"><button type="button" class="btn" id="dRegister">${icon('discord')}${esc(t('integrations.staff.commands'))}</button></div></div>
      </section>` : ''}
    </div></div>`;

  el.querySelector('#dInstall')?.addEventListener('click', e => busy(e.currentTarget, () => discordAuthorize('install', org.id).catch(toastError)));
  const form = el.querySelector('#dForm');
  form?.addEventListener('submit', e => {
    e.preventDefault();
    const f = new FormData(form);
    const channel = String(f.get('channel_id') || '').trim();
    if (!/^\d{5,25}$/.test(channel)) return toast(t('integrations.discord.channel_required'), 'error');
    const team_channels = {};
    teams.forEach(tm => { const v = String(f.get(`team_${tm.id}`) || '').trim(); if (/^\d{5,25}$/.test(v)) team_channels[tm.id] = v; });
    const settings = {
      new_events: f.get('new_events') === 'on', reminders: f.getAll('rem').map(Number), mention: f.get('mention') === 'on' ? 'linked' : 'none', team_channels,
      availability: { enabled: f.get('av_enabled') === 'on', weekday: Number(f.get('av_day')), hour: Number(f.get('av_hour')) },
    };
    const name = channels?.find(c => c.id === channel)?.name || null;
    busy(form.querySelector('[type=submit]'), async () => {
      try { await rpc('discord_configure', { p_org: org.id, p_channel_id: channel, p_channel_name: name, p_settings: settings }); toast(t('common.saved')); }
      catch (err) { toastError(err); }
    });
  });
  el.querySelector('#dRegister')?.addEventListener('click', e => busy(e.currentTarget, async () => {
    const res = await sb.functions.invoke('discord-api', { body: { action: 'register_commands' } }).catch(err => ({ error: err }));
    if (res.error || !res.data?.ok) return toast(t('integrations.staff.commands_error'), 'error');
    toast(t('integrations.staff.commands_done', { n: res.data.count }));
  }));
  el.querySelector('#dTest')?.addEventListener('click', e => busy(e.currentTarget, async () => {
    const res = await sb.functions.invoke('discord-api', { body: { action: 'test', org_id: org.id } }).catch(err => ({ error: err }));
    if (res.error || res.data?.error) toast(t('integrations.discord.test_failed'), 'error'); else toast(t('integrations.discord.test_sent'));
  }));
  el.querySelector('#dRemove')?.addEventListener('click', async () => {
    if (!await confirmDialog({ title: t('integrations.discord.remove'), text: t('integrations.discord.remove_text'), confirm: t('integrations.discord.remove'), danger: true })) return;
    try { await rpc('discord_uninstall', { p_org: org.id }); toast(t('common.saved')); render(el, r); } catch (err) { toastError(err); }
  });
}
