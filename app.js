'use strict';

/* ================= Veritabanı (telefonun içinde, IndexedDB) ================= */
const DB_NAME = 'aritma-bakim';
const DB_VER = 1;
let db;

const DEMO_DB = 'aritma-demo';
let DEMO = false;
try { DEMO = sessionStorage.getItem('aritma-demo') === '1'; } catch { /* yok */ }

function deleteDB(name) {
  return new Promise(resolve => {
    const r = indexedDB.deleteDatabase(name);
    r.onsuccess = r.onerror = r.onblocked = () => resolve();
  });
}

function openDB(name = DB_NAME) {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(name, DB_VER);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('customers')) d.createObjectStore('customers', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('services')) {
        const s = d.createObjectStore('services', { keyPath: 'id' });
        s.createIndex('customerId', 'customerId');
      }
      if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'key' });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function getAll(store) {
  return new Promise((resolve, reject) => {
    const r = db.transaction(store, 'readonly').objectStore(store).getAll();
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

// Yazma işlemi tamamen diske işlenince biter (oncomplete).
function write(stores, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, 'readwrite', { durability: 'strict' });
    fn(t);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('İşlem iptal edildi'));
  });
}

let C = [], S = [], META = {};

async function load() {
  C = await getAll('customers');
  S = await getAll('services');
  META = {};
  (await getAll('meta')).forEach(x => { META[x.key] = x.value; });
}

const setMeta = (key, value) => write(['meta'], t => t.objectStore('meta').put({ key, value }));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

/* ================= Yardımcılar ================= */
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const today = () => iso(new Date());
function addMonths(s, n) {
  const d = parse(s), day = d.getDate();
  d.setDate(1); d.setMonth(d.getMonth() + n);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return iso(d);
}
const daysBetween = (a, b) => Math.round((parse(b) - parse(a)) / 86400000);
const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const DAYS = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
const fmt = s => { if (!s) return '—'; const d = parse(s); return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`; };
const fmtShort = s => { const d = parse(s); return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}`; };
// GG.AA.YYYY <-> YYYY-AA-GG
const toTR = s => (s ? fmt(s) : '');
function fromTR(v) {
  const m = String(v || '').trim().match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (!m) return null;
  const d = Number(m[1]), mo = Number(m[2]), y = Number(m[3]);
  const dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return iso(dt);
}
function dateField(name, isoVal, required) {
  return `<div class="date-field">
    <input name="${name}" class="dtext" inputmode="numeric" placeholder="GG.AA.YYYY" maxlength="10" value="${esc(toTR(isoVal))}" autocomplete="off"${required ? ' required' : ''}>
    <button type="button" class="date-btn" data-act="pick" aria-label="Takvimden seç">${I.cal}</button>
    <input type="date" class="date-native" tabindex="-1" aria-hidden="true" value="${esc(isoVal || '')}">
  </div>`;
}
const fmtLong = s => { const d = parse(s); return `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`; };

const esc = v => String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const norm = s => String(s || '').toLocaleLowerCase('tr').replace(/\s+/g, '');

const digits = p => String(p || '').replace(/\D/g, '');
function intl(p) {
  let d = digits(p);
  if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0')) d = '90' + d.slice(1);
  else if (d.length === 10) d = '90' + d;
  return d;
}
const DEFAULT_TEMPLATE = 'Merhaba {ad}, arıtma cihazınızın bakım zamanı geldi ({tarih}). Size uygun bir gün var mı?';
function reminderText(c) {
  return ((c.customMsg && c.customMsg.trim()) || META.template || DEFAULT_TEMPLATE)
    .replaceAll('{ad}', c.name)
    .replaceAll('{tarih}', c.nextDue ? fmt(c.nextDue) : '')
    .replaceAll('{periyot}', String(c.periodMonths || ''));
}
const telHref = c => 'tel:+' + intl(c.phone);
const smsHref = c => 'sms:+' + intl(c.phone) + '?body=' + encodeURIComponent(reminderText(c));
const waHref = c => 'https://wa.me/' + intl(c.phone) + '?text=' + encodeURIComponent(reminderText(c));
const PREFS = [['call', 'Ara'], ['sms', 'SMS'], ['wa', 'WhatsApp']];
const prefOf = c => (['call', 'sms', 'wa'].includes(c.contactPref) ? c.contactPref : 'call');
// Mesaj kanalı: WhatsApp tercih edildiyse WhatsApp, değilse SMS
const msgHref = c => (prefOf(c) === 'wa' ? waHref(c) : smsHref(c));
function quickAct(c) {
  const p = prefOf(c);
  if (p === 'sms') return { href: smsHref(c), icon: I.msg, label: 'SMS gönder' };
  if (p === 'wa') return { href: waHref(c), icon: I.wa, label: 'WhatsApp' };
  return { href: telHref(c), icon: I.phone, label: 'Ara' };
}
const mapHref = c => 'geo:0,0?q=' + encodeURIComponent(c.address);

const JOBS = ['Sediment filtre', 'Granül karbon filtre', 'Blok karbon filtre', 'Membran', 'Post karbon filtre', 'Mineral filtre', 'Tank / basınç kontrolü', 'Musluk / conta'];
const DEVICES = ['5 aşamalı RO', 'Pompalı RO', 'Tezgah altı RO', 'Tezgah üstü', 'Endüstriyel'];

function statusOf(c) {
  if (!c.nextDue) return { k: 'none', diff: Infinity };
  const diff = daysBetween(today(), c.nextDue);
  return { k: diff < 0 ? 'late' : diff <= 7 ? 'week' : diff <= 30 ? 'month' : 'later', diff };
}
function badge(c) {
  const { k, diff } = statusOf(c);
  if (k === 'none') return '<span class="badge b-none">Tarih yok</span>';
  const t = diff < 0 ? `${-diff} gün gecikti` : diff === 0 ? 'Bugün' : diff <= 30 ? `${diff} gün kaldı` : fmtShort(c.nextDue);
  return `<span class="badge b-${k}">${t}</span>`;
}
const servicesOf = cid => S.filter(s => s.customerId === cid).sort((a, b) => b.date.localeCompare(a.date));

