// ════════════════════════════════════════════════════════════════
// Pages publiques : /p/?o=<structure>  et  /p/?o=<structure>&t=<équipe>
// Lecture seule, sans compte. La structure choisit d'ouvrir sa page (Réglages → Page publique)
// et quelles équipes y figurent. Aucune adresse e-mail ni donnée privée n'est exposée :
// noms, pseudos, postes, bilans et matchs enregistrés seulement.
// ════════════════════════════════════════════════════════════════
import { createClient } from './vendor/supabase.js';
import { CONFIG } from './config.js';

const FR = {
  loading: 'Chargement…', notFound: 'Page introuvable', notFoundText: "Cette structure n'existe pas ou n'a pas ouvert sa page publique.",
  home: "Découvrir E-Team Manager", teams: 'Équipes', members: 'membres', players: 'joueurs', since: 'Sur E-Team Manager depuis',
  record: 'Bilan', wins: 'V', losses: 'D', winrate: 'Victoires', played: 'Matchs', form: 'Forme', noMatch: 'Aucun match enregistré pour le moment.',
  roster: 'Effectif', staff: 'Staff', results: 'Derniers résultats', upcoming: 'Prochains matchs', maps: 'Par map', back: 'Toutes les équipes',
  share: 'Partager', copied: 'Lien copié', noRoster: "L'effectif n'est pas encore renseigné.", vs: 'vs', viewTeam: "Voir l'équipe", noTeam: 'Aucune équipe publique.',
  role: { player: 'Titulaire', substitute: 'Remplaçant', coach: 'Coach', analyst: 'Analyste', manager: 'Manager', staff: 'Staff' },
  kind: { scrim: 'Scrim', official: 'Officiel', tournament: 'Tournoi', training: 'Entraînement' },
  made: 'Page propulsée par', cta: 'Gérez votre équipe gratuitement',
  social: { website: 'Site web', x: 'X', twitch: 'Twitch', youtube: 'YouTube', discord: 'Discord', instagram: 'Instagram', tiktok: 'TikTok', liquipedia: 'Liquipedia' },
};
const EN = {
  loading: 'Loading…', notFound: 'Page not found', notFoundText: "This organization doesn't exist or hasn't opened its public page.",
  home: 'Discover E-Team Manager', teams: 'Teams', members: 'members', players: 'players', since: 'On E-Team Manager since',
  record: 'Record', wins: 'W', losses: 'L', winrate: 'Win rate', played: 'Matches', form: 'Form', noMatch: 'No match recorded yet.',
  roster: 'Roster', staff: 'Staff', results: 'Latest results', upcoming: 'Upcoming matches', maps: 'By map', back: 'All teams',
  share: 'Share', copied: 'Link copied', noRoster: 'The roster has not been filled in yet.', vs: 'vs', viewTeam: 'View team', noTeam: 'No public team.',
  role: { player: 'Starter', substitute: 'Substitute', coach: 'Coach', analyst: 'Analyst', manager: 'Manager', staff: 'Staff' },
  kind: { scrim: 'Scrim', official: 'Official', tournament: 'Tournament', training: 'Training' },
  made: 'Page powered by', cta: 'Manage your team for free',
  social: { website: 'Website', x: 'X', twitch: 'Twitch', youtube: 'YouTube', discord: 'Discord', instagram: 'Instagram', tiktok: 'TikTok', liquipedia: 'Liquipedia' },
};
const LANG = (navigator.language || 'en').toLowerCase().startsWith('fr') ? 'fr' : 'en';
const L = LANG === 'fr' ? FR : EN;
document.documentElement.lang = LANG;

