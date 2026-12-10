// Серверная функция Netlify (Scheduled Function) для отправки напоминаний и вечерней сводки в Telegram
// Работает по расписанию из netlify.toml (каждые 10 минут)

function getEnv(name) {
  let val;
  if (typeof Netlify !== 'undefined' && Netlify.env && typeof Netlify.env.get === 'function') {
    val = Netlify.env.get(name);
  } else {
    val = process.env[name];
  }
  return typeof val === 'string' ? val.trim() : val;
}

function getLocalDateTimeParts(timeZone) {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: timeZone || 'Europe/Kyiv',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });

  const parts = {};
  for (const p of fmt.formatToParts(now)) {
    parts[p.type] = p.value;
  }

  const hour = parts.hour === '24' ? '00' : parts.hour;
  const dateStr = `${parts.year}-${parts.month}-${parts.day}`;
  const timeStr = `${hour}:${parts.minute}`;
  const minutesOfDay = Number(hour) * 60 + Number(parts.minute);

  // Вычисляем завтрашнюю дату
  const [y, m, d] = dateStr.split('-').map(Number);
  const tomorrowObj = new Date(Date.UTC(y, m - 1, d + 1));
  const tomorrowStr = tomorrowObj.toISOString().slice(0, 10);

  return { dateStr, tomorrowStr, timeStr, minutesOfDay };
}

function timeToMinutes(hhmm) {
  if (!hhmm) return 0;
  const [h, m] = String(hhmm).split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function supabaseRequest(url, serviceKey, path, options = {}) {
  const baseUrl = String(url).replace(/\/+$/, '');
  const headers = {
    apikey: serviceKey,
    'Content-Type': 'application/json',
    Prefer: options.prefer || 'return=representation'
  };

  // Новые секретные ключи Supabase (sb_secret_...) передаются только через apikey, без Authorization: Bearer
  if (!serviceKey.startsWith('sb_secret_')) {
    headers.Authorization = `Bearer ${serviceKey}`;
  }

  const res = await fetch(`${baseUrl}/rest/v1/${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Supabase REST error ${res.status}: ${errText}`);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function sendTelegramMessage(botToken, chatId, htmlText) {
  const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: htmlText,
      parse_mode: 'HTML',
      disable_web_page_preview: true
    })
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Telegram API error ${res.status}: ${errText}`);
  }
}

export default async function handler() {
  const supabaseUrl = getEnv('SUPABASE_URL');
  const serviceKey = getEnv('SUPABASE_SERVICE_ROLE_KEY');
  const botToken = getEnv('TELEGRAM_BOT_TOKEN');
  const defaultChatId = getEnv('TELEGRAM_CHAT_ID');

  if (!supabaseUrl || !serviceKey || !botToken) {
    console.error('Не заданы обязательные переменные окружения (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, TELEGRAM_BOT_TOKEN).');
    return Response.json({ ok: false, error: 'Missing environment variables' }, { status: 500 });
  }

  let remindersSent = 0;
  let digestsSent = 0;

  try {
    const settingsList = await supabaseRequest(supabaseUrl, serviceKey, 'settings?select=*');

    for (const settings of settingsList || []) {
      const targetChatId = settings.telegram_chat_id || defaultChatId;
      if (!targetChatId) continue;

      const tz = settings.timezone || 'Europe/Kyiv';
      const localNow = getLocalDateTimeParts(tz);
      const reminderBefore = Number(settings.reminder_minutes_before) || 60;

      // 1. Напоминания перед началом процедуры на сегодня (и ранние утренние на завтра, если порог переходит через полночь)
      const pendingToday = await supabaseRequest(
        supabaseUrl,
        serviceKey,
        `appointments?user_id=eq.${settings.user_id}&date=eq.${localNow.dateStr}&status=eq.pending&reminder_sent=eq.false&select=*`
      );

      for (const appt of pendingToday || []) {
        const apptMin = timeToMinutes(appt.start_time);
        const diffMin = apptMin - localNow.minutesOfDay;

        if (diffMin > 0 && diffMin <= reminderBefore) {
          const contactPart = appt.client_contact ? `\n📱 Контакт: ${escapeHtml(appt.client_contact)}` : '';
          const descPart = appt.description ? `\n📝 Детали: ${escapeHtml(appt.description)}` : '';
          const msg =
            `⏰ <b>Напоминание о записи через ${diffMin} мин</b>\n\n` +
            `🕒 Время: <b>${escapeHtml(appt.start_time)}</b>\n` +
            `👩 Клиент: <b>${escapeHtml(appt.client_name)}</b>\n` +
            `✨ Процедура: ${escapeHtml(appt.service_name)} (${appt.price} грн)` +
            contactPart +
            descPart;

          await sendTelegramMessage(botToken, targetChatId, msg);
          await supabaseRequest(
            supabaseUrl,
            serviceKey,
            `appointments?id=eq.${appt.id}`,
            { method: 'PATCH', body: { reminder_sent: true } }
          );
          remindersSent += 1;
        }
      }

      // 2. Ежедневная вечерняя сводка записей на завтра
      const digestTargetMin = timeToMinutes(settings.evening_digest_time || '20:00');
      if (localNow.minutesOfDay >= digestTargetMin && settings.last_digest_date !== localNow.dateStr) {
        const tomorrowAppts = await supabaseRequest(
          supabaseUrl,
          serviceKey,
          `appointments?user_id=eq.${settings.user_id}&date=eq.${localNow.tomorrowStr}&status=eq.pending&order=start_time.asc&select=*`
        );

        let digestText = '';
        if (!tomorrowAppts || tomorrowAppts.length === 0) {
          digestText = `🌙 <b>Сводка на завтра (${localNow.tomorrowStr})</b>\n\nЗаписей пока нет. Можно отдохнуть или выложить свободные окошки!`;
        } else {
          const totalSum = tomorrowAppts.reduce((s, a) => s + (Number(a.price) || 0), 0);
          const lines = tomorrowAppts.map(
            (a) =>
              `• <b>${escapeHtml(a.start_time)}</b> — ${escapeHtml(a.client_name)} (${escapeHtml(a.service_name)}, ${a.price} грн)`
          );
          digestText =
            `🌙 <b>Сводка на завтра (${localNow.tomorrowStr})</b>\n\n` +
            lines.join('\n') +
            `\n\nВсего записей: <b>${tomorrowAppts.length}</b> · Ожидаемая выручка: <b>${totalSum} грн</b>`;
        }

        await sendTelegramMessage(botToken, targetChatId, digestText);
        await supabaseRequest(
          supabaseUrl,
          serviceKey,
          `settings?user_id=eq.${settings.user_id}`,
          { method: 'PATCH', body: { last_digest_date: localNow.dateStr } }
        );
        digestsSent += 1;
      }
    }

    return Response.json({ ok: true, remindersSent, digestsSent });
  } catch (err) {
    console.error('Ошибка в send-reminders:', err);
    return Response.json({ ok: false, error: err.message }, { status: 500 });
  }
}
