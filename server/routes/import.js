/**
 * routes/import.js – внос на записи от Excel (.xlsx) или CSV.
 *
 * POST   /api/import/parse    { filename, data (base64) } → колони, редове, познато съпоставяне
 * POST   /api/import/preview  { rows, mapping, bgn, positiveIsIncome } → записи с категории и дубликати
 * POST   /api/import/commit   { items: [...] } → записва избраните
 * GET    /api/import/batches  → последните вносове
 * DELETE /api/import/:batch   → отменя внос (изтрива записите от него)
 *
 * Файлът се чете изцяло на сървъра с наш парсер (smart/spreadsheet.js),
 * без външни библиотеки. Сървърът не пази файла – връща таблицата на
 * браузъра, а при запис отново проверява всеки ред (не вярваме на клиента).
 */

const { all, run } = require('../db');
const { HttpError } = require('../lib/router');
const { parseSpreadsheet } = require('../smart/spreadsheet');
const { analyze, normalize, commitItems } = require('../smart/importer');

const MAX_ROWS = 2000;

module.exports = function (router) {
  router.post('/api/import/parse', (req, res, { body }) => {
    const filename = String(body.filename || '');
    const buf = Buffer.from(String(body.data || ''), 'base64');
    if (!buf.length) throw new HttpError(400, 'Файлът е празен');
    let table;
    try {
      table = parseSpreadsheet(buf, filename);
    } catch (err) {
      if (err.code === 'OLD_XLS') throw new HttpError(400, 'Старият формат .xls не се поддържа. Отвори файла в Excel и го запиши като .xlsx или CSV.');
      throw new HttpError(400, 'Файлът не може да бъде прочетен. Поддържат се .xlsx и .csv.');
    }
    const result = analyze(table.rows);
    if (!result.rows.length) throw new HttpError(400, 'В таблицата няма редове с данни');
    return { ...result, sheet: table.sheet, sheetCount: table.sheetCount };
  }, { auth: true });

  router.post('/api/import/preview', (req, res, { body, user }) => {
    const rows = Array.isArray(body.rows) ? body.rows.slice(0, MAX_ROWS) : [];
    const mapping = body.mapping || {};
    if (mapping.date < 0 || (mapping.amount < 0 && mapping.debit < 0 && mapping.credit < 0)) {
      throw new HttpError(400, 'Избери поне колона за дата и за сума');
    }
    return normalize(rows, user.id, { mapping, bgn: !!body.bgn, positiveIsIncome: body.positiveIsIncome !== false });
  }, { auth: true });

  router.post('/api/import/commit', (req, res, { body, user }) => {
    const items = Array.isArray(body.items) ? body.items.slice(0, MAX_ROWS) : [];
    if (!items.length) throw new HttpError(400, 'Няма избрани записи');
    return commitItems(user.id, items);
  }, { auth: true });

  router.get('/api/import/batches', (req, res, { user }) => all(
    `SELECT import_batch AS batch, COUNT(*) AS count, MIN(date) AS from_date, MAX(date) AS to_date, MAX(created_at) AS created
     FROM transactions WHERE user_id = ? AND import_batch IS NOT NULL
     GROUP BY import_batch ORDER BY created DESC LIMIT 5`, user.id), { auth: true });

  router.delete('/api/import/:batch', (req, res, { params, user }) => {
    if (!/^[0-9a-f]{12}$/.test(params.batch)) throw new HttpError(400, 'Невалиден идентификатор');
    const info = run('DELETE FROM transactions WHERE user_id = ? AND import_batch = ?', user.id, params.batch);
    return { deleted: Number(info.changes) };
  }, { auth: true });
};