/* ================= İkonlar ================= */
const sv = (p, sz = 20) => `<svg width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const I = {
  plus: sv('<path d="M12 5v14M5 12h14"/>', 22),
  back: sv('<path d="m15 18-6-6 6-6"/>', 24),
  search: sv('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>', 18),
  gear: sv('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>', 22),
  phone: sv('<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/>', 18),
  msg: sv('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>', 18),
  wa: sv('<path d="M3 21l1.7-5A8.5 8.5 0 1 1 8 19.3z"/><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5"/>', 18),
  pin: sv('<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>', 20),
  cal: sv('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>', 20),
  pencil: sv('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>', 21),
  nav: sv('<path d="m3 11 19-9-9 19-2-8z"/>', 16),
  note: sv('<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>', 18),
  down: sv('<path d="m6 9 6 6 6-6"/>', 16),
  up: sv('<path d="m18 15-6-6-6 6"/>', 16),
  plusSm: sv('<path d="M12 5v14M5 12h14"/>', 14),
  book: sv('<path d="M4 4a2 2 0 0 1 2-2h12v20H6a2 2 0 0 1-2-2z"/><circle cx="12" cy="10" r="3"/><path d="M8 17c.7-1.8 2.2-3 4-3s3.3 1.2 4 3"/><path d="M2 7h3M2 12h3M2 17h3"/>', 20),
  check: sv('<path d="M5 12.5l4.5 4.5L19 7.5"/>', 18),
  checkSm: sv('<path d="M5 12.5l4.5 4.5L19 7.5"/>', 14),
  warn: sv('<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>', 18)
};

/* ================= Ekranlar ================= */
const ui = { q: '', showLater: (() => { try { return localStorage.getItem('aritma-later') === '1'; } catch { return false; } })() };
const $app = document.getElementById('app');

function backupBanner() {
  if (DEMO || !C.length) return '';
  const last = META.lastBackup;
  const days = last ? Math.floor((Date.now() - new Date(last).getTime()) / 86400000) : null;
  if (days !== null && days < 7) return '';
  const txt = days === null ? 'Henüz yedek alınmadı' : `Son yedek ${days} gün önce`;
  return `<div class="banner">${I.warn}<span>${txt}</span><a href="#settings">Yedek al</a></div>`;
}

function sortByDue(list) {
  return list.sort((a, b) => (a.nextDue || '9999').localeCompare(b.nextDue || '9999') || a.name.localeCompare(b.name, 'tr'));
}

function feedBadge(c) {
  const { k, diff } = statusOf(c);
  if (k === 'none') return '<span class="badge b-none">Tarih yok</span>';
  let t;
  if (diff < 0) t = `${-diff} gün gecikti`;
  else if (diff === 0) t = 'Bugün';
  else if (diff === 1) t = 'Yarın';
  else if (diff <= 7) t = `${weekday(c.nextDue)} · ${diff} gün`;
  else if (diff <= 30) t = `${diff} gün`;
  else t = fmt(c.nextDue);
  return `<span class="badge b-${k}">${t}</span>`;
}

function fcard(c) {
  const sub = [c.address, c.device].filter(Boolean).map(esc).join(' · ');
  const card = `<article class="fcard ${statusOf(c).k === 'late' ? 'is-late' : ''}">
    <a class="fmain" href="#c/${c.id}" draggable="false">
      <div class="grow">
        <div class="fname">${esc(c.name)}</div>
        ${sub ? `<div class="muted sm ell">${sub}</div>` : ''}
      </div>
      ${feedBadge(c)}
    </a>
    ${c.phone ? (q => `<a class="call-sq" href="${esc(q.href)}" draggable="false" aria-label="${q.label}: ${esc(c.name)}">${q.icon}</a>`)(quickAct(c)) : ''}
  </article>`;
  if (!c.phone) return card;
  const msgKind = prefOf(c) === 'wa' ? 'WhatsApp' : 'SMS';
  return `<div class="swipe" data-call="${esc(telHref(c))}" data-msg="${esc(msgHref(c))}">
    <div class="swipe-bg" aria-hidden="true"><span class="sb-call">${I.phone}Ara</span><span class="sb-msg">${msgKind}${prefOf(c) === 'wa' ? I.wa : I.msg}</span></div>
    ${card}
  </div>`;
}

const GROUPS = [
  { k: 'late', label: 'Gecikmiş', test: d => d < 0 },
  { k: 'week', label: 'Bu hafta', test: d => d >= 0 && d <= 7 },
  { k: 'month', label: 'Bu ay', test: d => d > 7 && d <= 30 },
  { k: 'later', label: 'Daha sonra', test: d => d > 30 }
];

function listHTML() {
  if (!C.length) {
    return `<div class="empty"><div>Henüz müşteri yok.</div><a class="btn primary" href="#new">${I.plus}Müşteri ekle</a><a class="link" href="#settings">Yedekten geri yükle</a></div>`;
  }
  const q = norm(ui.q);
  if (q) {
    const found = sortByDue(C.filter(c => norm([c.name, c.phone, digits(c.phone), c.address, c.device].join(' ')).includes(q)));
    return found.length ? found.map(fcard).join('') : '<div class="empty">Aramaya uyan müşteri yok.</div>';
  }
  const sorted = sortByDue(C.slice());
  return GROUPS.map(g => {
    const items = sorted.filter(c => g.test(statusOf(c).diff));
    if (!items.length) return '';
    const head = `<div class="ghead g-${g.k}"><span class="dot"></span><span class="glabel">${g.label}</span><span class="muted">${items.length}</span></div>`;
    if (g.k === 'later' && !ui.showLater) {
      return head + `<button class="more-btn" data-act="later">${items.length} müşteriyi göster ${I.down}</button>`;
    }
    return head + items.map(fcard).join('') +
      (g.k === 'later' ? `<button class="more-btn" data-act="later">Gizle ${I.up}</button>` : '');
  }).join('');
}

function viewList() {
  return `<header class="top">
    <div class="row between">
      <div><div class="muted sm">${fmtLong(today())}</div><h1>Bakımlar</h1></div>
      <div class="row gap8">
        <a class="icon-btn ghost" href="#settings" aria-label="Ayarlar ve yedek">${I.gear}</a>
        ${CONTACTS_OK
          ? `<button class="icon-btn primary" data-act="addMenu" aria-label="Yeni müşteri">${I.plus}</button>`
          : `<a class="icon-btn primary" href="#new" aria-label="Yeni müşteri">${I.plus}</a>`}
      </div>
    </div>
    <label class="search">${I.search}<input id="q" type="search" placeholder="Müşteri, adres veya telefon ara" value="${esc(ui.q)}" autocomplete="off" aria-label="Ara"></label>
  </header>
  ${backupBanner()}
  <main class="list" id="list">${listHTML()}</main>`;
}

function relAgo(isoDate) {
  const d = daysBetween(isoDate, today());
  if (d < 0) return 'İleri tarih';
  if (d === 0) return 'Bugün';
  if (d < 31) return `${d} gün önce`;
  const m = Math.floor(d / 30.44);
  if (m < 12) return `${m} ay önce`;
  const y = Math.floor(m / 12), r = m % 12;
  return r ? `${y} yıl ${r} ay önce` : `${y} yıl önce`;
}
const weekday = s => DAYS[parse(s).getDay()];
const tile = (label, value, sub, cls = '') => `<div class="tile ${cls}"><div class="t-lbl">${label}</div><div class="t-val">${value}</div>${sub ? `<div class="t-sub">${sub}</div>` : ''}</div>`;

function viewDetail(id) {
  const c = C.find(x => x.id === id);
  if (!c) return viewMissing();
  const st = statusOf(c);
  const hist = servicesOf(c.id);
  const last = hist[0];
  const memb = hist.find(s => (s.jobs || []).includes('Membran'));

  let statusTiles;
  if (st.k === 'none') {
    statusTiles = `<div class="tile wide"><div class="t-lbl">Sonraki bakım</div><div class="t-val sm">Tarih girilmedi</div></div>`;
  } else {
    const left = st.diff < 0 ? tile('Geciken', -st.diff, 'gün', 'big')
      : st.diff === 0 ? tile('Bakım', 'Bugün', weekday(c.nextDue), 'big')
      : tile('Bakıma kalan', st.diff, 'gün', 'big');
    statusTiles = left + tile('Bakım tarihi', fmt(c.nextDue), weekday(c.nextDue), 'date');
  }

  const lastTiles = [];
  if (last && last.tdsIn) lastTiles.push(tile('Giriş TDS', esc(last.tdsIn), 'ppm', 'mini'));
  if (last && last.tdsOut) lastTiles.push(tile('Çıkış TDS', esc(last.tdsOut), 'ppm', 'mini'));
  if (memb) lastTiles.push(tile('Membran', fmt(memb.date), relAgo(memb.date), 'mini'));

  const tags = s => s.jobs && s.jobs.length ? `<div class="tags">${s.jobs.map(j => `<span class="tag done">${I.checkSm}${esc(j)}</span>`).join('')}</div>` : '';

  return `  <div class="mini-bar" id="miniBar" hidden>
    <a class="icon-btn ghost" href="#" aria-label="Geri">${I.back}</a>
    <div class="grow mini-name">${esc(c.name)}</div>
    ${c.phone ? `<a class="pill-call" href="${esc(telHref(c))}">${I.phone}Ara</a>` : ''}
  </div>
  <main class="content">
    <section class="card hero-card" id="hero">
    <div class="row gap8">
      <a class="icon-btn ghost back" href="#" aria-label="Geri">${I.back}</a>
      <div class="grow">
        <h1 class="cname">${esc(c.name)}</h1>
        ${c.phone ? `<div class="muted sm phone-copy" data-phone="${esc(c.phone)}" title="Basılı tut: kopyala">${esc(c.phone)}</div>` : ''}
      </div>
      <a class="icon-btn ghost" href="#c/${c.id}/edit" aria-label="Müşteriyi düzenle">${I.pencil}</a>
    </div>
    ${c.phone ? `<div class="actions3">
      <a class="${prefOf(c) === 'call' ? 'main' : ''}" href="${esc(telHref(c))}">${I.phone}Ara</a>
      <a class="${prefOf(c) === 'sms' ? 'main' : ''}" href="${esc(smsHref(c))}">${I.msg}SMS</a>
      <a class="${prefOf(c) === 'wa' ? 'main' : ''}" href="${esc(waHref(c))}" rel="noreferrer">${I.wa}WhatsApp</a>
    </div>` : ''}
    </section>
    <section class="status ${st.k === 'late' ? 'late' : st.k === 'week' ? 'week' : ''}">
      <div class="tiles2">${statusTiles}</div>
      <div class="row gap8">
        ${c.phone ? `<a class="btn outline" href="${esc(msgHref(c))}" rel="noreferrer">Hatırlatma gönder</a>` : ''}
        <a class="btn light" href="#s/${c.id}">Bakımı yap</a>
      </div>
    </section>

    ${c.address || c.addrNote ? `<section class="card addr">
      <span class="muted">${I.pin}</span>
      <div class="grow">
        ${c.address ? `<div class="addr-main">${esc(c.address)}</div>` : ''}
        ${c.addrNote ? `<div class="muted sm">${esc(c.addrNote)}</div>` : ''}
      </div>
      ${c.address ? `<a class="btn soft map-btn" href="${esc(mapHref(c))}">${I.nav}Harita</a>` : ''}
    </section>` : ''}

    ${last ? `<a class="card" href="#s/${c.id}/${last.id}">
      <div class="muted sm">Son bakım</div>
      <div class="tiles-n" style="grid-template-columns: repeat(${last.price ? 2 : 1}, minmax(0, 1fr))">
        ${tile('Tarih', fmt(last.date), relAgo(last.date), 'mini lg')}
        ${last.price ? tile('Ücret', '₺' + esc(last.price), '', 'mini lg') : ''}
      </div>
      ${last.jobs && last.jobs.length ? `<div class="sect"><div class="sect-h">Yapılan işler</div>${tags(last)}</div>` : ''}
      ${lastTiles.length ? `<div class="sect"><div class="sect-h">Ölçümler</div><div class="tiles-n" style="grid-template-columns: repeat(${lastTiles.length}, minmax(0, 1fr))">${lastTiles.join('')}</div></div>` : ''}
      ${last.note ? `<div class="muted sm" style="white-space:pre-line">${esc(last.note)}</div>` : ''}
    </a>` : '<div class="card muted sm">Henüz bakım kaydı yok. İlk bakımı “Bakımı yap” ile ekle.</div>'}

    <div class="tiles3">
      ${tile('Cihaz', esc(c.device || '—'), '', 'info')}
      ${tile('Kurulum', fmt(c.installDate), '', 'info')}
      ${tile('Periyot', `${c.periodMonths || 6} ayda bir`, '', 'info')}
    </div>

    ${c.notes ? `<section class="card note-card"><span class="muted">${I.note}</span><div class="grow" style="white-space:pre-line">${esc(c.notes)}</div></section>` : ''}

    ${hist.length > 1 ? `<h2>Önceki bakımlar</h2>
    ${hist.slice(1).map(s => {
      const line = [s.tdsIn || s.tdsOut ? `TDS ${esc(s.tdsIn || '—')} → ${esc(s.tdsOut || '—')} ppm` : '', s.note ? esc(s.note) : ''].filter(Boolean).join(' · ');
      return `<a class="card" href="#s/${c.id}/${s.id}">
        <div class="row between strong15"><span>${fmt(s.date)}</span><span>${s.price ? '₺' + esc(s.price) : ''}</span></div>
        ${tags(s)}
        ${line ? `<div class="muted sm" style="white-space:pre-line">${line}</div>` : ''}
      </a>`;
    }).join('')}` : ''}
  </main>`;
}

function viewCustomerForm(id) {
  const c = id ? C.find(x => x.id === id) : null;
  if (id && !c) return viewMissing();
  const pre = !c && ui.prefill ? ui.prefill : null;
  ui.prefill = null;
  const v = c || { periodMonths: 6, nextDue: addMonths(today(), 6), name: pre ? pre.name : '', phone: pre ? pre.phone : '' };
  const periods = [3, 4, 6, 12];
  const curPer = Number(v.periodMonths) || 6;
  const perCustom = !periods.includes(curPer);
  return `<header class="top compact">
    <a class="icon-btn ghost back" href="${c ? '#c/' + c.id : '#'}" aria-label="Geri">${I.back}</a>
    <div class="title">${c ? 'Müşteriyi düzenle' : 'Yeni müşteri'}</div>
  </header>
  <main class="content">
    <form id="cform" data-id="${c ? c.id : ''}" novalidate>
      <div class="form-err" id="formErr" hidden></div>
      ${pre ? `<div class="okbox">${I.check}Ad ve telefon rehberden alındı</div>` : ''}
      <label class="field"><span>Ad soyad / firma <span class="req" aria-hidden="true">*</span></span>
        <input name="name" required value="${esc(v.name)}" autocomplete="off"></label>
      <div class="field"><label for="f-phone">Telefon <span class="req" aria-hidden="true">*</span></label>
        <div class="row gap8">
          <input id="f-phone" name="phone" type="tel" inputmode="tel" value="${esc(v.phone)}" placeholder="0532 111 22 33" autocomplete="off" style="flex:1; min-width:0">
          ${CONTACTS_OK ? `<button type="button" class="btn soft" style="flex:none" data-act="pickPhone">${I.book}Rehberden</button>` : ''}
        </div>
        <div class="dup-warn" id="dupWarn" hidden></div>
      </div>
      <div class="field">İletişim tercihi
        <div class="seg">${PREFS.map(([k, l]) => `<label><input type="radio" name="contactPref" value="${k}" ${prefOf(v) === k ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>
      </div>
      <div class="field"><label for="f-customMsg">Özel hatırlatma mesajı <span class="muted" style="font-weight:400">(boşsa genel mesaj)</span></label>
        ${msgEditor('customMsg', v.customMsg, META.template || DEFAULT_TEMPLATE, 3)}
      </div>
      <label class="field"><span>Adres <span class="req" aria-hidden="true">*</span></span>
        <input name="address" value="${esc(v.address)}" autocomplete="off"></label>
      <label class="field">Adres tarifi
        <input name="addrNote" value="${esc(v.addrNote)}" placeholder="Zil, kat, giriş…" autocomplete="off"></label>
      <label class="field">Cihaz
        <input name="device" list="devices" value="${esc(v.device)}" autocomplete="off">
        <datalist id="devices">${DEVICES.map(d => `<option value="${esc(d)}"></option>`).join('')}</datalist></label>
      <div class="two">
        <label class="field">Kurulum tarihi
          ${dateField('installDate', v.installDate)}</label>
        <label class="field">Bakım periyodu
          <select name="periodMonths">${periods.map(p => `<option value="${p}" ${curPer === p ? 'selected' : ''}>${p} ay</option>`).join('')}<option value="custom" ${perCustom ? 'selected' : ''}>Diğer…</option></select></label>
      </div>
      <div class="field custom-period" id="custPerWrap" ${perCustom ? '' : 'hidden'}>
        <input name="customPeriodMonths" inputmode="numeric" maxlength="2" value="${perCustom ? curPer : ''}" placeholder="örn. 8" autocomplete="off" aria-label="Bakım periyodu, ay">
        <span>ayda bir bakım</span>
      </div>
      <label class="field"><span>Sonraki bakım tarihi <span class="req" aria-hidden="true">*</span></span>
        ${dateField('nextDue', v.nextDue)}</label>
      <label class="field">Notlar
        <textarea name="notes" rows="3">${esc(v.notes)}</textarea></label>
      ${c ? `<button type="button" class="btn danger" data-act="delCustomer" data-id="${c.id}">Müşteriyi sil</button>` : ''}
      <div class="footer-bar"><button class="btn primary big" style="width:100%" type="submit">Kaydet</button></div>
    </form>
  </main>`;
}

function viewServiceForm(cid, sid) {
  const c = C.find(x => x.id === cid);
  if (!c) return viewMissing();
  const s = sid ? S.find(x => x.id === sid) : null;
  if (sid && !s) return viewMissing();
  const v = s || { date: today(), jobs: [], period: c.periodMonths || 6 };
  const other = (v.jobs || []).filter(j => !JOBS.includes(j)).join(', ');
  const per = Number(v.period || c.periodMonths || 6);
  const presets = [3, 6, 12];
  const isCustom = !presets.includes(per);
  return `<header class="top compact">
    <a class="icon-btn ghost back" href="#c/${c.id}" aria-label="Geri">${I.back}</a>
    <div><div class="title">${s ? 'Bakımı düzenle' : 'Bakım kaydı'}</div><div class="muted sm">${esc(c.name)}${c.device ? ' · ' + esc(c.device) : ''}</div></div>
  </header>
  <main class="content">
    <form id="sform" data-cid="${c.id}" data-sid="${s ? s.id : ''}" novalidate>
      <div class="two">
        <label class="field">Tarih ${dateField('date', v.date, true)}</label>
        <label class="field">Ücret (₺) <input name="price" inputmode="decimal" value="${esc(v.price)}" placeholder="0" autocomplete="off"></label>
      </div>
      <div class="field">Yapılan işler
        <div class="checks">${JOBS.map(j => `<label class="check"><input type="checkbox" name="jobs" value="${esc(j)}" ${(v.jobs || []).includes(j) ? 'checked' : ''}>${esc(j)}</label>`).join('')}</div>
      </div>
      <label class="field">Diğer işler (virgülle ayır)
        <input name="other" value="${esc(other)}" autocomplete="off"></label>
      <div class="two">
        <label class="field">Giriş TDS (ppm) <input name="tdsIn" inputmode="numeric" value="${esc(v.tdsIn)}" placeholder="örn. 300" autocomplete="off"></label>
        <label class="field">Çıkış TDS (ppm) <input name="tdsOut" inputmode="numeric" value="${esc(v.tdsOut)}" placeholder="örn. 30" autocomplete="off"></label>
      </div>
      <label class="field">Not
        <textarea name="note" rows="3" placeholder="Sızıntı, değişen parça, müşteri isteği…">${esc(v.note)}</textarea></label>
      <div class="field">Sonraki bakım
        <div class="seg">${presets.map(p => `<label><input type="radio" name="period" value="${p}" ${p === per ? 'checked' : ''}><span>${p} ay</span></label>`).join('')}<label><input type="radio" name="period" value="custom" ${isCustom ? 'checked' : ''}><span>Diğer</span></label></div>
        <div class="custom-period" id="customWrap" ${isCustom ? '' : 'hidden'}>
          <input name="customPeriod" inputmode="numeric" maxlength="2" value="${isCustom ? per : ''}" placeholder="örn. 8" autocomplete="off" aria-label="Ay sayısı">
          <span>ay sonra</span>
        </div>
        <div class="muted sm" style="font-weight:400" id="nextInfo"></div>
      </div>
      ${s ? `<button type="button" class="btn danger" data-act="delService" data-id="${s.id}" data-cid="${c.id}">Bu kaydı sil</button>` : ''}
      <div class="footer-bar"><button class="btn primary big" style="width:100%" type="submit">Kaydet</button></div>
    </form>
  </main>`;
}

function viewSettings() {
  const last = META.lastBackup ? new Date(META.lastBackup) : null;
  const lastTxt = last ? `${fmt(iso(last))} ${pad(last.getHours())}:${pad(last.getMinutes())}` : 'Hiç alınmadı';
  const demoCard = `<section class="card">
      <div style="font-weight:600">Demo modu</div>
      <div class="note-box">${DEMO
        ? 'Şu an demodasın. Gerçek müşterilerin gizli; burada yapılan hiçbir şey gerçek verilere yazılmaz. Çıkınca demo silinir.'
        : 'Uygulamayı müşterine göstermek için. Gerçek müşterilerin gizlenir, uydurma müşterilerle dolu bir kopya açılır. Demoda arama, SMS ve harita çalışmaz.'}</div>
      ${DEMO ? '<button class="btn primary" data-act="demoExit">Demodan çık</button>' : '<button class="btn outline" data-act="demoEnter">Demo modunu aç</button>'}
    </section>`;
  if (DEMO) {
    return `<header class="top compact">
      <a class="icon-btn ghost back" href="#" aria-label="Geri">${I.back}</a>
      <div class="title">Ayarlar</div>
    </header>
    <main class="content">${demoCard}</main>`;
  }
  return `<header class="top compact">
    <a class="icon-btn ghost back" href="#" aria-label="Geri">${I.back}</a>
    <div class="title">Ayarlar ve yedek</div>
  </header>
  <main class="content">
    ${demoCard}
    <section class="card">
      <div style="font-weight:600">Veriler</div>
      <div class="note-box">${C.length} müşteri, ${S.length} bakım kaydı. Bilgiler yalnızca bu telefonda saklanır; internete gönderilmez.</div>
      <div class="note-box" id="persist">Kalıcı depolama kontrol ediliyor…</div>
    </section>

    <section class="card">
      <div style="font-weight:600">Yedek</div>
      <div class="note-box">Son yedek: <b>${lastTxt}</b><br>Telefon değişir, sıfırlanır ya da uygulama silinirse bilgiler yedek dosyasından geri gelir. Yedek dosyasını haftada bir alıp telefon dışında (bilgisayar, USB bellek) sakla.</div>
      <button class="btn primary" data-act="export">Yedek al (dosya indir)</button>
      <label class="btn outline" for="importFile" style="cursor:pointer">Yedekten geri yükle</label>
      <input id="importFile" type="file" accept="application/json,.json" style="display:none">
    </section>

    <section class="card">
      <div style="font-weight:600">Bildirimler</div>
      <div class="note-box">Günde bir kez kontrol edilir; bakımı gelmiş ya da gecikmiş müşteri varsa bildirim gelir. Kontrol telefonda yapılır, hiçbir bilgi dışarı gönderilmez.</div>
      <div class="note-box" id="notifStatus">Kontrol ediliyor…</div>
      ${META.notify
        ? `<button class="btn outline" data-act="notifTest">Deneme bildirimi gönder</button>
           <button class="btn danger" data-act="notifOff">Bildirimleri kapat</button>`
        : `<button class="btn primary" data-act="notifOn">Bildirimleri aç</button>`}
    </section>

    <section class="card">
      <form id="tform">
        <div class="field"><label for="f-template">Genel hatırlatma mesajı</label>
          ${msgEditor('template', META.template || DEFAULT_TEMPLATE, '', 4)}
        </div>
        <button class="btn outline" type="submit">Mesajı kaydet</button>
      </form>
    </section>
  </main>`;
}

function viewMissing() {
  return `<header class="top compact"><a class="icon-btn ghost back" href="#" aria-label="Geri">${I.back}</a><div class="title">Bulunamadı</div></header>
  <main class="content"><div class="empty">Bu kayıt bulunamadı.<a class="btn primary" href="#">Listeye dön</a></div></main>`;
}

/* ================= Mesaj kutusu: etiket ekleme, kontrol, önizleme ================= */
const TAGS = [['ad', 'Ad'], ['tarih', 'Tarih'], ['periyot', 'Periyot']];
const TAG_NAMES = TAGS.map(t => t[0]);

function msgEditor(name, value, placeholder, rows) {
  return `<div class="msg-ed" data-name="${name}">
    <textarea id="f-${name}" name="${name}" rows="${rows}" placeholder="${esc(placeholder)}">${esc(value)}</textarea>
    <div class="chip-row">${TAGS.map(([k, l]) => `<button type="button" class="chip" data-act="ins" data-tag="{${k}}">${I.plusSm}${l}</button>`).join('')}</div>
    <div class="msg-err" hidden></div>
    <div class="msg-prev"><div class="lbl"></div><div class="txt"></div></div>
  </div>`;
}

function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return d[a.length][b.length];
}
function guessTag(frag) {
  const f = frag.toLocaleLowerCase('tr').replace(/[^a-zçğıöşü]/g, '');
  if (!f) return null;
  let best = null, bestD = 99;
  for (const t of TAG_NAMES) {
    const dd = (t.startsWith(f) || f.startsWith(t)) ? 0 : editDistance(f, t);
    if (dd < bestD) { best = t; bestD = dd; }
  }
  return bestD <= 2 ? best : null;
}
// Büyük-küçük harf ve boşluk hatalarını sessizce düzeltir: { Tarih } -> {tarih}
const tagKey = n => n.toLocaleLowerCase('tr').replace(/ı/g, 'i');
const normalizeTags = t => t.replace(/\{\s*([^{}\s]+)\s*\}/gu, (m, n) => (TAG_NAMES.includes(tagKey(n)) ? `{${tagKey(n)}}` : m));
// İlk bozuk etiketi bulur: { from, to }  (to = null: tanınmayan, silinmeli)
function findBadTag(text) {
  const re = /\{([^{}\n]*)\}|\{[^\s{}().,!?;:]*|[^\s{}().,!?;:]*\}/gu;
  let m;
  while ((m = re.exec(text))) {
    const tok = m[0];
    if (m[1] !== undefined && TAG_NAMES.includes(m[1])) continue;
    const g = guessTag(tok);
    return { from: tok, to: g ? `{${g}}` : null };
  }
  return null;
}

