// ════════════════════════════════════════════════════════════════
// Premiers pas : deux petits tutoriels pour les nouveaux comptes.
//  • « welcome » : avant de créer sa structure, ce qui va se passer
//  • « tour »    : après la création, les différentes parties du logiciel (la rubrique du menu est mise en évidence)
// Un bouton « Passer » à chaque étape. Vu une fois : enregistré dans les préférences du compte.
// ════════════════════════════════════════════════════════════════
import { t } from './i18n.js';
import { state, savePrefs } from './store.js';
import { esc, icon, openModal, closeModal } from './ui.js';

// Les comptes créés avant les tutoriels ne les voient pas
const SINCE = Date.parse('2026-12-19T00:00:00Z');
const isNew = () => Date.parse(state.session?.user?.created_at || 0) >= SINCE;
const done = key => !!state.prefs?.onboarding?.[key];
const mark = key => savePrefs({ onboarding: { ...(state.prefs?.onboarding || {}), [key]: true } }).catch(() => {});

const WELCOME = [
  { ic: 'sparkle', key: 'w1' },
  { ic: 'shield', key: 'w2' },
  { ic: 'users', key: 'w3' },
  { ic: 'calendar', key: 'w4' },
];
const TOUR = [
  { ic: 'grid', key: 't1', nav: '.mode' },
  { ic: 'link', key: 't2', nav: '[data-key="invitations"], [data-key="members"]' },
  { ic: 'calendar', key: 't3', nav: '[data-key="planning"]' },
  { ic: 'clock', key: 't4', nav: '[data-key="availability"]' },
  { ic: 'layers', key: 't5', nav: '[data-key="compositions"], [data-key="pools"]' },
  { ic: 'chart', key: 't6', nav: '[data-key="stats"]' },
  { ic: 'swords', key: 't7', nav: '[data-key="scrims"]' },
  { ic: 'discord', key: 't8', nav: '[data-key="integrations"]' },
  { ic: 'help', key: 't9', nav: '#helpBtn, .topbar [href^="#/support"]' },
];

function run(name, steps, onEnd) {
  let i = 0;
  const unhighlight = () => document.querySelectorAll('.tour-hi').forEach(x => x.classList.remove('tour-hi'));
  const finish = () => { unhighlight(); mark(name); onEnd?.(); };
  const show = () => {
    const s = steps[i];
    unhighlight();
    if (s.nav) document.querySelectorAll(s.nav).forEach(x => { x.classList.add('tour-hi'); if (i && x.scrollIntoView) x.scrollIntoView({ block: 'nearest' }); });
    const last = i === steps.length - 1;
    const m = openModal({
      title: t(`tour.${name}.title`),
      body: `<div class="tour">
          <span class="tour__ic">${icon(s.ic)}</span>
          <div><h3>${esc(t(`tour.${s.key}.h`))}</h3><p>${esc(t(`tour.${s.key}.p`))}</p></div>
        </div>`,
      footer: `<button class="btn btn--ghost" data-skip>${esc(t('guide.skip'))}</button>
        <span class="guide__dots" aria-label="${esc(t('guide.step', { n: i + 1, total: steps.length }))}">${steps.map((_, j) => `<i class="${j === i ? 'on' : ''}"></i>`).join('')}</span>
        ${i ? `<button class="btn" data-prev>${esc(t('guide.prev'))}</button>` : ''}
        <button class="btn btn--primary" data-next>${esc(last ? t(`tour.${name}.end`) : t('guide.next'))}</button>`,
      onClose: () => finish(),
    });
    m.closest('.modal-back')?.classList.add('modal-back--tour');
    m.querySelector('[data-skip]').addEventListener('click', () => { closeModal(); finish(); });
    m.querySelector('[data-prev]')?.addEventListener('click', () => { i--; show(); });
    m.querySelector('[data-next]').addEventListener('click', () => { if (last) { closeModal(); finish(); } else { i++; show(); } });
  };
  show();
}

// Attendre qu'aucune autre fenêtre (note de version…) ne soit ouverte
function whenFree(fn, tries = 8) {
  if (!document.querySelector('.modal-back')) return fn();
  if (tries > 0) setTimeout(() => whenFree(fn, tries - 1), 1200);
}

/** Avant la création de la structure. */
export function maybeWelcome() {
  if (!state.session || !isNew() || done('welcome') || state.orgs.length) return;
  setTimeout(() => whenFree(() => run('welcome', WELCOME)), 300);
}

/** Dans la structure, juste après sa création. */
export function maybeTour() {
  if (!state.session || !isNew() || done('tour') || !state.ctx) return;
  setTimeout(() => whenFree(() => { if (!done('tour') && state.ctx) run('tour', TOUR.filter(s => !s.nav || document.querySelector(s.nav) || s.key === 't1')); }), 700);
}
