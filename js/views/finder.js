// Recherche de scrims et de joueurs, par jeu (en développement).
// Une équipe LoL ne verra que des équipes et joueurs LoL, une équipe Valorant que du Valorant, etc.
import { t } from '../core/i18n.js';
import { teamById } from '../core/store.js';
import { esc, icon, gameMark } from '../core/ui.js';

const PERKS = {
  scrims: ['level', 'slots', 'planning', 'results'],
  players: ['roles', 'rank', 'trial', 'roster'],
};

export async function render(el, r) {
  const team = teamById(r.teamId);
  const kind = r.name === 'players' ? 'players' : 'scrims';
  const g = team.game;
  el.innerHTML = `
    <div class="page">
      <div class="page-head"><div><h1>${esc(t(`nav.team.${kind}`))}</h1><p>${esc(t(`finder.${kind}.subtitle`, { game: g.name }))}</p></div></div>
      <section class="soon">
        <div class="soon__mark">${gameMark(g, 56)}</div>
        <span class="soon__badge">${icon('clock')}${esc(t('finder.soon'))}</span>
        <h2>${esc(t(`finder.${kind}.title`, { game: g.name }))}</h2>
        <p class="soon__lead">${esc(t(`finder.${kind}.lead`, { game: g.name }))}</p>
        <ul class="soon__list">${PERKS[kind].map(k => `<li>${icon('tick')}<span>${esc(t(`finder.${kind}.perk.${k}`, { game: g.name }))}</span></li>`).join('')}</ul>
        <p class="faint small">${esc(t('finder.notify'))}</p>
      </section>
    </div>`;
}
