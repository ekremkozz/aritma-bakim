'use strict';

/* ================= Veritabanı (telefonun içinde, IndexedDB) ================= */
const DB_NAME = 'aritma-bakim';
const DB_VER = 1;
let db;

function openDB() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, DB_VER);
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
  return (META.template || DEFAULT_TEMPLATE)
    .replaceAll('{ad}', c.name)
    .replaceAll('{tarih}', c.nextDue ? fmt(c.nextDue) : '')
    .replaceAll('{periyot}', String(c.periodMonths || ''));
}
const telHref = c => 'tel:+' + intl(c.phone);
const smsHref = c => 'sms:+' + intl(c.phone) + '?body=' + encodeURIComponent(reminderText(c));
const waHref = c => 'https://wa.me/' + intl(c.phone) + '?text=' + encodeURIComponent(reminderText(c));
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
  warn: sv('<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>', 18)
};

/* ================= Ekranlar ================= */
const ui = { tab: '30', q: '' };
const $app = document.getElementById('app');

function backupBanner() {
  if (!C.length) return '';
  const last = META.lastBackup;
  const days = last ? Math.floor((Date.now() - new Date(last).getTime()) / 86400000) : null;
  if (days !== null && days < 7) return '';
  const txt = days === null ? 'Henüz yedek alınmadı' : `Son yedek ${days} gün önce`;
  return `<div class="banner">${I.warn}<span>${txt}</span><a href="#settings">Yedek al</a></div>`;
}

function filtered() {
  const q = norm(ui.q);
  let list = C.slice();
  if (q) {
    list = list.filter(c => norm([c.name, c.phone, digits(c.phone), c.address, c.device].join(' ')).includes(q));
  } else {
    list = list.filter(c => {
      const { k, diff } = statusOf(c);
      if (ui.tab === 'late') return k === 'late';
      if (ui.tab === '7') return diff <= 7;
      if (ui.tab === '30') return diff <= 30;
      return true;
    });
  }
  return list.sort((a, b) => (a.nextDue || '9999').localeCompare(b.nextDue || '9999') || a.name.localeCompare(b.name, 'tr'));
}

function listHTML() {
  if (!C.length) {
    return `<div class="empty"><div>Henüz müşteri yok.</div><a class="btn primary" href="#new">${I.plus}Müşteri ekle</a><a class="link" href="#settings">Yedekten geri yükle</a></div>`;
  }
  const list = filtered();
  if (!list.length) return `<div class="empty">${ui.q ? 'Aramaya uyan müşteri yok.' : 'Bu listede müşteri yok.'}</div>`;
  return list.map(c => {
    const ls = servicesOf(c.id)[0];
    const sub = [c.device, ls ? 'Son bakım ' + fmtShort(ls.date) : 'Bakım kaydı yok'].filter(Boolean).map(esc).join(' · ');
    return `<article class="card">
      <a class="card-main" href="#c/${c.id}">
        <div class="grow">
          <div class="name">${esc(c.name)}</div>
          ${c.address ? `<div class="muted sm">${esc(c.address)}</div>` : ''}
          <div class="muted sm mt6">${sub}</div>
        </div>
        ${badge(c)}
      </a>
      ${c.phone ? `<div class="row gap8">
        <a class="btn soft" href="${esc(telHref(c))}">${I.phone}Ara</a>
        <a class="btn soft" href="${esc(smsHref(c))}">${I.msg}Mesaj</a>
      </div>` : ''}
    </article>`;
  }).join('');
}

function viewList() {
  const counts = { late: 0, '7': 0, '30': 0, all: C.length };
  C.forEach(c => { const { diff } = statusOf(c); if (diff < 0) counts.late++; if (diff <= 7) counts['7']++; if (diff <= 30) counts['30']++; });
  const tabs = [['late', 'Gecikmiş'], ['7', '7 gün'], ['30', '30 gün'], ['all', 'Tümü']]
    .map(([k, l]) => `<button class="tab ${ui.tab === k ? 'on' : ''}" data-act="tab" data-k="${k}">${l} <b>${counts[k]}</b></button>`).join('');
  return `<header class="top">
    <div class="row between">
      <div><div class="muted sm">${fmtLong(today())}</div><h1>Bakımlar</h1></div>
      <div class="row gap8">
        <a class="icon-btn ghost" href="#settings" aria-label="Ayarlar ve yedek">${I.gear}</a>
        <a class="icon-btn primary" href="#new" aria-label="Yeni müşteri">${I.plus}</a>
      </div>
    </div>
    <label class="search">${I.search}<input id="q" type="search" placeholder="Müşteri, adres veya telefon ara" value="${esc(ui.q)}" autocomplete="off" aria-label="Ara"></label>
    <div class="tabs">${tabs}</div>
  </header>
  ${backupBanner()}
  <main class="list" id="list">${listHTML()}</main>`;
}

