(() => {
'use strict';
const $ = s => document.querySelector(s);
const Cap = window.Capacitor;
const native = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
const MS = native && Cap.Plugins ? Cap.Plugins.MediaSession : null;

/* ---------- Settings ---------- */
const DEFAULTS = { accent: '#8b5cf6', glass: '#ffffff', opacity: 0.14, blur: 18, radius: 24, lite: false, wallpaper: 'w1' };
const WALLS = {
  w1: 'linear-gradient(135deg,#1e1b4b,#4c1d95 55%,#be185d)',
  w2: 'linear-gradient(135deg,#022c22,#047857 60%,#65a30d)',
  w3: 'linear-gradient(135deg,#0c1445,#1d4ed8 55%,#06b6d4)',
  w4: 'linear-gradient(135deg,#1c1917,#7c2d12 55%,#f59e0b)'
};
const SETTINGS_KEY = 'lmp.settings', WALL_KEY = 'lmp.wallpaperData';
const hex = v => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const num = (v, a, b) => typeof v === 'number' && isFinite(v) && v >= a && v <= b;
const VALID = {
  accent: hex, glass: hex,
  opacity: v => num(v, 0.02, 0.8), blur: v => num(v, 0, 40), radius: v => num(v, 0, 40),
  lite: v => typeof v === 'boolean',
  wallpaper: v => v === 'custom' || Object.prototype.hasOwnProperty.call(WALLS, v)
};
let settings = { ...DEFAULTS };
function sanitize(obj) {
  const out = {};
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
  for (const k of Object.keys(VALID)) if (k in obj && VALID[k](obj[k])) out[k] = obj[k];
  return out;
}
function loadSettings() {
  try { settings = { ...DEFAULTS, ...sanitize(JSON.parse(localStorage.getItem(SETTINGS_KEY))) }; } catch (e) { settings = { ...DEFAULTS }; }
}
function saveSettings() { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) { /* storage full */ } }
function applySettings() {
  const r = document.documentElement.style, h = settings.glass;
  r.setProperty('--accent', settings.accent);
  r.setProperty('--glass-rgb', [1, 3, 5].map(i => parseInt(h.substr(i, 2), 16)).join(','));
  r.setProperty('--glass-alpha', settings.opacity);
  r.setProperty('--blur', settings.blur + 'px');
  r.setProperty('--radius', settings.radius + 'px');
  document.body.classList.toggle('lite', settings.lite);
  const bg = $('#bg');
  let data = null;
  if (settings.wallpaper === 'custom') { try { data = localStorage.getItem(WALL_KEY); } catch (e) { data = null; } }
  bg.style.backgroundImage = data ? `url("${data}")` : WALLS[settings.wallpaper in WALLS ? settings.wallpaper : 'w1'];
  $('#sAccent').value = settings.accent; $('#sGlass').value = settings.glass;
  $('#sOpacity').value = settings.opacity; $('#sBlur').value = settings.blur;
  $('#sRadius').value = settings.radius; $('#sLite').checked = settings.lite;
  document.querySelectorAll('#walls button').forEach(b => b.classList.toggle('sel', b.dataset.w === settings.wallpaper));
}
function change(patch) { Object.assign(settings, patch); saveSettings(); applySettings(); }

/* ---------- UI helpers ---------- */
let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 3200);
}
const fmt = s => {
  if (!isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60), x = Math.floor(s % 60);
  return m + ':' + (x < 10 ? '0' : '') + x;
};
function openPanel(id) {
  closePanels(); $('#' + id).classList.add('open'); $('#' + id).setAttribute('aria-hidden', 'false'); $('#veil').classList.add('on');
}
function closePanels() {
  document.querySelectorAll('.sheet,.drawer').forEach(p => { p.classList.remove('open'); p.setAttribute('aria-hidden', 'true'); });
  $('#veil').classList.remove('on');
}

/* ---------- Storage (IndexedDB keeps copies of chosen files so the library survives restarts) ---------- */
let db = null;
function openDB() {
  return new Promise(res => {
    try {
      const rq = indexedDB.open('lmp-library', 1);
      rq.onupgradeneeded = () => rq.result.createObjectStore('tracks', { keyPath: 'id' });
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => res(null);
    } catch (e) { res(null); }
  });
}
const tx = (mode, fn) => new Promise((res, rej) => {
  if (!db) return rej(new Error('no-db'));
  const t = db.transaction('tracks', mode), r = fn(t.objectStore('tracks'));
  t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
});

