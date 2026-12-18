// ---------------------------------------------------------------------------
// Cúmulo estelar
// Cada juego completado es un astro en tu galaxia. Todo se guarda en
// localStorage del navegador (misma clave que la versión anterior, así que
// tus juegos ya guardados aparecen solos). Los datos quedan solo en ESTE
// navegador/dispositivo, no se sincronizan ni se comparten.
// ---------------------------------------------------------------------------

const STORAGE_KEY = 'juegos-completados:v1';

let games = [];
let editingId = null;
let pendingCoverDataUrl = null;
let currentRating = 0;

let view = 'sky';
let selectedId = null;
let bornId = null;
let needsFit = true;
let userMoved = false;
let layoutPos = new Map();
let layoutBounds = null;
const bodyEls = new Map(); // id del juego -> botón .body
const astroEls = new Map(); // id del juego -> contenedor .astro
const nodes = new Map();    // id -> estado de movimiento orbital
let nodeList = [];          // en orden: primero los contenedores, luego lo que contienen
let ringEls = [];           // anillos punteados que siguen a su astro
let T = 0;                  // reloj de las órbitas, en segundos
let hoverPause = false;     // las órbitas se detienen mientras apuntas a un astro
const REDUCE_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let layoutParent = new Map(); // id -> id del astro que lo contiene (si está dentro de uno)
const cam = { x: 0, y: 0, s: 1 };

const APP_NAME = 'Cúmulo estelar';
document.title = APP_NAME;
const brandTitle = document.querySelector('.brand h1');
if(brandTitle) brandTitle.textContent = APP_NAME;

// ---- app instalable (PWA) ----
// Si tu index.html ya trae estas etiquetas, aquí solo se completan las que falten.
(function setupPwa(){
  const head = document.head;
  const ensure = (selector, make) => { if(!head.querySelector(selector)) head.appendChild(make()); };
  const el = (tag, attrs) => { const n = document.createElement(tag); Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v)); return n; };
  ensure('link[rel="manifest"]', () => el('link', { rel: 'manifest', href: 'manifest.webmanifest' }));
  ensure('meta[name="theme-color"]', () => el('meta', { name: 'theme-color', content: '#0A0C1F' }));
  ensure('link[rel="apple-touch-icon"]', () => el('link', { rel: 'apple-touch-icon', href: 'icons/apple-touch-icon.png' }));
  ensure('meta[name="apple-mobile-web-app-capable"]', () => el('meta', { name: 'apple-mobile-web-app-capable', content: 'yes' }));
  ensure('meta[name="apple-mobile-web-app-title"]', () => el('meta', { name: 'apple-mobile-web-app-title', content: 'Cúmulo' }));
  ensure('meta[name="apple-mobile-web-app-status-bar-style"]', () => el('meta', { name: 'apple-mobile-web-app-status-bar-style', content: 'black-translucent' }));
  // el service worker solo funciona en https:// o en localhost (no al abrir el archivo directo)
  if('serviceWorker' in navigator && location.protocol !== 'file:'){
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch((err) => console.warn('No se pudo registrar el service worker', err));
    });
  }
})();

// logo nuevo: un cúmulo de estrellas alrededor de una estrella central
const LOGO_INNER = `<defs>
<linearGradient id="cl-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#C4B2FF"/><stop offset="1" stop-color="#5B7BFF"/></linearGradient>
</defs>
<path d="M32 4 L39 25 L60 32 L39 39 L32 60 L25 39 L4 32 L25 25 Z" fill="url(#cl-g)"/>
<circle cx="51" cy="13" r="5.5" fill="#C4B2FF"/>
<circle cx="13" cy="51" r="4" fill="#7C9CFF"/>`;
(function setLogo(){
  const brand = document.querySelector('.brand');
  if(!brand) return;
  const ns = 'http://www.w3.org/2000/svg';
  const logo = document.createElementNS(ns, 'svg');
  logo.setAttribute('class', 'logo');
  logo.setAttribute('viewBox', '0 0 64 64');
  logo.setAttribute('role', 'img');
  logo.setAttribute('aria-label', APP_NAME);
  logo.innerHTML = LOGO_INNER;
  const old = brand.querySelector('.logo');
  if(old) old.replaceWith(logo); else brand.prepend(logo);

  // el mismo logo como ícono de la pestaña
  const full = '<svg xmlns="' + ns + '" viewBox="0 0 64 64">' + LOGO_INNER + '</svg>';
  let fav = document.querySelector('link[rel~="icon"]');
  if(!fav){ fav = document.createElement('link'); fav.rel = 'icon'; document.head.appendChild(fav); }
  fav.type = 'image/svg+xml';
  fav.href = 'data:image/svg+xml,' + encodeURIComponent(full);
})();

const $ = (id) => document.getElementById(id);
const gridWrap = $('gridWrap');
const countLabel = $('countLabel');
const statusBanner = $('statusBanner');
const overlay = $('overlay');
const searchBox = $('searchBox');
const sky = $('sky');
const world = $('world');
const bodiesEl = $('bodies');
const linesEl = $('lines');
const skyTip = $('skyTip');
const detail = $('detail');

// ---- constantes de la galaxia ----
const SPACING = 120;                    // separación de la espiral
const GOLDEN = 2.399963229728653;       // ángulo áureo en radianes
const TONES = ['#8B7CFF', '#A58CFF', '#6AA8FF', '#5B7BFF', '#B98CFF'];
const NO_PLATFORM_TONE = '#B9B6F2';
const MOD_TONE = '#C27CF0';
const SIZES = { 0: 9, 1: 11, 2: 15, 3: 36, 4: 46, 5: 60 };
// astros libres: soles, planetas y estrellas sin juego, para agrupar
const CUSTOM_SIZES = { sun: 90, planet: 52, star: 20 };
const CUSTOM_COLORS = { sun: '#C4B2FF', planet: '#6AA8FF', star: '#E6E4FF' };
const CUSTOM_NAMES = { sun: 'Sol', planet: 'Planeta', star: 'Estrella' };
const SWATCHES = ['#C4B2FF', '#A58CFF', '#8B7CFF', '#C27CF0', '#6AA8FF', '#5B7BFF', '#7FD0FF', '#E6E4FF'];

// ---- almacenamiento ----
// Los datos viven en IndexedDB (cientos de MB de espacio). Si el navegador no
// lo permite se usa localStorage (unos 5 MB) como respaldo. Los datos de la
// versión anterior se migran solos la primera vez.
const DB_NAME = 'bitacora-estelar'; // nombre interno: no se cambia para conservar tus juegos guardados
const DB_STORE = 'kv';
const DB_KEY = 'games';
let useIdb = false;
let dbPromise = null;

function idbOpen(){
  if(!dbPromise){
    dbPromise = new Promise((resolve, reject) => {
      if(!window.indexedDB){ reject(new Error('sin indexedDB')); return; }
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(DB_STORE);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.onblocked = () => reject(new Error('bloqueada'));
    });
  }
  return dbPromise;
}
async function idbGet(key = DB_KEY){
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const q = db.transaction(DB_STORE).objectStore(DB_STORE).get(key);
    q.onsuccess = () => resolve(q.result);
    q.onerror = () => reject(q.error);
  });
}
async function idbSet(val, key = DB_KEY){
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).put(val, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

async function idbDel(key){
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

// reduce una imagen (URL, data URL o blob URL) a un JPEG liviano
function shrinkImage(src, maxSide = 480, quality = 0.82){
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, maxSide / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * k));
      const h = Math.max(1, Math.round(img.height * k));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const x = c.getContext('2d');
      x.fillStyle = '#12163A';
      x.fillRect(0, 0, w, h);
      x.drawImage(img, 0, 0, w, h);
      resolve(c.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => reject(new Error('imagen ilegible'));
    img.src = src;
  });
}

async function loadGames(){
  await loadSkiesMeta();
  if(currentSkyId !== 'main'){
    games = await readSky(currentSkyId);
    return;
  }
  let stored = null;
  let idbOk = true;
  try{
    stored = await idbGet();
  }catch(e){
    idbOk = false;
    console.warn('IndexedDB no disponible, usando localStorage', e);
  }
  if(Array.isArray(stored)){
    games = stored;
    useIdb = true;
    return;
  }

  // primera vez con esta versión: se leen los datos del almacenamiento anterior
  let legacy = [];
  try{
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    legacy = Array.isArray(parsed) ? parsed : [];
  }catch(e){
    console.error('No se pudo leer localStorage', e);
    showStatus('No se pudo leer tu colección guardada. Puede que el almacenamiento del navegador esté deshabilitado o dañado.');
  }
  games = legacy;

  // las carátulas subidas a mano y muy pesadas se reducen una sola vez
  for(const g of games){
    if(g.cover && g.cover.startsWith('data:') && g.cover.length > 90000){
      try{ g.cover = await shrinkImage(g.cover); }
      catch(e){ console.warn('No se pudo reducir una carátula', e); }
    }
  }

  if(idbOk){
    try{
      await idbSet(games);
      const check = await idbGet();
      if(Array.isArray(check) && check.length === games.length){
        useIdb = true;
        try{ localStorage.removeItem(STORAGE_KEY); }catch(e){}
      }
    }catch(e){
      console.warn('No se pudo migrar a IndexedDB', e);
    }
  }
  if(!useIdb && games.length){
    await saveGames(); // al menos guarda las carátulas ya reducidas
  }
}

// ---- aviso de espacio ----
function fmtBytes(n){
  const f = (v) => v.toLocaleString('es-ES', { maximumFractionDigits: v >= 100 ? 0 : 1 });
  if(n >= 1024 ** 3) return f(n / 1024 ** 3) + ' GB';
  if(n >= 1024 ** 2) return f(n / 1024 ** 2) + ' MB';
  if(n >= 1024) return f(n / 1024) + ' KB';
  return n + ' B';
}

async function updateStorageInfo(){
  const box = $('storage');
  if(!box) return;
  let mine = 0, covers = 0;
  try{
    mine = new Blob([JSON.stringify(games)]).size;
    covers = games.reduce((sum, g) => sum + (g.cover && g.cover.startsWith('data:') ? g.cover.length : 0), 0);
  }catch(e){ /* sin medida */ }

  let quota = 0, usage = 0;
  if(useIdb && navigator.storage && navigator.storage.estimate){
    try{
      const est = await navigator.storage.estimate();
      quota = est.quota || 0; usage = est.usage || 0;
    }catch(e){ /* el navegador no da la cifra */ }
  }
  if(!quota){
    // respaldo con localStorage: el tope es de unos 5 MB
    quota = 5 * 1024 * 1024;
    usage = mine;
  }

  const pct = Math.min(100, usage / quota * 100);
  const free = Math.max(0, quota - usage);
  const low = pct >= 80;
  $('storageFill').style.width = Math.max(pct, mine ? 1 : 0) + '%';
  box.classList.toggle('low', low);
  box.hidden = false;
  $('storageText').textContent =
    `Tu bitácora ocupa ${fmtBytes(mine)}` +
    (covers > 0 ? ` (carátulas subidas: ${fmtBytes(covers)})` : '') +
    `. Espacio libre en el navegador: ${fmtBytes(free)}.` +
    (low ? ' Queda poco espacio.' : '');
  box.querySelector('[role=progressbar]').setAttribute('aria-valuenow', Math.round(pct));

  if(low){
    showStatus(`Te queda poco espacio en el navegador (${fmtBytes(free)} libres). Usa carátulas más livianas o apaga algún astro que ya no necesites antes de seguir añadiendo.`);
  }
}

