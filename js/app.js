// Главный контроллер приложения LashMe (4 вкладки: Окна, Календарь, Финансы, Настройки)
(function (global) {
  'use strict';

  const Utils = global.LashUtils;
  const Slots = global.LashSlots;
  const Api = global.LashApi;
  const UI = global.LashUI;

  const TAB_TITLES = {
    slots: 'Свободные окна',
    calendar: 'Календарь',
    finance: 'Финансы',
    settings: 'Настройки'
  };

  const STATUS_LABELS = {
    pending: 'Ожидается',
    completed: 'Выполнено',
    cancelled: 'Отмена'
  };

  const CACHE_PREFIX = 'lashme_cache_v1_';
  const LAST_USER_KEY = 'lashme_last_user_v1';
  const OFFLINE_WRITE_MSG =
    'Нет подключения к интернету. Сохранение станет доступно, когда появится сеть';

  const todayInitial = Utils.formatDateISO(new Date());
  const nowObj = new Date();

  const state = {
    user: null,
    isSignUpMode: false,
    isOffline: !navigator.onLine,
    activeTab: 'slots',
    settings: { ...Utils.DEFAULT_SETTINGS },
    services: [],
    overridesMap: {},
    appointments: [],
    expenses: [],
    calendarYear: nowObj.getFullYear(),
    calendarMonth: nowObj.getMonth(),
    selectedDate: todayInitial,
    financePeriod: 'month', // 'week' | 'month' | 'custom'
    financeCustomStart: Utils.formatDateISO(new Date(nowObj.getFullYear(), nowObj.getMonth(), 1)),
    financeCustomEnd: todayInitial,
    activeExpenseCategory: Utils.EXPENSE_CATEGORIES[0].name,
    selectedDonutCategory: null
  };

  /* =========================================================
     Офлайн-кэш в localStorage и контроль сети
     ========================================================= */
  function saveLastUser(user) {
    if (!user || !user.id) return;
    try {
      localStorage.setItem(
        LAST_USER_KEY,
        JSON.stringify({ id: user.id, email: user.email || '' })
      );
    } catch (_) {}
  }

  function readLastUser() {
    try {
      const raw = localStorage.getItem(LAST_USER_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && parsed.id ? parsed : null;
    } catch (_) {
      return null;
    }
  }

  function clearLastUser() {
    try {
      localStorage.removeItem(LAST_USER_KEY);
    } catch (_) {}
  }

  function saveUserCache(userId) {
    if (!userId) return;
    try {
      localStorage.setItem(
        `${CACHE_PREFIX}${userId}`,
        JSON.stringify({
          savedAt: new Date().toISOString(),
          settings: state.settings,
          services: state.services,
          overridesMap: state.overridesMap,
          appointments: state.appointments,
          expenses: state.expenses
        })
      );
    } catch (_) {}
  }

  function readUserCache(userId) {
    if (!userId) return null;
    try {
      const raw = localStorage.getItem(`${CACHE_PREFIX}${userId}`);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (_) {
      return null;
    }
  }

  function applyCachedData(cached) {
    if (!cached) return;
    state.settings = cached.settings || { ...Utils.DEFAULT_SETTINGS };
    state.services = Array.isArray(cached.services) ? cached.services : [];
    state.overridesMap =
      cached.overridesMap && typeof cached.overridesMap === 'object' ? cached.overridesMap : {};
    state.appointments = Array.isArray(cached.appointments) ? cached.appointments : [];
    state.expenses = Array.isArray(cached.expenses) ? cached.expenses : [];
  }

  function setOfflineMode(isOffline) {
    state.isOffline = Boolean(isOffline);
    const banner = document.getElementById('offline-banner');
    if (banner) {
      banner.hidden = !state.isOffline;
    }
  }

  function isNetworkError(err) {
    if (!navigator.onLine) return true;
    if (!err) return false;
    const msg = String(err.message || err).toLowerCase();
    return (
      err.name === 'TypeError' ||
      msg.includes('failed to fetch') ||
      msg.includes('networkerror') ||
      msg.includes('load failed') ||
      msg.includes('network') ||
      msg.includes('нет подключения')
    );
  }

  function guardOnlineWrite() {
    if (!navigator.onLine || state.isOffline) {
      setOfflineMode(true);
      UI.showToast(OFFLINE_WRITE_MSG, 'error');
      return false;
    }
    return true;
  }

  function enterOfflineApp(user, cached) {
    state.user = user;
    document.getElementById('auth-screen').hidden = true;
    document.getElementById('app-shell').hidden = false;
    applyCachedData(cached);
    setOfflineMode(true);
    renderActiveTab();
  }

  /* =========================================================
     Инициализация и авторизация
     ========================================================= */
  function bindNetworkEvents() {
    window.addEventListener('offline', () => {
      setOfflineMode(true);
    });

    window.addEventListener('online', async () => {
      const wasOffline = state.isOffline;
      setOfflineMode(false);
      if (state.user) {
        await loadAllData({ notifyOnRestore: wasOffline });
      } else {
        try {
          const session = await Api.getSession();
          if (session && session.user) {
            await enterApp(session.user);
          }
        } catch (_) {}
      }
    });
  }

  async function init() {
    bindAuthEvents();
    bindNavEvents();
    bindNetworkEvents();
    setOfflineMode(!navigator.onLine);

    const configWarning = document.getElementById('config-warning');
    if (!Api.isConfigured()) {
      configWarning.hidden = false;
      showAuthScreen();
      return;
    }

    if (!navigator.onLine) {
      let offlineUser = null;
      try {
        const session = await Api.getSession();
        if (session && session.user) offlineUser = session.user;
      } catch (_) {}
      if (!offlineUser) offlineUser = readLastUser();

      const cached = offlineUser ? readUserCache(offlineUser.id) : null;
      if (offlineUser && cached) {
        enterOfflineApp(offlineUser, cached);
      } else {
        showAuthScreen();
      }
      return;
    }

    try {
      const session = await Api.getSession();
      if (session && session.user) {
        await enterApp(session.user);
      } else {
        showAuthScreen();
      }

      Api.onAuthStateChange(async (_event, nextSession) => {
        if (nextSession && nextSession.user) {
          if (!state.user || state.user.id !== nextSession.user.id) {
            await enterApp(nextSession.user);
          }
        } else if (navigator.onLine) {
          state.user = null;
          showAuthScreen();
        }
      });
    } catch (err) {
      console.error(err);
      const lastUser = readLastUser();
      const cached = lastUser ? readUserCache(lastUser.id) : null;
      if (isNetworkError(err) && lastUser && cached) {
        enterOfflineApp(lastUser, cached);
      } else {
        showAuthScreen();
        UI.showToast(err.message || 'Ошибка подключения к Supabase', 'error');
      }
    }
  }

  function showAuthScreen() {
    document.getElementById('auth-screen').hidden = false;
    document.getElementById('app-shell').hidden = true;
  }

  async function enterApp(user) {
    state.user = user;
    saveLastUser(user);
    document.getElementById('auth-screen').hidden = true;
    document.getElementById('app-shell').hidden = false;

    const cached = readUserCache(user.id);
    if (cached) {
      applyCachedData(cached);
      renderActiveTab();
    }

    await loadAllData();
  }

  async function loadAllData({ notifyOnRestore = false } = {}) {
    if (!state.user) return;

    if (!navigator.onLine) {
      const cached = readUserCache(state.user.id);
      if (cached) applyCachedData(cached);
      setOfflineMode(true);
      renderActiveTab();
      return;
    }

    const refreshBtn = document.getElementById('btn-refresh');
    refreshBtn.classList.add('is-spinning');
    try {
      const data = await Api.fetchAllAppData(state.user.id);
      state.settings = data.settings;
      state.services = data.services;
      state.overridesMap = data.overridesMap;
      state.appointments = data.appointments;
      state.expenses = data.expenses;
      saveUserCache(state.user.id);
      setOfflineMode(false);
      renderActiveTab();
      if (notifyOnRestore) {
        UI.showToast('Соединение восстановлено — данные обновлены', 'success');
      }
    } catch (err) {
      console.error(err);
      if (isNetworkError(err)) {
        const cached = readUserCache(state.user.id);
        if (cached) applyCachedData(cached);
        setOfflineMode(true);
        renderActiveTab();
      } else {
        UI.showToast('Не удалось загрузить данные', 'error');
      }
    } finally {
      refreshBtn.classList.remove('is-spinning');
    }
  }

  function bindAuthEvents() {
    const form = document.getElementById('auth-form');
    const toggleBtn = document.getElementById('auth-mode-toggle');
    const submitBtn = document.getElementById('auth-submit-btn');
    const errorBox = document.getElementById('auth-error');

    toggleBtn.addEventListener('click', () => {
      state.isSignUpMode = !state.isSignUpMode;
      submitBtn.textContent = state.isSignUpMode ? 'Зарегистрироваться' : 'Войти в кабинет';
      toggleBtn.textContent = state.isSignUpMode
        ? 'Уже есть аккаунт? Войти'
        : 'Нет аккаунта? Зарегистрироваться';
      errorBox.hidden = true;
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errorBox.hidden = true;

      if (!Api.isConfigured()) {
        errorBox.textContent = 'Сначала заполните config.js ключами Supabase.';
        errorBox.hidden = false;
        return;
      }

      if (!navigator.onLine) {
        errorBox.textContent = 'Нет подключения к интернету. Для входа требуется сеть.';
        errorBox.hidden = false;
        return;
      }

      const email = document.getElementById('auth-email').value.trim();
      const password = document.getElementById('auth-password').value;

      if (!email || password.length < 6) {
        errorBox.textContent = 'Введите корректный email и пароль (от 6 символов).';
        errorBox.hidden = false;
        return;
      }

      submitBtn.disabled = true;
      try {
        if (state.isSignUpMode) {
          const res = await Api.signUp(email, password);
          if (res.session && res.session.user) {
            UI.showToast('Аккаунт создан', 'success');
          } else {
            UI.showToast('Проверьте почту для подтверждения регистрации', 'success');
          }
        } else {
          await Api.signIn(email, password);
          UI.showToast('Добро пожаловать в LashMe', 'success');
        }
      } catch (err) {
        errorBox.textContent = err.message || 'Ошибка входа';
        errorBox.hidden = false;
      } finally {
        submitBtn.disabled = false;
      }
    });
  }

  function bindNavEvents() {
    document.querySelectorAll('#bottom-nav .nav-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.getAttribute('data-tab');
        switchTab(tab);
      });
    });

    document.getElementById('btn-refresh').addEventListener('click', () => {
      if (!navigator.onLine) {
        setOfflineMode(true);
        UI.showToast('Нет подключения к интернету — показаны данные из кэша', 'error');
        return;
      }
      loadAllData();
    });
  }

  function switchTab(tab) {
    state.activeTab = tab;
    if (!navigator.onLine) setOfflineMode(true);
    document.getElementById('header-tab-title').textContent = TAB_TITLES[tab] || 'LashMe';

    document.querySelectorAll('#bottom-nav .nav-item').forEach((btn) => {
      const isCurrent = btn.getAttribute('data-tab') === tab;
      btn.classList.toggle('is-active', isCurrent);
      if (isCurrent) {
        btn.setAttribute('aria-current', 'page');
      } else {
        btn.removeAttribute('aria-current');
      }
    });

    ['slots', 'calendar', 'finance', 'settings'].forEach((name) => {
      const section = document.getElementById(`tab-${name}`);
      section.hidden = name !== tab;
    });

    renderActiveTab();
  }

  function renderActiveTab() {
    if (state.activeTab === 'slots') renderSlotsTab();
    if (state.activeTab === 'calendar') renderCalendarTab();
    if (state.activeTab === 'finance') renderFinanceTab();
    if (state.activeTab === 'settings') renderSettingsTab();
  }

  /* =========================================================
     Вкладка 1: «Окна» (сегодня + 7 дней)
     ========================================================= */
  function renderSlotsTab() {
    const container = document.getElementById('tab-slots');
    const now = new Date();
    const todayStr = Utils.formatDateISO(now);

    const schedules = [];
    for (let i = 0; i <= 7; i++) {
      const dateStr = Utils.addDays(todayStr, i);
      schedules.push(
        Slots.getDaySchedule(
          dateStr,
          state.settings,
          state.overridesMap,
          state.appointments,
          state.services,
          now
        )
      );
    }

    const daysHtml = schedules
      .map((day) => {
        const label = Utils.formatDayLabel(day.date, todayStr);
        let slotsContent = '';

        if (day.isDayOff) {
          slotsContent = '<p class="muted-text">Выходной день</p>';
        } else if (day.slots.length === 0) {
          slotsContent = '<p class="muted-text">Свободных окон нет</p>';
        } else {
          slotsContent = `
            <div class="slots-grid">
              ${day.slots
                .map(
                  (s) => `
                  <button type="button" class="slot-btn" data-action="book-slot" data-date="${day.date}" data-time="${s.time}">
                    ${s.time}
                  </button>`
                )
                .join('')}
            </div>
          `;
        }

        const apptsHtml = day.allAppointments.length
          ? `
            <div class="appointments-list">
              ${day.allAppointments.map(renderAppointmentRow).join('')}
            </div>
          `
          : '';

        const badgeClass = day.isDayOff
          ? 'is-off'
          : day.slots.length === 0
            ? 'is-empty'
            : 'is-available';

        return `
          <article class="day-card">
            <div class="day-card-header">
              <h2 class="day-card-title">${Utils.escapeHtml(label)}</h2>
              <span class="day-slots-count ${badgeClass} num">${
                day.isDayOff ? 'Выходной' : `Окон: ${day.slots.length}`
              }</span>
            </div>
            ${slotsContent}
            ${apptsHtml}
          </article>
        `;
      })
      .join('');

    container.innerHTML = `
      <button type="button" id="btn-copy-stories" class="btn btn-accent btn-copy-cta btn-lg">
        <svg class="btn-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="9" y="9" width="13" height="13" rx="2.5"/>
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
        </svg>
        <span>Скопировать свободные окна</span>
      </button>
      ${daysHtml}
    `;

    const copyBtn = container.querySelector('#btn-copy-stories');
    let copyTimer = null;
    copyBtn.addEventListener('click', async () => {
      const text = Slots.buildStoriesText(schedules, todayStr);
      const ok = await Utils.copyToClipboard(text);
      if (ok) {
        copyBtn.classList.add('is-copied');
        clearTimeout(copyTimer);
        copyTimer = setTimeout(() => {
          copyBtn.classList.remove('is-copied');
        }, 1400);
        UI.showToast('Окна скопированы для Stories / Telegram', 'success');
      } else {
        UI.showToast('Не удалось скопировать текст', 'error');
      }
    });

    bindDayInteractionHandlers(container);
  }

  function renderAppointmentRow(appt) {
    const statusClass = `is-${appt.status || 'pending'}`;
    const statusText = STATUS_LABELS[appt.status] || 'Ожидается';

    return `
      <div class="appt-row ${statusClass}" data-action="edit-appt" data-id="${appt.id}" role="button" tabindex="0">
        <div class="appt-main">
          <div class="appt-time-client num">${Utils.escapeHtml(appt.start_time)} · ${Utils.escapeHtml(appt.client_name)}</div>
          <div class="appt-sub">${Utils.escapeHtml(appt.service_name)}${appt.client_contact ? ` · ${Utils.escapeHtml(appt.client_contact)}` : ''}</div>
        </div>
        <div class="appt-right">
          <span class="appt-price num">${Utils.formatUAH(appt.price)}</span>
          <span class="status-label ${statusClass}">${statusText}</span>
        </div>
      </div>
    `;
  }

  function bindDayInteractionHandlers(container) {
    container.querySelectorAll('[data-action="book-slot"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openAppointmentSheet({
          date: btn.getAttribute('data-date'),
          startTime: btn.getAttribute('data-time')
        });
      });
    });

    container.querySelectorAll('[data-action="edit-appt"]').forEach((row) => {
      const openEdit = () => {
        const id = row.getAttribute('data-id');
        const appt = state.appointments.find((a) => a.id === id);
        if (appt) openAppointmentSheet({ appointment: appt });
      };
      row.addEventListener('click', openEdit);
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openEdit();
        }
      });
    });
  }

  /* =========================================================
     Шторка создания / редактирования записи
     ========================================================= */
  function openAppointmentSheet({ date, startTime, appointment }) {
    const isEdit = Boolean(appointment);

    const initial = isEdit
      ? { ...appointment }
      : {
          date: date || state.selectedDate,
          start_time: startTime || '',
          service_id: '',
          service_name: '',
          duration_min: '',
          price: '',
          client_name: '',
          client_contact: '',
          description: '',
          notes: '',
          status: 'pending'
        };

    // Определяем выбранные услуги (включая комплекс через « + » и устаревшие названия)
    const selectedServiceIds = [];
    const legacyServices = [];

    if (isEdit) {
      const parts = String(initial.service_name || '')
        .split(' + ')
        .map((p) => p.trim())
        .filter(Boolean);

      for (const part of parts) {
        const match = state.services.find(
          (s) => s.name.trim().toLowerCase() === part.toLowerCase()
        );
        if (match) {
          if (!selectedServiceIds.includes(match.id)) {
            selectedServiceIds.push(match.id);
          }
        } else if (!legacyServices.includes(part)) {
          legacyServices.push(part);
        }
      }

      if (selectedServiceIds.length === 0 && initial.service_id) {
        const byId = state.services.find((s) => s.id === initial.service_id);
        if (byId) {
          selectedServiceIds.push(byId.id);
          legacyServices.length = 0;
        }
      }
    }

    const activeLegacyNames = [...legacyServices];

    // Собираем уникальных прошлых клиентов для быстрой подсказки имени и автоподстановки контакта
    const clientContactMap = {};
    for (const a of state.appointments) {
      if (a.client_name && !clientContactMap[a.client_name]) {
        clientContactMap[a.client_name] = a.client_contact || '';
      }
    }
    const clientNames = Object.keys(clientContactMap).sort((a, b) => a.localeCompare(b, 'ru'));

    const serviceChipsHtml = state.services
      .map((s) => {
        const isSelected = selectedServiceIds.includes(s.id);
        return `
          <button
            type="button"
            class="service-chip ${isSelected ? 'is-active' : ''}"
            data-service-id="${s.id}"
            aria-pressed="${isSelected ? 'true' : 'false'}"
          >
            <span class="service-chip-name">${Utils.escapeHtml(s.name)}</span>
            <span class="service-chip-meta num">${s.duration_min} мин · ${Utils.formatUAH(s.price)}</span>
          </button>`;
      })
      .join('');

    const legacyChipsHtml = legacyServices
      .map(
        (name) => `
          <button
            type="button"
            class="service-chip is-active"
            data-legacy-name="${Utils.escapeHtml(name)}"
            aria-pressed="true"
          >
            <span class="service-chip-name">${Utils.escapeHtml(name)}</span>
            <span class="service-chip-meta">Сохранённая услуга</span>
          </button>`
      )
      .join('');

    const pickerContentHtml =
      serviceChipsHtml || legacyChipsHtml
        ? `${serviceChipsHtml}${legacyChipsHtml}`
        : '<p class="muted-text">Добавьте процедуры во вкладке «Настройки»</p>';

    const html = `
      <form id="appt-form" class="stack-md" novalidate>
        <div class="field-row">
          <div class="field">
            <label class="field-label" for="appt-date">Дата</label>
            <input id="appt-date" class="input num" type="date" value="${Utils.escapeHtml(initial.date)}" required>
          </div>
          <div class="field">
            <label class="field-label" for="appt-time">Время начала <span class="req-star" aria-hidden="true">*</span></label>
            <input id="appt-time" class="input num" type="time" value="${Utils.escapeHtml(initial.start_time)}" required>
          </div>
        </div>

        <div id="appt-overlap-box" class="overlap-banner" hidden></div>

        <div class="field">
          <span id="appt-services-label" class="field-label">Процедуры <span class="req-star" aria-hidden="true">*</span></span>
          <div id="appt-services-picker" class="service-chips" role="group" aria-labelledby="appt-services-label" tabindex="-1">
            ${pickerContentHtml}
          </div>
          <div id="appt-services-summary" class="service-summary num" hidden></div>
        </div>

        <div class="field-row">
          <div class="field">
            <label class="field-label" for="appt-duration">Длительность (мин)</label>
            <input id="appt-duration" class="input num" type="number" min="15" step="5" value="${initial.duration_min}" placeholder="120" required>
          </div>
          <div class="field">
            <label class="field-label" for="appt-price">Стоимость (грн)</label>
            <input id="appt-price" class="input num" type="number" min="0" step="10" value="${initial.price}" placeholder="700" required>
          </div>
        </div>

        <div class="field">
          <label class="field-label" for="appt-client">Имя клиента <span class="req-star" aria-hidden="true">*</span></label>
          <input id="appt-client" class="input" type="text" list="clients-datalist" value="${Utils.escapeHtml(initial.client_name)}" placeholder="Например, Анна" required>
          <datalist id="clients-datalist">
            ${clientNames.map((n) => `<option value="${Utils.escapeHtml(n)}">`).join('')}
          </datalist>
        </div>

        <div class="field">
          <label class="field-label" for="appt-contact">Телефон или Telegram (опционально)</label>
          <input id="appt-contact" class="input" type="text" value="${Utils.escapeHtml(initial.client_contact || '')}" placeholder="+380... или @username">
        </div>

        <div class="field">
          <label class="field-label" for="appt-desc">Описание процедуры</label>
          <input id="appt-desc" class="input" type="text" value="${Utils.escapeHtml(initial.description || '')}" placeholder="Например, изгиб C, 8–12 мм">
        </div>

        <div class="field">
          <label class="field-label" for="appt-notes">Заметки</label>
          <textarea id="appt-notes" class="textarea" placeholder="Особые пожелания, аллергия...">${Utils.escapeHtml(initial.notes || '')}</textarea>
        </div>

        ${
          isEdit
            ? `
          <div class="field">
            <span class="field-label">Статус записи</span>
            <div class="segmented" id="appt-status-group">
              <button type="button" class="segmented-btn ${initial.status === 'pending' ? 'is-active' : ''}" data-status="pending">Ожидается</button>
              <button type="button" class="segmented-btn ${initial.status === 'completed' ? 'is-active' : ''}" data-status="completed">Выполнено</button>
              <button type="button" class="segmented-btn ${initial.status === 'cancelled' ? 'is-active' : ''}" data-status="cancelled">Отмена</button>
            </div>
          </div>
        `
            : ''
        }

        <div id="appt-validation-error" class="form-error" role="alert" hidden></div>

        <button type="submit" id="appt-save-btn" class="btn btn-primary btn-lg">
          ${isEdit ? 'Сохранить изменения' : 'Создать запись'}
        </button>

        ${
          isEdit
            ? `<button type="button" id="appt-delete-btn" class="btn btn-danger-soft btn-lg">Удалить запись</button>`
            : ''
        }
      </form>
    `;

    UI.openSheet({
      title: isEdit ? 'Редактировать запись' : 'Новая запись',
      html,
      onMount: (bodyEl) => {
        const form = bodyEl.querySelector('#appt-form');
        const dateInput = bodyEl.querySelector('#appt-date');
        const timeInput = bodyEl.querySelector('#appt-time');
        const servicesPicker = bodyEl.querySelector('#appt-services-picker');
        const servicesSummary = bodyEl.querySelector('#appt-services-summary');
        const durationInput = bodyEl.querySelector('#appt-duration');
        const priceInput = bodyEl.querySelector('#appt-price');
        const clientInput = bodyEl.querySelector('#appt-client');
        const contactInput = bodyEl.querySelector('#appt-contact');
        const overlapBox = bodyEl.querySelector('#appt-overlap-box');
        const validationBox = bodyEl.querySelector('#appt-validation-error');
        let selectedStatus = initial.status || 'pending';

        function clearFieldError(el) {
          el.classList.remove('is-invalid');
          el.removeAttribute('aria-invalid');
          if (!form.querySelector('.is-invalid')) {
            validationBox.hidden = true;
            validationBox.textContent = '';
          }
        }

        function getSelectedItems() {
          const services = selectedServiceIds
            .map((id) => state.services.find((s) => s.id === id))
            .filter(Boolean);
          const names = [...services.map((s) => s.name), ...activeLegacyNames];
          return { services, legacy: activeLegacyNames, names };
        }

        function updateServicesSummary() {
          const { names } = getSelectedItems();
          if (names.length > 0) {
            servicesSummary.textContent = `Выбрано (${names.length}): ${names.join(' + ')}`;
            servicesSummary.hidden = false;
          } else {
            servicesSummary.textContent = '';
            servicesSummary.hidden = true;
          }
        }

        function refreshOverlapWarning() {
          if (selectedStatus === 'cancelled' || !dateInput.value || !timeInput.value) {
            overlapBox.hidden = true;
            return;
          }
          const check = Slots.checkOverlap({
            dateStr: dateInput.value,
            startTime: timeInput.value,
            durationMin: Number(durationInput.value) || 60,
            breakMin: Number(state.settings.break_min) || 0,
            appointments: state.appointments,
            excludeId: isEdit ? appointment.id : null,
            workEnd: state.settings.work_end
          });

          if (check.hasConflict) {
            overlapBox.textContent = check.message;
            overlapBox.className = `overlap-banner ${check.severity === 'error' ? 'is-error' : 'is-warn'}`;
            overlapBox.hidden = false;
          } else {
            overlapBox.hidden = true;
          }
        }

        servicesPicker.querySelectorAll('.service-chip').forEach((chip) => {
          chip.addEventListener('click', () => {
            const svcId = chip.getAttribute('data-service-id');
            const legacyName = chip.getAttribute('data-legacy-name');
            let isNowActive = false;

            if (svcId) {
              const idx = selectedServiceIds.indexOf(svcId);
              if (idx >= 0) {
                selectedServiceIds.splice(idx, 1);
                isNowActive = false;
              } else {
                selectedServiceIds.push(svcId);
                isNowActive = true;
              }
            } else if (legacyName) {
              const idx = activeLegacyNames.indexOf(legacyName);
              if (idx >= 0) {
                activeLegacyNames.splice(idx, 1);
                isNowActive = false;
              } else {
                activeLegacyNames.push(legacyName);
                isNowActive = true;
              }
            }

            chip.classList.toggle('is-active', isNowActive);
            chip.setAttribute('aria-pressed', isNowActive ? 'true' : 'false');

            const { services, names } = getSelectedItems();
            if (services.length > 0) {
              const totalDuration = services.reduce(
                (sum, s) => sum + (Number(s.duration_min) || 0),
                0
              );
              const totalPrice = services.reduce((sum, s) => sum + (Number(s.price) || 0), 0);
              durationInput.value = totalDuration;
              priceInput.value = totalPrice;
            } else if (names.length === 0) {
              durationInput.value = '';
              priceInput.value = '';
            }

            if (names.length > 0) {
              clearFieldError(servicesPicker);
            }

            updateServicesSummary();
            refreshOverlapWarning();
          });
        });

        clientInput.addEventListener('input', () => {
          const name = clientInput.value.trim();
          if (name) {
            clearFieldError(clientInput);
          }
          if (clientContactMap[name] && !contactInput.value.trim()) {
            contactInput.value = clientContactMap[name];
          }
        });

        timeInput.addEventListener('input', () => {
          if (timeInput.value.trim()) clearFieldError(timeInput);
          refreshOverlapWarning();
        });
        timeInput.addEventListener('change', () => {
          if (timeInput.value.trim()) clearFieldError(timeInput);
          refreshOverlapWarning();
        });

        dateInput.addEventListener('input', () => {
          if (dateInput.value.trim()) clearFieldError(dateInput);
          refreshOverlapWarning();
        });
        dateInput.addEventListener('change', () => {
          if (dateInput.value.trim()) clearFieldError(dateInput);
          refreshOverlapWarning();
        });

        durationInput.addEventListener('input', refreshOverlapWarning);

        bodyEl.querySelectorAll('#appt-status-group .segmented-btn').forEach((btn) => {
          btn.addEventListener('click', () => {
            selectedStatus = btn.getAttribute('data-status');
            bodyEl.querySelectorAll('#appt-status-group .segmented-btn').forEach((b) => {
              b.classList.toggle('is-active', b === btn);
            });
            refreshOverlapWarning();
          });
        });

        updateServicesSummary();
        refreshOverlapWarning();

        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const saveBtn = bodyEl.querySelector('#appt-save-btn');
          const { services, names } = getSelectedItems();
          const isServiceValid = names.length > 0;
          const startTimeVal = timeInput.value.trim();
          const clientNameVal = clientInput.value.trim();
          const dateVal = dateInput.value.trim();

          [servicesPicker, timeInput, clientInput, dateInput].forEach((el) => {
            el.classList.remove('is-invalid');
            el.removeAttribute('aria-invalid');
          });

          const missingLabels = [];
          const invalidEls = [];

          if (!isServiceValid) {
            missingLabels.push('процедуру');
            invalidEls.push(servicesPicker);
          }
          if (!startTimeVal) {
            missingLabels.push('время');
            invalidEls.push(timeInput);
          }
          if (!clientNameVal) {
            missingLabels.push('имя клиента');
            invalidEls.push(clientInput);
          }
          if (!dateVal) {
            missingLabels.push('дату');
            invalidEls.push(dateInput);
          }

          if (invalidEls.length > 0) {
            invalidEls.forEach((el) => {
              el.classList.add('is-invalid');
              el.setAttribute('aria-invalid', 'true');
            });

            let message;
            if (missingLabels.length === 1) {
              message = `Заполните обязательное поле: ${missingLabels[0]}`;
            } else if (missingLabels.length === 2) {
              message = `Заполните обязательные поля: ${missingLabels[0]} и ${missingLabels[1]}`;
            } else {
              message = `Заполните обязательные поля: ${missingLabels.slice(0, -1).join(', ')} и ${missingLabels[missingLabels.length - 1]}`;
            }

            validationBox.textContent = message;
            validationBox.hidden = false;
            UI.showToast(message, 'error');
            invalidEls[0].focus();
            return;
          }

          validationBox.hidden = true;
          validationBox.textContent = '';

          if (!guardOnlineWrite()) return;

          const payload = {
            user_id: state.user.id,
            date: dateVal,
            start_time: startTimeVal,
            duration_min: Math.max(15, Number(durationInput.value) || 60),
            service_id: services.length > 0 ? services[0].id : isEdit ? appointment.service_id : null,
            service_name: names.join(' + '),
            client_name: clientNameVal,
            client_contact: contactInput.value.trim() || null,
            description: bodyEl.querySelector('#appt-desc').value.trim() || null,
            price: Math.max(0, Math.round(Number(priceInput.value) || 0)),
            notes: bodyEl.querySelector('#appt-notes').value.trim() || null,
            status: selectedStatus
          };

          // При переносе даты или времени сбрасываем флаг отправленного напоминания
          if (
            isEdit &&
            (payload.date !== appointment.date || payload.start_time !== appointment.start_time)
          ) {
            payload.reminder_sent = false;
          }

          saveBtn.disabled = true;
          try {
            const saved = await Api.saveAppointment(payload, isEdit ? appointment.id : null);
            if (isEdit) {
              state.appointments = state.appointments.map((a) => (a.id === saved.id ? saved : a));
            } else {
              state.appointments.push(saved);
            }
            saveUserCache(state.user.id);
            UI.closeSheet();
            renderActiveTab();
            UI.showToast(isEdit ? 'Запись обновлена' : 'Запись создана', 'success');
          } catch (err) {
            console.error(err);
            if (isNetworkError(err)) {
              setOfflineMode(true);
              UI.showToast(OFFLINE_WRITE_MSG, 'error');
            } else {
              UI.showToast('Ошибка сохранения записи', 'error');
            }
          } finally {
            saveBtn.disabled = false;
          }
        });

        const deleteBtn = bodyEl.querySelector('#appt-delete-btn');
        if (deleteBtn) {
          deleteBtn.addEventListener('click', async () => {
            if (!guardOnlineWrite()) return;
            deleteBtn.disabled = true;
            try {
              await Api.deleteAppointment(appointment.id);
              state.appointments = state.appointments.filter((a) => a.id !== appointment.id);
              saveUserCache(state.user.id);
              UI.closeSheet();
              renderActiveTab();
              UI.showToast('Запись удалена', 'success');
            } catch (err) {
              console.error(err);
              if (isNetworkError(err)) {
                setOfflineMode(true);
                UI.showToast(OFFLINE_WRITE_MSG, 'error');
              } else {
                UI.showToast('Не удалось удалить запись', 'error');
              }
              deleteBtn.disabled = false;
            }
          });
        }
      }
    });
  }

  /* =========================================================
     Вкладка 2: «Календарь»
     ========================================================= */
  function renderCalendarTab() {
    const container = document.getElementById('tab-calendar');
    const year = state.calendarYear;
    const month = state.calendarMonth;
    const todayStr = Utils.formatDateISO(new Date());
    const now = new Date();

    const firstDayOfMonth = new Date(year, month, 1);
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const startOffset = (firstDayOfMonth.getDay() + 6) % 7; // Пн = 0 ... Вс = 6

    const cells = [];
    for (let i = 0; i < startOffset; i++) {
      cells.push('<div class="cal-day is-empty"></div>');
    }

    for (let dayNum = 1; dayNum <= daysInMonth; dayNum++) {
      const dateStr = Utils.formatDateISO(new Date(year, month, dayNum));
      const schedule = Slots.getDaySchedule(
        dateStr,
        state.settings,
        state.overridesMap,
        state.appointments,
        state.services,
        now
      );
      const isToday = dateStr === todayStr;
      const isSelected = dateStr === state.selectedDate;
      const dotClass = `dot-${schedule.statusColor}`;

      cells.push(`
        <button type="button" class="cal-day ${isToday ? 'is-today' : ''} ${isSelected ? 'is-selected' : ''}" data-date="${dateStr}">
          <span>${dayNum}</span>
          <span class="cal-dot ${dotClass}"></span>
        </button>
      `);
    }

    const selectedSchedule = Slots.getDaySchedule(
      state.selectedDate,
      state.settings,
      state.overridesMap,
      state.appointments,
      state.services,
      now
    );

    const selectedLabel = Utils.formatDayLabel(state.selectedDate, todayStr);

    container.innerHTML = `
      <section class="card">
        <div class="cal-header">
          <button type="button" id="cal-prev" class="icon-btn" aria-label="Предыдущий месяц">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
          </button>
          <h2 class="cal-month-title">${Utils.escapeHtml(Utils.formatMonthYear(year, month))}</h2>
          <button type="button" id="cal-next" class="icon-btn" aria-label="Следующий месяц">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
          </button>
        </div>

        <div class="cal-weekdays">
          ${Utils.WEEKDAYS_MON_FIRST.map((w) => `<span>${w}</span>`).join('')}
        </div>

        <div class="cal-grid">
          ${cells.join('')}
        </div>

        <div class="cal-legend">
          <span class="legend-item"><span class="cal-dot dot-free"></span>Есть окна</span>
          <span class="legend-item"><span class="cal-dot dot-few"></span>1–2 окна</span>
          <span class="legend-item"><span class="cal-dot dot-full"></span>Всё занято</span>
          <span class="legend-item"><span class="cal-dot dot-off"></span>Выходной</span>
        </div>
      </section>

      <section class="card">
        <div class="row-between">
          <h2 class="section-title">${Utils.escapeHtml(selectedLabel)}</h2>
          <button type="button" id="btn-quick-add-day" class="btn btn-soft btn-sm">+ Запись</button>
        </div>

        <label class="switch-row">
          <span>Сделать выходным днем</span>
          <span class="switch">
            <input type="checkbox" id="toggle-day-off" ${selectedSchedule.isDayOff ? 'checked' : ''}>
            <span class="switch-slider"></span>
          </span>
        </label>

        ${
          !selectedSchedule.isDayOff
            ? `
          <div class="stack-sm">
            <span class="field-label">Свободные окна</span>
            ${
              selectedSchedule.slots.length
                ? `<div class="slots-grid">
                    ${selectedSchedule.slots
                      .map(
                        (s) =>
                          `<button type="button" class="slot-btn" data-action="book-slot" data-date="${state.selectedDate}" data-time="${s.time}">${s.time}</button>`
                      )
                      .join('')}
                  </div>`
                : '<p class="muted-text">На этот день свободных окон нет</p>'
            }
          </div>
        `
            : '<p class="muted-text">День отмечен как выходной</p>'
        }

        <div class="stack-sm">
          <span class="field-label">Записи дня (${selectedSchedule.allAppointments.length})</span>
          ${
            selectedSchedule.allAppointments.length
              ? `<div class="appointments-list" style="border-top:none;padding-top:0;">
                  ${selectedSchedule.allAppointments.map(renderAppointmentRow).join('')}
                </div>`
              : '<p class="muted-text">Записей пока нет</p>'
          }
        </div>
      </section>
    `;

    container.querySelector('#cal-prev').addEventListener('click', () => {
      if (state.calendarMonth === 0) {
        state.calendarMonth = 11;
        state.calendarYear -= 1;
      } else {
        state.calendarMonth -= 1;
      }
      renderCalendarTab();
    });

    container.querySelector('#cal-next').addEventListener('click', () => {
      if (state.calendarMonth === 11) {
        state.calendarMonth = 0;
        state.calendarYear += 1;
      } else {
        state.calendarMonth += 1;
      }
      renderCalendarTab();
    });

    container.querySelectorAll('.cal-day[data-date]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedDate = btn.getAttribute('data-date');
        renderCalendarTab();
      });
    });

    container.querySelector('#btn-quick-add-day').addEventListener('click', () => {
      openAppointmentSheet({
        date: state.selectedDate,
        startTime: selectedSchedule.slots[0] ? selectedSchedule.slots[0].time : ''
      });
    });

    container.querySelector('#toggle-day-off').addEventListener('change', async (e) => {
      const isOff = e.target.checked;
      if (!guardOnlineWrite()) {
        e.target.checked = !isOff;
        return;
      }
      try {
        const saved = await Api.toggleDayOverride(state.user.id, state.selectedDate, isOff);
        state.overridesMap[state.selectedDate] = saved;
        saveUserCache(state.user.id);
        renderCalendarTab();
        UI.showToast(isOff ? 'День отмечен как выходной' : 'День сделан рабочим', 'success');
      } catch (err) {
        console.error(err);
        e.target.checked = !isOff;
        if (isNetworkError(err)) {
          setOfflineMode(true);
          UI.showToast(OFFLINE_WRITE_MSG, 'error');
        } else {
          UI.showToast('Не удалось обновить статус дня', 'error');
        }
      }
    });

    bindDayInteractionHandlers(container);
  }

  /* =========================================================
     Вкладка 3: «Финансы» (строго в грн / ₴)
     ========================================================= */
  function getFinanceRange() {
    const today = Utils.formatDateISO(new Date());
    if (state.financePeriod === 'week') {
      const d = new Date();
      const isoDay = d.getDay() === 0 ? 7 : d.getDay();
      const start = Utils.addDays(today, -(isoDay - 1));
      const end = Utils.addDays(start, 6);
      return { start, end };
    }
    if (state.financePeriod === 'month') {
      const d = new Date();
      const start = Utils.formatDateISO(new Date(d.getFullYear(), d.getMonth(), 1));
      const end = Utils.formatDateISO(new Date(d.getFullYear(), d.getMonth() + 1, 0));
      return { start, end };
    }
    return {
      start: state.financeCustomStart || today,
      end: state.financeCustomEnd || today
    };
  }

  function renderFinanceTab() {
    const container = document.getElementById('tab-finance');
    const { start, end } = getFinanceRange();

    const completedAppts = state.appointments.filter(
      (a) => a.status === 'completed' && a.date >= start && a.date <= end
    );
    const periodExpenses = state.expenses.filter((e) => e.date >= start && e.date <= end);

    const revenue = completedAppts.reduce((sum, a) => sum + (Number(a.price) || 0), 0);
    const totalExpenses = periodExpenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const netProfit = revenue - totalExpenses;

    const categoriesData = Utils.EXPENSE_CATEGORIES.map((cat) => {
      const amount = periodExpenses
        .filter((e) => e.category === cat.name)
        .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
      return { ...cat, amount };
    });

    const todayStr = Utils.formatDateISO(new Date());

    container.innerHTML = `
      <div class="segmented" id="finance-period-group">
        <button type="button" class="segmented-btn ${state.financePeriod === 'week' ? 'is-active' : ''}" data-period="week">Неделя</button>
        <button type="button" class="segmented-btn ${state.financePeriod === 'month' ? 'is-active' : ''}" data-period="month">Месяц</button>
        <button type="button" class="segmented-btn ${state.financePeriod === 'custom' ? 'is-active' : ''}" data-period="custom">Период</button>
      </div>

      ${
        state.financePeriod === 'custom'
          ? `
        <div class="field-row">
          <div class="field">
            <label class="field-label" for="fin-start">С даты</label>
            <input id="fin-start" class="input num" type="date" value="${state.financeCustomStart}">
          </div>
          <div class="field">
            <label class="field-label" for="fin-end">По дату</label>
            <input id="fin-end" class="input num" type="date" value="${state.financeCustomEnd}">
          </div>
        </div>
      `
          : ''
      }

      <div class="kpi-grid">
        <div class="kpi-item">
          <span class="kpi-label">Выручка</span>
          <span class="kpi-value num">${Utils.formatUAH(revenue)}</span>
        </div>
        <div class="kpi-item">
          <span class="kpi-label">Расходы</span>
          <span class="kpi-value num">${Utils.formatUAH(totalExpenses)}</span>
        </div>
        <div class="kpi-item">
          <span class="kpi-label">Прибыль</span>
          <span class="kpi-value num ${netProfit >= 0 ? 'is-profit' : 'is-loss'}">${Utils.formatUAH(netProfit)}</span>
        </div>
      </div>

      <section class="card">
        <h2 class="section-title">Структура расходов</h2>
        <div id="donut-chart-box"></div>
      </section>

      <section class="card">
        <h2 class="section-title">Добавить расход</h2>
        <form id="expense-form" class="stack-md">
          <div class="cat-pills" id="expense-cat-pills">
            ${Utils.EXPENSE_CATEGORIES.map(
              (c) => `
              <button type="button" class="cat-pill ${state.activeExpenseCategory === c.name ? 'is-active' : ''}" data-cat="${Utils.escapeHtml(c.name)}">
                ${Utils.escapeHtml(c.name)}
              </button>`
            ).join('')}
          </div>
          <div class="field-row">
            <div class="field">
              <label class="field-label" for="exp-amount">Сумма (грн)</label>
              <input id="exp-amount" class="input num" type="number" min="1" step="1" placeholder="500" required>
            </div>
            <div class="field">
              <label class="field-label" for="exp-date">Дата</label>
              <input id="exp-date" class="input num" type="date" value="${todayStr}" required>
            </div>
          </div>
          <div class="field">
            <label class="field-label" for="exp-comment">Комментарий</label>
            <input id="exp-comment" class="input" type="text" placeholder="Например, клей и патчи 50 шт">
          </div>
          <button type="submit" id="exp-submit-btn" class="btn btn-primary btn-lg">Добавить расход</button>
        </form>
      </section>

      <section class="card">
        <h2 class="section-title">Расходы за период (${periodExpenses.length})</h2>
        ${
          periodExpenses.length
            ? `<div class="stack-sm">
                ${periodExpenses
                  .map(
                    (exp) => `
                  <div class="expense-row">
                    <div class="appt-main">
                      <div class="appt-time-client">${Utils.escapeHtml(exp.category)}</div>
                      <div class="appt-sub num">${Utils.escapeHtml(exp.date)}${exp.comment ? ` · ${Utils.escapeHtml(exp.comment)}` : ''}</div>
                    </div>
                    <div class="row-gap">
                      <strong class="num">${Utils.formatUAH(exp.amount)}</strong>
                      <button type="button" class="btn btn-danger-soft btn-sm" data-delete-expense="${exp.id}" aria-label="Удалить расход">✕</button>
                    </div>
                  </div>
                `
                  )
                  .join('')}
              </div>`
            : '<p class="muted-text">За выбранный период расходов нет</p>'
        }
      </section>
    `;

    UI.renderDonutChart({
      container: container.querySelector('#donut-chart-box'),
      categoriesData,
      netProfit,
      revenue,
      totalExpenses,
      activeCategory: state.selectedDonutCategory,
      onSelectCategory: (cat) => {
        state.selectedDonutCategory = cat;
        renderFinanceTab();
      }
    });

    container.querySelectorAll('#finance-period-group .segmented-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.financePeriod = btn.getAttribute('data-period');
        state.selectedDonutCategory = null;
        renderFinanceTab();
      });
    });

    const finStart = container.querySelector('#fin-start');
    const finEnd = container.querySelector('#fin-end');
    if (finStart && finEnd) {
      finStart.addEventListener('change', () => {
        state.financeCustomStart = finStart.value;
        renderFinanceTab();
      });
      finEnd.addEventListener('change', () => {
        state.financeCustomEnd = finEnd.value;
        renderFinanceTab();
      });
    }

    container.querySelectorAll('#expense-cat-pills .cat-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        state.activeExpenseCategory = pill.getAttribute('data-cat');
        container.querySelectorAll('#expense-cat-pills .cat-pill').forEach((p) => {
          p.classList.toggle('is-active', p === pill);
        });
      });
    });

    container.querySelector('#expense-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const amount = Math.round(Number(container.querySelector('#exp-amount').value) || 0);
      const date = container.querySelector('#exp-date').value;
      const comment = container.querySelector('#exp-comment').value.trim();

      if (amount <= 0) {
        UI.showToast('Введите сумму расхода в грн', 'error');
        return;
      }

      if (!guardOnlineWrite()) return;

      const submitBtn = container.querySelector('#exp-submit-btn');
      submitBtn.disabled = true;
      try {
        const created = await Api.addExpense({
          user_id: state.user.id,
          category: state.activeExpenseCategory,
          amount,
          date,
          comment: comment || null
        });
        state.expenses.unshift(created);
        saveUserCache(state.user.id);
        renderFinanceTab();
        UI.showToast('Расход добавлен', 'success');
      } catch (err) {
        console.error(err);
        if (isNetworkError(err)) {
          setOfflineMode(true);
          UI.showToast(OFFLINE_WRITE_MSG, 'error');
        } else {
          UI.showToast('Не удалось добавить расход', 'error');
        }
        submitBtn.disabled = false;
      }
    });

    container.querySelectorAll('[data-delete-expense]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!guardOnlineWrite()) return;
        const id = btn.getAttribute('data-delete-expense');
        btn.disabled = true;
        try {
          await Api.deleteExpense(id);
          state.expenses = state.expenses.filter((ex) => ex.id !== id);
          saveUserCache(state.user.id);
          renderFinanceTab();
          UI.showToast('Расход удалён', 'success');
        } catch (err) {
          console.error(err);
          if (isNetworkError(err)) {
            setOfflineMode(true);
            UI.showToast(OFFLINE_WRITE_MSG, 'error');
          } else {
            UI.showToast('Не удалось удалить расход', 'error');
          }
          btn.disabled = false;
        }
      });
    });
  }

  /* =========================================================
     Вкладка 4: «Настройки»
     ========================================================= */
  function renderSettingsTab() {
    const container = document.getElementById('tab-settings');
    const s = state.settings;
    const workDays = Array.isArray(s.work_days) ? s.work_days : Utils.DEFAULT_SETTINGS.work_days;
    const isTgConnected = Boolean(s.telegram_chat_id && String(s.telegram_chat_id).trim());

    container.innerHTML = `
      <section class="card">
        <div class="row-between">
          <h2 class="section-title">Процедуры и цены</h2>
          <button type="button" id="btn-add-service" class="btn btn-soft btn-sm">+ Добавить</button>
        </div>
        <div class="stack-sm">
          ${
            state.services.length
              ? state.services
                  .map(
                    (svc) => `
                  <div class="service-row">
                    <div class="appt-main">
                      <div class="appt-time-client">${Utils.escapeHtml(svc.name)}</div>
                      <div class="appt-sub num">${svc.duration_min} мин · ${Utils.formatUAH(svc.price)}</div>
                    </div>
                    <div class="row-gap">
                      <button type="button" class="btn btn-soft btn-sm" data-edit-service="${svc.id}">Изм.</button>
                      <button type="button" class="btn btn-danger-soft btn-sm" data-delete-service="${svc.id}">✕</button>
                    </div>
                  </div>
                `
                  )
                  .join('')
              : '<p class="muted-text">Список процедур пуст</p>'
          }
        </div>
      </section>

      <section class="card">
        <h2 class="section-title">Рабочий график и Telegram</h2>
        <form id="settings-form" class="stack-md">
          <div class="field">
            <span class="field-label">Рабочие дни недели</span>
            <div class="weekday-pills" id="workdays-pills">
              ${Utils.WEEKDAYS_MON_FIRST.map((label, idx) => {
                const isoDay = idx + 1;
                const active = workDays.includes(isoDay);
                return `<button type="button" class="weekday-pill ${active ? 'is-active' : ''}" data-weekday="${isoDay}">${label}</button>`;
              }).join('')}
            </div>
          </div>

          <div class="field-row">
            <div class="field">
              <label class="field-label" for="set-work-start">Начало работы</label>
              <input id="set-work-start" class="input num" type="time" value="${Utils.escapeHtml(s.work_start)}" required>
            </div>
            <div class="field">
              <label class="field-label" for="set-work-end">Конец работы</label>
              <input id="set-work-end" class="input num" type="time" value="${Utils.escapeHtml(s.work_end)}" required>
            </div>
          </div>

          <div class="field">
            <label class="field-label" for="set-break">Перерыв между процедурами (мин)</label>
            <input id="set-break" class="input num" type="number" min="0" step="5" value="${Number(s.break_min) || 0}" required>
          </div>

          <div class="field-row">
            <div class="field">
              <label class="field-label" for="set-digest-time">Вечерняя сводка</label>
              <input id="set-digest-time" class="input num" type="time" value="${Utils.escapeHtml(s.evening_digest_time || '20:00')}" required>
            </div>
            <div class="field">
              <label class="field-label" for="set-reminder-min">Напомнить за (мин)</label>
              <input id="set-reminder-min" class="input num" type="number" min="5" step="5" value="${Number(s.reminder_minutes_before) || 60}" required>
            </div>
          </div>

          <div class="tg-connect-box">
            <div class="tg-status-row">
              <span class="field-label">Telegram-напоминания</span>
              <span class="tg-badge ${isTgConnected ? 'is-connected' : 'is-disconnected'}">
                ${isTgConnected ? 'Telegram подключён ✅' : 'Не подключён'}
              </span>
            </div>
            <button type="button" id="btn-connect-telegram" class="btn btn-accent btn-lg">
              Подключить Telegram в 1 клик
            </button>
            <details class="tg-manual-details">
              <summary>Ввести Chat ID вручную (запасной вариант)</summary>
              <div class="field">
                <label class="field-label" for="set-tg-chat-id">Telegram Chat ID</label>
                <input id="set-tg-chat-id" class="input num" type="text" value="${Utils.escapeHtml(s.telegram_chat_id || '')}" placeholder="Например, 123456789">
              </div>
            </details>
          </div>

          <button type="submit" id="btn-save-settings" class="btn btn-primary btn-lg">Сохранить настройки</button>
        </form>
      </section>

      <section class="card">
        <div class="row-between">
          <div>
            <div class="field-label">Аккаунт мастера</div>
            <div class="field-hint">${Utils.escapeHtml(state.user ? state.user.email : '')}</div>
          </div>
          <button type="button" id="btn-logout" class="btn btn-danger-soft btn-sm">Выйти</button>
        </div>
      </section>
    `;

    container.querySelector('#btn-add-service').addEventListener('click', () => {
      openServiceSheet(null);
    });

    container.querySelectorAll('[data-edit-service]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const svc = state.services.find((item) => item.id === btn.getAttribute('data-edit-service'));
        if (svc) openServiceSheet(svc);
      });
    });

    container.querySelectorAll('[data-delete-service]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!guardOnlineWrite()) return;
        const id = btn.getAttribute('data-delete-service');
        btn.disabled = true;
        try {
          await Api.deleteService(id);
          state.services = state.services.filter((item) => item.id !== id);
          saveUserCache(state.user.id);
          renderSettingsTab();
          UI.showToast('Процедура удалена', 'success');
        } catch (err) {
          console.error(err);
          if (isNetworkError(err)) {
            setOfflineMode(true);
            UI.showToast(OFFLINE_WRITE_MSG, 'error');
          } else {
            UI.showToast('Не удалось удалить процедуру', 'error');
          }
          btn.disabled = false;
        }
      });
    });

    const selectedDays = new Set(workDays);
    container.querySelectorAll('#workdays-pills .weekday-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        const day = Number(pill.getAttribute('data-weekday'));
        if (selectedDays.has(day)) {
          selectedDays.delete(day);
          pill.classList.remove('is-active');
        } else {
          selectedDays.add(day);
          pill.classList.add('is-active');
        }
      });
    });

    container.querySelector('#btn-connect-telegram').addEventListener('click', () => {
      const rawBot = (global.LASHME_CONFIG && global.LASHME_CONFIG.TELEGRAM_BOT_USERNAME) || '';
      const botUsername = String(rawBot).replace(/^@/, '').trim();
      if (!botUsername) {
        UI.showToast('Укажите TELEGRAM_BOT_USERNAME в config.js', 'error');
        return;
      }
      if (!state.user || !state.user.id) {
        UI.showToast('Сначала войдите в аккаунт', 'error');
        return;
      }
      const url = `https://t.me/${encodeURIComponent(botUsername)}?start=${encodeURIComponent(state.user.id)}`;
      window.open(url, '_blank', 'noopener,noreferrer');
    });

    container.querySelector('#settings-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!guardOnlineWrite()) return;
      const saveBtn = container.querySelector('#btn-save-settings');
      const tgInput = container.querySelector('#set-tg-chat-id');
      const payload = {
        work_days: Array.from(selectedDays).sort((a, b) => a - b),
        work_start: container.querySelector('#set-work-start').value,
        work_end: container.querySelector('#set-work-end').value,
        break_min: Math.max(0, Math.round(Number(container.querySelector('#set-break').value) || 0)),
        evening_digest_time: container.querySelector('#set-digest-time').value,
        reminder_minutes_before: Math.max(
          5,
          Math.round(Number(container.querySelector('#set-reminder-min').value) || 60)
        ),
        telegram_chat_id: tgInput ? tgInput.value.trim() || null : null
      };

      saveBtn.disabled = true;
      try {
        state.settings = await Api.saveSettings(state.user.id, payload);
        saveUserCache(state.user.id);
        renderSettingsTab();
        UI.showToast('Настройки сохранены', 'success');
      } catch (err) {
        console.error(err);
        if (isNetworkError(err)) {
          setOfflineMode(true);
          UI.showToast(OFFLINE_WRITE_MSG, 'error');
        } else {
          UI.showToast('Не удалось сохранить настройки', 'error');
        }
      } finally {
        saveBtn.disabled = false;
      }
    });

    container.querySelector('#btn-logout').addEventListener('click', async () => {
      clearLastUser();
      try {
        await Api.signOut();
      } catch (_) {}
      state.user = null;
      showAuthScreen();
      UI.showToast('Вы вышли из аккаунта');
    });
  }

  function openServiceSheet(service) {
    const isEdit = Boolean(service);
    const html = `
      <form id="service-form" class="stack-md">
        <div class="field">
          <label class="field-label" for="svc-name">Название процедуры</label>
          <input id="svc-name" class="input" type="text" value="${Utils.escapeHtml(isEdit ? service.name : '')}" placeholder="Например, 2D объём" required>
        </div>
        <div class="field-row">
          <div class="field">
            <label class="field-label" for="svc-duration">Длительность (мин)</label>
            <input id="svc-duration" class="input num" type="number" min="15" step="5" value="${isEdit ? service.duration_min : 120}" required>
          </div>
          <div class="field">
            <label class="field-label" for="svc-price">Стоимость (грн)</label>
            <input id="svc-price" class="input num" type="number" min="0" step="10" value="${isEdit ? service.price : 800}" required>
          </div>
        </div>
        <button type="submit" id="svc-save-btn" class="btn btn-primary btn-lg">
          ${isEdit ? 'Сохранить процедуру' : 'Добавить процедуру'}
        </button>
      </form>
    `;

    UI.openSheet({
      title: isEdit ? 'Редактировать процедуру' : 'Новая процедура',
      html,
      onMount: (bodyEl) => {
        bodyEl.querySelector('#service-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const saveBtn = bodyEl.querySelector('#svc-save-btn');
          const payload = {
            user_id: state.user.id,
            name: bodyEl.querySelector('#svc-name').value.trim(),
            duration_min: Math.max(15, Math.round(Number(bodyEl.querySelector('#svc-duration').value) || 60)),
            price: Math.max(0, Math.round(Number(bodyEl.querySelector('#svc-price').value) || 0)),
            sort_order: isEdit ? service.sort_order : state.services.length + 1
          };

          if (!payload.name) {
            UI.showToast('Введите название процедуры', 'error');
            return;
          }

          if (!guardOnlineWrite()) return;

          saveBtn.disabled = true;
          try {
            const saved = await Api.saveService(payload, isEdit ? service.id : null);
            if (isEdit) {
              state.services = state.services.map((item) => (item.id === saved.id ? saved : item));
            } else {
              state.services.push(saved);
            }
            saveUserCache(state.user.id);
            UI.closeSheet();
            renderSettingsTab();
            UI.showToast(isEdit ? 'Процедура обновлена' : 'Процедура добавлена', 'success');
          } catch (err) {
            console.error(err);
            if (isNetworkError(err)) {
              setOfflineMode(true);
              UI.showToast(OFFLINE_WRITE_MSG, 'error');
            } else {
              UI.showToast('Ошибка сохранения процедуры', 'error');
            }
            saveBtn.disabled = false;
          }
        });
      }
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})(window);
