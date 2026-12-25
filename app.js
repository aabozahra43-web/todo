/* =====================================================================
   app.js — مواعيدي (Supabase Auth + PostgreSQL + Realtime + Web Push)
   ===================================================================== */
(function () {
  'use strict';

  const CFG = window.APP_CONFIG || {};
  const BASE_TITLE = 'مواعيدي — تطبيق المواعيد والمهام';
  const PRIORITY = { high: 'عالية', medium: 'متوسطة', normal: 'عادية' };
  const RANK = { high: 0, medium: 1, normal: 2 };
  const CATEGORY = { work: 'عمل', study: 'دراسة', personal: 'شخصي', other: 'أخرى' };
  const REMINDER = { '0': 'في نفس الموعد', '5': 'قبل 5 دقائق', '15': 'قبل 15 دقيقة', '30': 'قبل 30 دقيقة', '60': 'قبل ساعة' };
  const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;
  const SOUND_KEY = 'mawaeedy_sound_v2';
  const THEME_KEY = 'mawaeedy_theme_v2';
  const SW_SUPPORTED = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

  const $ = (id) => document.getElementById(id);
  const pad = (n) => String(n).padStart(2, '0');

  function esc(v) {
    return String(v === undefined || v === null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function normEmail(e) { return String(e || '').trim().toLowerCase(); }
  function localDateKey(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function dueOf(t) { return new Date(t.due_at); }
  function fmtDT(t) {
    return dueOf(t).toLocaleString('ar-EG', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }
  function fmtDate(d) { return d.toLocaleDateString('ar-EG', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); }
  function taskKey(t) { return t.id + '|' + (t.reminder_at || ''); }

  // ---------- فحص الإعداد ----------
  if (!CFG.SUPABASE_URL || !CFG.SUPABASE_ANON_KEY || /YOUR-/.test(CFG.SUPABASE_URL + CFG.SUPABASE_ANON_KEY) || !window.supabase) {
    $('configError').hidden = false;
    return;
  }
  $('authScreen').hidden = false;

  const sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });

  const S = {
    user: null,
    tasks: [],
    filters: { status: 'all', priority: 'all', category: 'all', search: '', sort: 'time' },
    editingId: null,
    confirmAction: null,
    audio: null,
    soundOn: true,
    shown: new Set(),
    inbox: [],
    flashTimer: null,
    flashOn: false,
    channel: null,
    reloadTimer: null,
    timers: [],
    swReg: null
  };

  /* ================= مساعدات عامة ================= */
  function showMessage(text, type) {
    const t = document.createElement('div');
    t.className = 'toast toast-' + (type || 'info');
    t.textContent = text;
    $('toastContainer').appendChild(t);
    setTimeout(() => t.remove(), 3800);
  }

  function setBusy(btn, busy) {
    if (!btn) return;
    btn.disabled = busy;
  }

  function showAuthMsg(text, kind) {
    const el = $('authMsg');
    el.textContent = text || '';
    el.className = 'form-msg ' + (kind || 'error');
  }

  function setErr(id, msg) { $(id).textContent = msg || ''; }

  function authErrorMessage(err) {
    const m = String((err && err.message) || '').toLowerCase();
    if (!navigator.onLine || m.includes('failed to fetch') || m.includes('network')) {
      return 'تعذر الاتصال بالإنترنت، تأكد من الاتصال وحاول مرة أخرى.';
    }
    if (m.includes('invalid login credentials')) return 'البريد الإلكتروني أو كلمة المرور غير صحيحة.';
    if (m.includes('email not confirmed')) {
      return 'البريد الإلكتروني لم يتم تأكيده بعد. افتح رسالة التأكيد من بريدك، أو اطلب من مدير المشروع تعطيل تأكيد البريد أثناء التجربة.';
    }
    if (m.includes('already registered') || m.includes('already been registered')) {
      return 'هذا البريد الإلكتروني مسجل مسبقاً، سجّل الدخول بدلاً من إنشاء حساب جديد.';
    }
    if (m.includes('password should be at least')) return 'كلمة المرور قصيرة جداً (6 أحرف على الأقل).';
    if (m.includes('rate limit') || m.includes('too many')) return 'محاولات كثيرة، انتظر دقيقة ثم حاول مرة أخرى.';
    return 'حدث خطأ غير متوقع: ' + (err && err.message ? err.message : '');
  }

  function redirectUrl() {
    return location.protocol.startsWith('http') ? location.href.split('#')[0] : undefined;
  }

  /* ================= الثيم والصوت ================= */
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    $('themeBtn').textContent = theme === 'light' ? '🌙' : '☀️';
    $('themeBtn').title = theme === 'light' ? 'الوضع الداكن' : 'الوضع الفاتح';
  }

  function ensureAudio() {
    if (S.audio) return S.audio;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { S.audio = new AC(); } catch (e) { S.audio = null; }
    return S.audio;
  }

  function playChime() {
    if (!S.soundOn) return;
    const ctx = ensureAudio();
    if (!ctx) return;
    const play = () => {
      const start = ctx.currentTime + 0.02;
      [880, 1175, 880].forEach((freq, i) => {
        const t0 = start + i * 0.22;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.exponentialRampToValueAtTime(0.18, t0 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.35);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + 0.4);
      });
    };
    if (ctx.state === 'suspended') {
      // قبل أول نقرة من المستخدم قد يرفض المتصفح الصوت، وهذا متوقع
      ctx.resume().then(play).catch(() => {});
    } else {
      try { play(); } catch (e) { /* تجاهل */ }
    }
  }

  function updateSoundBtn() {
    $('soundBtn').textContent = S.soundOn ? '🔊' : '🔇';
    $('soundBtn').title = S.soundOn ? 'كتم التنبيه الصوتي' : 'تفعيل التنبيه الصوتي';
  }

  /* ================= المصادقة ================= */
  function switchPanel(name) {
    document.querySelectorAll('.panel').forEach((p) => { p.hidden = p.dataset.panel !== name; });
    const tabsVisible = name === 'login' || name === 'register';
    $('authTabs').hidden = !tabsVisible;
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
    showAuthMsg('', 'error');
    ['loginEmailErr', 'loginPassErr', 'rNameErr', 'rEmailErr', 'rPassErr', 'rConfirmErr', 'forgotEmailErr']
      .forEach((id) => setErr(id, ''));
  }

  async function onLogin(e) {
    e.preventDefault();
    ensureAudio();
    const email = normEmail($('loginEmail').value);
    const pass = $('loginPass').value;
    setErr('loginEmailErr', ''); setErr('loginPassErr', ''); showAuthMsg('');
    let ok = true;
    if (!EMAIL_RE.test(email)) { setErr('loginEmailErr', 'صيغة البريد الإلكتروني غير صحيحة'); ok = false; }
    if (!pass) { setErr('loginPassErr', 'كلمة المرور مطلوبة'); ok = false; }
    if (!ok) return;

    const btn = e.submitter || e.target.querySelector('button[type="submit"]');
    setBusy(btn, true);
    const { error } = await sb.auth.signInWithPassword({ email: email, password: pass });
    setBusy(btn, false);
    if (error) {
      const msg = authErrorMessage(error);
      if ((error.message || '').toLowerCase().includes('invalid login credentials')) {
        setErr('loginPassErr', msg);
      } else {
        showAuthMsg(msg, 'error');
      }
      return;
    }
    $('loginPass').value = '';
  }

  async function onRegister(e) {
    e.preventDefault();
    ensureAudio();
    const name = $('rName').value.trim();
    const email = normEmail($('rEmail').value);
    const pass = $('rPass').value;
    const conf = $('rConfirm').value;
    ['rNameErr', 'rEmailErr', 'rPassErr', 'rConfirmErr'].forEach((id) => setErr(id, ''));
    let ok = true;
    if (name.length < 2) { setErr('rNameErr', 'الاسم يجب أن يكون حرفين على الأقل'); ok = false; }
    if (!EMAIL_RE.test(email)) { setErr('rEmailErr', 'صيغة البريد الإلكتروني غير صحيحة'); ok = false; }
    if (pass.length < 6) { setErr('rPassErr', 'كلمة المرور يجب ألا تقل عن 6 أحرف'); ok = false; }
    if (conf !== pass || !conf) { setErr('rConfirmErr', 'كلمتا المرور غير متطابقتين'); ok = false; }
    if (!ok) return;

    const btn = e.submitter || e.target.querySelector('button[type="submit"]');
    setBusy(btn, true);
    const { data, error } = await sb.auth.signUp({
      email: email,
      password: pass,
      options: { data: { full_name: name }, emailRedirectTo: redirectUrl() }
    });
    setBusy(btn, false);

    if (error) { showAuthMsg(authErrorMessage(error), 'error'); return; }

    // Supabase يرجع identities فارغة إذا كان البريد مسجلاً مسبقاً مع تفعيل التأكيد
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      showAuthMsg('هذا البريد الإلكتروني مسجل مسبقاً، سجّل الدخول بدلاً من ذلك.', 'error');
      return;
    }
    if (!data.session) {
      showAuthMsg('تم إنشاء الحساب. تحقق من بريدك الإلكتروني لتأكيده، ثم سجّل الدخول.', 'success');
      e.target.reset();
      return;
    }
    e.target.reset();
    showAuthMsg('تم إنشاء الحساب بنجاح، أهلاً ' + name, 'success');
  }

  async function onForgot(e) {
    e.preventDefault();
    const email = normEmail($('forgotEmail').value);
    setErr('forgotEmailErr', '');
    if (!EMAIL_RE.test(email)) { setErr('forgotEmailErr', 'صيغة البريد الإلكتروني غير صحيحة'); return; }
    const btn = e.submitter || e.target.querySelector('button[type="submit"]');
    setBusy(btn, true);
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: redirectUrl() });
    setBusy(btn, false);
    if (error) { showAuthMsg(authErrorMessage(error), 'error'); return; }
    showAuthMsg('إذا كان البريد مسجلاً ستصلك رسالة لإعادة تعيين كلمة المرور.', 'success');
  }

  async function onSetNewPassword(e) {
    e.preventDefault();
    const p = $('newPass').value;
    const c = $('newPassConfirm').value;
    if (p.length < 6) { showAuthMsg('كلمة المرور يجب ألا تقل عن 6 أحرف', 'error'); return; }
    if (p !== c) { showAuthMsg('كلمتا المرور غير متطابقتين', 'error'); return; }
    const { error } = await sb.auth.updateUser({ password: p });
    if (error) { showAuthMsg(authErrorMessage(error), 'error'); return; }
    history.replaceState(null, '', location.pathname + location.search);
    const { data } = await sb.auth.getSession();
    if (data && data.session) handleSession(data.session);
  }

  async function logout() {
    await removeThisDeviceSubscription();
    await sb.auth.signOut();
  }

  sb.auth.onAuthStateChange((event, session) => {
    // لا نستدعي Supabase داخل هذا الـ callback مباشرة لتجنب التعارض
    setTimeout(() => {
      if (event === 'PASSWORD_RECOVERY') { switchPanel('recovery'); $('authScreen').hidden = false; $('appScreen').hidden = true; return; }
      if (event === 'SIGNED_OUT') { leaveApp(); return; }
      if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN') handleSession(session);
    }, 0);
  });

  function handleSession(session) {
    if (session && session.user) {
      if (!S.user || S.user.id !== session.user.id) enterApp(session.user);
    } else {
      leaveApp();
    }
  }

  /* ================= دورة التطبيق ================= */
  async function enterApp(user) {
    S.user = user;
    $('authScreen').hidden = true;
    $('appScreen').hidden = false;
    const name = (user.user_metadata && user.user_metadata.full_name) || user.email || 'مستخدم';
    $('userName').textContent = name;
    $('userAvatar').textContent = name.trim().charAt(0).toUpperCase();
    updateIOSBanner();
    await loadTasks(true);
    subscribeRealtime();
    updatePushUI();
    startTimers();
  }

  function leaveApp() {
    if (S.channel) { sb.removeChannel(S.channel); S.channel = null; }
    S.timers.forEach(clearInterval);
    S.timers = [];
    S.user = null;
    S.tasks = [];
    S.shown.clear();
    S.inbox = [];
    $('appScreen').hidden = true;
    $('authScreen').hidden = false;
    $('notifDropdown').hidden = true;
    switchPanel('login');
    document.title = BASE_TITLE;
  }

  function startTimers() {
    S.timers.forEach(clearInterval);
    S.timers = [
      setInterval(checkDueReminders, 10000),
      setInterval(() => { if (S.user) renderAll(); }, 60000)
    ];
  }

  function updateIOSBanner() {
    const ua = navigator.userAgent;
    const isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const standalone = navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
    $('iosBanner').hidden = !(isIOS && !standalone);
  }

  /* ================= تحميل المهام والمزامنة ================= */
  async function loadTasks(initial) {
    const { data, error } = await sb.from('tasks').select('*').order('due_at', { ascending: true });
    if (error) { showMessage('تعذر تحميل المواعيد: ' + error.message, 'error'); return; }
    S.tasks = data || [];
    if (initial) {
      // التذكيرات القديمة قبل فتح التطبيق لا تُعرض كتوست، والإشعار الخلفي يتولاها
      const now = Date.now();
      S.tasks.forEach((t) => { if (t.reminder_at && Date.parse(t.reminder_at) <= now) S.shown.add(taskKey(t)); });
    }
    renderAll();
  }

  function subscribeRealtime() {
    if (S.channel) sb.removeChannel(S.channel);
    S.channel = sb.channel('tasks-sync-' + S.user.id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, () => {
        clearTimeout(S.reloadTimer);
        S.reloadTimer = setTimeout(() => loadTasks(false), 300);
      })
      .subscribe();
  }

  /* ================= العرض ================= */
  function statusOf(t, now) {
    if (t.completed) return 'completed';
    return dueOf(t).getTime() < now ? 'overdue' : 'upcoming';
  }

  function visibleTasks() {
    const now = Date.now();
    const today = localDateKey(new Date());
    const f = S.filters;
    const list = S.tasks.filter((t) => {
      const st = statusOf(t, now);
      if (f.status === 'today' && localDateKey(dueOf(t)) !== today) return false;
      if (f.status === 'upcoming' && st !== 'upcoming') return false;
      if (f.status === 'completed' && st !== 'completed') return false;
      if (f.status === 'overdue' && st !== 'overdue') return false;
      if (f.priority !== 'all' && t.priority !== f.priority) return false;
      if (f.category !== 'all' && t.category !== f.category) return false;
      if (f.search) {
        const hay = ((t.title || '') + ' ' + (t.notes || '')).toLowerCase();
        if (!hay.includes(f.search)) return false;
      }
      return true;
    });
    list.sort((a, b) => {
      if (f.sort === 'priority') {
        const d = (RANK[a.priority] ?? 9) - (RANK[b.priority] ?? 9);
        if (d) return d;
      }
      const ca = a.completed ? 1 : 0, cb = b.completed ? 1 : 0;
      if (ca !== cb) return ca - cb;
      return dueOf(a) - dueOf(b);
    });
    return list;
  }

  function renderStats() {
    const now = Date.now();
    const today = localDateKey(new Date());
    let upcoming = 0, completed = 0, overdue = 0, todayCount = 0;
    S.tasks.forEach((t) => {
      const st = statusOf(t, now);
      if (st === 'upcoming') upcoming++;
      if (st === 'completed') completed++;
      if (st === 'overdue') overdue++;
      if (localDateKey(dueOf(t)) === today) todayCount++;
    });
    $('statTotal').textContent = S.tasks.length;
    $('statToday').textContent = todayCount;
    $('statUpcoming').textContent = upcoming;
    $('statCompleted').textContent = completed;
    $('statOverdue').textContent = overdue;
  }

  function cardHTML(t, status) {
    const done = status === 'completed';
    const statusLabel = { completed: 'مكتمل', overdue: 'متأخر', upcoming: 'قادم' }[status];
    const off = t.reminder_offset_minutes;
    const reminderPill = (off !== null && off !== undefined && REMINDER[String(off)])
      ? '<span class="pill">🔔 ' + esc(REMINDER[String(off)]) + '</span>' : '';
    return '<article class="appt prio-' + esc(t.priority) + (done ? ' is-done' : '') + '" data-id="' + esc(t.id) + '">' +
      '<div class="appt-main">' +
        '<button class="check' + (done ? ' on' : '') + '" data-act="toggle" type="button" aria-label="تحديد كمكتمل">' + (done ? '✓' : '') + '</button>' +
        '<div class="appt-body">' +
          '<h3 class="appt-title">' + esc(t.title) + '</h3>' +
          (t.notes ? '<p class="appt-desc">' + esc(t.notes) + '</p>' : '') +
          '<div class="meta">' +
            '<span class="pill">📅 ' + esc(fmtDate(dueOf(t))) + '</span>' +
            '<span class="pill">🕒 ' + esc(dueOf(t).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })) + '</span>' +
            '<span class="pill">' + esc(CATEGORY[t.category] || 'أخرى') + '</span>' +
            '<span class="pill prio">' + esc(PRIORITY[t.priority] || 'عادية') + '</span>' +
            '<span class="pill st-' + status + '">' + statusLabel + '</span>' +
            reminderPill +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="appt-actions">' +
        '<button class="btn small" data-act="edit" type="button">تعديل</button>' +
        '<button class="btn small danger" data-act="delete" type="button">حذف</button>' +
      '</div>' +
    '</article>';
  }

  function renderList() {
    const items = visibleTasks();
    const now = Date.now();
    $('list').innerHTML = items.map((t) => cardHTML(t, statusOf(t, now))).join('');
    $('emptyState').hidden = items.length > 0;
  }

  function renderAll() {
    if (!S.user) return;
    renderStats();
    renderList();
    refreshBell();
  }

  /* ================= الإشعارات داخل الصفحة ================= */
  function showReminderToast(title, when) {
    const t = document.createElement('div');
    t.className = 'toast toast-reminder';
    t.innerHTML =
      '<div class="toast-head">⏰ تذكير موعد</div>' +
      '<div class="toast-body"></div>' +
      '<button type="button" class="btn small primary">تمت القراءة / إغلاق</button>';
    t.querySelector('.toast-body').textContent = title + ' — ' + when;
    t.querySelector('button').addEventListener('click', () => t.remove());
    $('toastContainer').appendChild(t);
  }

  function addInbox(text) {
    S.inbox.unshift({ text: text, at: Date.now(), read: false });
    if (S.inbox.length > 50) S.inbox.length = 50;
    refreshBell();
  }

  function unreadCount() { return S.inbox.filter((n) => !n.read).length; }

  function refreshBell() {
    const n = unreadCount();
    $('bellBadge').hidden = n === 0;
    $('bellBadge').textContent = n > 99 ? '99+' : String(n);
    syncTitle();
  }

  function syncTitle() {
    if (unreadCount() === 0 || !S.user) {
      document.title = BASE_TITLE;
      S.flashOn = false;
      if (S.flashTimer) { clearInterval(S.flashTimer); S.flashTimer = null; }
      return;
    }
    if (!S.flashTimer) {
      S.flashTimer = setInterval(() => {
        if (!document.hidden && S.user) { document.title = BASE_TITLE; S.flashOn = false; return; }
        if (unreadCount() === 0) {
          document.title = BASE_TITLE;
          clearInterval(S.flashTimer);
          S.flashTimer = null;
          return;
        }
        S.flashOn = !S.flashOn;
        document.title = S.flashOn ? '🔔 (' + unreadCount() + ') تنبيه جديد!' : BASE_TITLE;
      }, 1000);
    }
  }

  function renderInbox() {
    const items = S.inbox;
    $('notifList').innerHTML = items.length
      ? items.map((n) =>
          '<li class="' + (n.read ? '' : 'unread') + '">' +
          '<span>' + esc(n.text) + '</span>' +
          '<small>' + esc(new Date(n.at).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })) + '</small>' +
          '</li>'
        ).join('')
      : '<li class="empty-li">لا توجد إشعارات</li>';
  }

  function checkDueReminders() {
    if (!S.user) return;
    const now = Date.now();
    S.tasks.forEach((t) => {
      if (t.completed || !t.reminder_at) return;
      const rt = Date.parse(t.reminder_at);
      if (rt > now) return;
      const k = taskKey(t);
      if (S.shown.has(k)) return;
      S.shown.add(k);
      if (now - rt > 10 * 60000) return; // متأخر جداً، الإشعار الخلفي يتولاه
      const when = fmtDT(t);
      showReminderToast(t.title, when);
      playChime();
      addInbox('تذكير: ' + t.title + ' — ' + when);
    });
  }

  /* ================= المهام: إضافة وتعديل وحذف ================= */
  function openModal(t) {
    S.editingId = t ? t.id : null;
    $('modalTitle').textContent = t ? 'تعديل الموعد' : 'موعد جديد';
    $('fTitle').value = t ? t.title : '';
    $('fNotes').value = t ? (t.notes || '') : '';
    const d = t ? dueOf(t) : new Date();
    if (!t) { d.setMinutes(0, 0, 0); d.setHours(d.getHours() + 1); }
    $('fDate').value = localDateKey(d);
    $('fTime').value = pad(d.getHours()) + ':' + pad(d.getMinutes());
    $('fPriority').value = t ? t.priority : 'normal';
    $('fCategory').value = t ? t.category : 'personal';
    $('fReminder').value = t ? String(t.reminder_offset_minutes === null || t.reminder_offset_minutes === undefined ? -1 : t.reminder_offset_minutes) : '15';
    ['fTitleErr', 'fDateErr', 'fTimeErr', 'fMsg'].forEach((id) => setErr(id, ''));
    $('apptModal').hidden = false;
    setTimeout(() => $('fTitle').focus(), 60);
  }

  function closeModal() {
    $('apptModal').hidden = true;
    S.editingId = null;
  }

  async function saveTask(e) {
    e.preventDefault();
    const title = $('fTitle').value.trim();
    const notes = $('fNotes').value.trim();
    const date = $('fDate').value;
    const time = $('fTime').value;
    ['fTitleErr', 'fDateErr', 'fTimeErr', 'fMsg'].forEach((id) => setErr(id, ''));
    let ok = true;
    if (!title) { setErr('fTitleErr', 'العنوان مطلوب'); ok = false; }
    if (!date) { setErr('fDateErr', 'التاريخ مطلوب'); ok = false; }
    if (!time) { setErr('fTimeErr', 'الوقت مطلوب'); ok = false; }
    if (!ok) return;

    const [y, m, d] = date.split('-').map(Number);
    const [hh, mi] = time.split(':').map(Number);
    const due = new Date(y, m - 1, d, hh, mi, 0, 0); // بالتوقيت المحلي للجهاز
    if (isNaN(due.getTime())) { setErr('fMsg', 'التاريخ أو الوقت غير صالح'); return; }

    const rv = Number($('fReminder').value);
    const payload = {
      title: title.slice(0, 120),
      notes: notes ? notes.slice(0, 500) : null,
      due_at: due.toISOString(),
      reminder_offset_minutes: rv < 0 ? null : rv,
      priority: $('fPriority').value,
      category: $('fCategory').value
    };

    const btn = $('saveApptBtn');
    setBusy(btn, true);
    const res = S.editingId
      ? await sb.from('tasks').update(payload).eq('id', S.editingId)
      : await sb.from('tasks').insert(payload);
    setBusy(btn, false);

    if (res.error) { setErr('fMsg', 'تعذر الحفظ: ' + res.error.message); return; }
    const wasEditing = !!S.editingId;
    closeModal();
    showMessage(wasEditing ? 'تم تحديث الموعد' : 'تمت إضافة الموعد', 'success');
    await loadTasks(false);
  }

  async function toggleComplete(t, card) {
    if (card) card.classList.add('flash-done');
    await new Promise((r) => setTimeout(r, 250));
    const { error } = await sb.from('tasks').update({ completed: !t.completed }).eq('id', t.id);
    if (error) showMessage('تعذر التحديث: ' + error.message, 'error');
    await loadTasks(false);
  }

  function askDelete(t) {
    S.confirmAction = async () => {
      const { error } = await sb.from('tasks').delete().eq('id', t.id);
      if (error) { showMessage('تعذر الحذف: ' + error.message, 'error'); return; }
      showMessage('تم حذف الموعد', 'success');
      await loadTasks(false);
    };
    $('confirmText').textContent = 'هل تريد حذف الموعد "' + t.title + '"؟ لا يمكن التراجع عن هذا الإجراء.';
    $('confirmModal').hidden = false;
  }

  /* ================= تصدير واستيراد ================= */
  function exportTasks() {
    const rows = S.tasks.map((t) => ({
      title: t.title, notes: t.notes, due_at: t.due_at,
      reminder_offset_minutes: t.reminder_offset_minutes,
      priority: t.priority, category: t.category, completed: t.completed
    }));
    const payload = { app: 'mawaeedy', version: 2, exportedAt: new Date().toISOString(), items: rows };
    try {
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'mawaeedy-backup-' + localDateKey(new Date()) + '.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showMessage('تم تجهيز النسخة الاحتياطية', 'success');
    } catch (e) {
      showMessage('تعذر تصدير البيانات', 'error');
    }
  }

  function normalizeRow(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const title = String(raw.title || '').trim().slice(0, 120);
    if (!title) return null;
    const due = new Date(raw.due_at || raw.dueAt || '');
    if (isNaN(due.getTime())) return null;
    let off = raw.reminder_offset_minutes;
    off = (off === null || off === undefined) ? null : Number(off);
    if (off !== null && ![0, 5, 15, 30, 60].includes(off)) off = 15;
    const rt = off === null ? null : due.getTime() - off * 60000;
    return {
      title: title,
      notes: String(raw.notes || '').trim().slice(0, 500) || null,
      due_at: due.toISOString(),
      reminder_offset_minutes: off,
      priority: PRIORITY[raw.priority] ? raw.priority : 'normal',
      category: CATEGORY[raw.category] ? raw.category : 'other',
      completed: raw.completed === true,
      is_notified: rt !== null && rt < Date.now()
    };
  }

  async function importFile(file) {
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch (e) {
      showMessage('ملف JSON غير صالح', 'error');
      return;
    }
    const items = Array.isArray(data) ? data : (data && Array.isArray(data.items) ? data.items : null);
    if (!items) { showMessage('الملف لا يحتوي على مواعيد صالحة', 'error'); return; }
    const rows = items.map(normalizeRow).filter(Boolean);
    if (!rows.length) { showMessage('لا توجد مواعيد صالحة داخل الملف', 'error'); return; }
    const { error } = await sb.from('tasks').insert(rows);
    if (error) { showMessage('تعذر الاستيراد: ' + error.message, 'error'); return; }
    showMessage('تم استيراد ' + rows.length + ' موعد', 'success');
    await loadTasks(false);
  }

  /* ================= Web Push ================= */
  function urlB64ToUint8Array(b64) {
    const padding = '='.repeat((4 - (b64.length % 4)) % 4);
    const base64 = (b64 + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(base64);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  function deviceLabel() {
    const ua = navigator.userAgent;
    if (/iPhone/.test(ua)) return 'iPhone';
    if (/iPad/.test(ua)) return 'iPad';
    if (/Android/.test(ua)) return 'Android';
    if (/Windows/.test(ua)) return 'Windows';
    if (/Macintosh|Mac OS/.test(ua)) return 'Mac';
    if (/Linux/.test(ua)) return 'Linux';
    return 'جهاز';
  }

  async function getReg() {
    if (!SW_SUPPORTED) return null;
    if (S.swReg) return S.swReg;
    try {
      S.swReg = await navigator.serviceWorker.register('sw.js');
      return S.swReg;
    } catch (e) {
      return null;
    }
  }

  async function currentPushState() {
    if (!SW_SUPPORTED) return 'unsupported';
    if (Notification.permission === 'denied') return 'denied';
    const reg = await getReg();
    if (!reg) return 'unsupported';
    const sub = await reg.pushManager.getSubscription();
    return sub && Notification.permission === 'granted' ? 'on' : 'off';
  }

  async function updatePushUI() {
    const code = await currentPushState();
    const labels = {
      on: 'مفعّل على هذا الجهاز ✅',
      off: 'غير مفعّل',
      denied: 'محظور من إعدادات المتصفح أو الجهاز',
      unsupported: 'غير مدعوم في هذا المتصفح، أو الموقع غير مفتوح عبر HTTPS'
    };
    $('pushStatus').textContent = labels[code];
    $('pushStatus').className = 'push-status ' + code;
    $('enablePushBtn').hidden = code !== 'off';
    $('testPushBtn').hidden = code !== 'on';
    $('disablePushBtn').hidden = code !== 'on';
  }

  async function enablePush() {
    ensureAudio();
    if (!CFG.VAPID_PUBLIC_KEY || /YOUR-/.test(CFG.VAPID_PUBLIC_KEY)) {
      showMessage('مفتاح VAPID العام غير مضبوط في config.js', 'error');
      return;
    }
    if (!SW_SUPPORTED) {
      showMessage('هذا المتصفح لا يدعم إشعارات الدفع', 'error');
      return;
    }
    try {
      // يجب أن يُستدعى requestPermission مباشرة من نقرة المستخدم
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        showMessage('لم يتم منح إذن الإشعارات', 'info');
        await updatePushUI();
        return;
      }
      const reg = await getReg();
      if (!reg) {
        showMessage('تعذر تسجيل Service Worker. افتح الموقع عبر HTTPS أو localhost', 'error');
        return;
      }
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlB64ToUint8Array(CFG.VAPID_PUBLIC_KEY)
        });
      }
      const j = sub.toJSON();
      const { error } = await sb.from('push_subscriptions').upsert({
        endpoint: j.endpoint,
        p256dh: j.keys.p256dh,
        auth: j.keys.auth,
        device_label: deviceLabel(),
        user_agent: navigator.userAgent.slice(0, 300)
      }, { onConflict: 'endpoint' });
      if (error) throw error;
      showMessage('تم تفعيل إشعارات هذا الجهاز', 'success');
    } catch (err) {
      showMessage('تعذر تفعيل الإشعارات: ' + (err && err.message ? err.message : err), 'error');
    }
    await updatePushUI();
  }

  async function removeThisDeviceSubscription() {
    try {
      const reg = await getReg();
      if (!reg) return;
      const sub = await reg.pushManager.getSubscription();
      if (!sub) return;
      await sb.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
      await sub.unsubscribe();
    } catch (e) { /* تجاهل */ }
  }

  async function disablePush() {
    await removeThisDeviceSubscription();
    showMessage('تم إلغاء الإشعارات على هذا الجهاز', 'info');
    await updatePushUI();
  }

  async function testPush() {
    ensureAudio();
    showMessage('جارٍ إرسال الإشعار التجريبي...', 'info');
    const { data, error } = await sb.functions.invoke('send-reminders', { body: { mode: 'test' } });
    if (error) { showMessage('فشل الإرسال: ' + error.message, 'error'); return; }
    const sent = (data && data.sent) || 0;
    if (sent > 0) {
      showMessage('تم الإرسال إلى ' + sent + ' جهاز. أغلق التطبيق وانتظر الإشعار.', 'success');
    } else {
      showMessage('لا يوجد جهاز مسجّل، فعّل الإشعارات أولاً.', 'error');
    }
  }

  /* ================= ربط الأحداث ================= */
  function bindEvents() {
    document.querySelectorAll('.tab').forEach((btn) => btn.addEventListener('click', () => switchPanel(btn.dataset.tab)));
    document.querySelectorAll('[data-eye]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = $(btn.dataset.eye);
        const reveal = input.type === 'password';
        input.type = reveal ? 'text' : 'password';
        btn.textContent = reveal ? 'إخفاء' : 'إظهار';
      });
    });

    $('loginForm').addEventListener('submit', onLogin);
    $('registerForm').addEventListener('submit', onRegister);
    $('forgotForm').addEventListener('submit', onForgot);
    $('recoveryForm').addEventListener('submit', onSetNewPassword);
    $('forgotBtn').addEventListener('click', () => switchPanel('forgot'));
    $('backToLoginBtn').addEventListener('click', () => switchPanel('login'));

    $('logoutBtn').addEventListener('click', logout);

    $('bellBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      const dd = $('notifDropdown');
      const opening = dd.hidden;
      dd.hidden = !opening;
      if (opening) {
        renderInbox();
        S.inbox.forEach((n) => { n.read = true; });
        refreshBell();
      }
    });
    document.addEventListener('click', (e) => {
      if (!$('notifDropdown').hidden && !e.target.closest('.bell-wrap')) $('notifDropdown').hidden = true;
    });

    $('soundBtn').addEventListener('click', () => {
      ensureAudio();
      S.soundOn = !S.soundOn;
      try { localStorage.setItem(SOUND_KEY, JSON.stringify(S.soundOn)); } catch (e) { /* تجاهل */ }
      updateSoundBtn();
      if (S.soundOn) playChime();
    });
    $('themeBtn').addEventListener('click', () => {
      const next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
      try { localStorage.setItem(THEME_KEY, next); } catch (e) { /* تجاهل */ }
      applyTheme(next);
    });

    $('enablePushBtn').addEventListener('click', enablePush);
    $('disablePushBtn').addEventListener('click', disablePush);
    $('testPushBtn').addEventListener('click', testPush);
    $('iosBannerClose').addEventListener('click', () => { $('iosBanner').hidden = true; });

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        document.title = BASE_TITLE;
        if (S.user) { loadTasks(false); updatePushUI(); }
      }
    });
    document.addEventListener('pointerdown', () => ensureAudio(), { once: true });

    $('addBtn').addEventListener('click', () => openModal(null));
    $('fab').addEventListener('click', () => openModal(null));
    $('apptForm').addEventListener('submit', saveTask);
    $('cancelApptBtn').addEventListener('click', closeModal);
    $('apptModal').addEventListener('click', (e) => { if (e.target.id === 'apptModal') closeModal(); });

    $('confirmYes').addEventListener('click', async () => {
      const fn = S.confirmAction;
      S.confirmAction = null;
      $('confirmModal').hidden = true;
      if (typeof fn === 'function') await fn();
    });
    $('confirmNo').addEventListener('click', () => { S.confirmAction = null; $('confirmModal').hidden = true; });
    $('confirmModal').addEventListener('click', (e) => {
      if (e.target.id === 'confirmModal') { S.confirmAction = null; $('confirmModal').hidden = true; }
    });

    $('searchInput').addEventListener('input', (e) => { S.filters.search = e.target.value.trim().toLowerCase(); renderList(); });
    $('priorityFilter').addEventListener('change', (e) => { S.filters.priority = e.target.value; renderList(); });
    $('categoryFilter').addEventListener('change', (e) => { S.filters.category = e.target.value; renderList(); });
    $('sortSelect').addEventListener('change', (e) => { S.filters.sort = e.target.value; renderList(); });
    document.querySelectorAll('#statusChips .chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        S.filters.status = chip.dataset.status;
        document.querySelectorAll('#statusChips .chip').forEach((c) => c.classList.toggle('active', c === chip));
        renderList();
      });
    });

    $('list').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-act]');
      if (!btn || !S.user) return;
      const card = btn.closest('.appt');
      const t = S.tasks.find((x) => x.id === card.dataset.id);
      if (!t) return;
      const act = btn.dataset.act;
      if (act === 'toggle') toggleComplete(t, card);
      else if (act === 'edit') openModal(t);
      else if (act === 'delete') askDelete(t);
    });

    $('exportBtn').addEventListener('click', exportTasks);
    $('importInput').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) importFile(file);
      e.target.value = '';
    });

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!$('apptModal').hidden) closeModal();
      if (!$('confirmModal').hidden) { S.confirmAction = null; $('confirmModal').hidden = true; }
      $('notifDropdown').hidden = true;
    });
  }

  /* ================= بدء التشغيل ================= */
  function init() {
    let savedTheme = 'dark';
    let savedSound = true;
    try {
      savedTheme = localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
      savedSound = JSON.parse(localStorage.getItem(SOUND_KEY) || 'true') !== false;
    } catch (e) { /* تجاهل */ }
    applyTheme(savedTheme);
    S.soundOn = savedSound;
    updateSoundBtn();
    updateIOSBanner();
    bindEvents();
    switchPanel('login');
  }

  init();
})();