function previewCustomer(ed) {
  const f = ed.closest('form');
  if (f && f.id === 'cform') {
    const per = readCustPeriod(f) || 6;
    return { name: f.elements.name.value.trim() || 'Müşteri', nextDue: fromTR(f.elements.nextDue.value) || '', periodMonths: per };
  }
  const c = C.slice().sort((a, b) => (a.nextDue || '9999').localeCompare(b.nextDue || '9999'))[0];
  return c || { name: 'Ayşe Yılmaz', nextDue: today(), periodMonths: 6 };
}

function updateMsgEd(ed) {
  const ta = ed.querySelector('textarea');
  const err = ed.querySelector('.msg-err');
  const bad = findBadTag(ta.value);
  ed.classList.toggle('bad', !!bad);
  if (bad) {
    err.hidden = false;
    err.innerHTML = `<div class="row gap8" style="align-items:flex-start">${I.warn}<span>“${esc(bad.from)}” bozuk bir etiket, müşteriye bu haliyle gider.</span></div>
      <button type="button" class="btn light" data-act="msgfix" data-from="${esc(bad.from)}" data-to="${esc(bad.to || '')}">${bad.to ? `${esc(bad.to)} olarak düzelt` : 'Bozuk kısmı sil'}</button>`;
  } else { err.hidden = true; err.innerHTML = ''; }
  const pc = previewCustomer(ed);
  const custom = ed.dataset.name === 'customMsg';
  const text = normalizeTags(ta.value.trim());
  const used = text || (custom ? (META.template || DEFAULT_TEMPLATE) : DEFAULT_TEMPLATE);
  ed.querySelector('.msg-prev .lbl').textContent = custom
    ? (text ? 'Müşteriye gidecek mesaj' : 'Boş: genel mesaj gidecek')
    : `Örnek önizleme (${pc.name})`;
  ed.querySelector('.msg-prev .txt').textContent = used
    .replaceAll('{ad}', pc.name)
    .replaceAll('{tarih}', pc.nextDue ? fmt(pc.nextDue) : '—')
    .replaceAll('{periyot}', String(pc.periodMonths || ''));
}
const updateAllMsgEd = () => document.querySelectorAll('.msg-ed').forEach(updateMsgEd);

