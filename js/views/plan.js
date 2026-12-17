// Offre, usage et facturation de la structure (paywall prêt, désactivé par défaut)
import { sb, q } from '../core/api.js';
import { t, fmt } from '../core/i18n.js';
import { state } from '../core/store.js';
import { esc, icon, loading } from '../core/ui.js';
import { startCheckout } from '../core/billing.js';

// Fonctionnalités affichées dans la comparaison (ordre d'affichage)
export const FEATURE_KEYS = ['custom_roles', 'team_scoped_roles', 'advanced_stats', 'activity_log', 'branding', 'best_slot_finder', 'attendance', 'documents', 'priority_support'];
export const LIMIT_KEYS = ['max_teams', 'max_members', 'history_days'];
// Inclus dans toutes les offres (affiché en tête de comparaison)
const ALWAYS = ['planning', 'availability', 'compositions', 'discord', 'mfa', 'imports'];

export async function render(el) {
  el.innerHTML = `<div class="page">${loading()}</div>`;
  const plans = await q(sb.from('plans').select('*').eq('is_public', true).order('sort'));
  const ctx = state.ctx;
  const paywall = ctx.paywall_enabled;
  let period = 'year';
  const limVal = v => (v === null || v === undefined ? t('plans.unlimited') : fmt.number(v));
  const saving = (() => {
    const p = plans.find(x => x.price_monthly_cents && x.price_yearly_cents);
    return p ? Math.round((1 - p.price_yearly_cents / (p.price_monthly_cents * 12)) * 100) : 0;
  })();

  const usage = [['max_teams', 'teams'], ['max_members', 'members']].map(([k, u]) => {
    const max = paywall ? ctx.plan.limits[k] : null;
    const used = ctx.usage[u];
    const pct = max ? Math.min(100, Math.round(used / max * 100)) : 0;
    return `<div class="usage"><div class="row"><span class="spacer">${esc(t(`plans.limits.${k}`))}</span><span class="num">${used} / ${esc(max == null ? '∞' : max)}</span></div>
      <div class="usage__bar${pct >= 90 ? ' usage__bar--hot' : ''}"><i style="width:${max ? pct : 3}%"></i></div></div>`;
  }).join('');

  const price = p => {
    if (!p.price_monthly_cents) return `<div class="plan__price">${esc(t('plans.free'))}</div><p class="plan__sub">${esc(t('plans.forever'))}</p>`;
    const monthly = period === 'year' && p.price_yearly_cents ? p.price_yearly_cents / 12 : p.price_monthly_cents;
    return `<div class="plan__price">${esc(fmt.money(Math.round(monthly), p.currency))} <small>${esc(t('plans.per_month'))}</small></div>
      <p class="plan__sub">${esc(period === 'year' && p.price_yearly_cents ? t('plans.billed_yearly', { total: fmt.money(p.price_yearly_cents, p.currency) }) : t('plans.billed_monthly'))}</p>`;
  };

  function draw() {
    el.innerHTML = `
      <div class="page">
        <div class="page-head"><div><h1>${esc(t('plans.title'))}</h1><p>${esc(t('plans.subtitle'))}</p></div></div>
        ${paywall ? '' : `<p class="note note--accent" style="margin-bottom:16px">${icon('sparkle')} ${esc(t('plans.free_now'))}</p>`}

        <section class="panel" style="margin-bottom:22px"><div class="panel__body planbar">
          <div><p class="faint small" style="margin:0">${esc(t('plans.current'))}</p><p class="planbar__name">${esc(ctx.plan.name)}</p>
            <p class="faint small" style="margin:0">${esc(paywall ? t('plans.renews_never') : t('plans.early_access'))}</p></div>
          ${usage}
        </div></section>

        <div class="period">
          <div class="seg" role="radiogroup" aria-label="${esc(t('plans.period'))}">
            <button data-p="month" class="${period === 'month' ? 'active' : ''}" role="radio" aria-checked="${period === 'month'}">${esc(t('plans.monthly'))}</button>
            <button data-p="year" class="${period === 'year' ? 'active' : ''}" role="radio" aria-checked="${period === 'year'}">${esc(t('plans.yearly'))}</button>
          </div>
          ${saving ? `<span class="pill pill--ok">${esc(t('plans.save', { n: saving }))}</span>` : ''}
        </div>

        <div class="plans">${plans.map(p => {
          const cur = p.id === ctx.org.plan_id, rec = p.id === 'pro';
          return `<div class="plan${cur ? ' current' : ''}${rec ? ' plan--rec' : ''}">
            ${rec ? `<span class="plan__flag">${esc(t('plans.recommended'))}</span>` : ''}
            <div><h3>${esc(p.name)}</h3><p class="muted small">${esc(t(`plans.tagline.${p.id}`))}</p></div>
            ${price(p)}
            <ul>${LIMIT_KEYS.map(k => `<li class="on">${icon('tick')}<span>${p.limits[k] == null ? `<b>${esc(t(`plans.unlimited_x.${k}`))}</b>` : `<b>${esc(fmt.number(p.limits[k]))}</b> ${esc(t(`plans.limits_short.${k}`))}`}</span></li>`).join('')}
              ${FEATURE_KEYS.filter(k => p.features[k]).slice(0, 5).map(k => `<li class="on">${icon('tick')}<span>${esc(t(`plans.features.${k}`))}</span></li>`).join('')}</ul>
            <div style="margin-top:auto">${cur
              ? `<button class="btn btn--block" disabled>${esc(t('plans.your_plan'))}</button>`
              : `<button class="btn btn--block${p.sort > ctx.plan.sort ? ' btn--primary' : ''}" data-plan="${esc(p.id)}"${paywall ? '' : ' disabled'}>${esc(paywall ? t(p.sort > ctx.plan.sort ? 'plans.upgrade_to' : 'plans.downgrade_to', { name: p.name }) : t('plans.soon'))}</button>`}</div>
          </div>`;
        }).join('')}</div>

        <section class="panel" style="margin-top:22px"><div class="panel__head"><h2>${esc(t('plans.compare'))}</h2></div>
          <div class="table-wrap"><table class="table ctable">
            <thead><tr><th></th>${plans.map(p => `<th class="${p.id === ctx.org.plan_id ? 'cur' : ''}">${esc(p.name)}</th>`).join('')}</tr></thead>
            <tbody>
              <tr class="ctable__group"><td colspan="${plans.length + 1}">${esc(t('plans.group_limits'))}</td></tr>
              ${LIMIT_KEYS.map(k => `<tr><td>${esc(t(`plans.limits.${k}`))}</td>${plans.map(p => `<td class="num">${esc(limVal(p.limits[k]))}</td>`).join('')}</tr>`).join('')}
              <tr class="ctable__group"><td colspan="${plans.length + 1}">${esc(t('plans.group_included'))}</td></tr>
              ${ALWAYS.map(k => `<tr><td>${esc(t(`plans.always.${k}`))}</td>${plans.map(() => `<td>${icon('tick', 'yes')}</td>`).join('')}</tr>`).join('')}
              <tr class="ctable__group"><td colspan="${plans.length + 1}">${esc(t('plans.group_features'))}</td></tr>
              ${FEATURE_KEYS.map(k => `<tr><td>${esc(t(`plans.features.${k}`))}</td>${plans.map(p => `<td>${p.features[k] ? icon('tick', 'yes') : `<span class="no" aria-label="${esc(t('plans.not_included'))}">—</span>`}</td>`).join('')}</tr>`).join('')}
            </tbody></table></div></section>

        <div class="grid grid--2" style="margin-top:16px">
          <section class="panel"><div class="panel__head"><h2>${esc(t('plans.billing'))}</h2></div>
            <div class="panel__body stack">
              <div class="kvs"><div><span>${esc(t('plans.payment_method'))}</span><strong>${esc(t('plans.no_payment_method'))}</strong></div>
                <div><span>${esc(t('plans.invoices'))}</span><strong>${esc(t('plans.no_invoices'))}</strong></div></div>
              <p class="faint small" style="margin:0">${esc(t('plans.billing_help'))}</p>
            </div></section>
          <section class="panel"><div class="panel__head"><h2>${esc(t('plans.faq'))}</h2></div>
            <div class="faq">${['change', 'limits', 'data'].map(k => `<details class="faq__item"><summary><span>${esc(t(`plans.faq_q.${k}`))}</span>${icon('chevronDown')}</summary><p>${esc(t(`plans.faq_a.${k}`))}</p></details>`).join('')}</div>
            <div class="panel__body" style="padding-top:0"><a class="btn btn--ghost btn--sm" href="#/support/tickets/new?cat=billing">${icon('message')}${esc(t('plans.contact'))}</a></div></section>
        </div>
      </div>`;
    el.querySelectorAll('[data-p]').forEach(b => b.addEventListener('click', () => { period = b.dataset.p; draw(); }));
    el.querySelectorAll('[data-plan]').forEach(b => b.addEventListener('click', () => startCheckout(ctx.org.id, b.dataset.plan, period)));
  }
  draw();
}
