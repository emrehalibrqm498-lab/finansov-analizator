/**
 * routes/assistant.js – AI асистентът.
 *
 * GET    /api/assistant            → настройки + последните съобщения
 * PUT    /api/assistant/settings   { name, gender, voice, rate, autospeak }
 * POST   /api/assistant/message    { text, kind: 'text'|'voice' } → отговор
 * POST   /api/assistant/file       { filename, data (base64) } → чете Excel/CSV и предлага внос
 * POST   /api/assistant/action     { messageId, action: 'undo'|'apply_plan'|'import' } → бутоните в картите
 * DELETE /api/assistant/messages   → изчиства разговора
 *
 * Асистентът отговаря на езика на съобщението: ако пишеш на немски, отговаря на
 * немски, дори интерфейсът да е на български (виж nlu.detectLang).
 */

const { all, get, run, transaction } = require('../db');
const { HttpError } = require('../lib/router');
const { tr, currentLang, runWithLang, fmtEur: eur, currentCurrency } = require('../i18n');
const engine = require('../smart/assistant/engine');
const nlu = require('../smart/assistant/nlu');
const llm = require('../smart/assistant/llm');
const { parseSpreadsheet } = require('../smart/spreadsheet');
const { analyze, normalize, commitItems } = require('../smart/importer');
const { forecastNextMonth } = require('../smart/forecast');
const { getCategory } = require('../categories');

const DEFAULT_NAMES = { female: { bg: 'Ема', en: 'Emma', de: 'Emma' }, male: { bg: 'Алекс', en: 'Alex', de: 'Alex' } };

function getSettings(userId) {
  let s = get('SELECT * FROM assistant WHERE user_id = ?', userId);
  if (!s) {
    run('INSERT INTO assistant (user_id, name, gender) VALUES (?, ?, ?)', userId, DEFAULT_NAMES.female[currentLang()], 'female');
    s = get('SELECT * FROM assistant WHERE user_id = ?', userId);
    s.isNew = true;
  }
  return { ...s, autospeak: !!s.autospeak };
}

/** Съобщение от базата → за браузъра (без тежките данни за вноса). */
function toClient(m) {
  const data = m.data ? JSON.parse(m.data) : {};
  const cards = (data.cards || []).map(c => (c.type === 'import' ? { ...c, items: undefined } : c));
  return { id: m.id, role: m.role, kind: m.kind, text: m.text, cards, chips: data.chips || [], lang: data.lang, created_at: m.created_at };
}

function save(userId, role, kind, text, data = {}) {
  const info = run('INSERT INTO assistant_messages (user_id, role, kind, text, data) VALUES (?, ?, ?, ?, ?)',
    userId, role, kind, text, JSON.stringify(data));
  // Пазим най-много 300 съобщения на потребител.
  run(`DELETE FROM assistant_messages WHERE user_id = ? AND id NOT IN
       (SELECT id FROM assistant_messages WHERE user_id = ? ORDER BY id DESC LIMIT 300)`, userId, userId);
  return toClient(get('SELECT * FROM assistant_messages WHERE id = ?', Number(info.lastInsertRowid)));
}

