// ════════════════════════════════════════════════════════════════
// Messages de l'équipe E-Team Manager : notes de version et annonces.
// À la connexion, les messages non lus s'ouvrent dans une fenêtre, l'un après l'autre.
// Une fois fermé, un message ne se rouvre plus (il reste lisible depuis la cloche).
// ════════════════════════════════════════════════════════════════
import { rpc } from './api.js';
import { t, fmt } from './i18n.js';
import { state } from './store.js';
import { esc, icon, openModal, closeModal } from './ui.js';
import { richView } from './rich.js';

let checked = false;
let open = false;

/** Ouvre les messages non lus, une seule fois par chargement de l'application. */
export async function announcePending() {
  if (checked || open || !state.session || state.mfaPending || state.needsPassword) return;
  checked = true;
  let list = [];
  try { list = await rpc('my_platform_messages'); } catch { checked = false; return; }
  if (!Array.isArray(list) || !list.length) return;
  // Les notes de version d'abord (la plus récente seulement), puis les messages
  const patches = list.filter(m => m.kind === 'patch_note');
  const latest = patches.at(-1);
  const queue = [...(latest ? [latest] : []), ...list.filter(m => m.kind !== 'patch_note')];
  const older = patches.slice(0, -1).map(m => m.id);
  if (older.length) rpc('dismiss_platform_messages', { p_ids: older }).catch(() => {});
  showQueue(queue);
}

/** Relit un message depuis la cloche. */
export async function openPlatformMessage(id) {
  try {
    const m = await rpc('get_platform_message', { p_id: id });
    if (m) showQueue([m], { reread: true });
  } catch { /* message supprimé */ }
}

function showQueue(queue, { reread = false } = {}) {
  if (!queue.length) { open = false; return; }
  const [m, ...rest] = queue;
  open = true;
  const patch = m.kind === 'patch_note';
  const target = m.audience === 'team' && m.team_name ? m.team_name : m.audience === 'org' && m.org_name ? m.org_name : null;
  const node = openModal({
    title: patch ? t('announce.patch_title', { version: m.version || '' }) : m.title,
    wide: true,
    body: `<article class="pmsg${patch ? ' pmsg--patch' : ''}">
        <header class="pmsg__head">
          <span class="pmsg__ic">${icon(patch ? 'sparkle' : 'megaphone')}</span>
          <div><p class="pmsg__from">${esc(t('announce.from'))}${target ? ` · ${esc(t('announce.for', { name: target }))}` : ''}</p>
            ${patch ? `<p class="pmsg__title">${esc(m.title)}</p>` : ''}
            <p class="pmsg__date">${esc(fmt.date(m.created_at))}</p></div>
        </header>
        ${richView(m.body, 'pmsg__body')}
      </article>`,
    footer: `${rest.length ? `<span class="faint small">${esc(t('announce.more', { n: rest.length }))}</span><span class="spacer"></span>` : ''}
      <button class="btn btn--primary" data-ok>${esc(rest.length ? t('announce.next') : t('announce.got_it'))}</button>`,
    onClose: () => done(),
  });
  let handled = false;
  function done() {
    if (handled) return;
    handled = true;
    if (!reread) rpc('dismiss_platform_messages', { p_ids: [m.id] }).then(() => window.dispatchEvent(new Event('etm:counts'))).catch(() => {});
    open = false;
  }
  node.querySelector('[data-ok]').addEventListener('click', () => {
    done();
    closeModal();
    if (rest.length) setTimeout(() => showQueue(rest, { reread }), 120);
  });
}