const root = document.getElementById('pub');
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };
const esc = v => String(v ?? '').replace(/[&<>"'`]/g, c => ESC[c]);
const color = (c, fb = '#FF6B1A') => (/^#[0-9a-f]{6}$/i.test(String(c || '')) ? c : fb);
const httpsUrl = u => { try { const x = new URL(u); return x.protocol === 'https:' ? x.href : null; } catch { return null; } };
const logoBase = new URL('../assets/games/logos/', import.meta.url).href;
const GAME_LOGOS = new Set(['league-of-legends', 'valorant', 'counter-strike-2', 'overwatch-2', 'rainbow-six-siege', 'apex-legends', 'rocket-league']);
const dateFmt = new Intl.DateTimeFormat(LANG, { day: 'numeric', month: 'short' });
const dateTimeFmt = new Intl.DateTimeFormat(LANG, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const monthFmt = new Intl.DateTimeFormat(LANG, { month: 'long', year: 'numeric' });
const pct = (a, b) => (b ? Math.round((a / b) * 100) : null);
const initials = s => String(s || '?').replace(/[^\p{L}\p{N} ]/gu, '').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';
const rgb = hex => { const h = color(hex).slice(1); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)).join(' '); };

const params = new URLSearchParams(location.search);
const slug = (params.get('o') || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 60);
const teamId = /^[0-9a-f-]{36}$/i.test(params.get('t') || '') ? params.get('t') : null;

const ok = !CONFIG.supabaseUrl.startsWith('__') && !CONFIG.supabaseAnonKey.startsWith('__');
const sb = ok ? createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey, { auth: { persistSession: false, autoRefreshToken: false } }) : null;

function mark(o, cls, size) {
  const src = httpsUrl(o.logo_url);
  return src
    ? `<img class="${cls}" src="${esc(src)}" alt="" width="${size}" height="${size}" loading="lazy" referrerpolicy="no-referrer">`
    : `<span class="${cls} ${cls}--txt" aria-hidden="true">${esc(o.tag || initials(o.name))}</span>`;
}
const gameLogo = g => (GAME_LOGOS.has(g.slug) ? `<img class="g-logo" src="${logoBase}${esc(g.slug)}.svg" alt="" width="20" height="20">` : '');
const formDots = form => `<span class="form" aria-label="${esc(L.form)} : ${esc((form || []).join(' '))}">${(form || []).map(r => `<i class="form__${r === 'W' ? 'w' : r === 'L' ? 'l' : 'd'}">${esc(r === 'W' ? L.wins : r === 'L' ? L.losses : '–')}</i>`).join('')}</span>`;

function shareBtn(title) {
  return `<button class="pub-share" type="button" data-share="${esc(title)}"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></svg>${esc(L.share)}</button>`;
}
function bindShare() {
  root.querySelectorAll('[data-share]').forEach(b => b.addEventListener('click', async () => {
    const data = { title: b.dataset.share, url: location.href };
    try {
      if (navigator.share) await navigator.share(data);
      else { await navigator.clipboard.writeText(location.href); b.lastChild.textContent = L.copied; setTimeout(() => { b.lastChild.textContent = L.share; }, 1800); }
    } catch { /* partage annulé */ }
  }));
}

function socials(s) {
  const items = Object.entries(s || {}).map(([k, v]) => [k, httpsUrl(v)]).filter(([k, v]) => v && L.social[k]);
  return items.length ? `<ul class="socials">${items.map(([k, v]) => `<li><a href="${esc(v)}" target="_blank" rel="noopener noreferrer nofollow">${esc(L.social[k])}</a></li>`).join('')}</ul>` : '';
}

const foot = () => `<footer class="pub-foot"><span>${esc(L.made)}</span>
  <a href="../${LANG === 'fr' ? 'fr/' : ''}" class="pub-foot__brand">E-Team Manager</a><a class="pub-foot__cta" href="../app/#/signup">${esc(L.cta)}</a></footer>`;

function setMeta(title, desc) {
  document.title = title;
  document.querySelector('meta[name=description]')?.setAttribute('content', desc);
}

function orgPage(o) {
  const teams = o.teams || [];
  const byGame = new Map();
  for (const t of teams) { if (!byGame.has(t.game.slug)) byGame.set(t.game.slug, { game: t.game, list: [] }); byGame.get(t.game.slug).list.push(t); }
  const totals = teams.reduce((a, t) => ({ w: a.w + (t.record?.wins || 0), p: a.p + (t.record?.played || 0) }), { w: 0, p: 0 });
  setMeta(`${o.name} — ${L.teams} · E-Team Manager`, o.bio || o.description || `${o.name} · ${teams.length} ${L.teams.toLowerCase()}`);
  return `
    <header class="hero">
      <div class="hero__in">
        ${mark(o, 'hero__logo', 112)}
        <div class="hero__txt">
          ${o.tag ? `<p class="hero__tag">${esc(o.tag)}</p>` : ''}
          <h1>${esc(o.name)}</h1>
          ${o.bio || o.description ? `<p class="hero__bio">${esc(o.bio || o.description)}</p>` : ''}
          ${socials(o.socials)}
        </div>
        ${shareBtn(o.name)}
      </div>
      <dl class="hero__stats">
        <div><dt>${esc(L.teams)}</dt><dd>${teams.length}</dd></div>
        <div><dt>${esc(L.members[0].toUpperCase() + L.members.slice(1))}</dt><dd>${o.members}</dd></div>
        <div><dt>${esc(L.played)}</dt><dd>${totals.p}</dd></div>
        <div><dt>${esc(L.winrate)}</dt><dd>${totals.p ? `${pct(totals.w, totals.p)}%` : '—'}</dd></div>
      </dl>
    </header>
    <main class="wrap">
      ${teams.length ? [...byGame.values()].map(({ game, list }) => `
        <section class="game" style="--g:${esc(color(game.color))}">
          <h2 class="game__h">${gameLogo(game)}<span>${esc(game.name)}</span></h2>
          <div class="cards">${list.map(t => teamCard(o, t)).join('')}</div>
        </section>`).join('') : `<p class="muted">${esc(L.noTeam)}</p>`}
      <p class="since">${esc(L.since)} ${esc(monthFmt.format(new Date(o.created_at)))}</p>
    </main>`;
}

function teamCard(o, t) {
  const r = t.record || {};
  const href = `?o=${encodeURIComponent(o.slug)}&t=${encodeURIComponent(t.id)}`;
  return `<a class="card" href="${esc(href)}" style="--c:${esc(color(t.color, color(t.game.color)))}">
      <div class="card__top">${mark(t, 'card__logo', 52)}<div><h3>${esc(t.name)}</h3><p>${t.players} ${esc(L.players)}</p></div></div>
      <div class="card__rec">
        <span class="rec"><b>${r.wins || 0}</b>${esc(L.wins)} <b>${r.losses || 0}</b>${esc(L.losses)}</span>
        ${formDots(r.form)}
      </div>
      <span class="card__go">${esc(L.viewTeam)}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></span>
    </a>`;
}

function teamPage(d) {
  const { org: o, team: t, roster = [], record: r = {}, maps = [], matches = [], upcoming = [] } = d;
  const starters = roster.filter(p => p.team_role === 'player' || p.team_role === 'substitute');
  const staff = roster.filter(p => !(p.team_role === 'player' || p.team_role === 'substitute'));
  const wr = pct(r.wins || 0, r.played || 0);
  setMeta(`${t.name} — ${o.name} · ${t.game.name}`, `${t.name} (${o.name}) · ${t.game.name} · ${starters.map(p => p.name).join(', ')}`);
  const person = p => `<li class="pl">
      ${httpsUrl(p.avatar_url) ? `<img class="pl__av" src="${esc(httpsUrl(p.avatar_url))}" alt="" width="64" height="64" loading="lazy" referrerpolicy="no-referrer">` : `<span class="pl__av pl__av--txt" aria-hidden="true">${esc(initials(p.name))}</span>`}
      <strong>${esc(p.name)}</strong>
      <span>${esc(p.position || L.role[p.team_role] || '')}</span>
      ${p.team_role === 'substitute' ? `<em>${esc(L.role.substitute)}</em>` : ''}
    </li>`;
  return `
    <header class="hero hero--team" style="--g:${esc(color(t.game.color))}">
      <div class="hero__in">
        <a class="crumb" href="?o=${encodeURIComponent(o.slug)}">${mark(o, 'crumb__logo', 24)}<span>${esc(o.name)}</span></a>
        ${mark(t, 'hero__logo', 112)}
        <div class="hero__txt">
          <p class="hero__tag">${gameLogo(t.game)}${esc(t.game.name)}</p>
          <h1>${esc(t.name)}</h1>
          ${t.description ? `<p class="hero__bio">${esc(t.description)}</p>` : ''}
        </div>
        ${shareBtn(`${t.name} — ${o.name}`)}
      </div>
      <dl class="hero__stats">
        <div><dt>${esc(L.played)}</dt><dd>${r.played || 0}</dd></div>
        <div><dt>${esc(L.record)}</dt><dd>${r.wins || 0}<small>${esc(L.wins)}</small> ${r.losses || 0}<small>${esc(L.losses)}</small></dd></div>
        <div><dt>${esc(L.winrate)}</dt><dd>${wr == null ? '—' : `${wr}%`}</dd></div>
        <div><dt>${esc(L.form)}</dt><dd>${r.form?.length ? formDots(r.form) : '—'}</dd></div>
      </dl>
    </header>
    <main class="wrap">
      <section><h2 class="sec">${esc(L.roster)}</h2>
        ${starters.length ? `<ul class="roster">${starters.map(person).join('')}</ul>` : ''}
        ${!roster.length ? `<p class="muted">${esc(L.noRoster)}</p>` : ''}
        ${staff.length ? `<h3 class="sub">${esc(L.staff)}</h3><ul class="roster roster--staff">${staff.map(person).join('')}</ul>` : ''}
      </section>
      <div class="cols">
        <section><h2 class="sec">${esc(L.results)}</h2>
          ${matches.length ? `<ol class="matches">${matches.map(m => {
            const res = m.placement ? (m.placement === 1 ? 'w' : 'l') : m.score_us == null ? 'd' : m.score_us > m.score_them ? 'w' : m.score_us < m.score_them ? 'l' : 'd';
            return `<li class="m m--${res}"><span class="m__score">${m.placement ? `#${m.placement}` : `${m.score_us ?? '–'}<i>:</i>${m.score_them ?? '–'}`}</span>
              <span class="m__main"><strong>${esc(m.placement ? (m.competition || m.opponent) : `${L.vs} ${m.opponent}`)}</strong>
              <small>${esc([L.kind[m.kind] || '', m.map, m.competition && !m.placement ? m.competition : ''].filter(Boolean).join(' · '))}</small></span>
              <time datetime="${esc(m.played_at)}">${esc(dateFmt.format(new Date(m.played_at)))}</time></li>`;
          }).join('')}</ol>` : `<p class="muted">${esc(L.noMatch)}</p>`}
        </section>
        <aside class="stack">
          ${upcoming.length ? `<section><h2 class="sec">${esc(L.upcoming)}</h2><ul class="up">${upcoming.map(e => `<li><strong>${esc(e.title)}</strong><time datetime="${esc(e.starts_at)}">${esc(dateTimeFmt.format(new Date(e.starts_at)))}</time></li>`).join('')}</ul></section>` : ''}
          ${maps.length > 1 ? `<section><h2 class="sec">${esc(L.maps)}</h2><ul class="maps">${maps.map(x => `<li><span>${esc(x.map)}</span><span class="bar"><i style="width:${pct(x.wins, x.played) || 0}%"></i></span><b>${pct(x.wins, x.played)}%</b><small>${x.wins}/${x.played}</small></li>`).join('')}</ul></section>` : ''}
        </aside>
      </div>
      <p class="since"><a href="?o=${encodeURIComponent(o.slug)}">← ${esc(L.back)} · ${esc(o.name)}</a></p>
    </main>`;
}

function notFound() {
  setMeta(`${L.notFound} · E-Team Manager`, L.notFoundText);
  return `<main class="wrap nf"><h1>${esc(L.notFound)}</h1><p class="muted">${esc(L.notFoundText)}</p><a class="pub-foot__cta" href="../${LANG === 'fr' ? 'fr/' : ''}">${esc(L.home)}</a></main>`;
}

async function start() {
  let html;
  try {
    if (!sb || !slug) throw new Error('missing');
    if (teamId) {
      const { data, error } = await sb.rpc('public_team', { p_slug: slug, p_team: teamId });
      if (error || !data) throw error || new Error('nf');
      document.documentElement.style.setProperty('--accent', color(data.org.accent_color));
      document.documentElement.style.setProperty('--accent-rgb', rgb(data.org.accent_color));
      html = teamPage(data);
    } else {
      const { data, error } = await sb.rpc('public_org', { p_slug: slug });
      if (error || !data) throw error || new Error('nf');
      document.documentElement.style.setProperty('--accent', color(data.accent_color));
      document.documentElement.style.setProperty('--accent-rgb', rgb(data.accent_color));
      html = orgPage(data);
    }
  } catch {
    html = notFound();
  }
  root.innerHTML = html + foot();
  root.removeAttribute('aria-busy');
  bindShare();
}
start();
