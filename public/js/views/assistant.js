/**
 * views/assistant.js – AI асистентът: чат, гласови съобщения и „разговор“.
 *
 *  - Пишеш или казваш: „кафе 3,50 и обяд 12 вчера“ → записва ги (с бутон „Отмени“).
 *  - Питаш: „Колко похарчих за храна?“, „Къде да спестя?“, „План за следващия месец“.
 *  - Прикачаш Excel/CSV → чете таблицата и предлага да внесе записите.
 *  - Режим „Разговор“: говориш, асистентът отговаря на глас и пак слуша –
 *    без да пипаш телефона.
 *  - Потребителят избира име и пол (мъжки/женски глас) на асистента.
 *
 * Отговорите идват от сървъра (/api/assistant/*), а гласът е в браузъра (speech.js).
 */

import { api, categoryById } from '../api.js';
import { icon } from '../icons.js';
import { esc, eur, catTile, fmtDate, toast, showError, haptic } from '../ui.js';
import { t, lang } from '../i18n.js';
import { openSheet } from '../sheet.js';
import { speak, stopSpeaking, listen, loadVoices, voicesFor, voiceGender, pickVoice, sttSupported, ttsSupported } from '../assistant/speech.js';

let S = null;        // { settings, messages, username, llm, intro }
let root = null;     // контейнерът на изгледа
let busy = false;
let speakingId = null;

/* ======================= Аватар ======================= */

export function avatar(settings, size = 40, extra = '') {
  const letter = esc((settings?.name || 'A').trim()[0] || 'A').toUpperCase();
  return `<span class="as-avatar ${settings?.gender === 'male' ? 'male' : 'female'} ${extra}" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.42)}px">${letter}<i class="spark">${icon('sparkles', Math.max(10, Math.round(size * 0.28)))}</i></span>`;
}

/* ======================= Текст на съобщенията ======================= */

/** Безопасен "markdown": **удебелено** и нови редове. */
function md(text) {
  return esc(text).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');
}

/** Стилизирана вълна за гласовото съобщение (еднаква за един и същ текст). */
function waveform(text) {
  let h = 0;
  for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return Array.from({ length: 28 }, (_, i) => {
    h = (h * 1103515245 + 12345) >>> 0;
    const v = 25 + (h % 75) * Math.sin((i / 27) * Math.PI) ** 0.5;
    return `<i style="height:${Math.round(v)}%"></i>`;
  }).join('');
}

