// Чистая логика расчёта свободных окон, проверки накладок и текста для Stories
(function (global) {
  'use strict';

  const Utils =
    typeof require !== 'undefined' && typeof module !== 'undefined'
      ? require('./utils.js')
      : global.LashUtils;

  /**
   * Рассчитывает расписание и свободные окна на конкретную дату.
   */
  function getDaySchedule(dateStr, settings, overridesMap, appointments, services, nowDate) {
    const safeSettings = settings || Utils.DEFAULT_SETTINGS;
    const override = overridesMap && overridesMap[dateStr] ? overridesMap[dateStr] : null;
    const isoWeekday = Utils.getIsoWeekday(dateStr);
    const workDays = Array.isArray(safeSettings.work_days)
      ? safeSettings.work_days
      : Utils.DEFAULT_SETTINGS.work_days;

    const isDayOff = override ? Boolean(override.is_day_off) : !workDays.includes(isoWeekday);

    const dayAppointments = (appointments || [])
      .filter((a) => a.date === dateStr)
      .slice()
      .sort((a, b) => Utils.timeToMin(a.start_time) - Utils.timeToMin(b.start_time));

    const activeAppointments = dayAppointments.filter((a) => a.status !== 'cancelled');

    if (isDayOff) {
      return {
        date: dateStr,
        isDayOff: true,
        slots: [],
        activeAppointments,
        allAppointments: dayAppointments,
        statusColor: 'off'
      };
    }

    const workStartStr = (override && override.work_start) || safeSettings.work_start || '09:00';
    const workEndStr = (override && override.work_end) || safeSettings.work_end || '19:00';
    const workStartMin = Utils.timeToMin(workStartStr);
    const workEndMin = Utils.timeToMin(workEndStr);
    const breakMin = Math.max(0, Number(safeSettings.break_min) || 0);

    // Минимальная длительность процедуры из справочника (по умолчанию 45 мин)
    const minServiceDuration =
      services && services.length
        ? Math.min(...services.map((s) => Number(s.duration_min) || 60))
        : 45;

    const now = nowDate instanceof Date ? nowDate : new Date();
    const todayStr = Utils.formatDateISO(now);
    const currentMin = dateStr === todayStr ? Utils.ceilTo15Min(now.getHours() * 60 + now.getMinutes()) : 0;

    // Строим занятые интервалы с учётом перерыва после процедуры
    const busyIntervals = activeAppointments
      .map((a) => {
        const start = Utils.timeToMin(a.start_time);
        const end = start + (Number(a.duration_min) || 60) + breakMin;
        return { start, end, rawStart: start, rawTime: a.start_time };
      })
      .sort((a, b) => a.start - b.start);

    // Находим свободные промежутки (gaps) внутри рабочего дня
    const gaps = [];
    let cursor = Math.max(workStartMin, currentMin);

    for (const busy of busyIntervals) {
      if (busy.start > cursor) {
        gaps.push({
          start: cursor,
          end: Math.min(busy.start, workEndMin),
          nextApptTime: busy.rawTime,
          hasNextAppt: true
        });
      }
      if (busy.end > cursor) {
        cursor = busy.end;
      }
    }

    if (cursor < workEndMin) {
      gaps.push({
        start: cursor,
        end: workEndMin,
        nextApptTime: null,
        hasNextAppt: false
      });
    }

    // Генерируем удобные окна для записи (шаг 120 минут внутри больших пауз)
    const slots = [];
    const STEP_MIN = 120;

    for (const gap of gaps) {
      // Если после окна идёт следующая запись, нужно оставить место под перерыв (breakMin)
      const effectiveGapEnd = gap.hasNextAppt ? gap.end - breakMin : gap.end;
      let slotStart = gap.start;

      while (slotStart + minServiceDuration <= effectiveGapEnd) {
        slots.push({
          time: Utils.minToTime(slotStart),
          startMin: slotStart,
          availableDuration: effectiveGapEnd - slotStart,
          nextApptTime: gap.nextApptTime
        });
        slotStart += STEP_MIN;
      }
    }

    let statusColor = 'free';
    if (slots.length === 0) {
      statusColor = 'full';
    } else if (slots.length <= 2) {
      statusColor = 'few';
    }

    return {
      date: dateStr,
      isDayOff: false,
      workStart: workStartStr,
      workEnd: workEndStr,
      slots,
      activeAppointments,
      allAppointments: dayAppointments,
      statusColor
    };
  }

  /**
   * Умная проверка накладок при создании или редактировании записи.
   */
  function checkOverlap({ dateStr, startTime, durationMin, breakMin, appointments, excludeId, workEnd }) {
    const start = Utils.timeToMin(startTime);
    const dur = Math.max(15, Number(durationMin) || 60);
    const brk = Math.max(0, Number(breakMin) || 0);
    const end = start + dur;
    const endWithBreak = end + brk;

    const others = (appointments || [])
      .filter((a) => a.date === dateStr && a.status !== 'cancelled' && a.id !== excludeId)
      .sort((a, b) => Utils.timeToMin(a.start_time) - Utils.timeToMin(b.start_time));

    for (const appt of others) {
      const aStart = Utils.timeToMin(appt.start_time);
      const aEnd = aStart + (Number(appt.duration_min) || 60);
      const aEndWithBreak = aEnd + brk;

      // Прямое пересечение времени процедур
      if (start < aEnd && end > aStart) {
        return {
          hasConflict: true,
          severity: 'error',
          message: `Время пересекается с записью на ${appt.start_time} (${appt.client_name}, до ${Utils.minToTime(aEnd)}).`
        };
      }

      // Новая запись заканчивается, но до следующей не остаётся перерыва
      if (end <= aStart && endWithBreak > aStart) {
        const freeBefore = aStart - end;
        return {
          hasConflict: true,
          severity: 'warn',
          message: `До следующей записи на ${appt.start_time} (${appt.client_name}) остаётся всего ${freeBefore} мин вместо ${brk} мин перерыва.`
        };
      }

      // Предыдущая запись заканчивается, но до новой не остаётся перерыва
      if (aEnd <= start && aEndWithBreak > start) {
        const freeAfter = start - aEnd;
        return {
          hasConflict: true,
          severity: 'warn',
          message: `После записи на ${appt.start_time} (${appt.client_name}) до начала этой процедуры всего ${freeAfter} мин вместо ${brk} мин перерыва.`
        };
      }
    }

    if (workEnd) {
      const workEndMin = Utils.timeToMin(workEnd);
      if (end > workEndMin) {
        return {
          hasConflict: true,
          severity: 'warn',
          message: `Процедура завершится в ${Utils.minToTime(end)} — это позже конца рабочего дня (${workEnd}).`
        };
      }
    }

    return { hasConflict: false, severity: 'ok', message: '' };
  }

  /**
   * Формирует красивый текст со свободными окнами для Stories Instagram / Telegram.
   */
  function buildStoriesText(daysSchedules, todayStr) {
    const openDays = (daysSchedules || []).filter((d) => !d.isDayOff && d.slots.length > 0);
    if (openDays.length === 0) {
      return '✨ Свободные окошки на ближайшие 7 дней пока все заняты. Напишите в директ для листа ожидания 💕';
    }

    const lines = ['✨ Свободные окошки на реснички:', ''];
    for (const day of openDays) {
      const label = Utils.formatDayLabel(day.date, todayStr);
      const times = day.slots.map((s) => s.time).join(', ');
      lines.push(`▫️ ${label}: ${times}`);
    }
    lines.push('', '💌 Для записи напишите в директ или выберите удобное время!');
    return lines.join('\n');
  }

  const exported = {
    getDaySchedule,
    checkOverlap,
    buildStoriesText
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  } else {
    global.LashSlots = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
