// ============================================================================
// QUẢN TRỊ NOEL - GAME — main.js
// Trang admin riêng: đăng nhập, tạo/list phòng, sửa, kick, đóng/mở/xoá,
// quản lý 6 ảnh Thiên hà theo phòng (nén 512×512 JPEG ~0.85 → PUT/DELETE).
// Vanilla JS + Vite; không phụ thuộc thư viện UI/CDN ngoài.
// ============================================================================

import { API, ApiError, api, readSession, loadSession, saveSession, clearSession } from './api.js';
import { icon } from './icons.js';
import QRCode from 'qrcode';
import {
  defaultPhotoUrls,
  compressImageToJpegDataUrl,
  ImageError,
  SLOT_COUNT,
  IMAGE_SIZE,
  DEFAULT_QUALITY,
  MAX_DATA_URL_LENGTH,
} from './images.js';

const MAX_SLOTS = 2; // mỗi phòng tối đa 2 nhân vật (Nam / Nữ)
const POLL_MS = 3000;

/* ================================ tiện ích ================================ */

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function fmtClock(ms) {
  const n = Number(ms);
  if (!n || !Number.isFinite(n)) return '—';
  const d = new Date(n);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function fmtDateTime(ms) {
  const n = Number(ms);
  if (!n || !Number.isFinite(n)) return '—';
  const d = new Date(n);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())} ${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}`;
}

function fmtDuration(ms) {
  const total = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${pad2(m)}:${pad2(s)}`;
}

function roleLabel(role) {
  if (role === 'male') return 'Nam';
  if (role === 'female') return 'Nữ';
  return String(role || '—');
}

function seatLabel(seat) {
  if (seat === 'driver') return 'Tài xế';
  if (seat === 'passenger') return 'Hành khách';
  return '—';
}

function shortUA(ua) {
  const s = String(ua || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^Mozilla\/5\.0\s*/i, '');
  if (!s) return '';
  return s.length > 64 ? `${s.slice(0, 63)}…` : s;
}

function cssAttr(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function apiErrorMessage(err, fallback = 'Có lỗi xảy ra. Vui lòng thử lại.') {
  return err instanceof ApiError ? err.message || fallback : fallback;
}

function errDetail(err, fallback = 'Có lỗi xảy ra. Vui lòng thử lại.') {
  return err instanceof ApiError ? err.message || fallback : fallback;
}

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // tránh 0/O/1/I
const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';

function randomChars(alphabet, length) {
  const out = [];
  const len = alphabet.length;
  if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
    const buf = new Uint32Array(length);
    globalThis.crypto.getRandomValues(buf);
    for (let i = 0; i < length; i++) out.push(alphabet[buf[i] % len]);
  } else {
    for (let i = 0; i < length; i++) out.push(alphabet[Math.floor(Math.random() * len)]);
  }
  return out.join('');
}

function genRoomCode() {
  return randomChars(ROOM_CODE_ALPHABET, 6);
}

function genPassword() {
  return randomChars(PASSWORD_ALPHABET, 8);
}

/* ================================= state ================================= */

const state = {
  view: 'boot', // boot | login | dashboard
  token: null,
  expiresAt: 0,
  sessionGen: 0,
  version: 0, // tăng mỗi khi state.rooms được cập nhật cục bộ (tránh poll cũ ghi đè)
  rooms: [],
  roomsLoaded: false,
  roomsError: null,
  roomsSig: '',
  serverNow: 0,
  health: null,
  serverChecked: false,
  serverReachable: true,
  lastUpdatedAt: 0,
  loginHealth: 'checking', // checking | online | offline
  revealed: new Set(), // mã phòng đang hiện mật khẩu
  pending: new Set(), // khoá thao tác đang chạy: kick:CODE:role, status:CODE, delete:CODE
  filters: { q: '', status: 'all' },
  detail: null, // { code, entry } khi mở panel chi tiết/ảnh
};

let pollTimer = null;
let refreshInFlight = false;
let refreshQueued = false;
let manualRefreshPending = false;
let loginBusy = false;
// Tránh thay DOM danh sách đúng lúc người dùng đang bấm (poll 3s có thể đổi % hành trình và render lại):
// hoãn render do poll cho tới khi nhả chuột / chạm, để cú click không bị mất do nút bị thay thế.
let pointerIsDown = false;
let deferredRoomsRender = false;

/* =============================== toast / copy ============================= */

function toast(type, message, { duration = 3200 } = {}) {
  const root = $('#toasts');
  if (!root) return null;
  const kind = type === 'error' ? 'error' : type === 'success' ? 'success' : 'info';
  while (root.children.length >= 4) root.firstElementChild.remove();
  const el = document.createElement('div');
  el.className = `toast toast--${kind}`;
  el.innerHTML = `${icon(kind === 'success' ? 'check' : kind === 'error' ? 'alert' : 'info')}<span>${esc(message)}</span>`;
  root.appendChild(el);
  const ttl = Math.max(1500, duration + Math.min(1800, String(message).length * 18));
  setTimeout(() => {
    el.classList.add('is-out');
    setTimeout(() => el.remove(), 240);
  }, ttl);
  return el;
}

async function copyText(text, label = 'nội dung') {
  const value = String(text ?? '');
  if (!value) {
    toast('error', 'Không có gì để sao chép.');
    return false;
  }
  let ok = false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(value);
      ok = true;
    }
  } catch {
    ok = false;
  }
  if (!ok) {
    try {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.setAttribute('readonly', '');
      ta.setAttribute('aria-hidden', 'true');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;font-size:16px;';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, value.length);
      ok = document.execCommand('copy');
      ta.remove();
    } catch {
      ok = false;
    }
  }
  if (ok) toast('success', `Đã sao chép ${label}.`);
  else toast('error', 'Không sao chép được. Hãy bôi đen rồi sao chép thủ công.');
  return ok;
}

function setBusy(btn, busy, busyLabel = 'Đang xử lý…') {
  if (!btn) return;
  if (busy) {
    if (!btn.dataset.idleHtml) btn.dataset.idleHtml = btn.innerHTML;
    btn.disabled = true;
    btn.classList.add('is-busy');
    btn.innerHTML = `<span class="spinner" aria-hidden="true"></span><span>${esc(busyLabel)}</span>`;
  } else {
    btn.disabled = false;
    btn.classList.remove('is-busy');
    if (btn.dataset.idleHtml) {
      btn.innerHTML = btn.dataset.idleHtml;
      delete btn.dataset.idleHtml;
    }
  }
}

/* ============================== đăng nhập (UI) ============================= */

function setLoginError(message) {
  const el = $('#login-error');
  if (!el) return;
  if (message) {
    el.textContent = message;
    el.hidden = false;
  } else {
    el.textContent = '';
    el.hidden = true;
  }
}

function setLoginEye(show) {
  const input = $('#login-password');
  const btn = $('#login-eye');
  if (input) input.type = show ? 'text' : 'password';
  if (btn) {
    btn.setAttribute('aria-pressed', String(show));
    btn.setAttribute('aria-label', show ? 'Ẩn mật khẩu' : 'Hiện mật khẩu');
    btn.title = show ? 'Ẩn mật khẩu' : 'Hiện mật khẩu';
    btn.innerHTML = icon(show ? 'eyeOff' : 'eye');
  }
}

function shakeLogin() {
  const view = $('#login-view');
  if (!view) return;
  view.classList.remove('is-shaking');
  // ép reflow để animation chạy lại
  void view.offsetWidth;
  view.classList.add('is-shaking');
  setTimeout(() => view.classList.remove('is-shaking'), 460);
}

function updateLoginServerUI() {
  const dot = $('#login-server-dot');
  const text = $('#login-server-text');
  if (!dot || !text) return;
  const st = state.loginHealth;
  dot.dataset.state = st;
  text.textContent =
    st === 'online' ? 'Máy chủ hoạt động' : st === 'offline' ? 'Không kết nối được máy chủ' : 'Đang kiểm tra máy chủ…';
}

let loginHealthTimer = null;
function stopLoginHealthPoll() {
  if (loginHealthTimer) {
    clearTimeout(loginHealthTimer);
    loginHealthTimer = null;
  }
}

// Kiểm tra health ở màn đăng nhập; tự kiểm tra lại mỗi 3s (im lặng) để khi máy chủ bật lại
// thì dòng trạng thái tự cập nhật, không cần tải lại trang.
async function refreshLoginHealth(silent = false) {
  stopLoginHealthPoll();
  if (!silent) {
    state.loginHealth = 'checking';
    updateLoginServerUI();
  }
  const gen = state.sessionGen;
  try {
    const h = await api.health();
    if (gen !== state.sessionGen) return;
    state.loginHealth = h && h.ok !== false ? 'online' : 'offline';
  } catch {
    if (gen !== state.sessionGen) return;
    state.loginHealth = 'offline';
  }
  if (gen !== state.sessionGen || state.view !== 'login') return;
  updateLoginServerUI();
  loginHealthTimer = setTimeout(() => {
    loginHealthTimer = null;
    if (state.view === 'login') refreshLoginHealth(true);
  }, 3000);
}

/* ============================ overlay / modal ============================ */

const overlayStack = [];
const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function showOverlay({ html, className = '', onClose = null, dismissible = true }) {
  const root = $('#overlays');
  if (!root) return null;
  const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const el = document.createElement('div');
  el.className = `overlay ${className}`.trim();
  el.innerHTML = html;
  const entry = { el, dismiss: null, close, restoreFocus: true };
  let closed = false;
  let downOnBackdrop = false;

  function close(reason = 'close') {
    if (closed) return;
    closed = true;
    const i = overlayStack.indexOf(entry);
    if (i >= 0) overlayStack.splice(i, 1);
    el.remove();
    if (!overlayStack.length) {
      document.documentElement.classList.remove('modal-open');
      document.body.classList.remove('modal-open');
    }
    try {
      if (onClose) onClose(reason);
    } catch (err) {
      console.error('[admin] overlay onClose', err);
    }
    if (entry.restoreFocus && prevFocus && prevFocus.isConnected) {
      try {
        prevFocus.focus({ preventScroll: true });
      } catch {
        /* ignore */
      }
    }
  }

  el.addEventListener('mousedown', (e) => {
    downOnBackdrop = e.target === el;
  });
  el.addEventListener('click', (e) => {
    if (!downOnBackdrop) return;
    downOnBackdrop = false;
    if (e.target === el && dismissible) {
      if (typeof entry.dismiss === 'function') entry.dismiss('backdrop');
    }
  });

  overlayStack.push(entry);
  root.appendChild(el);
  document.documentElement.classList.add('modal-open');
  document.body.classList.add('modal-open');
  return entry;
}

function closeAllOverlays() {
  while (overlayStack.length) overlayStack[overlayStack.length - 1].close('session');
}

function trapFocus(container, e) {
  const nodes = Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
    (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
  );
  if (!nodes.length) {
    e.preventDefault();
    return;
  }
  const first = nodes[0];
  const last = nodes[nodes.length - 1];
  const active = document.activeElement;
  if (!container.contains(active)) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
    return;
  }
  if (e.shiftKey && active === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && active === last) {
    e.preventDefault();
    first.focus();
  }
}