// Kaydetmeden önce: harf hatalarını düzeltir, bozuk etiket varsa durdurur
function checkMsgEd(f) {
  for (const ed of f.querySelectorAll('.msg-ed')) {
    const ta = ed.querySelector('textarea');
    ta.value = normalizeTags(ta.value);
    updateMsgEd(ed);
    if (findBadTag(ta.value)) {
      ed.scrollIntoView({ block: 'center' });
      toast('Mesajda bozuk etiket var');
      return false;
    }
  }
  return true;
}

/* ================= Rehberden müşteri ekleme ================= */
const CONTACTS_OK = !!(navigator.contacts && navigator.contacts.select && 'ContactsManager' in window);

function tidyPhone(p) {
  const d = intl(p);
  if (d.startsWith('90') && d.length === 12) {
    const l = '0' + d.slice(2);
    return `${l.slice(0, 4)} ${l.slice(4, 7)} ${l.slice(7, 9)} ${l.slice(9)}`;
  }
  return String(p || '').trim();
}

function openSheet(html) {
  closeSheet();
  const bg = document.createElement('div');
  bg.className = 'sheet-bg';
  bg.id = 'sheet';
  bg.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><div class="grab"></div>${html}</div>`;
  bg.addEventListener('click', e => { if (e.target === bg) closeSheet(); });
  document.body.appendChild(bg);
}
function closeSheet() {
  const el = document.getElementById('sheet');
  if (el) el.remove();
  if (ui.telResolve) { ui.telResolve(null); ui.telResolve = null; }
}

function chooseTel(name, tels) {
  return new Promise(resolve => {
    openSheet(`<div class="sheet-title">${esc(name || 'Kişi')} · hangi numara?</div>
      ${tels.map(t => `<button class="sheet-opt" data-act="pickTel" data-tel="${esc(t)}">${I.phone}<span>${esc(t)}</span></button>`).join('')}`);
    ui.telResolve = resolve;
  });
}

async function pickContact() {
  let res;
  try { res = await navigator.contacts.select(['name', 'tel'], { multiple: false }); }
  catch { toast('Rehber açılamadı'); return null; }
  if (!res || !res.length) return null;
  const ct = res[0];
  const name = ((ct.name && ct.name[0]) || '').trim();
  const tels = [...new Set((ct.tel || []).map(tidyPhone).filter(Boolean))];
  let phone = tels[0] || '';
  if (tels.length > 1) {
    phone = await chooseTel(name, tels);
    if (!phone) return null;
  }
  return { name, phone };
}

function findDup(phone, exceptId) {
  const d = intl(phone);
  if (d.length < 10) return null;
  return C.find(c => c.id !== exceptId && c.phone && intl(c.phone) === d) || null;
}
function updateDup(f) {
  const w = document.getElementById('dupWarn');
  if (!f || !w) return;
  const dup = findDup(f.elements.phone.value, f.dataset.id);
  w.hidden = !dup;
  w.innerHTML = dup ? `${I.warn}<span>Bu numara <b>${esc(dup.name)}</b> adlı müşteride kayıtlı.</span><a class="link" href="#c/${dup.id}">Müşteriyi aç</a>` : '';
}

/* ================= Zorunlu alan kontrolü ================= */
function phoneValid(p) {
  const d = intl(p);
  return d.startsWith('90') ? d.length === 12 : d.length >= 10 && d.length <= 15;
}
function fieldBox(el) {
  return el.closest('.date-field') || (el.name === 'phone' ? el.closest('.row') : null) || el.closest('.custom-period') || el;
}
function clearFieldErr(el) {
  const box = fieldBox(el);
  box.classList.remove('invalid');
  el.classList.remove('invalid');
  const n = box.nextElementSibling;
  if (n && n.classList.contains('ferr')) n.remove();
}
function clearFieldErrs(f) {
  f.querySelectorAll('.ferr').forEach(e => e.remove());
  f.querySelectorAll('.invalid').forEach(e => e.classList.remove('invalid'));
  const fe = f.querySelector('#formErr'); if (fe) fe.hidden = true;
}
function showFieldErrs(f, errs) {
  const seen = new Set();
  errs.forEach(([el, msg]) => {
    if (!el || seen.has(el)) return;
    seen.add(el);
    const box = fieldBox(el);
    el.classList.add('invalid');
    box.classList.add('invalid');
    box.insertAdjacentHTML('afterend', `<div class="ferr">${I.warn}<span>${msg}</span></div>`);
  });
  const fe = f.querySelector('#formErr');
  if (fe) { fe.hidden = false; fe.innerHTML = `${I.warn}<span>${seen.size} alan eksik ya da hatalı</span>`; }
  const first = errs[0][0];
  first.scrollIntoView({ block: 'center' });
  first.focus({ preventScroll: true });
}

/* ================= Yönlendirme ================= */
function render() {
  const h = location.hash.replace(/^#/, '');
  const p = h.split('/');
  let html;
  if (!h) html = viewList();
  else if (p[0] === 'new') html = viewCustomerForm(null);
  else if (p[0] === 'settings') html = viewSettings();
  else if (p[0] === 'c' && p[2] === 'edit') html = viewCustomerForm(p[1]);
  else if (p[0] === 'c') html = viewDetail(p[1]);
  else if (p[0] === 's') html = viewServiceForm(p[1], p[2]);
  else html = viewList();
  document.body.classList.toggle('demo', DEMO);
  $app.innerHTML = (DEMO ? `<div class="demo-strip"><span><b>Demo</b> · gerçek veriler gizli</span><button data-act="demoExit">Çık</button></div>` : '') + html;
  if (h !== '') window.scrollTo(0, 0);
  if (p[0] === 's') updateNext();
  if (p[0] === 'settings') { showPersist(); showNotif(); }
  updateAllMsgEd();
  if (p[0] === 'new' || p[2] === 'edit') updateDup(document.getElementById('cform'));
}
function go(hash) {
  if (location.hash === hash || (hash === '#' && !location.hash)) render();
  else location.hash = hash;
}
window.addEventListener('hashchange', render);
window.addEventListener('scroll', () => {
  const bar = document.getElementById('miniBar'), hero = document.getElementById('hero');
  if (bar && hero) bar.hidden = window.scrollY < hero.offsetTop + hero.offsetHeight - 8;
}, { passive: true });
document.addEventListener('contextmenu', e => {
  const el = e.target.closest('.phone-copy');
  if (!el) return;
  e.preventDefault();
  const num = el.dataset.phone;
  (navigator.clipboard ? navigator.clipboard.writeText(num) : Promise.reject())
    .then(() => toast('Numara kopyalandı'))
    .catch(() => toast('Kopyalanamadı'));
});

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2600);
}

function readCustPeriod(f) {
  const sel = f.elements.periodMonths.value;
  if (sel !== 'custom') return Number(sel) || 6;
  const n = Number(String(f.elements.customPeriodMonths.value).replace(/\D/g, ''));
  return n >= 1 && n <= 60 ? n : null;
}

// Yeni müşteri: sonraki bakım = kurulum tarihi + periyot.
// Kurulum eskiyse ve bu tarih geçmişte kalıyorsa bugünden sonraki ilk bakım dönemine ilerletilir.
function autoNext(f) {
  if (!f || f.id !== 'cform' || f.dataset.id) return;
  const nd = f.elements.nextDue;
  if (nd.dataset.manual) return;
  const n = readCustPeriod(f);
  if (!n) return;
  const base = fromTR(f.elements.installDate.value) || today();
  let k = 1, v = addMonths(base, n);
  while (v < today() && k < 600) { k++; v = addMonths(base, n * k); }
  nd.value = toTR(v);
  nd.parentElement.querySelector('.date-native').value = v;
}

function readPeriod(f) {
  const sel = (f.querySelector('input[name="period"]:checked') || {}).value || '6';
  if (sel !== 'custom') return Number(sel);
  const n = Number(String(f.elements.customPeriod.value).replace(/\D/g, ''));
  return n >= 1 && n <= 60 ? n : null;
}

function updateNext() {
  const f = document.getElementById('sform');
  const out = document.getElementById('nextInfo');
  if (!f || !out) return;
  const date = fromTR(f.elements.date.value);
  const custom = (f.querySelector('input[name="period"]:checked') || {}).value === 'custom';
  const wrap = document.getElementById('customWrap');
  if (wrap) wrap.hidden = !custom;
  const per = readPeriod(f);
  if (!per) { out.innerHTML = custom ? 'Kaç ay sonra olacağını yaz (1–60).' : ''; return; }
  out.innerHTML = date ? `Hatırlatma tarihi: <b style="color:var(--txt)">${fmt(addMonths(date, per))}</b>` : '';
}

async function showPersist() {
  const el = document.getElementById('persist');
  if (!el) return;
  if (!navigator.storage || !navigator.storage.persisted) { el.textContent = 'Bu tarayıcı kalıcı depolamayı bildirmiyor; düzenli yedek al.'; return; }
  let ok = await navigator.storage.persisted();
  if (!ok && navigator.storage.persist) ok = await navigator.storage.persist();
  el.innerHTML = ok
    ? '<span class="ok">Kalıcı depolama açık: telefon yer açmak için verileri silmez.</span>'
    : '<span class="warn">Kalıcı depolama verilmedi. Uygulamayı ana ekrana yükle ve düzenli yedek al.</span>';
}

/* ================= Bildirimler ================= */
const SYNC_TAG = 'bakim-kontrol';

async function swReg() {
  if (!('serviceWorker' in navigator)) return null;
  return navigator.serviceWorker.ready;
}

async function registerPeriodic() {
  const reg = await swReg();
  if (!reg || !('periodicSync' in reg)) return false;
  try {
    const st = await navigator.permissions.query({ name: 'periodic-background-sync' });
    if (st.state !== 'granted') return false;
    await reg.periodicSync.register(SYNC_TAG, { minInterval: 12 * 60 * 60 * 1000 });
    return true;
  } catch { return false; }
}

async function periodicActive() {
  const reg = await swReg();
  if (!reg || !('periodicSync' in reg)) return false;
  try { return (await reg.periodicSync.getTags()).includes(SYNC_TAG); } catch { return false; }
}

async function enableNotif() {
  if (!('Notification' in window)) { toast('Bu telefon bildirimleri desteklemiyor'); return; }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') { toast('Bildirim izni verilmedi'); return; }
  await setMeta('notify', true);
  await load();
  const ok = await registerPeriodic();
  toast(ok ? 'Bildirimler açıldı' : 'İzin verildi, ama arka plan kontrolü açılamadı');
  render();
}

async function disableNotif() {
  await setMeta('notify', false);
  const reg = await swReg();
  if (reg && 'periodicSync' in reg) { try { await reg.periodicSync.unregister(SYNC_TAG); } catch { /* yok */ } }
  await load();
  toast('Bildirimler kapatıldı');
  render();
}

async function testNotif() {
  const reg = await swReg();
  if (!reg || !reg.active) { toast('Uygulama henüz hazır değil, tekrar dene'); return; }
  reg.active.postMessage('test-bildirim');
}

async function showNotif() {
  const el = document.getElementById('notifStatus');
  if (!el) return;
  if (!('Notification' in window)) { el.innerHTML = '<span class="warn">Bu tarayıcı bildirim desteklemiyor.</span>'; return; }
  if (!META.notify) { el.textContent = 'Bildirimler kapalı.'; return; }
  if (Notification.permission !== 'granted') { el.innerHTML = '<span class="warn">Bildirim izni kapalı. Telefon ayarlarından bu uygulamaya bildirim izni ver.</span>'; return; }
  const active = (await periodicActive()) || (await registerPeriodic());
  el.innerHTML = active
    ? '<span class="ok">Bildirimler açık. Günlük kontrol çalışıyor.</span>'
    : '<span class="warn">İzin var ama günlük kontrol çalışmıyor. Uygulamayı Chrome menüsünden “Uygulamayı yükle” ile kurup ana ekrandaki simgeden aç.</span>';
}

/* ================= Örnek müşteri (bir kez eklenir, silinebilir) ================= */
async function seedDemo() {
  const daysAgo = n => iso(new Date(Date.now() - n * 86400000));
  const cid = uid();
  const s1 = daysAgo(75), s2 = daysAgo(167), s3 = daysAgo(259);
  const now = new Date().toISOString();
  const cust = {
    id: cid, name: 'Mehmet Demir (örnek)', phone: '0500 000 00 00',
    address: 'Yıldız Mah. Çınar Sk. No:8 D:3, Merkez', addrNote: 'Mavi kapı, zil: Demir',
    device: '5 aşamalı RO', installDate: addMonths(today(), -13), periodMonths: 3,
    nextDue: addMonths(s1, 3), notes: 'Giriş suyu kireçli, bakımda sediment filtreyi mutlaka değiştir.',
    createdAt: now, updatedAt: now
  };
  const servs = [
    { id: uid(), customerId: cid, date: s1, price: '1.450', jobs: ['Sediment filtre', 'Granül karbon filtre', 'Blok karbon filtre'], tdsIn: '320', tdsOut: '26', note: '', period: 3, createdAt: now },
    { id: uid(), customerId: cid, date: s2, price: '2.900', jobs: ['Sediment filtre', 'Membran', 'Post karbon filtre'], tdsIn: '340', tdsOut: '18', note: 'Membran değişti, musluk contası yenilendi.', period: 3, createdAt: now },
    { id: uid(), customerId: cid, date: s3, price: '1.300', jobs: ['Sediment filtre', 'Granül karbon filtre', 'Blok karbon filtre'], tdsIn: '', tdsOut: '', note: 'Hortum bağlantısındaki sızıntı giderildi.', period: 3, createdAt: now }
  ];
  await write(['customers', 'services', 'meta'], t => {
    t.objectStore('customers').put(cust);
    servs.forEach(x => t.objectStore('services').put(x));
    t.objectStore('meta').put({ key: 'demoSeeded', value: true });
  });
}

/* ================= Demo modu (ayrı veritabanı, gerçek veriye dokunmaz) ================= */
async function seedDemoData() {
  const now = new Date().toISOString();
  const plus = n => iso(new Date(Date.now() + n * 86400000));
  const rows = [
    ['Ayşe Yılmaz', 'Cumhuriyet Mah. 12. Sok. No:4', 'Bina arkasındaki giriş', '5 aşamalı RO', 6, -5],
    ['Kardeşler Lokanta', 'Liman Cad. No:15', 'Mutfak girişi', 'Endüstriyel 400 GPD', 3, -2],
    ['Hasan Çelik', 'Gazi Mah. Fındık Sok. No:7', '', 'Pompalı RO', 6, 0],
    ['Fatma Demir', 'Yeşiltepe Köyü, Çay Sok. No:2', 'Caminin karşısı', '5 aşamalı RO', 6, 1],
    ['Mustafa Aydın', 'Atatürk Cad. No:88 D:3', 'Zil: Aydın', 'Tezgah altı RO', 6, 4],
    ['Elif Şahin', 'Kale Mah. 3. Sok. No:11', '', '5 aşamalı RO', 12, 12],
    ['Güneş Pastanesi', 'Çarşı İçi No:21', 'Arka kapıdan', 'Endüstriyel 400 GPD', 3, 25],
    ['Zeynep Arslan', 'Bahçelievler Mah. Gül Sok. No:5', '', 'Tezgah üstü', 6, 70],
    ['Ahmet Koç', 'Fatih Mah. Okul Sok. No:9', 'Mavi kapı', '5 aşamalı RO', 12, 140]
  ];
  const jobSets = [
    ['Sediment filtre', 'Granül karbon filtre', 'Blok karbon filtre'],
    ['Sediment filtre', 'Membran', 'Post karbon filtre'],
    ['Sediment filtre', 'Granül karbon filtre', 'Blok karbon filtre', 'Mineral filtre']
  ];
  const custs = [], servs = [];
  rows.forEach(([name, address, addrNote, device, period, diff], i) => {
    const id = uid(), nextDue = plus(diff);
    const last = addMonths(nextDue, -period), prev = addMonths(last, -period);
    custs.push({ id, name, phone: '0500 000 00 ' + pad(i + 10), address, addrNote, device, periodMonths: period,
      contactPref: i === 4 ? 'wa' : i % 3 === 1 ? 'sms' : 'call',
      customMsg: i === 2 ? 'Hasan abi selam, arıtmanın filtre zamanı geldi ({tarih}). Hangi gün uygun olur?' : '',
      installDate: addMonths(prev, -period), nextDue, notes: i === 0 ? 'Giriş suyu kireçli, sediment filtreyi her bakımda değiştir.' : '', createdAt: now, updatedAt: now });
    servs.push({ id: uid(), customerId: id, date: last, price: String(1300 + i * 50).replace(/\B(?=(\d{3})+$)/, '.'), jobs: jobSets[i % 3],
      tdsIn: String(290 + i * 7), tdsOut: String(18 + i), note: '', period, createdAt: now });
    servs.push({ id: uid(), customerId: id, date: prev, price: '2.900', jobs: jobSets[(i + 1) % 3],
      tdsIn: String(300 + i * 5), tdsOut: String(22 + i), note: i % 2 ? 'Musluk contası yenilendi.' : '', period, createdAt: now });
  });
  await write(['customers', 'services', 'meta'], t => {
    custs.forEach(c => t.objectStore('customers').put(c));
    servs.forEach(x => t.objectStore('services').put(x));
    t.objectStore('meta').put({ key: 'demoSeeded', value: true });
    if (META.template) t.objectStore('meta').put({ key: 'template', value: META.template });
  });
}

async function enterDemo() {
  db.close();
  await deleteDB(DEMO_DB);
  db = await openDB(DEMO_DB);
  DEMO = true;
  try { sessionStorage.setItem('aritma-demo', '1'); } catch { /* yok */ }
  await seedDemoData();
  await load();
  ui.q = '';
  toast('Demo modu açık');
  go('#');
}

async function exitDemo() {
  db.close();
  await deleteDB(DEMO_DB);
  db = await openDB(DB_NAME);
  DEMO = false;
  try { sessionStorage.removeItem('aritma-demo'); } catch { /* yok */ }
  await load();
  ui.q = '';
  toast('Demodan çıkıldı');
  go('#');
}

// Demoda arama, SMS, WhatsApp ve harita bağlantıları çalışmaz.
document.addEventListener('click', e => {
  if (!DEMO) return;
  const a = e.target.closest('a[href]');
  if (!a) return;
  const h = a.getAttribute('href');
  if (!/^(tel:|sms:|geo:|https:\/\/wa\.me)/.test(h)) return;
  e.preventDefault();
  e.stopPropagation();
  toast(h.startsWith('tel:') ? 'Demo: arama yapılmaz' : h.startsWith('geo:') ? 'Demo: harita açılmaz' : 'Demo: mesaj gönderilmez');
}, true);

/* ================= İşlemler ================= */
async function saveCustomer(f) {
  const fd = new FormData(f);
  const name = String(fd.get('name') || '').trim();
  clearFieldErrs(f);
  const errs = [];
  const need = (cond, el, msg) => { if (cond) errs.push([el, msg]); };
  need(!name, f.elements.name, 'Ad soyad gerekli');
  const phoneRaw = String(fd.get('phone') || '').trim();
  need(!phoneRaw, f.elements.phone, 'Telefon gerekli');
  need(phoneRaw && !phoneValid(phoneRaw), f.elements.phone, 'Numara eksik ya da hatalı. Örnek: 0532 111 22 33');
  need(!String(fd.get('address') || '').trim(), f.elements.address, 'Adres gerekli');
  const dates = {};
  for (const [k, required] of [['installDate', false], ['nextDue', true]]) {
    const raw = String(fd.get(k) || '').trim();
    dates[k] = raw ? fromTR(raw) : '';
    need(required && !raw, f.elements[k], 'Sonraki bakım tarihi gerekli');
    need(dates[k] === null, f.elements[k], 'Tarih eksik ya da hatalı. Örnek: 02.03.2027');
  }
  const periodMonths = readCustPeriod(f);
  need(!periodMonths, f.elements.customPeriodMonths, 'Ay sayısı 1 ile 60 arasında olmalı');
  if (errs.length) { showFieldErrs(f, errs); return; }
  if (!checkMsgEd(f)) return;
  const id = f.dataset.id || uid();
  const old = C.find(c => c.id === id) || { createdAt: new Date().toISOString() };
  const c = {
    ...old, id, name,
    phone: String(fd.get('phone') || '').trim(),
    address: String(fd.get('address') || '').trim(),
    addrNote: String(fd.get('addrNote') || '').trim(),
    device: String(fd.get('device') || '').trim(),
    installDate: dates.installDate,
    periodMonths,
    nextDue: dates.nextDue,
    notes: String(fd.get('notes') || '').trim(),
    contactPref: String(fd.get('contactPref') || 'call'),
    customMsg: String(fd.get('customMsg') || '').trim(),
    updatedAt: new Date().toISOString()
  };
  await write(['customers'], t => t.objectStore('customers').put(c));
  await load();
  toast('Kaydedildi');
  go('#c/' + id);
}

async function saveService(f) {
  const fd = new FormData(f);
  const date = fromTR(fd.get('date'));
  if (!date) { toast('Tarih GG.AA.YYYY olmalı'); f.elements.date.focus(); return; }
  const cid = f.dataset.cid;
  const sid = f.dataset.sid || uid();
  const jobs = fd.getAll('jobs').map(String);
  String(fd.get('other') || '').split(',').map(x => x.trim()).filter(Boolean).forEach(x => { if (!jobs.includes(x)) jobs.push(x); });
  const period = readPeriod(f);
  if (!period) { toast('Ay sayısı 1 ile 60 arasında olmalı'); f.elements.customPeriod.focus(); return; }
  const old = S.find(s => s.id === sid) || { createdAt: new Date().toISOString() };
  const s = {
    ...old, id: sid, customerId: cid, date,
    price: String(fd.get('price') || '').trim(),
    jobs,
    tdsIn: String(fd.get('tdsIn') || '').trim(),
    tdsOut: String(fd.get('tdsOut') || '').trim(),
    note: String(fd.get('note') || '').trim(),
    period,
    updatedAt: new Date().toISOString()
  };
  const c = { ...C.find(x => x.id === cid) };
  const others = S.filter(x => x.customerId === cid && x.id !== sid);
  const isLatest = others.every(x => x.date <= date);
  if (isLatest) { c.nextDue = addMonths(date, period); c.periodMonths = period; c.updatedAt = new Date().toISOString(); }
  await write(['services', 'customers'], t => {
    t.objectStore('services').put(s);
    if (isLatest) t.objectStore('customers').put(c);
  });
  await load();
  toast(isLatest ? `Kaydedildi · sonraki bakım ${fmt(c.nextDue)}` : 'Kaydedildi');
  go('#c/' + cid);
}

async function deleteCustomer(id) {
  const c = C.find(x => x.id === id);
  if (!c) return;
  const n = servicesOf(id).length;
  if (!confirm(`${c.name} ve ${n} bakım kaydı kalıcı olarak silinecek. Emin misin?`)) return;
  await write(['customers', 'services'], t => {
    t.objectStore('customers').delete(id);
    S.filter(s => s.customerId === id).forEach(s => t.objectStore('services').delete(s.id));
  });
  await load();
  toast('Silindi');
  go('#');
}

async function deleteService(id, cid) {
  if (!confirm('Bu bakım kaydı kalıcı olarak silinecek. Emin misin?')) return;
  await write(['services'], t => t.objectStore('services').delete(id));
  await load();
  toast('Silindi');
  go('#c/' + cid);
}

async function exportBackup() {
  const data = { app: 'aritma-bakim', version: 1, exportedAt: new Date().toISOString(), customers: C, services: S, meta: { template: META.template || DEFAULT_TEMPLATE } };
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `aritma-yedek-${today()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  await setMeta('lastBackup', new Date().toISOString());
  await load();
  toast('Yedek dosyası indirildi');
  render();
}

async function importBackup(file) {
  if (!file) return;
  let data;
  try { data = JSON.parse(await file.text()); } catch { toast('Dosya okunamadı'); return; }
  if (!data || data.app !== 'aritma-bakim' || !Array.isArray(data.customers) || !Array.isArray(data.services)) {
    toast('Bu bir arıtma yedek dosyası değil'); return;
  }
  const ok = confirm(`Yedekte ${data.customers.length} müşteri ve ${data.services.length} bakım var.\nTelefondaki mevcut bilgiler SİLİNİP yedektekiler yüklenecek. Devam edilsin mi?`);
  if (!ok) return;
  const custs = data.customers.filter(c => c && typeof c.id === 'string' && typeof c.name === 'string');
  const servs = data.services.filter(s => s && typeof s.id === 'string' && typeof s.customerId === 'string' && typeof s.date === 'string');
  await write(['customers', 'services', 'meta'], t => {
    const cs = t.objectStore('customers'), ss = t.objectStore('services'), ms = t.objectStore('meta');
    cs.clear(); ss.clear();
    custs.forEach(c => cs.put(c));
    servs.forEach(s => ss.put(s));
    if (data.meta && typeof data.meta.template === 'string') ms.put({ key: 'template', value: data.meta.template });
  });
  await load();
  toast(`${custs.length} müşteri geri yüklendi`);
  go('#');
}

/* ================= Kaydırma: sağa Ara, sola mesaj ================= */
let sw = null, swipeClickBlock = 0;
function openHref(href) {
  const a = document.createElement('a');
  a.href = href;
  a.rel = 'noreferrer';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
document.addEventListener('pointerdown', e => {
  const card = e.target.closest('.swipe > .fcard');
  if (!card || (e.pointerType === 'mouse' && e.button !== 0)) return;
  sw = { card, wrap: card.parentElement, x0: e.clientX, y0: e.clientY, dx: 0, active: false, armed: false, id: e.pointerId };
});
document.addEventListener('pointermove', e => {
  if (!sw || e.pointerId !== sw.id) return;
  const dx = e.clientX - sw.x0, dy = e.clientY - sw.y0;
  if (!sw.active) {
    if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      sw.active = true;
      try { sw.card.setPointerCapture(e.pointerId); } catch { /* yok */ }
      sw.wrap.classList.add('dragging');
    } else if (Math.abs(dy) > 12) { sw = null; return; } else return;
  }
  sw.dx = dx;
  sw.card.style.transform = `translateX(${dx}px)`;
  sw.wrap.dataset.dir = dx > 0 ? 'call' : 'msg';
  const armed = Math.abs(dx) > sw.card.offsetWidth * 0.45;
  if (armed !== sw.armed) {
    sw.armed = armed;
    sw.wrap.classList.toggle('armed', armed);
    if (armed && navigator.vibrate) navigator.vibrate(15);
  }
});
function endSwipe(e) {
  if (!sw || e.pointerId !== sw.id) return;
  const s = sw; sw = null;
  if (!s.active) return;
  swipeClickBlock = Date.now();
  s.wrap.classList.remove('armed');
  s.card.style.transition = 'transform .18s ease';
  s.card.style.transform = '';
  setTimeout(() => { s.card.style.transition = ''; s.wrap.classList.remove('dragging'); }, 200);
  if (s.armed && e.type === 'pointerup') openHref(s.dx > 0 ? s.wrap.dataset.call : s.wrap.dataset.msg);
}
document.addEventListener('pointerup', endSwipe);
document.addEventListener('dragstart', e => { if (e.target.closest && e.target.closest('.swipe')) e.preventDefault(); });
document.addEventListener('pointercancel', endSwipe);
document.addEventListener('click', e => {
  if (Date.now() - swipeClickBlock < 400 && e.target.closest('.swipe')) { e.preventDefault(); e.stopPropagation(); }
}, true);

/* ================= Olaylar ================= */
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const a = el.dataset.act;
  if (a === 'later') {
    ui.showLater = !ui.showLater;
    try { localStorage.setItem('aritma-later', ui.showLater ? '1' : '0'); } catch { /* yok */ }
    document.getElementById('list').innerHTML = listHTML();
  } else if (a === 'delCustomer') deleteCustomer(el.dataset.id).catch(fail);
  else if (a === 'delService') deleteService(el.dataset.id, el.dataset.cid).catch(fail);
  else if (a === 'export') { if (!DEMO) exportBackup().catch(fail); }
  else if (a === 'demoEnter') enterDemo().catch(fail);
  else if (a === 'addMenu') {
    openSheet(`<div class="sheet-title">Yeni müşteri</div>
      <button class="sheet-opt primary" data-act="pickNew">${I.book}<span><b>Rehberden seç</b><small>Ad ve numara otomatik dolar</small></span></button>
      <a class="sheet-opt" href="#new" data-act="sheetClose">${I.pencil}<span><b>Elle ekle</b></span></a>`);
  }
  else if (a === 'sheetClose') closeSheet();
  else if (a === 'pickTel') {
    const r = ui.telResolve; ui.telResolve = null;
    closeSheet();
    if (r) r(el.dataset.tel);
  }
  else if (a === 'pickNew') {
    closeSheet();
    pickContact().then(ct => {
      if (!ct) return;
      ui.prefill = ct;
      go('#new');
    }).catch(fail);
  }
  else if (a === 'pickPhone') {
    const f = el.closest('form');
    pickContact().then(ct => {
      if (!ct) return;
      if (ct.phone) f.elements.phone.value = ct.phone;
      if (!f.elements.name.value.trim() && ct.name) f.elements.name.value = ct.name;
      updateDup(f);
      updateAllMsgEd();
    }).catch(fail);
  }
  else if (a === 'ins') {
    const ta = el.closest('.msg-ed').querySelector('textarea');
    const st = ta.selectionStart ?? ta.value.length, en = ta.selectionEnd ?? ta.value.length;
    const before = ta.value.slice(0, st);
    const tag = (/[\p{L}\p{N}]$/u.test(before) ? ' ' : '') + el.dataset.tag;
    ta.setRangeText(tag, st, en, 'end');
    ta.focus();
    updateMsgEd(el.closest('.msg-ed'));
  }
  else if (a === 'msgfix') {
    const ed = el.closest('.msg-ed'), ta = ed.querySelector('textarea');
    ta.value = ta.value.replace(el.dataset.from, el.dataset.to);
    updateMsgEd(ed);
    ta.focus();
  }
  else if (a === 'demoExit') exitDemo().catch(fail);
  else if (a === 'pick') {
    const nat = el.parentElement.querySelector('.date-native');
    const iv = fromTR(el.parentElement.querySelector('.dtext').value);
    if (iv) nat.value = iv;
    try { nat.showPicker(); } catch { nat.focus(); nat.click(); }
  }
  else if (a === 'notifOn') enableNotif().catch(fail);
  else if (a === 'notifOff') disableNotif().catch(fail);
  else if (a === 'notifTest') testNotif().catch(fail);
});

