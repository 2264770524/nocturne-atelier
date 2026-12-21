/* ============================================================
   Nocturne Atelier · 夜祷画室
   本地存储: IndexedDB  ·  远端存档: GitHub Contents API
   ============================================================ */
(function () {
  'use strict';

  /* ---------------- 小工具 ---------------- */
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = (n) => String(n).padStart(2, '0');
  const fmtDate = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const todayStr = () => fmtDate(new Date());
  const TYPES = ['gallery', 'practice', 'reference'];

  /* ---------------- IndexedDB ---------------- */
  const DB_NAME = 'nocturne-atelier';
  const ST_KV = 'kv';
  const ST_BLOB = 'blobs';
  let dbPromise = null;
  const localUrls = new Map();
  const localThumbUrls = new Map();

  function db() {
    if (!dbPromise) {
      dbPromise = new Promise((res, rej) => {
        if (!window.indexedDB) return rej(new Error('no indexedDB'));
        const rq = indexedDB.open(DB_NAME, 1);
        rq.onupgradeneeded = () => {
          const d = rq.result;
          if (!d.objectStoreNames.contains(ST_KV)) d.createObjectStore(ST_KV);
          if (!d.objectStoreNames.contains(ST_BLOB)) d.createObjectStore(ST_BLOB);
        };
        rq.onsuccess = () => res(rq.result);
        rq.onerror = () => rej(rq.error);
      });
    }
    return dbPromise;
  }
  function txGet(store, key) {
    return db().then((d) => new Promise((res, rej) => {
      const t = d.transaction(store, 'readonly');
      const rq = t.objectStore(store).get(key);
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => rej(rq.error);
    }));
  }
  function txPut(store, key, val) {
    return db().then((d) => new Promise((res, rej) => {
      const t = d.transaction(store, 'readwrite');
      t.objectStore(store).put(val, key);
      t.oncomplete = () => res(true);
      t.onerror = () => rej(t.error);
    }));
  }
  function txDel(store, key) {
    return db().then((d) => new Promise((res, rej) => {
      const t = d.transaction(store, 'readwrite');
      t.objectStore(store).delete(key);
      t.oncomplete = () => res(true);
      t.onerror = () => rej(t.error);
    }));
  }
  async function kvGet(key) {
    try { return await txGet(ST_KV, key); }
    catch (e) { try { const v = localStorage.getItem('na:' + key); return v ? JSON.parse(v) : undefined; } catch (e2) { return undefined; } }
  }
  async function kvSet(key, val) {
    try { await txPut(ST_KV, key, val); }
    catch (e) { try { localStorage.setItem('na:' + key, JSON.stringify(val)); } catch (e2) { /* ignore */ } }
  }
  const blobGet = (id) => txGet(ST_BLOB, id).catch(() => null);
  const blobSet = (id, b) => txPut(ST_BLOB, id, b).catch(() => false);
  const blobDel = (id) => txDel(ST_BLOB, id).catch(() => false);

  async function loadLocalBlobs() {
    try {
      const d = await db();
      await new Promise((res) => {
        const t = d.transaction(ST_BLOB, 'readonly');
        const rq = t.objectStore(ST_BLOB).openCursor();
        rq.onsuccess = () => {
          const c = rq.result;
          if (c) {
            if (c.value instanceof Blob) {
            const k = String(c.key);
            if (k.slice(-2) === '_t') localThumbUrls.set(k.slice(0, -2), URL.createObjectURL(c.value));
            else localUrls.set(k, URL.createObjectURL(c.value));
          }
            c.continue();
          } else res();
        };
        rq.onerror = () => res();
      });
    } catch (e) { /* ignore */ }
  }

  /* ---------------- 状态 ---------------- */
  const blankConfig = () => ({ owner: '', repo: '', branch: 'main', token: '' });
  const state = {
    view: 'gallery',
    config: blankConfig(),
    data: { gallery: [], practice: [], reference: [] },
    refTag: '',
    galleryFilter: { q: '', tag: '', year: '' },
    theme: 'gothic',
    lb: null,
  };
  const up = { type: 'gallery', file: null, previewUrl: '', mode: 'new', editId: null };

  function parseTags(s) {
    return String(s || '').split(/[,，、\s]+/).map((x) => x.trim()).filter(Boolean).slice(0, 12);
  }
  const byDateDesc = (a, b) => (b.date || '').localeCompare(a.date || '') || (b.created || 0) - (a.created || 0);
  const imgSrc = (it) => localUrls.get(it.id) || it.file || '';
  const thumbSrc = (it) => localThumbUrls.get(it.id) || localUrls.get(it.id) || it.thumb || it.file || '';

  function persistData() { return kvSet('data', state.data); }

  /* ---------------- 状态提示 ---------------- */
  const syncPill = $('#syncPill');
  function setSync(mode, msg) {
    syncPill.className = 'sync-pill' + (mode === 'ok' ? ' ok' : mode === 'err' ? ' err' : mode === 'busy' ? ' busy' : '');
    syncPill.textContent = mode === 'ok' ? '✦ 已同步' : mode === 'busy' ? '◌ 同步中' : mode === 'err' ? '✕ 同步失败' : '✦ 本地';
    syncPill.title = msg || '';
  }
  let toastTimer = null;
  let undoTimer = null;
  let undoAction = null;
  function showUndo(msg, onUndo, onExpire, ms) {
    const t = $('#toast');
    clearTimeout(toastTimer);
    clearTimeout(undoTimer);
    undoAction = onUndo;
    t.className = 'toast undo';
    t.innerHTML = '<span>' + esc(msg) + '</span><button type="button" class="toast-btn" id="toastUndo">撤销</button>';
    t.hidden = false;
    const btn = $('#toastUndo');
    if (btn) btn.addEventListener('click', () => {
      clearTimeout(undoTimer);
      t.hidden = true;
      const f = undoAction;
      undoAction = null;
      if (f) f();
    });
    undoTimer = setTimeout(() => {
      t.hidden = true;
      undoAction = null;
      if (onExpire) onExpire();
    }, ms || 6000);
  }
  function toast(msg, kind) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast' + (kind ? ' ' + kind : '');
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 3400);
  }

  /* ---------------- 图片压缩 ---------------- */
  async function compressImage(src, maxDim, quality) {
    let bmp;
    try {
      bmp = await createImageBitmap(src);
    } catch (e) {
      bmp = await new Promise((res, rej) => {
        const u = URL.createObjectURL(src);
        const im = new Image();
        im.onload = () => { res(im); URL.revokeObjectURL(u); };
        im.onerror = () => { URL.revokeObjectURL(u); rej(new Error('无法读取这张图片')); };
        im.src = u;
      });
    }
    const w = bmp.width || bmp.naturalWidth;
    const h = bmp.height || bmp.naturalHeight;
    const s = Math.min(1, maxDim / Math.max(w, h));
    const cw = Math.max(1, Math.round(w * s));
    const ch = Math.max(1, Math.round(h * s));
    const c = document.createElement('canvas');
    c.width = cw; c.height = ch;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#f5f1e8';
    ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(bmp, 0, 0, cw, ch);
    if (bmp.close) bmp.close();
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', quality));
    if (!blob) throw new Error('图片压缩失败');
    return { blob, w: cw, h: ch };
  }

  async function makeBlur(src) {
    try {
      let bmp;
      try { bmp = await createImageBitmap(src); }
      catch (e) {
        bmp = await new Promise((res, rej) => {
          const u = URL.createObjectURL(src);
          const im = new Image();
          im.onload = () => { res(im); URL.revokeObjectURL(u); };
          im.onerror = () => { URL.revokeObjectURL(u); rej(new Error('blur')); };
          im.src = u;
        });
      }
      const bw = 16;
      const bh = Math.max(1, Math.round(bw * (bmp.height || bmp.naturalHeight) / (bmp.width || bmp.naturalWidth)));
      const c = document.createElement('canvas');
      c.width = bw; c.height = bh;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#f5f1e8'; ctx.fillRect(0, 0, bw, bh);
      ctx.drawImage(bmp, 0, 0, bw, bh);
      if (bmp.close) bmp.close();
      return c.toDataURL('image/jpeg', 0.5);
    } catch (e) { return ''; }
  }

  /* ---------------- Base64 ---------------- */
  function bytesToB64(u8) {
    let s = '';
    const CH = 0x8000;
    for (let i = 0; i < u8.length; i += CH) s += String.fromCharCode.apply(null, u8.subarray(i, i + CH));
    return btoa(s);
  }
  const blobToB64 = async (blob) => bytesToB64(new Uint8Array(await blob.arrayBuffer()));
  const textToB64 = (t) => bytesToB64(new TextEncoder().encode(t));
  function b64ToText(b) {
    const s = atob(b);
    const u = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return new TextDecoder().decode(u);
  }

  /* ---------------- GitHub ---------------- */
  const ghReady = () => !!(state.config.token && state.config.owner && state.config.repo);

  async function ghFetch(path, opts) {
    opts = opts || {};
    const cfg = state.config;
    const url = path.startsWith('http') ? path : 'https://api.github.com/repos/' + cfg.owner + '/' + cfg.repo + path;
    const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    if (cfg.token) headers.Authorization = 'Bearer ' + cfg.token;
    if (opts.headers) Object.assign(headers, opts.headers);
    const res = await fetch(url, Object.assign({}, opts, { headers }));
    if (res.status === 404) return { ok: false, notFound: true, status: 404 };
    if (!res.ok) {
      let m = '';
      try { const j = await res.json(); m = j.message || ''; } catch (e) { /* ignore */ }
      throw new Error(m || ('GitHub HTTP ' + res.status));
    }
    let json = null;
    try { json = await res.json(); } catch (e) { /* ignore */ }
    return { ok: true, json };
  }

  async function ghGetFile(path) {
    const ref = encodeURIComponent(state.config.branch || 'main');
    const r = await ghFetch('/contents/' + path + '?ref=' + ref);
    if (r.notFound) return null;
    const j = r.json;
    const text = j.encoding === 'base64' ? b64ToText(j.content || '') : (j.content || '');
    return { sha: j.sha, text };
  }
  async function ghGetSha(path) {
    const ref = encodeURIComponent(state.config.branch || 'main');
    const r = await ghFetch('/contents/' + path + '?ref=' + ref);
    return r.notFound ? null : r.json.sha;
  }
  async function ghPutRaw(path, contentB64, message, sha) {
    const body = { message, content: contentB64, branch: state.config.branch || 'main' };
    if (sha) body.sha = sha;
    return ghFetch('/contents/' + path, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  }
  async function ghPutBinary(path, blob, message) {
    const sha = await ghGetSha(path);
    await ghPutRaw(path, await blobToB64(blob), message, sha);
  }
  async function ghDeleteFile(path, message) {
    const sha = await ghGetSha(path);
    if (!sha) return;
    await ghFetch('/contents/' + path, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, sha, branch: state.config.branch || 'main' }),
    });
  }
  async function ghGetJson(type) {
    const f = await ghGetFile('data/' + type + '.json');
    if (!f) return null;
    try {
      const j = JSON.parse(f.text);
      return { items: Array.isArray(j) ? j : (j.items || []), sha: f.sha };
    } catch (e) {
      return { items: [], sha: f.sha };
    }
  }
  async function ghPutJson(type, items, sha) {
    const text = JSON.stringify({ version: 1, updated: new Date().toISOString(), items }, null, 1);
    await ghPutRaw('data/' + type + '.json', textToB64(text), 'Update ' + type + '.json', sha);
  }

  /* ---------------- 合并与同步 ---------------- */
  function mergeRemote(type, remoteItems) {
    const ids = new Set(remoteItems.map((i) => i.id));
    const localOnly = state.data[type].filter((i) => !ids.has(i.id));
    state.data[type] = remoteItems.concat(localOnly).sort(byDateDesc);
  }

  async function loadSameOrigin() {
    if (location.protocol === 'file:') return false;
    let changed = false;
    for (const type of TYPES) {
      try {
        const res = await fetch('data/' + type + '.json', { cache: 'no-store' });
        if (!res.ok) continue;
        const j = await res.json();
        const items = Array.isArray(j) ? j : (j.items || []);
        if (Array.isArray(items) && items.length) { mergeRemote(type, items); changed = true; }
      } catch (e) { /* ignore */ }
    }
    if (changed) { await persistData(); renderAll(); }
    return changed;
  }

  async function pullRemote(silent) {
    if (!ghReady()) return false;
    setSync('busy');
    try {
      for (const type of TYPES) {
        const r = await ghGetJson(type);
        if (r) mergeRemote(type, r.items);
      }
      await persistData();
      renderAll();
      setSync('ok');
      if (!silent) toast('✦ 已从圣契取回最新存档', 'ok');
      return true;
    } catch (e) {
      setSync('err', e.message);
      if (!silent) toast('取回失败：' + e.message, 'err');
      return false;
    }
  }

  async function pushDataFile(type, preferLocal) {
    const remote = await ghGetJson(type);
    const remoteItems = remote ? remote.items : [];
    const ids = new Set(remoteItems.map((i) => i.id));
    const localOnly = state.data[type].filter((i) => !ids.has(i.id));
    let merged = remoteItems;
    if (preferLocal) {
      const localById = new Map(state.data[type].map((i) => [i.id, i]));
      merged = remoteItems.map((r) => localById.get(r.id) || r);
    }
    merged = merged.concat(localOnly).sort(byDateDesc);
    await ghPutJson(type, merged, remote ? remote.sha : null);
    state.data[type] = merged;
    await persistData();
  }

  async function pushItem(type, item, files) {
    if (!ghReady()) return false;
    setSync('busy');
    try {
      for (const f of files) await ghPutBinary(f.path, f.blob, 'Add ' + type + ' ' + item.id);
      await pushDataFile(type);
      setSync('ok');
      return true;
    } catch (e) {
      console.error(e);
      setSync('err', e.message);
      toast('未能送达 GitHub：' + e.message, 'err');
      return false;
    }
  }

  async function flushPending() {
    if (!ghReady()) return;
    for (const type of TYPES) {
      let remote;
      try { remote = await ghGetJson(type); } catch (e) { continue; }
      const rid = new Set((remote ? remote.items : []).map((i) => i.id));
      const localOnly = state.data[type].filter((i) => !rid.has(i.id));
      if (!localOnly.length) continue;
      for (const it of localOnly) {
        const blob = await blobGet(it.id);
        if (!blob) continue;
        try {
          const t = await compressImage(blob, 640, 0.76);
          await ghPutBinary(it.file, blob, 'Add ' + type + ' ' + it.id);
          await ghPutBinary(it.thumb, t.blob, 'Add thumb ' + it.id);
        } catch (e) { console.warn('flush', it.id, e); }
      }
      try { await pushDataFile(type); } catch (e) { console.warn('flush data', type, e); }
    }
  }

  /* ---------------- 主题 ---------------- */
  const THEMES = {
    gothic: {
      name: '夜祷画室 · 哥特',
      fonts: '',
      heroImg: 'assets/img/hero-madonna.jpg',
      heroAlt: 'Bartolomé Esteban Murillo, Immaculate Conception, c. 1670',
      eyebrow: 'SANCTA MARIA · ORA PRO NOBIS',
      title: 'Nocturne Atelier',
      latin: 'Ars longa, vita brevis',
      sub: '每一幅画，都是一句未曾说出口的祷词',
      plaque: '圣像 · 《无玷圣母》Bartolomé Esteban Murillo · c. 1670 · 公有领域',
    },
    clover: {
      name: '四叶草 · 青春',
      fonts: 'https://fonts.googleapis.com/css2?family=Quicksand:wght@500;700&family=ZCOOL+KuaiLe&display=swap',
      heroImg: 'assets/img/hero-clover.svg',
      heroAlt: '四叶草 · 晴天草地',
      eyebrow: 'FOUR LEAF CLOVER · 青春手帖',
      title: 'Clover Days',
      latin: 'Carpe diem',
      sub: '把每一个晴天，都夹进画本里',
      plaque: '四叶草 · 幸运、夏天与一点小小的心动 · 晴天草地',
    },
    candy: {
      name: '糖果洛丽塔 · 缤纷',
      fonts: 'https://fonts.googleapis.com/css2?family=Pacifico&family=ZCOOL+KuaiLe&display=swap',
      heroImg: 'assets/img/hero-candy.svg',
      heroAlt: '糖果与蝴蝶结',
      eyebrow: 'SWEET LOLITA · 糖果衣橱',
      title: 'Candy Ribbon',
      latin: 'Dulcis vita',
      sub: '把今天过成一颗草莓夹心糖',
      plaque: '糖果 · 丝带、草莓与蕾丝花边 · 今日份的甜',
    },
    y2k: {
      name: '千禧网络 · Y2K',
      fonts: 'https://fonts.googleapis.com/css2?family=Press+Start+2P&family=ZCOOL+QingKe+HuangYou&display=swap',
      heroImg: 'assets/img/hero-y2k.svg',
      heroAlt: 'Y2K · 铬星与网格',
      eyebrow: '★ WELCOME 2 MY HOMEPAGE ★',
      title: 'Nocturne 2000',
      latin: 'Best viewed in 800×600',
      sub: '~~ 我的练画小站 ~~ 永久免费 ~~ 正在建设中 ~~',
      plaque: 'Made with Notepad · © 2000 · 最佳浏览分辨率 800×600',
    },
  };
  const MAT_TINTS = {
    gothic: [['#1b1430', '#0b0912'], ['#2c1018', '#12070b'], ['#0f1b30', '#080d16'], ['#122018', '#070c09']],
    clover: [['#f4fbe9', '#dff2d2'], ['#fff9dd', '#f3eec2'], ['#e9f7ff', '#d5eefa']],
    candy: [['#ffe8f5', '#ffc9e4'], ['#f1e4ff', '#dcc7ff'], ['#e2fbf5', '#bfefe6'], ['#fff6c9', '#ffebb0']],
    y2k: [['#0b1a2e', '#040a14'], ['#170a2e', '#08040f'], ['#0a1e1a', '#04100d']],
  };
  const currentTheme = () => state.theme || 'gothic';

  function applyTheme(name, silent) {
    if (!THEMES[name]) name = 'gothic';
    state.theme = name;
    document.documentElement.dataset.theme = name;
    try { localStorage.setItem('na-theme', name); } catch (e) { /* ignore */ }
    const t = THEMES[name];
    let fl = document.getElementById('themeFonts');
    if (t.fonts) {
      if (!fl) {
        fl = document.createElement('link');
        fl.id = 'themeFonts'; fl.rel = 'stylesheet';
        document.head.appendChild(fl);
      }
      if (fl.href !== t.fonts) fl.href = t.fonts;
    } else if (fl) { fl.remove(); }
    const img = document.querySelector('.hero-icon .hero-painting');
    if (img) {
      if (img.getAttribute('src') !== t.heroImg) img.setAttribute('src', t.heroImg);
      img.alt = t.heroAlt;
    }
    const setText = (sel, txt) => { const el = document.querySelector(sel); if (el && el.textContent !== txt) el.textContent = txt; };
    setText('.hero-eyebrow', t.eyebrow);
    setText('.hero-latin', t.latin);
    setText('.hero-sub', t.sub);
    setText('.hero-plaque span', t.plaque);
    const ht = $('#heroTitle');
    if (ht && ht.textContent !== t.title) ht.textContent = t.title;
    $$('#themeMenu button').forEach((b) => b.classList.toggle('on', b.dataset.theme === name));
    renderAll();
    if (!silent) toast('✦ 已换上「' + t.name + '」');
  }

  /* ---------------- 渲染 ---------------- */
  const RM = window.matchMedia('(prefers-reduced-motion: reduce)');

  function frameHtml(it, cw, ih, idx) {
    const src = imgSrc(it);
    const title = esc(it.title || '无名之画');
    const tags = (it.tags || []).slice(0, 3).map((t) => '<span>' + esc(t) + '</span>').join('');
    const blur = it.blur || '';
    const tints = MAT_TINTS[currentTheme()] || MAT_TINTS.gothic;
    let hh = 0;
    for (let k = 0; k < it.id.length; k++) hh = (hh * 31 + it.id.charCodeAt(k)) >>> 0;
    const tn = tints[hh % tints.length];
    const matStyle = ' style="background-image:' + (blur ? 'url(\'' + blur + '\'),' : '') +
      'linear-gradient(180deg,' + tn[0] + ',' + tn[1] + ')"';
    const delay = Math.min((idx || 0) * 60, 540);
    return '<article class="card card--gallery" data-id="' + esc(it.id) + '" data-type="gallery" style="--cw:' + cw + 'px;--ih:' + ih + 'px;--d:' + delay + 'ms">' +
      '<div class="niche" aria-hidden="true"></div>' +
      '<div class="frame">' +
      '<div class="mat"' + matStyle + '><img loading="lazy" decoding="async" src="' + esc(thumbSrc(it)) + '" alt="' + title + '" onload="this.classList.add(&quot;loaded&quot;)"></div>' +
      '<span class="frame-crest" aria-hidden="true"><svg viewBox="0 0 100 100"><use href="#rose"/></svg></span>' +
      '</div>' +
      '<div class="plaque">' +
      '<svg class="plaque-rose l" viewBox="0 0 100 100" aria-hidden="true"><use href="#rose"/></svg>' +
      '<div class="plaque-title">' + title + '</div>' +
      '<div class="plaque-meta"><span class="dia">◆</span>' + esc(it.date || '') +
      (tags ? '<span class="plaque-tags">' + tags + '</span>' : '') +
      '</div>' +
      '<svg class="plaque-rose r" viewBox="0 0 100 100" aria-hidden="true"><use href="#rose"/></svg>' +
      '</div>' +
      '</article>';
  }

  function cardHtml(it, type) {
    if (type === 'gallery') return frameHtml(it, 260, 180, 0);
    const src = imgSrc(it);
    const tags = (it.tags || []).slice(0, 4).map((t) => '<span>' + esc(t) + '</span>').join('');
    const title = esc(it.title || (type === 'reference' ? '未命名参考' : '无名之画'));
    const meta = it.date ? esc(it.date) : '';
    return '<article class="card" data-id="' + esc(it.id) + '" data-type="' + type + '">' +
      '<div class="card-img"><img loading="lazy" src="' + esc(thumbSrc(it)) + '" alt="' + title + '"></div>' +
      '<div class="card-body">' +
      '<span class="card-orn">✦</span>' +
      '<div class="card-title">' + title + '</div>' +
      '<div class="card-meta"><span class="dia">◆</span>' + meta + '</div>' +
      (tags ? '<div class="card-tags">' + tags + '</div>' : '') +
      '</div></article>';
  }

  /* 井格挂画：按宽高比分行，每行等高，不裁画 */
  function galleryMatched() {
    const f = state.galleryFilter;
    const q = (f.q || '').toLowerCase();
    return state.data.gallery.slice().sort(byDateDesc).filter((it) => {
      if (f.tag && (it.tags || []).indexOf(f.tag) < 0) return false;
      if (f.year && (it.date || '').slice(0, 4) !== f.year) return false;
      if (q) {
        const hay = [it.title || '', (it.tags || []).join(' '), it.note || '', it.date || ''].join(' ').toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }

  function renderGalleryFilter() {
    const bar = $('#galleryFilter');
    if (!bar) return;
    const all = state.data.gallery;
    const f = state.galleryFilter;
    bar.hidden = all.length === 0;
    const tags = {};
    for (const it of all) for (const t of (it.tags || [])) tags[t] = (tags[t] || 0) + 1;
    const years = {};
    for (const it of all) { const y = (it.date || '').slice(0, 4); if (y) years[y] = (years[y] || 0) + 1; }
    if (f.tag && !tags[f.tag]) f.tag = '';
    if (f.year && !years[f.year]) f.year = '';
    const tagList = Object.entries(tags).sort((a, b) => b[1] - a[1]);
    $('#galleryTagChips').innerHTML = tagList.length
      ? '<button type="button" data-gall="1" class="' + (!f.tag ? 'on' : '') + '">全部</button>' +
        tagList.map(([t, n]) => '<button type="button" data-gtag="' + esc(t) + '" class="' + (f.tag === t ? 'on' : '') + '">' + esc(t) + ' <small>' + n + '</small></button>').join('')
      : '';
    $('#galleryYearChips').innerHTML = Object.keys(years).sort((a, b) => b.localeCompare(a))
      .map((y) => '<button type="button" data-gyear="' + y + '" class="' + (f.year === y ? 'on' : '') + '">' + y + ' <small>' + years[y] + '</small></button>').join('');
    $('#galleryClear').hidden = !(f.q || f.tag || f.year);
    const qEl = $('#galleryQuery');
    if (qEl && qEl.value !== f.q) qEl.value = f.q;
  }

  function layoutGallery() {
    const grid = $('#galleryGrid');
    if (!grid) return;
    if (!grid.clientWidth && state.view !== 'gallery') return;
    const all = state.data.gallery;
    const list = galleryMatched();
    const wall = $('.wall');
    $('#galleryEmpty').hidden = all.length > 0;
    $('#galleryNoMatch').hidden = !(all.length > 0 && list.length === 0);
    if (wall) wall.hidden = list.length === 0;
    const cnt = $('#galleryCount');
    if (cnt) cnt.textContent = all.length ? (list.length === all.length ? '共 ' + all.length + ' 幅' : '筛出 ' + list.length + ' / ' + all.length + ' 幅') : '';
    const f = state.galleryFilter;
    grid.classList.toggle('no-anim', !!(f.q || f.tag || f.year));
    if (!list.length) { grid.innerHTML = ''; return; }

    const mob = window.matchMedia('(max-width:760px)').matches;
    const gap = mob ? 12 : 22;
    const frameExtra = mob ? 52 : 76;
    const targetH = mob ? 185 : 224;
    const containerW = grid.clientWidth || (window.innerWidth - 60);
    const items = list.map((it) => ({
      it,
      ratio: (it.w && it.h) ? Math.max(0.25, Math.min(4, it.w / it.h)) : 1,
    }));

    const rows = [];
    let cur = [], sum = 0;
    for (const o of items) {
      cur.push(o); sum += o.ratio;
      const rowW = sum * targetH + (cur.length - 1) * gap + cur.length * frameExtra;
      if (rowW >= containerW && cur.length > 1) { rows.push(cur); cur = []; sum = 0; }
    }
    if (cur.length) rows.push(cur);

    let html = '';
    let idx = 0;
    rows.forEach((row, ri) => {
      const n = row.length;
      const rsum = row.reduce((a, o) => a + o.ratio, 0);
      const avail = containerW - (n - 1) * gap - n * frameExtra;
      let ih = avail / rsum;
      if (n === 1) ih = Math.min(ih, targetH * 1.25);
      if (ri === rows.length - 1) ih = Math.min(ih, targetH * 1.3);
      // 关键：不能为了最小高度把行撑宽，否则会超出墙面并造成横向滚动
      ih = Math.max(40, Math.min(ih, targetH * 1.9));
      ih = Math.floor(ih);
      html += '<div class="g-row">' + row.map((o) => {
        const cw = Math.floor(o.ratio * ih) + frameExtra;
        return frameHtml(o.it, cw, ih, idx++);
      }).join('') + '</div>';
    });
    grid.innerHTML = html;
    observeCards();
  }

  function renderGallery() {
    renderGalleryFilter();
    layoutGallery();
  }

  function renderPractice() {
    const list = state.data.practice.slice().sort(byDateDesc);
    $('#practiceList').innerHTML = list.map((it) => {
      const src = imgSrc(it);
      const tags = (it.tags || []).map((t) => '<span>#' + esc(t) + '</span>').join('');
      return '<div class="tl-item" data-id="' + esc(it.id) + '" data-type="practice">' +
        '<img class="tl-thumb" loading="lazy" src="' + esc(thumbSrc(it)) + '" alt="">' +
        '<div class="tl-body">' +
        '<div class="tl-top"><span class="tl-date">' + esc(it.date || '') + '</span><span class="tl-title">' + esc(it.title || it.type || '练习') + '</span></div>' +
        '<div class="tl-meta">' +
        (it.duration ? '<span><b>' + esc(it.duration) + '</b> 分钟</span>' : '') +
        (it.type ? '<span>' + esc(it.type) + '</span>' : '') + tags +
        '</div>' +
        (it.note ? '<div class="tl-note">' + esc(it.note) + '</div>' : '') +
        '</div></div>';
    }).join('');
    $('#practiceEmpty').hidden = list.length > 0;
  }

  function renderReference() {
    const list = state.data.reference
      .filter((i) => !state.refTag || (i.tags || []).indexOf(state.refTag) >= 0)
      .slice().sort(byDateDesc);
    $('#refGrid').innerHTML = list.map((it) => cardHtml(it, 'reference')).join('');
    $('#refEmpty').hidden = list.length > 0;
    renderRefCloud();
  }

  function renderRefCloud() {
    const counts = {};
    for (const it of state.data.reference) for (const t of (it.tags || [])) counts[t] = (counts[t] || 0) + 1;
    const tags = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 24);
    const el = $('#refTagCloud');
    el.innerHTML = tags.map(([t, n]) =>
      '<button data-tag="' + esc(t) + '" class="' + (state.refTag === t ? 'on' : '') + '">' + esc(t) + ' <small>' + n + '</small></button>'
    ).join('');
    el.hidden = tags.length === 0;
  }

  function calcStats() {
    const works = state.data.gallery.length;
    const practice = state.data.practice.length;
    const mins = state.data.practice.reduce((a, i) => a + (Number(i.duration) || 0), 0);
    const dates = {};
    for (const it of state.data.gallery.concat(state.data.practice)) if (it.date) dates[it.date] = 1;
    return {
      works, practice, mins, hours: mins / 60, refs: state.data.reference.length,
      streak: computeStreak(dates), longest: longestStreak(dates), dates,
    };
  }
  function computeStreak(dateSet) {
    const d = new Date(); d.setHours(0, 0, 0, 0);
    if (!dateSet[fmtDate(d)]) d.setDate(d.getDate() - 1);
    let n = 0;
    while (dateSet[fmtDate(d)]) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }
  function longestStreak(dateSet) {
    const arr = Object.keys(dateSet).sort();
    let best = 0, cur = 0, prev = null;
    for (const s of arr) {
      if (prev) {
        const gap = Math.round((new Date(s + 'T00:00:00') - new Date(prev + 'T00:00:00')) / 86400000);
        cur = gap === 1 ? cur + 1 : 1;
      } else cur = 1;
      if (cur > best) best = cur;
      prev = s;
    }
    return best;
  }

  const BADGES = [
    { icon: '✦', name: '初笔', desc: '入藏第 1 幅画', test: (s) => s.works >= 1 },
    { icon: '☽', name: '入定', desc: '连续修习 3 天', test: (s) => s.longest >= 3 },
    { icon: '✧', name: '七日灯火', desc: '连续修习 7 天', test: (s) => s.longest >= 7 },
    { icon: '❖', name: '十全', desc: '入藏 10 幅画', test: (s) => s.works >= 10 },
    { icon: '♔', name: '五十帧', desc: '入藏 50 幅画', test: (s) => s.works >= 50 },
    { icon: '⚔', name: '苦修', desc: '累计 10 小时', test: (s) => s.hours >= 10 },
    { icon: '☩', name: '百时之誓', desc: '累计 100 小时', test: (s) => s.hours >= 100 },
    { icon: '❦', name: '缪斯之友', desc: '收藏 10 张参考', test: (s) => s.refs >= 10 },
    { icon: '⚜', name: '百炼', desc: '累计 100 次练习', test: (s) => s.practice >= 100 },
  ];

  function renderStats() {
    const s = calcStats();
    $('#statWorks').textContent = s.works;
    $('#statStreak').textContent = s.streak;
    $('#statHours').textContent = s.hours >= 10 ? Math.round(s.hours) : s.hours.toFixed(1);
    $('#praStreak').textContent = s.streak;
    $('#praCount').textContent = s.practice;
    $('#praHours').textContent = s.hours >= 10 ? Math.round(s.hours) : s.hours.toFixed(1);
    $('#praLongest').textContent = s.longest;
    $('#badges').innerHTML = BADGES.map((b) => {
      const on = b.test(s);
      return '<div class="badge' + (on ? ' on' : '') + '"><span class="b-icon">' + b.icon + '</span>' +
        '<div><div class="b-name">' + b.name + '</div><div class="b-desc">' + b.desc + '</div></div></div>';
    }).join('');
    renderHeatmap();
  }

  function renderHeatmap() {
    const minutes = {};
    for (const it of state.data.practice) if (it.date && it.duration) minutes[it.date] = (minutes[it.date] || 0) + Number(it.duration || 0);
    const works = {};
    for (const it of state.data.gallery) if (it.date) works[it.date] = (works[it.date] || 0) + 1;
    const now = new Date(); now.setHours(0, 0, 0, 0);
    const dow = (now.getDay() + 6) % 7;
    const start = new Date(now);
    start.setDate(now.getDate() - dow - 11 * 7);
    let html = '';
    for (let i = 0; i < 12 * 7; i++) {
      const d = new Date(start); d.setDate(start.getDate() + i);
      const k = fmtDate(d);
      const min = (minutes[k] || 0) + (works[k] || 0) * 20;
      let lv = 0;
      if (min > 0) lv = 1;
      if (min >= 30) lv = 2;
      if (min >= 60) lv = 3;
      if (min >= 120) lv = 4;
      const future = d > now;
      html += '<div class="heat-cell lv' + (future ? 0 : lv) + (future ? ' future' : '') + '" title="' + k + (min ? ' · ' + min + ' 分钟' : '') + '"></div>';
    }
    $('#heatmap').innerHTML = html;
  }

  function renderRefLinks() {
    const q = $('#refQuery').value.trim() || '二次元 人体 姿势';
    const enc = encodeURIComponent(q);
    const srcs = [
      ['Pixiv', 'https://www.pixiv.net/tags/' + enc + '/artworks'],
      ['Danbooru', 'https://danbooru.donmai.us/posts?tags=' + enc],
      ['X 图片', 'https://x.com/search?q=' + enc + '&f=images'],
      ['Pinterest', 'https://www.pinterest.com/search/pins/?q=' + enc],
      ['花瓣', 'https://huaban.com/search?q=' + enc],
      ['ArtStation', 'https://www.artstation.com/search?q=' + enc],
      ['Google 图片', 'https://www.google.com/search?tbm=isch&q=' + enc],
    ];
    $('#refLinks').innerHTML = srcs.map(([n, u]) =>
      '<a class="ref-link" target="_blank" rel="noopener" href="' + u + '">' + n + ' ↗</a>'
    ).join('');
  }

  function renderAll() {
    renderGallery();
    renderPractice();
    renderReference();
    renderStats();
    renderChronicle();
  }

  /* ---------------- 编年史 ---------------- */
  function romanYear(n) {
    const map = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
    let out = '';
    for (const [v, r] of map) { while (n >= v) { out += r; n -= v; } }
    return out;
  }
  function renderChronicle() {
    const sec = $('#chronSec');
    const box = $('#chronicle');
    if (!sec || !box) return;
    const all = [];
    for (const it of state.data.gallery) all.push({ type: 'gallery', it });
    for (const it of state.data.practice) all.push({ type: 'practice', it });
    if (!all.length) { sec.hidden = true; box.innerHTML = ''; return; }
    sec.hidden = false;
    const years = {};
    for (const e of all) {
      const y = (e.it.date || '').slice(0, 4) || '—';
      (years[y] = years[y] || []).push(e);
    }
    const ys = Object.keys(years).sort((a, b) => b.localeCompare(a));
    box.innerHTML = ys.map((y) => {
      const list = years[y].sort((a, b) => (b.it.date || '').localeCompare(a.it.date || ''));
      const items = list.map((e) => {
        const it = e.it;
        const d = (it.date || '').slice(5).replace('-', '·') || '··';
        const label = it.title || (e.type === 'practice' ? (it.type || '练习') : '无名之画');
        return '<button type="button" class="chron-item" data-type="' + e.type + '" data-id="' + esc(it.id) + '">' +
          '<span class="chron-thumb"><img loading="lazy" src="' + esc(thumbSrc(it)) + '" alt=""></span>' +
          '<span class="chron-info"><b>' + esc(d) + '</b><i>' + esc(label) + '</i></span>' +
          '</button>';
      }).join('');
      return '<div class="chron-year"><div class="chron-year-num">' + (isNaN(+y) ? esc(y) : romanYear(+y)) + '<small>' + esc(y) + '</small></div>' +
        '<div class="chron-list">' + items + '</div></div>';
    }).join('');
  }

  /* ---------------- 视图切换 ---------------- */
  function switchView(v) {
    if (['gallery', 'practice', 'reference', 'vault'].indexOf(v) < 0) v = 'gallery';
    const apply = () => {
      state.view = v;
      $$('.view').forEach((s) => { s.hidden = (s.id !== 'view-' + v); });
      $$('#tabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
      $('#fab').hidden = (v === 'vault');
      window.scrollTo(0, 0);
      if (v === 'reference') renderRefLinks();
      if (v === 'gallery') layoutGallery();
    };
    if (document.startViewTransition && !RM.matches) {
      try { document.startViewTransition(apply); return; } catch (e) { /* fallback */ }
    }
    apply();
  }

  /* ---------------- 弹窗 ---------------- */
  function openModal(el) { el.hidden = false; document.body.style.overflow = 'hidden'; }
  function closeUpload() {
    $('#uploadModal').hidden = true;
    if ($('#lightbox').hidden) document.body.style.overflow = '';
    if (up.previewUrl) { URL.revokeObjectURL(up.previewUrl); up.previewUrl = ''; }
    up.file = null;
  }
  function closeLightbox() {
    $('#lightbox').hidden = true;
    if ($('#uploadModal').hidden) document.body.style.overflow = '';
    state.lb = null;
    setLbZoom(1);
    resetDeleteBtn();
  }

  function applyUploadTypeUI(type) {
    const modal = $('#uploadModal');
    const isRef = type === 'reference';
    const row = $('.field-row', modal);
    row.hidden = isRef;
    row.style.gridTemplateColumns = '1fr 1fr';
    $('#durationWrap').hidden = type !== 'practice';
    $('#typeWrap').hidden = type !== 'practice';
    $('#sourceWrap').hidden = !isRef;
    if (type === 'gallery') row.style.gridTemplateColumns = '1fr';
  }

  function openEdit(type, id) {
    if (['gallery', 'practice', 'reference'].indexOf(type) < 0) return;
    const it = (state.data[type] || []).find((i) => i.id === id);
    if (!it) return;
    up.type = type; up.file = null; up.mode = 'edit'; up.editId = id;
    if (up.previewUrl) { URL.revokeObjectURL(up.previewUrl); up.previewUrl = ''; }
    const modal = $('#uploadModal');
    $('#uploadTitle').textContent = '修改' + (type === 'gallery' ? '画作' : type === 'practice' ? '练习' : '参考');
    $('#fTitle').value = it.title || '';
    $('#fTags').value = (it.tags || []).join(', ');
    $('#fNote').value = it.note || '';
    $('#fSource').value = it.source || '';
    $('#fDate').value = it.date || todayStr();
    $('#fDuration').value = it.duration || 30;
    $('#fType').value = it.type || '速写';
    applyUploadTypeUI(type);
    const p = $('#previewImg');
    p.src = thumbSrc(it);
    p.hidden = false;
    $('#dzIdle').hidden = true;
    $('#fileInput').value = '';
    openModal(modal);
  }

  function openUpload(type, prefill) {
    if (['gallery', 'practice', 'reference'].indexOf(type) < 0) type = 'gallery';
    up.type = type;
    up.file = null;
    up.mode = 'new';
    up.editId = null;
    if (up.previewUrl) { URL.revokeObjectURL(up.previewUrl); up.previewUrl = ''; }
    const modal = $('#uploadModal');
    $('#uploadTitle').textContent = type === 'gallery' ? '入藏新作' : type === 'practice' ? '记一笔练习' : '收一张参考';
    $('#fTitle').value = '';
    $('#fTags').value = '';
    $('#fNote').value = '';
    $('#fSource').value = '';
    $('#fDate').value = todayStr();
    $('#fDuration').value = 30;
    $('#fType').value = '速写';
    $('#previewImg').hidden = true;
    $('#previewImg').removeAttribute('src');
    $('#dzIdle').hidden = false;
    $('#fileInput').value = '';

    applyUploadTypeUI(type);

    if (prefill && prefill.file) {
      setUploadFile(prefill.file);
      if (prefill.source) $('#fSource').value = prefill.source;
    }
    openModal(modal);
  }

  function setUploadFile(file) {
    if (!file || !file.type || file.type.indexOf('image/') !== 0) { toast('请选择图片文件', 'err'); return; }
    up.file = file;
    if (up.previewUrl) URL.revokeObjectURL(up.previewUrl);
    up.previewUrl = URL.createObjectURL(file);
    const p = $('#previewImg');
    p.src = up.previewUrl;
    p.hidden = false;
    $('#dzIdle').hidden = true;
  }

  /* ---------------- 灯箱 ---------------- */
  function lbList(type) {
    if (type === 'practice') return state.data.practice.slice().sort(byDateDesc);
    if (type === 'reference') {
      return state.data.reference
        .filter((i) => !state.refTag || (i.tags || []).indexOf(state.refTag) >= 0)
        .slice().sort(byDateDesc);
    }
    return state.data.gallery.slice().sort(byDateDesc);
  }
  function setLbZoom(z) {
    const img = $('#lbImg');
    if (!img) return;
    img.style.setProperty('--zoom', z);
    state.lbZoom = z;
  }

  function openLightbox(type, id) {
    const it = (state.data[type] || []).find((i) => i.id === id);
    if (!it) return;
    state.lb = { type, id };
    const img = $('#lbImg');
    img.classList.remove('on');
    setLbZoom(1);
    img.onload = () => img.classList.add('on');
    img.src = imgSrc(it);
    if (img.complete && img.naturalWidth) img.classList.add('on');
    else if (img.decode) img.decode().then(() => img.classList.add('on')).catch(() => {});
    const list = lbList(type);
    const pos = list.findIndex((i) => i.id === id);
    $('#lbCount').textContent = list.length > 1 ? (pos + 1) + ' / ' + list.length : '';
    $('#lbPrev').hidden = list.length <= 1;
    $('#lbNext').hidden = list.length <= 1;
    $('#lbTitle').textContent = it.title || (type === 'reference' ? '未命名参考' : '无名之画');
    let line = '';
    if (type === 'practice') line = [it.date || '', it.duration ? it.duration + ' 分钟' : '', it.type || ''].filter(Boolean).join(' · ');
    else if (type === 'reference') line = it.source ? '来源：' + it.source : (it.date || '');
    else line = it.date || '';
    $('#lbLine').textContent = line;
    $('#lbLine').hidden = !line;
    $('#lbNote').textContent = it.note || '';
    $('#lbNote').hidden = !it.note;
    $('#lbTags').innerHTML = (it.tags || []).map((t) => '<span>' + esc(t) + '</span>').join('');
    resetDeleteBtn();
    const lb = $('#lightbox');
    lb.classList.remove('fog');
    openModal(lb);
    // 雾门：金雾漫过再显画
    if (!RM.matches) {
      lb.classList.add('fog');
      setTimeout(() => lb.classList.remove('fog'), 1000);
    }
  }

  function lbStep(dir) {
    if (!state.lb) return;
    const list = lbList(state.lb.type);
    if (list.length <= 1) return;
    let i = list.findIndex((x) => x.id === state.lb.id);
    if (i < 0) i = 0;
    i = (i + dir + list.length) % list.length;
    openLightbox(state.lb.type, list[i].id);
  }

  function bindLbGestures() {
    const mask = $('#lightbox');
    const img = $('#lbImg');
    let start = null, pinch = null;
    mask.addEventListener('touchstart', (e) => {
      if (e.touches.length === 1) {
        const t = e.touches[0];
        start = { x: t.clientX, y: t.clientY, t: Date.now() };
      } else if (e.touches.length === 2) {
        pinch = {
          d: Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY),
          s: state.lbZoom || 1,
        };
        start = null;
      }
    }, { passive: true });
    mask.addEventListener('touchmove', (e) => {
      if (e.touches.length === 2 && pinch) {
        const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        const s = Math.max(1, Math.min(3, pinch.s * d / (pinch.d || 1)));
        setLbZoom(s);
        e.preventDefault();
      }
    }, { passive: false });
    mask.addEventListener('touchend', (e) => {
      if (e.touches.length) return;
      const wasPinch = !!pinch;
      pinch = null;
      if (wasPinch) {
        if ((state.lbZoom || 1) < 1.08) setLbZoom(1);
        start = null;
        return;
      }
      if (start) {
        const t = e.changedTouches[0];
        const dx = t.clientX - start.x, dy = t.clientY - start.y;
        if (Date.now() - start.t < 600 && Math.abs(dx) > 60 && Math.abs(dy) < 80) lbStep(dx < 0 ? 1 : -1);
        start = null;
      }
    });
    img.addEventListener('dblclick', () => {
      setLbZoom((state.lbZoom || 1) > 1.05 ? 1 : 2);
    });
  }

  /* ---------------- 上传 ---------------- */
  async function submitEdit() {
    const type = up.type;
    const id = up.editId;
    const arr = state.data[type] || [];
    const it = arr.find((i) => i.id === id);
    if (!it) { closeUpload(); return; }
    const btn = $('#submitUpload');
    btn.disabled = true;
    btn.textContent = '封 存 中 …';
    try {
      it.title = $('#fTitle').value.trim();
      it.tags = parseTags($('#fTags').value);
      it.note = $('#fNote').value.trim();
      it.date = $('#fDate').value || it.date || todayStr();
      if (type === 'practice') {
        it.duration = Math.max(1, Math.min(1440, parseInt($('#fDuration').value, 10) || 30));
        it.type = $('#fType').value;
      }
      if (type === 'reference') it.source = $('#fSource').value.trim() || undefined;
      let newFiles = null;
      if (up.file) {
        const full = await compressImage(up.file, type === 'reference' ? 1400 : 1600, 0.86);
        const thumb = await compressImage(up.file, 640, 0.76);
        const blur = await makeBlur(up.file);
        if (localUrls.get(id)) URL.revokeObjectURL(localUrls.get(id));
        if (localThumbUrls.get(id)) URL.revokeObjectURL(localThumbUrls.get(id));
        localUrls.set(id, URL.createObjectURL(full.blob));
        localThumbUrls.set(id, URL.createObjectURL(thumb.blob));
        await blobSet(id, full.blob);
        await blobSet(id + '_t', thumb.blob);
        it.w = full.w; it.h = full.h; it.blur = blur;
        if (!it.file) {
          const prefix = type === 'gallery' ? 'images/gallery' : type === 'practice' ? 'images/practice' : 'images/reference';
          it.file = prefix + '/' + id + '.jpg';
          it.thumb = prefix + '/' + id + '_t.jpg';
        }
        newFiles = [{ path: it.file, blob: full.blob }, { path: it.thumb, blob: thumb.blob }];
      }
      arr.sort(byDateDesc);
      await persistData();
      renderAll();
      closeUpload();
      toast('✦ 已修改', 'ok');
      if (ghReady()) {
        setSync('busy');
        try {
          if (newFiles) for (const f of newFiles) await ghPutBinary(f.path, f.blob, 'Update ' + type + ' ' + id);
          await pushDataFile(type, true);
          setSync('ok');
        } catch (e) {
          console.error(e);
          setSync('err', e.message);
          toast('未能送达 GitHub：' + e.message, 'err');
        }
      }
    } catch (e) {
      console.error(e);
      toast('修改失败：' + e.message, 'err');
    }
    btn.disabled = false;
    btn.textContent = '封 存';
  }

  async function submitUpload() {
    const type = up.type;
    if (up.mode === 'edit') return submitEdit();
    if (!up.file) { toast('先选一张图', 'err'); return; }
    const btn = $('#submitUpload');
    btn.disabled = true;
    btn.textContent = '封 存 中 …';
    try {
      const isRef = type === 'reference';
      const full = await compressImage(up.file, isRef ? 1400 : 1600, 0.86);
      const thumb = await compressImage(up.file, 640, 0.76);
      const blur = await makeBlur(up.file);
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
      const prefix = type === 'gallery' ? 'images/gallery' : type === 'practice' ? 'images/practice' : 'images/reference';
      const item = {
        id,
        created: Date.now(),
        date: $('#fDate').value || todayStr(),
        title: $('#fTitle').value.trim(),
        tags: parseTags($('#fTags').value),
        note: $('#fNote').value.trim(),
        w: full.w, h: full.h, blur,
        file: prefix + '/' + id + '.jpg',
        thumb: prefix + '/' + id + '_t.jpg',
      };
      if (type === 'practice') {
        item.duration = Math.max(1, Math.min(1440, parseInt($('#fDuration').value, 10) || 30));
        item.type = $('#fType').value;
      }
      if (isRef && $('#fSource').value.trim()) item.source = $('#fSource').value.trim();

      localUrls.set(id, URL.createObjectURL(full.blob));
      localThumbUrls.set(id, URL.createObjectURL(thumb.blob));
      await blobSet(id, full.blob);
      await blobSet(id + '_t', thumb.blob);
      state.data[type].unshift(item);
      state.data[type].sort(byDateDesc);
      await persistData();
      renderAll();
      closeUpload();
      toast(isRef ? '✦ 已收入镜中' : '✦ 已封存', 'ok');

      if (ghReady()) {
        await pushItem(type, item, [
          { path: item.file, blob: full.blob },
          { path: item.thumb, blob: thumb.blob },
        ]);
      }
    } catch (e) {
      console.error(e);
      toast('封存失败：' + e.message, 'err');
    }
    btn.disabled = false;
    btn.textContent = '封 存';
  }

  /* ---------------- 删除（二次确认 + 6 秒撤销） ---------------- */
  let delArm = 0;
  let pendingDel = null;
  function resetDeleteBtn() {
    clearTimeout(delArm);
    delArm = 0;
    const b = $('#lbDelete');
    if (b) {
      b.classList.remove('arming');
      b.textContent = state.lb && state.lb.type === 'reference' ? '移出镜中' : '移出收藏';
    }
  }
  function onDeleteClick() {
    if (!state.lb) return;
    const b = $('#lbDelete');
    if (!b.classList.contains('arming')) {
      b.classList.add('arming');
      b.textContent = '再点一次确认';
      clearTimeout(delArm);
      delArm = setTimeout(resetDeleteBtn, 2600);
      return;
    }
    resetDeleteBtn();
    deleteLightboxItem();
  }
  async function finalizeDelete(job) {
    const { type, item } = job;
    const u = localUrls.get(item.id);
    if (u) { URL.revokeObjectURL(u); localUrls.delete(item.id); }
    const t = localThumbUrls.get(item.id);
    if (t) { URL.revokeObjectURL(t); localThumbUrls.delete(item.id); }
    await blobDel(item.id);
    await blobDel(item.id + '_t');
    if (ghReady()) {
      setSync('busy');
      try {
        const r = await ghGetJson(type);
        if (r) await ghPutJson(type, r.items.filter((i) => i.id !== item.id), r.sha);
        await ghDeleteFile(item.file, 'Remove ' + type + ' ' + item.id).catch(() => {});
        await ghDeleteFile(item.thumb, 'Remove thumb ' + item.id).catch(() => {});
        setSync('ok');
      } catch (e) {
        setSync('err', e.message);
        toast('远端移除失败：' + e.message, 'err');
      }
    }
  }
  function deleteLightboxItem() {
    if (!state.lb) return;
    const { type, id } = state.lb;
    const item = state.data[type].find((i) => i.id === id);
    if (!item) return;
    if (pendingDel) { const old = pendingDel; pendingDel = null; finalizeDelete(old); }
    state.data[type] = state.data[type].filter((i) => i.id !== id);
    closeLightbox();
    renderAll();
    const job = { type, item };
    pendingDel = job;
    showUndo('已移出 · 6 秒内可撤销', () => {
      if (pendingDel !== job) return;
      pendingDel = null;
      state.data[type].push(item);
      state.data[type].sort(byDateDesc);
      persistData();
      renderAll();
      toast('✦ 已放回', 'ok');
    }, () => {
      if (pendingDel !== job) return;
      pendingDel = null;
      finalizeDelete(job);
    }, 6000);
  }

  /* ---------------- 参考图链接 ---------------- */
  async function addRefFromUrl() {
    const input = $('#refUrl');
    const url = input.value.trim();
    if (!url) return;
    try {
      const res = await fetch(url, { mode: 'cors' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const blob = await res.blob();
      if (!blob.type || blob.type.indexOf('image/') !== 0) throw new Error('不是图片');
      const ext = (blob.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
      const file = new File([blob], 'ref.' + ext, { type: blob.type });
      input.value = '';
      openUpload('reference', { file, source: url });
    } catch (e) {
      toast('这张图取不回来（该站点可能禁止跨站读取）。长按保存到相册，再点「收一张参考」上传即可。', 'err');
    }
  }

  /* ---------------- GitHub 配置 ---------------- */
  function fillConfigForm() {
    $('#cfgOwner').value = state.config.owner || '';
    $('#cfgRepo').value = state.config.repo || '';
    $('#cfgBranch').value = state.config.branch || 'main';
    $('#cfgToken').value = state.config.token || '';
  }
  function setCfgStatus(msg, kind) {
    const s = $('#cfgStatus');
    s.className = 'cfg-status' + (kind ? ' ' + kind : '');
    s.textContent = msg;
  }
  async function cfgTest(showStatus) {
    if (!ghReady()) {
      if (showStatus) setCfgStatus('请先填写仓库所有者、仓库名和令牌。', 'err');
      return false;
    }
    try {
      const r = await ghFetch('');
      if (!r.ok) throw new Error('仓库不存在或无权访问');
      if (showStatus) setCfgStatus('● 连接成功：' + state.config.owner + '/' + state.config.repo + '（分支 ' + (state.config.branch || 'main') + '）', 'ok');
      return true;
    } catch (e) {
      if (showStatus) setCfgStatus('✕ ' + e.message, 'err');
      setSync('err', e.message);
      return false;
    }
  }

  async function saveConfigFromForm() {
    state.config = {
      owner: $('#cfgOwner').value.trim(),
      repo: $('#cfgRepo').value.trim(),
      branch: $('#cfgBranch').value.trim() || 'main',
      token: $('#cfgToken').value.trim(),
    };
    await kvSet('config', state.config);
    if (!ghReady()) { setCfgStatus('请填写仓库所有者、仓库名和令牌。', 'err'); setSync('local'); return; }
    if (!(await cfgTest(false))) { setCfgStatus('连接失败，请检查仓库名与令牌权限（需要 Contents: Read and write）。', 'err'); return; }
    setCfgStatus('正在取回远端并存档本地未上传的作品…', '');
    const pulled = await pullRemote(true);
    if (pulled) await flushPending();
    renderAll();
    if (pulled) setCfgStatus('● 契约已成：' + state.config.owner + '/' + state.config.repo, 'ok');
    toast('✦ 契约已成', 'ok');
  }

  /* ---------------- 备份 ---------------- */
  function exportBackup() {
    const payload = {
      app: 'nocturne-atelier',
      exportedAt: new Date().toISOString(),
      config: { owner: state.config.owner, repo: state.config.repo, branch: state.config.branch || 'main' },
      data: state.data,
    };
    const blob = new Blob([JSON.stringify(payload, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'nocturne-atelier-' + todayStr() + '.json';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    toast('✦ 已导出备份', 'ok');
  }

  async function importBackup(file) {
    try {
      const text = await file.text();
      const j = JSON.parse(text);
      const data = j.data || j;
      let n = 0;
      for (const type of TYPES) {
        const items = (data[type] || []);
        const ids = new Set(state.data[type].map((i) => i.id));
        for (const it of items) if (it && it.id && !ids.has(it.id)) { state.data[type].push(it); n++; }
        state.data[type].sort(byDateDesc);
      }
      if (j.config && !state.config.owner && j.config.owner) {
        state.config.owner = j.config.owner;
        state.config.repo = j.config.repo || '';
        state.config.branch = j.config.branch || 'main';
        await kvSet('config', state.config);
        fillConfigForm();
      }
      await persistData();
      renderAll();
      toast('✦ 已导入 ' + n + ' 条记录', 'ok');
      if (ghReady() && n) await pullRemote(true);
    } catch (e) {
      toast('导入失败：' + e.message, 'err');
    }
  }

  /* ---------------- 星星 ---------------- */
  function makeStars() {
    const box = $('#stars');
    let html = '';
    for (let i = 0; i < 46; i++) {
      const s = (Math.random() * 2.2 + 1.2).toFixed(2);
      html += '<span style="left:' + (Math.random() * 100).toFixed(2) + 'vw;top:' + (Math.random() * 100).toFixed(2) +
        'vh;animation-delay:' + (Math.random() * 6).toFixed(2) + 's;animation-duration:' + (Math.random() * 5 + 4).toFixed(2) +
        's;width:' + s + 'px;height:' + s + 'px"></span>';
    }
    box.innerHTML = html;
  }

  /* ---------------- 画框 3D 倾斜 ---------------- */
  function bindTilt() {
    let raf = 0;
    let pending = null;
    document.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      const card = e.target.closest && e.target.closest('.card--gallery');
      if (!card) return;
      const frame = card.querySelector('.frame');
      if (!frame) return;
      const r = frame.getBoundingClientRect();
      const clamp = (v) => Math.max(-0.5, Math.min(0.5, v));
      const px = clamp((e.clientX - r.left) / r.width - 0.5);
      const py = clamp((e.clientY - r.top) / r.height - 0.5);
      pending = [frame, px * 12, py * -9];
      if (!raf) {
        raf = requestAnimationFrame(() => {
          raf = 0;
          if (!pending) return;
          pending[0].style.setProperty('--ry', pending[1].toFixed(1) + 'deg');
          pending[0].style.setProperty('--rx', pending[2].toFixed(1) + 'deg');
        });
      }
    });
    document.addEventListener('pointerout', (e) => {
      const card = e.target.closest && e.target.closest('.card--gallery');
      if (!card) return;
      if (card.contains(e.relatedTarget)) return;
      const frame = card.querySelector('.frame');
      if (frame) { frame.style.setProperty('--rx', '0deg'); frame.style.setProperty('--ry', '0deg'); }
    });
  }

  /* ---------------- 浮尘 ---------------- */
  function makeEmbers() {
    const box = $('#embers');
    if (!box) return;
    const count = window.innerWidth <= 760 ? 8 : 18;
    let html = '';
    for (let i = 0; i < count; i++) {
      html += '<span style="left:' + (Math.random() * 100).toFixed(2) + 'vw;' +
        'animation-duration:' + (Math.random() * 16 + 14).toFixed(1) + 's;' +
        'animation-delay:-' + (Math.random() * 24).toFixed(1) + 's;' +
        '--dx:' + (Math.random() * 120 - 60).toFixed(0) + 'px;' +
        'width:' + (Math.random() * 2 + 3).toFixed(1) + 'px;height:' + (Math.random() * 2 + 3).toFixed(1) + 'px"></span>';
    }
    box.innerHTML = html;
  }

  /* ---------------- 点击粒子（金屑 + 花瓣） ---------------- */
  const fx = { cv: null, ctx: null, parts: [], raf: 0, w: 0, h: 0 };
  function initFx() {
    fx.cv = $('#fx');
    if (!fx.cv) return;
    fx.ctx = fx.cv.getContext('2d');
    resizeFx();
    window.addEventListener('resize', resizeFx);
  }
  function resizeFx() {
    if (!fx.cv) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    fx.w = window.innerWidth; fx.h = window.innerHeight;
    fx.cv.width = Math.round(fx.w * dpr);
    fx.cv.height = Math.round(fx.h * dpr);
    fx.cv.style.width = fx.w + 'px';
    fx.cv.style.height = fx.h + 'px';
    fx.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function burst(x, y, n) {
    if (!fx.ctx) return;
    const golds = ['#f3e3b7', '#c9a562', '#e6c98a'];
    for (let i = 0; i < n; i++) {
      const ang = Math.random() * Math.PI * 2;
      const sp = Math.random() * 4 + 1.6;
      const petal = i < 2;
      fx.parts.push({
        x, y,
        vx: Math.cos(ang) * sp,
        vy: Math.sin(ang) * sp - 1.6,
        g: 0.16,
        t0: performance.now(),
        dur: 700 + Math.random() * 500,
        size: petal ? 7 + Math.random() * 4 : 1.6 + Math.random() * 2.4,
        color: petal ? '#b03a4d' : golds[i % 3],
        shape: petal ? 'petal' : 'dot',
        rot: Math.random() * 6.3,
        vr: (Math.random() - 0.5) * 0.2,
      });
    }
    if (!fx.raf) fx.raf = requestAnimationFrame(loopFx);
  }
  function loopFx() {
    const c = fx.ctx;
    c.clearRect(0, 0, fx.w, fx.h);
    const now = performance.now();
    fx.parts = fx.parts.filter((p) => {
      const t = (now - p.t0) / p.dur;
      if (t >= 1) return false;
      p.x += p.vx; p.y += p.vy; p.vy += p.g; p.vx *= 0.985; p.rot += p.vr;
      c.globalAlpha = 1 - t;
      c.fillStyle = p.color;
      if (p.shape === 'petal') {
        c.save(); c.translate(p.x, p.y); c.rotate(p.rot);
        c.beginPath(); c.ellipse(0, 0, p.size * 0.65, p.size * 1.1, 0, 0, Math.PI * 2); c.fill(); c.restore();
      } else {
        c.beginPath(); c.arc(p.x, p.y, p.size, 0, Math.PI * 2); c.fill();
      }
      return true;
    });
    c.globalAlpha = 1;
    if (fx.parts.length) fx.raf = requestAnimationFrame(loopFx);
    else { fx.raf = 0; c.clearRect(0, 0, fx.w, fx.h); }
  }

  /* ---------------- 点击画框：闪金 + 涟漪 + 开灯箱 ---------------- */
  function galleryClick(card, e) {
    if (!$('#lightbox').hidden || !$('#uploadModal').hidden) return;
    const id = card.dataset.id;
    if (RM.matches) { openLightbox('gallery', id); return; }
    if (card.dataset.busy === '1') return;
    card.dataset.busy = '1';
    const r = card.getBoundingClientRect();
    const x = (e && typeof e.clientX === 'number' && e.clientX) ? e.clientX : r.left + r.width / 2;
    const y = (e && typeof e.clientY === 'number' && e.clientY) ? e.clientY : r.top + r.height / 2;
    const n = window.innerWidth <= 760 ? 9 : 16;
    burst(x, y, n);
    card.classList.add('flash');
    setTimeout(() => {
      card.classList.remove('flash');
      card.dataset.busy = '';
      openLightbox('gallery', id);
    }, 230);
  }

  /* ---------------- 落花 ---------------- */
  function makePetals() {
    const box = $('#petals');
    if (!box || RM.matches) return;
    const n = window.innerWidth <= 760 ? 5 : 8;
    let html = '';
    for (let i = 0; i < n; i++) {
      html += '<span class="petal" style="left:' + (Math.random() * 96).toFixed(1) + '%;' +
        '--dur:' + (Math.random() * 10 + 14).toFixed(1) + 's;' +
        '--delay:-' + (Math.random() * 24).toFixed(1) + 's;' +
        '--sway:' + (Math.random() * 70 + 20).toFixed(0) + 'px;' +
        '--sz:' + (Math.random() * 8 + 11).toFixed(0) + 'px">' +
        '<svg viewBox="0 0 100 100"><use href="#petal"/></svg></span>';
    }
    box.innerHTML = html;
  }

  /* ---------------- 开场：标题逐字 + 首次描画 ---------------- */
  function initIntro() {
    const hero = $('.hero');
    if (!hero) return;
    let seen = '1';
    try { seen = sessionStorage.getItem('na-intro') || ''; } catch (e) { /* ignore */ }
    if (seen || RM.matches) hero.classList.add('settled');
    else { try { sessionStorage.setItem('na-intro', '1'); } catch (e) { /* ignore */ } }
    const t = $('#heroTitle');
    if (t && !t.querySelector('.ch')) {
      let html = '';
      let i = 0;
      for (const ch of t.textContent) {
        if (ch === ' ') { html += ' '; continue; }
        html += '<span class="ch" style="--i:' + i + '">' + esc(ch) + '</span>';
        i++;
      }
      t.innerHTML = html;
    }
  }

  const debounce = (fn, ms) => { let t = null; return function () { clearTimeout(t); const a = arguments, c = this; t = setTimeout(() => fn.apply(c, a), ms); }; };

  /* ---------------- 环境音（WebAudio 合成：风 + 烛火细响） ---------------- */
  const amb = { ctx: null, on: false, master: null, crackleTimer: null, startCrackle: null };
  function buildAmbience() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    const ctx = new AC();
    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);

    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.2;
    }
    const noise = ctx.createBufferSource(); noise.buffer = buf; noise.loop = true;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420; lp.Q.value = 0.6;
    const windGain = ctx.createGain(); windGain.gain.value = 0.16;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.08;
    const lfoGain = ctx.createGain(); lfoGain.gain.value = 0.07;
    lfo.connect(lfoGain); lfoGain.connect(windGain.gain);
    noise.connect(lp); lp.connect(windGain); windGain.connect(master);
    noise.start(); lfo.start();

    const crackle = () => {
      if (!amb.on) return;
      const t = ctx.currentTime;
      const src = ctx.createBufferSource(); src.buffer = buf;
      src.playbackRate.value = 1.4 + Math.random();
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass';
      bp.frequency.value = 1400 + Math.random() * 2200; bp.Q.value = 1.6;
      const g = ctx.createGain();
      const dur = 0.02 + Math.random() * 0.05;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.1 + Math.random() * 0.08, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(bp); bp.connect(g); g.connect(master);
      src.start(t, Math.random() * 1.5, dur + 0.06);
      amb.crackleTimer = setTimeout(crackle, 400 + Math.random() * 3200);
    };
    amb.ctx = ctx; amb.master = master; amb.startCrackle = crackle;
    return true;
  }
  function toggleSound() {
    const btn = $('#soundBtn');
    if (!amb.ctx && !buildAmbience()) { toast('此浏览器不支持环境音', 'err'); return; }
    if (amb.ctx.state === 'suspended') amb.ctx.resume();
    amb.on = !amb.on;
    const t = amb.ctx.currentTime;
    amb.master.gain.cancelScheduledValues(t);
    amb.master.gain.setTargetAtTime(amb.on ? 0.5 : 0, t, 0.5);
    btn.classList.toggle('on', amb.on);
    btn.textContent = amb.on ? '♫' : '♪';
    if (amb.on) {
      if (amb.crackleTimer) clearTimeout(amb.crackleTimer);
      amb.crackleTimer = setTimeout(amb.startCrackle, 700);
    } else if (amb.crackleTimer) {
      clearTimeout(amb.crackleTimer);
      amb.crackleTimer = null;
    }
  }

  /* ---------------- 滚动画作逐幅点亮 ---------------- */
  let cardIO = null;
  function observeCards() {
    const cards = $$('.card--gallery');
    if (!cards.length) return;
    if (!('IntersectionObserver' in window)) { cards.forEach((c) => c.classList.add('seen')); return; }
    if (!cardIO) {
      cardIO = new IntersectionObserver((entries) => {
        for (const en of entries) {
          if (en.isIntersecting) { en.target.classList.add('seen'); cardIO.unobserve(en.target); }
        }
      }, { rootMargin: '0px 0px -6% 0px', threshold: 0.1 });
    }
    cards.forEach((c) => { if (!c.classList.contains('seen')) cardIO.observe(c); });
  }

  /* ---------------- 滚动视差 ---------------- */
  let parRaf = 0;
  function initParallax() {
    if (RM.matches) return;
    const root = document.documentElement;
    window.addEventListener('scroll', () => {
      if (parRaf) return;
      parRaf = requestAnimationFrame(() => {
        parRaf = 0;
        const y = Math.min(window.scrollY || 0, 700);
        root.style.setProperty('--sy', y.toFixed(0) + 'px');
      });
    }, { passive: true });
  }

  /* ---------------- 烛光跟随 ---------------- */
  function initTorch() {
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    const root = document.documentElement;
    const set = (x, y) => { root.style.setProperty('--mx', x + 'px'); root.style.setProperty('--my', y + 'px'); };
    set(window.innerWidth * 0.5, window.innerHeight * 0.32);
    root.classList.add('torch-on');
    let raf = 0, tx = 0, ty = 0;
    window.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      tx = e.clientX; ty = e.clientY;
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; set(tx, ty); });
    }, { passive: true });
  }

  /* ---------------- 事件 ---------------- */
  function bind() {
    bindTilt();
    $$('#tabs .tab').forEach((b) => { b.addEventListener('click', () => switchView(b.dataset.view)); });
    $$('[data-open-upload]').forEach((b) => { b.addEventListener('click', () => openUpload(b.dataset.openUpload)); });
    $('#fab').addEventListener('click', () => openUpload(state.view === 'vault' ? 'gallery' : state.view));

    // 卡片 / 时间轴 → 灯箱（画廊画框带点击特效）
    document.addEventListener('click', (e) => {
      const chron = e.target.closest('.chron-item');
      if (chron && chron.dataset.id) { openLightbox(chron.dataset.type, chron.dataset.id); return; }
      const card = e.target.closest('.card');
      if (card && card.dataset.id) {
        if (card.dataset.type === 'gallery') { galleryClick(card, e); return; }
        openLightbox(card.dataset.type, card.dataset.id); return;
      }
      const tl = e.target.closest('.tl-item');
      if (tl && tl.dataset.id) { openLightbox('practice', tl.dataset.id); return; }
      const tagBtn = e.target.closest('#refTagCloud button');
      if (tagBtn) {
        state.refTag = state.refTag === tagBtn.dataset.tag ? '' : tagBtn.dataset.tag;
        renderReference();
      }
    });

    // 画廊筛选
    const gq = $('#galleryQuery');
    if (gq) gq.addEventListener('input', () => { state.galleryFilter.q = gq.value.trim(); renderGallery(); });
    const gbar = $('#galleryFilter');
    if (gbar) gbar.addEventListener('click', (e) => {
      const allBtn = e.target.closest('[data-gall]');
      if (allBtn) { state.galleryFilter = { q: '', tag: '', year: '' }; renderGallery(); return; }
      const tg = e.target.closest('[data-gtag]');
      if (tg) { state.galleryFilter.tag = state.galleryFilter.tag === tg.dataset.gtag ? '' : tg.dataset.gtag; renderGallery(); return; }
      const yr = e.target.closest('[data-gyear]');
      if (yr) { state.galleryFilter.year = state.galleryFilter.year === yr.dataset.gyear ? '' : yr.dataset.gyear; renderGallery(); }
    });
    const gclear = $('#galleryClear');
    if (gclear) gclear.addEventListener('click', () => { state.galleryFilter = { q: '', tag: '', year: '' }; renderGallery(); });

    // 弹窗关闭
    $('#uploadModal').addEventListener('click', (e) => { if (e.target === e.currentTarget) closeUpload(); });
    $('#lightbox').addEventListener('click', (e) => { if (e.target === e.currentTarget) closeLightbox(); });
    $$('[data-close]').forEach((b) => b.addEventListener('click', closeUpload));
    $('[data-close-lb]').addEventListener('click', closeLightbox);
    document.addEventListener('keydown', (e) => {
      if (!$('#lightbox').hidden) {
        if (e.key === 'Escape') { closeLightbox(); return; }
        if (e.key === 'ArrowLeft') { lbStep(-1); return; }
        if (e.key === 'ArrowRight') { lbStep(1); return; }
      }
      if (e.key === 'Escape' && !$('#uploadModal').hidden) closeUpload();
    });

    // 上传区
    const dz = $('#dropzone');
    const fileInput = $('#fileInput');
    dz.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => { if (fileInput.files && fileInput.files[0]) setUploadFile(fileInput.files[0]); });
    dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('over'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('over'));
    dz.addEventListener('drop', (e) => {
      e.preventDefault(); dz.classList.remove('over');
      if (e.dataTransfer.files && e.dataTransfer.files[0]) setUploadFile(e.dataTransfer.files[0]);
    });
    $('#submitUpload').addEventListener('click', submitUpload);
    $('#lbDelete').addEventListener('click', onDeleteClick);
    $('#lbEdit').addEventListener('click', () => { if (state.lb) { const b = state.lb; closeLightbox(); openEdit(b.type, b.id); } });
    $('#soundBtn').addEventListener('click', toggleSound);
    const tbtn = $('#themeBtn'), tmenu = $('#themeMenu');
    if (tbtn && tmenu) {
      tbtn.addEventListener('click', (e) => { e.stopPropagation(); tmenu.hidden = !tmenu.hidden; });
      tmenu.addEventListener('click', (e) => {
        const b = e.target.closest('[data-theme]');
        if (!b) return;
        applyTheme(b.dataset.theme);
        tmenu.hidden = true;
      });
      document.addEventListener('click', (e) => {
        if (!tmenu.hidden && !(e.target.closest && e.target.closest('#themeWrap'))) tmenu.hidden = true;
      });
    }
    $('#lbPrev').addEventListener('click', (e) => { e.stopPropagation(); lbStep(-1); });
    $('#lbNext').addEventListener('click', (e) => { e.stopPropagation(); lbStep(1); });
    bindLbGestures();
    window.addEventListener('resize', debounce(layoutGallery, 160));

    // 参考页
    $('#refQuery').addEventListener('input', renderRefLinks);
    $('#refUrlBtn').addEventListener('click', addRefFromUrl);
    $('#refUrl').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addRefFromUrl(); } });

    // 旧日之画
    $('#recallBtn').addEventListener('click', () => {
      const works = state.data.gallery;
      const refs = state.data.reference;
      const pool = works.length ? works : refs;
      if (!pool.length) { toast('画廊还空着，先入藏一幅吧'); return; }
      const d = todayStr().replace(/-/g, '');
      let h = 0;
      for (let i = 0; i < d.length; i++) h = (h * 31 + d.charCodeAt(i)) >>> 0;
      const it = pool[h % pool.length];
      openLightbox(works.length ? 'gallery' : 'reference', it.id);
      toast(works.length ? '✦ 今日之祷 · 愿笔墨有神' : '✦ 今日的缪斯');
    });

    // 圣器室
    $('#cfgForm').addEventListener('submit', (e) => { e.preventDefault(); saveConfigFromForm(); });
    $('#cfgTest').addEventListener('click', async () => {
      // 用当前表单值即时保存后测试
      state.config = {
        owner: $('#cfgOwner').value.trim(), repo: $('#cfgRepo').value.trim(),
        branch: $('#cfgBranch').value.trim() || 'main', token: $('#cfgToken').value.trim(),
      };
      await kvSet('config', state.config);
      if (await cfgTest(true)) { setSync('ok'); toast('✦ 连接成功', 'ok'); }
    });
    $('#cfgSync').addEventListener('click', async () => {
      if (!ghReady()) { setCfgStatus('先缔结契约。', 'err'); return; }
      const ok = await pullRemote(false);
      if (ok) { setCfgStatus('● 已取回远端最新存档', 'ok'); await flushPending(); renderAll(); }
    });
    $('#cfgClear').addEventListener('click', async () => {
      state.config = blankConfig();
      await kvSet('config', state.config);
      fillConfigForm();
      setCfgStatus('契约已解除。本地画作与练习仍在，可随时重新缔结。', '');
      setSync('local');
      toast('契约已解除');
    });
    $('#exportBtn').addEventListener('click', exportBackup);
    $('#importFile').addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) importBackup(f);
      e.target.value = '';
    });
  }

  /* ---------------- 启动 ---------------- */
  async function init() {
    makeStars();
    makeEmbers();
    makePetals();
    initFx();
    initTorch();
    initParallax();
    const savedCfg = await kvGet('config');
    state.config = Object.assign(blankConfig(), savedCfg || {});
    const saved = await kvGet('data');
    if (saved && typeof saved === 'object') {
      state.data = {
        gallery: Array.isArray(saved.gallery) ? saved.gallery : [],
        practice: Array.isArray(saved.practice) ? saved.practice : [],
        reference: Array.isArray(saved.reference) ? saved.reference : [],
      };
    }
    await loadLocalBlobs();
    fillConfigForm();
    bind();
    renderAll();
    renderRefLinks();
    setSync('local');
    let savedTheme = 'gothic';
    try { savedTheme = localStorage.getItem('na-theme') || 'gothic'; } catch (e) { /* ignore */ }
    applyTheme(savedTheme, true);
    initIntro();

    if (ghReady()) {
      const ok = await pullRemote(true);
      if (!ok) await loadSameOrigin();
    } else {
      await loadSameOrigin();
    }
    if ('serviceWorker' in navigator) {
      try { navigator.serviceWorker.register('./sw.js').catch(() => {}); } catch (e) { /* ignore */ }
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (!amb.ctx) return;
    if (document.hidden && amb.on) { amb.ctx.suspend().catch(() => {}); }
    else if (!document.hidden && amb.on) { amb.ctx.resume().catch(() => {}); }
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