function viewDetail(id) {
  const c = C.find(x => x.id === id);
  if (!c) return viewMissing();
  const st = statusOf(c);
  let kicker = 'SONRAKİ BAKIM';
  if (st.k === 'late') kicker = `BAKIM ${-st.diff} GÜN GECİKTİ`;
  else if (st.diff === 0) kicker = 'BAKIM BUGÜN';
  else if (st.k !== 'none') kicker = `BAKIMA ${st.diff} GÜN VAR`;
  const hist = servicesOf(c.id);

  return `<header class="top">
    <div class="row between">
      <a class="icon-btn ghost back" href="#" aria-label="Geri">${I.back}</a>
      <a class="btn outline" style="flex:none;min-height:36px" href="#c/${c.id}/edit">Düzenle</a>
    </div>
    <div>
      <h1 style="font-size:24px">${esc(c.name)}</h1>
      ${c.phone ? `<div class="muted" style="margin-top:4px">${esc(c.phone)}</div>` : ''}
    </div>
    ${c.phone ? `<div class="actions3">
      <a class="main" href="${esc(telHref(c))}">${I.phone}Ara</a>
      <a href="${esc(smsHref(c))}">${I.msg}SMS</a>
      <a href="${esc(waHref(c))}" rel="noreferrer">${I.wa}WhatsApp</a>
    </div>` : ''}
  </header>
  <main class="content">
    <section class="status ${st.k === 'late' ? 'late' : st.k === 'week' ? 'week' : ''}">
      <div>
        <div class="kicker">${kicker}</div>
        <div class="big">${c.nextDue ? fmt(c.nextDue) : 'Tarih girilmedi'} · ${c.periodMonths || 6} aylık periyot</div>
      </div>
      <div class="row gap8">
        ${c.phone ? `<a class="btn outline" href="${esc(smsHref(c))}">Hatırlatma gönder</a>` : ''}
        <a class="btn light" href="#s/${c.id}">Bakımı yap</a>
      </div>
    </section>

    <section class="card">
      ${c.address || c.addrNote ? `<div class="row gap8" style="align-items:flex-start">
        <span class="muted">${I.pin}</span>
        <div class="grow">${esc(c.address)}${c.addrNote ? `<div class="muted sm">${esc(c.addrNote)}</div>` : ''}</div>
        ${c.address ? `<a class="link" href="${esc(mapHref(c))}">Harita</a>` : ''}
      </div><div class="sep"></div>` : ''}
      <div class="info-grid">
        <div><span class="muted">Cihaz</span><b>${esc(c.device || '—')}</b></div>
        <div><span class="muted">Kurulum</span><b>${fmt(c.installDate)}</b></div>
        <div><span class="muted">Bakım periyodu</span><b>${c.periodMonths || 6} ay</b></div>
        <div><span class="muted">Toplam bakım</span><b>${hist.length}</b></div>
      </div>
      ${c.notes ? `<div class="sep"></div><div class="sm" style="white-space:pre-line">${esc(c.notes)}</div>` : ''}
    </section>

    <h2>Önceki bakımlar</h2>
    ${hist.length ? hist.map(s => `<a class="card" href="#s/${c.id}/${s.id}">
      <div class="row between">
        <div style="font-weight:600">${fmt(s.date)}</div>
        <div style="font-weight:600">${s.price ? '₺' + esc(s.price) : ''}</div>
      </div>
      ${s.jobs && s.jobs.length ? `<div class="tags">${s.jobs.map(j => `<span class="tag">${esc(j)}</span>`).join('')}</div>` : ''}
      ${s.tdsIn || s.tdsOut ? `<div class="muted sm">TDS giriş ${esc(s.tdsIn || '—')} / çıkış ${esc(s.tdsOut || '—')} ppm</div>` : ''}
      ${s.note ? `<div class="muted sm" style="white-space:pre-line">${esc(s.note)}</div>` : ''}
    </a>`).join('') : '<div class="muted sm" style="padding:0 4px">Henüz bakım kaydı yok.</div>'}
  </main>`;
}

