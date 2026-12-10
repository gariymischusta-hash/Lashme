-- Схема базы данных для приложения LashMe (Supabase / PostgreSQL)
-- Все суммы и цены хранятся в гривне (грн / ₴) в целых числах.

create extension if not exists pgcrypto;

-- 1. Справочник процедур
create table if not exists public.services (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  name text not null,
  duration_min integer not null check (duration_min > 0),
  price integer not null check (price >= 0),
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

-- 2. Настройки рабочего графика и Telegram-уведомлений
create table if not exists public.settings (
  user_id uuid primary key references auth.users(id) on delete cascade default auth.uid(),
  work_days integer[] not null default '{1,2,3,4,5,6}', -- 1 = Пн ... 7 = Вс
  work_start text not null default '09:00',
  work_end text not null default '19:00',
  break_min integer not null default 15 check (break_min >= 0),
  evening_digest_time text not null default '20:00',
  reminder_minutes_before integer not null default 60 check (reminder_minutes_before >= 0),
  timezone text not null default 'Europe/Kyiv',
  last_digest_date text,
  telegram_chat_id text,
  updated_at timestamptz not null default now()
);

-- 3. Переопределения графика на конкретные даты (выходные дни и т.п.)
create table if not exists public.day_overrides (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  date date not null,
  is_day_off boolean not null default true,
  work_start text,
  work_end text,
  created_at timestamptz not null default now(),
  unique (user_id, date)
);

-- 4. Записи клиентов
create table if not exists public.appointments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  date date not null,
  start_time text not null,
  duration_min integer not null check (duration_min > 0),
  service_id uuid references public.services(id) on delete set null,
  service_name text not null,
  client_name text not null,
  client_contact text,
  description text,
  price integer not null check (price >= 0),
  notes text,
  status text not null default 'pending' check (status in ('pending', 'completed', 'cancelled')),
  reminder_sent boolean not null default false,
  created_at timestamptz not null default now()
);

-- 5. Расходы мастера
create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  date date not null,
  category text not null check (category in ('Ресницы и клей', 'Расходники/патчи', 'Аренда', 'Реклама', 'Прочее')),
  amount integer not null check (amount > 0),
  comment text,
  created_at timestamptz not null default now()
);

-- Индексы для быстрых выборок по датам и статусам
create index if not exists idx_services_user_sort on public.services (user_id, sort_order, created_at);
create index if not exists idx_day_overrides_user_date on public.day_overrides (user_id, date);
create index if not exists idx_appointments_user_date on public.appointments (user_id, date);
create index if not exists idx_appointments_pending_reminders
  on public.appointments (date, status, reminder_sent)
  where status = 'pending' and reminder_sent = false;
create index if not exists idx_expenses_user_date on public.expenses (user_id, date);

-- Включение Row Level Security (RLS) на всех таблицах
alter table public.services enable row level security;
alter table public.settings enable row level security;
alter table public.day_overrides enable row level security;
alter table public.appointments enable row level security;
alter table public.expenses enable row level security;

-- Политики доступа: только авторизованный владелец (auth.uid() = user_id)
drop policy if exists "Владелец управляет услугами" on public.services;
create policy "Владелец управляет услугами"
  on public.services for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Владелец управляет настройками" on public.settings;
create policy "Владелец управляет настройками"
  on public.settings for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Владелец управляет выходными" on public.day_overrides;
create policy "Владелец управляет выходными"
  on public.day_overrides for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Владелец управляет записями" on public.appointments;
create policy "Владелец управляет записями"
  on public.appointments for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Владелец управляет расходами" on public.expenses;
create policy "Владелец управляет расходами"
  on public.expenses for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
