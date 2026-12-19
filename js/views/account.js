// Mon compte : profil, comptes de jeu, connexions, notifications, préférences, sécurité, données
import { CONFIG } from '../config.js';
import { legalHref } from '../core/legal.js';
import { sb, q, rpc } from '../core/api.js';
import { t, getLanguages, getLocale, setLocale, fmt } from '../core/i18n.js';
import { state, loadProfile, pref, savePrefs } from '../core/store.js';
import { appUrl, esc, icon, avatar, busy, formData, toast, toastError, confirmDialog, gameChip } from '../core/ui.js';
import { accountOf, accountLabel, accountPlaceholder } from '../core/game.js';
import { accountSpec, REGIONS, platformsOf } from '../core/accounts.js';
import { verifiedTotp, enrollTotp, verifyCode, unenroll } from '../core/mfa.js';
import { discordReady, discordAuthorize } from './integrations.js';
import { go } from '../app.js';

const TABS = ['profile', 'games', 'connections', 'notifications', 'preferences', 'security', 'privacy'];

export async function render(el, r) {
  const tab = TABS.includes(r.params[0]) ? r.params[0] : 'profile';
  if (r.params[0] !== tab) return go(`#/account/${tab}`);
  el.innerHTML = `
    <div class="page ${tab === 'games' ? 'page--mid' : 'page--narrow'}">
      <div class="page-head"><div><h1>${esc(t(`account.${tab}.title`))}</h1><p>${esc(t(`account.${tab}.subtitle`))}</p></div></div>
      <div class="stack" id="acc"></div>
    </div>`;
  const box = el.querySelector('#acc');
  await ({ profile, games, connections, notifications, preferences, security, privacy })[tab](box, r);
}

const panel = (title, body, extra = '') => `<section class="panel"><div class="panel__head"><h2>${esc(title)}</h2>${extra}</div>${body}</section>`;
const saveRow = (label = t('common.save')) => `<div class="form__foot"><span class="spacer"></span><button class="btn btn--primary" type="submit">${esc(label)}</button></div>`;

