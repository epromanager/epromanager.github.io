// Connexion, inscription, mot de passe oublié, nouveau mot de passe
import { sb } from '../core/api.js';
import { t, getLocale } from '../core/i18n.js';
import { appUrl, esc, formData, busy, icon, toast, toastError } from '../core/ui.js';
import { CONFIG } from '../config.js';
import { afterAuth, go } from '../app.js';
import { verifiedTotp, verifyCode } from '../core/mfa.js';
import { legalHref, TERMS_VERSION } from '../core/legal.js';

// « J'accepte les {terms} et la {privacy} » avec de vrais liens
const legalText = key => esc(t(key))
  .replace('{terms}', `<a class="link" href="${legalHref('terms')}" target="_blank" rel="noopener">${esc(t('legal.terms'))}</a>`)
  .replace('{privacy}', `<a class="link" href="${legalHref('privacy')}" target="_blank" rel="noopener">${esc(t('legal.privacy'))}</a>`);

const sideHtml = () => `
  <div class="auth__side">
    <span class="brand"><svg class="brand__mark" viewBox="0 0 32 32" aria-hidden="true"><rect x="7.6" y="1.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/><rect x="13.6" y="1.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/><rect x="19.6" y="1.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/><rect x="7.6" y="7.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/><rect x="13.6" y="7.6" width="4.8" height="4.8" rx="1.2" fill="currentColor" fill-opacity=".2"/><rect x="19.6" y="7.6" width="4.8" height="4.8" rx="1.2" fill="currentColor" fill-opacity=".2"/><rect x="7.6" y="13.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/><rect x="13.6" y="13.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/><rect x="19.6" y="13.6" width="4.8" height="4.8" rx="1.2" fill="currentColor" fill-opacity=".2"/><rect x="7.6" y="19.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/><rect x="13.6" y="19.6" width="4.8" height="4.8" rx="1.2" fill="currentColor" fill-opacity=".2"/><rect x="19.6" y="19.6" width="4.8" height="4.8" rx="1.2" fill="currentColor" fill-opacity=".2"/><rect x="7.6" y="25.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/><rect x="13.6" y="25.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/><rect x="19.6" y="25.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/></svg>E-Team Manager</span>
    <div>
      <p class="auth__headline">${esc(t('auth.side.title'))}</p>
      <p>${esc(t('auth.side.text'))}</p>
    </div>
    <div class="auth__roster" aria-hidden="true">
      <div><i class="sw" style="--g:#FF4655"></i>Valorant · Main roster<small>5/5</small></div>
      <div><i class="sw" style="--g:#C89B3C"></i>League of Legends · Academy<small>${esc(t('auth.side.sample1'))}</small></div>
      <div><i class="sw" style="--g:#0E86F2"></i>Rocket League · 3v3<small>${esc(t('auth.side.sample2'))}</small></div>
    </div>
  </div>`;

const pwField = (name, label, auto) => `
  <label class="field"><span>${esc(label)}</span>
    <input type="password" name="${name}" required minlength="8" maxlength="72" autocomplete="${auto}"></label>`;