async function saveGames(){
  if(useIdb){
    try{
      await idbSet(games, skyKey(currentSkyId));
      touchSkyMeta();
      updateStorageInfo();
      return true;
    }catch(e){
      console.error('No se pudo guardar en IndexedDB', e);
      showStatus('No se pudo guardar el cambio. Puede que el almacenamiento del navegador esté lleno o bloqueado.');
      return false;
    }
  }
  try{
    localStorage.setItem(lsKey(currentSkyId), JSON.stringify(games));
    touchSkyMeta();
    updateStorageInfo();
    return true;
  }catch(e){
    console.error('No se pudo guardar en localStorage', e);
    showStatus('No se pudo guardar: el almacenamiento del navegador está lleno. Prueba con una carátula más liviana o apaga algún juego antiguo.');
    return false;
  }
}

function showStatus(msg){
  statusBanner.style.display = 'block';
  statusBanner.textContent = msg;
}
function hideStatus(){ statusBanner.style.display = 'none'; }

// ---- utilidades ----
function starString(n){
  n = n || 0;
  return '★★★★★'.slice(0, n) + '☆☆☆☆☆'.slice(0, 5 - n);
}

function escapeHtml(s){
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function normPlatform(p){ return (p || '').trim().toLowerCase(); }

function hashStr(s){
  let h = 0;
  for(let i = 0; i < s.length; i++){ h = (h * 31 + s.charCodeAt(i)) >>> 0; }
  return h;
}

function baseOf(g){
  return g.isMod && g.baseGameId ? games.find(x => x.id === g.baseGameId) || null : null;
}
function isMoon(g){
  const b = baseOf(g);
  return !!(b && !b.isMod);
}

function toneOf(g){
  if(g.custom) return g.color || CUSTOM_COLORS[g.custom] || CUSTOM_COLORS.sun;
  if(g.isMod) return MOD_TONE;
  const p = normPlatform(g.platform);
  if(!p) return NO_PLATFORM_TONE;
  return TONES[hashStr(p) % TONES.length];
}
// el color de una luna o mod es rosa; el de su plataforma se usa en la ficha
function platformTone(g){
  const p = normPlatform(g.platform);
  return p ? TONES[hashStr(p) % TONES.length] : NO_PLATFORM_TONE;
}

// ---- jerarquía de astros libres ----
function parentOf(g){
  if(!g.parentId) return null;
  const p = games.find(x => x.id === g.parentId);
  return p && p.custom ? p : null;
}
function ancestorsOf(g){
  const out = [];
  const seen = new Set([g.id]);
  let p = parentOf(g);
  while(p && !seen.has(p.id)){ out.push(p); seen.add(p.id); p = parentOf(p); }
  return out;
}
function descendantsOf(id){
  const out = new Set();
  const stack = [id];
  while(stack.length){
    const cur = stack.pop();
    games.forEach(x => {
      if(x.parentId === cur && !out.has(x.id)){ out.add(x.id); stack.push(x.id); }
    });
  }
  return out;
}
function membersOf(id){
  return games.filter(x => x.parentId === id && !isMoon(x));
}

function kindOf(g, moon){
  if(moon) return 'moon';
  if(g.custom) return g.custom; // 'sun' | 'planet' | 'star'
  const r = g.rating || 0;
  if(r >= 5) return 'giant';
  if(r >= 3) return 'planet';
  return 'star';
}

function kindLabel(g){
  if(g.custom){
    const n = membersOf(g.id).length;
    return CUSTOM_NAMES[g.custom] + (n ? ` con ${n} astro${n === 1 ? '' : 's'}` : ' vacío');
  }
  const b = baseOf(g);
  if(g.isMod && b && !b.isMod) return 'Luna de ' + b.title;
  if(g.isMod) return 'Mod sin juego base en tu galaxia';
  const r = g.rating || 0;
  if(r >= 5) return 'Planeta con anillos';
  if(r >= 3) return 'Planeta';
  if(r >= 1) return 'Estrella';
  return 'Estrella sin valorar';
}

function dateLabel(g){
  return g.date ? new Date(g.date + 'T00:00:00').toLocaleDateString('es-ES', { year:'numeric', month:'short', day:'numeric' }) : '';
}

function matches(g){
  const q = searchBox.value.trim().toLowerCase();
  const typeFilter = $('typeFilter').value;
  const hit = x => (x.title || '').toLowerCase().includes(q) || (x.platform || '').toLowerCase().includes(q);
  // también coincide si el nombre de su sol o planeta coincide (ej: buscar una saga)
  const okQuery = !q || hit(g) || ancestorsOf(g).some(hit);
  const okType = typeFilter === 'all'
    || (typeFilter === 'mods' && g.isMod)
    || (typeFilter === 'games' && !g.isMod && !g.custom)
    || (typeFilter === 'custom' && g.custom);
  return okQuery && okType;
}

// si una carátula no carga, se quita la imagen y queda el fondo estelar
document.addEventListener('error', (e) => {
  if(e.target.tagName === 'IMG' && e.target.hasAttribute('data-cover')) e.target.remove();
}, true);

// ---- fondo de estrellas ----
(function starfield(){
  const cv = $('starfield');
  const ctx = cv.getContext('2d');
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const COLORS = ['255,255,255', '255,255,255', '255,255,255', '180,170,255', '140,170,255', '200,160,255'];
  let W, H, stars = [], shoot = null, nextShoot = 6000;

  function build(){
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    cv.width = W * dpr; cv.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = Math.round(W * H / 5500);
    stars = Array.from({ length: n }, () => ({
      x: Math.random() * W, y: Math.random() * H,
      r: 0.3 + Math.random() * 1.0,
      a: 0.3 + Math.random() * 0.6,
      sp: 0.5 + Math.random() * 1.6,
      ph: Math.random() * Math.PI * 2,
      c: COLORS[Math.floor(Math.random() * COLORS.length)]
    }));
    if(reduce) draw(0);
  }

  function draw(t){
    ctx.clearRect(0, 0, W, H);
    for(const s of stars){
      const a = reduce ? s.a : s.a * (0.65 + 0.35 * Math.sin(t / 1000 * s.sp + s.ph));
      ctx.fillStyle = `rgba(${s.c},${a.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    if(!reduce){
      if(!shoot && t > nextShoot){
        shoot = { x: W * (0.4 + Math.random() * 0.6), y: Math.random() * H * 0.35,
                  vx: -(600 + Math.random() * 300), vy: 260 + Math.random() * 140, t0: t };
      }
      if(shoot){
        const k = (t - shoot.t0) / 1000;
        if(k > 0.9){
          shoot = null;
          nextShoot = t + 14000 + Math.random() * 14000;
        }else{
          const hx = shoot.x + shoot.vx * k, hy = shoot.y + shoot.vy * k;
          const tx = hx - shoot.vx * 0.14, ty = hy - shoot.vy * 0.14;
          const grad = ctx.createLinearGradient(hx, hy, tx, ty);
          const fade = 1 - k / 0.9;
          grad.addColorStop(0, `rgba(255,255,255,${(0.9 * fade).toFixed(3)})`);
          grad.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.strokeStyle = grad;
          ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(tx, ty); ctx.stroke();
        }
      }
    }
  }

  function loop(t){ draw(t); requestAnimationFrame(loop); }
  build();
  if(!reduce) requestAnimationFrame(loop);
  window.addEventListener('resize', build);
})();

// ---- distribución de la galaxia ----
// Un astro libre (sol, planeta, estrella) puede contener juegos y otros astros,
// que se colocan en anillos a su alrededor. Los sistemas sueltos se reparten
// por una espiral de girasol: lo más antiguo al centro, lo más reciente fuera.
const KEY_OF = g => (g.date || (g.createdAt || '').slice(0, 10) || '9999') + '|' + (g.createdAt || '');

function sizeOf(g){
  return g.custom ? (CUSTOM_SIZES[g.custom] || 40) : SIZES[Math.max(0, Math.min(5, g.rating || 0))];
}

// radio que ocupa un astro (con sus lunas y espacio para la etiqueta)
function selfReach(g, moonCount){
  const size = sizeOf(g);
  const kind = kindOf(g, false);
  let reach = size / 2;
  if(kind === 'sun') reach = size * 0.72;
  else if(kind === 'star') reach = size * 1.4;
  else if(kind === 'giant') reach = size * 0.95;
  if(moonCount) reach = Math.max(reach, size / 2 + 17 + (moonCount - 1) * 15 + 10);
  return reach + 14;
}

function computeLayout(){
  const byId = new Map(games.map(g => [g.id, g]));
  const moons = new Map();
  const kids = new Map();
  const roots = [];
  const moonIds = new Set();
  games.forEach(g => {
    const b = g.isMod && g.baseGameId ? byId.get(g.baseGameId) : null;
    if(b && !b.isMod && !b.custom){
      if(!moons.has(b.id)) moons.set(b.id, []);
      moons.get(b.id).push(g);
      moonIds.add(g.id);
      return;
    }
    const par = g.parentId ? byId.get(g.parentId) : null;
    if(par && par.custom && par.id !== g.id){
      if(!kids.has(par.id)) kids.set(par.id, []);
      kids.get(par.id).push(g);
    }else{
      roots.push(g);
    }
  });

  const keyMemo = new Map();
  function subKey(g, seen){
    if(keyMemo.has(g.id)) return keyMemo.get(g.id);
    const sn = new Set(seen).add(g.id);
    let k = KEY_OF(g);
    (kids.get(g.id) || []).forEach(c => {
      if(sn.has(c.id)) return;
      const ck = subKey(c, sn);
      if(ck < k) k = ck;
    });
    keyMemo.set(g.id, k);
    return k;
  }

  // sistema de un astro: sus hijos en anillos concéntricos
  function build(g, seen){
    const sn = new Set(seen).add(g.id);
    const selfR = selfReach(g, (moons.get(g.id) || []).length);
    const list = (kids.get(g.id) || []).filter(c => !sn.has(c.id));
    if(!list.length) return { g, reach: selfR, subs: [], rings: [] };
    list.sort((a, b) => subKey(a, sn).localeCompare(subKey(b, sn)));
    const subs = list.map(c => build(c, sn));
    const GAP = 20;
    const autoSubs = subs.filter(sb => !sb.g.off); // los movidos a mano no entran en los anillos
    const queue = [...autoSubs].sort((a, b) => b.reach - a.reach);
    const rings = [];
    let inner = selfR + GAP;
    while(queue.length){
      const k = queue[0].reach;
      const r = inner + k;
      const n = Math.max(1, Math.floor(Math.PI / Math.asin(Math.min(1, (k + GAP / 2) / r))));
      const take = queue.splice(0, n);
      take.sort((a, b) => subs.indexOf(a) - subs.indexOf(b));
      const off = rings.length * 0.7 - Math.PI / 2;
      take.forEach((sub, i) => {
        const a = off + i * 2 * Math.PI / take.length;
        sub.dx = Math.cos(a) * r;
        sub.dy = Math.sin(a) * r;
      });
      rings.push(r);
      inner = r + k + GAP;
    }
    let reach = autoSubs.length ? inner - GAP : selfR;
    subs.forEach(sb => {
      if(!sb.g.off) return;
      sb.dx = sb.g.off.x; sb.dy = sb.g.off.y;
      reach = Math.max(reach, Math.hypot(sb.dx, sb.dy) + sb.reach);
    });
    return { g, reach, subs, rings };
  }

  const pos = new Map();
  const parents = new Map();
  const order = [];
  const ringList = [];
  const topLevel = [];
  const placed = [];
  let j = 0;
  const C = 30;

  function emit(sys, x, y, parentId){
    pos.set(sys.g.id, { x, y });
    if(parentId) parents.set(sys.g.id, parentId);
    order.push(sys.g);
    sys.rings.forEach(r => ringList.push({ x, y, r, tone: toneOf(sys.g), id: sys.g.id }));
    sys.subs.forEach(sub => emit(sub, x + sub.dx, y + sub.dy, sys.g.id));
  }

  function placeRoot(g){
    const sys = build(g, new Set());
    let x = 0, y = 0;
    if(g.manual){
      x = g.manual.x; y = g.manual.y; // colocado a mano
    }else{
      for(;; j++){
        const r = C * Math.sqrt(j), t = j * GOLDEN;
        x = Math.cos(t) * r; y = Math.sin(t) * r;
        if(placed.every(q => Math.hypot(q.x - x, q.y - y) >= q.reach + sys.reach + 10)) break;
      }
    }
    placed.push({ x, y, reach: sys.reach });
    topLevel.push(g);
    emit(sys, x, y);
  }

  roots.sort((a, b) => subKey(a, new Set()).localeCompare(subKey(b, new Set())));
  // primero los colocados a mano, para que el resto se reparta evitándolos
  roots.filter(g => g.manual).forEach(placeRoot);
  roots.filter(g => !g.manual).forEach(placeRoot);
  // por si quedó algo atrapado en una referencia circular
  games.forEach(g => { if(!pos.has(g.id) && !moonIds.has(g.id)) placeRoot(g); });

  let bounds = null;
  if(placed.length){
    bounds = {
      minX: Math.min(...placed.map(q => q.x - q.reach)),
      maxX: Math.max(...placed.map(q => q.x + q.reach)),
      minY: Math.min(...placed.map(q => q.y - q.reach)),
      maxY: Math.max(...placed.map(q => q.y + q.reach))
    };
  }
  return { order, moons, pos, parents, rings: ringList, topLevel, bounds };
}

// árbol de expansión mínima (Prim) para dibujar constelaciones sin cruces raros
function mst(pts){
  const n = pts.length;
  const inT = Array(n).fill(false), dist = Array(n).fill(Infinity), from = Array(n).fill(-1);
  const edges = [];
  dist[0] = 0;
  for(let k = 0; k < n; k++){
    let u = -1;
    for(let i = 0; i < n; i++) if(!inT[i] && (u < 0 || dist[i] < dist[u])) u = i;
    inT[u] = true;
    if(from[u] >= 0) edges.push([from[u], u]);
    for(let v = 0; v < n; v++){
      if(inT[v]) continue;
      const d = Math.hypot(pts[u].x - pts[v].x, pts[u].y - pts[v].y);
      if(d < dist[v]){ dist[v] = d; from[v] = u; }
    }
  }
  return edges;
}

function makeBody(g, kind, size, tone){
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'body ' + kind;
  b.dataset.id = g.id;
  b.style.setProperty('--size', size + 'px');
  b.style.setProperty('--tone', tone);
  const aria = g.custom ? `${g.title}, ${CUSTOM_NAMES[g.custom].toLowerCase()}`
    : g.title + (g.rating ? `, ${g.rating} de 5 estrellas` : '');
  b.setAttribute('aria-label', aria);
  if(kind === 'star'){
    b.innerHTML = '<span class="flare"></span><span class="flare v"></span><span class="core"></span>';
  }else{
    if(kind === 'sun') b.insertAdjacentHTML('beforeend', '<span class="corona"></span>');
    if(kind === 'giant') b.insertAdjacentHTML('beforeend', '<span class="ring"></span>');
    const orb = document.createElement('span');
    orb.className = 'orb';
    if(g.cover){
      const img = document.createElement('img');
      img.src = g.cover;
      img.alt = '';
      img.draggable = false;
      img.loading = 'lazy';
      img.setAttribute('data-cover', '');
      orb.appendChild(img);
    }
    b.appendChild(orb);
    if(kind === 'giant') b.insertAdjacentHTML('beforeend', '<span class="ring front"></span>');
  }
  bodyEls.set(g.id, b);
  return b;
}

function renderSky(){
  const L = computeLayout();
  layoutPos = L.pos;
  layoutParent = L.parents;
  astroEls.clear();
  bodiesEl.innerHTML = '';
  linesEl.innerHTML = '';
  bodyEls.clear();

  const NS = 'http://www.w3.org/2000/svg';
  const gSys = document.createElementNS(NS, 'g');
  gSys.setAttribute('class', 'sys');
  const gConst = document.createElementNS(NS, 'g');
  gConst.setAttribute('class', 'const');
  linesEl.appendChild(gSys);
  linesEl.appendChild(gConst);

  // anillos de cada sistema
  ringEls = [];
  L.rings.forEach(r => {
    const c = document.createElementNS(NS, 'circle');
    c.setAttribute('cx', r.x); c.setAttribute('cy', r.y); c.setAttribute('r', r.r);
    c.setAttribute('stroke', r.tone);
    gSys.appendChild(c);
    ringEls.push({ el: c, id: r.id });
  });
  nodes.clear();
  nodeList = [];
  hoverPause = false; // al reconstruir la galaxia se pierde el astro que estaba bajo el cursor

  L.order.forEach(g => {
    const p = L.pos.get(g.id);
    const kind = kindOf(g, false);
    const size = sizeOf(g);
    const astro = document.createElement('div');
    astro.className = 'astro' + (g.id === bornId ? ' born' : '');
    astro.style.setProperty('--lsize', size + 'px');
    astro.appendChild(makeBody(g, kind, size, toneOf(g)));

    const label = document.createElement('span');
    label.className = 'label' + (g.custom ? ' custom ' + g.custom : '');
    label.textContent = g.title;
    astro.appendChild(label);

    (L.moons.get(g.id) || []).forEach((m, i) => {
      const R = size / 2 + 17 + i * 15;
      const dur = 14 + i * 5;
      const orbit = document.createElement('div');
      orbit.className = 'orbit';
      orbit.style.setProperty('--r', R + 'px');
      orbit.style.setProperty('--dur', dur + 's');
      orbit.style.setProperty('--delay', (-(i * 4.7 + (hashStr(m.id) % 10))) + 's');
      orbit.style.setProperty('--phase', ((i * 137 + 40) % 360) + 'deg');
      orbit.appendChild(makeBody(m, 'moon', 16, MOD_TONE));
      astro.appendChild(orbit);
    });

    astroEls.set(g.id, astro);
    const pid = L.parents.get(g.id) || null;
    const node = { id: g.id, el: astro, parent: pid, x0: p.x, y0: p.y, x: p.x, y: p.y, fixed: null, sx: null, sy: null };
    if(pid){
      const pp = L.pos.get(pid);
      node.r = Math.hypot(p.x - pp.x, p.y - pp.y);
      node.a0 = Math.atan2(p.y - pp.y, p.x - pp.x);
      node.w = omegaFor(pid, node.r);
    }
    nodes.set(g.id, node);
    nodeList.push(node);
    bodiesEl.appendChild(astro);
  });

  layoutBounds = L.bounds;

  // constelaciones: juegos sueltos de la misma plataforma unidos por líneas finas
  const groups = new Map();
  L.topLevel.forEach(g => {
    const p = normPlatform(g.platform);
    if(!p || g.isMod || g.custom) return;
    if(!groups.has(p)) groups.set(p, []);
    groups.get(p).push(g);
  });
  groups.forEach(arr => {
    if(arr.length < 2) return;
    const pts = arr.map(g => L.pos.get(g.id));
    const tone = toneOf(arr[0]);
    mst(pts).forEach(([a, b]) => {
      if(Math.hypot(pts[a].x - pts[b].x, pts[a].y - pts[b].y) > 420) return;
      const ln = document.createElementNS(NS, 'line');
      ln.setAttribute('x1', pts[a].x); ln.setAttribute('y1', pts[a].y);
      ln.setAttribute('x2', pts[b].x); ln.setAttribute('y2', pts[b].y);
      ln.setAttribute('stroke', tone);
      gConst.appendChild(ln);
    });
  });

  // leyenda de plataformas
  const seen = new Map();
  games.forEach(g => {
    const p = normPlatform(g.platform);
    if(p && !g.isMod && !g.custom && !seen.has(p)) seen.set(p, { name: g.platform.trim(), tone: toneOf(g) });
  });
  const list = [...seen.values()];
  $('skyChips').innerHTML = list.slice(0, 8)
    .map(x => `<span class="chip" style="--c:${x.tone}"><i></i>${escapeHtml(x.name)}</span>`).join('')
    + (list.length > 8 ? `<span class="chip">+${list.length - 8}</span>` : '');

  updatePositions();
  $('skyEmpty').hidden = games.length > 0;
  if(selectedId) bodyEls.forEach((b, id) => b.classList.toggle('selected', id === selectedId));
  applyFilterToSky();

  if(needsFit && !$('skyView').hidden) fitView();
}

// ---- órbitas ----
// Lo que está dentro de un sol, planeta o estrella gira a su alrededor. Cada
// astro guarda su distancia y su ángulo inicial; el ángulo avanza con el reloj
// T. Los más lejanos giran más despacio y todos los hijos de un mismo astro
// giran en el mismo sentido, así que entre vecinos nunca chocan.
function omegaFor(parentId, r){
  const dir = hashStr(parentId) % 2 ? 1 : -1;
  return dir * 2 * Math.PI / (35 + r * 0.22);
}

function updatePositions(){
  for(const nd of nodeList){
    let x, y;
    if(nd.fixed){
      x = nd.fixed.x; y = nd.fixed.y;
    }else if(nd.parent){
      const pn = nodes.get(nd.parent);
      const a = nd.a0 + nd.w * T;
      x = pn.x + nd.r * Math.cos(a);
      y = pn.y + nd.r * Math.sin(a);
    }else{
      x = nd.x0; y = nd.y0;
    }
    nd.x = x; nd.y = y;
    if(nd.sx !== x || nd.sy !== y){
      nd.el.style.transform = `translate(${x.toFixed(2)}px,${y.toFixed(2)}px)`;
      nd.sx = x; nd.sy = y;
    }
  }
  for(const r of ringEls){
    const pn = nodes.get(r.id);
    if(pn){
      r.el.setAttribute('cx', pn.x.toFixed(2));
      r.el.setAttribute('cy', pn.y.toFixed(2));
    }
  }
}

let lastTs = null;
function tick(ts){
  if(lastTs !== null && view === 'sky' && !document.hidden){
    const dt = Math.min(0.1, (ts - lastTs) / 1000);
    if(!hoverPause || bodyDrag) T += dt;
  }
  lastTs = ts;
  if(view === 'sky') updatePositions();
  requestAnimationFrame(tick);
}

function applyFilterToSky(){
  bodyEls.forEach((b, id) => {
    const g = games.find(x => x.id === id);
    b.classList.toggle('dim', !!g && !matches(g));
  });
}

// ---- cámara (arrastrar, zoom, pellizco) ----
function applyCam(){
  world.style.transform = `translate(${cam.x}px,${cam.y}px) scale(${cam.s})`;
  sky.classList.toggle('show-labels', cam.s >= 1.15);
  sky.style.setProperty('--s', cam.s);
}

function fitView(){
  const rect = sky.getBoundingClientRect();
  if(!rect.width) return;
  if(!layoutBounds){
    cam.s = 1; cam.x = rect.width / 2; cam.y = rect.height / 2;
  }else{
    const pad = 60;
    const w = Math.max(layoutBounds.maxX - layoutBounds.minX, 1);
    const h = Math.max(layoutBounds.maxY - layoutBounds.minY, 1);
    cam.s = Math.max(0.15, Math.min((rect.width - pad * 2) / w, (rect.height - pad * 2) / h, 1.4));
    const cx = (layoutBounds.minX + layoutBounds.maxX) / 2;
    const cy = (layoutBounds.minY + layoutBounds.maxY) / 2;
    cam.x = rect.width / 2 - cx * cam.s;
    cam.y = rect.height / 2 - cy * cam.s;
  }
  needsFit = false;
  applyCam();
}

function zoomAt(px, py, factor){
  const ns = Math.max(0.12, Math.min(3, cam.s * factor));
  const k = ns / cam.s;
  cam.x = px - (px - cam.x) * k;
  cam.y = py - (py - cam.y) * k;
  cam.s = ns;
  applyCam();
}

function panTo(id){
  const g = games.find(x => x.id === id);
  if(!g) return;
  const b = baseOf(g);
  const p = nodes.get(g.id) || (b && nodes.get(b.id));
  if(!p) return;
  const rect = sky.getBoundingClientRect();
  world.classList.add('flying');
  cam.x = rect.width / 2 - p.x * cam.s;
  cam.y = rect.height / 2 - p.y * cam.s;
  applyCam();
  setTimeout(() => world.classList.remove('flying'), 650);
}

function ensureVisible(id){
  const p = nodes.get(id);
  if(!p) return;
  const rect = sky.getBoundingClientRect();
  const sx = cam.x + p.x * cam.s, sy = cam.y + p.y * cam.s;
  if(sx < 40 || sy < 40 || sx > rect.width - 40 || sy > rect.height - 40) fitView();
}

const ptrs = new Map();
let drag = null, pinch = null, suppressClick = false;
let bodyDrag = null;

// ---- mover astros con el ratón ----
// Un astro suelto guarda su posición absoluta (manual). Uno que está dentro de
// un sol o planeta guarda su desplazamiento respecto a él (off), así que al
// mover el sol se mueve todo lo que contiene.
function startBodyDrag(id){
  const nd = nodes.get(id);
  if(!nd) return;
  bodyDrag = { id, dx: 0, dy: 0, sx: nd.x, sy: nd.y };
  nd.fixed = { x: nd.x, y: nd.y }; // mientras lo arrastras no orbita; lo que contiene sigue girando
  sky.classList.add('dragging-body');
}

function moveBodyDrag(dx, dy){
  if(!bodyDrag) return;
  bodyDrag.dx = dx; bodyDrag.dy = dy;
  const nd = nodes.get(bodyDrag.id);
  if(nd) nd.fixed = { x: bodyDrag.sx + dx, y: bodyDrag.sy + dy };
  updatePositions();
}

function cancelBodyDrag(){
  if(!bodyDrag) return;
  const nd = nodes.get(bodyDrag.id);
  if(nd) nd.fixed = null;
  bodyDrag = null;
  sky.classList.remove('dragging-body');
}

async function commitBodyDrag(){
  const bd = bodyDrag;
  bodyDrag = null;
  sky.classList.remove('dragging-body');
  if(!bd) return;
  const g = games.find(x => x.id === bd.id);
  const nd = nodes.get(bd.id);
  if(!g || !nd){ render(); return; }
  const nx = bd.sx + bd.dx, ny = bd.sy + bd.dy; // dónde lo soltaste
  const pid = layoutParent.get(bd.id);
  const pn = pid ? nodes.get(pid) : null;
  // se recuerda el estado previo de todo lo que se toca, por si falla el guardado
  const touched = [g];
  if(pn){
    // los hermanos se quedan donde están, para que no salten al reacomodarse
    games.forEach(x => { if(x !== g && layoutParent.get(x.id) === pid && !x.off) touched.push(x); });
  }
  const prev = touched.map(x => ({ x, manual: x.manual, off: x.off }));
  if(pn){
    const pl = layoutPos.get(pid);
    touched.forEach(x => {
      if(x === g){
        // la posición guardada es la del instante 0 de la órbita: se deshace el giro acumulado
        const vx = nx - pn.x, vy = ny - pn.y;
        const r = Math.hypot(vx, vy);
        const a0 = Math.atan2(vy, vx) - omegaFor(pid, r) * T;
        x.off = { x: Math.round(r * Math.cos(a0)), y: Math.round(r * Math.sin(a0)) };
      }else{
        const sp = layoutPos.get(x.id);
        x.off = { x: Math.round(sp.x - pl.x), y: Math.round(sp.y - pl.y) };
      }
      delete x.manual;
    });
  }else{
    g.manual = { x: Math.round(nx), y: Math.round(ny) };
    delete g.off;
  }
  const ok = await saveGames();
  if(!ok){
    prev.forEach(r => {
      if(r.manual) r.x.manual = r.manual; else delete r.x.manual;
      if(r.off) r.x.off = r.off; else delete r.x.off;
    });
  }
  render();
}

sky.addEventListener('pointerdown', (e) => {
  if(e.target.closest('.sky-controls, .sky-empty .btn')) return;
  if(e.pointerType === 'mouse' && e.button !== 0) return;
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if(ptrs.size === 1){
    const b = e.target.closest('.body');
    const movable = b && !b.classList.contains('moon'); // las lunas siguen a su planeta
    drag = {
      id: e.pointerId, sx: e.clientX, sy: e.clientY, cx: cam.x, cy: cam.y,
      moved: false, bodyId: movable ? b.dataset.id : null
    };
  }else if(ptrs.size === 2){
    if(drag && drag.bodyId && drag.moved) cancelBodyDrag();
    const [a, b] = [...ptrs.values()];
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, s: cam.s };
    drag = null;
    suppressClick = true;
  }
});

sky.addEventListener('pointermove', (e) => {
  if(!ptrs.has(e.pointerId)) return;
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if(ptrs.size === 2 && pinch){
    const [a, b] = [...ptrs.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    const rect = sky.getBoundingClientRect();
    const mx = (a.x + b.x) / 2 - rect.left, my = (a.y + b.y) / 2 - rect.top;
    zoomAt(mx, my, (pinch.s * d / pinch.d) / cam.s);
    userMoved = true;
    hideTip();
    return;
  }
  if(drag && e.pointerId === drag.id){
    const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    if(!drag.moved && Math.hypot(dx, dy) > 5){
      drag.moved = true;
      sky.setPointerCapture(e.pointerId);
      hideTip();
      if(drag.bodyId) startBodyDrag(drag.bodyId);
      else sky.classList.add('grabbing');
    }
    if(drag.moved){
      if(drag.bodyId){
        moveBodyDrag(dx / cam.s, dy / cam.s);
      }else{
        cam.x = drag.cx + dx;
        cam.y = drag.cy + dy;
        userMoved = true;
        applyCam();
      }
    }
  }
});

function endPointer(e, cancelled){
  ptrs.delete(e.pointerId);
  if(drag && e.pointerId === drag.id){
    if(drag.moved){
      suppressClick = true;
      if(drag.bodyId){
        if(cancelled) cancelBodyDrag(); else commitBodyDrag();
      }
    }
    drag = null;
    sky.classList.remove('grabbing');
  }
  if(ptrs.size < 2) pinch = null;
  if(suppressClick) setTimeout(() => { suppressClick = false; }, 60);
}
sky.addEventListener('pointerup', (e) => endPointer(e, false));
sky.addEventListener('pointercancel', (e) => endPointer(e, true));

sky.addEventListener('click', (e) => {
  if(suppressClick){ e.stopPropagation(); e.preventDefault(); }
}, true);

sky.addEventListener('click', (e) => {
  const b = e.target.closest('.body');
  if(b){ hideTip(); openDetail(b.dataset.id); return; }
  if(!e.target.closest('.sky-controls, .sky-empty')) closeDetail();
});

sky.addEventListener('wheel', (e) => {
  e.preventDefault();
  const rect = sky.getBoundingClientRect();
  zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * 0.0015));
  userMoved = true;
}, { passive: false });

function zoomCenter(f){
  const rect = sky.getBoundingClientRect();
  zoomAt(rect.width / 2, rect.height / 2, f);
  userMoved = true;
}
$('zoomIn').onclick = () => zoomCenter(1.35);
$('zoomOut').onclick = () => zoomCenter(1 / 1.35);
$('zoomFit').onclick = () => { userMoved = false; fitView(); };
$('emptyAdd').onclick = () => openAdd();
$('resetLayout').onclick = async () => {
  const moved = games.filter(g => g.manual || g.off);
  if(!moved.length){ userMoved = false; fitView(); return; }
  if(!confirm(`¿Reordenar la galaxia automáticamente? ${moved.length === 1 ? 'Un astro volverá' : moved.length + ' astros volverán'} a su sitio original.`)) return;
  moved.forEach(g => { delete g.manual; delete g.off; });
  await saveGames();
  userMoved = false;
  render();
  fitView();
};

window.addEventListener('resize', () => {
  if(!userMoved && view === 'sky') fitView();
});

// ---- tooltip ----
function showTip(b){
  const g = games.find(x => x.id === b.dataset.id);
  if(!g) return;
  const r = b.getBoundingClientRect(), s = sky.getBoundingClientRect();
  skyTip.innerHTML = `<b>${escapeHtml(g.title)}</b><span>${g.custom ? CUSTOM_NAMES[g.custom] : (g.rating ? `<i class="st" style="font-style:normal">${starString(g.rating)}</i> ` : '') + escapeHtml(g.platform || '')}</span>`;
  skyTip.style.left = Math.max(80, Math.min(s.width - 80, r.left + r.width / 2 - s.left)) + 'px';
  skyTip.style.top = Math.max(46, r.top - s.top - 8) + 'px';
  skyTip.classList.add('on');
}
function hideTip(){ skyTip.classList.remove('on'); }

bodiesEl.addEventListener('pointerover', (e) => {
  const b = e.target.closest('.body');
  if(b){ hoverPause = true; if(!(drag && drag.moved)) showTip(b); }
});
bodiesEl.addEventListener('pointerout', (e) => {
  if(e.target.closest('.body')){ hoverPause = false; hideTip(); }
});
bodiesEl.addEventListener('focusin', (e) => { const b = e.target.closest('.body'); if(b){ hoverPause = true; showTip(b); } });
bodiesEl.addEventListener('focusout', () => { hoverPause = false; hideTip(); });

// ---- panel de detalle ("registro de la bitácora") ----
function miniOrb(g, tone){
  return `<span class="mini-orb ${g.custom || ''}" style="--tone:${tone}"></span>`;
}

function openDetail(id){
  const g = games.find(x => x.id === id);
  if(!g) return;
  selectedId = id;
  bodyEls.forEach((b, k) => b.classList.toggle('selected', k === id));

  const base = baseOf(g);
  const par = parentOf(g);
  const myMoons = games.filter(m => m.isMod && m.baseGameId === g.id);
  const members = g.custom ? membersOf(g.id) : [];
  const tone = g.custom ? toneOf(g) : platformTone(g);
  const dl = dateLabel(g);

  const goto = (x, cls) => `<button type="button" class="linkbtn ${cls || ''}" data-goto="${escapeHtml(x.id)}">${escapeHtml(x.title)}</button>`;
  let rel = '';
  if(par) rel += `<section><h3>Pertenece a</h3>${goto(par)}</section>`;
  if(base) rel += `<section><h3>Orbita alrededor de</h3>${goto(base)}</section>`;
  if(g.custom){
    rel += `<section><h3>Contiene</h3>${members.length ? members.map(m => goto(m)).join('') : '<p class="notes muted">Todavía no hay nada aquí.</p>'}
      <div class="add-row">
        <button type="button" class="linkbtn add" data-act="addhere">+ Juego</button>
        <button type="button" class="linkbtn add" data-act="addastro">+ Astro</button>
      </div></section>`;
  }
  if(g.manual || g.off){
    rel += `<section><button type="button" class="linkbtn" data-act="resetpos">Volver a su sitio automático</button></section>`;
  }
  if(myMoons.length){
    rel += `<section><h3>Lunas</h3>${myMoons.map(m => goto(m, 'moon')).join('')}</section>`;
  }

  const coverInner = g.cover
    ? `<img data-cover src="${escapeHtml(g.cover)}" alt="Imagen de ${escapeHtml(g.title)}">`
    : (g.custom ? miniOrb(g, tone) : '');

  detail.innerHTML = `
    <button type="button" class="detail-close" data-act="close" aria-label="Cerrar">×</button>
    <div class="detail-head">
      <div class="cover detail-cover">${coverInner}</div>
      <div>
        <p class="kind">${escapeHtml(kindLabel(g))}</p>
        <h2 id="detailTitle">${escapeHtml(g.title)}</h2>
        ${g.platform ? `<p class="meta"><span class="dot" style="--c:${tone}"></span>${escapeHtml(g.platform)}</p>` : ''}
        ${dl ? `<p class="meta data">${escapeHtml(dl)}</p>` : ''}
        ${g.rating ? `<div class="stars" aria-label="${g.rating} de 5 estrellas">${starString(g.rating)}</div>` : ''}
      </div>
    </div>
    ${g.notes ? `<section><h3>${g.custom ? 'Notas' : 'Registro de la bitácora'}</h3><p class="notes">${escapeHtml(g.notes)}</p></section>` : ''}
    ${rel}
    <div class="detail-actions">
      <button type="button" class="btn secondary" data-act="edit">Editar</button>
      <button type="button" class="btn danger" data-act="del">Apagar</button>
    </div>`;
  detail.hidden = false;
}

function closeDetail(){
  detail.hidden = true;
  selectedId = null;
  bodyEls.forEach(b => b.classList.remove('selected'));
}

detail.addEventListener('click', (e) => {
  const goto = e.target.closest('[data-goto]');
  if(goto){
    const id = goto.dataset.goto;
    openDetail(id);
    if(view === 'sky') panTo(id);
    return;
  }
  const act = e.target.closest('[data-act]');
  if(!act) return;
  const g = games.find(x => x.id === selectedId);
  if(act.dataset.act === 'close') closeDetail();
  if(g && act.dataset.act === 'edit') openEdit(g);
  if(g && act.dataset.act === 'del') removeGame(g);
  if(g && act.dataset.act === 'resetpos'){
    delete g.manual; delete g.off;
    saveGames().then(() => { render(); openDetail(g.id); });
  }
  if(g && act.dataset.act === 'addhere') openAdd(g.id);
  if(g && act.dataset.act === 'addastro') openAddAstro(g.id);
});

// ---- catálogo ----
function cardHtml(g){
  const tone = toneOf(g);
  const dl = dateLabel(g);
  const base = baseOf(g);
  const par = parentOf(g);
  const isC = !!g.custom;
  const badge = isC
    ? `<span class="mod-badge custom-badge">${CUSTOM_NAMES[g.custom]}</span>`
    : (g.isMod ? '<span class="mod-badge">Mod</span>' : '');
  const modOf = g.isMod && (base || g.baseGameTitle)
    ? `<div class="card-meta">de: ${escapeHtml(base ? base.title : g.baseGameTitle)}</div>` : '';
  const n = isC ? membersOf(g.id).length : 0;
  const coverInner = g.cover ? `<img data-cover src="${escapeHtml(g.cover)}" alt="">` : (isC ? miniOrb(g, tone) : '');
  return `
    <article class="card" style="--tone:${tone}">
      <button type="button" class="card-main" data-act="open" data-id="${escapeHtml(g.id)}" aria-label="Ver ${escapeHtml(g.title)}">
        <span class="cover">${coverInner}</span>
        <span class="card-body">
          ${badge}
          <span class="card-title">${escapeHtml(g.title)}</span>
          ${modOf}
          ${isC ? `<span class="card-meta">${n ? `${n} astro${n === 1 ? '' : 's'} dentro` : 'Vacío'}</span>` : ''}
          ${par ? `<span class="card-meta">en: ${escapeHtml(par.title)}</span>` : ''}
          ${g.platform ? `<span class="card-meta">${escapeHtml(g.platform)}</span>` : ''}
          ${dl ? `<span class="card-meta data">${escapeHtml(dl)}</span>` : ''}
          ${g.rating ? `<span class="stars">${starString(g.rating)}</span>` : ''}
        </span>
      </button>
      <div class="card-actions">
        <button type="button" class="btn secondary" data-act="edit" data-id="${escapeHtml(g.id)}">Editar</button>
        <button type="button" class="btn danger" data-act="del" data-id="${escapeHtml(g.id)}">Apagar</button>
      </div>
    </article>`;
}

function renderCatalog(){
  const filtered = games.filter(matches);
  if(!filtered.length){
    gridWrap.innerHTML = `<div class="empty">${games.length ? 'Ningún astro coincide con tu búsqueda.' : 'Tu galaxia está vacía. Enciende la primera estrella.'}</div>`;
    return;
  }
  const sorted = [...filtered].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  gridWrap.innerHTML = `<div class="grid">${sorted.map(cardHtml).join('')}</div>`;
}

gridWrap.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if(!el) return;
  const g = games.find(x => x.id === el.dataset.id);
  if(!g) return;
  if(el.dataset.act === 'open') openDetail(g.id);
  if(el.dataset.act === 'edit') openEdit(g);
  if(el.dataset.act === 'del') removeGame(g);
});

// ---- render general ----
function updateCount(){
  const n = games.filter(g => !g.custom).length;
  const c = games.length - n;
  const parts = [];
  if(n) parts.push(`${n} estrella${n === 1 ? '' : 's'} en tu galaxia`);
  if(c) parts.push(`${c} astro${c === 1 ? '' : 's'} libre${c === 1 ? '' : 's'}`);
  countLabel.textContent = parts.length ? parts.join(', ') : 'Tu galaxia está vacía';
}

function render(){
  updateCount();
  renderSky();
  if(view === 'catalog') renderCatalog();
}

function applyFilter(){
  applyFilterToSky();
  if(view === 'catalog') renderCatalog();
}

function setView(v){
  view = v;
  $('skyView').hidden = v !== 'sky';
  $('catalogView').hidden = v !== 'catalog';
  $('constWrap').hidden = v !== 'sky';
  $('viewSky').setAttribute('aria-pressed', v === 'sky');
  $('viewCatalog').setAttribute('aria-pressed', v === 'catalog');
  if(v === 'catalog') renderCatalog();
  else if(needsFit) fitView();
}

$('viewSky').onclick = () => setView('sky');
$('viewCatalog').onclick = () => setView('catalog');
$('toggleConstellations').addEventListener('change', (e) => {
  sky.classList.toggle('no-lines', !e.target.checked);
});
searchBox.addEventListener('input', applyFilter);
$('typeFilter').addEventListener('change', applyFilter);

// ---- modal ----
const modalEl = document.querySelector('.modal');
let formMode = 'game';       // 'game' o 'custom' (astro libre)
let formCustomType = 'sun';
let formColor = null;
let colorTouched = false;

function refreshBaseGameOptions(excludeId){
  const select = $('fBaseGame');
  const current = select.value;
  select.innerHTML = '<option value="">— Selecciona el juego original —</option>';
  games
    .filter(g => g.id !== excludeId && !g.isMod && !g.custom) // un mod se basa en un juego, no en otro mod
    .sort((a, b) => (a.title || '').localeCompare(b.title || ''))
    .forEach(g => {
      const opt = document.createElement('option');
      opt.value = g.id;
      opt.textContent = g.title;
      select.appendChild(opt);
    });
  select.value = current || '';
}

// astros libres donde se puede colocar lo que estás creando (sin ciclos)
function refreshParentOptions(excludeId){
  const select = $('fParent');
  const current = select.value;
  const banned = excludeId ? descendantsOf(excludeId) : new Set();
  select.innerHTML = '<option value="">— Ninguno (suelto en la galaxia) —</option>';
  games
    .filter(g => g.custom && g.id !== excludeId && !banned.has(g.id))
    .sort((a, b) => (a.title || '').localeCompare(b.title || ''))
    .forEach(g => {
      const opt = document.createElement('option');
      opt.value = g.id;
      opt.textContent = `${g.title} (${CUSTOM_NAMES[g.custom]})`;
      select.appendChild(opt);
    });
  select.value = current || '';
}

function refreshPlatformList(){
  const seen = new Map();
  games.forEach(g => {
    if(g.custom) return;
    const p = normPlatform(g.platform);
    if(p && !seen.has(p)) seen.set(p, g.platform.trim());
  });
  $('platformList').innerHTML = [...seen.values()].map(p => `<option value="${escapeHtml(p)}">`).join('');
}

function toggleBaseGameField(){
  const asMod = $('fIsMod').checked && formMode === 'game';
  $('baseGameField').style.display = asMod ? 'block' : 'none';
  $('parentField').style.display = asMod ? 'none' : 'block'; // un mod orbita su juego base
}
$('fIsMod').addEventListener('change', toggleBaseGameField);

// selector de tipo y color de los astros libres
const swatchBox = $('swatches');
SWATCHES.forEach(c => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'swatch';
  b.dataset.c = c;
  b.style.setProperty('--c', c);
  b.setAttribute('aria-label', 'Color ' + c);
  swatchBox.appendChild(b);
});
const colorInput = document.createElement('input');
colorInput.type = 'color';
colorInput.id = 'fColor';
colorInput.setAttribute('aria-label', 'Otro color');
swatchBox.appendChild(colorInput);

function updateCustomUI(){
  document.querySelectorAll('#typePicker button').forEach(b => {
    b.setAttribute('aria-pressed', b.dataset.t === formCustomType);
  });
  const col = (formColor || CUSTOM_COLORS[formCustomType]).toLowerCase();
  document.querySelectorAll('#swatches .swatch').forEach(b => {
    b.classList.toggle('active', b.dataset.c.toLowerCase() === col);
  });
  colorInput.value = /^#[0-9a-f]{6}$/.test(col) ? col : '#c4b2ff';
}
$('typePicker').addEventListener('click', (e) => {
  const t = e.target.closest('button[data-t]');
  if(!t) return;
  formCustomType = t.dataset.t;
  if(!colorTouched) formColor = CUSTOM_COLORS[formCustomType];
  updateCustomUI();
});
swatchBox.addEventListener('click', (e) => {
  const b = e.target.closest('.swatch');
  if(!b) return;
  formColor = b.dataset.c;
  colorTouched = true;
  updateCustomUI();
});
colorInput.addEventListener('input', () => {
  formColor = colorInput.value;
  colorTouched = true;
  updateCustomUI();
});

function resetForm(mode){
  formMode = mode || 'game';
  modalEl.dataset.mode = formMode;
  const custom = formMode === 'custom';
  editingId = null;
  pendingCoverDataUrl = null;
  currentRating = 0;
  formCustomType = 'sun';
  formColor = CUSTOM_COLORS.sun;
  colorTouched = false;
  $('fTitle').value = '';
  $('fPlatform').value = '';
  $('fDate').value = '';
  $('fNotes').value = '';
  $('fIsMod').checked = false;
  $('coverPreview').textContent = '✦';
  $('titleLabel').textContent = custom ? 'Nombre del astro *' : 'Título del juego *';
  $('fTitle').placeholder = custom ? 'Ej: Saga Zelda, Metroidvania, Mi infancia…' : 'Ej: Hollow Knight';
  $('coverLabel').textContent = custom ? 'Imagen (opcional)' : 'Carátula';
  $('modalTitle').textContent = custom ? 'Crear astro' : 'Encender estrella';
  $('saveBtn').textContent = custom ? 'Crear' : 'Encender';
  $('autoResults').style.display = 'none';
  $('autoResults').innerHTML = '';
  $('fParent').value = '';
  refreshBaseGameOptions(null);
  refreshParentOptions(null);
  refreshPlatformList();
  toggleBaseGameField();
  updateRatingUI();
  updateCustomUI();
}

function openModal(){
  overlay.classList.add('open');
  setTimeout(() => $('fTitle').focus(), 0);
}

function openAdd(parentId){
  resetForm('game');
  if(parentId) $('fParent').value = parentId;
  openModal();
}

function openAddAstro(parentId){
  resetForm('custom');
  if(parentId) $('fParent').value = parentId;
  openModal();
}

function openEdit(g){
  resetForm(g.custom ? 'custom' : 'game');
  editingId = g.id;
  pendingCoverDataUrl = g.cover || null;
  currentRating = g.rating || 0;
  $('fTitle').value = g.title || '';
  $('fNotes').value = g.notes || '';
  $('modalTitle').textContent = 'Editar astro';
  $('saveBtn').textContent = 'Guardar cambios';
  if(g.cover){
    $('coverPreview').innerHTML = `<img src="${escapeHtml(g.cover)}" alt="">`;
  }
  if(g.custom){
    formCustomType = g.custom;
    formColor = g.color || CUSTOM_COLORS[g.custom];
    colorTouched = true;
    refreshParentOptions(g.id);
    $('fParent').value = g.parentId || '';
    updateCustomUI();
  }else{
    $('fPlatform').value = g.platform || '';
    $('fDate').value = g.date || '';
    $('fIsMod').checked = !!g.isMod;
    refreshBaseGameOptions(g.id);
    if(g.isMod && g.baseGameId){
      $('fBaseGame').value = g.baseGameId;
    }
    $('fParent').value = g.parentId || '';
  }
  toggleBaseGameField();
  updateRatingUI();
  openModal();
}

function closeModal(){
  overlay.classList.remove('open');
}

function updateRatingUI(){
  document.querySelectorAll('#ratingPicker span').forEach(s => {
    s.classList.toggle('active', Number(s.dataset.v) <= currentRating);
  });
}

$('ratingPicker').addEventListener('click', (e) => {
  if(e.target.dataset.v){
    currentRating = Number(e.target.dataset.v);
    updateRatingUI();
  }
});

$('openAdd').onclick = () => openAdd();
$('openAddAstro').onclick = () => openAddAstro();
$('emptyAddAstro').onclick = () => openAddAstro();
$('cancelBtn').onclick = closeModal;
overlay.addEventListener('click', (e) => { if(e.target === overlay) closeModal(); });

document.addEventListener('keydown', (e) => {
  if(e.key !== 'Escape') return;
  if(overlay.classList.contains('open')) closeModal();
  else if(!detail.hidden) closeDetail();
});

$('btnSearchCover').onclick = () => {
  const title = $('fTitle').value.trim();
  const query = encodeURIComponent((title || 'videojuego') + ' carátula portada cover art');
  window.open('https://www.google.com/search?tbm=isch&q=' + query, '_blank', 'noopener');
};

// ---- búsqueda automática de carátulas ----
// 1) Steam: carátulas de portada oficiales y muy precisas, pero su API no se
//    puede consultar directo desde el navegador (CORS), así que pasamos por un
//    proxy público gratuito (allorigins.win).
// 2) Wikipedia: respaldo para juegos que no están en Steam (muchos exclusivos
//    de consola); permite consultas directas.
const autoResults = $('autoResults');

async function searchSteam(title){
  const target = `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(title)}&l=spanish&cc=us`;
  const proxied = `https://api.allorigins.win/raw?url=${encodeURIComponent(target)}`;
  const res = await fetch(proxied);
  if(!res.ok) throw new Error('steam http ' + res.status);
  const data = await res.json();
  const items = data.items || [];
  return items.slice(0, 8).map(it => ({
    title: it.name,
    thumbnail: `https://cdn.akamai.steamstatic.com/steam/apps/${it.id}/library_600x900.jpg`,
    fallback: it.tiny_image
  }));
}

async function searchWiki(lang, title){
  const url = `https://${lang}.wikipedia.org/w/api.php?action=query&generator=search`
    + `&gsrsearch=${encodeURIComponent(title + ' videojuego')}&gsrlimit=8`
    + `&prop=pageimages&piprop=thumbnail&pithumbsize=400&format=json&origin=*`;
  const res = await fetch(url);
  if(!res.ok) throw new Error('wiki http ' + res.status);
  const data = await res.json();
  const pages = (data.query && data.query.pages) ? Object.values(data.query.pages) : [];
  return pages
    .filter(p => p.thumbnail && p.thumbnail.source)
    .map(p => ({ title: p.title, thumbnail: p.thumbnail.source }));
}

$('btnAutoSearch').onclick = async () => {
  const title = $('fTitle').value.trim();
  if(!title){
    alert('Escribe primero el título del juego.');
    return;
  }

  autoResults.style.display = 'flex';
  autoResults.innerHTML = '<div class="r-status">Buscando…</div>';

  let results = [];
  let usedSteam = false;

  try{
    results = await searchSteam(title);
    usedSteam = true;
  }catch(e){
    console.warn('Steam no disponible, usando Wikipedia', e);
  }

  if(!results.length){
    try{
      results = await searchWiki('es', title);
      if(!results.length) results = await searchWiki('en', title);
      usedSteam = false;
    }catch(e){
      console.error('Error buscando imagen', e);
      autoResults.innerHTML = '<div class="r-status">No se pudo conectar. Revisa tu conexión a internet.</div>';
      return;
    }
  }

  if(!results.length){
    autoResults.innerHTML = '<div class="r-status">No se encontraron imágenes para ese título (puede que no esté en Steam ni en Wikipedia). Prueba con "Buscar en Google Imágenes" para subirla a mano.</div>';
    return;
  }

  autoResults.innerHTML = '';
  results.forEach(r => {
    const item = document.createElement('div');
    item.className = 'auto-result';
    const img = document.createElement('img');
    img.loading = 'lazy';
    img.src = r.thumbnail;
    img.alt = '';
    if(usedSteam && r.fallback){
      img.onerror = () => { img.onerror = null; img.src = r.fallback; };
    }
    const name = document.createElement('div');
    name.className = 'r-name';
    name.textContent = r.title;
    item.appendChild(img);
    item.appendChild(name);
    item.onclick = () => {
      pendingCoverDataUrl = img.src;
      $('coverPreview').innerHTML = `<img src="${escapeHtml(img.src)}" alt="">`;
      autoResults.style.display = 'none';
    };
    autoResults.appendChild(item);
  });
};

$('btnUploadCover').onclick = () => { $('coverFile').click(); };

$('coverFile').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if(!file) return;
  const url = URL.createObjectURL(file);
  try{
    // se reduce a un JPEG liviano para no llenar el almacenamiento
    pendingCoverDataUrl = await shrinkImage(url);
    $('coverPreview').innerHTML = `<img src="${pendingCoverDataUrl}" alt="">`;
  }catch(err){
    console.error('No se pudo leer la imagen', err);
    alert('No se pudo leer esa imagen. Prueba con un archivo JPG o PNG.');
  }finally{
    URL.revokeObjectURL(url);
    e.target.value = '';
  }
});

$('saveBtn').onclick = async () => {
  const title = $('fTitle').value.trim();
  const custom = formMode === 'custom';
  if(!title){
    alert(custom ? 'Ponle un nombre al astro antes de guardar.' : 'Ponle un título al juego antes de guardar.');
    return;
  }

  let data;
  if(custom){
    data = {
      title,
      custom: formCustomType,
      color: formColor || CUSTOM_COLORS[formCustomType],
      parentId: $('fParent').value || '',
      platform: '',
      date: '',
      rating: 0,
      notes: $('fNotes').value.trim(),
      cover: pendingCoverDataUrl || null,
      isMod: false,
      baseGameId: '',
      baseGameTitle: '',
      updatedAt: new Date().toISOString()
    };
  }else{
    const isMod = $('fIsMod').checked;
    const baseGameId = isMod ? $('fBaseGame').value : '';
    if(isMod && !baseGameId){
      alert('Selecciona a qué juego de tu lista pertenece este mod.');
      return;
    }
    const baseGame = baseGameId ? games.find(g => g.id === baseGameId) : null;
    data = {
      title,
      platform: $('fPlatform').value.trim(),
      date: $('fDate').value || '',
      rating: currentRating,
      notes: $('fNotes').value.trim(),
      cover: pendingCoverDataUrl || null,
      isMod,
      baseGameId: isMod ? baseGameId : '',
      baseGameTitle: isMod && baseGame ? baseGame.title : '',
      parentId: isMod ? '' : ($('fParent').value || ''),
      updatedAt: new Date().toISOString()
    };
  }

  hideStatus();

  const wasEditing = !!editingId;
  let savedId = editingId;
  const snapshot = games.slice();

  if(wasEditing){
    const idx = games.findIndex(g => g.id === editingId);
    if(idx >= 0){
      const prevG = games[idx];
      const merged = { ...prevG, ...data };
      if((prevG.parentId || '') !== (data.parentId || '')){ delete merged.manual; delete merged.off; }
      games[idx] = merged;
    }
  }else{
    data.id = 'g-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
    data.createdAt = new Date().toISOString();
    savedId = data.id;
    games.push(data);
  }

  if(await saveGames()){
    if(!wasEditing) bornId = savedId;
    render();
    bornId = null;
    closeModal();
    if(wasEditing && selectedId === savedId) openDetail(savedId);
    if(!wasEditing && view === 'sky') ensureVisible(savedId);
  }else{
    // si falló el guardado, deshacemos el cambio en memoria y dejamos el
    // modal abierto con el aviso visible para que se pueda ajustar la carátula
    games = snapshot;
  }
};

async function removeGame(g){
  const myMoons = games.filter(m => m.isMod && m.baseGameId === g.id);
  const members = games.filter(m => m.parentId === g.id);
  const par = parentOf(g);
  const notes = [];
  if(myMoons.length){
    notes.push(`Sus ${myMoons.length} mod${myMoons.length === 1 ? '' : 's'} quedarán como astros independientes.`);
  }
  if(members.length){
    notes.push(`Lo que contiene (${members.length}) pasará a ${par ? '«' + par.title + '»' : 'flotar suelto en la galaxia'}.`);
  }
  const extra = notes.length ? '\n\n' + notes.join('\n') : '';
  if(!confirm(`¿Apagar «${g.title}»? Se borrará de tu galaxia.${extra}`)) return;
  games = games.filter(x => x.id !== g.id);
  games.forEach(m => {
    if(m.isMod && m.baseGameId === g.id){
      m.isMod = false; m.baseGameId = ''; m.baseGameTitle = '';
    }
    if(m.parentId === g.id){ m.parentId = g.parentId || ''; delete m.manual; delete m.off; }
  });
  await saveGames();
  if(selectedId === g.id) closeDetail();
  render();
}

// ---------------------------------------------------------------------------
// Viajar entre galaxias
// Una galaxia es una colección completa de astros. Puedes tener varias, viajar
// de uno a otro, y llevarlos en archivos JSON (exportar / importar).
// "Mi galaxia" usa la misma clave de siempre, así que tus juegos guardados no se tocan.
//
// Formato del archivo:
// {
//   "format": "cumulo-estelar/sky", "version": 1,
//   "name": "Mi galaxia", "exportedAt": "2026-12-17T…", "counts": { "n": 12, "c": 3 },
//   "games": [ { id, title, platform, date, rating, notes, cover, isMod,
//                baseGameId, baseGameTitle, parentId, custom, color,
//                manual: {x,y}, off: {x,y}, createdAt, updatedAt } ]
// }
// También se acepta un JSON que sea solo la lista de astros.
// ---------------------------------------------------------------------------
const META_KEY = 'skies-meta';
const LS_META_KEY = 'cumulo-estelar:skies-meta';
const SKY_FORMAT = 'cumulo-estelar/sky';
const SKY_FORMAT_VERSION = 1;
const MAX_IMPORT_BYTES = 80 * 1024 * 1024;
const MAX_IMPORT_ASTROS = 5000;
let currentSkyId = 'main';
let skiesMeta = null;

const skyKey = (id) => id === 'main' ? DB_KEY : 'sky:' + id;
const lsKey = (id) => id === 'main' ? STORAGE_KEY : STORAGE_KEY + ':sky:' + id;
const sleep = (ms) => new Promise((res) => setTimeout(res, REDUCE_MOTION ? 0 : ms));

function defaultMeta(){
  return { current: 'main', skies: [{ id: 'main', name: 'Mi galaxia', createdAt: new Date().toISOString() }] };
}
function validMeta(m){
  return !!m && typeof m === 'object' && Array.isArray(m.skies) && m.skies.length > 0
    && m.skies.every(x => x && typeof x.id === 'string' && typeof x.name === 'string')
    && m.skies.some(x => x.id === m.current);
}
async function loadSkiesMeta(){
  let m = null;
  try{ m = await idbGet(META_KEY); }catch(e){ /* sin IndexedDB */ }
  if(!validMeta(m)){
    try{ m = JSON.parse(localStorage.getItem(LS_META_KEY) || 'null'); }catch(e){ m = null; }
  }
  skiesMeta = validMeta(m) ? m : defaultMeta();
  skiesMeta.skies.forEach(x => { if(x.name === 'Mi cielo') x.name = 'Mi galaxia'; }); // nombre anterior
  currentSkyId = skiesMeta.current;
}
async function saveSkiesMeta(){
  try{ await idbSet(skiesMeta, META_KEY); return true; }catch(e){ /* se prueba localStorage */ }
  try{ localStorage.setItem(LS_META_KEY, JSON.stringify(skiesMeta)); return true; }
  catch(e){ console.warn('No se pudo guardar la lista de galaxias', e); return false; }
}

async function readSky(id){
  try{
    const v = await idbGet(skyKey(id));
    useIdb = true;
    if(Array.isArray(v)) return v;
  }catch(e){ /* sin IndexedDB: se intenta localStorage */ }
  try{
    const raw = localStorage.getItem(lsKey(id));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  }catch(e){ return []; }
}
async function writeSky(id, list){
  if(useIdb){
    try{ await idbSet(list, skyKey(id)); return true; }
    catch(e){ console.error('No se pudo guardar la galaxia', e); return false; }
  }
  try{ localStorage.setItem(lsKey(id), JSON.stringify(list)); return true; }
  catch(e){ console.error('No se pudo guardar la galaxia', e); return false; }
}
async function deleteSkyData(id){
  try{ await idbDel(skyKey(id)); }catch(e){ /* nada que borrar */ }
  try{ localStorage.removeItem(lsKey(id)); }catch(e){}
}

function skyEntry(id){ return skiesMeta.skies.find(x => x.id === id); }
function countsOf(list){
  const c = list.filter(g => g.custom).length;
  return { n: list.length - c, c };
}
function touchSkyMeta(){
  const e = skiesMeta && skyEntry(currentSkyId);
  if(!e) return;
  const k = countsOf(games);
  if(e.n === k.n && e.c === k.c) return;
  e.n = k.n; e.c = k.c;
  saveSkiesMeta();
}
function uniqueSkyName(base, exceptId){
  const clean = (base || '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'Galaxia nueva';
  const taken = new Set(skiesMeta.skies.filter(x => x.id !== exceptId).map(x => x.name.toLowerCase()));
  if(!taken.has(clean.toLowerCase())) return clean;
  let i = 2;
  while(taken.has((clean + ' ' + i).toLowerCase())) i++;
  return clean + ' ' + i;
}
const newSkyId = () => 'sky-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// ---- validar lo que llega de un archivo ----
const HEX_RE = /^#[0-9a-f]{6}$/i;
const COVER_RE = /^(data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+\/=]+|https:\/\/[^\s"'<>]+)$/i;
const str = (v, max) => typeof v === 'string' ? v.slice(0, max) : '';
const point = (p) => (p && typeof p === 'object' && Number.isFinite(p.x) && Number.isFinite(p.y))
  ? { x: Math.round(p.x), y: Math.round(p.y) } : null;
const isoOrNow = (v) => (typeof v === 'string' && !isNaN(Date.parse(v))) ? v : new Date().toISOString();

function sanitizeGame(raw, usedIds){
  if(!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const title = str(raw.title, 200).trim();
  if(!title) return null;
  let id = str(raw.id, 80).trim();
  if(!id || usedIds.has(id)) id = 'g-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
  usedIds.add(id);
  const custom = ['sun', 'planet', 'star'].includes(raw.custom) ? raw.custom : '';
  const g = {
    id, title,
    platform: str(raw.platform, 80).trim(),
    date: (typeof raw.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.date)) ? raw.date : '',
    rating: Math.max(0, Math.min(5, Math.round(Number(raw.rating) || 0))),
    notes: str(raw.notes, 5000),
    cover: (typeof raw.cover === 'string' && COVER_RE.test(raw.cover)) ? raw.cover : null,
    isMod: !custom && raw.isMod === true,
    baseGameId: str(raw.baseGameId, 80),
    baseGameTitle: str(raw.baseGameTitle, 200),
    parentId: str(raw.parentId, 80),
    createdAt: isoOrNow(raw.createdAt),
    updatedAt: isoOrNow(raw.updatedAt)
  };
  if(custom){
    g.custom = custom;
    if(typeof raw.color === 'string' && HEX_RE.test(raw.color)) g.color = raw.color;
  }
  const m = point(raw.manual); if(m) g.manual = m;
  const o = point(raw.off); if(o) g.off = o;
  return g;
}

function sanitizeSky(rawList){
  const used = new Set();
  const list = rawList.map(x => sanitizeGame(x, used)).filter(Boolean);
  const byId = new Map(list.map(g => [g.id, g]));
  list.forEach(g => {
    if(g.parentId === g.id || !byId.has(g.parentId)) g.parentId = '';
    if(g.isMod && g.baseGameId && g.baseGameId !== g.id && byId.has(g.baseGameId)){
      g.baseGameTitle = byId.get(g.baseGameId).title;
    }else{
      g.isMod = false; g.baseGameId = ''; g.baseGameTitle = '';
    }
  });
  // un astro no puede quedar dentro de sí mismo a través de otros
  list.forEach(g => {
    const seen = new Set([g.id]);
    let p = byId.get(g.parentId);
    while(p){
      if(seen.has(p.id)){ g.parentId = ''; delete g.manual; delete g.off; break; }
      seen.add(p.id);
      p = byId.get(p.parentId);
    }
  });
  return list;
}

async function importSkyFile(file){
  if(file.size > MAX_IMPORT_BYTES) throw new Error('Ese archivo es demasiado grande (máximo 80 MB).');
  let data;
  try{ data = JSON.parse(await file.text()); }
  catch(e){ throw new Error('Ese archivo no es un JSON válido.'); }
  const isObj = !!data && typeof data === 'object' && !Array.isArray(data);
  if(isObj && data.format && data.format !== SKY_FORMAT) throw new Error('Ese JSON no es una galaxia de Cúmulo estelar.');
  if(isObj && Number(data.version) > SKY_FORMAT_VERSION) throw new Error('Esa galaxia se creó con una versión más nueva de la app.');
  const rawList = Array.isArray(data) ? data : (isObj ? data.games : null);
  if(!Array.isArray(rawList)) throw new Error('No encontré una lista de astros en ese archivo.');
  if(rawList.length > MAX_IMPORT_ASTROS) throw new Error('Esa galaxia tiene demasiados astros (máximo ' + MAX_IMPORT_ASTROS + ').');
  const list = sanitizeSky(rawList);
  const name = (isObj && typeof data.name === 'string' && data.name.trim()) || file.name.replace(/\.json$/i, '');
  return { name, list, skipped: rawList.length - list.length };
}

// ---- exportar ----
function slugify(t){
  return t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'galaxia';
}
async function exportSky(id){
  const entry = skyEntry(id);
  if(!entry) return;
  const list = id === currentSkyId ? games : await readSky(id);
  const withCovers = $('skyCovers').checked;
  const out = list.map(g => (!withCovers && g.cover && g.cover.startsWith('data:')) ? { ...g, cover: null } : g);
  const payload = {
    format: SKY_FORMAT, version: SKY_FORMAT_VERSION, app: APP_NAME,
    name: entry.name, exportedAt: new Date().toISOString(), counts: countsOf(list), games: out
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'galaxia-' + slugify(entry.name) + '.json';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  skiesNote(`Exportado «${entry.name}» (${list.length} astro${list.length === 1 ? '' : 's'}).`);
}

// ---- viajar ----
const warpMsg = document.createElement('div');
warpMsg.className = 'warp-msg';
sky.appendChild(warpMsg);

function swapSky(id, list){
  currentSkyId = id;
  skiesMeta.current = id;
  saveSkiesMeta();
  games = list;
  editingId = null; pendingCoverDataUrl = null; bornId = null;
  closeDetail(); closeModal();
  searchBox.value = '';
  $('typeFilter').selectedIndex = 0;
  hideStatus();
  userMoved = false; needsFit = true;
  render();
  if(view === 'sky') fitView();
  touchSkyMeta();
  updateStorageInfo();
  updateSkyButton();
}

let traveling = false;
async function travelTo(id){
  const entry = skyEntry(id);
  if(!entry || id === currentSkyId || traveling) return;
  traveling = true;
  try{
    const next = await readSky(id);
    closeSkies();
    warpMsg.textContent = `Viajando a «${entry.name}»…`;
    sky.classList.add('warp-out');
    await sleep(260);
    swapSky(id, next);
    sky.classList.remove('warp-out');
    sky.classList.add('warp-in');
    await sleep(700);
    sky.classList.remove('warp-in');
  }finally{
    sky.classList.remove('warp-out', 'warp-in');
    traveling = false;
  }
}

async function addSky(name, list){
  const id = newSkyId();
  if(!await writeSky(id, list)) throw new Error('No hay espacio suficiente en el navegador para guardar esa galaxia.');
  const k = countsOf(list);
  skiesMeta.skies.push({ id, name: uniqueSkyName(name), createdAt: new Date().toISOString(), n: k.n, c: k.c });
  await saveSkiesMeta();
  return id;
}

// ---- interfaz: botón de la cabecera y ventana de viaje ----
const skyBtn = document.createElement('button');
skyBtn.type = 'button';
skyBtn.id = 'skyTravel';
skyBtn.className = 'btn secondary sky-travel';
skyBtn.title = 'Viajar a otra galaxia';
skyBtn.setAttribute('aria-haspopup', 'dialog');
const GALAXY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14.1 10.5 L14.6 10.9 L14.9 11.5 L15.1 12.1 L15.2 12.8 L15.2 13.5 L15.0 14.3 L14.6 15.1 L14.0 15.8 L13.3 16.4 L12.3 16.9 L11.3 17.1 L10.1 17.2 L8.9 17.0 L7.6 16.5 L6.4 15.7 L5.4 14.7 L4.5 13.3 L3.9 11.7 L3.7 9.9 L3.8 7.9"/><path d="M9.9 13.5 L9.4 13.1 L9.1 12.5 L8.9 11.9 L8.8 11.2 L8.8 10.5 L9.0 9.7 L9.4 8.9 L10.0 8.2 L10.7 7.6 L11.7 7.1 L12.7 6.9 L13.9 6.8 L15.1 7.0 L16.4 7.5 L17.6 8.3 L18.6 9.3 L19.5 10.7 L20.1 12.3 L20.3 14.1 L20.2 16.1"/><circle cx="12" cy="12" r="2.3" fill="currentColor" stroke="none"/></svg>';
skyBtn.innerHTML = GALAXY_ICON + '<span class="sky-travel-name"></span>';
const topRight = document.querySelector('.top-right') || document.querySelector('header');
if(topRight) topRight.prepend(skyBtn);

function updateSkyButton(){
  const e = skiesMeta && skyEntry(currentSkyId);
  skyBtn.querySelector('.sky-travel-name').textContent = e ? e.name : 'Mi galaxia';
}

const skiesOverlay = document.createElement('div');
skiesOverlay.className = 'overlay';
skiesOverlay.id = 'skiesOverlay';
skiesOverlay.innerHTML = `
  <div class="modal skies-modal" role="dialog" aria-modal="true" aria-labelledby="skiesTitle">
    <h2 id="skiesTitle">${GALAXY_ICON}<span>Viajar a otra galaxia</span></h2>
    <p class="hint">Cada galaxia es una colección aparte, guardada en este navegador. Expórtalas como archivos JSON para respaldarlas o compartirlas, e importa las de otras personas.</p>
    <ul class="sky-list" id="skiesList"></ul>
    <div class="sky-new">
      <input type="text" id="skyNewName" maxlength="40" placeholder="Nombre de la nueva galaxia" autocomplete="off">
      <button type="button" class="btn" id="skyNewBtn">Crear y viajar</button>
    </div>
    <div class="sky-io">
      <button type="button" class="btn secondary" id="skyImportBtn">Importar galaxia (.json)</button>
      <label class="checkbox-row"><input type="checkbox" id="skyCovers" checked> Incluir carátulas subidas al exportar</label>
      <input type="file" id="skyImportFile" accept=".json,application/json" hidden>
    </div>
    <p class="hint sky-msg" id="skiesMsg" role="status" hidden></p>
    <div class="modal-actions"><button type="button" class="btn secondary" id="skiesClose">Cerrar</button></div>
  </div>`;
document.body.appendChild(skiesOverlay);

const skiesList = $('skiesList');
function skiesNote(msg, isErr){
  const el = $('skiesMsg');
  el.hidden = !msg;
  el.textContent = msg || '';
  el.classList.toggle('err', !!isErr);
}

function renderSkyList(){
  touchSkyMeta();
  skiesList.innerHTML = '';
  const canDelete = skiesMeta.skies.length > 1;
  skiesMeta.skies.forEach(s => {
    const here = s.id === currentSkyId;
    const k = here ? countsOf(games) : (Number.isFinite(s.n) ? { n: s.n, c: s.c || 0 } : null);
    const info = k
      ? `${k.n} estrella${k.n === 1 ? '' : 's'}` + (k.c ? ` · ${k.c} astro${k.c === 1 ? '' : 's'} libre${k.c === 1 ? '' : 's'}` : '')
      : '';
    const li = document.createElement('li');
    li.className = 'sky-item' + (here ? ' current' : '');
    li.dataset.id = s.id;
    const go = document.createElement('button');
    go.type = 'button'; go.className = 'sky-go'; go.dataset.act = 'go';
    if(here) go.setAttribute('aria-current', 'true');
    const nm = document.createElement('b'); nm.textContent = s.name;
    const sub = document.createElement('span');
    sub.textContent = (here ? 'Estás aquí' + (info ? ' · ' : '') : '') + info;
    go.append(nm, sub);
    const acts = document.createElement('div');
    acts.className = 'sky-actions';
    const buttons = [['export', 'Exportar'], ['rename', 'Renombrar']];
    if(canDelete) buttons.push(['delete', 'Eliminar']);
    buttons.forEach(([act, label]) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'linkbtn'; b.dataset.act = act; b.textContent = label;
      acts.appendChild(b);
    });
    li.append(go, acts);
    skiesList.appendChild(li);
  });
}

function openSkies(){
  skiesNote('');
  renderSkyList();
  skiesOverlay.classList.add('open');
  const cur = skiesList.querySelector('.sky-item.current .sky-go');
  if(cur) setTimeout(() => cur.focus(), 0);
}
function closeSkies(){ skiesOverlay.classList.remove('open'); }

skiesList.addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-act]');
  const li = e.target.closest('.sky-item');
  if(!btn || !li) return;
  const id = li.dataset.id;
  const entry = skyEntry(id);
  if(!entry) return;
  const act = btn.dataset.act;

  if(act === 'go'){
    if(id === currentSkyId) closeSkies(); else await travelTo(id);
  }else if(act === 'export'){
    await exportSky(id);
  }else if(act === 'rename'){
    const name = prompt('Nuevo nombre para esta galaxia:', entry.name);
    if(name === null) return;
    entry.name = uniqueSkyName(name, id);
    await saveSkiesMeta();
    renderSkyList();
    updateSkyButton();
  }else if(act === 'delete'){
    const list = id === currentSkyId ? games : await readSky(id);
    if(!confirm(`¿Eliminar la galaxia «${entry.name}» y sus ${list.length} astro${list.length === 1 ? '' : 's'}? No se puede deshacer. Si quieres conservarla, expórtala antes como JSON.`)) return;
    if(id === currentSkyId){
      const other = skiesMeta.skies.find(x => x.id !== id);
      await travelTo(other.id);
    }
    skiesMeta.skies = skiesMeta.skies.filter(x => x.id !== id);
    await saveSkiesMeta();
    await deleteSkyData(id);
    if(!skiesOverlay.classList.contains('open')) openSkies(); else renderSkyList();
    skiesNote(`Se eliminó «${entry.name}».`);
  }
});