/* ---------- Metadata (ID3v2 text frames; everything is optional) ---------- */
async function readTags(file) {
  const tags = {};
  try {
    const buf = new Uint8Array(await file.slice(0, 262144).arrayBuffer());
    if (buf[0] !== 0x49 || buf[1] !== 0x44 || buf[2] !== 0x33) return tags;
    const ver = buf[3], end = Math.min(buf.length, 10 + (buf[6] << 21 | buf[7] << 14 | buf[8] << 7 | buf[9]));
    let p = 10;
    const names = { TIT2: 'title', TPE1: 'artist', TALB: 'album' };
    while (p + 10 < end) {
      const id = String.fromCharCode(buf[p], buf[p + 1], buf[p + 2], buf[p + 3]);
      const sz = ver === 4 ? (buf[p + 4] << 21 | buf[p + 5] << 14 | buf[p + 6] << 7 | buf[p + 7])
        : ((buf[p + 4] << 24 | buf[p + 5] << 16 | buf[p + 6] << 8 | buf[p + 7]) >>> 0);
      if (!sz || !/^[A-Z0-9]{4}$/.test(id) || p + 10 + sz > buf.length) break;
      if (names[id]) {
        const enc = buf[p + 10], body = buf.subarray(p + 11, p + 10 + sz);
        const label = ['iso-8859-1', 'utf-16', 'utf-16be', 'utf-8'][enc] || 'utf-8';
        const txt = new TextDecoder(label).decode(body).replace(/\0+/g, '').trim();
        if (txt) tags[names[id]] = txt;
      }
      p += 10 + sz;
    }
  } catch (e) { /* no readable tags */ }
  return tags;
}
function probeDuration(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), a = new Audio();
    const done = (fn, v) => { clearTimeout(to); a.removeAttribute('src'); a.load(); URL.revokeObjectURL(url); fn(v); };
    const to = setTimeout(() => done(rej, new Error('timeout')), 8000);
    a.preload = 'metadata';
    a.onloadedmetadata = () => done(res, isFinite(a.duration) ? a.duration : 0);
    a.onerror = () => done(rej, new Error('unsupported'));
    a.src = url;
  });
}

/* ---------- Library ---------- */
let tracks = [], current = -1, objectUrl = null, history = [];
const audio = new Audio();
audio.preload = 'auto';
let shuffle = false, repeat = 0; // 0 off, 1 all, 2 one

async function addFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) { toast('No audio files selected.'); return; }
  let added = 0, bad = 0;
  toast('Adding ' + files.length + ' file(s)…');
  for (const f of files) {
    try {
      const duration = await probeDuration(f);
      const tags = await readTags(f);
      const t = {
        id: Date.now() + '-' + Math.random().toString(36).slice(2, 8),
        name: f.name, type: f.type, blob: f,
        title: tags.title || f.name.replace(/\.[^.]+$/, ''),
        artist: tags.artist || '', album: tags.album || '', duration
      };
      try { await tx('readwrite', s => s.put(t)); } catch (e) { t.temporary = true; }
      tracks.push(t); added++;
    } catch (e) { bad++; }
  }
  renderList();
  if (bad) toast(bad + ' file(s) could not be read or are not supported.');
  else toast(added + ' track(s) added.');
  if (added && current < 0) loadTrack(tracks.length - added, false);
}
async function loadLibrary() {
  db = await openDB();
  if (!db) { toast('Library cannot be saved on this device.'); return; }
  try { tracks = (await tx('readonly', s => s.getAll())) || []; } catch (e) { tracks = []; }
  renderList();
  if (tracks.length) loadTrack(0, false);
}
function renderList() {
  const ul = $('#list'); ul.textContent = '';
  $('#empty').classList.toggle('hide', tracks.length > 0);
  const frag = document.createDocumentFragment();
  tracks.forEach((t, i) => {
    const li = document.createElement('li'); li.dataset.i = i;
    if (i === current) li.className = 'now';
    const eq = document.createElement('span'); eq.className = 'eq';
    const info = document.createElement('button'); info.className = 't'; info.dataset.act = 'play';
    const b = document.createElement('b'); b.textContent = t.title;
    const s = document.createElement('small'); s.textContent = [t.artist, t.album].filter(Boolean).join(' · ') || 'Unknown artist';
    info.append(b, s);
    const d = document.createElement('span'); d.className = 'd'; d.textContent = fmt(t.duration);
    const rm = document.createElement('button'); rm.className = 'ico'; rm.dataset.act = 'remove'; rm.setAttribute('aria-label', 'Remove track');
    rm.innerHTML = '<svg><use href="#i-close"/></svg>';
    li.append(eq, info, d, rm); frag.append(li);
  });
  ul.append(frag);
}
function markCurrent() {
  document.querySelectorAll('#list li').forEach((li, i) => li.classList.toggle('now', i === current));
}
async function removeTrack(i) {
  const t = tracks[i]; if (!t) return;
  try { await tx('readwrite', s => s.delete(t.id)); } catch (e) { /* not stored */ }
  const wasCurrent = i === current;
  tracks.splice(i, 1);
  history = history.filter(x => x !== i).map(x => x > i ? x - 1 : x);
  if (wasCurrent) {
    audio.pause(); releaseUrl(); current = -1;
    if (tracks.length) loadTrack(Math.min(i, tracks.length - 1), false); else resetPlayerUI();
  } else if (i < current) current--;
  renderList();
}

