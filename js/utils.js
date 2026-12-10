// Вспомогательные функции, форматирование дат, времени и валюты (грн / ₴)
(function (global) {
  'use strict';

  const MONTHS_SHORT = [
    'янв', 'фев', 'мар', 'апр', 'мая', 'июн',
    'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'
  ];

  const MONTHS_FULL = [
    'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
    'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'
  ];

  const WEEKDAYS_SHORT = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
  const WEEKDAYS_MON_FIRST = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

  const EXPENSE_CATEGORIES = [
    { name: 'Ресницы и клей', color: '#C47A82' },
    { name: 'Расходники/патчи', color: '#E0A890' },
    { name: 'Аренда', color: '#3E3A39' },
    { name: 'Реклама', color: '#7D9B8B' },
    { name: 'Прочее', color: '#B5ACA6' }
  ];

  const DEFAULT_SERVICES = [
    { name: 'Классика', duration_min: 120, price: 700, sort_order: 1 },
    { name: '2D', duration_min: 150, price: 850, sort_order: 2 },
    { name: '3D', duration_min: 180, price: 1000, sort_order: 3 },
    { name: 'Ламинирование ресниц', duration_min: 60, price: 650, sort_order: 4 },
    { name: 'Коррекция бровей', duration_min: 45, price: 350, sort_order: 5 }
  ];

  const DEFAULT_SETTINGS = {
    work_days: [1, 2, 3, 4, 5, 6],
    work_start: '09:00',
    work_end: '19:00',
    break_min: 15,
    evening_digest_time: '20:00',
    reminder_minutes_before: 60,
    timezone: 'Europe/Kyiv'
  };

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  /**
   * Возвращает дату в формате YYYY-MM-DD строго в локальной временной зоне.
   */
  function formatDateISO(date) {
    const d = date instanceof Date ? date : new Date(date);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function parseDateISO(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function addDays(dateStr, days) {
    const d = parseDateISO(dateStr);
    d.setDate(d.getDate() + days);
    return formatDateISO(d);
  }

  /**
   * Возвращает день недели по ISO: 1 = Пн ... 7 = Вс.
   */
  function getIsoWeekday(dateStr) {
    const day = parseDateISO(dateStr).getDay();
    return day === 0 ? 7 : day;
  }

  function formatDayLabel(dateStr, todayStr) {
    const today = todayStr || formatDateISO(new Date());
    const tomorrow = addDays(today, 1);
    const d = parseDateISO(dateStr);
    const datePart = `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`;

    if (dateStr === today) return `Сегодня, ${datePart}`;
    if (dateStr === tomorrow) return `Завтра, ${datePart}`;
    return `${WEEKDAYS_SHORT[d.getDay()]}, ${datePart}`;
  }

  function formatMonthYear(year, monthIndex) {
    return `${MONTHS_FULL[monthIndex]} ${year}`;
  }

  function timeToMin(hhmm) {
    if (!hhmm || typeof hhmm !== 'string') return 0;
    const [h, m] = hhmm.split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  }

  function minToTime(totalMin) {
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    return `${pad2(h)}:${pad2(m)}`;
  }

  function ceilTo15Min(totalMin) {
    return Math.ceil(totalMin / 15) * 15;
  }

  function formatUAH(amount, withUnit = '₴') {
    const num = Math.round(Number(amount) || 0);
    const formatted = num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return withUnit ? `${formatted} ${withUnit}` : formatted;
  }

  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  async function copyToClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {
        // Переходим к резервному способу
      }
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (_) {
      ok = false;
    }
    document.body.removeChild(ta);
    return ok;
  }

  const exported = {
    MONTHS_SHORT,
    MONTHS_FULL,
    WEEKDAYS_SHORT,
    WEEKDAYS_MON_FIRST,
    EXPENSE_CATEGORIES,
    DEFAULT_SERVICES,
    DEFAULT_SETTINGS,
    formatDateISO,
    parseDateISO,
    addDays,
    getIsoWeekday,
    formatDayLabel,
    formatMonthYear,
    timeToMin,
    minToTime,
    ceilTo15Min,
    formatUAH,
    escapeHtml,
    copyToClipboard
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  } else {
    global.LashUtils = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
