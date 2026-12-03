/**
 * assistant/nlu.js – разбиране на естествен език (NLU) за асистента.
 *
 * Без външен AI: правила, речници и регулярни изрази на три езика
 * (български, английски, немски). Стъпки:
 *
 *  1. normalize()     – малки букви, числа с думи → цифри ("три евро и петдесет" → 3,50),
 *                       "лева" → маркер за превръщане в евро.
 *  2. detectLang()    – на какъв език е съобщението (кирилица → bg; немски/английски
 *                       по характерни думи). Асистентът отговаря на същия език.
 *  3. detectIntent()  – какво иска човекът: да запише разход, да пита колко е
 *                       похарчил, отчет, план, съвет, цел, лимит, отмяна…
 *  4. parsePeriod()   – за кой период пита: днес, вчера, тази/миналата седмица,
 *                       този/миналия месец, месец по име, тази година.
 *  5. parseCategory() – за коя категория пита ("за храна", "for groceries", "für Essen").
 *  6. splitItems()    – едно изречение с няколко разхода: "кафе 3,50 и обяд 12 вчера".
 */

const { CATEGORIES } = require('../../categories');
const { KEYWORDS } = require('../categorizer');
const { today, currentMonth, addMonths, daysInMonth, pad } = require('../../lib/dates');

/* ---------------- 1) Нормализация ---------------- */

const NUM_WORDS = {
  // български
  'нула': 0, 'един': 1, 'една': 1, 'едно': 1, 'два': 2, 'две': 2, 'три': 3, 'четири': 4, 'пет': 5, 'шест': 6, 'седем': 7,
  'осем': 8, 'девет': 9, 'десет': 10, 'единадесет': 11, 'дванадесет': 12, 'петнадесет': 15, 'двайсет': 20, 'двадесет': 20,
  'трийсет': 30, 'тридесет': 30, 'четирийсет': 40, 'четиридесет': 40, 'петдесет': 50, 'шейсет': 60, 'шестдесет': 60,
  'седемдесет': 70, 'осемдесет': 80, 'деветдесет': 90, 'сто': 100, 'двеста': 200, 'триста': 300, 'петстотин': 500, 'хиляда': 1000,
  // английски
  'one': 1, 'two': 2, 'three': 3, 'four': 4, 'five': 5, 'six': 6, 'seven': 7, 'eight': 8, 'nine': 9, 'ten': 10, 'twelve': 12,
  'fifteen': 15, 'twenty': 20, 'thirty': 30, 'forty': 40, 'fifty': 50, 'sixty': 60, 'seventy': 70, 'eighty': 80, 'ninety': 90,
  'hundred': 100, 'thousand': 1000,
  // немски
  'eins': 1, 'zwei': 2, 'drei': 3, 'vier': 4, 'fünf': 5, 'sechs': 6, 'sieben': 7, 'acht': 8, 'neun': 9, 'zehn': 10, 'zwölf': 12,
  'fünfzehn': 15, 'zwanzig': 20, 'dreißig': 30, 'vierzig': 40, 'fünfzig': 50, 'sechzig': 60, 'siebzig': 70, 'achtzig': 80,
  'neunzig': 90, 'hundert': 100, 'tausend': 1000,
};

function normalize(input) {
  let t = ` ${String(input || '').replace(/\s+/g, ' ').trim()} `;
  // Числа с думи → цифри (само цели думи).
  t = t.replace(/(?<=\s)([a-zа-яäöüß]+)(?=[\s,.!?])/gi, w => (NUM_WORDS[w.toLowerCase()] !== undefined ? String(NUM_WORDS[w.toLowerCase()]) : w));
  // "20 и 5" / "twenty five" → 25
  t = t.replace(/\s([2-9]0)\s+(?:и\s+)?([1-9])(?=\s)/g, (_, a, b) => ` ${Number(a) + Number(b)}`);
  // "3 евро и 50 (стотинки|цента)" → "3,50 евро"
  t = t.replace(/(\d+)\s*(евро|euros?|eur|€|лева|лв\.?)\s*(?:и|and|und)\s*(\d{1,2})(?:\s*(?:стотинки|цента|cents?|cent))?(?=[\s,.!?])/gi,
    (_, a, cur, b) => ` ${a},${b.padStart(2, '0')} ${cur}`);
  // "€3.50" → "3.50 €"
  t = t.replace(/€\s?(\d+(?:[.,]\d{1,2})?)/g, ' $1 €');
  return t.replace(/\s+/g, ' ').trim();
}

