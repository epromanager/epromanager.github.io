// Paramètres de la structure : identité, catégories d'événements, zone sensible
import { sb, q, rpc } from '../core/api.js';
import { t } from '../core/i18n.js';
import { state, can, feature, categories } from '../core/store.js';
import { logoField, bindLogoField } from '../core/logo.js';
import { esc, icon, safeColor, orgMark, openModal, closeModal, confirmDialog, busy, formData, toast, toastError, loading, lockBadge } from '../core/ui.js';
import { refreshOrg, go } from '../app.js';
import { ACCENTS } from './onboarding.js';

export async function render(el) {
  el.innerHTML = `<div class="page">${loading()}</div>`;
  const org = state.ctx.org;
  const cats = await categories({ force: true });
  const brand = feature('branding');
  const isPreset = ACCENTS.includes(org.accent_color.toUpperCase());

  el.innerHTML = `
    <div class="page page--narrow">
      <div class="page-head"><div><h1>${esc(t('settings.title'))}</h1><p>${esc(t('settings.subtitle'))}</p></div></div>
      <div class="stack">
        <section class="panel"><div class="panel__head"><h2>${esc(t('settings.identity'))}</h2></div>
          <form class="panel__body form" id="orgForm" novalidate>
            <div class="row">${orgMark(org, 56)}<div class="faint small">${esc(t('settings.slug', { slug: org.slug }))}</div></div>
            <div class="form__row">
              <label class="field"><span>${esc(t('onboarding.name'))}</span><input name="name" required minlength="2" maxlength="60" value="${esc(org.name)}"></label>
              <label class="field"><span>${esc(t('onboarding.tag'))}</span><input name="tag" maxlength="6" pattern="[A-Za-z0-9]{1,6}" value="${esc(org.tag || '')}"></label>
            </div>
            <label class="field"><span>${esc(t('settings.description'))}</span><textarea name="description" maxlength="500" rows="3">${esc(org.description || '')}</textarea></label>
            <div class="field"><span>${esc(t('onboarding.color'))} ${brand ? '' : lockBadge()}</span>
              <div class="swatches">${ACCENTS.map(c => `<label><input type="radio" name="accent_color" value="${c}"${org.accent_color.toUpperCase() === c ? ' checked' : ''} aria-label="${c}"><span style="--c:${c}"></span></label>`).join('')}
                <label title="${esc(t('settings.custom_color'))}"><input type="radio" name="accent_color" value="custom"${isPreset ? '' : ' checked'}${brand ? '' : ' disabled'}><span style="--c:conic-gradient(#ff4655,#f5c518,#2bd47d,#3b82f6,#e64cb4,#ff4655)"></span></label>
                <input type="color" id="customColor" value="${safeColor(org.accent_color)}" aria-label="${esc(t('settings.custom_color'))}"${brand ? '' : ' disabled'}></div></div>
            <div class="form__row">
              ${logoField({ value: org.logo_url, label: t('settings.logo'), mark: orgMark({ ...org, logo_url: null }, 64), disabled: !brand })}
              <label class="field"><span>${esc(t('settings.timezone'))}</span><select name="timezone">${timezones(org.timezone)}</select></label>
            </div>
            <div class="row"><span class="spacer"></span><button class="btn btn--primary" type="submit">${esc(t('common.save'))}</button></div>
          </form></section>

        <section class="panel" id="pubPanel"><div class="panel__head"><h2>${esc(t('public.settings.title'))}</h2></div>
          <div class="panel__body">${loading()}</div></section>

        <section class="panel"><div class="panel__head"><h2>${esc(t('settings.security'))}</h2></div>
          <div class="panel__body stack">
            <label class="check"><input type="checkbox" id="reqMfa"${org.require_mfa ? ' checked' : ''}${state.ctx.mfa?.aal2 ? '' : ' disabled'}>${esc(t('settings.require_mfa'))}</label>
            <p class="faint small">${esc(t(state.ctx.mfa?.aal2 ? 'settings.require_mfa_help' : 'settings.require_mfa_need'))}</p>
          </div></section>

        <section class="panel"><div class="panel__head"><h2>${esc(t('settings.categories'))}</h2>
          ${can('events.manage') ? `<button class="btn btn--sm" id="addCat">${icon('plus')}${esc(t('settings.add_category'))}</button>` : ''}</div>
          <ul class="list">${cats.map(c => `<li><span class="prio" style="--c:${safeColor(c.color)};width:12px;height:12px;border-radius:4px"></span>
            <div class="list__main"><div class="list__title">${esc(c.name)}</div></div>
            ${can('events.manage') ? `<button class="btn btn--sm btn--ghost" data-cat="${esc(c.id)}">${esc(t('common.edit'))}</button>` : ''}</li>`).join('')}</ul></section>

        ${can('org.delete') ? `<section class="panel" style="border-color:rgb(255 92 122 / .35)"><div class="panel__head"><h2>${esc(t('settings.danger'))}</h2></div>
          <div class="panel__body row row--wrap"><p class="muted spacer">${esc(t('settings.delete_text'))}</p>
            <button class="btn btn--danger" id="delOrg">${icon('trash')}${esc(t('settings.delete'))}</button></div></section>` : ''}
      </div>
    </div>`;

  const form = el.querySelector('#orgForm');
  if (brand) bindLogoField(form, { folder: `${org.id}/org` });
  el.querySelector('#customColor')?.addEventListener('input', () => { form.querySelector('[value=custom]').checked = true; });
  form.addEventListener('submit', e => {
    e.preventDefault(); if (!form.reportValidity()) return;
    const v = formData(form);
    if (v.accent_color === 'custom') v.accent_color = el.querySelector('#customColor').value.toUpperCase();
    if (!brand) delete v.logo_url; else if (v.logo_url === '') v.logo_url = null;
    busy(form.querySelector('[type=submit]'), async () => {
      try { await q(sb.from('organizations').update(v).eq('id', org.id)); await refreshOrg(); toast(t('common.saved')); go(`#/o/${encodeURIComponent(state.ctx.org.slug)}/settings`); }
      catch (err) { toastError(err); }
    });
  });

  el.querySelector('#reqMfa')?.addEventListener('change', async e => {
    try { await q(sb.from('organizations').update({ require_mfa: e.target.checked }).eq('id', org.id)); await refreshOrg(); toast(t('common.saved')); }
    catch (err) { e.target.checked = !e.target.checked; toastError(err); }
  });
  el.querySelector('#addCat')?.addEventListener('click', () => catForm(null, () => render(el)));
  el.querySelectorAll('[data-cat]').forEach(b => b.addEventListener('click', () => catForm(cats.find(c => c.id === b.dataset.cat), () => render(el))));
  el.querySelector('#delOrg')?.addEventListener('click', () => deleteOrg(org));
  publicPanel(el.querySelector('#pubPanel'), org).catch(toastError);
}

