// API client cho trang quản trị Noel - Game.
// - API base: CHỈ từ VITE_API_BASE_URL (frontend/.env hoặc env khi build) — không hardcode host/cổng.
// - Hỗ trợ query ?api=http(s)://... chỉ để test/QA khi máy chủ ở cổng khác (không lưu lại).
// - Token admin lưu trong sessionStorage (không bao giờ lưu mật khẩu); đóng thẻ là hết phiên.

const ENV_BASE = String((import.meta.env && import.meta.env.VITE_API_BASE_URL) || '').trim();

function resolveBase() {
  let base = ENV_BASE;
  try {
    const override = new URLSearchParams(location.search).get('api');
    if (override && /^https?:\/\//i.test(override)) base = override.trim();
  } catch {
    /* ignore */
  }
  return base.replace(/\/+$/, '');
}

export const API = resolveBase();


const SESSION_KEY = 'noel_admin_session_v1';
const DEFAULT_TIMEOUT = 12000;

export class ApiError extends Error {
  constructor(message, { status = 0, code = '', data = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.data = data;
  }
  get isNetwork() {
    return this.status === 0;
  }
  get isAuth() {
    return this.status === 401;
  }
  get isNotFound() {
    return this.status === 404;
  }
  get isConflict() {
    return this.status === 409;
  }
}

/* ------------------------------ session ------------------------------ */

export function readSession() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    if (!s || typeof s.token !== 'string' || !s.token) return null;
    return s;
  } catch {
    return null;
  }
}

export function loadSession() {
  const s = readSession();
  if (!s) return null;
  if (s.expiresAt && Number(s.expiresAt) <= Date.now()) {
    clearSession();
    return null;
  }
  return s;
}

export function saveSession(token, expiresAt) {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token, expiresAt: Number(expiresAt) || 0 }));
  } catch {
    /* sessionStorage bị chặn: vẫn chạy trong phiên hiện tại nhờ state trong RAM */
  }
}

export function clearSession() {
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* ignore */
  }
}

/* ------------------------------ helpers ------------------------------ */

const STATUS_TEXT = {
  400: 'Dữ liệu gửi lên không hợp lệ. Vui lòng kiểm tra lại.',
  401: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.',
  403: 'Bạn không có quyền thực hiện thao tác này.',
  404: 'Không tìm thấy dữ liệu — phòng có thể đã bị xoá.',
  409: 'Dữ liệu bị trùng — mã phòng có thể đã tồn tại.',
  413: 'Dữ liệu gửi lên quá lớn (ảnh tối đa 1,5 MB).',
  429: 'Thao tác quá nhanh, vui lòng thử lại sau ít phút.',
  500: 'Máy chủ gặp lỗi. Vui lòng thử lại.',
  502: 'Máy chủ không phản hồi đúng. Vui lòng thử lại.',
  503: 'Máy chủ đang tạm thời không sẵn sàng. Vui lòng thử lại.',
};

function looksLikeSentence(value) {
  if (typeof value !== 'string') return false;
  const s = value.trim();
  if (!s || s.length > 160) return false;
  // Bỏ qua các mã lỗi kiểu snake_case / kebab-case / UPPER_CASE.
  if (/^[a-z0-9_-]+$/i.test(s) && !/\s/.test(s) && s.length < 40) return false;
  return true;
}

function serverMessage(data) {
  if (!data || typeof data !== 'object') return '';
  const candidates = [data.message, data.error, data.detail];
  for (const c of candidates) {
    if (looksLikeSentence(c)) return c.trim();
  }
  return '';
}

async function request(path, { method = 'GET', body, auth = true, token = null, timeout = DEFAULT_TIMEOUT, headers: extraHeaders = null } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const tok = token || (auth ? loadSession()?.token : null) || null;
  if (tok) headers.Authorization = `Bearer ${tok}`;
  if (extraHeaders) Object.assign(headers, extraHeaders);
  if (!API) {
    throw new ApiError('Chưa cấu hình backend — đặt VITE_API_BASE_URL trong frontend/.env (hoặc env khi build).', {
      status: 0,
      code: 'no_api_base',
    });
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  let res;
  try {
    res = await fetch(`${API}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
      cache: 'no-store',
      credentials: 'omit',
      mode: 'cors',
    });
  } catch (err) {
    const aborted = err && err.name === 'AbortError';
    throw new ApiError(aborted ? 'Máy chủ phản hồi quá lâu. Vui lòng thử lại.' : 'Không kết nối được máy chủ.', {
      status: 0,
      code: aborted ? 'timeout' : 'network',
    });
  } finally {
    clearTimeout(timer);
  }

  const text = await res.text().catch(() => '');
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!res.ok) {
    const fallback = STATUS_TEXT[res.status] || `Yêu cầu thất bại (mã ${res.status}).`;
    const message = serverMessage(data) || fallback;
    throw new ApiError(message, { status: res.status, code: (data && (data.error || data.code)) || '', data });
  }
  if (data === null) {
    // 2xx nhưng body không phải JSON (ví dụ trang HTML của proxy) → coi như lỗi máy chủ.
    throw new ApiError('Máy chủ trả về dữ liệu không đúng định dạng.', { status: 502, code: 'bad_response' });
  }
  return data;
}

const enc = (code) => encodeURIComponent(String(code ?? ''));

/* ------------------------------ endpoints ------------------------------ */

export const api = {
  health: () => request('/api/health', { auth: false, timeout: 6000 }),
  login: (password) => request('/api/admin/login', { method: 'POST', body: { password }, auth: false, timeout: 12000 }),
  listRooms: () => request('/api/admin/rooms', { timeout: 10000 }),
  createRoom: (payload) => request('/api/admin/rooms', { method: 'POST', body: payload }),
  updateRoom: (code, patch) => request(`/api/admin/rooms/${enc(code)}`, { method: 'PATCH', body: patch }),
  deleteRoom: (code) => request(`/api/admin/rooms/${enc(code)}`, { method: 'DELETE' }),
  kick: (code, role) => request(`/api/admin/rooms/${enc(code)}/kick`, { method: 'POST', body: { role } }),
  getPhotos: (code) => request(`/api/admin/rooms/${enc(code)}/photos`, { timeout: 10000 }),
  getQr: (code) => request(`/api/admin/rooms/${enc(code)}/qr`, { timeout: 10000 }),
  addPhotos: (code, photos) =>
    request(`/api/admin/rooms/${enc(code)}/photos`, { method: 'POST', body: { photos }, timeout: 60000 }),
  putPhoto: (code, idx, dataUrl) =>
    request(`/api/admin/rooms/${enc(code)}/photos/${Number(idx)}`, { method: 'PUT', body: { dataUrl }, timeout: 30000 }),
  deletePhoto: (code, idx) => request(`/api/admin/rooms/${enc(code)}/photos/${Number(idx)}`, { method: 'DELETE' }),
};