/* ---------- Playback engine ---------- */
let seeking = false;
function releaseUrl() {
  if (objectUrl) { audio.removeAttribute('src'); audio.load(); URL.revokeObjectURL(objectUrl); objectUrl = null; }
}
function loadTrack(i, autoplay) {
  const t = tracks[i];
  if (!t) return;
  if (!(t.blob instanceof Blob)) { toast('This file is no longer available.'); return; }
  releaseUrl();
  current = i;
  objectUrl = URL.createObjectURL(t.blob);
  audio.src = objectUrl;
  $('#seek').disabled = true; $('#seek').value = 0; paintSeek(0);
  $('#cur').textContent = '0:00'; $('#dur').textContent = fmt(t.duration);
  $('#title').textContent = t.title; $('#artist').textContent = t.artist || 'Unknown artist';
  $('#album').textContent = t.album || '';
  markCurrent(); syncMetadata(t);
  if (autoplay) play();
}
function resetPlayerUI() {
  $('#title').textContent = 'No music yet'; $('#artist').textContent = 'Add songs from your device'; $('#album').textContent = '';
  $('#cur').textContent = '0:00'; $('#dur').textContent = '0:00'; $('#seek').value = 0; $('#seek').disabled = true; paintSeek(0);
  setPlayIcon(false); syncState('none');
}
function play() {
  if (current < 0) { if (tracks.length) loadTrack(0, false); else { toast('Add some music first.'); return; } }
  const p = audio.play();
  if (p && p.catch) p.catch(() => { toast('This track cannot be played.'); setPlayIcon(false); });
}
function pause() { audio.pause(); }
function toggle() { audio.paused ? play() : pause(); }
function pickRandom() {
  if (tracks.length < 2) return 0;
  let n; do { n = Math.floor(Math.random() * tracks.length); } while (n === current);
  return n;
}
function next(auto) {
  if (!tracks.length) { toast('Your playlist is empty.'); return; }
  if (auto && repeat === 2) { audio.currentTime = 0; play(); return; }
  let n;
  if (shuffle) n = pickRandom();
  else { n = current + 1; if (n >= tracks.length) { if (repeat === 1 || !auto) n = 0; else { audio.pause(); audio.currentTime = 0; return; } } }
  if (current >= 0) history.push(current);
  loadTrack(n, true);
}
function prev() {
  if (!tracks.length) return;
  if (audio.currentTime > 3 || current <= 0 && !history.length) { audio.currentTime = 0; return; }
  let n = history.length ? history.pop() : (current - 1 + tracks.length) % tracks.length;
  if (n >= tracks.length) n = 0;
  loadTrack(n, true);
}
function seekBy(d) { if (isFinite(audio.duration)) audio.currentTime = Math.max(0, Math.min(audio.duration, audio.currentTime + d)); }
function seekTo(s) { if (isFinite(audio.duration) && isFinite(s)) { audio.currentTime = Math.max(0, Math.min(audio.duration, s)); pushPosition(); } }

