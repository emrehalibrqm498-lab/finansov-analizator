/**
 * assistant/speech.js – гласът на асистента (говорене и слушане) в браузъра.
 *
 *  ГОВОРЕНЕ (Text-to-Speech): window.speechSynthesis
 *   - взимаме гласовете, инсталирани на телефона/компютъра;
 *   - избираме глас на нужния език и с нужния пол (мъж/жена) – браузърът не казва
 *     пола, затова го познаваме по името на гласа („Ivan“, „Zira“, „Female“…);
 *     ако няма такъв, променяме височината на гласа (pitch);
 *   - Chrome прекъсва дълги изречения след ~15 секунди, затова разделяме текста
 *     на изречения и ги казваме едно по едно.
 *
 *  СЛУШАНЕ (Speech-to-Text): SpeechRecognition (Chrome, Edge, Safari)
 *   - показва думите още докато говориш (interimResults);
 *   - спира сам, когато направиш пауза.
 */

import { normalizeSpeech } from '../voice.js';

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
export const sttSupported = !!Recognition;
export const ttsSupported = 'speechSynthesis' in window;

const SPEECH_LANG = { bg: 'bg-BG', en: 'en-US', de: 'de-DE' };

/* ---------------- Гласове ---------------- */

let voices = [];
function refreshVoices() { voices = ttsSupported ? speechSynthesis.getVoices() : []; }
if (ttsSupported) {
  refreshVoices();
  speechSynthesis.addEventListener?.('voiceschanged', refreshVoices);
}

/** Изчаква гласовете да се заредят (в Chrome идват малко след старта). */
export function loadVoices() {
  return new Promise(resolve => {
    refreshVoices();
    if (voices.length || !ttsSupported) return resolve(voices);
    const done = () => { refreshVoices(); resolve(voices); };
    speechSynthesis.addEventListener?.('voiceschanged', done, { once: true });
    setTimeout(done, 1200);
  });
}

// Имената се сравняват като цели думи – иначе „Bulgarian“ съдържа „aria“ и Иван става жена.
const FEMALE = /\b(female|woman|frau|жена|zira|samantha|victoria|karen|moira|tessa|fiona|susan|hazel|libby|sonia|aria|jenny|emma|anna|petra|katja|hedda|marlene|vicki|helena|daria|kalina|elena|maria|sara|amelie|seraphina|ava|allison|serena|kate|catherine)\b|google (uk english female|us english|deutsch|български)/i;
const MALE = /\b(male|man|mann|мъж|david|mark|daniel|alex|fred|george|ryan|guy|stefan|markus|hans|conrad|ivan|yuri|thomas|oliver|killian|florian|jonas|tom|aaron|arthur|christopher|eric|james)\b|google uk english male/i;

/** Пол по името на гласа: 'female', 'male' или null (не се знае). */
export function voiceGender(v) {
  if (FEMALE.test(v.name)) return 'female';
  if (MALE.test(v.name)) return 'male';
  return null;
}

/** Гласовете за даден език (bg/en/de). */
export function voicesFor(lang) {
  const code = SPEECH_LANG[lang] || lang;
  const pre = code.slice(0, 2).toLowerCase();
  return voices.filter(v => v.lang && v.lang.replace('_', '-').toLowerCase().startsWith(pre));
}

/** Най-подходящият глас: избраният от потребителя → същия пол → какъвто има. */
export function pickVoice(lang, gender, voiceURI) {
  const list = voicesFor(lang);
  if (voiceURI) {
    const chosen = list.find(v => v.voiceURI === voiceURI);
    if (chosen) return chosen;
  }
  const sameGender = list.filter(v => voiceGender(v) === gender);
  // По-естествените гласове (Neural/Natural/Google/Premium) имат предимство.
  const rank = v => (/natural|neural|premium|enhanced|online/i.test(v.name) ? 0 : /google/i.test(v.name) ? 1 : 2);
  const sorted = arr => [...arr].sort((a, b) => rank(a) - rank(b));
  return sorted(sameGender)[0] || sorted(list.filter(v => voiceGender(v) !== (gender === 'male' ? 'female' : 'male')))[0] || sorted(list)[0] || null;
}

/* ---------------- Говорене ---------------- */

