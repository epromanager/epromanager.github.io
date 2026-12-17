// Logos de la structure et des équipes, stockés dans Supabase Storage (bucket public « logos »).
// L'image est recadrée en carré et réduite à 256 px (WebP) dans le navigateur avant l'envoi :
// fichiers légers, pas de métadonnées EXIF transmises. Droits vérifiés côté base (can_write_logo).
import { sb } from './api.js';
import { t } from './i18n.js';
import { esc, icon, toast, errorMessage, logoSrc } from './ui.js';

const MAX_INPUT = 8 * 1024 * 1024;
const TYPES = ['image/png', 'image/jpeg', 'image/webp'];

async function toWebp(file, size = 256, square = true) {
  const bmp = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (square) {
    const side = Math.min(bmp.width, bmp.height);
    canvas.width = canvas.height = Math.min(size, side);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
  } else {
    const k = Math.min(1, size / Math.max(bmp.width, bmp.height));
    canvas.width = Math.round(bmp.width * k); canvas.height = Math.round(bmp.height * k);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  }
  bmp.close?.();
  return new Promise((res, rej) => canvas.toBlob(b => (b ? res(b) : rej(new Error('encode'))), 'image/webp', 0.9));
}

/** Envoie un logo et renvoie sa référence à enregistrer (« storage:logos/<chemin> »). */
export async function uploadLogo(file, folder, { size = 256, square = true } = {}) {
  if (!TYPES.includes(file.type)) throw new Error(t('logo.bad_type'));
  if (file.size > MAX_INPUT) throw new Error(t('logo.too_big'));
  const blob = await toWebp(file, size, square);
  const path = `${folder}/${square ? 'logo' : 'img'}-${Date.now().toString(36)}.webp`;
  const { error } = await sb.storage.from('logos').upload(path, blob, { contentType: 'image/webp', upsert: true, cacheControl: '31536000' });
  if (error) throw error;
  return `storage:logos/${path}`;
}

/** Champ « logo » : aperçu, bouton d'envoi, retrait. La valeur part dans un champ caché `name`. */
export function logoField({ name = 'logo_url', value = '', label, mark, disabled = false, note = '' }) {
  const src = logoSrc(value);
  return `<div class="field logo-field" data-logo-field>
    <span>${esc(label)}</span>
    <div class="logo-field__row">
      <div class="logo-field__preview" data-logo-preview>${src ? `<img src="${esc(src)}" alt="">` : mark}</div><template data-logo-mark>${mark}</template>
      <div class="logo-field__actions">
        <div class="row row--wrap" style="gap:6px">
          <label class="btn btn--sm${disabled ? ' is-disabled' : ''}"><input type="file" accept="${TYPES.join(',')}" data-logo-file hidden${disabled ? ' disabled' : ''}>${icon('upload')}${esc(t('logo.upload'))}</label>
          <button type="button" class="btn btn--sm btn--ghost" data-logo-clear${value && !disabled ? '' : ' hidden'}>${esc(t('logo.remove'))}</button>
        </div>
        <small>${esc(note || t('logo.help'))}</small>
      </div>
    </div>
    <input type="hidden" name="${esc(name)}" value="${esc(value || '')}">
  </div>`;
}

/** Active les champs logo d'un formulaire. `folder` : dossier de stockage (ex. <org>/teams/<équipe>). */
export function bindLogoField(root, { folder, onChange } = {}) {
  root.querySelectorAll('[data-logo-field]').forEach(f => {
    const input = f.querySelector('input[type=hidden]');
    const preview = f.querySelector('[data-logo-preview]');
    const clear = f.querySelector('[data-logo-clear]');
    f.querySelector('[data-logo-file]').addEventListener('change', async e => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      preview.classList.add('is-busy');
      try {
        const ref = await uploadLogo(file, folder);
        input.value = ref;
        preview.innerHTML = `<img src="${esc(logoSrc(ref))}" alt="">`;
        clear.hidden = false;
        toast(t('logo.uploaded'));
        onChange?.(ref);
      } catch (err) { toast(errorMessage(err), 'error'); }
      finally { preview.classList.remove('is-busy'); }
    });
    clear.addEventListener('click', () => {
      input.value = '';
      preview.innerHTML = f.querySelector('[data-logo-mark]').innerHTML;
      clear.hidden = true;
      onChange?.('');
    });
  });
}