function cardHtml(c, msgId) {
  if (c.type === 'added') {
    return `<div class="as-card ${c.undone ? 'undone' : ''}">
      ${c.items.map(it => `<div class="as-row">${catTile(it.category, 30)}
        <span class="grow"><b>${esc(it.description)}</b><small>${esc(categoryById(it.category).label)} · ${fmtDate(it.date)}</small></span>
        <b class="num ${it.type}">${it.type === 'income' ? '+' : '−'}${eur(it.amount)}</b></div>`).join('')}
      ${c.undone ? `<div class="as-done muted">${icon('x', 14)} ${t('Отменено')}</div>`
        : `<button class="btn small ghost" data-action="undo" data-msg="${msgId}">${icon('repeat', 14)} ${t('Отмени')}</button>`}
    </div>`;
  }
  if (c.type === 'bars') {
    return `<div class="as-card"><div class="as-card-title">${esc(c.title)}</div>
      ${c.items.map(b => `<div class="as-bar"><span>${esc(b.label)}</span><b class="num">${eur(b.value)}</b>
        <div class="track"><i style="width:${b.pct}%;background:${b.color || 'var(--primary)'}"></i></div></div>`).join('')}</div>`;
  }
  if (c.type === 'stats') {
    return `<div class="as-card as-stats">${c.items.map(s => `<div><small>${esc(s.label)}</small><b class="num ${s.tone || ''}">${esc(s.value)}</b></div>`).join('')}</div>`;
  }
  if (c.type === 'plan') {
    return `<div class="as-card"><div class="as-card-title">${t('Лимити за {m}', { m: esc(c.monthLabel) })}</div>
      ${c.items.map(p => `<div class="as-row">${catTile(p.category, 28)}<span class="grow"><b>${esc(p.label)}</b>
        <small>${t('прогноза')} ${eur(p.forecast)}${p.cut >= 5 ? ` · <span class="expense">−${eur(p.cut)}</span>` : ''}</small></span><b class="num">${eur(p.limit)}</b></div>`).join('')}
      ${c.applied ? `<div class="as-done income">${icon('check', 14)} ${t('Лимитите са приложени')}</div>`
        : `<button class="btn small primary" data-action="apply_plan" data-msg="${msgId}">${icon('check', 14)} ${t('Приеми лимитите')}</button>`}
    </div>`;
  }
  if (c.type === 'import') {
    return `<div class="as-card">
      <div class="as-file">${icon('table', 20)}<span class="grow"><b>${esc(c.file)}</b><small>${t('{n} нови записа', { n: c.count })}${c.dups ? ` · ${t('{n} дубликата', { n: c.dups })}` : ''}</small></span></div>
      <div class="as-stats"><div><small>${t('Приходи')}</small><b class="num income">${eur(c.income)}</b></div><div><small>${t('Разходи')}</small><b class="num expense">${eur(c.expense)}</b></div></div>
      ${(c.preview || []).map(it => `<div class="as-row">${catTile(it.category, 26)}<span class="grow"><b>${esc(it.description || '—')}</b><small>${fmtDate(it.date)}</small></span><b class="num ${it.type}">${it.type === 'income' ? '+' : '−'}${eur(it.amount)}</b></div>`).join('')}
      ${c.done ? `<div class="as-done income">${icon('check', 14)} ${t('Внесено')}</div>`
        : `<div class="as-btns"><button class="btn small primary" data-action="import" data-msg="${msgId}">${icon('check', 14)} ${t('Внеси {n} записа', { n: c.count })}</button>
           <a class="btn small ghost" href="#/import">${t('Подробно')}</a></div>`}
    </div>`;
  }
  if (c.type === 'goals') {
    return `<div class="as-card">${c.items.map(g => `<div class="as-bar"><span>${esc(g.name)}</span><b class="num">${g.progress}%</b>
      <div class="track"><i style="width:${g.progress}%"></i></div></div>`).join('')}</div>`;
  }
  if (c.type === 'links') {
    return `<div class="as-btns">${c.items.map(l => `<a class="btn small" href="${esc(l.href)}" ${l.download ? 'download' : ''}>${icon(l.icon || 'right', 15)} ${esc(l.label)}</a>`).join('')}</div>`;
  }
  return '';
}

function messageHtml(m) {
  if (m.role === 'user') {
    if (m.kind === 'voice') {
      return `<div class="as-msg me" data-id="${m.id}"><div class="bubble voice">
        <span class="vo-ic">${icon('mic', 16)}</span><span class="wave">${waveform(m.text)}</span></div>
        <div class="transcript">„${esc(m.text)}“</div></div>`;
    }
    if (m.kind === 'file') {
      return `<div class="as-msg me" data-id="${m.id}"><div class="bubble file">${icon('table', 18)} <span>${esc(m.text)}</span></div></div>`;
    }
    return `<div class="as-msg me" data-id="${m.id}"><div class="bubble">${md(m.text)}</div></div>`;
  }
  return `<div class="as-msg bot" data-id="${m.id}">
    ${avatar(S.settings, 30)}
    <div class="col">
      <div class="bubble">${md(m.text)}
        ${ttsSupported && m.id ? `<button class="say ${speakingId === m.id ? 'on' : ''}" type="button" data-say="${m.id}" aria-label="${t('Прочети на глас')}">${icon(speakingId === m.id ? 'pause' : 'volume', 15)}</button>` : ''}
      </div>
      ${(m.cards || []).map(c => cardHtml(c, m.id)).join('')}
    </div>
  </div>`;
}