document.addEventListener('submit', e => {
  e.preventDefault();
  const f = e.target;
  if (f.id === 'cform') saveCustomer(f).catch(fail);
  else if (f.id === 'sform') saveService(f).catch(fail);
  else if (f.id === 'tform') {
    if (!checkMsgEd(f)) return;
    setMeta('template', String(new FormData(f).get('template') || '').trim() || DEFAULT_TEMPLATE)
      .then(load).then(() => toast('Mesaj kaydedildi')).catch(fail);
  }
});

document.addEventListener('input', e => {
  if (e.target.id === 'q') {
    ui.q = e.target.value;
    document.getElementById('list').innerHTML = listHTML();
  }
  if (e.target.classList.contains('dtext') && e.inputType && !e.inputType.startsWith('delete')) {
    const dg = e.target.value.replace(/\D/g, '').slice(0, 8);
    e.target.value = dg.length > 4 ? `${dg.slice(0, 2)}.${dg.slice(2, 4)}.${dg.slice(4)}` : dg.length > 2 ? `${dg.slice(0, 2)}.${dg.slice(2)}` : dg;
  }
  if (e.target.closest('#sform')) updateNext();
  if (e.target.name === 'phone' && e.target.closest('#cform')) updateDup(e.target.form);
  if (e.target.classList && e.target.classList.contains('invalid')) clearFieldErr(e.target);
  if (e.target.closest('.msg-ed') || (e.target.closest('#cform') && ['name', 'nextDue', 'customPeriodMonths'].includes(e.target.name))) updateAllMsgEd();
  if (e.target.name === 'nextDue' && e.target.closest('#cform')) e.target.dataset.manual = '1';
  if ((e.target.name === 'installDate' || e.target.name === 'customPeriodMonths') && e.target.closest('#cform')) autoNext(e.target.form);
});

