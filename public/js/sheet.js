/**
 * sheet.js – „лист отдолу“ (bottom sheet), както в мобилните приложения.
 *
 * На телефон изскача отдолу нагоре и се затваря с плъзгане надолу,
 * с докосване извън него или с бутона X. На компютър се показва в средата.
 *
 *   const s = openSheet({ title: 'Нов запис', body: '<p>…</p>' });
 *   s.el      – елементът на листа (за да закачиш събития)
 *   s.close() – затваря го
 */

import { icon } from './icons.js';
import { t } from './i18n.js';

let current = null;

export function openSheet({ title = '', body = '', onClose } = {}) {
  current?.close();

  const backdrop = document.createElement('div');
  backdrop.className = 'sheet-backdrop';
  backdrop.innerHTML = `
    <div class="sheet" role="dialog" aria-modal="true" aria-label="${title.replace(/"/g, '&quot;')}">
      <div class="grab" aria-hidden="true"></div>
      <div class="sheet-head"><h2></h2><button class="icon-btn filled" data-close aria-label="${t('Затвори')}">${icon('x', 20)}</button></div>
      <div class="sheet-body">${body}</div>
    </div>`;
  backdrop.querySelector('h2').textContent = title;
  document.body.append(backdrop);
  document.body.style.overflow = 'hidden'; // страницата отдолу не се превърта

  const sheet = backdrop.querySelector('.sheet');
  const close = () => {
    if (!backdrop.isConnected) return;
    backdrop.remove();
    document.body.style.overflow = '';
    document.removeEventListener('keydown', onKey);
    if (current === api) current = null;
    onClose?.();
  };
  const onKey = e => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  backdrop.addEventListener('click', e => { if (e.target === backdrop || e.target.closest('[data-close]')) close(); });

  // Плъзгане надолу за затваряне (само когато листът е превъртян най-горе)
  let startY = null, dy = 0;
  sheet.addEventListener('touchstart', e => { startY = sheet.scrollTop <= 0 ? e.touches[0].clientY : null; dy = 0; }, { passive: true });
  sheet.addEventListener('touchmove', e => {
    if (startY === null) return;
    dy = Math.max(0, e.touches[0].clientY - startY);
    sheet.style.transform = `translateY(${dy}px)`;
  }, { passive: true });
  sheet.addEventListener('touchend', () => {
    if (startY === null) return;
    sheet.style.transform = '';
    if (dy > 110) close();
    startY = null;
  });

  const api = { el: sheet, close };
  current = api;
  return api;
}

export const closeSheet = () => current?.close();
