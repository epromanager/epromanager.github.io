// Guide « importer une partie personnalisée » (League of Legends) : l'API publique de Riot ne donne pas
// les parties personnalisées. On passe par le client LoL du joueur, avec l'outil gratuit Needlework.
import { t } from '../core/i18n.js';
import { esc, icon, openModal, closeModal } from '../core/ui.js';

export const NEEDLEWORK_URL = 'https://github.com/BlossomiShymae/Needlework.Net/releases';
export const DOTNET_URL = 'https://dotnet.microsoft.com/download/dotnet/8.0';
const SEEN = 'etm_guide_lol_custom';

export const guideSeen = () => { try { return localStorage.getItem(SEEN) === '1'; } catch { return true; } };

/** Ouvre le guide ; onDone est appelé à la fin (ou si l'utilisateur passe). */
export function lolCustomGuide(onDone) {
  try { localStorage.setItem(SEEN, '1'); } catch { /* ignore */ }
  const steps = [
    { title: t('guide.lol.s1_title'), body: `<p>${t('guide.lol.s1_p1')}</p><p>${t('guide.lol.s1_p2')}</p>
        <div class="guide__box"><strong>${esc(t('guide.lol.steps'))}</strong><ol>
          <li>${t('guide.lol.l1')}</li><li>${t('guide.lol.l2')}</li><li>${t('guide.lol.l3')}</li><li>${t('guide.lol.l4')}</li></ol></div>
        <p class="faint small">${esc(t('guide.lol.alt'))}</p>` },
    { title: t('guide.lol.s2_title'), body: `<p>${t('guide.lol.s2_p1')}</p>
        <a class="btn" href="${DOTNET_URL}" target="_blank" rel="noopener noreferrer">${icon('external')}${esc(t('guide.lol.s2_btn'))}</a>
        <p class="faint small">${esc(t('guide.lol.s2_hint'))}</p>` },
    { title: t('guide.lol.s3_title'), body: `<p>${t('guide.lol.s3_p1')}</p>
        <a class="btn btn--primary" href="${NEEDLEWORK_URL}" target="_blank" rel="noopener noreferrer">${icon('external')}${esc(t('guide.lol.s3_btn'))}</a>
        <p class="faint small">${esc(t('guide.lol.s3_hint'))}</p><p class="faint small">${esc(t('guide.lol.s3_indep'))}</p>` },
    { title: t('guide.lol.s4_title'), body: `<div class="guide__warn"><strong>${esc(t('guide.lol.s4_warn_t'))}</strong><p>${t('guide.lol.s4_warn')}</p></div>
        <ol class="guide__steps">${[1, 2, 3, 4, 5, 6, 7, 8].map(i => `<li>${t(`guide.lol.s4_${i}`)}</li>`).join('')}</ol>
        <p>${t('guide.lol.s4_end')}</p>` },
  ];
  let i = 0;
  const show = () => {
    const s = steps[i];
    const m = openModal({
      title: s.title, wide: true,
      body: `<div class="guide">${s.body}</div>`,
      footer: `<button class="btn btn--ghost" data-skip>${esc(t('guide.skip'))}</button>
        <span class="guide__dots" aria-label="${esc(t('guide.step', { n: i + 1, total: steps.length }))}">${steps.map((_, j) => `<i class="${j === i ? 'on' : ''}"></i>`).join('')}</span>
        ${i ? `<button class="btn" data-prev>${esc(t('guide.prev'))}</button>` : ''}
        <button class="btn btn--primary" data-next>${esc(i === steps.length - 1 ? t('guide.import_now') : t('guide.next'))}</button>`,
    });
    m.querySelector('[data-skip]').addEventListener('click', () => { closeModal(); onDone?.(); });
    m.querySelector('[data-prev]')?.addEventListener('click', () => { i--; show(); });
    m.querySelector('[data-next]').addEventListener('click', () => { if (i < steps.length - 1) { i++; show(); } else { closeModal(); onDone?.(); } });
  };
  show();
}