// ── Profil ────────────────────────────────────────────────────────
async function profile(box) {
  const p = state.profile || {};
  const email = state.session.user.email;
  box.innerHTML = `
    ${panel(t('account.profile.public'), `
      <form class="panel__body form" id="pForm" novalidate>
        <div class="idcard">${avatar(p, 64)}<div><strong>${esc(p.display_name || '')}</strong><p class="faint small">${esc(t('profile.avatar_help'))}</p></div></div>
        <div class="form__row">
          <label class="field"><span>${esc(t('auth.display_name'))}</span><input name="display_name" required maxlength="40" value="${esc(p.display_name || '')}"></label>
          <label class="field"><span>${esc(t('profile.avatar'))}</span><input type="url" name="avatar_url" maxlength="300" placeholder="https://" value="${esc(p.avatar_url || '')}"></label>
        </div>
        <label class="field"><span>${esc(t('account.profile.discord_handle'))}</span><input name="discord" maxlength="40" placeholder="@pseudo" value="${esc(typeof p.game_accounts?.discord === 'string' ? p.game_accounts.discord : '')}">
          <small>${esc(t('account.profile.discord_handle_help'))}</small></label>
        ${saveRow()}
      </form>`)}
    ${panel(t('account.profile.email'), `
      <form class="panel__body form" id="eForm" novalidate>
        <p class="muted small" style="margin:0">${esc(t('account.profile.email_current', { email }))}</p>
        <label class="field"><span>${esc(t('account.profile.email_new'))}</span><input type="email" name="email" required maxlength="120" autocomplete="email" placeholder="nouvelle@adresse.gg"></label>
        <small class="faint">${esc(t('account.profile.email_help'))}</small>
        ${saveRow(t('account.profile.email_change'))}
      </form>`)}`;

  const form = box.querySelector('#pForm');
  form.addEventListener('submit', e => {
    e.preventDefault(); if (!form.reportValidity()) return;
    const v = formData(form);
    if (v.avatar_url && !/^https:\/\//i.test(v.avatar_url)) return toast(t('errors.https_only'), 'error');
    const acc = { ...(p.game_accounts || {}) };
    if (v.discord) acc.discord = v.discord.slice(0, 40); else delete acc.discord;
    busy(form.querySelector('[type=submit]'), async () => {
      try {
        await q(sb.from('profiles').update({ display_name: v.display_name, avatar_url: v.avatar_url, game_accounts: acc }).eq('id', state.session.user.id));
        await loadProfile(); toast(t('common.saved')); profile(box);
        document.querySelectorAll('.me__txt strong').forEach(x => { x.textContent = v.display_name; });
      } catch (err) { toastError(err); }
    });
  });
  const ef = box.querySelector('#eForm');
  ef.addEventListener('submit', e => {
    e.preventDefault(); if (!ef.reportValidity()) return;
    const mail = ef.email.value.trim();
    if (mail.toLowerCase() === String(email).toLowerCase()) return toast(t('account.profile.email_same'), 'error');
    busy(ef.querySelector('[type=submit]'), async () => {
      const { error } = await sb.auth.updateUser({ email: mail });
      if (error) toastError(error); else { ef.reset(); toast(t('account.profile.email_sent', { email: mail })); }
    });
  });
}

// ── Comptes de jeu ───────────────────────────────────────────────
async function games(box) {
  const p = state.profile || {};
  const list = await q(sb.from('games').select('id, slug, name, short_name, color, ranks, config').is('org_id', null).eq('is_active', true).order('sort'));
  box.innerHTML = panel(t('profile.accounts'), `
    <form class="panel__body form" id="gForm" novalidate>
      <p class="faint small" style="margin:0">${esc(t('profile.accounts_help'))} ${esc(t('accounts.sync_help'))}</p>
      <div class="gacc">
        <div class="gacc__head" aria-hidden="true"><span>${esc(t('account.games.game'))}</span><span>${esc(t('profile.game_id'))}</span><span>${esc(t('account.games.server'))}</span><span>${esc(t('profile.rank'))}</span><span>${esc(t('profile.tracker'))}</span></div>
        ${list.map(g => {
          const a = accountOf(p, g) || {};
          const region = accountSpec(g).region, plats = platformsOf(g);
          return `<div class="gacc__row acc" data-game="${esc(g.slug)}">
            <div class="gacc__game">${gameChip(g)}<span>${esc(g.name)}</span></div>
            <input class="input" data-k="id" maxlength="60" aria-label="${esc(g.name)} — ${esc(accountLabel(g))}" placeholder="${esc(accountPlaceholder(g))}" value="${esc(a.id || '')}">
            ${region ? `<select class="input" data-k="region" aria-label="${esc(g.name)} — ${esc(t('accounts.region'))}">${REGIONS.map(([k, l]) => `<option value="${k}"${(a.region || 'euw') === k ? ' selected' : ''}>${l}</option>`).join('')}</select>`
              : plats.length ? `<select class="input" data-k="platform" aria-label="${esc(g.name)} — ${esc(t('accounts.platform'))}">${plats.map(([k, l]) => `<option value="${k}"${a.platform === k ? ' selected' : ''}>${l}</option>`).join('')}</select>`
              : '<span class="gacc__na" aria-hidden="true">—</span>'}
            <select class="input" data-k="rank" aria-label="${esc(g.name)} — ${esc(t('profile.rank'))}"><option value="">—</option>
              ${(g.ranks || []).map(x => `<option${a.rank === x ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>
            <input class="input" data-k="url" type="url" maxlength="200" aria-label="${esc(g.name)} — ${esc(t('profile.tracker'))}" placeholder="https://…" value="${esc(a.url || '')}">
          </div>`;
        }).join('')}
      </div>
      ${saveRow()}
    </form>`);
  const form = box.querySelector('#gForm');
  form.addEventListener('submit', e => {
    e.preventDefault();
    const acc = {};
    if (typeof p.game_accounts?.discord === 'string') acc.discord = p.game_accounts.discord;
    for (const row of form.querySelectorAll('.acc')) {
      const val = k => row.querySelector(`[data-k=${k}]`)?.value.trim() || '';
      const a = { id: val('id').slice(0, 60), region: val('region'), platform: val('platform'), rank: val('rank'), url: val('url').slice(0, 200) };
      if (!a.id) { delete a.region; delete a.platform; }
      if (a.url && !/^https:\/\//i.test(a.url)) return toast(t('errors.https_only'), 'error');
      Object.keys(a).forEach(k => { if (!a[k]) delete a[k]; });
      if (Object.keys(a).length) acc[row.dataset.game] = a;
    }
    busy(form.querySelector('[type=submit]'), async () => {
      try { await q(sb.from('profiles').update({ game_accounts: acc }).eq('id', state.session.user.id)); await loadProfile(); toast(t('common.saved')); }
      catch (err) { toastError(err); }
    });
  });
}

// ── Connexions ────────────────────────────────────────────────────
// Discord est relié comme identité de connexion Supabase (linkIdentity) : « Continuer avec Discord »
// ouvre alors ce même compte. La liaison au bot (discord_links) suit automatiquement (déclencheur en base).
async function connections(box, r) {
  const res = r.query?.get('discord');
  if (res) { toast(t(`integrations.discord.result.${res}`), res === 'linked' ? 'success' : 'error'); history.replaceState(null, '', location.hash.split('?')[0]); }
  const { data: idData } = await sb.auth.getUserIdentities().catch(() => ({ data: null }));
  const identities = idData?.identities || [];
  const discordId = identities.find(i => i.provider === 'discord');
  const link = discordReady() ? await q(sb.from('discord_links').select('*').eq('user_id', state.session.user.id).maybeSingle()).catch(() => null) : null;
  const name = link?.username || discordId?.identity_data?.custom_claims?.global_name || discordId?.identity_data?.full_name || discordId?.identity_data?.name || link?.discord_id || '';
  const canLogin = CONFIG.discordLogin;
  const status = discordId ? t('account.connections.discord_login_on', { name })
    : link ? t('profile.discord_linked', { name }) : t('account.connections.discord_text');
  let action;
  if (canLogin && !discordId) action = `<button class="btn btn--primary" id="dLinkId">${icon('discord')}${esc(t(link ? 'account.connections.enable_login' : 'profile.discord_link'))}</button>`;
  else if (!canLogin && discordReady() && !link) action = `<button class="btn btn--primary" id="dLink">${icon('discord')}${esc(t('profile.discord_link'))}</button>`;
  else action = `<span class="pill pill--ok">${icon('tick')}${esc(t('integrations.discord.linked'))}</span>`;
  // Délier n'est possible que s'il reste un autre moyen de connexion (e-mail)
  const canUnlink = (discordId && identities.length > 1) || (!discordId && link);
  box.innerHTML = `
    <section class="panel"><div class="panel__body conn">
      <span class="conn__logo conn__logo--discord">${icon('discord')}</span>
      <div class="conn__txt"><strong>Discord</strong>
        <p class="muted small">${esc(status)}</p>
        <ul class="conn__perks">${['login', 'mentions', 'buttons', 'commands'].filter(k => k !== 'login' || canLogin).map(k => `<li>${icon('tick')}${esc(t(`account.connections.perk_${k}`))}</li>`).join('')}</ul></div>
      <div class="conn__act">${action}${canUnlink ? `<button class="btn btn--ghost btn--sm" id="dUnlink">${esc(t('profile.discord_unlink'))}</button>` : ''}</div>
    </div></section>
    <p class="faint small">${esc(t('account.connections.games_hint'))} <a class="link" href="#/account/games">${esc(t('account_nav.games'))}</a></p>`;
  box.querySelector('#dLinkId')?.addEventListener('click', e => busy(e.currentTarget, async () => {
    const { error } = await sb.auth.linkIdentity({ provider: 'discord', options: { redirectTo: appUrl('#/account/connections'), scopes: 'identify email' } });
    if (error) throw error;
  }).catch(toastError));
  box.querySelector('#dLink')?.addEventListener('click', e => busy(e.currentTarget, () => discordAuthorize('link').catch(toastError)));
  box.querySelector('#dUnlink')?.addEventListener('click', async () => {
    if (!await confirmDialog({ title: t('profile.discord_unlink'), text: t('account.connections.unlink_text'), confirm: t('profile.discord_unlink'), danger: true })) return;
    try {
      if (discordId) { const { error } = await sb.auth.unlinkIdentity(discordId); if (error) throw error; }
      await rpc('discord_unlink').catch(() => null);
      toast(t('common.saved')); connections(box, r);
    } catch (err) { toastError(err); }
  });
}

// ── Notifications ────────────────────────────────────────────────
const toggle = (name, on, title, text) => `
  <label class="setting"><span class="setting__txt"><strong>${esc(title)}</strong><small>${esc(text)}</small></span>
    <span class="switch"><input type="checkbox" name="${esc(name)}"${on ? ' checked' : ''}><i aria-hidden="true"></i></span></label>`;

async function notifications(box) {
  box.innerHTML = `
    <form class="stack" id="nForm">
      ${panel(t('account.notifications.inapp'), `<div class="panel__body settings">
        ${toggle('event', pref('notify.event'), t('account.notifications.event'), t('account.notifications.event_text'))}
        ${toggle('ticket', pref('notify.ticket'), t('account.notifications.ticket'), t('account.notifications.ticket_text'))}
        ${toggle('idea', pref('notify.idea'), t('account.notifications.idea'), t('account.notifications.idea_text'))}
        ${toggle('scrim', pref('notify.scrim'), t('account.notifications.scrim'), t('account.notifications.scrim_text'))}
      </div>`)}
      ${panel('Discord', `<div class="panel__body settings">
        ${toggle('discord_mentions', pref('discord_mentions'), t('account.notifications.discord'), t('account.notifications.discord_text'))}
      </div>`)}
    </form>`;
  bindAutoSave(box.querySelector('#nForm'), f => ({
    notify: { event: f.event.checked, ticket: f.ticket.checked, idea: f.idea.checked, scrim: f.scrim.checked }, discord_mentions: f.discord_mentions.checked,
  }));
}

// Enregistre dès qu'un réglage change (pas de bouton à chercher)
function bindAutoSave(form, read) {
  form.addEventListener('change', async () => {
    try { await savePrefs(read(form)); toast(t('account.saved_auto')); }
    catch (err) { toastError(err); }
  });
}

// ── Préférences ───────────────────────────────────────────────────
async function preferences(box) {
  const p = state.profile || {};
  const zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [p.timezone || 'Europe/Paris'];
  const tz = p.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const sample = new Date(); sample.setHours(20, 30, 0, 0);
  box.innerHTML = `
    ${panel(t('account.preferences.region'), `
      <form class="panel__body form" id="lForm" novalidate>
        <div class="form__row">
          <label class="field"><span>${esc(t('nav.language'))}</span><select name="locale">${getLanguages().map(l => `<option value="${esc(l.code)}"${l.code === (p.locale || getLocale()) ? ' selected' : ''}>${esc(l.name)}</option>`).join('')}</select></label>
          <label class="field"><span>${esc(t('settings.timezone'))}</span><select name="timezone">${(zones.includes(tz) ? zones : [tz, ...zones]).map(z => `<option${z === tz ? ' selected' : ''}>${esc(z)}</option>`).join('')}</select></label>
        </div>
        <small class="faint">${esc(t('account.preferences.tz_help'))}</small>
        ${saveRow()}
      </form>`)}
    <form class="stack" id="dForm">
      ${panel(t('account.preferences.display'), `<div class="panel__body settings">
        <div class="setting"><span class="setting__txt"><strong>${esc(t('account.preferences.hour'))}</strong><small>${esc(t('account.preferences.hour_text'))}</small></span>
          <div class="seg seg--radio" role="radiogroup" aria-label="${esc(t('account.preferences.hour'))}">
            ${['auto', '24', '12'].map(v => `<label><input type="radio" name="hour_format" value="${v}"${pref('hour_format') === v ? ' checked' : ''}>${esc(t(`account.preferences.hour_${v}`))}</label>`).join('')}
          </div></div>
        ${toggle('compact', pref('compact'), t('account.preferences.compact'), t('account.preferences.compact_text'))}
        ${toggle('reduce_motion', pref('reduce_motion'), t('account.preferences.motion'), t('account.preferences.motion_text'))}
        <p class="faint small" style="margin:0">${esc(t('account.preferences.preview', { time: fmt.time(sample) }))}</p>
      </div>`)}
    </form>`;
  const lf = box.querySelector('#lForm');
  lf.addEventListener('submit', e => {
    e.preventDefault();
    const v = formData(lf);
    busy(lf.querySelector('[type=submit]'), async () => {
      try {
        await q(sb.from('profiles').update({ locale: v.locale, timezone: v.timezone }).eq('id', state.session.user.id));
        await loadProfile(); toast(t('common.saved'));
        if (v.locale !== getLocale()) await setLocale(v.locale);
      } catch (err) { toastError(err); }
    });
  });
  const df = box.querySelector('#dForm');
  df.addEventListener('change', async () => {
    try {
      await savePrefs({ hour_format: df.hour_format.value, compact: df.compact.checked, reduce_motion: df.reduce_motion.checked });
      toast(t('account.saved_auto'));
      df.querySelector('.faint.small').textContent = t('account.preferences.preview', { time: fmt.time(sample) });
    } catch (err) { toastError(err); }
  });
}

// ── Sécurité ──────────────────────────────────────────────────────
async function security(box) {
  const u = state.session.user;
  box.innerHTML = `
    <section class="panel" id="mfaBox"></section>
    ${panel(t('profile.password'), `
      <form class="panel__body form" id="pwForm" novalidate>
        <input type="email" autocomplete="username" value="${esc(u.email)}" hidden>
        <div class="form__row">
          <label class="field"><span>${esc(t('auth.reset.new_password'))}</span><input type="password" name="password" required minlength="8" maxlength="72" autocomplete="new-password"></label>
          <label class="field"><span>${esc(t('account.security.confirm'))}</span><input type="password" name="confirm" required minlength="8" maxlength="72" autocomplete="new-password"></label>
        </div>
        <small class="faint">${esc(t('auth.password_rule'))}</small>
        ${saveRow(t('profile.change_password'))}
      </form>`)}
    ${panel(t('account.security.sessions'), `
      <div class="panel__body stack">
        <div class="kvs">
          <div><span>${esc(t('account.security.this_device'))}</span><strong>${icon('devices')} ${esc(deviceName())}</strong></div>
          ${u.last_sign_in_at ? `<div><span>${esc(t('account.security.last_sign_in'))}</span><strong>${esc(fmt.dateTime(u.last_sign_in_at))}</strong></div>` : ''}
          ${u.created_at ? `<div><span>${esc(t('account.security.member_since'))}</span><strong>${esc(fmt.date(u.created_at, { day: 'numeric', month: 'long', year: 'numeric' }))}</strong></div>` : ''}
        </div>
        <div class="row row--wrap"><p class="muted small spacer" style="margin:0">${esc(t('account.security.others_text'))}</p>
          <button class="btn" id="signOthers">${icon('logout')}${esc(t('account.security.others'))}</button></div>
      </div>`)}`;
  mfaPanel(box.querySelector('#mfaBox'));
  const pw = box.querySelector('#pwForm');
  pw.addEventListener('submit', e => {
    e.preventDefault(); if (!pw.reportValidity()) return;
    const v = formData(pw);
    if (!(/[a-z]/i.test(v.password) && /\d/.test(v.password))) return toast(t('auth.password_rule'), 'error');
    if (v.password !== v.confirm) return toast(t('account.security.mismatch'), 'error');
    busy(pw.querySelector('[type=submit]'), async () => {
      const { error } = await sb.auth.updateUser({ password: v.password });
      if (error) toastError(error); else { pw.reset(); toast(t('profile.password_changed')); }
    });
  });
  box.querySelector('#signOthers').addEventListener('click', async e => {
    if (!await confirmDialog({ title: t('account.security.others'), text: t('account.security.others_confirm'), confirm: t('account.security.others') })) return;
    busy(e.currentTarget, async () => {
      const { error } = await sb.auth.signOut({ scope: 'others' });
      if (error) toastError(error); else toast(t('account.security.others_done'));
    });
  });
}

function deviceName() {
  const ua = navigator.userAgent;
  const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : t('account.security.browser');
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${br} · ${os}` : br;
}

async function mfaPanel(box) {
  let factors = [];
  try { factors = await verifiedTotp(); } catch (e) { toastError(e); }
  const on = factors.length > 0;
  box.innerHTML = `
    <div class="panel__head"><h2>${esc(t('profile.security'))}</h2>
      ${on ? `<span class="pill pill--ok">${icon('shield')}${esc(t('profile.mfa_on_short'))}</span>` : `<span class="pill pill--warn">${esc(t('account.security.mfa_recommended'))}</span>`}</div>
    <div class="panel__body stack" id="mfaBody">
      <p class="muted" style="margin:0">${esc(t(on ? 'profile.mfa_on' : 'profile.mfa_off'))}</p>
      <div class="row">${on
        ? `<button class="btn btn--danger" id="mfaOff">${esc(t('profile.mfa_disable'))}</button>`
        : `<button class="btn btn--primary" id="mfaOn">${icon('shield')}${esc(t('profile.mfa_enable'))}</button>`}</div>
    </div>`;

  box.querySelector('#mfaOn')?.addEventListener('click', e => busy(e.currentTarget, async () => {
    try {
      const f = await enrollTotp(state.session.user.email);
      const qr = String(f.totp.qr_code || '');
      const body = box.querySelector('#mfaBody');
      body.innerHTML = `
        <p class="muted">${esc(t('profile.mfa_scan'))}</p>
        <div class="mfa-setup">
          ${qr.startsWith('data:image/') ? `<img class="mfa-qr" src="${esc(qr)}" alt="QR code" width="180" height="180">` : ''}
          <div class="stack" style="gap:10px;flex:1;min-width:220px">
            <p class="faint small">${esc(t('profile.mfa_secret'))}</p>
            <code class="code" style="user-select:all">${esc(f.totp.secret)}</code>
            <form class="form" id="mfaForm" novalidate>
              <label class="field"><span>${esc(t('auth.mfa.code'))}</span><input name="code" class="otp" required inputmode="numeric" pattern="[0-9 ]{6,7}" maxlength="7" autocomplete="one-time-code" autofocus></label>
              <button class="btn btn--primary" type="submit">${esc(t('auth.mfa.submit'))}</button>
            </form>
          </div>
        </div>`;
      const form = body.querySelector('#mfaForm');
      form.code.focus();
      form.addEventListener('submit', ev => {
        ev.preventDefault(); if (!form.reportValidity()) return;
        busy(form.querySelector('[type=submit]'), async () => {
          try { await verifyCode(f.id, form.code.value); toast(t('profile.mfa_enabled')); mfaPanel(box); }
          catch { form.code.value = ''; toast(t('auth.mfa.invalid'), 'error'); }
        });
      });
    } catch (err) { toastError(err); }
  }));

  box.querySelector('#mfaOff')?.addEventListener('click', async () => {
    if (!await confirmDialog({ title: t('profile.mfa_disable'), text: t('profile.mfa_disable_text'), confirm: t('profile.mfa_disable'), danger: true })) return;
    try { for (const f of factors) await unenroll(f.id); toast(t('profile.mfa_disabled')); mfaPanel(box); }
    catch (err) { toastError(err); }
  });
}

// ── Données & confidentialité ─────────────────────────────────────
async function privacy(box) {
  box.innerHTML = `
    ${panel(t('account.privacy.export'), `
      <div class="panel__body row row--wrap" style="gap:12px">
        <p class="muted small spacer" style="margin:0">${esc(t('account.privacy.export_text'))}</p>
        <button class="btn" id="exportBtn">${icon('download')}${esc(t('account.privacy.export_btn'))}</button>
      </div>`)}
    ${panel(t('account.privacy.what'), `
      <div class="panel__body"><ul class="checklist">${['profile', 'availability', 'answers', 'support'].map(k => `<li>${icon('tick')}${esc(t(`account.privacy.what_${k}`))}</li>`).join('')}</ul>
        <p class="faint small" style="margin:10px 0 0">${esc(t('account.privacy.policy'))} <a class="link" href="${legalHref('privacy')}" target="_blank" rel="noopener">${esc(t('account.privacy.policy_link'))}</a> · <a class="link" href="${legalHref('terms')}" target="_blank" rel="noopener">${esc(t('legal.terms_title'))}</a> · <a class="link" href="${legalHref('legal')}" target="_blank" rel="noopener">${esc(t('legal.legal'))}</a></p></div>`)}
    <section class="panel panel--danger"><div class="panel__head"><h2>${esc(t('account.privacy.delete'))}</h2></div>
      <div class="panel__body row row--wrap" style="gap:12px">
        <p class="muted small spacer" style="margin:0">${esc(t('account.privacy.delete_text'))}</p>
        <button class="btn btn--danger" id="delBtn">${icon('trash')}${esc(t('account.privacy.delete_btn'))}</button>
      </div></section>`;

  box.querySelector('#exportBtn').addEventListener('click', e => busy(e.currentTarget, async () => {
    try {
      const data = await rpc('export_my_data');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `e-team-manager-mes-donnees-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      toast(t('account.privacy.export_done'));
    } catch (err) { toastError(err); }
  }));
  box.querySelector('#delBtn').addEventListener('click', async () => {
    if (!await confirmDialog({ title: t('account.privacy.delete'), text: t('account.privacy.delete_confirm'), confirm: t('account.privacy.delete_btn'), danger: true })) return;
    try {
      const r = await rpc('create_ticket', { p_category: 'account', p_subject: t('account.privacy.delete_subject'),
        p_body: t('account.privacy.delete_body', { email: state.session.user.email }), p_org: null, p_priority: 'high', p_context: { deletion: true } });
      toast(t('account.privacy.delete_sent'));
      go(`#/support/tickets/${r.id}`);
    } catch (err) { toastError(err); }
  });
}