function handleGlobalKeydown(e) {
  if (!overlayStack.length) return;
  const top = overlayStack[overlayStack.length - 1];
  if (e.key === 'Escape') {
    e.preventDefault();
    if (typeof top.dismiss === 'function') top.dismiss('escape');
    return;
  }
  if (e.key === 'Tab') trapFocus(top.el, e);
}

function confirmDialog({ title, message, confirmText = 'Đồng ý', cancelText = 'Huỷ', icon: iconName = 'alert', tone = 'danger' }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const entry = showOverlay({
      className: 'overlay--center',
      onClose: () => finish(false),
      html: `
        <section class="modal modal--confirm" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-desc">
          <div class="confirm-icon ${tone === 'danger' ? '' : 'confirm-icon--gold'}">${icon(iconName)}</div>
          <h2 id="confirm-title" class="modal-title">${esc(title)}</h2>
          <p id="confirm-desc">${esc(message)}</p>
          <footer class="modal-actions">
            <button type="button" class="btn btn-ghost" data-confirm-cancel>${esc(cancelText)}</button>
            <button type="button" class="btn ${tone === 'danger' ? 'btn-danger-solid' : 'btn-primary'}" data-confirm-ok>${esc(confirmText)}</button>
          </footer>
        </section>`,
    });
    if (!entry) {
      finish(false);
      return;
    }
    entry.dismiss = () => entry.close('dismiss');
    const el = entry.el;
    $('[data-confirm-cancel]', el).addEventListener('click', () => entry.close('cancel'));
    $('[data-confirm-ok]', el).addEventListener('click', () => {
      finish(true);
      entry.close('confirm');
    });
    requestAnimationFrame(() => {
      const c = $('[data-confirm-cancel]', el);
      if (c && c.isConnected) {
        try {
          c.focus({ preventScroll: true });
        } catch {
          c.focus();
        }
      }
    });
  });
}

/* ============================ chuẩn hoá dữ liệu ============================ */

function normalizeRoom(r) {
  if (!r || typeof r !== 'object' || !r.code) return null;
  const players = Array.isArray(r.players) ? r.players.filter((p) => p && typeof p === 'object') : [];
  return {
    ...r,
    code: String(r.code),
    name: typeof r.name === 'string' ? r.name : '',
    password: r.password != null ? String(r.password) : '',
    status: r.status === 'closed' ? 'closed' : 'open',
    players,
    journey: r.journey && typeof r.journey === 'object' ? r.journey : {},
  };
}

function normalizeRooms(raw) {
  return Array.isArray(raw) ? raw.map(normalizeRoom).filter(Boolean) : [];
}

function upsertRoom(room) {
  const norm = normalizeRoom(room);
  if (!norm) return null;
  const i = state.rooms.findIndex((r) => r.code === norm.code);
  if (i >= 0) state.rooms[i] = { ...state.rooms[i], ...norm };
  else state.rooms.unshift(norm);
  state.version++;
  return norm;
}

function countOnline(room) {
  if (room && room.onlineCount !== null && room.onlineCount !== undefined) {
    const n = Number(room.onlineCount);
    if (Number.isFinite(n)) return n;
  }
  return ((room && room.players) || []).filter((p) => p.online).length;
}

function countPlayers(room) {
  if (room && room.playerCount !== null && room.playerCount !== undefined) {
    const n = Number(room.playerCount);
    if (Number.isFinite(n)) return n;
  }
  return ((room && room.players) || []).length;
}

function normalizeJourney(raw) {
  const j = raw && typeof raw === 'object' ? raw : {};
  let progress = Number(j.progress);
  if (!Number.isFinite(progress)) progress = 0;
  if (progress > 1.0001) progress = progress / 100; // chịu được BE trả 0..100
  progress = Math.min(1, Math.max(0, progress));
  return {
    started: !!j.started,
    running: !!j.running,
    paused: !!j.paused,
    completed: !!j.completed,
    progress,
    elapsed: Number(j.elapsed) || 0,
  };
}

function journeyInfo(j) {
  if (j.completed) return { key: 'completed', label: 'Hoàn tất' };
  if (j.running) return { key: 'running', label: 'Đang chạy' };
  if (j.paused) return { key: 'paused', label: 'Tạm dừng' };
  if (j.started) return { key: 'stopped', label: 'Đã dừng' };
  return { key: 'idle', label: 'Chưa bắt đầu' };
}

/* =============================== render: thống kê ============================= */

function renderStats() {
  const el = $('#stats');
  if (!el) return;
  const rooms = state.rooms;
  const loaded = state.roomsLoaded;
  const total = rooms.length;
  const open = rooms.filter((r) => r.status !== 'closed').length;
  const online = rooms.reduce((n, r) => n + countOnline(r), 0);
  const slots = rooms.reduce((n, r) => n + countPlayers(r), 0);
  const max = total * MAX_SLOTS;
  const val = (n, denom) => (loaded ? `${n}${denom > 0 ? `<em> / ${denom}</em>` : ''}` : '—');
  el.innerHTML = `
    <div class="stat glass"><span class="stat-label">Tổng phòng</span><span class="stat-value">${val(total)}</span></div>
    <div class="stat glass"><span class="stat-label">Phòng đang mở</span><span class="stat-value">${val(open, total)}</span></div>
    <div class="stat glass"><span class="stat-label">Người đang online</span><span class="stat-value">${val(online, max)}</span></div>
    <div class="stat glass"><span class="stat-label">Slot đã từng vào</span><span class="stat-value">${val(slots, max)}</span></div>`;
}

/* =============================== render: phòng ============================== */

function journeyMarkup(rawJourney) {
  const j = normalizeJourney(rawJourney);
  const info = journeyInfo(j);
  const pct = Math.round(j.progress * 100);
  return `
    <div class="journey journey--${info.key}">
      <div class="journey-top">
        <span class="journey-label">Hành trình</span>
        <span class="journey-state journey-state--${info.key}"><i class="dot"></i>${info.label}</span>
        ${j.started ? `<span class="journey-elapsed">${icon('clock')}${fmtDuration(j.elapsed)}</span>` : ''}
        <span class="journey-pct">${pct}%</span>
      </div>
      <div class="journey-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="Tiến độ hành trình">
        <span class="journey-fill" style="width:${pct}%"></span>
      </div>
    </div>`;
}

function playerRow(room, p) {
  const code = String(room.code || '');
  const role = p.role === 'female' ? 'female' : 'male';
  const label = roleLabel(role);
  const online = !!p.online;
  const reserved = !!p.reserved;
  const browsing = p.browser && typeof p.browser === 'object' ? p.browser : {};
  const seat = p.seat || null;
  const inGalaxy = !!p.inGalaxy;
  const kickKey = `kick:${code}:${role}`;
  const kickPending = state.pending.has(kickKey);
  const statusCls = online ? 'status--online' : reserved ? 'status--reserved' : 'status--offline';
  const statusText = online ? 'Online' : reserved ? 'Đang giữ chỗ' : 'Offline';
  const browserName = browsing.browserName ? String(browsing.browserName) : '';
  const platform = browsing.platform ? String(browsing.platform) : '';
  const ip = browsing.ip ? String(browsing.ip) : '';
  const uaFull = browsing.ua ? String(browsing.ua) : '';
  const uaShort = shortUA(uaFull);
  const joined = p.joinedAt ? fmtDateTime(p.joinedAt) : '—';
  const joinedFull = p.joinedAt ? new Date(Number(p.joinedAt)).toLocaleString('vi-VN') : '';
  return `
    <div class="player ${online ? 'is-online' : ''}" data-role="${role}">
      <div class="player-top">
        <span class="avatar avatar--${role}" aria-hidden="true">${role === 'male' ? '♂' : '♀'}</span>
        <span class="player-name">Nhân vật ${label}</span>
        <span class="status ${statusCls}"><i class="dot"></i>${statusText}</span>
        <span class="tag tag--seat" title="Ghế ngồi">${icon('seat')}${seatLabel(seat)}</span>
        ${
          inGalaxy
            ? `<span class="tag tag--galaxy" title="Nhân vật đang ở Đảo Thiên Hà">${icon('sparkle')}Trong Thiên hà</span>`
            : `<span class="tag tag--village" title="Nhân vật đang ở làng Noel">Ở làng Noel</span>`
        }
        ${
          online
            ? `<button type="button" class="btn btn-danger-ghost btn-sm btn-kick" data-action="kick" data-code="${esc(code)}" data-role="${role}" data-focus="kick:${esc(code)}:${role}" ${kickPending ? 'disabled' : ''}>${
                kickPending ? '<span class="spinner" aria-hidden="true"></span>' : icon('kick')
              }<span>Kick</span></button>`
            : ''
        }
      </div>
      <div class="player-browser">
        <span class="meta-item" title="Trình duyệt">${icon('monitor')}<span>${esc(browserName || 'Không rõ trình duyệt')}</span></span>
        <span class="meta-item" title="Nền tảng / hệ điều hành">${icon('cpu')}<span>${esc(platform || 'Không rõ nền tảng')}</span></span>
        <span class="meta-item" title="Địa chỉ IP">${icon('globe')}<span class="meta-ip">${esc(ip || '—')}</span></span>
        <span class="meta-item" title="${esc(joinedFull ? `Vào phòng lúc ${joinedFull}` : 'Thời điểm vào phòng')}">${icon('clock')}<span>Vào ${esc(joined)}</span></span>
      </div>
      <p class="player-ua" title="${esc(uaFull || 'Không có thông tin UA')}">${esc(uaShort ? `UA: ${uaShort}` : 'UA: —')}</p>
    </div>`;
}

function ghostRow(role) {
  const label = roleLabel(role);
  return `
    <div class="player player--ghost">
      <div class="player-top">
        <span class="avatar avatar--${role}" aria-hidden="true">${role === 'male' ? '♂' : '♀'}</span>
        <span class="player-name">Nhân vật ${label}</span>
        <span class="status status--offline"><i class="dot"></i>Chưa có người chơi</span>
      </div>
    </div>`;
}

