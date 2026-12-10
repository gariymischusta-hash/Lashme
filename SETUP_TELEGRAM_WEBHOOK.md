# Настройка Telegram Webhook для подключения в 1 клик

Краткая инструкция по запуску привязки Telegram-аккаунта через `netlify/functions/telegram-webhook.js`.

---

## 1. Добавьте колонку `telegram_chat_id` в Supabase
Если база данных уже была создана ранее, откройте **Supabase → SQL Editor** и выполните:

```sql
alter table public.settings
  add column if not exists telegram_chat_id text;
```

---

## 2. Проверьте настройки и переменные окружения
1. В файле `config.js` проверьте `TELEGRAM_BOT_USERNAME` (юзернейм бота без `@`, например `'clearflow2026_gm_bot'`).
2. В панели Netlify (**Site configuration → Environment variables**) должны быть заданы:
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `TELEGRAM_BOT_TOKEN`
3. После изменения переменных или кода задеплойте сайт на Netlify.

---

## 3. Зарегистрируйте Webhook в Telegram (`setWebhook`)
Откройте в браузере (или выполните через `curl`) ссылку, подставив ваш токен бота и домен сайта на Netlify:

```text
https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook?url=https://<ВАШ-САЙТ>.netlify.app/.netlify/functions/telegram-webhook
```

Пример для `curl`:

```bash
curl "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook?url=https://<ВАШ-САЙТ>.netlify.app/.netlify/functions/telegram-webhook"
```

Ожидаемый ответ:

```json
{"ok":true,"result":true,"description":"Webhook was set"}
```

---

## 4. Проверка Webhook
Проверить текущий статус Webhook можно по ссылке:

```text
https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/getWebhookInfo
```

После этого откройте в LashMe вкладку **«Настройки»** и нажмите **«Подключить Telegram в 1 клик»** — в боте нажмите **Start**, после чего бот ответит: `✅ Готово! Напоминания LashMe подключены к вашему аккаунту.`
