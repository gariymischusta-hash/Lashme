// Серверная функция Netlify (Webhook) для привязки Telegram-аккаунта в 1 клик
// Принимает POST-запросы от Telegram Bot API при нажатии /start <user_id>

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getEnv(name) {
  let val;
  if (typeof Netlify !== 'undefined' && Netlify.env && typeof Netlify.env.get === 'function') {
    val = Netlify.env.get(name);
  } else {
    val = process.env[name];
  }
  return typeof val === 'string' ? val.trim() : val;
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

async function sendTelegramMessage(botToken, chatId, text) {
  const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      disable_web_page_preview: true
    })
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Telegram API error ${res.status}: ${errText}`);
  }
}

export default async function handler(req) {
  if (req.method === 'GET') {
    return Response.json({ ok: true, status: 'ready' });
  }

  if (req.method !== 'POST') {
    return Response.json({ ok: false, error: 'Method not allowed' }, { status: 405 });
  }

  const supabaseUrl = getEnv('SUPABASE_URL');
  const serviceKey = getEnv('SUPABASE_SERVICE_ROLE_KEY');
  const botToken = getEnv('TELEGRAM_BOT_TOKEN');

  if (!supabaseUrl || !serviceKey || !botToken) {
    console.error(
      'Не заданы обязательные переменные окружения (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, TELEGRAM_BOT_TOKEN).'
    );
    return Response.json({ ok: false, error: 'Missing environment variables' }, { status: 500 });
  }

  let update;
  try {
    update = await req.json();
  } catch (err) {
    return Response.json({ ok: false, error: 'Invalid JSON' }, { status: 400 });
  }

  const message = update && (update.message || update.edited_message);
  if (!message || !message.chat || !message.chat.id || typeof message.text !== 'string') {
    return Response.json({ ok: true });
  }

  const chatId = message.chat.id;
  const text = message.text.trim();
  const match = text.match(/^\/start(?:@\w+)?(?:\s+(.+))?$/i);

  if (!match) {
    return Response.json({ ok: true });
  }

  const userId = match[1] ? match[1].trim() : '';

  if (!userId || !UUID_REGEX.test(userId)) {
    try {
      await sendTelegramMessage(
        botToken,
        chatId,
        'Пожалуйста, нажмите кнопку "Подключить Telegram" внутри приложения LashMe, чтобы привязать ваш аккаунт.'
      );
    } catch (err) {
      console.error('Ошибка отправки подсказки в Telegram:', err);
    }
    return Response.json({ ok: true, linked: false });
  }

  try {
    await supabaseRequest(supabaseUrl, serviceKey, 'settings?on_conflict=user_id', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=representation',
      body: {
        user_id: userId,
        telegram_chat_id: String(chatId),
        updated_at: new Date().toISOString()
      }
    });

    await sendTelegramMessage(
      botToken,
      chatId,
      '✅ Готово! Напоминания LashMe подключены к вашему аккаунту.'
    );

    return Response.json({ ok: true, linked: true });
  } catch (err) {
    console.error('Ошибка сохранения telegram_chat_id в Supabase:', err);
    try {
      await sendTelegramMessage(
        botToken,
        chatId,
        'Не удалось привязать аккаунт. Пожалуйста, откройте приложение LashMe и нажмите кнопку "Подключить Telegram" ещё раз.'
      );
    } catch (_) {}

    return Response.json({ ok: false, error: err.message }, { status: 200 });
  }
}
