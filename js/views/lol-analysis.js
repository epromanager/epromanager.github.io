// Analyse d'équipe League of Legends : économie, agression, vision et répartition par poste.
// Données : parties importées (replay .rofl, JSON de l'API Riot ou du client).
import { t } from '../core/i18n.js';
import { esc, icon } from '../core/ui.js';

const ROLES = ['top', 'jungle', 'mid', 'adc', 'support'];
const RADARS = [
  { key: 'gold_pct', unit: '%', max: 30 },
  { key: 'dmg_pct', unit: '%', max: 35 },
  { key: 'kp_pct', unit: '%', max: 100 },
  { key: 'pinks', unit: '', max: 8 },
];

const n = (v, unit = '') => (v == null ? '—' : `${Number(v).toLocaleString(undefined, { maximumFractionDigits: 1 })}${unit}`);

/** Radar à 5 branches (un poste par branche), valeurs ramenées sur une échelle fixe. */
function radar(a, def) {
  const W = 300, H = 250, CX = W / 2, CY = 128, R = 72;
  const vals = ROLES.map(r => a.roles?.[r]?.[def.key] ?? null);
  const top = Math.max(def.max, ...vals.filter(v => v != null));
  const pt = (i, f) => {
    const ang = -Math.PI / 2 + (i * 2 * Math.PI) / ROLES.length;
    return [CX + Math.cos(ang) * R * f, CY + Math.sin(ang) * R * f];
  };
  const ring = f => ROLES.map((_, i) => pt(i, f).map(x => x.toFixed(1)).join(',')).join(' ');
  const shape = vals.map((v, i) => pt(i, Math.max(0.04, (v || 0) / top)).map(x => x.toFixed(1)).join(',')).join(' ');
  const labels = ROLES.map((r, i) => {
    const [x, y0] = pt(i, 1.24);
    const y = y0 < CY - R ? y0 - 10 : y0;
    const anchor = x < CX - 8 ? 'end' : x > CX + 8 ? 'start' : 'middle';
    return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anchor}" dominant-baseline="middle">
      <tspan class="radar__role">${esc(t(`lol.role.${r}`))}</tspan><tspan class="radar__val" x="${x.toFixed(1)}" dy="13">${esc(n(vals[i], def.unit))}</tspan></text>`;
  }).join('');
  return `<figure class="radar">
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t(`lol.radar.${def.key}`))} : ${esc(ROLES.map((r, i) => `${t(`lol.role.${r}`)} ${n(vals[i], def.unit)}`).join(', '))}">
        ${[0.25, 0.5, 0.75, 1].map(f => `<polygon class="radar__grid" points="${ring(f)}"/>`).join('')}
        ${ROLES.map((_, i) => { const [x, y] = pt(i, 1); return `<line class="radar__axis" x1="${CX}" y1="${CY}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}"/>`; }).join('')}
        <polygon class="radar__shape" points="${shape}"/>
        ${vals.map((v, i) => { const [x, y] = pt(i, Math.max(0.04, (v || 0) / top)); return `<circle class="radar__dot" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3"/>`; }).join('')}
        ${labels}
      </svg>
      <figcaption>${esc(t(`lol.radar.${def.key}`))}</figcaption>
    </figure>`;
}

const card = (title, ic, rows) => `<section class="lol-card">
    <h3>${icon(ic)}${esc(title)}</h3>
    <dl>${rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
  </section>`;

/** Bloc d'analyse (vide si aucune partie importée avec statistiques). */
export function lolAnalysis(a) {
  if (!a || !a.games) {
    return `<section class="panel lol"><div class="panel__head"><h2>${esc(t('lol.title'))}</h2></div>
      <div class="panel__body"><p class="faint">${esc(t('lol.empty'))}</p></div></section>`;
  }
  return `<section class="panel lol">
    <div class="panel__head"><h2>${esc(t('lol.title'))}</h2><span class="faint small">${esc(t('lol.games', { n: a.games, w: a.wins, l: a.losses, m: n(a.avg_minutes) }))}</span></div>
    <div class="panel__body">
      <div class="lol-cards">
        ${card(t('lol.economy'), 'trophy', [[t('lol.gold_min'), n(a.gold_per_min)], [t('lol.cs_min'), n(a.cs_per_min)], [t('lol.first_tower'), n(a.first_tower_pct, '%')]])}
        ${card(t('lol.aggression'), 'target', [[t('lol.dmg_min'), n(a.dmg_per_min)], [t('lol.kills'), n(a.kills)], [t('lol.deaths'), n(a.deaths)], [t('lol.assists'), n(a.assists)]])}
        ${card(t('lol.vision'), 'eye', [[t('lol.vision_score'), n(a.vision)], [t('lol.vision_min'), n(a.vision_per_min)]])}
      </div>
      ${Object.keys(a.roles || {}).length ? `<h3 class="section-title">${esc(t('lol.by_role'))}</h3>
        <div class="radars">${RADARS.map(d => radar(a, d)).join('')}</div>
        <table class="role-table"><thead><tr><th scope="col">${esc(t('lol.role_col'))}</th>${RADARS.map(d => `<th scope="col">${esc(t(`lol.short.${d.key}`))}</th>`).join('')}</tr></thead>
          <tbody>${ROLES.map(r => `<tr><td>${esc(t(`lol.role.${r}`))}</td>${RADARS.map(d => `<td>${esc(n(a.roles?.[r]?.[d.key], d.unit))}</td>`).join('')}</tr>`).join('')}</tbody></table>` : `<p class="faint small">${esc(t('lol.no_roles'))}</p>`}
    </div></section>`;
}