export async function render(el, r) {
  const kind = r.kind;
  const invite = r.query.get('invite');
  const discord = CONFIG.discordLogin ? `
    <button class="btn btn--block btn--lg btn--discord" type="button" id="discordBtn">${icon('discord')}${esc(t('auth.discord'))}</button>
    <p class="faint small auth__legal">${legalText('legal.discord_accept')}</p>
    <div class="divider">${esc(t('auth.or'))}</div>` : '';

  const forms = {
    login: `
      <h1 class="auth__title">${esc(t('auth.login.title'))}</h1>
      ${discord}
      <form class="form" id="authForm" novalidate>
        <label class="field"><span>${esc(t('auth.email'))}</span><input type="email" name="email" required autocomplete="email" autofocus></label>
        ${pwField('password', t('auth.password'), 'current-password')}
        <div class="row"><span class="spacer"></span><a class="link small" href="#/forgot">${esc(t('auth.login.forgot'))}</a></div>
        <button class="btn btn--primary btn--lg btn--block" type="submit">${esc(t('auth.login.submit'))}</button>
      </form>
      <p class="auth__alt">${esc(t('auth.login.no_account'))} <a href="#/signup${invite ? `?invite=${encodeURIComponent(invite)}` : ''}">${esc(t('auth.login.signup'))}</a></p>`,
    signup: `
      <h1 class="auth__title">${esc(t('auth.signup.title'))}</h1>
      ${discord}
      <form class="form" id="authForm" novalidate>
        <label class="field"><span>${esc(t('auth.display_name'))}</span><input name="display_name" required maxlength="40" autocomplete="nickname" autofocus></label>
        <label class="field"><span>${esc(t('auth.email'))}</span><input type="email" name="email" required autocomplete="email"></label>
        ${pwField('password', t('auth.password'), 'new-password')}
        <small class="faint">${esc(t('auth.password_rule'))}</small>
        <label class="check auth__terms"><input type="checkbox" name="terms" value="1" required><span>${legalText('legal.accept')}</span></label>
        <button class="btn btn--primary btn--lg btn--block" type="submit">${esc(t('auth.signup.submit'))}</button>
      </form>
      <p class="auth__alt">${esc(t('auth.signup.has_account'))} <a href="#/login${invite ? `?invite=${encodeURIComponent(invite)}` : ''}">${esc(t('auth.signup.login'))}</a></p>`,
    forgot: `
      <h1 class="auth__title">${esc(t('auth.forgot.title'))}</h1>
      <p class="muted">${esc(t('auth.forgot.text'))}</p>
      <form class="form" id="authForm" novalidate>
        <label class="field"><span>${esc(t('auth.email'))}</span><input type="email" name="email" required autocomplete="email" autofocus></label>
        <button class="btn btn--primary btn--lg btn--block" type="submit">${esc(t('auth.forgot.submit'))}</button>
      </form>
      <p class="auth__alt"><a href="#/login">${esc(t('auth.back_login'))}</a></p>`,
    mfa: `
      <h1 class="auth__title">${esc(t('auth.mfa.title'))}</h1>
      <p class="muted">${esc(t('auth.mfa.text'))}</p>
      <form class="form" id="authForm" novalidate>
        <label class="field"><span>${esc(t('auth.mfa.code'))}</span>
          <input name="code" required inputmode="numeric" pattern="[0-9 ]{6,7}" maxlength="7" autocomplete="one-time-code" autofocus class="otp"></label>
        <button class="btn btn--primary btn--lg btn--block" type="submit">${esc(t('auth.mfa.submit'))}</button>
      </form>
      <p class="auth__alt"><button class="link" type="button" id="mfaCancel">${esc(t('auth.mfa.cancel'))}</button></p>`,
    reset: `
      <h1 class="auth__title">${esc(t('auth.reset.title'))}</h1>
      <form class="form" id="authForm" novalidate>
        ${pwField('password', t('auth.reset.new_password'), 'new-password')}
        <small class="faint">${esc(t('auth.password_rule'))}</small>
        <button class="btn btn--primary btn--lg btn--block" type="submit">${esc(t('auth.reset.submit'))}</button>
      </form>`,
  };

  el.innerHTML = `<div class="auth">${sideHtml()}<div class="auth__main" id="authMain">${forms[kind] || forms.login}</div></div>`;
  const form = el.querySelector('#authForm');

  el.querySelector('#mfaCancel')?.addEventListener('click', async () => { await sb.auth.signOut(); location.hash = '#/login'; location.reload(); });

  // Connexion / inscription Discord : l'invitation éventuelle suit l'aller-retour, comme pour la confirmation d'e-mail
  el.querySelector('#discordBtn')?.addEventListener('click', e => busy(e.currentTarget, async () => {
    const { error } = await sb.auth.signInWithOAuth({ provider: 'discord', options: { redirectTo: appUrl(invite ? `?invite=${encodeURIComponent(invite)}` : ''), scopes: 'identify email' } });
    if (error) throw error;
  }).catch(toastError));

  form.addEventListener('submit', e => {
    e.preventDefault();
    if (!form.reportValidity()) return;
    const v = formData(form);
    busy(form.querySelector('[type=submit]'), async () => {
      try {
        if (kind === 'signup') {
          if (!strong(v.password)) return toast(t('auth.password_rule'), 'error');
          const { data, error } = await sb.auth.signUp({
            email: v.email, password: v.password,
            options: { data: { display_name: v.display_name, locale: getLocale(), terms_version: TERMS_VERSION, terms_accepted_at: new Date().toISOString() }, emailRedirectTo: appUrl(invite ? `?invite=${encodeURIComponent(invite)}` : '') },
          });
          if (error) throw error;
          if (!data.session) {
            el.querySelector('#authMain').innerHTML = `<h1 class="auth__title">${esc(t('auth.check_email.title'))}</h1>
              <p class="muted">${esc(t('auth.check_email.text', { email: v.email }))}</p>
              <a class="btn" href="#/login">${esc(t('auth.back_login'))}</a>`;
            return;
          }
          await afterAuth(invite ? `#/invite/${encodeURIComponent(invite)}` : null);
        } else if (kind === 'mfa') {
          const [factor] = await verifiedTotp();
          try { await verifyCode(factor.id, v.code); } catch { form.code.value = ''; form.code.focus(); return toast(t('auth.mfa.invalid'), 'error'); }
          await afterAuth();
        } else if (kind === 'forgot') {
          const { error } = await sb.auth.resetPasswordForEmail(v.email, { redirectTo: appUrl('#/reset') });
          if (error) throw error;
          toast(t('auth.forgot.sent'));
          go('#/login');
        } else if (kind === 'reset') {
          if (!strong(v.password)) return toast(t('auth.password_rule'), 'error');
          const { error } = await sb.auth.updateUser({ password: v.password });
          if (error) throw error;
          toast(t('auth.reset.done'));
          await afterAuth();
        } else {
          const { error } = await sb.auth.signInWithPassword({ email: v.email, password: v.password });
          if (error) throw error;
          await afterAuth(invite ? `#/invite/${encodeURIComponent(invite)}` : null);
        }
      } catch (err) {
        const m = String(err?.message || '');
        const key = /invalid login/i.test(m) ? 'invalid_credentials' : /already registered|already exists/i.test(m) ? 'already_registered'
          : /not confirmed/i.test(m) ? 'not_confirmed' : /rate limit|too many|security purposes/i.test(m) ? 'rate_limited'
          : /password/i.test(m) && /(short|least|weak|characters)/i.test(m) ? 'weak_password' : /expired|invalid.*(token|link)/i.test(m) ? 'link_expired' : null;
        if (key) toast(t(`auth.${key}`), 'error'); else toastError(err);
      }
    });
  });
}

// 8 caractères minimum, au moins une lettre et un chiffre
const strong = p => typeof p === 'string' && p.length >= 8 && /[a-z]/i.test(p) && /\d/.test(p);