const SOCIALS = ['website', 'x', 'twitch', 'youtube', 'discord', 'instagram', 'tiktok', 'liquipedia'];
/** Adresse publique de la structure (ou d'une de ses équipes), partageable. */
export const publicUrl = (slug, teamId) => {
  const u = new URL('../p/', location.href.split('#')[0]);
  u.searchParams.set('o', slug);
  if (teamId) u.searchParams.set('t', teamId);
  return u.href;
};

async function publicPanel(box, org) {
  const [row] = await q(sb.from('organizations').select('public_enabled, public_bio, socials').eq('id', org.id).limit(1));
  const teams = await q(sb.from('teams').select('id, name, public_hidden, archived_at').eq('org_id', org.id).is('archived_at', null).order('sort'));
  const url = publicUrl(org.slug);
  const so = row?.socials || {};
  box.innerHTML = `<div class="panel__head"><h2>${esc(t('public.settings.title'))}</h2></div>
    <form class="panel__body form" id="pubForm" novalidate>
      <p class="faint small">${esc(t('public.settings.help'))}</p>
      <label class="check"><input type="checkbox" name="public_enabled"${row?.public_enabled ? ' checked' : ''}>${esc(t('public.settings.enable'))}</label>
      <div class="pub-link"${row?.public_enabled ? '' : ' hidden'}>
        <input class="input" readonly value="${esc(url)}" aria-label="${esc(t('public.settings.link'))}">
        <button type="button" class="btn" id="pubCopy">${icon('copy')}${esc(t('common.copy'))}</button>
        <a class="btn btn--ghost" href="${esc(url)}" target="_blank" rel="noopener">${icon('external')}${esc(t('public.settings.open'))}</a>
      </div>
      <label class="field"><span>${esc(t('public.settings.bio'))}</span><textarea name="public_bio" maxlength="600" rows="3" placeholder="${esc(t('public.settings.bio_ph'))}">${esc(row?.public_bio || '')}</textarea></label>
      <details class="sf-details pub-socials"${Object.keys(so).length ? '' : ''}><summary>${icon('link')}${esc(t('public.settings.socials'))}${Object.keys(so).length ? ` (${Object.keys(so).length})` : ''}</summary>
      <fieldset class="field"><legend class="sr-only">${esc(t('public.settings.socials'))}</legend>
        <div class="form__row">${SOCIALS.map(k => `<label class="field"><span>${esc(t(`public.social.${k}`))}</span>
          <input type="url" name="s_${k}" maxlength="200" placeholder="https://" value="${esc(so[k] || '')}"></label>`).join('')}</div></fieldset></details>
      ${teams.length ? `<fieldset class="field"><legend>${esc(t('public.settings.teams'))}</legend>
        <div class="stack" style="gap:6px">${teams.map(x => `<label class="check"><input type="checkbox" data-team="${esc(x.id)}"${x.public_hidden ? '' : ' checked'}>${esc(x.name)}</label>`).join('')}</div></fieldset>` : ''}
      <div class="row"><span class="spacer"></span><button class="btn btn--primary" type="submit">${esc(t('common.save'))}</button></div>
    </form>`;
  const form = box.querySelector('#pubForm');
  form.public_enabled.addEventListener('change', () => { box.querySelector('.pub-link').hidden = !form.public_enabled.checked; });
  box.querySelector('#pubCopy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(url); toast(t('common.copied')); } catch { /* ignore */ } });
  form.addEventListener('submit', e => {
    e.preventDefault();
    const socials = {};
    for (const k of SOCIALS) {
      const v = form[`s_${k}`].value.trim();
      if (!v) continue;
      if (!/^https:\/\/\S{4,200}$/i.test(v)) { form.querySelector('.pub-socials').open = true; form[`s_${k}`].focus(); return toast(t('public.settings.bad_link'), 'error'); }
      socials[k] = v;
    }
    busy(form.querySelector('[type=submit]'), async () => {
      try {
        await q(sb.from('organizations').update({ public_enabled: form.public_enabled.checked, public_bio: form.public_bio.value.trim() || null, socials }).eq('id', org.id));
        for (const cb of form.querySelectorAll('[data-team]')) {
          const tm = teams.find(x => x.id === cb.dataset.team);
          if (tm.public_hidden === cb.checked) await q(sb.from('teams').update({ public_hidden: !cb.checked }).eq('id', tm.id));
        }
        toast(t('common.saved'));
      } catch (err) { toastError(err); }
    });
  });
}

function catForm(c, onDone) {
  const m = openModal({
    title: c ? c.name : t('settings.add_category'),
    body: `<form class="form" id="cForm" novalidate><div class="form__row">
      <label class="field"><span>${esc(t('roles.name'))}</span><input name="name" required maxlength="30" value="${esc(c?.name || '')}" autofocus></label>
      <label class="field"><span>${esc(t('teams.color'))}</span><input type="color" name="color" value="${safeColor(c?.color, '#64748B')}"></label></div></form>`,
    footer: `${c ? `<button class="btn btn--danger" data-del>${icon('trash')}</button><span class="spacer"></span>` : ''}
      <button class="btn btn--ghost" data-close>${esc(t('common.cancel'))}</button><button class="btn btn--primary" data-ok>${esc(t('common.save'))}</button>`,
  });
  m.querySelector('[data-ok]').addEventListener('click', e => {
    const form = m.querySelector('#cForm'); if (!form.reportValidity()) return;
    const v = formData(form);
    busy(e.currentTarget, async () => {
      try {
        if (c) await q(sb.from('event_categories').update(v).eq('id', c.id));
        else await q(sb.from('event_categories').insert({ ...v, org_id: state.ctx.org.id, sort: 100 }));
        closeModal(); toast(t('common.saved')); onDone();
      } catch (err) { toastError(err); }
    });
  });
  m.querySelector('[data-del]')?.addEventListener('click', async () => {
    if (!await confirmDialog({ title: t('common.delete'), text: t('settings.delete_category', { name: c.name }), confirm: t('common.delete'), danger: true })) return;
    try { await q(sb.from('event_categories').delete().eq('id', c.id)); toast(t('common.deleted')); onDone(); } catch (err) { toastError(err); }
  });
}

function deleteOrg(org) {
  const m = openModal({
    title: t('settings.delete'),
    body: `<div class="stack"><p class="muted">${esc(t('settings.delete_confirm', { slug: org.slug }))}</p>
      <input class="input" id="slugConfirm" autocomplete="off" placeholder="${esc(org.slug)}"></div>`,
    footer: `<button class="btn btn--ghost" data-close>${esc(t('common.cancel'))}</button><button class="btn btn--danger" data-ok disabled>${esc(t('settings.delete'))}</button>`,
  });
  const input = m.querySelector('#slugConfirm'), ok = m.querySelector('[data-ok]');
  input.addEventListener('input', () => { ok.disabled = input.value.trim() !== org.slug; });
  ok.addEventListener('click', e => busy(e.currentTarget, async () => {
    try {
      await rpc('delete_organization', { p_org: org.id, p_confirm_slug: input.value.trim() });
      closeModal(); toast(t('settings.deleted'));
      try { localStorage.removeItem('etm_last_org'); } catch { /* ignore */ }
      await refreshOrg().catch(() => {});
      go('#/');
    } catch (err) { toastError(err); }
  }));
}

function timezones(cur) {
  let list = [];
  try { list = Intl.supportedValuesOf('timeZone'); } catch { list = ['Europe/Paris', 'Europe/London', 'America/New_York', 'America/Los_Angeles', 'Asia/Tokyo']; }
  if (!list.includes(cur)) list.unshift(cur);
  return list.map(z => `<option${z === cur ? ' selected' : ''}>${esc(z)}</option>`).join('');
}
