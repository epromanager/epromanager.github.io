// ════════════════════════════════════════════════════════════════
// Texte enrichi façon Notion / Google Docs (comme sur la plateforme Kensei)
//  - richEditor(textarea) : remplace un <textarea data-rich> par une zone éditable avec barre d'outils.
//    Le textarea reste dans le formulaire (caché) et reçoit le HTML nettoyé : FormData continue de marcher.
//  - richHtml(valeur) : HTML sûr à afficher (ancien texte brut ou Markdown converti au passage).
//  - richText(valeur) : texte brut, pour les aperçus.
// Raccourcis au début d'une ligne : « # », « ## », « - », « 1. », « [] », « > », « --- ».
// ════════════════════════════════════════════════════════════════
import { t } from './i18n.js';
import { esc, toast } from './ui.js';

const BLOCKS = new Set(['P', 'H1', 'H2', 'H3', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'HR', 'BR']);
const INLINE = new Set(['STRONG', 'B', 'EM', 'I', 'U', 'S', 'STRIKE', 'DEL', 'CODE', 'A']);
const RENAME = { B: 'strong', I: 'em', STRIKE: 's', DEL: 's', DIV: 'p' };

/** Nettoie du HTML : liste blanche de balises, aucun attribut sauf liens sûrs et cases à cocher. */
export function sanitize(html) {
  const doc = new DOMParser().parseFromString(`<body>${html || ''}</body>`, 'text/html');
  const walk = (node, out) => {
    for (const n of [...node.childNodes]) {
      if (n.nodeType === 3) { out.append(n.textContent); continue; }
      if (n.nodeType !== 1) continue;
      const tag = n.tagName;
      if (['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'TEMPLATE', 'svg', 'SVG', 'MATH', 'NOSCRIPT'].includes(tag)) continue;
      const name = RENAME[tag] || tag.toLowerCase();
      if (BLOCKS.has(tag) || INLINE.has(tag) || RENAME[tag]) {
        const el = document.createElement(name);
        if (name === 'a') {
          const href = (n.getAttribute('href') || '').trim();
          if (!/^(https?:\/\/|mailto:)/i.test(href)) { walk(n, out); continue; }
          el.setAttribute('href', href); el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener noreferrer nofollow');
        }
        if (name === 'ul' && n.getAttribute('data-type') === 'check') el.setAttribute('data-type', 'check');
        if (name === 'li' && n.parentElement?.getAttribute('data-type') === 'check') el.setAttribute('data-checked', n.getAttribute('data-checked') === 'true' ? 'true' : 'false');
        walk(n, el);
        out.append(el);
      } else walk(n, out);   // balise inconnue : on garde seulement son texte
    }
  };
  const root = document.createElement('div');
  walk(doc.body, root);
  // Texte isolé au premier niveau → paragraphe
  [...root.childNodes].forEach(n => {
    if (n.nodeType === 3 ? n.textContent.trim() : !BLOCKS.has(n.tagName)) {
      const p = document.createElement('p'); n.replaceWith(p); p.append(n);
    } else if (n.nodeType === 3) n.remove();
  });
  root.querySelectorAll('p:empty, h1:empty, h2:empty, h3:empty, li:empty, blockquote:empty').forEach(n => n.remove());
  const out = root.innerHTML.replace(/(<p><br><\/p>)+$/g, '');
  return root.textContent.trim() || root.querySelector('hr') ? out : '';
}

export const isHtml = s => /^\s*<(p|h[1-3]|ul|ol|blockquote|pre|hr)[\s>]/i.test(s || '');

/** Ancien texte (brut ou Markdown simple) → HTML. */
function legacy(src) {
  const lines = esc(src || '').split('\n');
  const out = []; let list = null;
  const inline = s => s
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>');
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const l of lines) {
    let m;
    if ((m = l.match(/^(#{1,3})\s+(.*)$/))) { close(); out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); }
    else if ((m = l.match(/^\s*[-*]\s+\[( |x)\]\s+(.*)$/i))) { if (list !== 'ul data-type="check"') { close(); out.push('<ul data-type="check">'); list = 'ul data-type="check"'; } out.push(`<li data-checked="${m[1] !== ' '}">${inline(m[2])}</li>`); }
    else if ((m = l.match(/^\s*[-*•]\s+(.*)$/))) { if (list !== 'ul') { close(); out.push('<ul>'); list = 'ul'; } out.push(`<li>${inline(m[1])}</li>`); }
    else if ((m = l.match(/^\s*\d+[.)]\s+(.*)$/))) { if (list !== 'ol') { close(); out.push('<ol>'); list = 'ol'; } out.push(`<li>${inline(m[1])}</li>`); }
    else if (!l.trim()) close();
    else { close(); out.push(`<p>${inline(l)}</p>`); }
  }
  close();
  return out.join('').replace(/<\/ul data-type="check">/g, '</ul>');
}

/** HTML sûr à afficher. */
export const richHtml = value => sanitize(isHtml(value) ? value : legacy(value));

/** Texte brut (aperçus, recherches). */
export function richText(value) {
  if (!isHtml(value)) return String(value || '');
  const d = new DOMParser().parseFromString(sanitize(value).replace(/<\/(p|h[1-3]|li|blockquote|pre)>/g, '$&\n'), 'text/html');
  return d.body.textContent.replace(/\n{2,}/g, '\n').trim();
}

/** Bloc d'affichage prêt à insérer. */
export const richView = (value, cls = '') => `<div class="rich${cls ? ` ${cls}` : ''}">${richHtml(value)}</div>`;

const I = {
  h2: '<path d="M4 6v12M12 6v12M4 12h8M16 18h4v-1.2c0-1 .8-1.6 1.6-2.2.8-.6 1.4-1.3 1.4-2.3a2 2 0 0 0-4 0" />',
  h3: '<path d="M4 6v12M12 6v12M4 12h8M16.5 7.5h4l-2.5 3a2.5 2.5 0 1 1-1.7 4.4" />',
  bold: '<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z" />',
  italic: '<path d="M14 5h-4M14 19h-4M14 5l-4 14" />',
  underline: '<path d="M7 5v6a5 5 0 0 0 10 0V5M6 20h12" />',
  strike: '<path d="M5 12h14M16 7.5C15.4 6 13.9 5 12 5c-2.4 0-4 1.3-4 3 0 1.1.6 2 2 2.6M8 16.5c.6 1.5 2.1 2.5 4 2.5 2.4 0 4-1.3 4-3 0-.6-.2-1.1-.5-1.5" />',
  ul: '<path d="M9 6h11M9 12h11M9 18h11" /><circle cx="4.5" cy="6" r="1" /><circle cx="4.5" cy="12" r="1" /><circle cx="4.5" cy="18" r="1" />',
  ol: '<path d="M10 6h10M10 12h10M10 18h10M4 4.5l1.5-1v5M3.5 14.2a1.5 1.5 0 1 1 2.4 1.2L3.5 18H6" />',
  check: '<rect x="3.5" y="4.5" width="6" height="6" rx="1.5" /><path d="m4.8 15.8 1.6 1.6 2.6-3M13 7.5h7.5M13 16h7.5" />',
  quote: '<path d="M5 18c2.5-1 4-3.2 4-6.5V7H4.5v5H8M14.5 18c2.5-1 4-3.2 4-6.5V7H14v5h3.5" />',
  code: '<path d="m8 8-4 4 4 4M16 8l4 4-4 4" />',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />',
  hr: '<path d="M4 12h16" />',
  text: '<path d="M5 7V5h14v2M12 5v14M9 19h6" />',
};
const svg = k => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[k]}</svg>`;
const TOOLS = [['p', 'text'], ['h2', 'h2'], ['h3', 'h3'], '|', ['bold', 'bold'], ['italic', 'italic'], ['underline', 'underline'], ['strikeThrough', 'strike'], '|',
  ['ul', 'ul'], ['ol', 'ol'], ['check', 'check'], '|', ['blockquote', 'quote'], ['code', 'code'], ['link', 'link'], ['hr', 'hr']];

/** Transforme un <textarea> en éditeur enrichi. */
export function richEditor(ta) {
  if (ta.dataset.richReady) return;
  ta.dataset.richReady = '1';
  const ro = ta.disabled || ta.readOnly;
  const max = Number(ta.getAttribute('maxlength')) || 0;
  ta.removeAttribute('maxlength');           // la limite porte sur le HTML, vérifiée ci-dessous
  const wrap = document.createElement('div');
  wrap.className = `rte${ro ? ' rte--ro' : ''}${ta.dataset.rich === 'compact' ? ' rte--compact' : ''}`;
  const label = ta.getAttribute('aria-label') || ta.closest('label')?.querySelector('span')?.textContent || '';
  wrap.innerHTML = `${ro ? '' : `<div class="rte__bar" role="toolbar" aria-label="${esc(t('rich.toolbar'))}">${TOOLS.map(x => x === '|' ? '<span class="rte__sep"></span>'
    : `<button type="button" data-cmd="${x[0]}" title="${esc(t(`rich.${x[0]}`))}" aria-label="${esc(t(`rich.${x[0]}`))}">${svg(x[1])}</button>`).join('')}</div>`}
    <div class="rte__body rich" ${ro ? '' : 'contenteditable="true"'} role="textbox" aria-multiline="true" aria-label="${esc(label)}" spellcheck="true"
      data-placeholder="${esc(ta.getAttribute('placeholder') || t('rich.placeholder'))}"></div>
    ${max ? '<div class="rte__count" aria-live="polite" hidden></div>' : ''}`;
  // Le <label> parent ne doit plus rediriger les clics vers le textarea caché
  const parentLabel = ta.closest('label');
  if (parentLabel) {
    const box = document.createElement('div'); box.className = parentLabel.className;
    while (parentLabel.firstChild) box.append(parentLabel.firstChild);
    parentLabel.replaceWith(box);
  }
  ta.hidden = true;
  ta.after(wrap);
  const body = wrap.querySelector('.rte__body');
  const count = wrap.querySelector('.rte__count');
  body.innerHTML = richHtml(ta.value);
  ta.value = sanitize(body.innerHTML);
  if (ro) return;

  const ensureBlock = () => {
    if (!body.firstElementChild || [...body.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) {
      const p = document.createElement('p');
      while (body.firstChild) p.append(body.firstChild);
      if (!p.childNodes.length) p.append(document.createElement('br'));
      body.append(p);
      if (document.activeElement === body) { const r = document.createRange(); r.selectNodeContents(p); r.collapse(false); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); }
    }
  };
  const sync = () => {
    ensureBlock();
    const html = sanitize(body.innerHTML);
    ta.value = html;
    body.classList.toggle('is-empty', !body.textContent.trim() && !body.querySelector('hr,li'));
    if (count) {
      const over = html.length > max;
      count.hidden = html.length < max * 0.85;
      count.textContent = t(over ? 'rich.too_long' : 'rich.near_limit', { n: Math.max(0, max - html.length) });
      count.classList.toggle('is-over', over);
      ta.setCustomValidity(over ? t('rich.too_long', { n: 0 }) : '');
    }
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  };
  if (!body.firstElementChild) body.innerHTML = '<p><br></p>';
  body.classList.toggle('is-empty', !body.textContent.trim());
  document.execCommand('defaultParagraphSeparator', false, 'p');

  const block = () => {
    let n = getSelection().anchorNode;
    while (n && n !== body && !(n.nodeType === 1 && /^(P|LI|H1|H2|H3|BLOCKQUOTE|PRE|DIV)$/.test(n.tagName))) n = n.parentNode;
    return n && n !== body ? n : null;
  };
  const exec = cmd => {
    if (document.activeElement !== body) body.focus();
    if (['p', 'h1', 'h2', 'h3', 'blockquote'].includes(cmd)) document.execCommand('formatBlock', false, cmd);
    else if (cmd === 'code') document.execCommand('formatBlock', false, 'pre');
    else if (cmd === 'ul') document.execCommand('insertUnorderedList');
    else if (cmd === 'ol') document.execCommand('insertOrderedList');
    else if (cmd === 'hr') document.execCommand('insertHorizontalRule');
    else if (cmd === 'check') {
      if (!block()?.closest('ul')) document.execCommand('insertUnorderedList');
      const ul = block()?.closest('ul');
      if (ul) { ul.setAttribute('data-type', 'check'); [...ul.children].forEach(li => { if (!li.dataset.checked) li.dataset.checked = 'false'; }); }
    } else if (cmd === 'link') {
      const sel = getSelection();
      if (!sel || sel.isCollapsed) { body.dispatchEvent(new CustomEvent('rich-hint', { bubbles: true, detail: t('rich.link_select') })); return; }
      const range = sel.getRangeAt(0);
      const url = prompt(t('rich.link_prompt'), 'https://');
      if (!url) return;
      if (!/^(https?:\/\/|mailto:)/i.test(url.trim())) return;
      sel.removeAllRanges(); sel.addRange(range);
      document.execCommand('createLink', false, url.trim());
    } else document.execCommand(cmd);
    sync(); refreshBar();
  };
  const refreshBar = () => {
    const b = block();
    const tag = b?.tagName;
    wrap.querySelectorAll('.rte__bar button').forEach(btn => {
      const c = btn.dataset.cmd;
      let on = false;
      try {
        if (['bold', 'italic', 'underline', 'strikeThrough'].includes(c)) on = document.queryCommandState(c);
        else if (c === 'h2' || c === 'h3' || c === 'blockquote') on = tag === c.toUpperCase() || !!b?.closest(c);
        else if (c === 'code') on = tag === 'PRE';
        else if (c === 'ul') on = !!b?.closest('ul:not([data-type="check"])');
        else if (c === 'ol') on = !!b?.closest('ol');
        else if (c === 'check') on = !!b?.closest('ul[data-type="check"]');
      } catch { /* sélection hors de l'éditeur */ }
      btn.classList.toggle('is-on', on);
    });
  };
  wrap.querySelectorAll('.rte__bar button').forEach(btn => {
    btn.addEventListener('mousedown', e => e.preventDefault());
    btn.addEventListener('click', () => exec(btn.dataset.cmd));
  });
  body.addEventListener('input', sync);
  body.addEventListener('keyup', refreshBar);
  body.addEventListener('mouseup', refreshBar);
  body.addEventListener('focus', () => wrap.classList.add('is-focus'));
  body.addEventListener('blur', () => wrap.classList.remove('is-focus'));
  body.addEventListener('paste', e => {
    e.preventDefault();
    const html = e.clipboardData.getData('text/html');
    const text = e.clipboardData.getData('text/plain');
    document.execCommand('insertHTML', false, html ? sanitize(html) : legacy(text) || esc(text));
  });
  // Cases à cocher : clic dans la marge gauche de la ligne
  body.addEventListener('click', e => {
    const li = e.target.closest('ul[data-type="check"] > li');
    if (li && e.clientX - li.getBoundingClientRect().left < 26) { li.dataset.checked = li.dataset.checked === 'true' ? 'false' : 'true'; sync(); }
  });
  // Raccourcis façon Notion au début d'une ligne
  body.addEventListener('keydown', e => {
    if (e.key !== ' ') return;
    const b = block();
    if (!b || b.tagName === 'PRE') return;
    const sel = getSelection();
    const before = (() => { const r = sel.getRangeAt(0).cloneRange(); r.setStart(b, 0); return r.toString(); })();
    const map = { '#': 'h1', '##': 'h2', '###': 'h3', '-': 'ul', '*': 'ul', '1.': 'ol', '[]': 'check', '>': 'blockquote', '---': 'hr' };
    const cmd = map[before];
    if (!cmd || b.closest('li') && !['check'].includes(cmd)) return;
    e.preventDefault();
    const r = sel.getRangeAt(0); r.setStart(b, 0); r.deleteContents();
    // Transformation directe du bloc (plus fiable que execCommand)
    const target = b.tagName === 'LI' ? b.closest('ul,ol') : b;
    const fill = el => { while (b.firstChild) el.append(b.firstChild); if (!el.textContent && !el.querySelector('br')) el.append(document.createElement('br')); return el; };
    let caretIn;
    if (cmd === 'hr') {
      target.before(document.createElement('hr'));
      if (!b.firstChild) b.append(document.createElement('br'));
      caretIn = b;
    } else if (['ul', 'ol', 'check'].includes(cmd)) {
      const list = document.createElement(cmd === 'ol' ? 'ol' : 'ul');
      if (cmd === 'check') list.setAttribute('data-type', 'check');
      const li = fill(document.createElement('li'));
      if (cmd === 'check') li.dataset.checked = 'false';
      list.append(li); b.replaceWith(list); caretIn = li;
    } else {
      const el = fill(document.createElement(cmd));
      b.replaceWith(el); caretIn = el;
    }
    const r2 = document.createRange(); r2.selectNodeContents(caretIn); r2.collapse(true);
    sel.removeAllRanges(); sel.addRange(r2);
    sync(); refreshBar();
  });
  sync();
}

/** Active tous les <textarea data-rich> présents et à venir. */
export function watchRich(root = document.body) {
  root.addEventListener('rich-hint', e => toast(e.detail, 'info'));
  const scan = el => el.querySelectorAll?.('textarea[data-rich]:not([data-rich-ready])').forEach(richEditor);
  scan(root);
  new MutationObserver(list => list.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType === 1) { if (n.matches?.('textarea[data-rich]')) richEditor(n); scan(n); } })))
    .observe(root, { childList: true, subtree: true });
}
