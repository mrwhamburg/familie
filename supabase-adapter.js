/* Familien-App · Verbindung zu Supabase
   Stellt der App dieselben Bausteine bereit wie vorher (Datenbank, Speicher, Downloads),
   nur jetzt mit eurer eigenen Supabase-Datenbank: Echtzeit, Login, privater Foto-Speicher. */
(function () {
  const C = window.FAMILIE_CONFIG || {};
  if (!C.supabaseUrl || !C.supabaseAnonKey || !window.supabase || /DEIN-/.test(C.supabaseUrl + C.supabaseAnonKey)) {
    window.FAMILIE_SETUP_MISSING = true;
    return;
  }
  const RECOVERY = /type=recovery/.test(location.hash) || /type=recovery/.test(location.search);
  const sb = window.supabase.createClient(C.supabaseUrl, C.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true } });
  window.__sb = sb;
  window.FAMILIE_OWN = true;

  // ---------- Login ----------
  let loggedIn;
  const loginReady = new Promise((r) => (loggedIn = r));
  function showLogin(msg) {
    let el = document.getElementById('login');
    if (!el) {
      el = document.createElement('div');
      el.id = 'login';
      el.innerHTML = `<form class="card" style="max-width:420px;margin:40px auto;padding:22px">
        <h2 style="margin:0 0 6px">Anmelden</h2><p class="mut" style="margin:0 0 10px">Mit dem Familien-Login. Danach wählt jeder sein Profil.</p>
        <label for="lg-mail">E-Mail</label><input id="lg-mail" type="email" autocomplete="username" required>
        <label for="lg-pw">Passwort</label><input id="lg-pw" type="password" autocomplete="current-password" required>
        <p id="lg-err" class="note" style="color:#e2453c"></p>
        <div class="acts"><button class="btn co" id="lg-in">Anmelden</button><button type="button" class="btn" id="lg-new">Zugang einrichten</button></div>
        <p style="margin:10px 0 0"><a href="#" id="lg-forgot" style="font-size:14px">Passwort vergessen?</a></p>
        <p class="mut" style="font-size:13px;margin:10px 0 0">Erstes Mal? E-Mail und ein selbst ausgedachtes Passwort (mind. 8 Zeichen) eintragen und „Zugang einrichten“ tippen.</p></form>`;
      document.getElementById('app').replaceChildren(el);
      el.querySelector('form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const b = el.querySelector('#lg-in');
        b.disabled = true; b.textContent = 'Anmelden …';
        const { error } = await sb.auth.signInWithPassword({ email: el.querySelector('#lg-mail').value.trim(), password: el.querySelector('#lg-pw').value });
        b.disabled = false; b.textContent = 'Anmelden';
        if (error) { el.querySelector('#lg-err').textContent = 'Anmeldung fehlgeschlagen: E-Mail oder Passwort stimmt nicht.'; return; }
        el.remove(); document.getElementById('app').innerHTML = '<div class="card empty" style="margin-top:30px">Daten werden geladen …</div>';
        start();
      });
      el.querySelector('#lg-new').addEventListener('click', async () => {
        const err = el.querySelector('#lg-err'), mail = el.querySelector('#lg-mail').value.trim(), pw = el.querySelector('#lg-pw').value;
        if (!mail || pw.length < 8) { err.textContent = 'Bitte E-Mail und ein Passwort mit mindestens 8 Zeichen eintragen.'; return; }
        const nb = el.querySelector('#lg-new'); nb.disabled = true;
        const { data, error } = await sb.auth.signUp({ email: mail, password: pw, options: { emailRedirectTo: location.origin + location.pathname } });
        nb.disabled = false;
        if (error) { err.textContent = /registered|exists/i.test(error.message) ? 'Diese E-Mail hat schon einen Zugang. Bitte einfach anmelden.' : 'Zugang konnte nicht eingerichtet werden: ' + error.message; return; }
        if (data.session) { el.remove(); start(); return; }
        err.style.color = '#1a9e5c'; err.textContent = 'Zugang angelegt ✅ Bestätige den Link in deiner E-Mail (oder gib kurz Bescheid) und melde dich dann an.';
      });
    }
    if (!el.dataset.fg) {
      el.dataset.fg = 1;
      el.querySelector('#lg-forgot').addEventListener('click', async (e) => {
        e.preventDefault();
        const err = el.querySelector('#lg-err'), mail = el.querySelector('#lg-mail').value.trim();
        if (!mail) { err.style.color = '#e2453c'; err.textContent = 'Bitte zuerst oben deine E-Mail-Adresse eintragen.'; return; }
        const { error } = await sb.auth.resetPasswordForEmail(mail, { redirectTo: location.origin + location.pathname });
        if (error) { err.style.color = '#e2453c'; err.textContent = 'Das hat nicht geklappt: ' + error.message; return; }
        err.style.color = '#1a9e5c'; err.textContent = '📧 Wir haben dir eine E-Mail geschickt. Öffne den Link darin auf diesem Gerät, dann kannst du ein neues Passwort festlegen.';
      });
    }
    if (msg) el.querySelector('#lg-err').textContent = msg;
  }
  function showNewPassword() {
    const el = document.createElement('div');
    el.id = 'login';
    el.innerHTML = `<form class="card" style="max-width:420px;margin:40px auto;padding:22px">
      <h2 style="margin:0 0 6px">Neues Passwort</h2><p class="mut" style="margin:0 0 10px">Denk dir ein neues Passwort aus (mindestens 8 Zeichen).</p>
      <label for="np1">Neues Passwort</label><input id="np1" type="password" autocomplete="new-password" required minlength="8">
      <label for="np2">Nochmal eingeben</label><input id="np2" type="password" autocomplete="new-password" required minlength="8">
      <p id="np-err" class="note" style="color:#e2453c"></p>
      <div class="acts"><button class="btn co">Passwort speichern</button></div></form>`;
    document.getElementById('app').replaceChildren(el);
    el.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const a = el.querySelector('#np1').value, b2 = el.querySelector('#np2').value, err = el.querySelector('#np-err');
      if (a.length < 8) { err.textContent = 'Mindestens 8 Zeichen, bitte.'; return; }
      if (a !== b2) { err.textContent = 'Die beiden Passwörter sind nicht gleich.'; return; }
      const { error } = await sb.auth.updateUser({ password: a });
      if (error) { err.textContent = 'Speichern fehlgeschlagen: ' + error.message; return; }
      history.replaceState(null, '', location.pathname);
      el.remove(); document.getElementById('app').innerHTML = '<div class="card empty" style="margin-top:30px">Passwort gespeichert ✅ Daten werden geladen …</div>';
      start();
    });
  }
  let recShown = false;
  sb.auth.onAuthStateChange((ev) => { if (ev === 'PASSWORD_RECOVERY' && !recShown) { recShown = true; showNewPassword(); } });
  sb.auth.getSession().then(({ data }) => {
    if (RECOVERY) { if (data.session && !recShown) { recShown = true; showNewPassword(); } else if (!data.session) setTimeout(() => { if (!recShown && !started) showLogin('Der Link ist abgelaufen. Bitte nochmal „Passwort vergessen?“ tippen.'); }, 2500); return; }
    if (data.session) start(); else showLogin();
  });
  let started = false;
  function start() { if (started) return; started = true; subscribeRealtime(); loggedIn(); }
  window.familieLogout = async () => { try { await sb.auth.signOut(); } catch (e) {} location.reload(); };

  // ---------- Datenbank ----------
  const cache = new Map(), loading = new Map(), lis = new Map(), queries = new Map();
  const colMap = (c) => { if (!cache.has(c)) cache.set(c, new Map()); return cache.get(c); };
  const emit = (c) => (lis.get(c) || []).forEach((f) => { try { f(); } catch (e) { console.error(e); } });
  const rid = () => { const a = 'abcdefghijklmnopqrstuvwxyz0123456789'; let s = ''; for (const x of crypto.getRandomValues(new Uint8Array(20))) s += a[x % 36]; return s; };
  const toErr = (e) => { const m = (e && e.message) || String(e); return { code: /row-level|permission|jwt|not authorized|401|403/i.test(m) ? 'invalid_argument' : /quota|limit exceeded|too large/i.test(m) ? 'quota_exceeded' : 'unavailable', message: m }; };
  const meta = { fromCache: false, hasPendingWrites: false };

  async function fetchCol(c) {
    const q = queries.get(c);
    let r = sb.from('docs').select('id,data').eq('col', c);
    if (q && q.ob) r = r.order('data->>' + q.ob, { ascending: q.dir !== 'desc' });
    r = r.limit((q && q.lim) || 10000);
    const { data, error } = await r;
    if (error) throw error;
    const m = colMap(c);
    if (!q || !q.lim) m.clear();
    for (const row of data) m.set(row.id, row.data);
  }
  function load(c) { if (!loading.has(c)) loading.set(c, fetchCol(c).catch((e) => { loading.delete(c); throw e; })); return loading.get(c); }
  let refreshing = null;
  async function refreshAll() {
    if (refreshing) return refreshing;
    refreshing = (async () => { for (const c of [...loading.keys()]) { try { await fetchCol(c); emit(c); } catch (e) {} } })();
    try { await refreshing; } finally { refreshing = null; }
  }
  function subscribeRealtime() {
    let down = false;
    sb.channel('familie-docs')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'docs' }, (p) => {
        const row = p.eventType === 'DELETE' ? p.old : p.new;
        if (!row || !row.col) return;
        const m = colMap(row.col);
        if (p.eventType === 'DELETE') m.delete(row.id); else m.set(row.id, row.data);
        emit(row.col);
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') { if (down) refreshAll(); down = false; }
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') down = true;
      });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshAll(); });
    window.addEventListener('online', refreshAll);
  }
  const snapD = (c, id) => { const d = colMap(c).get(id); return { id, exists: d !== undefined, data: () => d, metadata: meta }; };
  function snapQ(c, ob, dir, lim) {
    let arr = [...colMap(c)].map(([id, d]) => ({ id, exists: true, data: () => d, metadata: meta }));
    if (ob) arr.sort((a, b) => { const x = a.data()[ob], y = b.data()[ob]; return (x > y ? 1 : x < y ? -1 : 0) * (dir === 'desc' ? -1 : 1); });
    else arr.sort((a, b) => (a.id < b.id ? -1 : 1));
    if (lim) arr = arr.slice(0, lim);
    return { docs: arr, size: arr.length, empty: !arr.length, docChanges: () => [], metadata: meta };
  }
  function listen(c, f) { if (!lis.has(c)) lis.set(c, new Set()); lis.get(c).add(f); return () => lis.get(c).delete(f); }
  function query(c, ob, dir, lim) {
    return {
      orderBy: (f, d) => query(c, f, d || 'asc', lim),
      limit: (n) => query(c, ob, dir, n),
      where: () => query(c, ob, dir, lim),
      async get() { if (ob || lim) queries.set(c, { ob, dir, lim }); await load(c); return snapQ(c, ob, dir, lim); },
      onSnapshot(next, error) {
        if (ob || lim) queries.set(c, { ob, dir, lim });
        const f = () => next(snapQ(c, ob, dir, lim));
        const off = listen(c, f);
        load(c).then(f, (e) => error && error(toErr(e)));
        return off;
      },
    };
  }
  function docRef(c, id) {
    return {
      id, path: c + '/' + id,
      async get() {
        const m = colMap(c);
        if (!m.has(id)) { const { data, error } = await sb.from('docs').select('data').eq('col', c).eq('id', id).maybeSingle(); if (error) throw toErr(error); if (data) m.set(id, data.data); }
        return snapD(c, id);
      },
      async set(d) {
        const v = JSON.parse(JSON.stringify(d));
        const { error } = await sb.from('docs').upsert({ col: c, id, data: v, updated_at: new Date().toISOString() });
        if (error) throw toErr(error);
        colMap(c).set(id, v); emit(c);
      },
      async update(p) {
        const v = JSON.parse(JSON.stringify(p));
        const { data, error } = await sb.rpc('doc_merge', { p_col: c, p_id: id, p_patch: v });
        if (error) throw toErr(error);
        if (data == null) throw { code: 'invalid_argument', message: 'Eintrag nicht gefunden' };
        colMap(c).set(id, data); emit(c);
      },
      async delete() {
        const { error } = await sb.from('docs').delete().eq('col', c).eq('id', id);
        if (error) throw toErr(error);
        colMap(c).delete(id); emit(c);
      },
      onSnapshot(next, error) { const f = () => next(snapD(c, id)); const off = listen(c, f); load(c).then(f, (e) => error && error(toErr(e))); return off; },
      acquire: async () => ({ acquired: true }),
    };
  }
  const db = {
    collection: (c) => ({ ...query(c), path: c, doc: (id) => docRef(c, id || rid()), add: async (d) => { const r = docRef(c, rid()); await r.set(d); return r; } }),
    doc: (p) => { const [c, id] = p.split('/'); return docRef(c, id); },
  };

  // ---------- Speicher (Fotos, GIFs, Sprachnachrichten) ----------
  const urlCache = new Map();
  const EXT = { 'image/gif': 'gif', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/webm': 'webm', 'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'video/mp4': 'mp4' };
  async function signed(paths) {
    const need = [...new Set(paths)].filter((p) => !(urlCache.get(p)?.exp > Date.now()));
    if (need.length) {
      const { data } = await sb.storage.from('media').createSignedUrls(need, 6 * 3600);
      (data || []).forEach((r) => { if (r.signedUrl) urlCache.set(r.path, { url: r.signedUrl, exp: Date.now() + 5 * 3600e3 }); });
    }
  }
  window.mediaSrc = (p) => urlCache.get(p)?.url || '';
  window.hydrateMedia = async () => {
    const els = [...document.querySelectorAll('[data-media]')].filter((e) => !e.getAttribute('src'));
    if (!els.length) return;
    await signed(els.map((e) => e.dataset.media));
    els.forEach((e) => { const u = urlCache.get(e.dataset.media); if (u) e.src = u.url; });
  };
  const assets = {
    async upload(blob, o = {}) {
      const type = String(o.type || blob.type || 'application/octet-stream').split(';')[0];
      const path = Date.now().toString(36) + '_' + rid().slice(0, 10) + '.' + (EXT[type] || 'bin');
      const { error } = await sb.storage.from('media').upload(path, blob, { contentType: type, upsert: false });
      if (error) throw { code: /size|large/i.test(error.message) ? 'too_large' : 'upstream_error', message: error.message };
      await signed([path]);
      return { id: path, url: window.mediaSrc(path), sizeBytes: blob.size, contentType: type };
    },
    async delete(id) { await sb.storage.from('media').remove([id]); return { deleted: true }; },
    async list() { return { assets: [], usage: {} }; },
  };

  // ---------- Downloads ----------
  const downloads = {
    async save({ filename, data }) {
      const blob = data instanceof Blob ? data : new Blob([data]);
      const u = URL.createObjectURL(blob), a = document.createElement('a');
      a.href = u; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 4000);
      return { status: 'saved' };
    },
  };

  // ---------- Push-Benachrichtigungen ----------
  let swReg = null;
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').then((r) => (swReg = r)).catch(() => {});
  const b64u = (s) => { const p = '='.repeat((4 - (s.length % 4)) % 4), b = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };
  async function subId(endpoint) { const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint)); return [...new Uint8Array(h)].slice(0, 12).map((x) => x.toString(16).padStart(2, '0')).join(''); }
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  window.familiePush = {
    supported: () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && !!C.vapidPublicKey,
    needsHomeScreen: () => /iPhone|iPad|iPod/.test(navigator.userAgent) && !standalone(),
    async status() {
      if (!this.supported()) return 'unsupported';
      if (Notification.permission === 'denied') return 'denied';
      const reg = swReg || (await navigator.serviceWorker.ready);
      return (await reg.pushManager.getSubscription()) && Notification.permission === 'granted' ? 'on' : 'off';
    },
    async enable(member) {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') throw new Error('Benachrichtigungen wurden nicht erlaubt.');
      const reg = swReg || (await navigator.serviceWorker.ready);
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(C.vapidPublicKey) });
      await db.collection('pushsubs').doc(await subId(sub.endpoint)).set({ member, sub: sub.toJSON(), ua: navigator.userAgent.slice(0, 120), at: Date.now() });
    },
    async disable() {
      const reg = swReg || (await navigator.serviceWorker.ready);
      const sub = await reg.pushManager.getSubscription();
      if (sub) { try { await db.collection('pushsubs').doc(await subId(sub.endpoint)).delete(); } catch (e) {} await sub.unsubscribe(); }
    },
    async follow(member) { // Profilwechsel: dieses Gerät bekommt ab jetzt die Nachrichten des neuen Profils
      try { if (!this.supported() || Notification.permission !== 'granted') return; const reg = swReg || (await navigator.serviceWorker.ready); const sub = await reg.pushManager.getSubscription(); if (sub) await db.collection('pushsubs').doc(await subId(sub.endpoint)).set({ member, sub: sub.toJSON(), ua: navigator.userAgent.slice(0, 120), at: Date.now() }); } catch (e) {}
    },
  };
  window.familieIcsUrl = async (who) => {
    const s = await db.doc('config/secret').get(); const key = s.exists ? s.data().icsKey : '';
    if (!key) return '';
    return C.supabaseUrl.replace(/^https:/, 'webcal:') + '/functions/v1/notify?route=ics&key=' + encodeURIComponent(key) + (who ? '&who=' + encodeURIComponent(who) : '');
  };

  // ---------- Für die App: gleiche Schnittstelle wie vorher ----------
  window.claude = {
    use: async (name) => { await loginReady; return name === 'db' ? db : name === 'downloads' ? downloads : name === 'assets' ? assets : null; },
  };
})();
