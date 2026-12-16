/* Good Dose: app (nessuna dipendenza). */
'use strict';

(() => {
  // ---------- costanti ----------
  const KEY = 'good-dose-app-v1';
  const TOPICS = [
    { id: 'tech', name: 'Tech' },
    { id: 'innovazione', name: 'Innovazione' },
    { id: 'politica', name: 'Politica' },
    { id: 'geopolitica', name: 'Geopolitica' },
    { id: 'crescita', name: 'Crescita' },
  ];
  const TOPIC_IDS = TOPICS.map((t) => t.id);
  // canali orizzontali: si scorre di lato per cambiare tema
  const TABS = [{ id: 'all', name: 'Tutti' }, ...TOPICS];
  const TAB_IDS = TABS.map((t) => t.id);
  // gradimenti imparati: logaritmo del fattore, decadimento verso 0 (~30 giorni)
  const PREF_MAX = 1.6;
  const PREF_TAU_MS = 10 * 86400e3;
  const PREF = {
    wow: { ch: 0.7, tp: 0.2 },
    bore: { ch: -0.7, tp: -0.15 },
    watched: { ch: 0.12, tp: 0.03 },
    skipped: { ch: -0.12, tp: -0.03 },
  };
  const SKIP_MS = 2000;
  const SWIPE_DECIDE = 12;
  const SWIPE_MIN = 60;
  const PRELOAD_MS = 350;
  const DOSES = [10, 15, 25];
  const WEIGHTS = [
    { v: 0.5, label: 'Poco' },
    { v: 1, label: 'Normale' },
    { v: 2, label: 'Tanto' },
  ];
  const VID = /^[A-Za-z0-9_-]{11}$/;
  const CHAN = /^UC[A-Za-z0-9_-]{22}$/;
  const COUNT_MS = 3000;
  const API_MS = 4000; // iframe_api non arrivata: iframe semplice
  const PLAY_MS = 3000; // player pronto ma non in PLAYING: pulsante Play
  const STUCK_MS = 8000; // player mai pronto: iframe semplice
  const LONG_MS = 450;
  const DOUBLE_MS = 280;
  // contenitore iOS nativo (WKWebView): audio attivo da subito
  const IN_APP = /GoodDoseApp/.test(navigator.userAgent);
  const WINDOW = 3;
  const MAX_SEEN = 2000;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');

  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const svg = (paths, cls) => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    if (cls) s.setAttribute('class', cls);
    for (const [tag, attrs] of paths) {
      const p = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const k in attrs) p.setAttribute(k, attrs[k]);
      s.append(p);
    }
    return s;
  };
  const ICON = {
    soundOn: [['path', { d: 'M4 9.5h3.5L12 6v12l-4.5-3.5H4z' }], ['path', { d: 'M15.5 9a4.5 4.5 0 010 6M18 6.5a8 8 0 010 11' }]],
    soundOff: [['path', { d: 'M4 9.5h3.5L12 6v12l-4.5-3.5H4z' }], ['path', { d: 'M16 9.5l5 5M21 9.5l-5 5' }]],
    pause: [['path', { d: 'M9 6v12M15 6v12' }]],
    play: [['path', { d: 'M8 5.5l11 6.5-11 6.5z' }]],
    saved: [['path', { d: 'M7 4h10v16l-5-3.6L7 20z', class: 'fill' }]],
  };
  const haptic = (kind) => {
    try {
      const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.gooddose;
      if (h) h.postMessage({ haptic: kind });
      else if (kind !== 'selection' && navigator.vibrate) navigator.vibrate(10);
    } catch {}
  };

  // ---------- date ----------
  const pad = (n) => String(n).padStart(2, '0');
  const dayStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = () => dayStr(new Date());
  const yesterday = () => {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() - 1);
    return dayStr(d);
  };

  // ---------- stato locale ----------
  function defaults() {
    return {
      v: 1,
      seen: [],
      saved: [],
      links: [],
      settings: {
        dose: 15,
        shortsOnly: true,
        topics: Object.fromEntries(TOPIC_IDS.map((t) => [t, true])),
        weights: Object.fromEntries(TOPIC_IDS.map((t) => [t, 1])),
        channelOff: {},
        channelW: {},
      },
      day: { date: '', count: 0, counted: [], colors: [], done: false },
      streak: { n: 0, last: '' },
      pref: { ch: {}, tp: {} },
      wow: [],
      tab: 'all',
    };
  }
  const cleanPrefMap = (m) => {
    const out = {};
    if (m && typeof m === 'object') {
      for (const k in m) {
        const x = m[k];
        if (x && Number.isFinite(x.v) && Number.isFinite(x.t)) out[k] = { v: Math.max(-PREF_MAX, Math.min(PREF_MAX, x.v)), t: x.t };
      }
    }
    return out;
  };
  function load() {
    const d = defaults();
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (!raw || typeof raw !== 'object') return d;
      const s = raw.settings || {};
      return {
        v: 1,
        seen: Array.isArray(raw.seen) ? raw.seen.filter((x) => typeof x === 'string').slice(-MAX_SEEN) : [],
        saved: Array.isArray(raw.saved) ? raw.saved.map(cleanItem).filter(Boolean) : [],
        links: Array.isArray(raw.links) ? raw.links.map(cleanLink).filter(Boolean) : [],
        settings: {
          dose: DOSES.includes(s.dose) ? s.dose : 15,
          shortsOnly: s.shortsOnly !== false,
          topics: { ...d.settings.topics, ...(s.topics || {}) },
          weights: { ...d.settings.weights, ...(s.weights || {}) },
          channelOff: { ...(s.channelOff || {}) },
          channelW: { ...(s.channelW || {}) },
        },
        day: { ...d.day, ...(raw.day || {}) },
        streak: { ...d.streak, ...(raw.streak || {}) },
        pref: { ch: cleanPrefMap(raw.pref && raw.pref.ch), tp: cleanPrefMap(raw.pref && raw.pref.tp) },
        wow: Array.isArray(raw.wow) ? raw.wow.filter((x) => typeof x === 'string').slice(-500) : [],
        tab: TAB_IDS.includes(raw.tab) ? raw.tab : 'all',
      };
    } catch {
      return d;
    }
  }
  let state = load();
  let seenSet = new Set(state.seen);
  let saveTimer = 0;
  function persist() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(KEY, JSON.stringify(state));
      } catch { /* spazio pieno o modalità privata: si continua senza salvare */ }
    }, 150);
  }
  addEventListener('pagehide', () => {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {}
  });

  function rollDay() {
    if (state.day.date !== today()) {
      state.day = { date: today(), count: 0, counted: [], colors: [], done: false };
      persist();
    }
  }
  const streakNow = () => {
    const s = state.streak;
    return s.last === today() || s.last === yesterday() ? s.n : 0;
  };

  // ---------- elementi ----------
  // forma comune: { key, src: yt|ig|tt|web, id, kind, title, channel, channelId, topic, published, url, host, ig, link }
  const topicOf = (t) => (TOPIC_IDS.includes(t) ? t : 'tech');
  function cleanItem(x) {
    if (!x || typeof x !== 'object') return null;
    const src = ['yt', 'ig', 'tt', 'web'].includes(x.src) ? x.src : 'yt';
    const it = {
      key: '', src,
      id: typeof x.id === 'string' ? x.id : '',
      kind: x.kind === 'short' ? 'short' : 'video',
      title: typeof x.title === 'string' ? x.title.slice(0, 300) : '',
      channel: typeof x.channel === 'string' ? x.channel.slice(0, 80) : '',
      channelId: typeof x.channelId === 'string' && CHAN.test(x.channelId) ? x.channelId : '',
      topic: topicOf(x.topic),
      published: typeof x.published === 'string' ? x.published : '',
      link: !!x.link,
    };
    if (src === 'yt' && !VID.test(it.id)) return null;
    if ((src === 'ig' && !/^[A-Za-z0-9_-]{5,40}$/.test(it.id)) || (src === 'tt' && !/^\d{8,25}$/.test(it.id))) return null;
    if (src === 'ig') it.ig = x.ig === 'p' ? 'p' : 'reel';
    if (src === 'web' || x.url) {
      const p = parseLink(String(x.url || ''));
      if (!p) return null;
      it.url = p.url;
      it.host = p.host;
    }
    if (src === 'web' && !it.url) return null;
    it.key = src === 'web' ? `web:${it.url}` : `${src}:${it.id}`;
    return it;
  }
  function cleanLink(x) {
    const p = x && typeof x.url === 'string' ? parseLink(x.url) : null;
    if (!p) return null;
    return { ...p, topic: topicOf(x.topic), added: typeof x.added === 'string' ? x.added : new Date().toISOString() };
  }
  function linkToItem(l) {
    return {
      key: l.key, src: l.src, id: l.id || '', kind: l.kind || 'video', ig: l.ig,
      title: '', channel: 'Il tuo link', channelId: '', topic: l.topic,
      published: l.added, url: l.url, host: l.host, link: true,
    };
  }

  // Riconoscimento dei link incollati: solo https, ID estratti con regex strette.
  function parseLink(raw) {
    let u;
    try { u = new URL(String(raw).trim()); } catch { return null; }
    if (u.protocol !== 'https:' || u.username || u.password || !u.hostname.includes('.')) return null;
    const h = u.hostname.toLowerCase().replace(/^(www|m|mobile)\./, '');
    const base = { url: u.href, host: u.hostname.toLowerCase().replace(/^www\./, '') };
    let m;
    if (h === 'youtu.be') {
      const id = u.pathname.split('/')[1] || '';
      if (VID.test(id)) return { ...base, key: `yt:${id}`, src: 'yt', id, kind: 'video' };
    }
    if (h === 'youtube.com' || h === 'music.youtube.com' || h === 'youtube-nocookie.com') {
      const v = u.searchParams.get('v') || '';
      if (u.pathname === '/watch' && VID.test(v)) return { ...base, key: `yt:${v}`, src: 'yt', id: v, kind: 'video' };
      if ((m = u.pathname.match(/^\/(shorts|live|embed)\/([A-Za-z0-9_-]{11})\/?$/))) {
        return { ...base, key: `yt:${m[2]}`, src: 'yt', id: m[2], kind: m[1] === 'shorts' ? 'short' : 'video' };
      }
    }
    if (h === 'instagram.com' && (m = u.pathname.match(/^\/(?:[A-Za-z0-9._]{1,30}\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]{5,40})\/?$/))) {
      return { ...base, key: `ig:${m[2]}`, src: 'ig', id: m[2], ig: m[1] === 'p' || m[1] === 'tv' ? 'p' : 'reel', kind: 'short' };
    }
    if (h === 'tiktok.com' && (m = u.pathname.match(/^\/(?:@[A-Za-z0-9._-]{1,40}\/video|embed\/v2|embed)\/(\d{8,25})\/?$/))) {
      return { ...base, key: `tt:${m[1]}`, src: 'tt', id: m[1], kind: 'short' };
    }
    return { ...base, key: `web:${u.href}`, src: 'web', kind: 'video' };
  }
  const findUrl = (s) => {
    const m = String(s || '').match(/https:\/\/[^\s<>"'`]+/);
    return m ? m[0].replace(/[).,;:!?\]}»”]+$/, '') : '';
  };

  // ---------- feed ----------
  let feed = { generated: null, items: [] };
  let feedStatus = 'loading'; // loading | ok | empty | offline
  let channels = null;

  let feedCache = null;
  // "calore": visualizzazioni per ora (log), diviso la mediana dello stesso canale,
  // con un po' di peso al rapporto likes/views. Senza views: 1 (neutro).
  function heatOf(views, likes, published, now) {
    const ageH = Math.max(1, (now - (Date.parse(published) || now)) / 3600e3);
    return { h: Math.log10(1 + views / ageH), like: Number.isFinite(likes) && views > 0 ? likes / views : null };
  }
  function feedItems() {
    if (feedCache) return feedCache;
    const now = Date.now();
    const out = [];
    for (const x of feed.items || []) {
      const it = cleanItem({ ...x, src: 'yt' });
      if (!it) continue;
      const views = Number(x.views);
      if (Number.isFinite(views) && views >= 0) Object.assign(it, heatOf(views, Number(x.likes), it.published, now));
      out.push(it);
    }
    const byCh = new Map();
    for (const it of out) if (it.h != null) (byCh.get(it.channelId) || byCh.set(it.channelId, []).get(it.channelId)).push(it.h);
    const median = (a) => {
      const b = [...a].sort((x, y) => x - y);
      const m = b.length >> 1;
      return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2;
    };
    const med = new Map([...byCh].map(([k, v]) => [k, median(v)]));
    for (const it of out) {
      if (it.h == null) { it.heat = 1; continue; }
      let heat = (it.h + 0.15) / ((med.get(it.channelId) || 0) + 0.15);
      if (it.like != null) heat *= 0.85 + Math.min(0.35, it.like * 7);
      it.heat = Math.max(0.25, Math.min(4, heat));
    }
    feedCache = out;
    return out;
  }
  function prefOf(kind, id, now = Date.now()) {
    const x = state.pref[kind][id];
    return x ? x.v * Math.exp(-(now - x.t) / PREF_TAU_MS) : 0;
  }
  function addPref(kind, id, delta) {
    if (!id) return;
    const now = Date.now();
    const v = Math.max(-PREF_MAX, Math.min(PREF_MAX, prefOf(kind, id, now) + delta));
    state.pref[kind][id] = { v: Math.round(v * 1000) / 1000, t: now };
  }
  function learn(it, what) {
    if (!it || it.special || it.link) return;
    addPref('ch', it.channelId, PREF[what].ch);
    addPref('tp', it.topic, PREF[what].tp);
    persist();
  }
  function score(it, now) {
    const s = state.settings;
    const age = Math.max(0, (now - (Date.parse(it.published) || now)) / 3600e3);
    const fresh = Math.pow(0.5, age / 48) + 0.05;
    const tw = s.weights[it.topic] ?? 1;
    const cw = it.channelId ? s.channelW[it.channelId] ?? 1 : 1;
    const learned = Math.exp(prefOf('ch', it.channelId, now) + prefOf('tp', it.topic, now));
    return (it.heat || 1) * fresh * tw * cw * learned;
  }
  // mai più di 2 dello stesso canale di fila, temi alternati quando si può
  function diversify(list) {
    const now = Date.now();
    const pool = list.map((it) => ({ it, s: score(it, now) })).sort((a, b) => b.s - a.s).map((x) => x.it);
    const out = [];
    while (pool.length) {
      const last = out[out.length - 1];
      const prev = out[out.length - 2];
      const lim = Math.min(pool.length, 20);
      const chanOk = (it) => !(last && prev && it.channel && last.channel === it.channel && prev.channel === it.channel);
      let j = -1;
      for (let k = 0; k < lim; k++) if (chanOk(pool[k]) && (!last || pool[k].topic !== last.topic)) { j = k; break; }
      if (j < 0) for (let k = 0; k < lim; k++) if (chanOk(pool[k])) { j = k; break; }
      if (j < 0) j = 0;
      out.push(pool.splice(j, 1)[0]);
    }
    return out;
  }
  function buildList(exclude, tab = curTab) {
    const s = state.settings;
    const on = (t) => tab === 'all' || t === tab;
    const links = state.links.filter((l) => on(l.topic)).map(linkToItem).filter((it) => !exclude.has(it.key));
    const linkKeys = new Set(links.map((l) => l.key));
    let items = feedItems().filter((it) => on(it.topic) && !s.channelOff[it.channelId]);
    if (s.shortsOnly) {
      const shorts = items.filter((i) => i.kind === 'short');
      if (shorts.length) items = shorts; // se il trucco degli Shorts non ha funzionato, meglio i video che niente
    }
    items = items.filter((it) => !exclude.has(it.key) && !linkKeys.has(it.key));
    const unseen = (x) => !seenSet.has(x.key);
    const byDate = (a, b) => (b.published || '').localeCompare(a.published || '');
    return [
      ...links.filter(unseen).sort(byDate),
      ...diversify(items.filter((i) => unseen(i) && i.kind === 'short')),
      ...diversify(items.filter((i) => unseen(i) && i.kind !== 'short')),
      ...diversify(items.filter((i) => !unseen(i) && i.kind === 'short')),
      ...diversify(items.filter((i) => !unseen(i) && i.kind !== 'short')),
      ...links.filter((x) => !unseen(x)).sort(byDate),
    ];
  }
  const special = (kind) => ({ key: `@${kind}`, special: kind });

  // ---------- viewer ----------
  const stage = $('stage');
  let queue = [];
  let shells = [];
  let active = -1;
  let mode = 'feed'; // feed | saved
  let feedMemo = null; // { queue, active } mentre si guardano i salvati
  const mounted = new Set();
  const blocked = new Set(); // video non incorporabili (sessione)
  let audioOn = IN_APP;
  let paused = false;
  let activeMs = 0;
  let counted = false;
  let activeAt = 0; // quando la slide attiva è diventata attiva
  let reacted = false; // Wow/Noia sulla slide attiva: niente segnali automatici
  let watchedSignal = false;
  let goalShown = false;
  let curTab = state.tab;
  const tabMemo = new Map(); // tema -> { queue, active }

  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting && e.intersectionRatio >= 0.7) setActive(e.target._i);
    }
  }, { root: stage, threshold: [0.7] });

  function makeShell(i) {
    const s = el('div', 'slide');
    s._i = i;
    io.observe(s);
    return s;
  }
  function renumber(from = 0) {
    for (let i = from; i < shells.length; i++) shells[i]._i = i;
  }
  function setQueue(list, start = 0) {
    detachPlayer();
    dropNext();
    for (const s of shells) io.unobserve(s);
    mounted.clear();
    queue = list;
    shells = list.map((_, i) => makeShell(i));
    stage.replaceChildren(...shells);
    active = -1;
    const i = Math.max(0, Math.min(start, list.length - 1));
    stage.scrollTop = i * stage.clientHeight;
    setActive(i);
  }
  function insertAt(i, item) {
    queue.splice(i, 0, item);
    const s = makeShell(i);
    if (shells[i]) stage.insertBefore(s, shells[i]);
    else stage.append(s);
    shells.splice(i, 0, s);
    renumber(i);
    if (active >= i) active++;
    refreshMounted();
    schedulePreload();
  }
  function replaceTail(list) {
    // tiene tutto fino alla slide attiva, sostituisce il resto
    for (let i = shells.length - 1; i > active; i--) {
      io.unobserve(shells[i]);
      shells[i].remove();
      mounted.delete(i);
    }
    shells.length = active + 1;
    queue.length = active + 1;
    for (const item of list) {
      queue.push(item);
      const s = makeShell(queue.length - 1);
      shells.push(s);
      stage.append(s);
    }
    refreshMounted();
    schedulePreload();
  }
  function refreshMounted() {
    const lo = active - WINDOW;
    const hi = active + WINDOW;
    for (const i of [...mounted]) {
      if (i < lo || i > hi || !shells[i]) {
        if (shells[i]) shells[i].replaceChildren();
        mounted.delete(i);
      }
    }
    for (let i = Math.max(0, lo); i <= Math.min(queue.length - 1, hi); i++) {
      if (!mounted.has(i) || !shells[i].firstChild || shells[i].firstChild._key !== queue[i].key) {
        shells[i].replaceChildren(renderSlide(queue[i], i === active));
        mounted.add(i);
      }
    }
  }

  // copertine con ripieghi (le miniature grigie 120×90 sono segnaposto)
  const thumb = (id, name) => `https://i.ytimg.com/vi/${id}/${name}.jpg`;
  function setCover(img, it, eager, onOk) {
    const chain = it.kind === 'short' ? ['oar2', 'hq720', 'hqdefault'] : ['hq720', 'hqdefault'];
    let k = 0;
    img.alt = '';
    img.decoding = 'async';
    img.loading = eager ? 'eager' : 'lazy';
    if (eager) img.fetchPriority = 'high';
    const next = () => {
      k++;
      if (k < chain.length) img.src = thumb(it.id, chain[k]);
      else {
        img.onload = img.onerror = null;
        img.classList.add('none');
      }
    };
    img.onerror = next;
    img.onload = () => {
      if (img.naturalWidth <= 120) return next();
      img.onload = img.onerror = null;
      img.classList.add('ok');
      if (onOk) onOk(img.src);
    };
    img.src = thumb(it.id, chain[0]);
  }

  function renderSlide(it, isActive) {
    const c = el('div', 'content');
    c._key = it.key;
    if (it.special) return renderSpecial(it, c);
    c.classList.add(it.src, it.kind === 'short' ? 'is-short' : 'is-video');
    c.style.setProperty('--t', `var(--${it.topic})`);

    if (it.src === 'yt') {
      if (it.kind !== 'short') {
        const bg = el('img', 'bg');
        bg.alt = '';
        bg.decoding = 'async';
        c.append(bg);
        const cover = el('img', 'cover');
        setCover(cover, it, isActive, (src) => { bg.src = src; });
        const frame = el('div', 'frame');
        frame.append(cover, el('div', 'player-host'));
        c.append(frame);
      } else {
        const cover = el('img', 'cover');
        setCover(cover, it, isActive);
        c.append(cover, el('div', 'player-host'));
      }
      const fail = el('div', 'fail');
      const a = el('a', 'pill', 'Apri su YouTube');
      a.href = it.kind === 'short' ? `https://www.youtube.com/shorts/${it.id}` : `https://www.youtube.com/watch?v=${it.id}`;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      fail.append(a);
      c.append(fail);
      if (blocked.has(it.key)) c.classList.add('failed');
    } else {
      const wrap = el('div', 'linkbox');
      const name = it.src === 'ig' ? 'Instagram' : it.src === 'tt' ? 'TikTok' : it.host;
      wrap.append(el('p', 'host', name));
      const a = el('a', 'pill', 'Apri');
      a.href = it.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      wrap.append(a);
      c.append(wrap);
      if (it.src !== 'web') c.append(el('div', 'embed-host'));
    }

    if (it.src === 'yt' || it.src === 'web') {
      const hit = el('div', 'hit');
      bindGestures(hit);
      c.append(hit);
    }

    if (it.src === 'yt') {
      // pulsante Play dell'app: compare solo se l'autoplay è bloccato
      const pb = el('button', 'playbtn');
      pb.type = 'button';
      pb.setAttribute('aria-label', 'Riproduci');
      pb.append(svg(ICON.play));
      pb.addEventListener('click', playFromButton);
      c.append(pb);
    }

    if (it.src === 'yt' && it.kind === 'short') {
      // sugli Shorts canale e titolo li disegna già YouTube: resta solo il puntino del tema
      c.append(el('i', 'dot tag'));
    } else {
      const meta = el('div', 'meta');
      const ch = el('p', 'ch');
      ch.append(el('i', 'dot'), el('span', '', it.channel || ''));
      meta.append(ch);
      if (it.title) meta.append(el('p', 'ti', it.title));
      c.append(meta);
    }
    return c;
  }

  function renderSpecial(it, c) {
    c.classList.add('special', `s-${it.special}`);
    if (it.special === 'goal') {
      c.append(el('canvas', 'confetti'));
      const n = el('p', 'streak', String(Math.max(1, streakNow())));
      n.setAttribute('aria-label', `${streakNow()} giorni di fila`);
      const sub = el('p', 'sub', streakNow() === 1 ? 'giorno' : 'giorni di fila');
      const row = el('div', 'actions');
      const stop = el('button', 'pill ghost', 'Basta così');
      stop.type = 'button';
      stop.addEventListener('click', enough);
      const more = el('button', 'pill', 'Ancora');
      more.type = 'button';
      more.addEventListener('click', () => go(1));
      row.append(stop, more);
      c.append(n, sub, row);
    } else if (it.special === 'end') {
      c.append(el('p', 'big', 'Finito.'), el('p', 'sub', 'A domani.'));
    } else {
      const msg = {
        loading: '',
        empty: 'Il feed si sta preparando.',
        offline: 'Nessuna connessione.',
        none: 'Niente qui, per ora.',
      }[it.special];
      c.append(el('p', 'msg', msg));
      if (it.special !== 'loading') {
        const b = el('button', 'pill', it.special === 'none' ? 'Vai a Tutti' : 'Riprova');
        b.type = 'button';
        b.addEventListener('click', it.special === 'none' ? allTopics : () => loadFeed(true));
        c.append(b);
      }
    }
    return c;
  }

  const cur = () => queue[active];
  const curContent = () => (shells[active] && shells[active].firstChild) || null;

  function setActive(i) {
    if (i === active || i == null || i < 0 || i >= queue.length) return;
    const prev = active >= 0 ? cur() : null;
    // saltata entro 2 s andando avanti: segnale negativo leggero
    if (prev && i > active && !reacted && mode === 'feed' && performance.now() - activeAt < SKIP_MS) learn(prev, 'skipped');
    detachPlayer();
    detachEmbed();
    const wasActive = active;
    active = i;
    paused = false;
    activeMs = 0;
    counted = false;
    reacted = false;
    watchedSignal = false;
    activeAt = performance.now();
    refreshMounted();
    const it = cur();
    const c = curContent();
    if (wasActive >= 0) haptic('selection');
    if (it.special === 'goal') {
      goalShown = true;
      if (c) confetti(c.querySelector('canvas'));
    }
    if (!it.special) {
      if (it.src === 'yt' && !blocked.has(it.key)) attachPlayer();
      if (it.src === 'ig' || it.src === 'tt') attachEmbed();
    }
    schedulePreload();
    syncSide();
    wake();
  }
  function go(d) {
    const t = active + d;
    if (t < 0 || t >= queue.length) return;
    stage.scrollTo({ top: t * stage.clientHeight, behavior: reduced.matches ? 'auto' : 'smooth' });
  }

  // ---------- player YouTube: pool di 2 (attivo + successivo pronto) ----------
  // Tre strade: 1) IFrame Player API (gesti dell'app sopra il video), con il player
  //    della clip successiva già creato, muto e fermo sul primo fotogramma;
  // 2) "iframe semplice" se l'API non arriva (es. scudi di Brave): un solo iframe,
  //    il player di YouTube si tocca direttamente, si scorre dalle fasce sopra e sotto;
  // 3) "Apri su YouTube" solo per gli errori veri 100/101/150.
  let player = null; // player della slide attiva
  let playerKey = '';
  let playerReady = false;
  let slot = null; // slot attivo { p, key, role, ready, host }
  let nextSlot = null; // slot precaricato
  let playTimer = 0;
  let stuckTimer = 0;
  let apiTimer = 0;
  let preloadTimer = 0;
  let ytState = 'idle'; // idle | loading | ready | error (= iframe semplice)

  function loadYT() {
    if (ytState !== 'idle') return;
    ytState = 'loading';
    window.onYouTubeIframeAPIReady = () => {
      if (ytState === 'error') return;
      ytState = 'ready';
      clearTimeout(apiTimer);
      const it = cur();
      if (it && it.src === 'yt' && !player && !blocked.has(it.key)) attachPlayer();
      schedulePreload();
    };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.async = true;
    s.onerror = toSimpleMode;
    document.head.append(s);
    apiTimer = setTimeout(() => {
      if (!(window.YT && window.YT.Player)) toSimpleMode();
    }, API_MS);
  }
  function toSimpleMode() {
    if (ytState === 'ready' || ytState === 'error') return;
    ytState = 'error';
    clearTimeout(apiTimer);
    dropNext();
    const it = cur();
    if (it && it.src === 'yt' && !blocked.has(it.key)) attachPlayer();
  }

  // crea un player in un host; gli eventi vanno allo slot, che può passare da "next" ad "active"
  function makeSlot(host, it, role) {
    const div = document.createElement('div');
    host.replaceChildren(div);
    const sl = { p: null, key: it.key, id: it.id, role, ready: false, host, primed: false };
    sl.p = new window.YT.Player(div, {
      host: 'https://www.youtube-nocookie.com',
      videoId: it.id,
      width: '100%',
      height: '100%',
      playerVars: {
        autoplay: role === 'active' ? 1 : 0,
        mute: role === 'active' && audioOn ? 0 : 1,
        controls: 0, playsinline: 1, rel: 0, modestbranding: 1,
        loop: 1, playlist: it.id, iv_load_policy: 3, fs: 0, disablekb: 1, cc_load_policy: 0,
        origin: location.origin,
      },
      events: {
        onReady: (e) => {
          sl.ready = true;
          if (sl.role === 'active') onActiveReady(sl, e.target);
          else {
            // precarico: muto, parte e si ferma subito sul primo fotogramma
            try { e.target.mute(); e.target.playVideo(); } catch {}
          }
        },
        onStateChange: (e) => {
          if (sl.role === 'next') {
            if (e.data === 1 && !sl.primed) {
              sl.primed = true;
              try { e.target.pauseVideo(); e.target.seekTo(0, true); } catch {}
            }
            return;
          }
          if (slot !== sl) return;
          const cc = curContent();
          if (e.data === 1) {
            clearTimeout(playTimer);
            if (cc) cc.classList.add('playing'), cc.classList.remove('needs-play');
          } else if (e.data === 0) {
            if (!watchedSignal) { watchedSignal = true; if (!reacted) learn(cur(), 'watched'); }
            try { e.target.seekTo(0); e.target.playVideo(); } catch {}
          }
        },
        onError: (e) => {
          const permanent = e.data === 100 || e.data === 101 || e.data === 150;
          if (sl.role === 'next') {
            if (permanent) blocked.add(sl.key);
            if (nextSlot === sl) dropNext();
            return;
          }
          if (slot !== sl) return;
          if (permanent) failActive(sl.key);
          else fallbackToSimple(sl.key);
        },
      },
    });
    return sl;
  }
  function onActiveReady(sl, p) {
    if (slot !== sl) return;
    playerReady = true;
    try {
      if (audioOn) { p.unMute(); p.setVolume(100); } else p.mute();
      if (!paused) p.playVideo();
    } catch {}
  }

  function attachPlayer() {
    const it = cur();
    const c = curContent();
    if (!c || !it || it.src !== 'yt') return;
    clearTimeout(playTimer);
    clearTimeout(stuckTimer);
    if (ytState === 'error') return attachSimple(c, it);
    if (ytState !== 'ready' || !window.YT || !window.YT.Player) return; // ci pensano onYouTubeIframeAPIReady o toSimpleMode
    const host = c.querySelector('.player-host');
    if (!host) return;
    const key = it.key;
    let sl;
    if (nextSlot && nextSlot.key === key && nextSlot.host === host && host.isConnected) {
      // il player era già pronto: parte all'istante
      sl = nextSlot;
      nextSlot = null;
      sl.role = 'active';
    } else {
      try {
        sl = makeSlot(host, it, 'active');
      } catch {
        fallbackToSimple(key);
        return;
      }
    }
    slot = sl;
    player = sl.p;
    playerKey = key;
    playerReady = sl.ready;
    if (sl.ready) onActiveReady(sl, sl.p);
    // autoplay bloccato: dopo 3 s senza PLAYING compare il Play dell'app
    playTimer = setTimeout(() => {
      const cc = curContent();
      if (playerKey === key && cc && !cc.classList.contains('playing') && !paused) cc.classList.add('needs-play');
    }, PLAY_MS);
    // player che non diventa mai pronto: iframe semplice per questa slide
    stuckTimer = setTimeout(() => {
      if (playerKey === key && !playerReady) fallbackToSimple(key);
    }, STUCK_MS);
  }

  // precarica il player della clip successiva (mai più di 2 iframe YouTube)
  function schedulePreload() {
    clearTimeout(preloadTimer);
    preloadTimer = setTimeout(preloadNext, PRELOAD_MS);
  }
  function preloadNext() {
    const it = queue[active + 1];
    const ok = ytState === 'ready' && window.YT && window.YT.Player &&
      it && !it.special && it.src === 'yt' && !blocked.has(it.key);
    const c = ok && shells[active + 1] && shells[active + 1].firstChild;
    const host = c && c._key === it.key && c.querySelector('.player-host');
    if (!host) return dropNext();
    if (nextSlot && nextSlot.key === it.key && nextSlot.host === host && host.isConnected) return;
    dropNext();
    try { nextSlot = makeSlot(host, it, 'next'); } catch { nextSlot = null; }
  }
  function dropNext() {
    clearTimeout(preloadTimer);
    if (!nextSlot) return;
    try { nextSlot.p.destroy(); } catch {}
    if (nextSlot.host) nextSlot.host.replaceChildren();
    nextSlot = null;
  }

  function fallbackToSimple(key) {
    const it = cur();
    if (!it || it.key !== key) return;
    detachPlayer();
    const c = curContent();
    if (c) attachSimple(c, it);
  }
  function attachSimple(c, it) {
    const host = c.querySelector('.player-host');
    if (!host) return;
    dropNext(); // in modalità semplice un solo iframe
    const f = document.createElement('iframe');
    const q = new URLSearchParams({
      autoplay: '1', mute: IN_APP ? '0' : '1', playsinline: '1', controls: '1', rel: '0',
      loop: '1', playlist: it.id, modestbranding: '1',
    });
    f.src = `https://www.youtube-nocookie.com/embed/${it.id}?${q}`;
    f.title = 'YouTube';
    f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    f.allowFullscreen = true;
    f.referrerPolicy = 'strict-origin-when-cross-origin';
    f.addEventListener('load', () => c.classList.add('playing'));
    host.replaceChildren(f);
    c.classList.add('simple');
  }
  function detachPlayer() {
    clearTimeout(playTimer);
    clearTimeout(stuckTimer);
    if (player) {
      try { player.destroy(); } catch {}
    }
    player = null;
    slot = null;
    playerKey = '';
    playerReady = false;
    const c = curContent();
    if (c) {
      c.classList.remove('playing', 'paused', 'needs-play', 'simple', 'fly');
      const host = c.querySelector('.player-host');
      if (host) host.replaceChildren();
    }
  }
  function failActive(key) {
    const it = cur();
    if (!it || it.key !== key) return;
    blocked.add(key);
    detachPlayer();
    const c = curContent();
    if (c) c.classList.add('failed');
  }
  // Play dell'app: tutto dentro il gesto, in modo sincrono
  function playFromButton(e) {
    e.stopPropagation();
    if (!player) return;
    audioOn = true;
    paused = false;
    try {
      player.unMute();
      player.setVolume(100);
      player.playVideo();
    } catch {}
    const c = curContent();
    if (c) c.classList.remove('needs-play', 'paused');
  }

  // Instagram / TikTok: iframe solo sulla slide attiva, URL costruito dall'ID
  function attachEmbed() {
    const it = cur();
    const host = curContent() && curContent().querySelector('.embed-host');
    if (!host) return;
    const f = document.createElement('iframe');
    f.src = it.src === 'ig'
      ? `https://www.instagram.com/${it.ig === 'p' ? 'p' : 'reel'}/${it.id}/embed`
      : `https://www.tiktok.com/embed/v2/${it.id}`;
    f.title = it.src === 'ig' ? 'Instagram' : 'TikTok';
    f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    f.referrerPolicy = 'strict-origin-when-cross-origin';
    f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups allow-presentation');
    host.replaceChildren(f);
    curContent().classList.add('embedded');
  }
  function detachEmbed() {
    const c = curContent();
    if (!c) return;
    const host = c.querySelector('.embed-host');
    if (host) host.replaceChildren();
    c.classList.remove('embedded');
  }

  // ---------- gesti ----------
  // I comandi al player partono dentro l'handler del gesto (pointerup), mai da un timer:
  // altrimenti WebKit ignora unMute/playVideo.
  let lastTap = 0;
  function bindGestures(hit) {
    let x = 0, y = 0, t = 0, moved = false, down = false;
    hit.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      x = e.clientX; y = e.clientY; t = Date.now();
      moved = false; down = true;
    });
    hit.addEventListener('pointermove', (e) => {
      if (down && !moved && Math.hypot(e.clientX - x, e.clientY - y) > 10) moved = true;
    });
    hit.addEventListener('pointercancel', () => { moved = true; down = false; });
    hit.addEventListener('pointerup', () => {
      if (!down) return;
      down = false;
      wake();
      if (moved) return;
      const now = Date.now();
      if (now - t >= LONG_MS) { lastTap = 0; togglePause(); return; }
      if (now - lastTap < DOUBLE_MS) {
        // secondo tocco: ripristina l'audio com'era prima del primo e salva
        lastTap = 0;
        toggleAudio(true);
        save(true);
      } else {
        lastTap = now;
        toggleAudio(false);
      }
    });
    hit.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  const flashEl = $('flash');
  let flashT = 0;
  function flash(icon, cls = '') {
    flashEl.replaceChildren(svg(icon));
    flashEl.className = `flash show ${cls}`;
    clearTimeout(flashT);
    flashT = setTimeout(() => { flashEl.className = 'flash'; }, cls === 'hold' ? 100000 : 650);
  }
  function toggleAudio(quiet) {
    const it = cur();
    if (!it || it.src !== 'yt') return;
    audioOn = !audioOn;
    if (player) {
      try {
        if (audioOn) {
          player.unMute();
          player.setVolume(100);
          if (!paused) player.playVideo();
        } else player.mute();
      } catch {}
      if (audioOn && !paused) {
        const c = curContent();
        if (c) c.classList.remove('needs-play');
      }
    }
    if (!quiet) flash(audioOn ? ICON.soundOn : ICON.soundOff);
  }
  function togglePause() {
    const it = cur();
    if (!it || it.src !== 'yt' || !player) return;
    paused = !paused;
    try { paused ? player.pauseVideo() : player.playVideo(); } catch {}
    const c = curContent();
    if (c) c.classList.toggle('paused', paused);
    if (paused) flash(ICON.pause, 'hold');
    else flash(ICON.play);
  }

  // ---------- dose, serie, conteggio ----------
  const doseEl = $('dose');
  function renderDose() {
    const n = state.settings.dose;
    const done = Math.min(state.day.count, n);
    if (doseEl.childElementCount !== n) doseEl.replaceChildren(...Array.from({ length: n }, () => el('i')));
    [...doseEl.children].forEach((seg, k) => {
      seg.className = k < done ? 'on' : '';
      seg.style.background = k < done ? `var(--${state.day.colors[k] || 'accent'})` : '';
    });
    doseEl.setAttribute('aria-valuemax', String(n));
    doseEl.setAttribute('aria-valuenow', String(done));
    doseEl.classList.toggle('full', state.day.count >= n);
  }
  function countActive() {
    if (counted || mode !== 'feed') return;
    const it = cur();
    if (!it || it.special) return;
    counted = true;
    if (!seenSet.has(it.key)) {
      seenSet.add(it.key);
      state.seen.push(it.key);
      if (state.seen.length > MAX_SEEN) {
        state.seen = state.seen.slice(-MAX_SEEN);
        seenSet = new Set(state.seen);
      }
    }
    rollDay();
    if (!state.day.counted.includes(it.key)) {
      state.day.counted.push(it.key);
      state.day.colors.push(it.topic);
      if (state.day.counted.length > 300) state.day.counted.shift();
      state.day.count++;
    }
    checkDose();
    renderDose();
    persist();
  }
  function checkDose() {
    if (state.day.done || state.day.count < state.settings.dose) return;
    state.day.done = true;
    const s = state.streak;
    if (s.last !== today()) {
      s.n = s.last === yesterday() ? s.n + 1 : 1;
      s.last = today();
    }
    if (mode === 'feed' && !queue.some((q) => q.special === 'goal')) insertAt(active + 1, special('goal'));
  }
  function enough() {
    // "Basta così": niente extra, solo la slide finale
    if (!cur() || cur().special !== 'goal') return;
    replaceTail([special('end')]);
    go(1);
  }

  // un solo orologio: tempo di visione, pausa quando la pagina è nascosta, chrome che sfuma
  let idleAt = Date.now() + 2500;
  function wake() {
    idleAt = Date.now() + 2800;
    document.body.classList.remove('idle');
  }
  setInterval(() => {
    const c = curContent();
    const it = cur();
    if (document.visibilityState === 'visible' && it && !it.special && !paused && !(c && c.classList.contains('failed')) && !anyOverlay()) {
      activeMs += 250;
      if (activeMs >= COUNT_MS) countActive();
    }
    // guardata oltre l'80%: segnale positivo leggero
    if (player && playerReady && !watchedSignal && mode === 'feed') {
      try {
        const d = player.getDuration();
        const t = player.getCurrentTime();
        if (d > 0 && t / d >= 0.8) {
          watchedSignal = true;
          if (!reacted) learn(cur(), 'watched');
        }
      } catch {}
    }
    if (Date.now() > idleAt && c && c.classList.contains('playing') && !anyOverlay()) document.body.classList.add('idle');
  }, 250);
  document.addEventListener('visibilitychange', () => {
    const vis = document.visibilityState === 'visible';
    if (player) {
      try {
        if (!vis) player.pauseVideo();
        else if (!paused) player.playVideo();
      } catch {}
    }
    if (vis) { rollDay(); renderDose(); }
  });

  // ---------- reazioni a un tocco (Wow, Noia, Salva) ----------
  const btnSave = $('btn-save');
  const btnWow = $('btn-wow');
  const btnBore = $('btn-bore');
  const isSaved = (key) => state.saved.some((s) => s.key === key);
  const isWow = (key) => state.wow.includes(key);
  function syncSide() {
    const it = cur();
    const show = it && !it.special;
    $('side').hidden = !show;
    if (!show) return;
    const on = isSaved(it.key);
    btnSave.setAttribute('aria-pressed', String(on));
    btnSave.setAttribute('aria-label', on ? 'Togli dai salvati' : 'Salva');
    btnSave.classList.toggle('on', on);
    const w = isWow(it.key);
    btnWow.setAttribute('aria-pressed', String(w));
    btnWow.classList.toggle('on', w);
    btnWow.style.setProperty('--t', `var(--${it.topic})`);
    btnWow.hidden = !!it.link;
    btnBore.hidden = mode === 'saved' && !it.link;
    btnBore.classList.toggle('is-link', !!it.link);
    btnBore.setAttribute('aria-label', it.link ? 'Elimina il link' : 'Noia');
  }
  function snapshot(it) {
    const { key, src, id, kind, ig, title, channel, channelId, topic, published, url, link } = it;
    return { key, src, id, kind, ig, title, channel, channelId, topic, published, url, link };
  }
  function save(onlyAdd) {
    const it = cur();
    if (!it || it.special) return;
    const on = isSaved(it.key);
    if (on && onlyAdd) { flash(ICON.saved, 'save'); return; }
    if (on) state.saved = state.saved.filter((s) => s.key !== it.key);
    else {
      state.saved.unshift(snapshot(it));
      flash(ICON.saved, 'save');
      haptic('light');
    }
    persist();
    syncSide();
  }
  btnSave.addEventListener('click', () => save(false));

  btnWow.addEventListener('click', (e) => {
    const it = cur();
    if (!it || it.special || it.link) return;
    const r = btnWow.getBoundingClientRect();
    const x = e.clientX || r.left + r.width / 2;
    const y = e.clientY || r.top + r.height / 2;
    burst(x, y, it.topic);
    haptic('light');
    if (isWow(it.key)) return; // già acceso: solo festa, nessun doppio conteggio
    state.wow.push(it.key);
    if (state.wow.length > 500) state.wow.shift();
    reacted = true;
    learn(it, 'wow');
    syncSide();
    rebuildTail(); // le clip non viste si riordinano subito
  });

  btnBore.addEventListener('click', () => {
    const it = cur();
    if (!it || it.special) return;
    haptic('soft');
    if (it.link) {
      state.links = state.links.filter((l) => l.key !== it.key);
      persist();
      renderLinkList();
      const c = curContent();
      if (c) c.classList.add('gone');
      toast('Link eliminato');
      go(1);
      return;
    }
    reacted = true;
    learn(it, 'bore');
    rebuildTail();
    // la clip vola via verso l'alto e parte subito la successiva
    const c = curContent();
    if (c && !reduced.matches) c.classList.add('fly');
    setTimeout(() => jump(1), reduced.matches ? 0 : 140);
  });
  function jump(d) {
    const t = active + d;
    if (t < 0 || t >= queue.length) return;
    stage.scrollTo({ top: t * stage.clientHeight, behavior: 'auto' });
  }

  // esplosione di particelle nel colore del tema (≤ 600 ms)
  const fx = $('fx');
  function burst(x, y, topic) {
    if (reduced.matches) return;
    const app = $('app').getBoundingClientRect();
    const dpr = Math.min(2, devicePixelRatio || 1);
    fx.width = app.width * dpr;
    fx.height = app.height * dpr;
    const ctx = fx.getContext('2d');
    const css = getComputedStyle(document.documentElement);
    const col = css.getPropertyValue(`--${topic}`).trim() || '#fff';
    const ox = (x - app.left) * dpr, oy = (y - app.top) * dpr;
    const ps = Array.from({ length: 46 }, () => {
      const a = Math.random() * Math.PI * 2;
      const v = (Math.random() * 7 + 3) * dpr;
      return { x: ox, y: oy, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: (Math.random() * 2.6 + 1.4) * dpr, w: Math.random() < 0.25 };
    });
    const t0 = performance.now();
    const step = (t) => {
      const k = (t - t0) / 560;
      ctx.clearRect(0, 0, fx.width, fx.height);
      if (k >= 1) return;
      for (const p of ps) {
        p.vx *= 0.92; p.vy = p.vy * 0.92 + 0.12 * dpr;
        p.x += p.vx; p.y += p.vy;
        ctx.globalAlpha = 1 - k;
        ctx.fillStyle = p.w ? '#fff' : col;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * (1 - k * 0.5), 0, Math.PI * 2);
        ctx.fill();
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // ---------- canali per tema: scorrimento laterale ----------
  const topicsEl = $('topics');
  const btnTopics = $('btn-topics');
  const tabName = (id) => (TABS.find((t) => t.id === id) || TABS[0]).name;
  function renderTopics() {
    topicsEl.replaceChildren(
      ...TABS.map((t) => {
        const b = el('button', 'tdot');
        b.type = 'button';
        b.setAttribute('aria-pressed', String(curTab === t.id));
        b.setAttribute('aria-label', t.name);
        b.style.setProperty('--t', t.id === 'all' ? '#fff' : `var(--${t.id})`);
        b.append(el('i'), el('span', '', t.name));
        b.addEventListener('click', () => {
          toggleTopics(false);
          switchTab(t.id);
        });
        return b;
      })
    );
    [...btnTopics.querySelectorAll('i')].forEach((d, k) => d.classList.toggle('off', curTab !== 'all' && curTab !== TOPIC_IDS[k]));
    btnTopics.setAttribute('aria-label', `Tema: ${tabName(curTab)}`);
  }
  function toggleTopics(open) {
    const o = open ?? topicsEl.hidden;
    topicsEl.hidden = !o;
    btnTopics.setAttribute('aria-expanded', String(o));
    if (o) renderTopics();
  }
  btnTopics.addEventListener('click', (e) => { e.stopPropagation(); toggleTopics(); });
  document.addEventListener('pointerdown', (e) => {
    if (!topicsEl.hidden && !topicsEl.contains(e.target) && !btnTopics.contains(e.target)) toggleTopics(false);
  });
  function allTopics() {
    switchTab('all');
  }

  const tabFlash = $('tabflash');
  let tabFlashT = 0;
  function flashTab(id) {
    tabFlash.textContent = tabName(id);
    tabFlash.style.setProperty('--t', id === 'all' ? '#fff' : `var(--${id})`);
    tabFlash.classList.remove('show');
    void tabFlash.offsetWidth;
    tabFlash.classList.add('show');
    clearTimeout(tabFlashT);
    tabFlashT = setTimeout(() => tabFlash.classList.remove('show'), 650);
  }
  let switching = false;
  function switchTab(to) {
    if (mode !== 'feed' || document.body.dataset.view !== 'feed' || switching) return;
    const n = TAB_IDS.length;
    const from = TAB_IDS.indexOf(curTab);
    const target = typeof to === 'number' ? TAB_IDS[(from + to + n) % n] : to;
    if (!TAB_IDS.includes(target) || target === curTab) { snapBack(); return; }
    const dir = typeof to === 'number' ? Math.sign(to) : TAB_IDS.indexOf(target) > from ? 1 : -1;
    tabMemo.set(curTab, { queue, active });
    const swap = () => {
      curTab = target;
      state.tab = target;
      persist();
      const m = tabMemo.get(target);
      if (m && m.queue.length) setQueue(m.queue, m.active);
      else startFeed(buildList(new Set()));
      renderTopics();
      flashTab(target);
      haptic('selection');
    };
    if (reduced.matches) {
      stage.style.transform = '';
      swap();
      return;
    }
    switching = true;
    stage.style.transition = 'transform 90ms ease-in';
    stage.style.transform = `translateX(${dir > 0 ? -100 : 100}%)`;
    setTimeout(() => {
      swap();
      stage.style.transition = 'none';
      stage.style.transform = `translateX(${dir > 0 ? 100 : -100}%)`;
      void stage.offsetWidth;
      stage.style.transition = 'transform 110ms ease-out';
      stage.style.transform = '';
      setTimeout(() => { stage.style.transition = ''; switching = false; }, 120);
    }, 90);
  }
  function snapBack() {
    stage.style.transition = 'transform 140ms ease-out';
    stage.style.transform = '';
    setTimeout(() => { stage.style.transition = ''; }, 150);
  }
  // gesto orizzontale: la direzione si decide nei primi ~12 px; se è verticale scorre il feed
  let sw = null;
  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || mode !== 'feed' || switching) return;
    sw = { x: e.clientX, y: e.clientY, t: performance.now(), dir: null, id: e.pointerId };
  });
  stage.addEventListener('pointermove', (e) => {
    if (!sw || e.pointerId !== sw.id) return;
    const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
    if (!sw.dir) {
      if (Math.hypot(dx, dy) < SWIPE_DECIDE) return;
      sw.dir = Math.abs(dx) > Math.abs(dy) ? 'h' : 'v';
      if (sw.dir === 'v') { sw = null; return; }
    }
    stage.style.transition = 'none';
    stage.style.transform = `translateX(${dx * 0.45}px)`;
  });
  stage.addEventListener('pointerup', (e) => {
    const g = sw;
    sw = null;
    if (!g || g.dir !== 'h' || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x;
    const v = Math.abs(dx) / Math.max(1, performance.now() - g.t);
    if (Math.abs(dx) > SWIPE_MIN || (Math.abs(dx) > 25 && v > 0.5)) switchTab(dx < 0 ? 1 : -1);
    else snapBack();
  });
  stage.addEventListener('pointercancel', () => {
    if (sw && sw.dir === 'h') snapBack();
    sw = null;
  });

  // ricostruisce la coda dopo la slide attiva (filtri, impostazioni, feed nuovo)
  function rebuildTail(fromStart) {
    if (mode !== 'feed') { feedMemo = null; return; }
    const head = fromStart || !cur() || cur().special ? [] : queue.slice(0, active + 1);
    const list = buildList(new Set(head.map((h) => h.key)));
    if (!head.length) {
      startFeed(list);
      return;
    }
    const tail = [...list];
    if (state.day.done && !goalShown && !head.some((q) => q.special === 'goal')) tail.unshift(special('goal'));
    replaceTail(tail.length ? [...tail, special('end')] : [special('end')]);
  }
  function startFeed(list) {
    let q;
    if (feedStatus === 'loading' && !list.length) q = [special('loading')];
    else if (!list.length) {
      const anyFeed = feedItems().length || state.links.length;
      q = [special(feedStatus === 'offline' ? 'offline' : anyFeed ? 'none' : 'empty')];
    } else {
      q = [...list, special('end')];
      if (state.day.done && !goalShown) q.unshift(special('goal'));
    }
    setQueue(q, 0);
  }

  // ---------- caricamento del feed ----------
  const FEED_URL = new URL('feed.json', location.href).href;
  function acceptFeed(data) {
    if (!data || !Array.isArray(data.items)) return false;
    feed = { generated: typeof data.generated === 'string' ? data.generated : null, items: data.items };
    feedCache = null;
    tabMemo.clear();
    return true;
  }
  async function loadFeed(retry) {
    let fromCache = false;
    if (!retry && 'caches' in window) {
      try {
        const hit = await caches.match(FEED_URL, { ignoreSearch: true });
        if (hit && acceptFeed(await hit.json())) {
          fromCache = true;
          feedStatus = feed.items.length ? 'ok' : 'empty';
          startFeed(buildList(new Set()));
        }
      } catch {}
    }
    if (retry) { feedStatus = 'loading'; startFeed([]); }
    try {
      const res = await fetch(FEED_URL, { cache: 'no-cache' });
      if (!res.ok) throw new Error(String(res.status));
      const before = feed.generated;
      if (!acceptFeed(await res.json())) throw new Error('feed non valido');
      feedStatus = feed.items.length ? 'ok' : 'empty';
      if (!fromCache) startFeed(buildList(new Set()));
      else if (feed.generated !== before) rebuildTail();
    } catch {
      if (!fromCache) {
        feedStatus = navigator.onLine === false || !feed.items.length ? 'offline' : 'ok';
        startFeed(buildList(new Set()));
      }
    }
    renderFeedDate();
  }
  async function loadChannels() {
    if (channels) return channels;
    try {
      const res = await fetch('channels.json', { cache: 'no-cache' });
      const data = await res.json();
      channels = (Array.isArray(data.channels) ? data.channels : []).filter((c) => c && CHAN.test(c.id || ''));
    } catch {
      channels = [];
    }
    return channels;
  }

  // ---------- salvati ----------
  const savedEl = $('saved');
  const grid = $('saved-grid');
  function renderSaved() {
    $('saved-empty').hidden = state.saved.length > 0;
    grid.replaceChildren(
      ...state.saved.map((it, k) => {
        const tile = el('div', 'tile');
        tile.style.setProperty('--t', `var(--${it.topic})`);
        const b = el('button', 'open');
        b.type = 'button';
        b.setAttribute('aria-label', it.title || it.channel || it.host || 'Video salvato');
        if (it.src === 'yt') {
          const img = el('img');
          setCover(img, { ...it, kind: 'short' }, k < 9);
          b.append(img);
        } else {
          b.append(el('span', 'tname', it.src === 'ig' ? 'Instagram' : it.src === 'tt' ? 'TikTok' : (parseLink(it.url || '') || {}).host || ''));
        }
        b.append(el('i', 'dot'));
        const rm = el('button', 'rm', 'Togli');
        rm.type = 'button';
        rm.addEventListener('click', () => {
          state.saved = state.saved.filter((s) => s.key !== it.key);
          persist();
          renderSaved();
        });
        let lp = 0, long = false;
        b.addEventListener('pointerdown', () => { long = false; lp = setTimeout(() => { long = true; tile.classList.add('arm'); }, 450); });
        ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => b.addEventListener(ev, () => clearTimeout(lp)));
        b.addEventListener('contextmenu', (e) => e.preventDefault());
        b.addEventListener('click', () => {
          if (long) return;
          if (tile.classList.contains('arm')) { tile.classList.remove('arm'); return; }
          openSaved(k);
        });
        b.addEventListener('keydown', (e) => { if (e.key === 'Delete' || e.key === 'Backspace') rm.click(); });
        tile.append(b, rm);
        return tile;
      })
    );
  }
  function setView(v) {
    document.body.dataset.view = v;
    savedEl.hidden = v !== 'grid';
    $('btn-saved').setAttribute('aria-label', v === 'feed' ? 'Salvati' : 'Torna al feed');
  }
  function openGrid() {
    detachPlayer();
    dropNext();
    detachEmbed();
    renderSaved();
    setView('grid');
  }
  function openSaved(k) {
    if (mode === 'feed') feedMemo = { queue, active };
    mode = 'saved';
    setView('saved');
    setQueue(state.saved.map((s) => ({ ...s })), k);
  }
  function backToFeed() {
    const memo = feedMemo;
    feedMemo = null;
    mode = 'feed';
    setView('feed');
    if (memo) setQueue(memo.queue, memo.active);
    else {
      const a = active;
      active = -1;
      setActive(a);
    }
  }
  $('btn-saved').addEventListener('click', () => {
    const v = document.body.dataset.view;
    if (v === 'feed') openGrid();
    else backToFeed();
  });

  // ---------- pannelli ----------
  const scrim = $('scrim');
  let openSheet = null;
  let sheetReturn = null;
  const anyOverlay = () => !!openSheet || document.body.dataset.view === 'grid';
  function showSheet(id, from) {
    if (openSheet) hideSheet();
    openSheet = $(id);
    sheetReturn = from || null;
    scrim.hidden = false;
    openSheet.hidden = false;
    requestAnimationFrame(() => { scrim.classList.add('in'); openSheet.classList.add('in'); });
  }
  function hideSheet() {
    if (!openSheet) return;
    const s = openSheet;
    openSheet = null;
    s.classList.remove('in');
    scrim.classList.remove('in');
    setTimeout(() => { if (!s.classList.contains('in')) s.hidden = true; if (!openSheet) scrim.hidden = true; }, reduced.matches ? 0 : 200);
    if (sheetReturn) sheetReturn.focus({ preventScroll: true });
  }
  scrim.addEventListener('click', hideSheet);

  // link
  const linkInput = $('link-input');
  const linkHint = $('link-hint');
  const linkTopics = $('link-topics');
  let parsed = null;
  function onLinkInput() {
    const v = linkInput.value.trim();
    parsed = parseLink(v) || parseLink(findUrl(v));
    linkHint.textContent = !v ? 'Scegli il tema per aggiungerlo' : parsed
      ? { yt: 'YouTube', ig: 'Instagram', tt: 'TikTok', web: parsed.host }[parsed.src]
      : 'Serve un link https';
    linkHint.classList.toggle('bad', !!v && !parsed);
    linkTopics.querySelectorAll('button').forEach((b) => { b.disabled = !parsed; });
  }
  linkInput.addEventListener('input', onLinkInput);
  linkTopics.replaceChildren(
    ...TOPICS.map((t) => {
      const b = el('button', 'tdot');
      b.type = 'button';
      b.style.setProperty('--t', `var(--${t.id})`);
      b.setAttribute('aria-label', `Aggiungi in ${t.name}`);
      b.append(el('i'), el('span', '', t.name));
      b.addEventListener('click', () => addLink(t.id));
      return b;
    })
  );
  function addLink(topic) {
    if (!parsed) return;
    const l = { ...parsed, topic, added: new Date().toISOString() };
    state.links = [l, ...state.links.filter((x) => x.key !== l.key)].slice(0, 200);
    seenSet.delete(l.key);
    state.seen = state.seen.filter((k) => k !== l.key);
    persist();
    linkInput.value = '';
    onLinkInput();
    renderLinkList();
    hideSheet();
    if (mode !== 'feed') backToFeed();
    state.settings.topics[topic] = true;
    renderTopics();
    const item = linkToItem(l);
    if (!cur() || cur().special) startFeed(buildList(new Set()));
    else {
      insertAt(active + 1, item);
      go(1);
    }
  }
  function renderLinkList() {
    const ul = $('link-list');
    ul.replaceChildren(
      ...state.links.map((l) => {
        const li = el('li');
        li.style.setProperty('--t', `var(--${l.topic})`);
        li.append(el('i', 'dot'), el('span', '', l.src === 'web' ? l.host : `${{ yt: 'YouTube', ig: 'Instagram', tt: 'TikTok' }[l.src]} ${l.id}`));
        const x = el('button', 'x');
        x.type = 'button';
        x.setAttribute('aria-label', 'Elimina il link');
        x.append(svg([['path', { d: 'M7 7l10 10M17 7L7 17' }]]));
        x.addEventListener('click', () => {
          state.links = state.links.filter((y) => y.key !== l.key);
          persist();
          renderLinkList();
        });
        li.append(x);
        return li;
      })
    );
  }
  $('btn-add').addEventListener('click', (e) => {
    renderLinkList();
    onLinkInput();
    showSheet('sheet-link', e.currentTarget);
    setTimeout(() => linkInput.focus(), 60);
  });

  // impostazioni
  function renderSettings() {
    const s = state.settings;
    $('set-dose').replaceChildren(
      ...DOSES.map((n) => {
        const b = el('button', '', String(n));
        b.type = 'button';
        b.setAttribute('role', 'radio');
        b.setAttribute('aria-checked', String(s.dose === n));
        b.addEventListener('click', () => {
          s.dose = n;
          persist();
          renderSettings();
          renderDose();
          checkDose();
        });
        return b;
      })
    );
    const sw = $('set-short');
    sw.setAttribute('aria-checked', String(s.shortsOnly));
    $('set-weights').replaceChildren(
      ...TOPICS.map((t) => {
        const row = el('div', 'row w');
        row.style.setProperty('--t', `var(--${t.id})`);
        const name = el('span', 'tname');
        name.append(el('i', 'dot'), el('span', '', t.name));
        const lv = el('div', 'levels');
        lv.setAttribute('role', 'radiogroup');
        lv.setAttribute('aria-label', `Quanto ${t.name}`);
        const cw = s.weights[t.id] ?? 1;
        WEIGHTS.forEach((w, k) => {
          const b = el('button');
          b.type = 'button';
          b.setAttribute('role', 'radio');
          b.setAttribute('aria-label', w.label);
          b.setAttribute('aria-checked', String(cw === w.v));
          b.classList.toggle('lit', WEIGHTS.findIndex((x) => x.v === cw) >= k);
          b.append(el('i'));
          b.addEventListener('click', () => {
            s.weights[t.id] = w.v;
            persist();
            renderSettings();
            rebuildTail();
          });
          lv.append(b);
        });
        row.append(name, lv);
        return row;
      })
    );
    const box = $('set-channels');
    box.replaceChildren();
    loadChannels().then((list) => {
      if (!list.length) return;
      const ordered = [...list].sort((a, b) => TOPIC_IDS.indexOf(a.topic) - TOPIC_IDS.indexOf(b.topic) || String(a.name).localeCompare(String(b.name)));
      box.replaceChildren(
        ...ordered.map((c) => {
          const row = el('div', 'row ch');
          row.style.setProperty('--t', `var(--${topicOf(c.topic)})`);
          const id = `ch-${c.id}`;
          const name = el('span', 'tname');
          name.id = id;
          name.append(el('i', 'dot'), el('span', '', String(c.name || c.handle || c.id)));
          const b = el('button', 'switch');
          b.type = 'button';
          b.setAttribute('role', 'switch');
          b.setAttribute('aria-labelledby', id);
          b.setAttribute('aria-checked', String(!s.channelOff[c.id]));
          b.addEventListener('click', () => {
            if (s.channelOff[c.id]) delete s.channelOff[c.id];
            else s.channelOff[c.id] = true;
            b.setAttribute('aria-checked', String(!s.channelOff[c.id]));
            persist();
            rebuildTail();
          });
          row.append(name, b);
          return row;
        })
      );
    });
    renderFeedDate();
  }
  $('set-short').addEventListener('click', () => {
    state.settings.shortsOnly = !state.settings.shortsOnly;
    persist();
    renderSettings();
    rebuildTail();
  });
  function renderFeedDate() {
    const p = $('feed-date');
    const t = Date.parse(feed.generated || '');
    p.textContent = Number.isNaN(t)
      ? 'Feed non ancora aggiornato'
      : `Feed aggiornato ${new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(t))}`;
  }
  $('btn-settings').addEventListener('click', (e) => {
    renderSettings();
    $('reset-confirm').hidden = true;
    $('reset').hidden = false;
    showSheet('sheet-settings', e.currentTarget);
  });
  $('reset').addEventListener('click', () => {
    $('reset').hidden = true;
    $('reset-confirm').hidden = false;
    $('reset-no').focus();
  });
  $('reset-no').addEventListener('click', () => {
    $('reset-confirm').hidden = true;
    $('reset').hidden = false;
  });
  $('reset-yes').addEventListener('click', () => {
    try { localStorage.removeItem(KEY); } catch {}
    state = defaults();
    rollDay();
    seenSet = new Set();
    hideSheet();
    mode = 'feed';
    feedMemo = null;
    tabMemo.clear();
    curTab = 'all';
    goalShown = false;
    setView('feed');
    renderDose();
    renderTopics();
    startFeed(buildList(new Set()));
    toast('Dati azzerati');
  });

  // ---------- toast ----------
  let toastT = 0;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastT);
    toastT = setTimeout(() => t.classList.remove('show'), 1600);
  }

  // ---------- coriandoli ----------
  function confetti(cv) {
    if (!cv || reduced.matches) return;
    const r = cv.getBoundingClientRect();
    const dpr = Math.min(2, devicePixelRatio || 1);
    cv.width = r.width * dpr;
    cv.height = r.height * dpr;
    const ctx = cv.getContext('2d');
    const css = getComputedStyle(document.documentElement);
    const colors = [...TOPIC_IDS, 'accent'].map((t) => css.getPropertyValue(`--${t}`).trim() || '#fff');
    const W = cv.width, H = cv.height;
    const ps = Array.from({ length: 140 }, () => ({
      x: W / 2 + (Math.random() - 0.5) * W * 0.2,
      y: H * 0.42,
      vx: (Math.random() - 0.5) * 14 * dpr,
      vy: (-Math.random() * 15 - 5) * dpr,
      s: (Math.random() * 5 + 3) * dpr,
      a: Math.random() * Math.PI,
      va: (Math.random() - 0.5) * 0.4,
      c: colors[(Math.random() * colors.length) | 0],
    }));
    const t0 = performance.now();
    const step = (t) => {
      const k = (t - t0) / 1600;
      ctx.clearRect(0, 0, W, H);
      if (k >= 1 || !cv.isConnected) return;
      ctx.globalAlpha = 1 - k * k;
      for (const p of ps) {
        p.vy += 0.5 * dpr;
        p.vx *= 0.985;
        p.x += p.vx;
        p.y += p.vy;
        p.a += p.va;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.a);
        ctx.fillStyle = p.c;
        ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
        ctx.restore();
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // ---------- tastiera ----------
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (openSheet) return hideSheet();
      if (!topicsEl.hidden) return toggleTopics(false);
      if (document.body.dataset.view !== 'feed') return backToFeed();
    }
    if (openSheet || e.target.closest('input, textarea, [role="dialog"]') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (document.body.dataset.view === 'grid') return;
    const k = e.key;
    if (k === 'ArrowDown' || k === 'PageDown' || k === 'j') { e.preventDefault(); go(1); }
    else if (k === 'ArrowUp' || k === 'PageUp' || k === 'k') { e.preventDefault(); go(-1); }
    else if (k === 'ArrowRight' || k === 'l') { e.preventDefault(); switchTab(1); }
    else if (k === 'ArrowLeft' || k === 'h') { e.preventDefault(); switchTab(-1); }
    else if (k === ' ' && !e.target.closest('button, a')) { e.preventDefault(); togglePause(); }
    else if (k === 'm') toggleAudio();
    else if (k === 's') save(false);
    wake();
  });
  ['pointerdown', 'wheel'].forEach((ev) => addEventListener(ev, wake, { passive: true }));

  // ---------- condivisione (share_target) ----------
  function handleShare() {
    const p = new URLSearchParams(location.search);
    if (!p.has('share') && !p.has('url') && !p.has('text')) return;
    const candidate = [p.get('url'), findUrl(p.get('text')), findUrl(p.get('title'))].find((u) => u && parseLink(u));
    history.replaceState(null, '', location.pathname);
    linkInput.value = candidate || '';
    renderLinkList();
    onLinkInput();
    showSheet('sheet-link', null);
  }

  // ---------- aggancio per i test automatici (solo con ?debug=1) ----------
  if (/[?&]debug=1\b/.test(location.search)) {
    window.__gd = {
      queue: () => queue.map((q) => ({ key: q.key, ch: q.channelId || '', topic: q.topic || '', special: q.special || '', heat: q.heat || 1 })),
      active: () => active,
      tab: () => curTab,
    };
  }

  // ---------- avvio ----------
  setView('feed');
  rollDay();
  renderDose();
  renderTopics();
  startFeed([]);
  loadFeed(false);
  handleShare();
  // il player dopo il primo disegno
  if ('requestIdleCallback' in window) requestIdleCallback(loadYT, { timeout: 1500 });
  else setTimeout(loadYT, 300);

  const setH = () => document.documentElement.style.setProperty('--h', `${innerHeight}px`);
  setH();
  addEventListener('resize', setH);

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname))) {
    addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
})();