/* ======================= Рисуване ======================= */

export async function render(el) {
  root = el;
  await loadVoices();
  S = await api.get('/api/assistant');
  document.getElementById('mtitle') && (document.getElementById('mtitle').textContent = S.settings.name);
  el.innerHTML = `
    <div class="as-wrap">
      <div class="as-head">
        ${avatar(S.settings, 46, 'online')}
        <div class="grow"><b class="as-name">${esc(S.settings.name)}</b>
          <small class="muted">${t('Финансов асистент')} · ${S.llm ? t('AI режим') : t('онлайн')}</small></div>
        ${sttSupported && ttsSupported ? `<button class="btn small primary call-btn" type="button" id="call">${icon('phone', 16)} ${t('Разговор')}</button>` : ''}
        <button class="icon-btn" type="button" id="as-settings" aria-label="${t('Настройки на асистента')}">${icon('settings', 19)}</button>
      </div>
      <div class="as-msgs" id="msgs"></div>
      <div class="as-bottom">
        <div class="as-chips" id="chips"></div>
        <div class="as-rec" id="rec" hidden>
          <span class="dot"></span><span class="timer" id="rec-time">0:00</span>
          <span class="live" id="rec-live">${t('Слушам…')}</span>
          <button class="icon-btn" type="button" id="rec-cancel" aria-label="${t('Отказ')}">${icon('x', 18)}</button>
          <button class="icon-btn send" type="button" id="rec-send" aria-label="${t('Изпрати')}">${icon('check', 18)}</button>
        </div>
        <form class="as-composer" id="composer">
          <label class="icon-btn" aria-label="${t('Прикачи Excel')}" title="${t('Прикачи Excel')}">${icon('table', 19)}
            <input type="file" id="as-file" accept=".xlsx,.csv,.txt" hidden></label>
          <textarea id="as-input" rows="1" maxlength="1000" placeholder="${t('Напиши или кажи…')}" aria-label="${t('Съобщение')}"></textarea>
          <button class="icon-btn mic-btn" type="button" id="as-mic" aria-label="${t('Гласово съобщение')}">${icon('mic', 21)}</button>
          <button class="icon-btn send-btn" type="submit" id="as-send" aria-label="${t('Изпрати')}" hidden>${icon('send', 19)}</button>
        </form>
      </div>
    </div>`;
  document.body.classList.add('assistant-open');
  drawMessages();
  bind();
  let seen = false;
  try { seen = !!localStorage.getItem('as-setup'); } catch { /* частен режим */ }
  if (S.settings.isNew || (!S.messages.length && !seen)) openSetup(true);
}

/** Извиква се, когато потребителят напусне екрана. */
window.addEventListener('hashchange', () => {
  if (!location.hash.startsWith('#/assistant')) {
    document.body.classList.remove('assistant-open');
    stopSpeaking();
    endCall();
  }
});

function drawMessages(scroll = true) {
  const box = root.querySelector('#msgs');
  const intro = S.messages.length ? '' : messageHtml({ role: 'assistant', text: S.intro, cards: [] });
  box.innerHTML = intro + S.messages.map(messageHtml).join('') + (busy ? `<div class="as-msg bot">${avatar(S.settings, 30)}<div class="bubble typing"><i></i><i></i><i></i></div></div>` : '');
  const last = [...S.messages].reverse().find(m => m.role === 'assistant');
  const chips = last?.chips?.length ? last.chips : S.chips;
  root.querySelector('#chips').innerHTML = (chips || []).map(c => `<button type="button" class="chip" data-chip="${esc(c)}">${esc(c)}</button>`).join('');
  if (scroll) requestAnimationFrame(() => {
    box.lastElementChild?.scrollIntoView({ block: 'end', behavior: 'smooth' });
    window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
  });
}

/* ======================= Изпращане ======================= */

