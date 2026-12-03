/**
 * voice.js – гласово въвеждане на български (Web Speech API).
 *
 * Натискаш микрофона и казваш „кафе три лева и петдесет вчера“ или
 * „бензин шейсет евро“. Браузърът превръща речта в текст, а сървърът
 * (/api/quick-parse) го разбира като разход.
 *
 * Поддържа се в Chrome (Android и компютър) и в Safari на iPhone (iOS 14.5+).
 * Където няма поддръжка, бутонът показва съобщение.
 */

import { t, langInfo } from './i18n.js';

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

export const voiceSupported = !!Recognition;

/** Думи за числа, които разпознаването понякога връща като текст. */
const NUMBER_WORDS = {
  'нула': 0, 'един': 1, 'една': 1, 'едно': 1, 'два': 2, 'две': 2, 'три': 3, 'четири': 4, 'пет': 5, 'шест': 6,
  'седем': 7, 'осем': 8, 'девет': 9, 'десет': 10, 'двайсет': 20, 'двадесет': 20, 'трийсет': 30, 'тридесет': 30,
  'четирийсет': 40, 'четиридесет': 40, 'петдесет': 50, 'шейсет': 60, 'шестдесет': 60, 'седемдесет': 70,
  'осемдесет': 80, 'деветдесет': 90, 'сто': 100,
};

/**
 * Приготвя казаното за разчитане: „три евро и петдесет“ → „3,50“,
 * „петнайсет лева“ → „15“. Простите случаи са достатъчни за демонстрация.
 */
export function normalizeSpeech(text) {
  let t = ` ${text.toLowerCase()} `;
  for (const [w, n] of Object.entries(NUMBER_WORDS)) t = t.replace(new RegExp(`\\s${w}(?=\\s)`, 'g'), ` ${n}`);
  // „двайсет и пет“ → 25 (десетици + единици)
  t = t.replace(/\s([2-9]0)\s+и\s+([1-9])(?=\s)/g, (_, a, b) => ` ${Number(a) + Number(b)}`);
  t = t.replace(/(\d+)\s+(евро|лева|лв\.?)\s+и\s+(\d{1,2})(\s+стотинки|\s+цента)?/g, (_, a, _c, b) => ` ${a},${b.padStart(2, '0')}`);
  t = t.replace(/(\d+)\s+(евро|лева|лв\.?)/g, ' $1');
  t = t.replace(/(\d+)\s+и\s+(\d{1,2})\b/g, '$1,$2');
  return t.replace(/\s+/g, ' ').trim();
}

/**
 * Слуша веднъж и връща казания текст.
 * @param {(state:'listening'|'idle') => void} onState
 */
export function listenOnce(onState = () => {}) {
  return new Promise((resolve, reject) => {
    if (!Recognition) return reject(new Error(t('Гласовото въвеждане не се поддържа от този браузър')));
    const rec = new Recognition();
    rec.lang = langInfo().speech; // гласът разпознава избрания език
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    let done = false;
    rec.onresult = e => { done = true; resolve(normalizeSpeech(e.results[0][0].transcript)); };
    rec.onerror = e => { if (!done) reject(new Error(e.error === 'not-allowed' ? t('Разреши достъп до микрофона') : t('Не чух нищо. Опитай пак.'))); };
    rec.onend = () => { onState('idle'); if (!done) reject(new Error(t('Не чух нищо. Опитай пак.'))); };
    onState('listening');
    rec.start();
  });
}