function roomCard(room) {
  const code = String(room.code || '');
  const codeAttr = esc(code);
  const name = room.name || 'Phòng Noel';
  const open = room.status !== 'closed';
  const pw = String(room.password ?? '');
  const revealed = state.revealed.has(code);
  const players = Array.isArray(room.players) ? room.players : [];
  const onlineCount = countOnline(room);
  const playerCount = countPlayers(room);
  const statusPending = state.pending.has(`status:${code}`);
  const deletePending = state.pending.has(`delete:${code}`);
  const byRole = {};
  for (const p of players) if (p && (p.role === 'male' || p.role === 'female')) byRole[p.role] = p;
  const rows = ['male', 'female'].map((role) => (byRole[role] ? playerRow(room, byRole[role]) : ghostRow(role))).join('');
  const masked = '•'.repeat(Math.min(Math.max(pw.length, 4), 10));

  return `
    <article class="room-card glass ${open ? '' : 'is-closed'}" data-code="${codeAttr}" aria-label="Phòng ${codeAttr}">
      <div class="room-head">
        <div class="room-head-main">
          <div class="room-code-row">
            <span class="room-code">${codeAttr}</span>
            <button type="button" class="icon-btn icon-btn--sm" data-action="copy-code" data-code="${codeAttr}" data-focus="copy-code:${codeAttr}" aria-label="Sao chép mã phòng ${codeAttr}" title="Sao chép mã phòng">${icon('copy')}</button>
          </div>
          <h2 class="room-name">${esc(name)}</h2>
        </div>
        <span class="pill ${open ? 'pill--open' : 'pill--closed'}"><i class="dot"></i>${open ? 'Đang mở' : 'Đã đóng'}</span>
      </div>

      <div class="room-cred">
        <span class="room-cred-label">Mật khẩu</span>
        <span class="room-cred-value ${revealed ? '' : 'is-masked'}" data-password>${revealed ? esc(pw) : masked}</span>
        <span class="room-cred-actions">
          <button type="button" class="icon-btn icon-btn--sm" data-action="reveal" data-code="${codeAttr}" data-focus="reveal:${codeAttr}" aria-label="${revealed ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}" aria-pressed="${revealed}" title="${revealed ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}">${icon(revealed ? 'eyeOff' : 'eye')}</button>
          <button type="button" class="icon-btn icon-btn--sm" data-action="copy-password" data-code="${codeAttr}" data-focus="copy-password:${codeAttr}" aria-label="Sao chép mật khẩu phòng ${codeAttr}" title="Sao chép mật khẩu">${icon('copy')}</button>
        </span>
      </div>

      <div class="room-metrics">
        <div class="metric">
          <span class="metric-label">Đang online</span>
          <span class="metric-value"><b class="metric-online">${onlineCount}</b><span class="metric-sep">/ ${MAX_SLOTS}</span></span>
        </div>
        <div class="metric">
          <span class="metric-label">Slot đã từng vào</span>
          <span class="metric-value">${playerCount}<span class="metric-sep">/ ${MAX_SLOTS}</span></span>
        </div>
      </div>

      ${journeyMarkup(room.journey)}

      <div class="players" aria-label="Nhân vật trong phòng">${rows}</div>

      <div class="room-actions">
        <button type="button" class="btn btn-accent btn-sm" data-action="detail" data-code="${codeAttr}" data-focus="detail:${codeAttr}">${icon('photo')}<span>Ảnh Thiên hà</span></button>
        <button type="button" class="btn btn-ghost btn-sm" data-action="qr" data-code="${codeAttr}" data-focus="qr:${codeAttr}">${icon('qr')}<span>Xuất QR</span></button>
        <button type="button" class="btn btn-ghost btn-sm" data-action="edit" data-code="${codeAttr}" data-focus="edit:${codeAttr}">${icon('edit')}<span>Sửa</span></button>
        <button type="button" class="btn btn-ghost btn-sm" data-action="toggle-status" data-code="${codeAttr}" data-focus="status:${codeAttr}" ${statusPending ? 'disabled' : ''}>${
          statusPending ? '<span class="spinner" aria-hidden="true"></span>' : icon(open ? 'lock' : 'unlock')
        }<span>${open ? 'Đóng phòng' : 'Mở phòng'}</span></button>
        <button type="button" class="btn btn-danger-ghost btn-sm" data-action="delete" data-code="${codeAttr}" data-focus="delete:${codeAttr}" ${deletePending ? 'disabled' : ''}>${
          deletePending ? '<span class="spinner" aria-hidden="true"></span>' : icon('trash')
        }<span>Xoá phòng</span></button>
      </div>
    </article>`;
}

function skeletonMarkup(n = 3) {
  const card = `
    <div class="skeleton-card glass" aria-hidden="true">
      <div class="sk sk-code"></div>
      <div class="sk sk-name"></div>
      <div class="sk sk-line"></div>
      <div class="sk sk-block"></div>
      <div class="sk sk-block"></div>
    </div>`;
  return `<span class="sr-only" role="status">Đang tải danh sách phòng…</span>${Array.from({ length: n }, () => card).join('')}`;
}

function emptyStateMarkup() {
  return `
    <div class="empty-card glass">
      <div class="empty-icon">${icon('sparkle')}</div>
      <p class="eyebrow">Chưa có phòng nào</p>
      <h2 class="empty-title">Bắt đầu với phòng đầu tiên</h2>
      <p class="empty-text">Tạo phòng, gửi mã phòng và mật khẩu cho người chơi. Bạn có thể chỉnh 6 ảnh Thiên hà riêng cho phòng ngay sau khi tạo.</p>
      <button type="button" class="btn btn-primary btn-lg" data-action="open-create"><span class="plus" aria-hidden="true">+</span> Tạo phòng đầu tiên</button>
    </div>`;
}

function noMatchMarkup() {
  return `
    <div class="empty-card glass">
      <div class="empty-icon">${icon('search')}</div>
      <p class="eyebrow">Không có kết quả</p>
      <h2 class="empty-title">Không tìm thấy phòng phù hợp</h2>
      <p class="empty-text">Thử từ khoá khác hoặc xoá bộ lọc để xem tất cả phòng.</p>
      <button type="button" class="btn btn-ghost btn-lg" data-action="clear-filters">Xoá bộ lọc</button>
    </div>`;
}

function errorStateMarkup(message) {
  return `
    <div class="empty-card glass">
      <div class="empty-icon empty-icon--danger">${icon('cloudOff')}</div>
      <p class="eyebrow">Mất kết nối</p>
      <h2 class="empty-title">Không tải được danh sách phòng</h2>
      <p class="empty-text">${esc(message || 'Không kết nối được máy chủ.')}</p>
      <button type="button" class="btn btn-primary btn-lg" data-action="retry">${icon('refresh')}<span>Thử lại</span></button>
    </div>`;
}

function filteredRooms() {
  const q = state.filters.q.trim().toLowerCase();
  return state.rooms.filter((r) => {
    const st = r.status === 'closed' ? 'closed' : 'open';
    if (state.filters.status !== 'all' && st !== state.filters.status) return false;
    if (!q) return true;
    return String(r.code || '').toLowerCase().includes(q) || String(r.name || '').toLowerCase().includes(q);
  });
}

function updateFilterChips() {
  const rooms = state.rooms;
  const counts = {
    all: rooms.length,
    open: rooms.filter((r) => r.status !== 'closed').length,
    closed: rooms.filter((r) => r.status === 'closed').length,
  };
  $$('#status-filter [data-filter]').forEach((chip) => {
    const key = chip.dataset.filter || 'all';
    const active = state.filters.status === key;
    chip.classList.toggle('is-active', active);
    chip.setAttribute('aria-pressed', String(active));
    const c = chip.querySelector('.chip-count');
    if (c) c.textContent = String(counts[key] ?? 0);
  });
}

function renderRooms(force = false) {
  if (state.view !== 'dashboard') return;
  const wrap = $('#rooms');
  if (!wrap) return;
  updateFilterChips();
  const upd = $('#updated-at');
  if (upd) upd.textContent = state.lastUpdatedAt ? `Cập nhật lúc ${fmtClock(state.lastUpdatedAt)}` : '';

  // Đang giữ chuột/chạm trên trang → hoãn render danh sách (trừ khi hành động ép render).
  // Tránh trường hợp nút bị thay thế giữa mousedown và mouseup làm mất cú click.
  if (!force && pointerIsDown) {
    deferredRoomsRender = true;
    return;
  }

  const sig = JSON.stringify([
    state.rooms,
    state.roomsLoaded,
    state.roomsError,
    state.serverReachable,
    state.filters.q,
    state.filters.status,
    Array.from(state.revealed).sort(),
    Array.from(state.pending).sort(),
  ]);
  if (!force && sig === state.roomsSig) return;
  state.roomsSig = sig;

  const active = document.activeElement;
  const focusKey = active && wrap.contains(active) ? active.getAttribute('data-focus') : null;

  let html;
  if (!state.roomsLoaded) {
    if (state.roomsError && state.rooms.length === 0) html = errorStateMarkup(state.roomsError);
    else html = skeletonMarkup(3);
  } else if (state.rooms.length === 0) {
    html = emptyStateMarkup();
  } else {
    const list = filteredRooms();
    html = list.length ? list.map(roomCard).join('') : noMatchMarkup();
  }
  wrap.innerHTML = html;
  wrap.setAttribute('aria-busy', state.roomsLoaded ? 'false' : 'true');

  const strip = $('#rooms-error');
  if (strip) {
    if (state.roomsError && state.rooms.length > 0 && state.serverReachable) {
      strip.hidden = false;
      strip.innerHTML = `${icon('alert')}<span>${esc(state.roomsError)}</span><button type="button" class="btn btn-ghost btn-sm" data-action="retry">${icon('refresh')}<span>Thử lại</span></button>`;
    } else {
      strip.hidden = true;
      strip.innerHTML = '';
    }
  }

  if (focusKey) {
    const target = wrap.querySelector(`[data-focus="${cssAttr(focusKey)}"]`);
    if (target && !target.disabled) {
      try {
        target.focus({ preventScroll: true });
      } catch {
        /* ignore */
      }
    }
  }
}

/* ================================ tạo phòng ================================ */

