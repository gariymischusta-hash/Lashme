// Обёртка для работы с Supabase Auth и облачной базой данных
(function (global) {
  'use strict';

  const Utils = global.LashUtils;
  let client = null;

  function isConfigured() {
    const cfg = global.LASHME_CONFIG || {};
    return (
      Boolean(cfg.SUPABASE_URL) &&
      Boolean(cfg.SUPABASE_ANON_KEY) &&
      !cfg.SUPABASE_URL.includes('YOUR-PROJECT') &&
      !cfg.SUPABASE_ANON_KEY.includes('YOUR-SUPABASE')
    );
  }

  function getClient() {
    if (client) return client;
    if (!isConfigured() || !global.supabase || !global.supabase.createClient) {
      return null;
    }
    const cfg = global.LASHME_CONFIG;
    client = global.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
    return client;
  }

  async function getSession() {
    const sb = getClient();
    if (!sb) return null;
    const { data, error } = await sb.auth.getSession();
    if (error) throw error;
    return data.session;
  }

  function onAuthStateChange(callback) {
    const sb = getClient();
    if (!sb) return { data: { subscription: { unsubscribe() {} } } };
    return sb.auth.onAuthStateChange(callback);
  }

  async function signIn(email, password) {
    const sb = getClient();
    if (!sb) throw new Error('Supabase не настроен в config.js');
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
    return data;
  }

  async function signUp(email, password) {
    const sb = getClient();
    if (!sb) throw new Error('Supabase не настроен в config.js');
    const { data, error } = await sb.auth.signUp({ email, password });
    if (error) throw error;
    return data;
  }

  async function signOut() {
    const sb = getClient();
    if (!sb) return;
    const { error } = await sb.auth.signOut();
    if (error) throw error;
  }

  /**
   * Загружает все данные владельца и при первом входе создаёт настройки и базовые процедуры.
   */
  async function ensureInitialData(userId) {
    const sb = getClient();
    if (!sb) throw new Error('Нет подключения к Supabase');

    const { data: settingsRow, error: settingsErr } = await sb
      .from('settings')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    if (settingsErr) throw settingsErr;

    if (!settingsRow) {
      const { error: insertSettingsErr } = await sb
        .from('settings')
        .insert({ user_id: userId, ...Utils.DEFAULT_SETTINGS });
      if (insertSettingsErr) throw insertSettingsErr;
    }

    const { data: existingServices, error: servicesErr } = await sb
      .from('services')
      .select('id')
      .limit(1);

    if (servicesErr) throw servicesErr;

    if (!existingServices || existingServices.length === 0) {
      const rows = Utils.DEFAULT_SERVICES.map((s) => ({ user_id: userId, ...s }));
      const { error: insertServicesErr } = await sb.from('services').insert(rows);
      if (insertServicesErr) throw insertServicesErr;
    }
  }

  async function fetchAllAppData(userId) {
    const sb = getClient();
    if (!sb) throw new Error('Нет подключения к Supabase');

    await ensureInitialData(userId);

    const [settingsRes, servicesRes, overridesRes, apptsRes, expensesRes] = await Promise.all([
      sb.from('settings').select('*').eq('user_id', userId).single(),
      sb.from('services').select('*').order('sort_order', { ascending: true }).order('created_at', { ascending: true }),
      sb.from('day_overrides').select('*').order('date', { ascending: true }),
      sb.from('appointments').select('*').order('date', { ascending: true }).order('start_time', { ascending: true }),
      sb.from('expenses').select('*').order('date', { ascending: false }).order('created_at', { ascending: false })
    ]);

    if (settingsRes.error) throw settingsRes.error;
    if (servicesRes.error) throw servicesRes.error;
    if (overridesRes.error) throw overridesRes.error;
    if (apptsRes.error) throw apptsRes.error;
    if (expensesRes.error) throw expensesRes.error;

    const overridesMap = {};
    for (const row of overridesRes.data || []) {
      overridesMap[row.date] = row;
    }

    return {
      settings: settingsRes.data,
      services: servicesRes.data || [],
      overridesMap,
      appointments: apptsRes.data || [],
      expenses: expensesRes.data || []
    };
  }

  async function saveAppointment(payload, id) {
    const sb = getClient();
    if (id) {
      const { data, error } = await sb
        .from('appointments')
        .update(payload)
        .eq('id', id)
        .select()
        .single();
      if (error) throw error;
      return data;
    }
    const { data, error } = await sb
      .from('appointments')
      .insert(payload)
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  async function updateAppointmentStatus(id, status) {
    const sb = getClient();
    const { data, error } = await sb
      .from('appointments')
      .update({ status })
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  async function deleteAppointment(id) {
    const sb = getClient();
    const { error } = await sb.from('appointments').delete().eq('id', id);
    if (error) throw error;
  }

  async function toggleDayOverride(userId, dateStr, isDayOff) {
    const sb = getClient();
    const { data, error } = await sb
      .from('day_overrides')
      .upsert(
        { user_id: userId, date: dateStr, is_day_off: isDayOff },
        { onConflict: 'user_id,date' }
      )
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  async function addExpense(payload) {
    const sb = getClient();
    const { data, error } = await sb
      .from('expenses')
      .insert(payload)
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  async function deleteExpense(id) {
    const sb = getClient();
    const { error } = await sb.from('expenses').delete().eq('id', id);
    if (error) throw error;
  }

  async function saveService(payload, id) {
    const sb = getClient();
    if (id) {
      const { data, error } = await sb
        .from('services')
        .update(payload)
        .eq('id', id)
        .select()
        .single();
      if (error) throw error;
      return data;
    }
    const { data, error } = await sb
      .from('services')
      .insert(payload)
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  async function deleteService(id) {
    const sb = getClient();
    const { error } = await sb.from('services').delete().eq('id', id);
    if (error) throw error;
  }

  async function saveSettings(userId, payload) {
    const sb = getClient();
    const { data, error } = await sb
      .from('settings')
      .update({ ...payload, updated_at: new Date().toISOString() })
      .eq('user_id', userId)
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  global.LashApi = {
    isConfigured,
    getSession,
    onAuthStateChange,
    signIn,
    signUp,
    signOut,
    fetchAllAppData,
    saveAppointment,
    updateAppointmentStatus,
    deleteAppointment,
    toggleDayOverride,
    addExpense,
    deleteExpense,
    saveService,
    deleteService,
    saveSettings
  };
})(window);