document.addEventListener('change', e => {
  if (e.target.closest('.msg-ed')) {
    const ta = e.target.closest('.msg-ed').querySelector('textarea');
    const n = normalizeTags(ta.value);
    if (n !== ta.value) { ta.value = n; }
    updateAllMsgEd();
  }
  if (e.target.name === 'periodMonths') {
    const custom = e.target.value === 'custom';
    document.getElementById('custPerWrap').hidden = !custom;
    if (custom) e.target.form.elements.customPeriodMonths.focus();
    autoNext(e.target.form);
  }
  if (e.target.id === 'importFile' && !DEMO) { importBackup(e.target.files[0]).catch(fail); e.target.value = ''; return; }
  if (e.target.classList.contains('date-native')) {
    const txt = e.target.parentElement.querySelector('.dtext');
    txt.value = toTR(e.target.value);
    txt.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }
  else if (e.target.closest('#sform')) {
    updateNext();
    if (e.target.name === 'period' && e.target.value === 'custom') e.target.form.elements.customPeriod.focus();
  }
});

function fail(err) {
  console.error(err);
  toast('Hata: ' + (err && err.message ? err.message : 'kaydedilemedi'));
}

/* ================= Başlat ================= */
(async function init() {
  try {
    db = await openDB(DEMO ? DEMO_DB : DB_NAME);
    await load();
    if (DEMO && !C.length) { await seedDemoData(); await load(); }
    if (!DEMO && !META.demoSeeded) { await seedDemo(); await load(); }
    render();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persisted().then(p => p || navigator.storage.persist()).catch(() => {});
  } catch (err) {
    $app.innerHTML = `<main class="content"><div class="empty">Veritabanı açılamadı: ${esc(err && err.message)}</div></main>`;
  }
  if ('serviceWorker' in navigator) {
    try {
      const hadController = !!navigator.serviceWorker.controller;
      let reloading = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController || reloading) return;
        if (document.querySelector('form#cform, form#sform')) { toast('Yeni sürüm hazır, uygulamayı yeniden açınca gelir'); return; }
        reloading = true;
        location.reload();
      });
      const reg = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
      reg.update().catch(() => {});
      if (META.notify && Notification.permission === 'granted' && !(await periodicActive())) await registerPeriodic();
    } catch { /* çevrimdışı ilk açılış vb. */ }
  }
})();