/* seek bar: the thumb is only driven by timeupdate while the user is NOT dragging */
function paintSeek(v) { $('#seek').style.setProperty('--fill', (v / 10) + '%'); }
const seekEl = $('#seek');
const startSeek = () => { if (!seekEl.disabled) seeking = true; };
seekEl.addEventListener('pointerdown', startSeek);
seekEl.addEventListener('touchstart', startSeek, { passive: true });
seekEl.addEventListener('input', () => {
  if (!isFinite(audio.duration)) return;
  seeking = true; paintSeek(seekEl.value);
  $('#cur').textContent = fmt(audio.duration * seekEl.value / 1000);
});
seekEl.addEventListener('change', () => {
  if (isFinite(audio.duration)) seekTo(audio.duration * seekEl.value / 1000);
  seeking = false;
});
['pointercancel', 'touchcancel'].forEach(e => seekEl.addEventListener(e, () => { seeking = false; }));

function setPlayIcon(playing) {
  $('#playUse').setAttribute('href', playing ? '#i-pause' : '#i-play');
  $('#btnPlay').setAttribute('aria-label', playing ? 'Pause' : 'Play');
  $('#app').classList.toggle('playing', playing);
}
audio.addEventListener('loadedmetadata', () => {
  seekEl.disabled = !isFinite(audio.duration) || audio.duration <= 0;
  $('#dur').textContent = fmt(audio.duration);
  const t = tracks[current];
  if (t && isFinite(audio.duration)) t.duration = audio.duration;
  pushPosition();
});
audio.addEventListener('timeupdate', () => {
  if (seeking || !isFinite(audio.duration) || !audio.duration) return;
  const v = audio.currentTime / audio.duration * 1000;
  seekEl.value = v; paintSeek(v); $('#cur').textContent = fmt(audio.currentTime);
  const now = Date.now(); if (now - lastPos > 5000) pushPosition();
});
audio.addEventListener('play', () => { setPlayIcon(true); syncState('playing'); pushPosition(); ensureNotifyPermission(); });
audio.addEventListener('pause', () => { setPlayIcon(false); syncState('paused'); pushPosition(); });
audio.addEventListener('seeked', pushPosition);
audio.addEventListener('ended', () => next(true));
audio.addEventListener('error', () => {
  if (!audio.getAttribute('src')) return;
  toast('Playback failed. The file may be damaged or unsupported.');
  setPlayIcon(false);
});

/* ---------- Native media session / notification ---------- */
let lastPos = 0, notifAsked = false;
function syncMetadata(t) {
  const m = { title: t.title, artist: t.artist || '', album: t.album || '', artwork: [] };
  try {
    if (MS) MS.setMetadata(m).catch(() => {});
    else if ('mediaSession' in navigator && window.MediaMetadata) navigator.mediaSession.metadata = new MediaMetadata(m);
  } catch (e) { /* media session unavailable */ }
}
function syncState(state) {
  try {
    if (MS) MS.setPlaybackState({ playbackState: state }).catch(() => {});
    else if ('mediaSession' in navigator) navigator.mediaSession.playbackState = state;
  } catch (e) { /* ignore */ }
}
function pushPosition() {
  lastPos = Date.now();
  if (!isFinite(audio.duration) || !audio.duration) return;
  const o = { duration: audio.duration, position: Math.min(audio.currentTime, audio.duration), playbackRate: audio.playbackRate || 1 };
  try {
    if (MS) MS.setPositionState(o).catch(() => {});
    else if ('mediaSession' in navigator && navigator.mediaSession.setPositionState) navigator.mediaSession.setPositionState(o);
  } catch (e) { /* ignore */ }
}
function registerActions() {
  const acts = {
    play, pause, previoustrack: prev, nexttrack: () => next(false),
    seekbackward: d => seekBy(-(d && d.seekOffset || 10)),
    seekforward: d => seekBy(d && d.seekOffset || 10),
    seekto: d => seekTo(d && d.seekTime),
    stop: () => { pause(); audio.currentTime = 0; }
  };
  Object.keys(acts).forEach(a => {
    try {
      if (MS) MS.setActionHandler({ action: a }, acts[a]).catch(() => {});
      else if ('mediaSession' in navigator) navigator.mediaSession.setActionHandler(a, acts[a]);
    } catch (e) { /* action unsupported */ }
  });
}
async function ensureNotifyPermission() {
  if (!native || notifAsked) return;
  notifAsked = true;
  try {
    const LN = Cap.Plugins.LocalNotifications;
    const st = await LN.checkPermissions();
    if (st.display !== 'granted') {
      const r = await LN.requestPermissions();
      if (r.display !== 'granted') toast('Allow notifications to see playback controls outside the app.');
    }
  } catch (e) { /* permission API unavailable */ }
}