function openCreateModal() {
  if (state.view !== 'dashboard' || overlayStack.length) return;
  let suggest = genRoomCode();
  let busy = false;
  const entry = showOverlay({
    className: 'overlay--center',
    html: `
      <section class="modal modal--create" role="dialog" aria-modal="true" aria-labelledby="create-title">
        <header class="modal-head">
          <div>
            <p class="eyebrow">Phòng mới</p>
            <h2 id="create-title" class="modal-title">Tạo phòng chơi</h2>
          </div>
          <button type="button" class="icon-btn" data-close aria-label="Đóng">${icon('close')}</button>
        </header>
        <form id="create-form" class="form" novalidate autocomplete="off">
          <div class="field">
            <label class="field-label" for="create-name">Tên phòng <span class="field-optional">(tuỳ chọn)</span></label>
            <input id="create-name" name="name" type="text" maxlength="40" placeholder="VD: Phòng Noel" autocomplete="off" spellcheck="false">
          </div>
          <div class="field">
            <label class="field-label" for="create-code">Mã phòng <span class="field-optional">(tuỳ chọn)</span></label>
            <div class="input-row">
              <input id="create-code" name="code" type="text" maxlength="12" placeholder="Để trống — dùng ${esc(suggest)}" autocapitalize="characters" autocomplete="off" spellcheck="false">
              <button type="button" class="btn btn-ghost" id="regen-code" title="Tạo mã gợi ý khác">${icon('dice')}<span>Mã khác</span></button>
            </div>
            <p class="hint">4–12 ký tự A–Z, 0–9. Để trống sẽ dùng mã gợi ý <button type="button" class="inline-code" id="use-suggest" title="Dùng mã gợi ý này"><span id="suggest-code">${esc(suggest)}</span>${icon('refresh')}</button></p>
          </div>
          <div class="field">
            <label class="field-label" for="create-password">Mật khẩu <span class="field-required">*</span></label>
            <div class="input-row">
              <input id="create-password" name="password" type="text" maxlength="32" placeholder="4–32 ký tự" autocomplete="new-password" spellcheck="false" autocapitalize="off">
              <button type="button" class="btn btn-ghost" id="gen-password">${icon('dice')}<span>Sinh ngẫu nhiên</span></button>
            </div>
            <p class="hint">Bắt buộc 4–32 ký tự. Người chơi cần đúng mã phòng và mật khẩu này để vào.</p>
          </div>
          <p class="form-error" id="create-error" role="alert" hidden></p>
          <footer class="modal-actions">
            <button type="button" class="btn btn-ghost" data-close>Huỷ</button>
            <button type="submit" class="btn btn-primary" id="create-submit">Tạo phòng</button>
          </footer>
        </form>
      </section>`,
    onClose: () => {},
  });
  if (!entry) return;
  entry.dismiss = () => {
    if (!busy) entry.close();
  };
  const el = entry.el;
  const form = $('#create-form', el);
  const nameInput = $('#create-name', el);
  const codeInput = $('#create-code', el);
  const pwInput = $('#create-password', el);
  const errEl = $('#create-error', el);
  const submitBtn = $('#create-submit', el);
  const suggestEl = $('#suggest-code', el);

  $$('[data-close]', el).forEach((b) => b.addEventListener('click', () => entry.dismiss()));

  function setError(message) {
    if (message) {
      errEl.textContent = message;
      errEl.hidden = false;
    } else {
      errEl.textContent = '';
      errEl.hidden = true;
    }
  }
  function updateSuggest() {
    suggestEl.textContent = suggest;
    if (!codeInput.value.trim()) codeInput.placeholder = `Để trống — dùng ${suggest}`;
  }

  $('#regen-code', el).addEventListener('click', () => {
    suggest = genRoomCode();
    updateSuggest();
    codeInput.focus();
  });
  $('#use-suggest', el).addEventListener('click', () => {
    codeInput.value = suggest;
    setError('');
    codeInput.focus();
  });
  $('#gen-password', el).addEventListener('click', () => {
    pwInput.value = genPassword();
    setError('');
    pwInput.focus();
    pwInput.select();
  });
  codeInput.addEventListener('input', () => {
    const pos = codeInput.selectionStart ?? codeInput.value.length;
    const cleaned = codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
    if (cleaned !== codeInput.value) {
      codeInput.value = cleaned;
      try {
        codeInput.setSelectionRange(pos, pos);
      } catch {
        /* ignore */
      }
    }
    setError('');
  });
  pwInput.addEventListener('input', () => setError(''));
  nameInput.addEventListener('input', () => setError(''));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    const gen = state.sessionGen;
    const name = nameInput.value.trim().replace(/\s+/g, ' ');
    const code = codeInput.value.trim().toUpperCase();
    const password = pwInput.value;
    if (code && !/^[A-Z0-9]{4,12}$/.test(code)) {
      setError('Mã phòng phải gồm 4–12 ký tự A–Z hoặc 0–9 (không dấu, không khoảng trắng).');
      codeInput.focus();
      return;
    }
    if (password.length < 4 || password.length > 32) {
      setError('Mật khẩu phải có từ 4 đến 32 ký tự.');
      pwInput.focus();
      return;
    }
    if (password !== password.trim()) {
      setError('Mật khẩu không được bắt đầu hoặc kết thúc bằng khoảng trắng.');
      pwInput.focus();
      return;
    }
    const finalCode = code || suggest;
    const payload = { password, code: finalCode };
    if (name) payload.name = name;
    busy = true;
    setBusy(submitBtn, true, 'Đang tạo…');
    try {
      const res = await api.createRoom(payload);
      if (gen !== state.sessionGen) return;
      busy = false;
      setBusy(submitBtn, false);
      const room = res && res.room ? res.room : null;
      entry.close();
      if (room && room.code) {
        upsertRoom(room);
        renderStats();
        renderRooms(true);
        toast('success', `Đã tạo phòng ${room.code}${room.name ? ` — ${room.name}` : ''}.`);
        openRoomDetail(room.code, { fresh: true });
        refreshAll();
      } else {
        toast('success', 'Đã tạo phòng.');
        await refreshAll();
      }
    } catch (err) {
      if (gen !== state.sessionGen) return;
      busy = false;
      setBusy(submitBtn, false);
      if (err instanceof ApiError && err.isAuth) {
        entry.close();
        handleUnauthorized();
        return;
      }
      if (err instanceof ApiError && err.isConflict) {
        if (!code) {
          suggest = genRoomCode();
          updateSuggest();
        }
        setError(
          `Mã phòng ${finalCode} đã tồn tại. Hãy chọn mã khác${!code ? ' hoặc bấm "Mã khác" để lấy mã gợi ý mới' : ''}.`
        );
        codeInput.focus();
        return;
      }
      if (err instanceof ApiError && err.isNetwork) markOffline();
      setError(apiErrorMessage(err, 'Không tạo được phòng. Vui lòng thử lại.'));
    }
  });

  requestAnimationFrame(() => {
    if (!nameInput.isConnected) return;
    try {
      nameInput.focus({ preventScroll: true });
    } catch {
      nameInput.focus();
    }
  });
}

/* ================================ sửa phòng ================================ */

function openEditModal(code) {
  if (state.view !== 'dashboard' || overlayStack.length) return;
  const room = state.rooms.find((r) => r.code === code);
  if (!room) {
    toast('error', 'Không tìm thấy phòng — danh sách có thể vừa thay đổi.');
    refreshAll();
    return;
  }
  let busy = false;
  const entry = showOverlay({
    className: 'overlay--center',
    html: `
      <section class="modal modal--edit" role="dialog" aria-modal="true" aria-labelledby="edit-title">
        <header class="modal-head">
          <div>
            <p class="eyebrow">Phòng ${esc(room.code)}</p>
            <h2 id="edit-title" class="modal-title">Sửa phòng</h2>
          </div>
          <button type="button" class="icon-btn" data-close aria-label="Đóng">${icon('close')}</button>
        </header>
        <form id="edit-form" class="form" novalidate autocomplete="off">
          <div class="field">
            <label class="field-label" for="edit-name">Tên phòng</label>
            <input id="edit-name" name="name" type="text" maxlength="40" placeholder="Phòng Noel" value="${esc(room.name || '')}" autocomplete="off" spellcheck="false">
          </div>
          <div class="field">
            <label class="field-label" for="edit-password">Mật khẩu <span class="field-required">*</span></label>
            <div class="input-row">
              <input id="edit-password" name="password" type="text" maxlength="32" placeholder="4–32 ký tự" value="${esc(room.password || '')}" autocomplete="new-password" spellcheck="false" autocapitalize="off">
              <button type="button" class="btn btn-ghost" id="edit-gen-password">${icon('dice')}<span>Sinh ngẫu nhiên</span></button>
            </div>
            <p class="hint">Mật khẩu 4–32 ký tự. Người đang chơi trong phòng vẫn tiếp tục; người vào mới cần mật khẩu mới.</p>
          </div>
          <p class="form-error" id="edit-error" role="alert" hidden></p>
          <footer class="modal-actions">
            <button type="button" class="btn btn-ghost" data-close>Huỷ</button>
            <button type="submit" class="btn btn-primary" id="edit-submit">Lưu thay đổi</button>
          </footer>
        </form>
      </section>`,
    onClose: () => {},
  });
  if (!entry) return;
  entry.dismiss = () => {
    if (!busy) entry.close();
  };
  const el = entry.el;
  const form = $('#edit-form', el);
  const nameInput = $('#edit-name', el);
  const pwInput = $('#edit-password', el);
  const errEl = $('#edit-error', el);
  const submitBtn = $('#edit-submit', el);

  $$('[data-close]', el).forEach((b) => b.addEventListener('click', () => entry.dismiss()));
  function setError(message) {
    if (message) {
      errEl.textContent = message;
      errEl.hidden = false;
    } else {
      errEl.textContent = '';
      errEl.hidden = true;
    }
  }
  $('#edit-gen-password', el).addEventListener('click', () => {
    pwInput.value = genPassword();
    setError('');
    pwInput.focus();
    pwInput.select();
  });
  nameInput.addEventListener('input', () => setError(''));
  pwInput.addEventListener('input', () => setError(''));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    const gen = state.sessionGen;
    const name = nameInput.value.trim().replace(/\s+/g, ' ') || 'Phòng Noel';
    const password = pwInput.value;
    if (password.length < 4 || password.length > 32) {
      setError('Mật khẩu phải có từ 4 đến 32 ký tự.');
      pwInput.focus();
      return;
    }
    if (password !== password.trim()) {
      setError('Mật khẩu không được bắt đầu hoặc kết thúc bằng khoảng trắng.');
      pwInput.focus();
      return;
    }
    busy = true;
    setBusy(submitBtn, true, 'Đang lưu…');
    try {
      const res = await api.updateRoom(code, { name, password });
      if (gen !== state.sessionGen) return;
      busy = false;
      setBusy(submitBtn, false);
      const updated = res && res.room ? res.room : { ...room, name, password };
      upsertRoom(updated);
      entry.close();
      toast('success', `Đã cập nhật phòng ${code}.`);
      renderStats();
      renderRooms(true);
      refreshAll();
    } catch (err) {
      if (gen !== state.sessionGen) return;
      busy = false;
      setBusy(submitBtn, false);
      if (err instanceof ApiError && err.isAuth) {
        entry.close();
        handleUnauthorized();
        return;
      }
      if (err instanceof ApiError && err.isNotFound) {
        setError('Phòng không còn tồn tại — có thể đã bị xoá.');
        refreshAll();
        return;
      }
      if (err instanceof ApiError && err.isNetwork) markOffline();
      setError(apiErrorMessage(err, 'Không lưu được thay đổi. Vui lòng thử lại.'));
    }
  });

  requestAnimationFrame(() => {
    if (!nameInput.isConnected) return;
    try {
      nameInput.focus({ preventScroll: true });
      nameInput.select();
    } catch {
      nameInput.focus();
    }
  });
}

/* ===================== chi tiết phòng + ảnh Thiên hà ===================== */

function normalizePhotos(raw) {
  const out = {};
  for (let i = 0; i < SLOT_COUNT; i++) {
    const v = raw && typeof raw === 'object' ? raw[String(i)] ?? raw[i] : null;
    out[i] = typeof v === 'string' && v ? v : null;
  }
  if (raw && typeof raw === 'object') {
    for (const k of Object.keys(raw)) {
      if (!/^\d+$/.test(k)) continue;
      const idx = Number(k);
      if (!Number.isSafeInteger(idx) || idx < SLOT_COUNT) continue;
      const v = raw[k];
      if (typeof v === 'string' && v) out[idx] = v;
    }
  }
  return out;
}