async function createSky(){
  const input = $('skyNewName');
  try{
    const id = await addSky(input.value, []);
    input.value = '';
    await travelTo(id);
  }catch(err){
    skiesNote(err.message || 'No se pudo crear la galaxia.', true);
  }
}
$('skyNewBtn').onclick = createSky;
$('skyNewName').addEventListener('keydown', (e) => { if(e.key === 'Enter'){ e.preventDefault(); createSky(); } });

$('skyImportBtn').onclick = () => $('skyImportFile').click();
$('skyImportFile').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if(!file) return;
  skiesNote('Leyendo el archivo…');
  try{
    const r = await importSkyFile(file);
    const id = await addSky(r.name, r.list);
    await travelTo(id);
    if(r.skipped) showStatus(`Se importó la galaxia, pero ${r.skipped} entrada${r.skipped === 1 ? '' : 's'} del archivo no era${r.skipped === 1 ? '' : 'n'} válida${r.skipped === 1 ? '' : 's'} y se omitió${r.skipped === 1 ? '' : 'eron'}.`);
  }catch(err){
    skiesNote(err.message || 'No se pudo importar ese archivo.', true);
  }
});

skyBtn.onclick = openSkies;
$('skiesClose').onclick = closeSkies;
skiesOverlay.addEventListener('click', (e) => { if(e.target === skiesOverlay) closeSkies(); });
// Escape cierra primero esta ventana, sin tocar el panel de detalle
document.addEventListener('keydown', (e) => {
  if(e.key === 'Escape' && skiesOverlay.classList.contains('open')){
    e.stopPropagation();
    closeSkies();
  }
}, true);

// ---- inicio ----
(async function init(){
  await loadGames();
  updateSkyButton();
  touchSkyMeta();
  render();
  updateStorageInfo();
  setView('sky');
  if(needsFit && view === 'sky') fitView();
  if(!REDUCE_MOTION) requestAnimationFrame(tick);
})();