/* ---------------- 2) Език на съобщението ---------------- */

const DE_WORDS = /\b(ich|habe|hab|wie|viel|was|und|der|die|das|für|mein|meine|ausgegeben|letzten|diesen|monat|woche|heute|gestern|kann|bitte|danke|zeig|wo|warum|sparen|geld)\b|[äöüß]/gi;
const EN_WORDS = /\b(i|how|much|what|did|spend|spent|the|my|for|this|last|month|week|today|yesterday|can|please|thanks|show|where|why|save|money|give|me|plan|tips|is|am|are|and|should|buy|afford)\b/gi;

function detectLang(text, fallback) {
  if (/[а-яё]/i.test(text)) return 'bg';
  const de = (text.match(DE_WORDS) || []).length;
  const en = (text.match(EN_WORDS) || []).length;
  if (de >= 2 && de >= en) return 'de';
  if (en >= 2 && en > de) return 'en';
  return fallback;
}

/* ---------------- 3) Намерение ---------------- */

const R = {
  question: /(\?|(^|\s)(колко|как|какво|какъв|каква|какви|кога|къде|защо|кои|коя|кое|кой|покажи|кажи|дай ми|има ли|разкажи|how|what|when|where|why|which|show|tell|give me|do i|did i|can i|am i|is my|wie|was|wann|wo|warum|welche|welcher|zeig|sag|gib mir|kann ich|habe ich|bin ich)(\s|$))/i,
  help: /(какво можеш|какво умееш|как работиш|помощ|^помогни|what can you do|how do you work|^help\b|was kannst du|hilfe)/i,
  greet: /^(здравей|здрасти|здрасте|здравейте|привет|хей|ехо|добро утро|добър ден|добър вечер|hi|hello|hey|good (morning|evening|afternoon)|hallo|guten (morgen|tag|abend)|servus|moin|grüß)(?=[\s!,.?]|$)/i,
  bye: /(довиждане|до скоро|чао|лека нощ|това е всичко|bye|goodbye|see you|good night|that's all|tschüss|auf wiedersehen|bis bald|gute nacht)/i,
  thanks: /(благодаря|мерси|супер|страхотно|thanks|thank you|great|awesome|danke|super)/i,
  whoami: /(кой си|коя си|как се казваш|кой си ти|who are you|your name|wer bist du|wie heißt du)/i,
  undo: /(отмени|изтрий последн|махни последн|изтрий го|грешка беше|undo|delete (the )?last|remove (the )?last|cancel that|rückgängig|lösch\w* (den |die |das )?letzte|mach das rückgängig)/i,
  export: /(експорт|изтегли|свали|таблиц|excel|ексел|csv|xlsx|export|download|spreadsheet|tabelle|herunterladen)/i,
  safe: /(колко (мога|да) (да )?харч|мога ли да харч|колко ми остава за днес|за днес|днешн\w* сум|can i (still )?spend|how much can i spend|safe to spend|left for today|kann ich (noch )?ausgeben|wie viel kann ich|heute noch)/i,
  plan: /(план|бюджет|следващия месец|догодина|прогноз|next month|plan|budget|forecast|nächsten monat|prognose|haushaltsplan)/i,
  advice: /(съвет|спест|намал|внимава|икономис|оптимиз|съкрат|пестя|tips?\b|advice|advise|sav(e|ing)|cut\b|reduce|careful|watch out|optimi[sz]|sparen|spar\b|tipps?|ratschlag|reduzier|achten|kürzen)/i,
  report: /(отчет|обобщ|резюме|как мина|как се справих|report|summary|overview|how did i do|bericht|zusammenfassung|überblick|wie lief)/i,
  invest: /(инвестиц|инвестира|портфейл|акци|крипто|биткойн|етф|etf|invest|portfolio|stocks|crypto|bitcoin|investition|aktien|depot|anlage)/i,
  goals: /(цел|цели|goal|goals|ziel|ziele)/i,
  subs: /(абонамент|subscription|abo\b|abos\b|abonnement)/i,
  health: /(финансов\S* (ми )?здраве|здравето|оценк|health|score|gesundheit|punktzahl)/i,
  afford: /(да си купя|да купя ли|мога ли да си позволя|позволя ли|струва ли си да|can i afford|should i buy|afford|kann ich mir|leisten|soll ich .*kaufen)/i,
  top: /(най-много|най-голям|за какво харч|къде отиват|biggest|most\b|top\b|where does my money|wofür|am meisten|größte)/i,
  balance: /(баланс|остатък|колко (ми )?остава|колко имам|balance|how much do i have|money left|saldo|übrig|wie viel habe ich)/i,
  earned: /(изкарах|приход|заплат|получих|спечелих|earned|income|got paid|salary|einnahmen|verdient|bekommen|gehalt)/i,
  spent: /(похарч|харч|разход|изхарч|платих|дадох|отиде|отидоха|spent|spend|expenses|spending|paid|ausgegeben|ausgaben|bezahlt)/i,
  setLimit: /(лимит|limit)/i,
  createGoal: /(искам да спестя|искам да събера|спестявам за|нова цел|want to save|save up|saving for|new goal|möchte .*sparen|sparen für|neues ziel)/i,
  incomeVerb: /(^|\s)(получих|изкарах|взех|спечелих|got|received|earned|bekommen|erhalten|verdient)(\s|$)/i,
};

/** Сума в текста (първата): число с точка/запетая, по избор валута. */
function findAmounts(text) {
  return [...text.matchAll(/(?:^|[\s(])(\d{1,7}(?:[.,]\d{1,2})?)\s*(€|eur|euro|евро|лв\.?|лева|bgn)?(?=[\s,.!?)]|$)/gi)]
    .map(m => ({ value: Number(m[1].replace(',', '.')), bgn: /лв|лева|bgn/i.test(m[2] || ''), raw: m[0] }))
    .filter(a => a.value > 0);
}

function detectIntent(text) {
  const t = text.toLowerCase();
  const amounts = findAmounts(t);
  const isQ = R.question.test(t);
  const has = k => R[k].test(t);

  if (!amounts.length) {
    if (has('whoami')) return 'whoami';
    if (has('help')) return 'help';
    if (has('greet') && t.split(' ').length <= 4) return 'greet';
    if (has('thanks') && t.split(' ').length <= 4) return 'thanks';
    if (has('bye') && t.split(' ').length <= 5) return 'bye';
  }
  if (has('undo') && !isQ) return 'undo';
  if (has('afford')) return 'afford';
  if (has('setLimit') && amounts.length && !isQ) return 'setLimit';
  if (has('createGoal') && amounts.length) return 'createGoal';
  if (amounts.length && !isQ && !has('report') && !has('plan') && !has('advice')) return 'add';

  for (const k of ['invest', 'safe', 'plan', 'advice', 'report', 'goals', 'subs', 'health', 'top', 'spent', 'earned', 'balance', 'export']) {
    if (has(k)) return k;
  }
  if (amounts.length) return 'add';
  if (has('greet')) return 'greet';
  if (has('thanks')) return 'thanks';
  return 'unknown';
}

/* ---------------- 4) Период ---------------- */

const MONTHS = [
  ['януари', 'january', 'januar'], ['февруари', 'february', 'februar'], ['март', 'march', 'märz'], ['април', 'april', 'april'],
  ['май', 'may', 'mai'], ['юни', 'june', 'juni'], ['юли', 'july', 'juli'], ['август', 'august', 'august'],
  ['септември', 'september', 'september'], ['октомври', 'october', 'oktober'], ['ноември', 'november', 'november'], ['декември', 'december', 'dezember'],
];

const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/**
 * Връща { from, to, key, month? } – key е за текста на отговора:
 * today, yesterday, week, lastWeek, month, lastMonth, year, namedMonth.
 */
function parsePeriod(text) {
  const t = ` ${text.toLowerCase()} `;
  const now = new Date();
  const todayIso = today();
  const month = currentMonth();
  const monthRange = m => ({ from: `${m}-01`, to: `${m}-${pad(daysInMonth(m))}` });

  if (/(\s)(днес|today|heute)(\s|\?|$)/.test(t)) return { from: todayIso, to: todayIso, key: 'today' };
  if (/(\s)(вчера|yesterday|gestern)(\s|\?|$)/.test(t)) { const d = new Date(now); d.setDate(d.getDate() - 1); return { from: iso(d), to: iso(d), key: 'yesterday' }; }
  const monday = new Date(now); monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  if (/(миналата седмица|last week|letzte woche|letzten woche|vergangene woche)/.test(t)) {
    const a = new Date(monday); a.setDate(a.getDate() - 7); const b = new Date(monday); b.setDate(b.getDate() - 1);
    return { from: iso(a), to: iso(b), key: 'lastWeek' };
  }
  if (/(тази седмица|седмица|this week|week|diese woche|woche)/.test(t)) return { from: iso(monday), to: todayIso, key: 'week' };
  if (/(миналия месец|предишния месец|last month|previous month|letzten monat|vormonat|vorigen monat)/.test(t)) return { ...monthRange(addMonths(month, -1)), key: 'lastMonth', month: addMonths(month, -1) };
  if (/(тази година|годината|this year|year|dieses jahr|jahr)/.test(t)) return { from: `${month.slice(0, 4)}-01-01`, to: todayIso, key: 'year' };
  for (let i = 0; i < 12; i++) {
    if (MONTHS[i].some(name => new RegExp(`(\\s|^)${name}(\\s|\\?|$)`).test(t))) {
      let m = `${month.slice(0, 4)}-${pad(i + 1)}`;
      if (m > month) m = addMonths(m, -12); // "декември" през януари = миналия декември
      return { ...monthRange(m), key: 'namedMonth', month: m };
    }
  }
  return { ...monthRange(month), key: 'month', month };
}

/* ---------------- 5) Категория ---------------- */

/** Намира категория по имената ѝ (на 3 езика) и ключовите думи. */
function parseCategory(text, type = 'expense') {
  const t = ` ${text.toLowerCase()} `;
  const words = t.split(/[^\p{L}&]+/u).filter(w => w.length >= 3);
  const DICTS = { en: require('../../locales/en'), de: require('../../locales/de') };
  let best = null;
  // Връща id на категорията; ако е намерена само по ключова дума (не по име), byName = false.
  for (const c of CATEGORIES.filter(x => x.type === type)) {
    const names = [c.bg, DICTS.en[c.bg], DICTS.de[c.bg]].filter(Boolean).join(' ').toLowerCase().split(/[^\p{L}&]+/u).filter(w => w.length >= 4);
    let score = 0;
    for (const n of names) if (words.some(w => w.slice(0, 5) === n.slice(0, 5))) score += 2;
    for (const k of KEYWORDS[c.id] || []) if (k.length >= 3 && t.includes(k)) score += 1;
    if (score > (best?.score || 0)) best = { id: c.id, score, byName: score >= 2 };
  }
  return best?.id || null;
}

/** Като parseCategory, но казва и дали е по име на категория. */
function parseCategoryInfo(text, type = 'expense') {
  const id = parseCategory(text, type);
  if (!id) return null;
  const t = text.toLowerCase();
  const DICTS = { en: require('../../locales/en'), de: require('../../locales/de') };
  const c = CATEGORIES.find(x => x.id === id);
  const names = [c.bg, DICTS.en[c.bg], DICTS.de[c.bg]].filter(Boolean).join(' ').toLowerCase().split(/[^\p{L}&]+/u).filter(w => w.length >= 4);
  const words = t.split(/[^\p{L}&]+/u);
  return { id, byName: names.some(n => words.some(w => w.slice(0, 5) === n.slice(0, 5))) };
}

/* ---------------- 6) Няколко записа в едно съобщение ---------------- */

const STRIP_VERBS = /(^|\s)(добави|добавете|запиши|запишете|въведи|сложи|отбележи|похарчих|изхарчих|платих|дадох|купих|харчих|add|log|record|put|i spent|spent|i paid|paid|i bought|bought|füge|trag|ich habe|habe|hab|ausgegeben|bezahlt|gekauft|bitte|моля|please)(?=\s|$)/gi;

/** Разделя на отделни записи: "кафе 3,50 и обяд 12" → ["кафе 3,50", "обяд 12"]. */
function splitItems(text) {
  return text
    .split(/\s*(?:;|\n|,\s+(?=\D)|\s(?:и още|и|плюс|после|също|and also|and|plus|also|then|und|sowie|dann|außerdem)\s)\s*/i)
    .map(s => s.trim()).filter(Boolean);
}

module.exports = { normalize, detectLang, detectIntent, parsePeriod, parseCategory, parseCategoryInfo, splitItems, findAmounts, STRIP_VERBS, R };