function detailMarkup(room, fresh) {
  const code = String(room.code || '');
  const name = room.name || 'Phòng Noel';
  const open = room.status !== 'closed';
  return `
    <section class="modal modal--detail" role="dialog" aria-modal="true" aria-labelledby="detail-title">
      <header class="detail-head">
        <div class="detail-head-main">
          <p class="eyebrow">${esc(name)}</p>
          <h2 id="detail-title" class="detail-title">Phòng <span class="code-text">${esc(code)}</span></h2>
          <p class="detail-sub">${open ? 'Đang mở' : 'Đã đóng'} · Mã phòng, mật khẩu và ảnh Thiên hà</p>
        </div>
        <button type="button" class="icon-btn" data-close aria-label="Đóng cửa sổ">${icon('close')}</button>
      </header>
      <div class="detail-body">
        ${
          fresh
            ? `<div class="fresh-banner" role="status">${icon('sparkle')}<span>Phòng mới đã sẵn sàng! Gửi mã phòng và mật khẩu dưới đây cho người chơi.</span></div>`
            : ''
        }
        <div class="cred-block">
          <div class="cred-row">
            <span class="cred-label">Mã phòng</span>
            <span class="cred-value cred-code" data-detail-code>${esc(code)}</span>
            <span class="cred-actions">
              <button type="button" class="btn btn-ghost btn-sm" data-copy-kind="code">${icon('copy')}<span>Sao chép</span></button>
            </span>
          </div>
          <div class="cred-row">
            <span class="cred-label">Mật khẩu</span>
            <span class="cred-value cred-pass" data-detail-pass></span>
            <span class="cred-actions">
              <button type="button" class="icon-btn icon-btn--sm" data-detail-eye aria-label="Ẩn mật khẩu" aria-pressed="true"></button>
              <button type="button" class="btn btn-ghost btn-sm" data-copy-kind="password">${icon('copy')}<span>Sao chép</span></button>
            </span>
          </div>
        </div>
        <section class="photos-sec" aria-labelledby="photos-title">
          <div class="photos-head">
            <div>
              <h3 id="photos-title">Ảnh Thiên hà</h3>
              <p class="photos-note">Ảnh này hiện trong vòng ảnh Thiên hà của phòng. Mặc định có ${SLOT_COUNT} vị trí, có thể bấm <b>Thêm ảnh</b> để chèn thêm không giới hạn (tự nén vuông ${IMAGE_SIZE}×${IMAGE_SIZE} JPEG).</p>
            </div>
            <div class="photos-head-actions">
              <span class="photos-count" id="photos-count">Đang tải…</span>
              <label class="btn btn-primary btn-sm photo-add-btn" id="photo-add-wrap">
                ${icon('plus')}<span>Thêm ảnh</span>
                <input class="photo-input" id="photo-add-input" type="file" accept="image/*" multiple aria-label="Thêm ảnh mới vào Thiên hà">
              </label>
            </div>
          </div>
          <div class="inline-error" id="photo-error" role="alert" hidden></div>
          <div class="photo-grid" id="photo-grid"></div>
        </section>
      </div>
      <footer class="detail-foot">
        <span class="detail-foot-note">Ảnh vuông ${IMAGE_SIZE}×${IMAGE_SIZE} JPEG · tối đa 1,5 MB mỗi ảnh · mặc định ${SLOT_COUNT} vị trí, thêm không giới hạn</span>
        <button type="button" class="btn btn-ghost" data-detail-qr>${icon('qr')}<span>Xuất QR</span></button>
        <button type="button" class="btn btn-primary" data-close>Xong</button>
      </footer>
    </section>`;
}