async function send(text, kind = 'text') {
  text = text.trim();
  if (!text || busy) return null;
  stopSpeaking();
  busy = true;
  S.messages.push({ id: 0, role: 'user', kind, text, cards: [] });
  drawMessages();
  try {
    const r = await api.post('/api/assistant/message', { text, kind });
    S.messages.pop();
    S.messages.push(r.user, r.reply);
    if (r.reply.cards?.some(c => c.type === 'added')) window.dispatchEvent(new Event('assistant-data'));
    busy = false;
    drawMessages();
    haptic(10);
    return r;
  } catch (err) {
    S.messages.pop();
    busy = false;
    drawMessages();
    showError(err);
    return null;
  }
}

function sayMessage(m, opts = {}) {
  if (!m) return Promise.resolve();
  speakingId = m.id;
  drawMessages(false);
  return speak(m.text, {
    lang: m.lang || lang, gender: S.settings.gender, voiceURI: S.settings.voice, rate: S.settings.rate,
    onend: () => { speakingId = null; if (root?.isConnected) drawMessages(false); opts.onend?.(); },
    onword: opts.onword,
  });
}

async function sendFile(file) {
  if (file.size > 5 * 1024 * 1024) return toast(t('Файлът е по-голям от 5 MB'), 'error');
  busy = true;
  S.messages.push({ id: 0, role: 'user', kind: 'file', text: file.name });
  drawMessages();
  try {
    const data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = rej; r.readAsDataURL(file); });
    const r = await api.post('/api/assistant/file', { filename: file.name, data });
    S.messages.pop();
    S.messages.push(r.user, r.reply);
  } catch (err) { S.messages.pop(); showError(err); }
  busy = false;
  drawMessages();
}

async function doAction(action, msgId, btn) {
  btn.disabled = true;
  try {
    const r = await api.post('/api/assistant/action', { action, messageId: Number(msgId) });
    const i = S.messages.findIndex(m => m.id === r.message.id);
    if (i >= 0) S.messages[i] = r.message;
    S.messages.push(r.reply);
    drawMessages();
    haptic(15);
  } catch (err) { btn.disabled = false; showError(err); }
}

/* ======================= Гласово съобщение ======================= */

let recording = null;

function startRecording() {
  if (!sttSupported) return toast(t('Гласовото въвеждане не се поддържа тук. Пробвай с Chrome.'), 'error');
  if (recording) return;
  stopSpeaking();
  const recEl = root.querySelector('#rec');
  const live = root.querySelector('#rec-live');
  const timeEl = root.querySelector('#rec-time');
  recEl.hidden = false;
  root.querySelector('#composer').classList.add('recording');
  live.textContent = t('Слушам…');
  const started = Date.now();
  const timer = setInterval(() => { const s = Math.floor((Date.now() - started) / 1000); timeEl.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }, 250);
  const L = listen({ lang, oninterim: txt => { live.textContent = txt || t('Слушам…'); } });
  recording = { L, timer, cancelled: false };
  haptic(20);
  L.promise.then(text => {
    const r = recording;
    stopRecUi();
    if (r && !r.cancelled && text) send(text, 'voice').then(res => { if (res && S.settings.autospeak) sayMessage(res.reply); });
    else if (r && !r.cancelled) toast(t('Не чух нищо. Опитай пак.'), 'error');
  }).catch(err => {
    stopRecUi();
    toast(err.message === 'not-allowed' ? t('Разреши достъп до микрофона') : t('Гласовото въвеждане не се поддържа тук. Пробвай с Chrome.'), 'error');
  });
}

function stopRecUi() {
  if (!recording) return;
  clearInterval(recording.timer);
  recording = null;
  if (!root?.isConnected) return;
  root.querySelector('#rec').hidden = true;
  root.querySelector('#composer').classList.remove('recording');
}

/* ======================= Разговор (hands-free) ======================= */

let call = null;

