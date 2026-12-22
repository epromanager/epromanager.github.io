// Panel plateforme E-Team Manager (local). Toutes les actions passent par les fonctions staff_* :
// la base refuse tout compte qui n'est pas dans platform_staff.
import { createClient } from '../../js/vendor/supabase.js';
import { CONFIG } from '../../js/config.js';
import { PATCH } from './patch-notes.js';

// Production (clé publique). En local avec dev/server.mjs, js/config.js est déjà réécrit vers la base de dev.
const PROD = { url: 'https://gwcgptlilgadpgdlklve.supabase.co', key: 'sb_publishable_-3E6DfdiEsiUEmM4fihLfA_hbEEtNPJ' };
const raw = CONFIG.supabaseUrl.startsWith('__');
const URL_ = raw ? PROD.url : CONFIG.supabaseUrl;
const KEY = raw ? PROD.key : CONFIG.supabaseAnonKey;
const sb = createClient(URL_, KEY, { auth: { persistSession: true, storageKey: 'etm-admin-panel', autoRefreshToken: true } });
const APP = raw ? 'https://epromanager.github.io' : `${location.origin}`;

const root = document.getElementById('root');
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ESC[c]);
const dt = v => (v ? new Date(v).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const day = v => (v ? new Date(v).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const rpc = async (fn, args = {}) => { const { data, error } = await sb.rpc(fn, args); if (error) throw error; return data; };
const ROLES = ['player', 'substitute', 'coach', 'analyst', 'manager', 'staff'];
const ROLE_FR = { player: 'Titulaire', substitute: 'Remplaçant', coach: 'Coach', analyst: 'Analyste', manager: 'Manager', staff: 'Staff' };
const PLANS = ['free', 'pro', 'organization'];

function toast(msg, bad = false) {
  const el = document.createElement('div');
  el.className = `toast${bad ? ' toast--bad' : ''}`;
  el.textContent = msg;
  document.body.append(el);
  setTimeout(() => el.remove(), 3500);
}
const fail = e => toast(e?.message || String(e), true);

/** Texte simple → HTML : « ## Titre », « - élément », lignes vides = paragraphes. Le HTML collé est gardé tel quel. */
export function toHtml(src) {
  const s = String(src || '').trim();
  if (/^<(p|h[1-3]|ul|ol|blockquote)[\s>]/i.test(s)) return s;
  const inline = x => esc(x).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(https:\/\/[^\s<]+)/g, '<a href="$1">$1</a>');
  const out = []; let list = null;
  for (const line of s.split('\n')) {
    const l = line.trim();
    if (/^[-*] /.test(l)) { if (!list) { list = []; } list.push(`<li>${inline(l.slice(2))}</li>`); continue; }
    if (list) { out.push(`<ul>${list.join('')}</ul>`); list = null; }
    if (!l) continue;
    if (l.startsWith('## ')) out.push(`<h2>${inline(l.slice(3))}</h2>`);
    else if (l.startsWith('# ')) out.push(`<h2>${inline(l.slice(2))}</h2>`);
    else out.push(`<p>${inline(l)}</p>`);
  }
  if (list) out.push(`<ul>${list.join('')}</ul>`);
  return out.join('');
}

// ── Connexion ──────────────────────────────────────────────────────
async function start() {
  const { data } = await sb.auth.getSession();
  if (!data.session) return login();
  if (await needsMfa()) return mfaStep();
  try { await rpc('staff_platform_overview'); } catch {
    root.innerHTML = `<main class="center"><h1>Accès refusé</h1><p class="muted">Ce compte n'est pas membre de l'équipe E-Team Manager.</p><button class="btn" id="out">Se déconnecter</button></main>`;
    root.querySelector('#out').onclick = async () => { await sb.auth.signOut(); login(); };
    return;
  }
  shell(data.session.user);
}

// Session à l'échelon 1 alors que le compte a une double authentification : il faut le code.
async function needsMfa() {
  const { data: aal } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
  return !!aal && aal.nextLevel === 'aal2' && aal.currentLevel !== 'aal2';
}

function login() {
  root.innerHTML = `<main class="center"><form class="card login" id="lf">
      <h1>Panel plateforme</h1><p class="muted">${raw ? 'Base de production' : `Base de développement (${esc(URL_)})`}</p>
      <label>E-mail<input name="email" type="email" required autocomplete="username"></label>
      <label>Mot de passe<input name="password" type="password" required autocomplete="current-password"></label>
      <button class="btn btn--primary">Se connecter</button></form></main>`;
  root.querySelector('#lf').onsubmit = async e => {
    e.preventDefault();
    const f = e.target;
    const { error } = await sb.auth.signInWithPassword({ email: f.email.value.trim(), password: f.password.value });
    if (error) return fail(error);
    start();
  };
}

// Si le compte a une double authentification, la base n'accepte les actions staff qu'après le code (session aal2).
async function mfaStep() {
  const { data: list } = await sb.auth.mfa.listFactors();
  const factor = (list?.totp || []).find(f => f.status === 'verified');
  if (!factor) { root.innerHTML = `<main class="center"><h1>Double authentification</h1><p class="muted">Aucun facteur vérifié trouvé pour ce compte.</p><button class="btn" id="out">Se déconnecter</button></main>`; root.querySelector('#out').onclick = async () => { await sb.auth.signOut(); login(); }; return; }
  root.innerHTML = `<main class="center"><form class="card login" id="mf">
      <h1>Code de vérification</h1><p class="muted">Saisissez le code à 6 chiffres de votre application d'authentification.</p>
      <label>Code<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required autofocus></label>
      <button class="btn btn--primary">Valider</button></form></main>`;
  root.querySelector('#mf').onsubmit = async e => {
    e.preventDefault();
    const code = e.target.code.value.trim();
    const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
    if (error) return fail(error);
    start();
  };
}

// ── Coquille ───────────────────────────────────────────────────────
let tab = 'overview';
function shell(user) {
  root.innerHTML = `<div class="app">
      <header class="top"><strong>E-Team Manager · Panel plateforme</strong><span class="pill">${raw ? 'PRODUCTION' : 'DEV'}</span>
        <nav>${[['overview', 'Vue d’ensemble'], ['orgs', 'Structures'], ['messages', 'Messages']].map(([k, l]) => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}">${l}</button>`).join('')}</nav>
        <span class="muted small">${esc(user.email)}</span><button class="btn btn--sm" id="out">Déconnexion</button></header>
      <main id="view" class="view"></main></div>`;
  root.querySelectorAll('[data-tab]').forEach(b => (b.onclick = () => { tab = b.dataset.tab; shell(user); }));
  root.querySelector('#out').onclick = async () => { await sb.auth.signOut(); login(); };
  const v = root.querySelector('#view');
  ({ overview, orgs: orgList, messages }[tab])(v).catch(fail);
}

// ── Vue d'ensemble ─────────────────────────────────────────────────
async function overview(v) {
  v.innerHTML = '<p class="muted">Chargement…</p>';
  const [o, orgs] = await Promise.all([rpc('staff_platform_overview'), rpc('staff_orgs')]);
  const kpi = (l, n, s = '') => `<div class="kpi"><span>${l}</span><b>${n}</b>${s ? `<small>${s}</small>` : ''}</div>`;
  v.innerHTML = `<div class="kpis">
      ${kpi('Comptes', o.users, `+${o.users_7d} sur 7 jours`)}${kpi('Structures', o.orgs, `+${o.orgs_7d} sur 7 jours`)}
      ${kpi('Équipes actives', o.teams)}${kpi('Événements (7 j)', o.events_7d)}${kpi('Matchs', o.matches)}${kpi('Demandes ouvertes', o.open_tickets)}</div>
    <section class="card"><h2>Équipes par jeu</h2><div class="bars">${Object.entries(o.games || {}).sort((a, b) => b[1] - a[1]).map(([g, n]) =>
      `<div><span>${esc(g)}</span><i style="width:${Math.max(4, (n / Math.max(...Object.values(o.games))) * 100)}%"></i><b>${n}</b></div>`).join('') || '<p class="muted">Aucune équipe.</p>'}</div></section>
    <section class="card"><h2>Dernières inscriptions</h2><table><thead><tr><th>Structure</th><th>Propriétaire</th><th>Équipes</th><th>Membres</th><th>Offre</th><th>Créée</th></tr></thead>
      <tbody>${orgs.slice(0, 10).map(x => `<tr class="click" data-org="${esc(x.id)}"><td><strong>${esc(x.name)}</strong></td><td>${esc(x.owner?.email || '—')}</td><td>${x.teams.length}</td><td>${x.members}</td>
        <td>${planPill(x)}</td><td>${day(x.created_at)}</td></tr>`).join('')}</tbody></table></section>`;
  v.querySelectorAll('[data-org]').forEach(r => (r.onclick = () => orgDetail(v, r.dataset.org)));
}
const planPill = x => `<span class="pill pill--${esc(x.plan_id)}">${esc(x.plan_id)}${x.founder ? ' · fondateur' : ''}</span>`;

// ── Structures ─────────────────────────────────────────────────────
async function orgList(v) {
  v.innerHTML = '<p class="muted">Chargement…</p>';
  const orgs = await rpc('staff_orgs');
  const draw = (qq = '') => {
    const s = qq.toLowerCase();
    const list = orgs.filter(x => !s || [x.name, x.slug, x.owner?.email, ...x.teams.map(t => t.name)].join(' ').toLowerCase().includes(s));
    v.querySelector('tbody').innerHTML = list.map(x => `<tr class="click" data-org="${esc(x.id)}">
        <td><strong>${esc(x.name)}</strong><br><small class="muted">${esc(x.slug)}</small></td><td>${esc(x.owner?.name || '')}<br><small class="muted">${esc(x.owner?.email || '')}</small></td>
        <td>${x.teams.filter(t => !t.archived).map(t => `<span class="chip">${esc(t.name)} <small>${esc(t.game)}</small></span>`).join(' ') || '—'}</td>
        <td>${x.members}</td><td>${planPill(x)}</td><td>${x.discord ? 'oui' : '—'}</td><td>${x.public_enabled ? 'oui' : '—'}</td><td>${day(x.last_activity)}</td><td>${day(x.created_at)}</td></tr>`).join('');
    v.querySelectorAll('[data-org]').forEach(r => (r.onclick = () => orgDetail(v, r.dataset.org)));
  };
  v.innerHTML = `<div class="bar"><input id="q" placeholder="Rechercher une structure, un e-mail, une équipe…" autofocus><span class="muted">${orgs.length} structures</span></div>
    <section class="card"><table><thead><tr><th>Structure</th><th>Propriétaire</th><th>Équipes</th><th>Membres</th><th>Offre</th><th>Discord</th><th>Page publique</th><th>Activité</th><th>Créée</th></tr></thead><tbody></tbody></table></section>`;
  v.querySelector('#q').oninput = e => draw(e.target.value);
  draw();
}

async function orgDetail(v, id) {
  v.innerHTML = '<p class="muted">Chargement…</p>';
  const d = await rpc('staff_org_detail', { p_org: id });
  const o = d.org;
  const teamName = tid => d.teams.find(t => t.id === tid)?.name || '?';
  v.innerHTML = `<button class="link" id="back">← Structures</button>
    <header class="ohead"><div><h1>${esc(o.name)}</h1><p class="muted">${esc(o.slug)} · créée le ${day(o.created_at)} · ${d.events} événements · ${d.invitations} invitations actives</p></div>
      <div class="row">${o.public_enabled ? `<a class="btn" href="${esc(`${APP}/p/?o=${encodeURIComponent(o.slug)}`)}" target="_blank" rel="noopener">Page publique</a>` : ''}
        <button class="btn btn--primary" id="msgOrg">Écrire à la structure</button></div></header>
    <section class="card"><h2>Offre</h2><div class="row">
      <select id="plan">${PLANS.map(p => `<option${o.plan_id === p ? ' selected' : ''}>${p}</option>`).join('')}</select>
      <label class="check"><input type="checkbox" id="founder"${o.founder ? ' checked' : ''}> Fondateur (offre Organization à vie)</label>
      <button class="btn" id="savePlan">Enregistrer</button></div></section>
    <section class="card"><h2>Membres (${d.members.length})</h2><table><thead><tr><th>Membre</th><th>Rôle</th><th>Équipes</th><th>Inscrit</th><th>Dernière connexion</th><th></th></tr></thead>
      <tbody>${d.members.map(m => `<tr><td><strong>${esc(m.name || '—')}</strong><br><small class="muted">${esc(m.email)}${m.discord ? ' · Discord' : ''}</small></td>
        <td>${m.role_key === 'owner' ? '<span class="pill">Propriétaire</span>' : `<select data-role="${esc(m.user_id)}">${d.roles.filter(r => r.system_key !== 'owner').map(r => `<option value="${esc(r.id)}"${r.id === m.role_id ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}</select>`}</td>
        <td>${m.teams.map(t => `<span class="chip">${esc(teamName(t.team_id))} <small>${esc(ROLE_FR[t.team_role] || t.team_role)}</small></span>`).join(' ') || '—'}</td>
        <td>${day(m.signed_up_at)}</td><td>${dt(m.last_sign_in_at)}</td>
        <td>${m.role_key === 'owner' ? '' : `<button class="btn btn--sm btn--bad" data-rm="${esc(m.user_id)}">Retirer</button>`}</td></tr>`).join('')}</tbody></table></section>
    ${d.teams.map(t => `<section class="card"><div class="row"><h2>${esc(t.name)} <small class="muted">${esc(t.game_name)} · ${t.matches} matchs${t.archived ? ' · archivée' : ''}</small></h2><span class="spacer"></span>
        <button class="btn btn--sm" data-msgteam="${esc(t.id)}">Écrire à l'équipe</button></div>
      <table><thead><tr><th>Joueur</th><th>Rôle dans l'équipe</th><th>Poste</th><th></th></tr></thead><tbody>${t.roster.map(p => `<tr>
        <td>${esc(p.name || '—')}</td>
        <td><select data-trole="${esc(t.id)}|${esc(p.user_id)}">${ROLES.map(r => `<option value="${r}"${r === p.team_role ? ' selected' : ''}>${ROLE_FR[r]}</option>`).join('')}</select></td>
        <td><input data-tpos="${esc(t.id)}|${esc(p.user_id)}" value="${esc(p.position || '')}" maxlength="30" placeholder="—"></td>
        <td><button class="btn btn--sm btn--bad" data-trm="${esc(t.id)}|${esc(p.user_id)}">Retirer de l'équipe</button></td></tr>`).join('') || '<tr><td colspan="4" class="muted">Aucun membre.</td></tr>'}</tbody></table></section>`).join('')}
    <section class="card"><h2>Activité récente</h2><ul class="act">${d.activity.map(a => `<li><span class="muted">${dt(a.created_at)}</span> ${esc(a.actor || '—')} · ${esc(a.action)} ${esc(a.label || '')}</li>`).join('') || '<li class="muted">Rien.</li>'}</ul></section>`;
  const reload = () => orgDetail(v, id);
  v.querySelector('#back').onclick = () => orgList(v).catch(fail);
  v.querySelector('#msgOrg').onclick = () => compose(v, { audience: 'org', org: o.id, label: o.name });
  v.querySelectorAll('[data-msgteam]').forEach(b => (b.onclick = () => compose(v, { audience: 'team', team: b.dataset.msgteam, label: teamName(b.dataset.msgteam) })));
  v.querySelector('#savePlan').onclick = async () => {
    try { await rpc('staff_set_org_plan', { p_org: id, p_plan: v.querySelector('#plan').value, p_founder: v.querySelector('#founder').checked }); toast('Offre enregistrée'); reload(); } catch (e) { fail(e); }
  };
  v.querySelectorAll('[data-role]').forEach(s => (s.onchange = async () => {
    try { await rpc('staff_set_member_role', { p_org: id, p_user: s.dataset.role, p_role: s.value }); toast('Rôle modifié'); } catch (e) { fail(e); reload(); }
  }));
  v.querySelectorAll('[data-rm]').forEach(b => (b.onclick = async () => {
    if (!confirm('Retirer ce membre de la structure ? Il perd l’accès à toutes ses équipes.')) return;
    try { await rpc('staff_remove_member', { p_org: id, p_user: b.dataset.rm }); toast('Membre retiré'); reload(); } catch (e) { fail(e); }
  }));
  const saveTm = async key => {
    const [team, user] = key.split('|');
    const role = v.querySelector(`[data-trole="${key}"]`).value, pos = v.querySelector(`[data-tpos="${key}"]`).value;
    try { await rpc('staff_set_team_member', { p_team: team, p_user: user, p_team_role: role, p_position: pos }); toast('Enregistré'); } catch (e) { fail(e); }
  };
  v.querySelectorAll('[data-trole]').forEach(s => (s.onchange = () => saveTm(s.dataset.trole)));
  v.querySelectorAll('[data-tpos]').forEach(s => (s.onchange = () => saveTm(s.dataset.tpos)));
  v.querySelectorAll('[data-trm]').forEach(b => (b.onclick = async () => {
    if (!confirm('Retirer ce joueur de l’équipe ? Il reste membre de la structure.')) return;
    const [team, user] = b.dataset.trm.split('|');
    try { await rpc('staff_remove_team_member', { p_team: team, p_user: user }); toast('Retiré de l’équipe'); reload(); } catch (e) { fail(e); }
  }));
}

// ── Messages ───────────────────────────────────────────────────────
async function messages(v) {
  v.innerHTML = '<p class="muted">Chargement…</p>';
  const list = await rpc('staff_messages');
  const who = m => (m.audience === 'all' ? 'Tout le monde' : m.audience === 'org' ? `Structure : ${m.org_name}` : `Équipe : ${m.team_name} (${m.org_name})`);
  v.innerHTML = `<div class="row"><h1>Messages</h1><span class="spacer"></span>
      <button class="btn" id="newPatch">Nouvelle note de version</button><button class="btn btn--primary" id="newMsg">Nouveau message</button></div>
    <p class="muted">À la prochaine connexion, chaque destinataire voit le message dans une fenêtre, une seule fois. Il arrive aussi dans la cloche.
      Seuls les comptes inscrits avant l’envoi le reçoivent.</p>
    <section class="card"><table><thead><tr><th>Envoyé</th><th>Type</th><th>Destinataires</th><th>Titre</th><th>Lu par</th><th></th></tr></thead>
      <tbody>${list.map(m => `<tr><td>${dt(m.created_at)}</td><td>${m.kind === 'patch_note' ? `<span class="pill">Version ${esc(m.version || '')}</span>` : 'Message'}</td>
        <td>${esc(who(m))}</td><td><strong>${esc(m.title)}</strong></td><td>${m.reads}</td>
        <td><button class="btn btn--sm btn--bad" data-del="${esc(m.id)}">Supprimer</button></td></tr>`).join('') || '<tr><td colspan="6" class="muted">Aucun message envoyé.</td></tr>'}</tbody></table></section>`;
  v.querySelector('#newMsg').onclick = () => compose(v, { audience: 'all' });
  v.querySelector('#newPatch').onclick = () => compose(v, { audience: 'all', kind: 'patch_note' });
  v.querySelectorAll('[data-del]').forEach(b => (b.onclick = async () => {
    if (!confirm('Supprimer ce message ? Il disparaît aussi de la cloche de ceux qui ne l’ont pas lu.')) return;
    try { await rpc('staff_delete_message', { p_id: b.dataset.del }); toast('Message supprimé'); messages(v); } catch (e) { fail(e); }
  }));
}

async function compose(v, { audience = 'all', org = null, team = null, label = '', kind = 'message' }) {
  const orgs = audience === 'all' ? await rpc('staff_orgs') : [];
  const back = document.createElement('div');
  back.className = 'modal';
  back.innerHTML = `<form class="card sheet" id="cf">
      <h2>${kind === 'patch_note' ? 'Note de version' : 'Nouveau message'}</h2>
      ${audience === 'all' && kind !== 'patch_note' ? `<label>Destinataires<select name="target"><option value="all">Tout le monde</option>
        ${orgs.map(o => `<option value="org:${esc(o.id)}">Structure : ${esc(o.name)}</option>${o.teams.filter(t => !t.archived).map(t => `<option value="team:${esc(t.id)}">  Équipe : ${esc(t.name)} (${esc(o.name)})</option>`).join('')}`).join('')}</select></label>`
        : `<p class="muted">Destinataires : <strong>${esc(audience === 'all' ? 'tout le monde' : label)}</strong></p>`}
      ${kind === 'patch_note' ? '<label>Version<input name="version" required pattern="\\d+\\.\\d+(\\.\\d+)?" placeholder="1.1.0"></label>' : ''}
      <label>Titre<input name="title" required maxlength="120" placeholder="${kind === 'patch_note' ? 'Panel, pages publiques, analyse LoL…' : 'Bienvenue sur E-Team Manager'}"></label>
      <label>Message<textarea name="body" rows="12" placeholder="Texte simple : ## pour un intertitre, - pour une liste, **gras**. Ou du HTML collé."></textarea></label>
      <details><summary>Aperçu</summary><div class="preview" id="pv"></div></details>
      <div class="row"><span class="spacer"></span><button type="button" class="btn" id="cancel">Annuler</button><button class="btn btn--primary">Envoyer</button></div></form>`;
  document.body.append(back);
  const f = back.querySelector('#cf');
  if (kind === 'patch_note') { f.version.value = PATCH.version; f.title.value = PATCH.title; f.body.value = PATCH.body; back.querySelector('#pv').innerHTML = toHtml(PATCH.body); }
  f.body.oninput = () => { back.querySelector('#pv').innerHTML = toHtml(f.body.value); };
  back.querySelector('#cancel').onclick = () => back.remove();
  f.onsubmit = async e => {
    e.preventDefault();
    let aud = audience, o = org, tm = team;
    if (f.target) { const [k, idv] = f.target.value.split(':'); aud = k; o = k === 'org' ? idv : null; tm = k === 'team' ? idv : null; }
    const dest = aud === 'all' ? 'TOUS les comptes inscrits' : 'les destinataires choisis';
    if (!confirm(`Envoyer « ${f.title.value} » à ${dest} ?`)) return;
    try {
      await rpc('staff_send_message', { p_kind: kind, p_audience: aud, p_org: o, p_team: tm, p_title: f.title.value.trim(), p_body: toHtml(f.body.value), p_version: f.version?.value || null });
      back.remove(); toast('Message envoyé'); tab = 'messages';
      const { data } = await sb.auth.getSession(); shell(data.session.user);
    } catch (err) { fail(err); }
  };
}

start().catch(fail);
