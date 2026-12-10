# Настройка Telegram-уведомлений и деплой на Netlify

Приложение **LashMe** умеет автоматически присылать мастеру в Telegram:
1. **Вечернюю сводку** записей на завтра (в указанное в Настройках время, например в 20:00).
2. **Напоминание перед началом процедуры** (например, за 60 минут до визита клиента).

За это отвечает серверная функция `netlify/functions/send-reminders.js`, которая запускается по расписанию каждые 10 минут.

---

## Шаг 1. Создайте Telegram-бота
1. Откройте Telegram и найдите официального бота **@BotFather**.
2. Отправьте ему команду `/newbot`.
3. Введите имя бота (например, `LashMe Напоминания`) и уникальный username, оканчивающийся на `bot` (например, `lashme_master_bot`).
4. Скопируйте **токен бота** (вида `1234567890:AAF...`) — это ваш `TELEGRAM_BOT_TOKEN`.
5. **Важно:** найдите созданного бота в поиске Telegram и нажмите **Запустить (Start)**, иначе бот не сможет писать вам первым.

## Шаг 2. Узнайте свой Telegram Chat ID
1. В Telegram найдите бота **@userinfobot** (или **@getmyid_bot**) и нажмите **Start**.
2. Бот сразу пришлёт ваш числовой `Id` (например, `123456789`) — это ваш `TELEGRAM_CHAT_ID`.

## Шаг 3. Разместите сайт на Netlify
1. Загрузите папку проекта в репозиторий GitHub (или перетащите папку на [app.netlify.com](https://app.netlify.com/)).
2. Подключите репозиторий в Netlify (**Add new site** → **Import an existing project**).
3. Настройки сборки подхватятся автоматически из файла `netlify.toml` (`publish = "."`, папка функций `netlify/functions`).

## Шаг 4. Добавьте переменные окружения в Netlify
1. В панели сайта на Netlify перейдите в **Site configuration** → **Environment variables**.
2. Добавьте 4 переменные (область видимости **Functions** / **All scopes**):
   - `SUPABASE_URL` — ваш Project URL из Supabase (`https://xxxxxx.supabase.co`)
   - `SUPABASE_SERVICE_ROLE_KEY` — секретный ключ `service_role` из **Supabase → Project Settings → API** *(никогда не вставляйте его в клиентский `config.js`!)*
   - `TELEGRAM_BOT_TOKEN` — токен вашего бота от `@BotFather`
   - `TELEGRAM_CHAT_ID` — ваш числовой Chat ID
3. Перейдите в **Deploys** и нажмите **Trigger deploy** → **Deploy site**, чтобы функция получила новые переменные.

## Шаг 5. Проверка работы
1. В панели Netlify откройте вкладку **Functions** → `send-reminders`.
2. Для ручной проверки нажмите кнопку **Run now**.
3. В логах функции отобразится результат `{ ok: true, remindersSent: ..., digestsSent: ... }`, а при наличии подходящих записей уведомление сразу придёт в ваш Telegram.