function openCall() {
  if (call) return;
  stopSpeaking();
  const ov = document.createElement('div');
  ov.className = 'call-ov';
  ov.innerHTML = `
    <div class="call-top"><b>${esc(S.settings.name)}</b><small id="call-status">${t('Свързване…')}</small></div>
    <div class="orb ${S.settings.gender === 'male' ? 'male' : 'female'}" id="orb">
      <span class="ring r1"></span><span class="ring r2"></span><span class="ring r3"></span>
      ${avatar(S.settings, 124)}
    </div>
    <div class="call-text"><p class="you" id="call-you"></p><p class="bot" id="call-bot"></p></div>
    <div class="call-actions">
      <button class="call-b" type="button" id="call-mute" aria-label="${t('Микрофон')}">${icon('mic', 24)}</button>
      <button class="call-b end" type="button" id="call-end" aria-label="${t('Край')}">${icon('phone', 26)}</button>
      <button class="call-b" type="button" id="call-tap" aria-label="${t('Говори')}">${icon('chat', 24)}</button>
    </div>`;
  document.body.append(ov);
  requestAnimationFrame(() => ov.classList.add('show'));
  call = { ov, active: true, muted: false, L: null, misses: 0, wake: null };
  ov.querySelector('#call-end').onclick = endCall;
  ov.querySelector('#call-mute').onclick = () => {
    call.muted = !call.muted;
    ov.querySelector('#call-mute').classList.toggle('off', call.muted);
    if (call.muted) { call.L?.cancel(); setCallState('paused'); } else call.wake?.();
  };
  ov.querySelector('#call-tap').onclick = () => { stopSpeaking(); call.misses = 0; call.wake?.(); };
  // Първото изречение – поздрав на глас (докосването на бутона позволява звук и на iPhone).
  const hello = t('Здравей, {u}! Слушам те.', { u: S.username });
  ov.querySelector('#call-bot').textContent = hello;
  setCallState('speaking');
  speak(hello, { lang, gender: S.settings.gender, voiceURI: S.settings.voice, rate: S.settings.rate, onword: pulse }).then(() => callLoop());
}

function setCallState(state) {
  if (!call) return;
  call.state = state;
  call.ov.querySelector('#orb').dataset.state = state;
  call.ov.querySelector('#call-status').textContent = {
    listening: t('Слушам…'), thinking: t('Мисля…'), speaking: t('Говоря…'), paused: t('Докосни, за да говориш'),
  }[state] || '';
}

function pulse() {
  const orb = call?.ov.querySelector('#orb');
  if (!orb) return;
  orb.classList.remove('beat');
  void orb.offsetWidth; // рестартира анимацията
  orb.classList.add('beat');
}

