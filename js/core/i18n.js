// ─────────────────────────────────────────────────────────────────
// Traductions modulaires.
// Ajouter une langue : créer i18n/<code>.json (même structure que en.json)
// puis l'ajouter dans i18n/languages.json. Rien d'autre à modifier.
// Les clés manquantes retombent sur l'anglais (langue de référence).
// ─────────────────────────────────────────────────────────────────
import { CONFIG } from '../config.js';

const BASE = new URL('../../i18n/', import.meta.url);
const REFERENCE = 'en';
const STORAGE_KEY = 'etm_locale';

let languages = [];
let locale = REFERENCE;
let dict = {};
let fallback = {};
const listeners = new Set();

async function fetchJson(name) {
  const res = await fetch(new URL(name, BASE), { cache: 'no-cache' });
  if (!res.ok) throw new Error(`i18n: ${name} ${res.status}`);
  return res.json();
}

function pickInitial() {
  const codes = languages.map(l => l.code);
  let saved = null;
  try { saved = localStorage.getItem(STORAGE_KEY); } catch { /* stockage indisponible */ }
  if (saved && codes.includes(saved)) return saved;
  for (const nav of navigator.languages || [navigator.language]) {
    const c = String(nav || '').slice(0, 2).toLowerCase();
    if (codes.includes(c)) return c;
  }
  return codes.includes(CONFIG.defaultLocale) ? CONFIG.defaultLocale : REFERENCE;
}

export async function initI18n() {
  languages = await fetchJson('languages.json');
  fallback = await fetchJson(`${REFERENCE}.json`);
  await setLocale(pickInitial(), { silent: true });
}

export async function setLocale(code, { silent = false } = {}) {
  if (!languages.some(l => l.code === code)) code = REFERENCE;
  dict = code === REFERENCE ? fallback : await fetchJson(`${code}.json`).catch(() => fallback);
  locale = code;
  document.documentElement.lang = code;
  try { localStorage.setItem(STORAGE_KEY, code); } catch { /* ignore */ }
  if (!silent) listeners.forEach(fn => fn(code));
}

export const getLocale = () => locale;
export const getLanguages = () => languages.slice();
export const onLocaleChange = fn => { listeners.add(fn); return () => listeners.delete(fn); };

// Les clés JSON peuvent elles-mêmes contenir des points (ex. perm["teams.manage"].t) :
// à chaque niveau on essaie d'abord le plus long segment existant.
function lookup(obj, key) {
  const parts = key.split('.');
  let o = obj, i = 0;
  while (i < parts.length) {
    if (!o || typeof o !== 'object') return undefined;
    let found = false;
    for (let j = parts.length; j > i; j--) {
      const k = parts.slice(i, j).join('.');
      if (k in o) { o = o[k]; i = j; found = true; break; }
    }
    if (!found) return undefined;
  }
  return o;
}

/**
 * t('events.count', { n: 3 }) — interpolation {var} ; pluriel si la valeur
 * est un objet { zero?, one, other } et que vars.n est fourni.
 */
export function t(key, vars = {}) {
  let v = lookup(dict, key);
  if (v === undefined) v = lookup(fallback, key);
  if (v === undefined) return key;
  if (v && typeof v === 'object') {
    const n = Number(vars.n ?? 0);
    const rule = n === 0 && v.zero !== undefined ? 'zero' : new Intl.PluralRules(locale).select(n);
    v = v[rule] ?? v.other ?? '';
  }
  return String(v).replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? `{${k}}`));
}

// ── Formats (dates, nombres) dans la langue courante ──────────────
// Format horaire choisi dans les préférences : 'auto' (selon la langue), '24' ou '12'
let hourPref = 'auto';
export const setHourFormat = v => { hourPref = ['12', '24'].includes(v) ? v : 'auto'; };
const hc = () => (hourPref === 'auto' ? {} : { hourCycle: hourPref === '12' ? 'h12' : 'h23' });
export const fmt = {
  date: (d, o = { day: 'numeric', month: 'short' }) => new Intl.DateTimeFormat(locale, o).format(new Date(d)),
  dateLong: d => new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(d)),
  time: d => new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', ...hc() }).format(new Date(d)),
  dateTime: d => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...hc() }).format(new Date(d)),
  weekday: (d, style = 'short') => new Intl.DateTimeFormat(locale, { weekday: style }).format(new Date(d)),
  month: d => new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(new Date(d)),
  number: n => new Intl.NumberFormat(locale).format(n),
  percent: n => new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(n),
  money: (cents, currency = 'EUR') => new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100),
  relative(d) {
    const diff = (new Date(d) - Date.now()) / 1000;
    const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    const steps = [[60, 'second'], [3600, 'minute'], [86400, 'hour'], [604800, 'day'], [2629800, 'week'], [31557600, 'month'], [Infinity, 'year']];
    const div = { second: 1, minute: 60, hour: 3600, day: 86400, week: 604800, month: 2629800, year: 31557600 };
    const [, unit] = steps.find(([lim]) => Math.abs(diff) < lim);
    return rtf.format(Math.round(diff / div[unit]), unit);
  },
};