function viewCustomerForm(id) {
  const c = id ? C.find(x => x.id === id) : null;
  if (id && !c) return viewMissing();
  const v = c || { periodMonths: 6, nextDue: addMonths(today(), 6) };
  const periods = [3, 4, 6, 12];
  const curPer = Number(v.periodMonths) || 6;
  const perCustom = !periods.includes(curPer);
  return `<header class="top compact">
    <a class="icon-btn ghost back" href="${c ? '#c/' + c.id : '#'}" aria-label="Geri">${I.back}</a>
    <div class="title">${c ? 'Müşteriyi düzenle' : 'Yeni müşteri'}</div>
  </header>
  <main class="content">
    <form id="cform" data-id="${c ? c.id : ''}" novalidate>
      <label class="field"><span>Ad soyad / firma <span class="req" aria-hidden="true">*</span></span>
        <input name="name" required value="${esc(v.name)}" autocomplete="off"></label>
      <label class="field">Telefon
        <input name="phone" type="tel" inputmode="tel" value="${esc(v.phone)}" placeholder="0532 111 22 33" autocomplete="off"></label>
      <label class="field">Adres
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
      <label class="field">Sonraki bakım tarihi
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
  return `<header class="top compact">
    <a class="icon-btn ghost back" href="#" aria-label="Geri">${I.back}</a>
    <div class="title">Ayarlar ve yedek</div>
  </header>
  <main class="content">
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
        <label class="field">Hatırlatma mesajı
          <textarea name="template" rows="4">${esc(META.template || DEFAULT_TEMPLATE)}</textarea></label>
        <div class="note-box">{ad} müşteri adı, {tarih} bakım tarihi, {periyot} ay sayısı ile değişir.</div>
        <button class="btn outline" type="submit">Mesajı kaydet</button>
      </form>
    </section>
  </main>`;
}

function viewMissing() {
  return `<header class="top compact"><a class="icon-btn ghost back" href="#" aria-label="Geri">${I.back}</a><div class="title">Bulunamadı</div></header>
  <main class="content"><div class="empty">Bu kayıt bulunamadı.<a class="btn primary" href="#">Listeye dön</a></div></main>`;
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
  $app.innerHTML = html;
  if (h !== '') window.scrollTo(0, 0);
  if (p[0] === 's') updateNext();
  if (p[0] === 'settings') { showPersist(); showNotif(); }
}
function go(hash) {
  if (location.hash === hash || (hash === '#' && !location.hash)) render();
  else location.hash = hash;
}
window.addEventListener('hashchange', render);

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

/* ================= İşlemler ================= */
async function saveCustomer(f) {
  const fd = new FormData(f);
  const name = String(fd.get('name') || '').trim();
  if (!name) { toast('Ad soyad gerekli'); f.elements.name.focus(); return; }
  const dates = {};
  for (const [k, label] of [['installDate', 'Kurulum tarihi'], ['nextDue', 'Sonraki bakım tarihi']]) {
    const raw = String(fd.get(k) || '').trim();
    dates[k] = raw ? fromTR(raw) : '';
    if (dates[k] === null) { toast(`${label} GG.AA.YYYY olmalı`); f.elements[k].focus(); return; }
  }
  const periodMonths = readCustPeriod(f);
  if (!periodMonths) { toast('Bakım periyodu 1 ile 60 ay arasında olmalı'); f.elements.customPeriodMonths.focus(); return; }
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

/* ================= Olaylar ================= */
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const a = el.dataset.act;
  if (a === 'tab') {
    ui.tab = el.dataset.k;
    document.querySelectorAll('.tab').forEach(b => b.classList.toggle('on', b === el));
    document.getElementById('list').innerHTML = listHTML();
  } else if (a === 'delCustomer') deleteCustomer(el.dataset.id).catch(fail);
  else if (a === 'delService') deleteService(el.dataset.id, el.dataset.cid).catch(fail);
  else if (a === 'export') exportBackup().catch(fail);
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
  if (e.target.name === 'nextDue' && e.target.closest('#cform')) e.target.dataset.manual = '1';
  if ((e.target.name === 'installDate' || e.target.name === 'customPeriodMonths') && e.target.closest('#cform')) autoNext(e.target.form);
});

document.addEventListener('change', e => {
  if (e.target.name === 'periodMonths') {
    const custom = e.target.value === 'custom';
    document.getElementById('custPerWrap').hidden = !custom;
    if (custom) e.target.form.elements.customPeriodMonths.focus();
    autoNext(e.target.form);
  }
  if (e.target.id === 'importFile') { importBackup(e.target.files[0]).catch(fail); e.target.value = ''; return; }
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
    db = await openDB();
    await load();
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