async function callLoop() {
  while (call?.active) {
    if (call.muted || call.misses >= 2) {
      setCallState('paused');
      await new Promise(res => { call.wake = res; });
      if (!call?.active) break;
      call.misses = 0;
      call.muted = false;
      call.ov.querySelector('#call-mute').classList.remove('off');
    }
    setCallState('listening');
    const you = call.ov.querySelector('#call-you');
    you.textContent = '';
    call.L = listen({ lang, oninterim: txt => { you.textContent = txt; } });
    let text = '';
    try { text = await call.L.promise; } catch (err) {
      toast(err.message === 'not-allowed' ? t('Разреши достъп до микрофона') : t('Гласовото въвеждане не се поддържа тук. Пробвай с Chrome.'), 'error');
      endCall();
      break;
    }
    if (!call?.active) break;
    if (!text) { call.misses++; continue; }
    call.misses = 0;
    you.textContent = `„${text}“`;
    // „Довиждане“ / „Чао“ – асистентът се сбогува и затваря разговора.
    if (/(довиждане|^чао|това е всичко|bye|goodbye|that's all|tschüss|auf wiedersehen)/i.test(text)) {
      const bye = t('Чао! Ще съм тук, когато ти потрябвам.');
      call.ov.querySelector('#call-bot').textContent = bye;
      setCallState('speaking');
      await speak(bye, { lang, gender: S.settings.gender, voiceURI: S.settings.voice, rate: S.settings.rate, onword: pulse });
      endCall();
      break;
    }
    setCallState('thinking');
    const r = await send(text, 'voice');
    if (!call?.active) break;
    if (!r) continue;
    call.ov.querySelector('#call-bot').innerHTML = md(r.reply.text);
    setCallState('speaking');
    await sayMessage(r.reply, { onword: pulse });
  }
}

function endCall() {
  if (!call) return;
  call.active = false;
  call.L?.cancel();
  call.wake?.();
  stopSpeaking();
  const ov = call.ov;
  ov.classList.remove('show');
  setTimeout(() => ov.remove(), 250);
  call = null;
}

/* ======================= Настройки и запознаване ======================= */

function voiceOptions(gender, selected) {
  const list = voicesFor(lang);
  const label = v => `${v.name.replace(/Microsoft |Google /, '')}${voiceGender(v) ? ` · ${voiceGender(v) === 'male' ? t('мъжки') : t('женски')}` : ''}`;
  return `<option value="">${t('Автоматично ({g})', { g: gender === 'male' ? t('мъжки') : t('женски') })}</option>` +
    list.map(v => `<option value="${esc(v.voiceURI)}" ${v.voiceURI === selected ? 'selected' : ''}>${esc(label(v))}</option>`).join('');
}

function settingsForm(s, first) {
  return `<div class="as-setup">
    <div class="as-preview">${avatar(s, 84)}</div>
    ${first ? `<p class="muted small" style="text-align:center">${t('Избери как да се казва асистентът ти и с какъв глас да ти говори. Можеш да го смениш по всяко време.')}</p>` : ''}
    <label>${t('Име')}<input name="name" maxlength="24" value="${esc(s.name)}" autocomplete="off"></label>
    <div><div class="lbl">${t('Глас')}</div>
      <div class="seg"><button type="button" data-g="female" class="${s.gender !== 'male' ? 'active' : ''}">${t('Жена')}</button>
        <button type="button" data-g="male" class="${s.gender === 'male' ? 'active' : ''}">${t('Мъж')}</button></div></div>
    ${ttsSupported ? `<label>${t('Глас на телефона')}<select name="voice">${voiceOptions(s.gender, s.voice)}</select></label>
    ${voicesFor(lang).length ? '' : `<p class="small expense">${t('На това устройство няма инсталиран глас за избрания език – ще се използва най-близкият.')}</p>`}
    <label>${t('Скорост')} <span class="muted" id="rate-v">${Number(s.rate).toFixed(1)}×</span><input type="range" name="rate" min="0.6" max="1.6" step="0.1" value="${s.rate}"></label>
    <label class="switch-row"><span class="grow">${t('Отговаря на глас на гласовите съобщения')}</span><input type="checkbox" class="switch" name="autospeak" ${s.autospeak ? 'checked' : ''}></label>
    <button class="btn block" type="button" data-test>${icon('volume', 17)} ${t('Чуй гласа')}</button>` : ''}
    <button class="btn primary block" type="button" data-save>${icon('check', 17)} ${first ? t('Започни') : t('Запази')}</button>
    ${first ? '' : `<button class="btn danger ghost block" type="button" data-clear>${icon('trash', 16)} ${t('Изчисти разговора')}</button>`}
  </div>`;
}

function openSetup(first = false) {
  const draft = { ...S.settings };
  const sh = openSheet({ title: first ? t('Запознай се с асистента си') : t('Настройки на асистента'), body: settingsForm(draft, first) });
  const el = sh.el;
  const refreshAvatar = () => { el.querySelector('.as-preview').innerHTML = avatar(draft, 84); };
  el.querySelector('[name=name]').addEventListener('input', e => { draft.name = e.target.value || '…'; refreshAvatar(); });
  el.querySelectorAll('[data-g]').forEach(b => b.addEventListener('click', () => {
    draft.gender = b.dataset.g;
    // Сменяме името по подразбиране, ако потребителят не го е пипал.
    const defaults = { female: ['Ема', 'Emma'], male: ['Алекс', 'Alex'] };
    const nameIn = el.querySelector('[name=name]');
    if ([...defaults.female, ...defaults.male].includes(nameIn.value)) {
      nameIn.value = defaults[draft.gender][lang === 'bg' ? 0 : 1];
      draft.name = nameIn.value;
    }
    el.querySelectorAll('[data-g]').forEach(x => x.classList.toggle('active', x === b));
    const sel = el.querySelector('[name=voice]');
    if (sel) { draft.voice = ''; sel.innerHTML = voiceOptions(draft.gender, ''); }
    refreshAvatar();
  }));
  el.querySelector('[name=voice]')?.addEventListener('change', e => { draft.voice = e.target.value; });
  el.querySelector('[name=rate]')?.addEventListener('input', e => { draft.rate = Number(e.target.value); el.querySelector('#rate-v').textContent = `${draft.rate.toFixed(1)}×`; });
  el.querySelector('[name=autospeak]')?.addEventListener('change', e => { draft.autospeak = e.target.checked; });
  el.querySelector('[data-test]')?.addEventListener('click', () => {
    const v = pickVoice(lang, draft.gender, draft.voice);
    speak(t('Здравей! Аз съм {n}, твоят финансов асистент. Кажи ми какво похарчи днес.', { n: draft.name }),
      { lang, gender: draft.gender, voiceURI: draft.voice || v?.voiceURI, rate: draft.rate });
  });
  el.querySelector('[data-save]').addEventListener('click', async () => {
    try {
      S.settings = await api.put('/api/assistant/settings', { name: el.querySelector('[name=name]').value, gender: draft.gender, voice: draft.voice || '', rate: draft.rate, autospeak: draft.autospeak });
      try { localStorage.setItem('as-setup', '1'); } catch { /* няма значение */ }
      sh.close();
      stopSpeaking();
      render(root);
      if (first) setTimeout(() => sayMessage({ id: -1, text: S.intro, lang }), 400);
    } catch (err) { showError(err); }
  });
  el.querySelector('[data-clear]')?.addEventListener('click', async e => {
    if (e.target.dataset.confirm !== '1') { e.target.dataset.confirm = '1'; e.target.textContent = t('Сигурен ли си?'); return; }
    await api.del('/api/assistant/messages');
    sh.close();
    render(root);
  });
}

/* ======================= Събития ======================= */

function bind() {
  const input = root.querySelector('#as-input');
  const sendBtn = root.querySelector('#as-send');
  const micBtn = root.querySelector('#as-mic');
  const toggle = () => {
    const has = input.value.trim().length > 0;
    sendBtn.hidden = !has;
    micBtn.hidden = has;
    input.style.height = 'auto';
    input.style.height = `${Math.min(120, input.scrollHeight)}px`;
  };
  input.addEventListener('input', toggle);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); root.querySelector('#composer').requestSubmit(); }
  });
  root.querySelector('#composer').addEventListener('submit', e => {
    e.preventDefault();
    const v = input.value;
    input.value = '';
    toggle();
    send(v);
  });
  micBtn.addEventListener('click', startRecording);
  root.querySelector('#rec-send').addEventListener('click', () => recording?.L.stop());
  root.querySelector('#rec-cancel').addEventListener('click', () => { if (recording) { recording.cancelled = true; recording.L.cancel(); } });
  root.querySelector('#as-file').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) sendFile(f); });
  root.querySelector('#as-settings').addEventListener('click', () => openSetup(false));
  root.querySelector('#call')?.addEventListener('click', openCall);
  root.querySelector('#chips').addEventListener('click', e => { const c = e.target.closest('[data-chip]'); if (c) send(c.dataset.chip); });
  root.querySelector('#msgs').addEventListener('click', e => {
    const a = e.target.closest('[data-action]');
    if (a) return doAction(a.dataset.action, a.dataset.msg, a);
    const s = e.target.closest('[data-say]');
    if (s) {
      const id = Number(s.dataset.say);
      if (speakingId === id) { stopSpeaking(); speakingId = null; drawMessages(false); return; }
      sayMessage(S.messages.find(m => m.id === id));
    }
  });
}