module.exports = function (router) {
  router.get('/api/assistant', (req, res, { user }) => {
    const settings = getSettings(user.id);
    const messages = all(`SELECT * FROM (SELECT * FROM assistant_messages WHERE user_id = ? ORDER BY id DESC LIMIT 60) ORDER BY id`, user.id).map(toClient);
    const intro = `${tr('Здравей, {u}!', { u: user.username })} ${engine.help(settings).text}`;
    return { settings, messages, llm: llm.enabled(), username: user.username, intro, chips: engine.chips(['add', 'spentMonth', 'advice', 'plan']) };
  }, { auth: true });

  router.put('/api/assistant/settings', (req, res, { body, user }) => {
    const s = getSettings(user.id);
    const name = String(body.name ?? s.name).trim().slice(0, 24);
    if (!name) throw new HttpError(400, 'Името е задължително');
    const gender = body.gender === 'male' ? 'male' : body.gender === 'female' ? 'female' : s.gender;
    const rate = Math.min(1.6, Math.max(0.6, Number(body.rate ?? s.rate) || 1));
    const voice = body.voice === undefined ? s.voice : (String(body.voice || '').slice(0, 200) || null);
    const autospeak = body.autospeak === undefined ? s.autospeak : !!body.autospeak;
    run('UPDATE assistant SET name = ?, gender = ?, voice = ?, rate = ?, autospeak = ? WHERE user_id = ?', name, gender, voice, rate, autospeak ? 1 : 0, user.id);
    return getSettings(user.id);
  }, { auth: true });

  router.post('/api/assistant/message', async (req, res, { body, user }) => {
    const text = String(body.text || '').trim().slice(0, 1000);
    if (!text) throw new HttpError(400, 'Съобщението е празно');
    const kind = body.kind === 'voice' ? 'voice' : 'text';
    const settings = getSettings(user.id);
    const lang = nlu.detectLang(nlu.normalize(text), currentLang());
    const userMsg = save(user.id, 'user', kind, text, { lang });

    const history = all(`SELECT role, text FROM (SELECT * FROM assistant_messages WHERE user_id = ? ORDER BY id DESC LIMIT 11) ORDER BY id`, user.id).slice(0, -1);
    const reply = await runWithLang(lang, async () => {
      const r = engine.respond(user.id, text, { settings, username: user.username });
      if (r.intent === 'unknown' && llm.enabled()) {
        const answer = await llm.askLLM(user.id, text, { settings, username: user.username, lang, history });
        if (answer) return { text: answer, cards: [], chips: engine.chips(['advice', 'plan']), intent: 'llm' };
      }
      return r;
    });
    const botMsg = save(user.id, 'assistant', 'text', reply.text, { cards: reply.cards, chips: reply.chips, lang, intent: reply.intent });
    return { user: userMsg, reply: botMsg };
  }, { auth: true });

  // Excel/CSV, прикачен в чата: четем го, познаваме колоните и питаме дали да го внесем.
  router.post('/api/assistant/file', (req, res, { body, user }) => {
    const filename = String(body.filename || 'file').slice(0, 120);
    const buf = Buffer.from(String(body.data || ''), 'base64');
    if (!buf.length) throw new HttpError(400, 'Файлът е празен');
    const userMsg = save(user.id, 'user', 'file', filename, { lang: currentLang() });
    let text, cards = [], chips = [];
    try {
      const table = parseSpreadsheet(buf, filename);
      const a = analyze(table.rows);
      const m = a.mapping;
      if (m.date < 0 || (m.amount < 0 && m.debit < 0 && m.credit < 0)) throw new Error('mapping');
      const items = normalize(a.rows, user.id, { mapping: m, bgn: a.bgn });
      const ok = items.filter(i => i.ok);
      const dups = items.filter(i => i.problem === 'duplicate').length;
      const bad = items.length - ok.length - dups;
      const income = ok.filter(i => i.type === 'income').reduce((s, i) => s + i.amount, 0);
      const expense = ok.filter(i => i.type === 'expense').reduce((s, i) => s + i.amount, 0);
      const dates = ok.map(i => i.date).sort();
      if (!ok.length) {
        text = dups ? tr('Прочетох „{f}“, но всичките {n} записа вече ги има в приложението.', { f: filename, n: dups })
          : tr('Прочетох „{f}“, но не намерих редове с дата и сума.', { f: filename });
      } else {
        text = tr('Прочетох „{f}“ и намерих **{n} нови записа** ({a} – {b}): приходи {i}, разходи {e}.', {
          f: filename, n: ok.length, a: dates[0].split('-').reverse().join('.'), b: dates[dates.length - 1].split('-').reverse().join('.'), i: eur(income), e: eur(expense),
        });
        if (dups) text += ` ${tr('{n} вече ги има и ще ги пропусна.', { n: dups })}`;
        if (bad) text += ` ${tr('{n} реда без дата или сума също ще пропусна.', { n: bad })}`;
        if (a.bgn) text += ` ${currentCurrency() === 'EUR' ? tr('Сумите са в лева – превърнах ги в евро.') : tr('Сумите са в лева – превърнах ги в {c}.', { c: currentCurrency() })}`;
        text += `\n${tr('Категориите ги определих сама според описанията. Да ги внеса ли?')}`;
        cards = [{
          type: 'import', file: filename, count: ok.length, income, expense, dups, done: false,
          preview: ok.slice(0, 5).map(i => ({ date: i.date, description: i.description, amount: i.amount, type: i.type, category: i.category })),
          items: ok.map(({ date, amount, type, category, description }) => ({ date, amount, type, category, description })),
        }];
      }
    } catch (err) {
      text = err.code === 'OLD_XLS'
        ? tr('Старият формат .xls не се поддържа. Отвори файла в Excel и го запиши като .xlsx или CSV.')
        : tr('Не успях да разчета таблицата. Пробвай с .xlsx или .csv файл, в който има колони за дата и сума – или използвай подробния внос.');
      cards = [{ type: 'links', items: [{ label: tr('Внос от Excel'), href: '#/import', icon: 'upload' }] }];
    }
    const settings = getSettings(user.id);
    if (settings.gender === 'male') text = text.replace(tr('Категориите ги определих сама според описанията. Да ги внеса ли?'), tr('Категориите ги определих сам според описанията. Да ги внеса ли?'));
    const botMsg = save(user.id, 'assistant', 'text', text, { cards, chips, lang: currentLang() });
    return { user: userMsg, reply: botMsg };
  }, { auth: true });

  // Бутоните в картите: Отмени / Приеми лимитите / Внеси.
  router.post('/api/assistant/action', (req, res, { body, user }) => {
    const m = get('SELECT * FROM assistant_messages WHERE id = ? AND user_id = ?', Number(body.messageId), user.id);
    if (!m) throw new HttpError(404, 'Не е намерено');
    const data = JSON.parse(m.data || '{}');
    const lang = data.lang || currentLang();
    return runWithLang(lang, () => {
      let text;
      if (body.action === 'undo') {
        const card = (data.cards || []).find(c => c.type === 'added' && !c.undone);
        if (!card) throw new HttpError(400, 'Вече е отменено');
        const n = engine.undoCard(user.id, m.id, card, data);
        text = tr('Отмених го – изтрих {n} записа.', { n });
      } else if (body.action === 'apply_plan') {
        const card = (data.cards || []).find(c => c.type === 'plan' && !c.applied);
        if (!card) throw new HttpError(400, 'Вече е приложено');
        const f = forecastNextMonth(user.id);
        const items = f.categories.filter(c => c.type === 'expense' && c.suggestedLimit > 0 && c.variable >= 1);
        transaction(() => {
          for (const c of items) {
            run(`INSERT INTO budgets (user_id, category, monthly_limit) VALUES (?, ?, ?)
                 ON CONFLICT(user_id, category) DO UPDATE SET monthly_limit = excluded.monthly_limit`, user.id, c.category, c.suggestedLimit);
          }
        });
        card.applied = true;
        run('UPDATE assistant_messages SET data = ? WHERE id = ?', JSON.stringify(data), m.id);
        text = tr('Готово – зададох {n} лимита. Ще те предупредя, когато наближиш някой от тях.', { n: items.length });
      } else if (body.action === 'import') {
        const card = (data.cards || []).find(c => c.type === 'import' && !c.done);
        if (!card) throw new HttpError(400, 'Вече е внесено');
        const r = commitItems(user.id, card.items || []);
        card.done = true;
        card.batch = r.batch;
        run('UPDATE assistant_messages SET data = ? WHERE id = ?', JSON.stringify(data), m.id);
        const top = all(`SELECT category, SUM(amount) AS t FROM transactions WHERE user_id = ? AND import_batch = ? AND type = 'expense'
          GROUP BY category ORDER BY t DESC LIMIT 1`, user.id, r.batch)[0];
        text = tr('Внесох {n} записа.', { n: r.imported }) + (top ? ` ${tr('Най-много разходи в тях: {c} – {s}.', { c: getCategory(top.category)?.label, s: eur(top.t) })}` : '') +
          ` ${tr('Ако нещо не е наред, вносът може да се отмени от „Внос от Excel“.')}`;
      } else {
        throw new HttpError(400, 'Непознато действие');
      }
      const reply = save(user.id, 'assistant', 'text', text, { lang, chips: engine.chips(['spentMonth', 'advice']) });
      return { message: toClient(get('SELECT * FROM assistant_messages WHERE id = ?', m.id)), reply };
    });
  }, { auth: true });

  router.delete('/api/assistant/messages', (req, res, { user }) => {
    run('DELETE FROM assistant_messages WHERE user_id = ?', user.id);
    return { ok: true };
  }, { auth: true });
};