/* ---------- Wiring ---------- */
function pickAudio() { $('#fileAudio').value = ''; $('#fileAudio').click(); }
$('#btnAdd').onclick = pickAudio; $('#btnAdd2').onclick = pickAudio;
$('#fileAudio').addEventListener('change', e => addFiles(e.target.files).catch(() => toast('File selection failed.')));
$('#btnPlay').onclick = toggle; $('#btnNext').onclick = () => next(false); $('#btnPrev').onclick = prev;
$('#btnShuffle').onclick = e => {
  shuffle = !shuffle; e.currentTarget.setAttribute('aria-pressed', shuffle); toast('Shuffle ' + (shuffle ? 'on' : 'off'));
};
$('#btnRepeat').onclick = e => {
  repeat = (repeat + 1) % 3; const b = e.currentTarget;
  b.setAttribute('aria-pressed', repeat > 0); b.classList.toggle('one', repeat === 2);
  b.setAttribute('aria-label', ['Repeat off', 'Repeat all', 'Repeat one'][repeat]);
  toast(['Repeat off', 'Repeat all', 'Repeat one'][repeat]);
};
$('#btnLibrary').onclick = () => openPanel('library');
$('#btnSettings').onclick = () => openPanel('drawer');
$('#veil').onclick = closePanels;
document.querySelectorAll('[data-close]').forEach(b => b.onclick = closePanels);
$('#list').addEventListener('click', e => {
  const btn = e.target.closest('button[data-act]'); if (!btn) return;
  const i = +btn.closest('li').dataset.i;
  if (btn.dataset.act === 'remove') removeTrack(i);
  else { if (i === current) toggle(); else { if (current >= 0) history.push(current); loadTrack(i, true); } }
});

/* theme controls */
$('#sAccent').oninput = e => change({ accent: e.target.value });
$('#sGlass').oninput = e => change({ glass: e.target.value });
$('#sOpacity').oninput = e => change({ opacity: +e.target.value });
$('#sBlur').oninput = e => change({ blur: +e.target.value });
$('#sRadius').oninput = e => change({ radius: +e.target.value });
$('#sLite').onchange = e => change({ lite: e.target.checked });
const walls = $('#walls');
Object.keys(WALLS).forEach(k => {
  const b = document.createElement('button'); b.dataset.w = k; b.style.backgroundImage = WALLS[k];
  b.setAttribute('aria-label', 'Wallpaper ' + k.slice(1)); b.onclick = () => change({ wallpaper: k }); walls.append(b);
});
$('#btnWallCustom').onclick = () => { $('#fileWall').value = ''; $('#fileWall').click(); };
$('#fileWall').addEventListener('change', e => {
  const f = e.target.files[0]; if (!f) return;
  if (!/^image\//.test(f.type)) { toast('Please choose an image file.'); return; }
  const img = new Image(), url = URL.createObjectURL(f);
  img.onload = () => {
    const sc = Math.min(1, 1280 / Math.max(img.width, img.height)), c = document.createElement('canvas');
    c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url);
    try { localStorage.setItem(WALL_KEY, c.toDataURL('image/jpeg', 0.8)); change({ wallpaper: 'custom' }); }
    catch (err) { toast('Wallpaper is too large to save.'); }
  };
  img.onerror = () => { URL.revokeObjectURL(url); toast('That image could not be loaded.'); };
  img.src = url;
});
$('#btnExport').onclick = async () => {
  const text = JSON.stringify(settings, null, 2); $('#json').value = text;
  try { await navigator.clipboard.writeText(text); toast('Settings copied to clipboard.'); } catch (e) { toast('Settings shown below. Copy them manually.'); }
};
$('#btnImport').onclick = () => {
  let parsed;
  try { parsed = JSON.parse($('#json').value); } catch (e) { toast('That is not valid JSON.'); return; }
  const clean = sanitize(parsed);
  if (!Object.keys(clean).length) { toast('No valid theme settings found.'); return; }
  if (clean.wallpaper === 'custom' && !localStorage.getItem(WALL_KEY)) delete clean.wallpaper;
  change(clean); toast('Settings imported.');
};
$('#btnReset').onclick = () => { settings = { ...DEFAULTS }; saveSettings(); applySettings(); toast('Settings reset.'); };
document.addEventListener('visibilitychange', () => { if (!document.hidden) pushPosition(); });

/* ---------- Boot ---------- */
loadSettings(); applySettings(); registerActions(); loadLibrary();
})();
