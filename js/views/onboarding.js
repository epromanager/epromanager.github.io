// Création d'une structure + premières équipes : #/new
import { sb, q, rpc } from '../core/api.js';
import { t, getLocale } from '../core/i18n.js';
import { esc, safeColor, gameMark, formData, busy, toast, toastError, loading } from '../core/ui.js';
import { state, loadOrgs } from '../core/store.js';
import { go } from '../app.js';

export const ACCENTS = ['#FF6B1A', '#FF4655', '#7C5CFF', '#F5C518', '#2BD47D', '#13C2C2', '#3B82F6', '#E64CB4', '#E8EAF4'];

export async function render(el) {
  el.innerHTML = `<div class="page">${loading()}</div>`;
  const games = await q(sb.from('games').select('id, slug, name, short_name, color').is('org_id', null).eq('is_active', true).order('sort'));
  const first = !state.orgs.length;

  el.innerHTML = `
    <div class="page"><div class="onb">
      <h1>${esc(t(first ? 'onboarding.title_first' : 'onboarding.title'))}</h1>
      <p>${esc(t('onboarding.subtitle'))}</p>
      <form class="form panel" id="orgForm" novalidate><div class="panel__body form">
        <div class="form__row">
          <label class="field"><span>${esc(t('onboarding.name'))}</span>
            <input name="name" required minlength="2" maxlength="60" placeholder="${esc(t('onboarding.name_ph'))}" value="${esc(sessionStorage.getItem('etm_org_draft') || '')}" autofocus></label>
          <label class="field"><span>${esc(t('onboarding.tag'))}</span>
            <input name="tag" maxlength="6" pattern="[A-Za-z0-9]{1,6}" placeholder="KNS"><small>${esc(t('onboarding.tag_help'))}</small></label>
        </div>
        <div class="field"><span>${esc(t('onboarding.color'))}</span>
          <div class="swatches">${ACCENTS.map((c, i) => `
            <label><input type="radio" name="accent" value="${c}"${i === 0 ? ' checked' : ''} aria-label="${c}"><span style="--c:${c}"></span></label>`).join('')}</div></div>
        <div class="field"><span>${esc(t('onboarding.games'))}</span>
          <small>${esc(t('onboarding.games_help'))}</small>
          <div class="game-pick">${games.map(g => `
            <label style="--g:${safeColor(g.color)}"><input type="checkbox" name="games" value="${esc(g.id)}" data-multi>${gameMark(g, 28)}${esc(g.name)}</label>`).join('')}</div></div>
        <div class="row"><span class="spacer"></span>
          <button class="btn btn--primary btn--lg" type="submit">${esc(t('onboarding.submit'))}</button></div>
      </div></form>
    </div></div>`;

  const form = el.querySelector('#orgForm');
  form.addEventListener('submit', e => {
    e.preventDefault();
    if (!form.reportValidity()) return;
    const v = formData(form);
    busy(form.querySelector('[type=submit]'), async () => {
      try {
        const orgId = await rpc('create_organization', { p_name: v.name, p_tag: v.tag, p_locale: getLocale(), p_accent: v.accent });
        sessionStorage.removeItem('etm_org_draft');
        const picked = games.filter(g => (v.games || []).includes(g.id));
        if (picked.length) {
          await q(sb.from('teams').insert(picked.map((g, i) => ({
            org_id: orgId, game_id: g.id, sort: i,
            name: `${v.name} ${g.short_name || g.name}`.slice(0, 50),
          }))));
        }
        await loadOrgs();
        const org = state.orgs.find(o => o.id === orgId);
        toast(t('onboarding.created', { name: v.name }));
        go(`#/o/${encodeURIComponent(org.slug)}/admin/overview`);
      } catch (err) { toastError(err); }
    });
  });
}
