/**
 * categories.js – списък с категориите за приходи и разходи.
 *
 * Всяка категория има:
 *  - id     – кратък ключ, който се пази в базата данни
 *  - label  – името, което потребителят вижда
 *  - type   – 'expense' (разход) или 'income' (приход)
 *  - group  – за разходите: 'needs' (нужди) или 'wants' (желания).
 *             Използва се от правилото 50/30/20 и при съкращаване на бюджета.
 *  - icon  – име на SVG иконка (виж public/js/icons.js), без емоджи
 *  - color – цвят за интерфейса и графиките
 */

const CATEGORIES = [
  // ---------- Разходи ----------
  { id: 'food',          label: 'Храна и магазин',   type: 'expense', group: 'needs', icon: 'cart', color: '#2a9d8f' },
  { id: 'housing',       label: 'Жилище',            type: 'expense', group: 'needs', icon: 'home', color: '#264653' },
  { id: 'utilities',     label: 'Сметки',            type: 'expense', group: 'needs', icon: 'bolt', color: '#e9c46a' },
  { id: 'transport',     label: 'Транспорт',         type: 'expense', group: 'needs', icon: 'car', color: '#f4a261' },
  { id: 'health',        label: 'Здраве и спорт',    type: 'expense', group: 'needs', icon: 'heart', color: '#8ab17d' },
  { id: 'education',     label: 'Образование',       type: 'expense', group: 'needs', icon: 'book', color: '#5e60ce' },
  { id: 'restaurants',   label: 'Заведения',         type: 'expense', group: 'wants', icon: 'utensils', color: '#e76f51' },
  { id: 'entertainment', label: 'Забавления',        type: 'expense', group: 'wants', icon: 'film', color: '#b5179e' },
  { id: 'clothing',      label: 'Дрехи',             type: 'expense', group: 'wants', icon: 'shirt', color: '#4895ef' },
  { id: 'gifts',         label: 'Подаръци',          type: 'expense', group: 'wants', icon: 'gift', color: '#d62828' },
  { id: 'other',         label: 'Други разходи',     type: 'expense', group: 'wants', icon: 'box', color: '#8d99ae' },

  // ---------- Приходи ----------
  { id: 'salary',        label: 'Заплата',           type: 'income', icon: 'briefcase', color: '#2b9348' },
  { id: 'scholarship',   label: 'Стипендия',         type: 'income', icon: 'cap', color: '#55a630' },
  { id: 'freelance',     label: 'Допълнителни',      type: 'income', icon: 'laptop', color: '#80b918' },
  { id: 'gift_income',   label: 'Подарени пари',     type: 'income', icon: 'gift', color: '#aacc00' },
  { id: 'other_income',  label: 'Други приходи',     type: 'income', icon: 'plus', color: '#bfd200' },
];

// Името се превежда на езика на заявката: c.label е getter, който вика tr().
// Българското име остава в c.bg (то е и ключът за превода).
const { tr } = require('./i18n');
for (const c of CATEGORIES) {
  c.bg = c.label;
  delete c.label;
  Object.defineProperty(c, 'label', { get() { return tr(this.bg); }, enumerable: true });
}

const BY_ID = Object.fromEntries(CATEGORIES.map(c => [c.id, c]));

/** Връща категорията по id (или undefined). */
function getCategory(id) {
  return BY_ID[id];
}

/** Проверява дали категорията съществува и е от правилния тип. */
function isValidCategory(id, type) {
  const c = BY_ID[id];
  return !!c && (!type || c.type === type);
}

/** Всички категории от даден тип. */
function categoriesOfType(type) {
  return CATEGORIES.filter(c => c.type === type);
}

module.exports = { CATEGORIES, getCategory, isValidCategory, categoriesOfType };
