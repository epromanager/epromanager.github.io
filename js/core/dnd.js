// Glisser-déposer commun (compositions, pools) — repris de la plateforme Kensei.
// Éléments [data-champ] déplaçables vers des [data-drop]. Souris : dès 4 px. Tactile : appui long (220 ms).
// onDrop(dropId|null, champId, fromId|null) — dropId null : relâché hors d'une case.
import { esc } from './ui.js';

export function enableDnD(root, onDrop) {
  let drag = null;
  let suppressClick = false;

  root.addEventListener('click', e => {
    if (suppressClick) { e.stopPropagation(); e.preventDefault(); suppressClick = false; }
  }, true);
  root.addEventListener('dragstart', e => { if (e.target.closest?.('[data-champ]')) e.preventDefault(); });

  root.addEventListener('pointerdown', e => {
    const src = e.target.closest('[data-champ]');
    if (!src || e.button > 0 || e.target.closest('[data-clear]')) return;
    const touch = e.pointerType !== 'mouse';
    drag = { src, champ: src.dataset.champ, from: src.dataset.from || null, x: e.clientX, y: e.clientY, started: false, touch, over: null };
    if (touch) drag.timer = setTimeout(() => start(drag.x, drag.y), 220);
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', cleanup);
  });

  function start(x, y) {
    if (!drag || drag.started) return;
    drag.started = true;
    const img = drag.src.querySelector('img')?.src || (drag.src.tagName === 'IMG' ? drag.src.src : null);
    const g = document.createElement('div');
    g.className = 'pf-drag-ghost';
    g.innerHTML = img ? `<img src="${esc(img)}" alt="">` : `<span>${esc((drag.src.dataset.name || '?').slice(0, 3))}</span>`;
    document.body.appendChild(g);
    drag.ghost = g;
    drag.src.classList.add('pf-drag-src');
    document.body.classList.add('pf-dragging');
    document.addEventListener('touchmove', blockScroll, { passive: false });
    if (drag.touch) navigator.vibrate?.(10);
    position(x, y);
  }
  function blockScroll(e) { e.preventDefault(); }
  function position(x, y) {
    drag.ghost.style.transform = `translate(${x - 28}px, ${y - 28}px)`;
    const el = document.elementFromPoint(x, y)?.closest('[data-drop]');
    const over = el && root.contains(el) ? el : null;
    if (over !== drag.over) {
      drag.over?.classList.remove('pf-drop-over');
      over?.classList.add('pf-drop-over');
      drag.over = over;
    }
  }
  function move(e) {
    if (!drag) return;
    if (!drag.started) {
      const dist = Math.hypot(e.clientX - drag.x, e.clientY - drag.y);
      if (drag.touch) { if (dist > 8) cleanup(); return; }
      if (dist < 4) return;
      start(e.clientX, e.clientY);
    }
    e.preventDefault();
    position(e.clientX, e.clientY);
  }
  function up() {
    if (!drag) return;
    const d = drag;
    const target = d.over?.dataset.drop || null;
    cleanup();
    if (!d.started) return;
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 0);
    onDrop(target, d.champ, d.from);
  }
  function cleanup() {
    if (!drag) return;
    clearTimeout(drag.timer);
    drag.ghost?.remove();
    drag.src.classList.remove('pf-drag-src');
    drag.over?.classList.remove('pf-drop-over');
    document.body.classList.remove('pf-dragging');
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', up);
    document.removeEventListener('pointercancel', cleanup);
    document.removeEventListener('touchmove', blockScroll);
    drag = null;
  }
}