const SPOKEN = {
  bg: { eur: 'евро', minus: 'минус', pct: 'процента' },
  en: { eur: 'euros', minus: 'minus', pct: 'percent' },
  de: { eur: 'Euro', minus: 'minus', pct: 'Prozent' },
};

/** Текстът, както трябва да се каже: без ** и •, „€“ → „евро“ и т.н. */
export function cleanForSpeech(text, lang = 'bg') {
  const w = SPOKEN[lang] || SPOKEN.bg;
  return String(text)
    .replace(/\*\*/g, '')
    .replace(/^\s*[•\-]\s*/gm, '')
    .replace(/^\s*(\d+)\.\s+/gm, '$1) ')
    .replace(/€\s?(\d[\d.,\s]*)/g, `$1 ${w.eur}`)
    .replace(/(\d[\d.,]*)\s?€/g, `$1 ${w.eur}`)
    .replace(/−(?=\d)/g, `${w.minus} `)
    .replace(/(\d)\s?%/g, `$1 ${w.pct}`)
    .replace(/[„“”"]/g, '')
    .replace(/\n+/g, '. ')
    .replace(/:\s*\./g, ':')
    .replace(/\.\s*\./g, '.')
    .trim();
}

let speakToken = 0;

/**
 * Казва текста. opts: { lang, gender, voiceURI, rate, onstart, onend }.
 * Връща Promise, който се изпълнява, когато свърши (или бъде прекъснат).
 */
export function speak(text, opts = {}) {
  if (!ttsSupported) { opts.onend?.(); return Promise.resolve(); }
  stopSpeaking();
  const token = ++speakToken;
  const lang = opts.lang || 'bg';
  const voice = pickVoice(lang, opts.gender, opts.voiceURI);
  // Ако гласът не е от избрания пол – правим го по-висок или по-нисък.
  let pitch = 1;
  if (voice && voiceGender(voice) !== opts.gender) pitch = opts.gender === 'male' ? 0.75 : 1.2;
  const sentences = cleanForSpeech(text, lang).match(/[^.!?;]+[.!?;]*/g) || [];
  return new Promise(resolve => {
    let i = 0;
    const finish = () => { if (token === speakToken) opts.onend?.(); resolve(); };
    const next = () => {
      if (token !== speakToken) return resolve();
      if (i >= sentences.length) return finish();
      const u = new SpeechSynthesisUtterance(sentences[i++].trim());
      u.lang = voice?.lang || SPEECH_LANG[lang];
      if (voice) u.voice = voice;
      u.rate = opts.rate || 1;
      u.pitch = pitch;
      u.onend = next;
      u.onerror = next;
      u.onboundary = () => opts.onword?.();
      speechSynthesis.speak(u);
    };
    opts.onstart?.();
    next();
  });
}

export function stopSpeaking() {
  speakToken++;
  if (ttsSupported) speechSynthesis.cancel();
}

export const isSpeaking = () => ttsSupported && speechSynthesis.speaking;

/* ---------------- Слушане ---------------- */

/**
 * Слуша едно изказване. Връща { promise, stop, cancel }.
 * opts: { lang, oninterim(text), onstart }.
 */
export function listen(opts = {}) {
  let rec, cancelled = false, finalText = '', interim = '';
  const promise = new Promise((resolve, reject) => {
    if (!Recognition) return reject(new Error('unsupported'));
    rec = new Recognition();
    rec.lang = SPEECH_LANG[opts.lang] || 'bg-BG';
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    rec.onstart = () => opts.onstart?.();
    rec.onresult = e => {
      interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) finalText += e.results[i][0].transcript;
        else interim += e.results[i][0].transcript;
      }
      opts.oninterim?.((finalText + ' ' + interim).trim());
    };
    rec.onerror = e => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') reject(new Error('not-allowed'));
    };
    rec.onend = () => {
      if (cancelled) return resolve('');
      const text = (finalText || interim).trim();
      resolve(opts.lang === 'bg' || !opts.lang ? normalizeSpeech(text) : text);
    };
    try { rec.start(); } catch (err) { reject(err); }
  });
  return {
    promise,
    stop: () => { try { rec?.stop(); } catch { /* вече е спряно */ } },
    cancel: () => { cancelled = true; try { rec?.abort(); } catch { /* вече е спряно */ } },
  };
}