function openRoomDetail(code, { fresh = false } = {}) {
  if (state.view !== 'dashboard' || overlayStack.length) return;
  const room = state.rooms.find((r) => r.code === code);
  if (!room) {
    toast('error', 'Không tìm thấy phòng — danh sách có thể vừa thay đổi.');
    refreshAll();
    return;
  }
  const gen = state.sessionGen;
  const roomRef = {
    code: String(room.code),
    name: room.name || '',
    password: String(room.password ?? ''),
    status: room.status,
  };
  let passVisible = true;
  const defaultUrls = defaultPhotoUrls();
  const photoState = {
    photos: {},
    loading: true,
    adding: false,
    error: null,
    busy: new Set(),
    status: {},
    savedFlash: new Set(),
  };
  const saveTimers = {};
  let slots = {};

  const entry = showOverlay({
    className: 'overlay--detail',
    html: detailMarkup(roomRef, fresh),
    onClose: () => {
      if (state.detail && state.detail.entry === entry) state.detail = null;
      Object.values(saveTimers).forEach(clearTimeout);
    },
  });
  if (!entry) return;
  state.detail = { code: roomRef.code, entry };
  entry.dismiss = () => entry.close();

  const el = entry.el;
  const grid = $('#photo-grid', el);
  const photoErrorEl = $('#photo-error', el);
  const photosCountEl = $('#photos-count', el);
  const addWrap = $('#photo-add-wrap', el);
  const addInput = $('#photo-add-input', el);
  const passEl = $('[data-detail-pass]', el);
  const passToggle = $('[data-detail-eye]', el);
  const detailQrBtn = $('[data-detail-qr]', el);
  $$('[data-close]', el).forEach((b) => b.addEventListener('click', () => entry.dismiss()));
  if (detailQrBtn) {
    detailQrBtn.addEventListener('click', () => {
      entry.close('qr');
      openQrModal(roomRef.code);
    });
  }

  /* --- mã / mật khẩu --- */
  function renderPass() {
    if (!passEl) return;
    passEl.textContent = passVisible
      ? roomRef.password
      : '•'.repeat(Math.min(Math.max(roomRef.password.length, 4), 12));
    passEl.classList.toggle('is-masked', !passVisible);
    if (passToggle) {
      passToggle.setAttribute('aria-label', passVisible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu');
      passToggle.setAttribute('aria-pressed', String(passVisible));
      passToggle.title = passVisible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu';
      passToggle.innerHTML = icon(passVisible ? 'eyeOff' : 'eye');
    }
  }
  renderPass();
  if (passToggle) {
    passToggle.addEventListener('click', () => {
      passVisible = !passVisible;
      renderPass();
    });
  }
  $$('[data-copy-kind]', el).forEach((btn) => {
    btn.addEventListener('click', () => {
      const kind = btn.dataset.copyKind;
      if (kind === 'code') copyText(roomRef.code, 'mã phòng');
      else if (kind === 'password') copyText(roomRef.password, 'mật khẩu');
    });
  });

  /* --- ảnh --- */
  function photoIndices() {
    const set = new Set();
    for (let i = 0; i < SLOT_COUNT; i++) set.add(i);
    for (const k of Object.keys(photoState.photos)) {
      const idx = Number(k);
      if (Number.isInteger(idx) && idx >= SLOT_COUNT && photoState.photos[k]) set.add(idx);
    }
    for (const idx of photoState.busy) {
      if (Number.isInteger(idx) && idx >= 0) set.add(idx);
    }
    return Array.from(set).sort((a, b) => a - b);
  }

  function updateAddButton() {
    if (!addWrap || !addInput) return;
    const disabled = photoState.loading || photoState.adding || !!photoState.error;
    addInput.disabled = disabled;
    addWrap.classList.toggle('is-disabled', disabled);
    const lbl = $('span', addWrap);
    if (lbl) lbl.textContent = photoState.adding ? 'Đang thêm…' : 'Thêm ảnh';
  }

  function updatePhotoCount() {
    updateAddButton();
    if (!photosCountEl) return;
    if (photoState.loading) {
      photosCountEl.textContent = 'Đang tải…';
      return;
    }
    if (photoState.error) {
      photosCountEl.textContent = '—';
      return;
    }
    const indices = photoIndices();
    const n = indices.filter((idx) => !!photoState.photos[idx]).length;
    photosCountEl.textContent = `${n} ảnh tuỳ chỉnh · ${indices.length} vị trí`;
  }

  function renderSlot(i) {
    const r = slots[i];
    if (!r) return;
    const isExtra = i >= SLOT_COUNT;
    const custom = !!photoState.photos[i];
    const busy = photoState.busy.has(i);
    const src = custom ? photoState.photos[i] : defaultUrls[i % SLOT_COUNT];
    if (r.img.getAttribute('src') !== src) r.img.src = src;
    r.el.classList.toggle('is-custom', custom);
    r.el.classList.toggle('is-busy', busy);
    r.badgeDefault.hidden = custom || isExtra;
    if (r.badgeExtra) r.badgeExtra.hidden = !isExtra || photoState.savedFlash.has(i);
    r.badgeSaved.hidden = !photoState.savedFlash.has(i);
    const st = photoState.status[i];
    r.status.textContent = st
      ? st.text
      : photoState.loading
        ? ''
        : isExtra
          ? 'Ảnh thêm của phòng.'
          : custom
            ? 'Ảnh tuỳ chỉnh của phòng.'
            : 'Ảnh mặc định — chưa có ảnh riêng.';
    r.status.classList.toggle('is-ok', !!st && st.kind === 'ok');
    r.status.classList.toggle('is-error', !!st && st.kind === 'error');
    r.input.disabled = busy || photoState.loading;
    r.del.disabled = busy || photoState.loading || (!custom && !isExtra);
    r.del.title = isExtra ? 'Xoá ảnh thêm này' : !custom ? 'Đang dùng ảnh mặc định' : 'Xoá ảnh để trở về ảnh mặc định';
  }

  function flashSaved(i) {
    photoState.savedFlash.add(i);
    if (saveTimers[i]) clearTimeout(saveTimers[i]);
    saveTimers[i] = setTimeout(() => {
      photoState.savedFlash.delete(i);
      if (el.isConnected) renderSlot(i);
    }, 2600);
  }

  function clearPhotoError() {
    if (!photoErrorEl) return;
    photoErrorEl.hidden = true;
    photoErrorEl.innerHTML = '';
  }

  function showPhotoError(err) {
    if (!photoErrorEl) return;
    photoErrorEl.hidden = false;
    photoErrorEl.innerHTML = `<span>${icon('alert')}<span>${esc(
      errDetail(err, 'Không tải được ảnh của phòng. Vui lòng thử lại.')
    )}</span></span><button type="button" class="btn btn-ghost btn-sm" data-photo-retry>${icon('refresh')}<span>Thử lại</span></button>`;
    const retry = $('[data-photo-retry]', photoErrorEl);
    if (retry) retry.addEventListener('click', () => loadPhotos());
  }

  function buildSlots() {
    grid.innerHTML = '';
    slots = {};
    for (const i of photoIndices()) {
      const slotEl = document.createElement('div');
      slotEl.className = 'photo-slot';
      slotEl.dataset.idx = String(i);
      slotEl.innerHTML = `
        <div class="photo-frame">
          <img class="photo-img" alt="Ảnh Thiên hà ${i + 1}" draggable="false" decoding="async">
          <span class="photo-badge photo-badge--default">Mặc định</span>
          <span class="photo-badge photo-badge--extra" hidden>Ảnh thêm</span>
          <span class="photo-badge photo-badge--saved" hidden>${icon('check')}Đã lưu</span>
          <span class="photo-busy" aria-hidden="true"><span class="spinner"></span></span>
        </div>
        <div class="photo-meta">
          <span class="photo-title">Ảnh ${i + 1}</span>
          <span class="photo-status" role="status"></span>
        </div>
        <div class="photo-actions">
          <label class="btn btn-ghost btn-sm photo-pick"><span>Chọn ảnh</span><input class="photo-input" type="file" accept="image/*" aria-label="Chọn ảnh cho ô ${i + 1}"></label>
          <button type="button" class="btn btn-danger-ghost btn-sm photo-del">${icon('trash')}<span>Xoá</span></button>
        </div>`;
      grid.appendChild(slotEl);
      const refs = {
        el: slotEl,
        img: $('.photo-img', slotEl),
        badgeDefault: $('.photo-badge--default', slotEl),
        badgeExtra: $('.photo-badge--extra', slotEl),
        badgeSaved: $('.photo-badge--saved', slotEl),
        status: $('.photo-status', slotEl),
        input: $('.photo-input', slotEl),
        del: $('.photo-del', slotEl),
      };
      refs.input.addEventListener('change', () => {
        const file = refs.input.files && refs.input.files[0];
        refs.input.value = '';
        if (file) handlePhotoFile(i, file);
      });
      refs.del.addEventListener('click', () => handlePhotoDelete(i));
      slots[i] = refs;
    }
  }

  function renderAllSlots() {
    for (const i of photoIndices()) renderSlot(i);
  }

  async function loadPhotos() {
    photoState.loading = true;
    photoState.error = null;
    photoState.busy.clear();
    photoState.status = {};
    photoState.savedFlash.clear();
    clearPhotoError();
    grid.hidden = false;
    grid.innerHTML = Array.from(
      { length: SLOT_COUNT },
      () => `<div class="photo-skeleton" aria-hidden="true"><div class="sk sq"></div><div class="sk line"></div><div class="sk line short"></div></div>`
    ).join('');
    slots = {};
    updatePhotoCount();
    try {
      const res = await api.getPhotos(roomRef.code);
      if (gen !== state.sessionGen) return;
      if (!el.isConnected) return;
      photoState.photos = normalizePhotos(res && res.photos);
      photoState.loading = false;
      buildSlots();
      renderAllSlots();
      updatePhotoCount();
    } catch (err) {
      if (gen !== state.sessionGen) return;
      if (err instanceof ApiError && err.isAuth) {
        handleUnauthorized();
        return;
      }
      if (err instanceof ApiError && err.isNetwork) markOffline();
      photoState.loading = false;
      photoState.error = err;
      photoState.photos = {};
      grid.innerHTML = '';
      slots = {};
      updatePhotoCount();
      if (el.isConnected) showPhotoError(err);
    }
  }

  async function handleAddPhotoFiles(fileList) {
    const files = Array.from(fileList || []).filter(Boolean);
    if (!files.length || photoState.loading || photoState.adding || photoState.error) return;
    photoState.adding = true;
    updateAddButton();
    const compressed = [];
    for (const file of files) {
      try {
        const res = await compressImageToJpegDataUrl(file, {
          size: IMAGE_SIZE,
          quality: DEFAULT_QUALITY,
          maxLength: MAX_DATA_URL_LENGTH,
        });
        compressed.push(res.dataUrl);
      } catch (err) {
        const msg = err instanceof ImageError ? err.message : 'Không xử lý được ảnh đã chọn.';
        toast('error', `${file.name || 'Ảnh'}: ${msg}`);
      }
    }
    if (gen !== state.sessionGen || !compressed.length) {
      photoState.adding = false;
      if (el.isConnected) updateAddButton();
      return;
    }
    try {
      const res = await api.addPhotos(roomRef.code, compressed);
      if (gen !== state.sessionGen) return;
      photoState.adding = false;
      const added = Array.isArray(res && res.added) ? res.added : [];
      if (res && res.photos) photoState.photos = normalizePhotos(res.photos);
      for (const idx of added) {
        photoState.status[idx] = { kind: 'ok', text: 'Đã thêm ảnh — sẽ hiện trong vòng ảnh Thiên hà.' };
        flashSaved(idx);
      }
      if (el.isConnected) {
        buildSlots();
        renderAllSlots();
        updatePhotoCount();
      }
      toast('success', `Đã thêm ${added.length || compressed.length} ảnh cho phòng ${roomRef.code}.`);
    } catch (err) {
      if (gen !== state.sessionGen) return;
      photoState.adding = false;
      if (err instanceof ApiError && err.isAuth) {
        handleUnauthorized();
        return;
      }
      if (err instanceof ApiError && err.isNetwork) markOffline();
      if (el.isConnected) updateAddButton();
      toast('error', `Không thêm được ảnh: ${errDetail(err, 'Lỗi không xác định.')}`);
    }
  }

  if (addInput) {
    addInput.addEventListener('change', () => {
      const files = addInput.files ? Array.from(addInput.files) : [];
      addInput.value = '';
      if (files.length) handleAddPhotoFiles(files);
    });
  }

  async function handlePhotoFile(i, file) {
    if (photoState.loading || photoState.busy.has(i) || !slots[i]) return;
    photoState.busy.add(i);
    photoState.savedFlash.delete(i);
    photoState.status[i] = { kind: 'busy', text: 'Đang nén ảnh…' };
    renderSlot(i);

    let compressed;
    try {
      compressed = await compressImageToJpegDataUrl(file, {
        size: IMAGE_SIZE,
        quality: DEFAULT_QUALITY,
        maxLength: MAX_DATA_URL_LENGTH,
      });
    } catch (err) {
      photoState.busy.delete(i);
      photoState.status[i] = {
        kind: 'error',
        text:
          err instanceof ImageError
            ? err.message
            : 'Không xử lý được ảnh này. Hãy chọn ảnh JPG, PNG hoặc WebP.',
      };
      if (el.isConnected) renderSlot(i);
      return;
    }
    if (gen !== state.sessionGen || !el.isConnected) {
      photoState.busy.delete(i);
      return;
    }

    const prev = photoState.photos[i] ?? null;
    photoState.photos[i] = compressed.dataUrl; // preview ngay, trước khi PUT
    photoState.status[i] = { kind: 'busy', text: 'Đang lưu ảnh lên máy chủ…' };
    renderSlot(i);

    try {
      await api.putPhoto(roomRef.code, i, compressed.dataUrl);
      if (gen !== state.sessionGen) return;
      photoState.busy.delete(i);
      if (!el.isConnected) {
        toast('success', `Đã lưu ảnh ${i + 1} cho phòng ${roomRef.code}.`);
        return;
      }
      photoState.status[i] = { kind: 'ok', text: 'Đã lưu ảnh — sẽ hiện trong vòng ảnh Thiên hà.' };
      flashSaved(i);
      renderSlot(i);
      updatePhotoCount();
      toast('success', `Đã lưu ảnh ${i + 1} cho phòng ${roomRef.code}.`);
    } catch (err) {
      if (gen !== state.sessionGen) return;
      photoState.busy.delete(i);
      if (err instanceof ApiError && err.isAuth) {
        handleUnauthorized();
        return;
      }
      if (err instanceof ApiError && err.isNetwork) markOffline();
      photoState.photos[i] = prev; // lưu thất bại → trả về ảnh trước đó
      photoState.status[i] = {
        kind: 'error',
        text: errDetail(err, 'Không lưu được ảnh. Vui lòng thử lại.'),
      };
      if (el.isConnected) {
        renderSlot(i);
        updatePhotoCount();
      }
      toast('error', `Không lưu được ảnh ${i + 1}: ${errDetail(err, 'Lỗi không xác định.')}`);
    }
  }

  async function handlePhotoDelete(i) {
    if (photoState.loading || photoState.busy.has(i) || (!photoState.photos[i] && i < SLOT_COUNT)) return;
    photoState.busy.add(i);
    photoState.savedFlash.delete(i);
    photoState.status[i] = { kind: 'busy', text: 'Đang xoá ảnh…' };
    renderSlot(i);
    try {
      const res = await api.deletePhoto(roomRef.code, i);
      if (gen !== state.sessionGen) return;
      photoState.busy.delete(i);
      if (res && res.photos) photoState.photos = normalizePhotos(res.photos);
      else if (i < SLOT_COUNT) photoState.photos[i] = null;
      else delete photoState.photos[i];
      if (!el.isConnected) {
        toast('success', `Đã xoá ảnh ${i + 1} khỏi phòng ${roomRef.code}.`);
        return;
      }
      if (i >= SLOT_COUNT) {
        delete photoState.status[i];
        buildSlots();
        renderAllSlots();
      } else {
        photoState.status[i] = { kind: 'ok', text: 'Đã xoá ảnh — trở về ảnh mặc định.' };
        renderSlot(i);
      }
      updatePhotoCount();
      toast('success', `Đã xoá ảnh ${i + 1} khỏi phòng ${roomRef.code}.`);
    } catch (err) {
      if (gen !== state.sessionGen) return;
      photoState.busy.delete(i);
      if (err instanceof ApiError && err.isAuth) {
        handleUnauthorized();
        return;
      }
      if (err instanceof ApiError && err.isNetwork) markOffline();
      photoState.status[i] = {
        kind: 'error',
        text: errDetail(err, 'Không xoá được ảnh. Vui lòng thử lại.'),
      };
      if (el.isConnected) renderSlot(i);
      toast('error', `Không xoá được ảnh ${i + 1}: ${errDetail(err, 'Lỗi không xác định.')}`);
    }
  }

  loadPhotos();
}

/* ================================ xuất QR phòng ================================ */

function buildRoomQrUrl(code, qrToken) {
  const u = new URL('/', location.href);
  u.searchParams.set('room', String(code || '').toUpperCase());
  u.searchParams.set('qr', String(qrToken || ''));
  try {
    const apiParam = new URLSearchParams(location.search).get('api');
    if (apiParam && /^https?:\/\//i.test(apiParam)) u.searchParams.set('api', apiParam.trim());
  } catch {
    /* ignore */
  }
  return u.toString();
}

async function openQrModal(code) {
  if (state.view !== 'dashboard' || overlayStack.length) return;
  let room = state.rooms.find((r) => r.code === code) || null;
  if (!room) {
    toast('error', 'Không tìm thấy phòng — danh sách có thể vừa thay đổi.');
    refreshAll();
    return;
  }
  let qrToken = room.qrToken || '';
  if (!qrToken) {
    try {
      const res = await api.getQr(code);
      if (res && res.qrToken) {
        qrToken = res.qrToken;
        room.qrToken = qrToken;
      }
    } catch (err) {
      reportError(err, `Không lấy được mã QR cho phòng ${code}`);
      return;
    }
  }
  if (!qrToken) {
    toast('error', 'Backend chưa hỗ trợ token QR. Hãy cập nhật backend trước.');
    return;
  }

  const qrUrl = buildRoomQrUrl(room.code, qrToken);
  const roomName = room.name || 'Phòng Noel';
  const entry = showOverlay({
    className: 'overlay--center',
    html: `
      <section class="modal modal--qr" role="dialog" aria-modal="true" aria-labelledby="qr-title">
        <header class="modal-head">
          <div>
            <p class="eyebrow">${esc(roomName)}</p>
            <h2 id="qr-title" class="modal-title">Mã QR vào phòng <span class="code-text">${esc(room.code)}</span></h2>
          </div>
          <button type="button" class="icon-btn" data-close aria-label="Đóng">${icon('close')}</button>
        </header>
        <div class="qr-body">
          <div class="qr-card">
            <canvas class="qr-canvas" id="qr-canvas" width="240" height="240" aria-label="Mã QR phòng ${esc(room.code)}"></canvas>
            <div class="qr-caption">
              <strong>${esc(roomName)}</strong>
              <span>PHÒNG ${esc(room.code)}</span>
            </div>
          </div>
          <p class="qr-hint">Quét mã QR này bằng camera điện thoại để vào thẳng phòng mà <b>không cần nhập mã phòng hay mật khẩu</b>.</p>
          <div class="qr-url-box" title="Link vào thẳng phòng">${esc(qrUrl)}</div>
          <div class="qr-actions">
            <button type="button" class="btn btn-primary" id="qr-download">${icon('download')}<span>Tải ảnh QR</span></button>
            <button type="button" class="btn btn-ghost" id="qr-copy">${icon('copy')}<span>Sao chép link</span></button>
          </div>
        </div>
        <footer class="modal-actions">
          <button type="button" class="btn btn-ghost" data-close>Đóng</button>
        </footer>
      </section>`,
    onClose: () => {},
  });
  if (!entry) return;
  entry.dismiss = () => entry.close();

  const el = entry.el;
  const canvas = $('#qr-canvas', el);
  const dlBtn = $('#qr-download', el);
  const copyBtn = $('#qr-copy', el);
  $$('[data-close]', el).forEach((b) => b.addEventListener('click', () => entry.dismiss()));

  if (canvas) {
    try {
      await QRCode.toCanvas(canvas, qrUrl, {
        width: 240,
        margin: 2,
        errorCorrectionLevel: 'M',
        color: { dark: '#140b24', light: '#ffffff' },
      });
    } catch {
      toast('error', 'Không tạo được hình mã QR.');
    }
  }

  if (copyBtn) {
    copyBtn.addEventListener('click', () => copyText(qrUrl, 'link vào phòng'));
  }

  if (dlBtn) {
    dlBtn.addEventListener('click', async () => {
      try {
        const hiQr = document.createElement('canvas');
        await QRCode.toCanvas(hiQr, qrUrl, {
          width: 640,
          margin: 3,
          errorCorrectionLevel: 'M',
          color: { dark: '#140b24', light: '#ffffff' },
        });
        const card = document.createElement('canvas');
        card.width = 720;
        card.height = 820;
        const ctx = card.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, card.width, card.height);
        ctx.drawImage(hiQr, 40, 32, 640, 640);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#181028';
        ctx.font = 'bold 30px system-ui, -apple-system, sans-serif';
        ctx.fillText(roomName, 360, 718);
        ctx.fillStyle = '#6d28d9';
        ctx.font = 'bold 26px monospace';
        ctx.fillText(`PHÒNG ${room.code}`, 360, 760);
        ctx.fillStyle = '#6b7280';
        ctx.font = '20px system-ui, -apple-system, sans-serif';
        ctx.fillText('Quét QR để vào thẳng phòng', 360, 796);
        const a = document.createElement('a');
        a.download = `qr-phong-${room.code}.png`;
        a.href = card.toDataURL('image/png');
        a.click();
        toast('success', `Đã tải ảnh QR phòng ${room.code}.`);
      } catch {
        toast('error', 'Không tải được ảnh QR.');
      }
    });
  }
}

/* =========================== thao tác trên phòng =========================== */

function markOffline() {
  state.serverReachable = false;
  state.serverChecked = true;
  updateServerUI();
}

function reportError(err, prefix = '') {
  if (err instanceof ApiError && err.isAuth) {
    handleUnauthorized();
    return;
  }
  if (err instanceof ApiError && err.isNetwork) markOffline();
  const detail = err instanceof ApiError ? err.message : 'Có lỗi không xác định. Vui lòng thử lại.';
  toast('error', prefix ? `${prefix}: ${detail}` : detail);
  if (err instanceof ApiError && err.isNotFound) refreshAll();
}

async function handleKick(room, role) {
  const gen = state.sessionGen;
  const label = roleLabel(role);
  const ok = await confirmDialog({
    title: `Kick nhân vật ${label}?`,
    message: `Nhân vật ${label} sẽ bị mời khỏi phòng ${room.code} ngay lập tức. Trạng thái nhân vật vẫn được giữ để người chơi khác có thể kế thừa.`,
    confirmText: 'Kick khỏi phòng',
    icon: 'kick',
    tone: 'danger',
  });
  if (!ok || gen !== state.sessionGen) return;
  const key = `kick:${room.code}:${role}`;
  if (state.pending.has(key)) return;
  state.pending.add(key);
  renderRooms(true);
  try {
    await api.kick(room.code, role);
    if (gen !== state.sessionGen) return;
    const target = state.rooms.find((r) => r.code === room.code);
    if (target) {
      const p = (target.players || []).find((x) => x.role === role);
      if (p) {
        p.online = false;
        p.reserved = false;
      }
      target.onlineCount = (target.players || []).filter((x) => x.online).length;
      state.version++;
    }
    toast('success', `Đã kick nhân vật ${label} khỏi phòng ${room.code}.`);
    renderStats();
    renderRooms(true);
    refreshAll();
  } catch (err) {
    if (gen === state.sessionGen) reportError(err, `Không kick được nhân vật ${label}`);
  } finally {
    state.pending.delete(key);
    if (gen === state.sessionGen) renderRooms(true);
  }
}

async function handleDelete(room) {
  const gen = state.sessionGen;
  const ok = await confirmDialog({
    title: 'Xoá phòng này?',
    message: `Phòng ${room.code}${room.name ? ` — ${room.name}` : ''} sẽ bị xoá vĩnh viễn. Người chơi đang online sẽ bị mời ra; mật khẩu và 6 ảnh Thiên hà của phòng cũng bị xoá. Không thể hoàn tác.`,
    confirmText: 'Xoá phòng',
    icon: 'trash',
    tone: 'danger',
  });
  if (!ok || gen !== state.sessionGen) return;
  const key = `delete:${room.code}`;
  if (state.pending.has(key)) return;
  state.pending.add(key);
  renderRooms(true);
  try {
    await api.deleteRoom(room.code);
    if (gen !== state.sessionGen) return;
    state.rooms = state.rooms.filter((r) => r.code !== room.code);
    state.revealed.delete(room.code);
    state.version++;
    if (state.detail && state.detail.code === room.code) {
      const d = state.detail;
      state.detail = null;
      d.entry.close('deleted');
    }
    toast('success', `Đã xoá phòng ${room.code}.`);
    renderStats();
    renderRooms(true);
    refreshAll();
  } catch (err) {
    if (gen === state.sessionGen) reportError(err, `Không xoá được phòng ${room.code}`);
  } finally {
    state.pending.delete(key);
    if (gen === state.sessionGen) renderRooms(true);
  }
}

async function handleToggleStatus(room) {
  const gen = state.sessionGen;
  const closing = room.status !== 'closed';
  if (closing) {
    const ok = await confirmDialog({
      title: 'Đóng phòng?',
      message: `Phòng ${room.code} sẽ bị đóng. Tất cả người chơi đang online sẽ bị mời ra khỏi phòng và không thể vào lại cho đến khi bạn mở phòng. Phòng vẫn được giữ trong danh sách.`,
      confirmText: 'Đóng phòng',
      icon: 'lock',
      tone: 'danger',
    });
    if (!ok || gen !== state.sessionGen) return;
  }
  const key = `status:${room.code}`;
  if (state.pending.has(key)) return;
  state.pending.add(key);
  renderRooms(true);
  try {
    const res = await api.updateRoom(room.code, { status: closing ? 'closed' : 'open' });
    if (gen !== state.sessionGen) return;
    if (res && res.room) upsertRoom(res.room);
    else upsertRoom({ ...room, status: closing ? 'closed' : 'open' });
    toast('success', closing ? `Đã đóng phòng ${room.code}.` : `Đã mở lại phòng ${room.code}.`);
    renderStats();
    renderRooms(true);
    refreshAll();
  } catch (err) {
    if (gen === state.sessionGen) {
      reportError(err, closing ? `Không đóng được phòng ${room.code}` : `Không mở được phòng ${room.code}`);
    }
  } finally {
    state.pending.delete(key);
    if (gen === state.sessionGen) renderRooms(true);
  }
}

function clearFilters() {
  state.filters = { q: '', status: 'all' };
  const search = $('#room-search');
  if (search) search.value = '';
  renderRooms(true);
  if (search) search.focus();
}

async function handleRoomsClick(e) {
  const btn = e.target.closest('[data-action]');
  if (!btn || btn.disabled) return;
  const action = btn.dataset.action;
  const code = btn.dataset.code || '';
  const role = btn.dataset.role || '';
  const room = state.rooms.find((r) => r.code === code) || null;
  switch (action) {
    case 'retry':
      refreshAll({ manual: true });
      break;
    case 'open-create':
      openCreateModal();
      break;
    case 'clear-filters':
      clearFilters();
      break;
    case 'copy-code':
      await copyText(room ? room.code : code, 'mã phòng');
      break;
    case 'copy-password':
      if (room) await copyText(room.password, 'mật khẩu');
      break;
    case 'reveal':
      if (room) {
        if (state.revealed.has(code)) state.revealed.delete(code);
        else state.revealed.add(code);
        renderRooms(true);
      }
      break;
    case 'detail':
      if (room) openRoomDetail(code);
      break;
    case 'qr':
      if (room) openQrModal(code);
      break;
    case 'edit':
      if (room) openEditModal(code);
      break;
    case 'toggle-status':
      if (room) await handleToggleStatus(room);
      break;
    case 'delete':
      if (room) await handleDelete(room);
      break;
    case 'kick':
      if (room && role) await handleKick(room, role);
      break;
    default:
      break;
  }
}

/* ====================== làm mới / poll / trạng thái máy chủ ====================== */

function setRefreshBusy(busy) {
  const btn = $('#btn-refresh');
  if (!btn) return;
  btn.disabled = busy;
  btn.classList.toggle('is-busy', busy);
  btn.setAttribute('aria-busy', String(busy));
}

function updateServerUI() {
  const pill = $('#server-pill');
  const text = $('#server-pill-text');
  const banner = $('#offline-banner');
  const st = !state.serverChecked ? 'checking' : state.serverReachable ? 'online' : 'offline';
  if (pill) {
    pill.dataset.state = st;
    const label = st === 'online' ? 'Máy chủ hoạt động' : st === 'offline' ? 'Mất kết nối' : 'Đang kiểm tra…';
    if (text) text.textContent = label;
    pill.setAttribute('aria-label', `Trạng thái máy chủ: ${label}`);
    pill.title = `Máy chủ API: ${API}`;
  }
  if (banner) banner.hidden = !(state.serverChecked && !state.serverReachable);
}

function applyRefreshResults(healthRes, roomsRes) {
  let reachable = false;
  if (healthRes.status === 'fulfilled' && healthRes.value) {
    state.health = healthRes.value;
    reachable = true;
  }
  if (roomsRes.status === 'fulfilled') {
    const data = roomsRes.value || {};
    if (!Array.isArray(data.rooms)) {
      state.roomsError = 'Máy chủ trả về danh sách phòng không hợp lệ.';
    } else {
      state.rooms = normalizeRooms(data.rooms);
      state.serverNow = Number(data.now) || 0;
      state.roomsLoaded = true;
      state.roomsError = null;
      state.lastUpdatedAt = Date.now();
      reachable = true;
      // Phòng đang mở chi tiết bị xoá bởi nơi khác → đóng panel.
      if (state.detail && !state.rooms.some((r) => r.code === state.detail.code)) {
        const d = state.detail;
        state.detail = null;
        d.entry.close('removed');
        toast('info', 'Phòng đang xem không còn trong danh sách — có thể đã bị xoá.');
      }
    }
  } else {
    const err = roomsRes.reason;
    if (err instanceof ApiError && err.isAuth) {
      handleUnauthorized();
      return;
    }
    state.roomsError = err instanceof ApiError ? err.message : 'Không tải được danh sách phòng.';
  }
  state.serverReachable = reachable;
  state.serverChecked = true;
  if (!reachable) state.health = null;
  updateServerUI();
  renderStats();
  renderRooms();
}

async function refreshAll({ manual = false } = {}) {
  if (state.view !== 'dashboard' || !state.token) return;
  if (refreshInFlight) {
    refreshQueued = true;
    if (manual) manualRefreshPending = true;
    return;
  }
  refreshInFlight = true;
  if (manual) setRefreshBusy(true);
  const gen = state.sessionGen;
  const versionAtStart = state.version;
  try {
    const [healthRes, roomsRes] = await Promise.allSettled([api.health(), api.listRooms()]);
    if (gen !== state.sessionGen) return;
    if (state.version !== versionAtStart) {
      // Dữ liệu vừa được cập nhật cục bộ (tạo/sửa/xoá/kick) trong lúc poll → bỏ kết quả cũ, gọi lại.
      if (healthRes.status === 'fulfilled' && healthRes.value) {
        state.health = healthRes.value;
        state.serverReachable = true;
        state.serverChecked = true;
        updateServerUI();
      }
      refreshQueued = true;
      return;
    }
    applyRefreshResults(healthRes, roomsRes);
  } catch (err) {
    console.error('[admin] refresh', err);
  } finally {
    refreshInFlight = false;
    if (manual) setRefreshBusy(false);
    if (refreshQueued) {
      refreshQueued = false;
      const wasManual = manualRefreshPending;
      manualRefreshPending = false;
      if (state.view === 'dashboard' && state.token) refreshAll({ manual: wasManual });
    } else {
      manualRefreshPending = false;
    }
  }
}

function startPolling() {
  stopPolling();
  pollTimer = setInterval(() => {
    if (document.hidden) return;
    if (state.view === 'dashboard' && state.token) refreshAll();
  }, POLL_MS);
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

/* ============================ view: login / dash ============================ */

function resetDashboardState() {
  state.rooms = [];
  state.roomsLoaded = false;
  state.roomsError = null;
  state.roomsSig = '';
  state.serverNow = 0;
  state.health = null;
  state.serverChecked = false;
  state.serverReachable = true;
  state.lastUpdatedAt = 0;
  state.revealed.clear();
  state.pending.clear();
  state.detail = null;
  state.version = 0;
  state.filters = { q: '', status: 'all' };
  const search = $('#room-search');
  if (search) search.value = '';
  const strip = $('#rooms-error');
  if (strip) {
    strip.hidden = true;
    strip.innerHTML = '';
  }
}

function showLogin({ notice = '' } = {}) {
  state.sessionGen++;
  stopPolling();
  stopLoginHealthPoll();
  refreshInFlight = false;
  refreshQueued = false;
  manualRefreshPending = false;
  closeAllOverlays();
  state.view = 'login';
  state.token = null;
  state.expiresAt = 0;
  resetDashboardState();
  const boot = $('#boot');
  if (boot) boot.hidden = true;
  const dash = $('#dash-view');
  if (dash) dash.hidden = true;
  const login = $('#login-view');
  if (login) login.hidden = false;
  setLoginError('');
  const noticeEl = $('#login-notice');
  if (noticeEl) {
    noticeEl.hidden = !notice;
    noticeEl.textContent = notice || '';
  }
  const pw = $('#login-password');
  if (pw) {
    pw.value = '';
    pw.type = 'password';
  }
  setLoginEye(false);
  document.title = 'Đăng nhập quản trị — Noel - Game';
  updateLoginServerUI();
  refreshLoginHealth();
  requestAnimationFrame(() => {
    const p = $('#login-password');
    if (p && state.view === 'login') {
      try {
        p.focus({ preventScroll: true });
      } catch {
        /* ignore */
      }
    }
  });
}

function showDashboard() {
  state.sessionGen++;
  stopLoginHealthPoll();
  closeAllOverlays();
  state.view = 'dashboard';
  resetDashboardState();
  const boot = $('#boot');
  if (boot) boot.hidden = true;
  const login = $('#login-view');
  if (login) login.hidden = true;
  const dash = $('#dash-view');
  if (dash) dash.hidden = false;
  document.title = 'Quản trị Noel - Game';
  document.documentElement.classList.remove('modal-open');
  document.body.classList.remove('modal-open');
  updateServerUI();
  renderStats();
  renderRooms(true);
  startPolling();
  refreshAll();
}

function handleUnauthorized() {
  if (state.view !== 'dashboard') return;
  clearSession();
  state.token = null;
  state.expiresAt = 0;
  showLogin({ notice: 'Phiên đăng nhập đã hết hạn hoặc không còn hợp lệ. Vui lòng đăng nhập lại.' });
}

async function handleLoginSubmit(e) {
  if (e) e.preventDefault();
  if (loginBusy || state.view !== 'login') return;
  const pwInput = $('#login-password');
  const submitBtn = $('#login-submit');
  if (!pwInput || !submitBtn) return;
  const password = pwInput.value;
  setLoginError('');
  const noticeEl = $('#login-notice');
  if (noticeEl) noticeEl.hidden = true;
  if (!password) {
    setLoginError('Vui lòng nhập mật khẩu quản trị.');
    pwInput.focus();
    return;
  }
  loginBusy = true;
  setBusy(submitBtn, true, 'Đang đăng nhập…');
  try {
    const res = await api.login(password);
    if (!res || typeof res.token !== 'string' || !res.token) {
      throw new ApiError('Máy chủ trả về dữ liệu đăng nhập không hợp lệ.', { status: 502 });
    }
    saveSession(res.token, res.expiresAt);
    state.token = res.token;
    state.expiresAt = Number(res.expiresAt) || 0;
    pwInput.value = '';
    loginBusy = false;
    setBusy(submitBtn, false);
    showDashboard();
    toast('success', 'Đăng nhập thành công. Chào mừng trở lại!');
  } catch (err) {
    loginBusy = false;
    setBusy(submitBtn, false);
    if (state.view !== 'login') return;
    if (err instanceof ApiError && err.isAuth) {
      setLoginError('Mật khẩu quản trị không đúng. Vui lòng thử lại.');
      shakeLogin();
      pwInput.focus();
      pwInput.select();
    } else if (err instanceof ApiError && err.isNetwork) {
      state.loginHealth = 'offline';
      updateLoginServerUI();
      setLoginError('Không kết nối được máy chủ. Hãy kiểm tra máy chủ đang chạy rồi thử lại.');
      pwInput.focus();
    } else {
      setLoginError(apiErrorMessage(err, 'Đăng nhập thất bại. Vui lòng thử lại.'));
      pwInput.focus();
    }
  }
}

function logout() {
  if (state.view !== 'dashboard') return;
  clearSession();
  state.token = null;
  state.expiresAt = 0;
  showLogin();
  toast('info', 'Đã đăng xuất. Hẹn gặp lại!');
}

/* ================================== init ================================== */

function bindEvents() {
  const loginForm = $('#login-form');
  if (loginForm) loginForm.addEventListener('submit', handleLoginSubmit);
  const eye = $('#login-eye');
  if (eye) {
    eye.addEventListener('click', () => {
      const p = $('#login-password');
      if (p) setLoginEye(p.type === 'password');
    });
  }
  const logoutBtn = $('#btn-logout');
  if (logoutBtn) logoutBtn.addEventListener('click', logout);
  const refreshBtn = $('#btn-refresh');
  if (refreshBtn) {
    refreshBtn.addEventListener('click', () => {
      if (state.view === 'dashboard') refreshAll({ manual: true });
    });
  }
  const createBtn = $('#btn-create');
  if (createBtn) createBtn.addEventListener('click', () => openCreateModal());
  const retry = $('#offline-retry');
  if (retry) {
    retry.addEventListener('click', () => {
      if (state.view === 'dashboard') refreshAll({ manual: true });
    });
  }
  const search = $('#room-search');
  if (search) {
    search.addEventListener('input', () => {
      state.filters.q = search.value;
      renderRooms();
    });
  }
  const chips = $('#status-filter');
  if (chips) {
    chips.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-filter]');
      if (!chip) return;
      state.filters.status = chip.dataset.filter || 'all';
      renderRooms(true);
    });
  }
  const rooms = $('#rooms');
  if (rooms) rooms.addEventListener('click', handleRoomsClick);
  const roomsErr = $('#rooms-error');
  if (roomsErr) {
    roomsErr.addEventListener('click', (e) => {
      if (e.target.closest('[data-action="retry"]')) refreshAll({ manual: true });
    });
  }
  document.addEventListener('keydown', handleGlobalKeydown);
  // Hoãn/hoãn lại render danh sách khi có thao tác chuột/chạm (xem renderRooms).
  const flushDeferredRooms = () => {
    if (pointerIsDown || !deferredRoomsRender) return;
    deferredRoomsRender = false;
    renderRooms();
  };
  document.addEventListener(
    'pointerdown',
    () => {
      pointerIsDown = true;
    },
    true
  );
  const endPointer = () => {
    pointerIsDown = false;
    // Đợi hết cú click hiện tại rồi mới render lại (pointerup xảy ra trước click).
    if (deferredRoomsRender) setTimeout(flushDeferredRooms, 0);
  };
  window.addEventListener('pointerup', endPointer, true);
  window.addEventListener('pointercancel', endPointer, true);
  window.addEventListener('blur', endPointer);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.view === 'dashboard' && state.token) refreshAll();
  });
  window.addEventListener('online', () => {
    if (state.view === 'dashboard' && state.token) refreshAll();
  });
}

function init() {
  const apiLabel = $('#login-api');
  if (apiLabel) apiLabel.textContent = API;
  updateLoginServerUI();
  bindEvents();
  const raw = readSession();
  const sess = loadSession();
  if (sess) {
    state.token = sess.token;
    state.expiresAt = Number(sess.expiresAt) || 0;
    showDashboard();
  } else if (raw) {
    showLogin({ notice: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.' });
  } else {
    showLogin();
  }
}

try {
  init();
} catch (err) {
  console.error('[admin] init', err);
  const boot = $('#boot');
  if (boot) {
    boot.hidden = false;
    boot.innerHTML =
      '<span class="boot-title">Không mở được trang quản trị</span><span class="boot-sub">Hãy tải lại trang. Nếu lỗi vẫn còn, kiểm tra console trình duyệt.</span>';
  }
}
