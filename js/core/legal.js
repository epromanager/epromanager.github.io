// Liens vers les pages légales publiques, dans la langue de l'interface (l'app vit sous /app/).
import { getLocale } from './i18n.js';

export const TERMS_VERSION = '2026-12-18';
const PAGES = {
  fr: { terms: '../fr/cgu.html', privacy: '../fr/confidentialite.html', legal: '../fr/mentions-legales.html' },
  en: { terms: '../terms.html', privacy: '../privacy.html', legal: '../legal.html' },
};
export const legalHref = kind => PAGES[getLocale() === 'fr' ? 'fr' : 'en'][kind];
