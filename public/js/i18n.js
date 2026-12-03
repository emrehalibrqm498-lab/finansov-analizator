/**
 * i18n.js – езици на интерфейса: български (основен), английски и немски.
 *
 * Използване:   t('Записи')                       → 'Transactions'
 *               t('Остават {n} дни', { n: 5 })    → 'Remaining 5 days'
 *
 * Ключът е българският текст. Така кодът се чете лесно, а ако някъде липсва
 * превод, се показва българският текст вместо празно място.
 * Речниците са в папка locales/. Изборът се пази в браузъра и в бисквитка,
 * за да го знае и сървърът (съветите, отчетите и грешките идват преведени).
 */

import en from './locales/en.js';
import de from './locales/de.js';

export const LANGUAGES = [
  { id: 'bg', label: 'Български', short: 'BG', locale: 'bg-BG', speech: 'bg-BG' },
  { id: 'en', label: 'English', short: 'EN', locale: 'en-GB', speech: 'en-US' },
  { id: 'de', label: 'Deutsch', short: 'DE', locale: 'de-DE', speech: 'de-DE' },
];
const DICTS = { en, de };

function detect() {
  try {
    const saved = localStorage.getItem('lang');
    if (LANGUAGES.some(l => l.id === saved)) return saved;
  } catch { /* частен режим – продължаваме */ }
  return 'bg'; // по подразбиране – български; другите езици се избират ръчно
}

export let lang = detect();
document.documentElement.lang = lang;
document.cookie = `fa_lang=${lang}; Path=/; Max-Age=31536000; SameSite=Lax`;

/** Информация за текущия език (locale за числата и датите, език за гласа). */
export const langInfo = () => LANGUAGES.find(l => l.id === lang);

/** Превежда текст. */
export function t(bg, params) {
  let text = lang === 'bg' ? bg : (DICTS[lang]?.[bg] ?? bg);
  if (params) text = text.replace(/\{(\w+)\}/g, (m, k) => (params[k] !== undefined ? params[k] : m));
  return text;
}

/** Сменя езика и презарежда интерфейса. */
export function setLang(id) {
  try { localStorage.setItem('lang', id); } catch { /* няма значение */ }
  document.cookie = `fa_lang=${id}; Path=/; Max-Age=31536000; SameSite=Lax`;
  location.reload();
}

/** Превежда статичния HTML: елементи с data-i18n (текст) и data-i18n-ph (placeholder). */
export function translateStatic(root = document) {
  root.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n || el.textContent.trim()); });
  root.querySelectorAll('[data-i18n-ph]').forEach(el => { el.placeholder = t(el.placeholder); });
  root.querySelectorAll('[data-i18n-aria]').forEach(el => el.setAttribute('aria-label', t(el.getAttribute('aria-label'))));
}
