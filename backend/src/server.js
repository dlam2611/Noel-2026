// Noel - Game backend: multi-room Fastify + WebSocket, server-authoritative real-time world.
// - Rooms (code 6 chars / password 4-32): max 2 players (male/female slots), inherit/resume/grace.
// - Admin API: login (RAM token 24h), rooms CRUD, kick, galaxy photos per room (default 6 slots + unlimited extra).
// - Real-time journey clock per room on server: runs even with 0 clients; persists to disk.
// - Backend is API/WebSocket JSON ONLY — no HTML/static/UI.
// Env (nạp từ backend/.env — đã gitignore; hoặc biến môi trường thật):
//      PORT (8787), HOST (0.0.0.0), ADMIN_PASSWORD ("noel-admin"), PHOTO_PASSWORD (mã hoá/giải mã ảnh),
//      NOEL_STATE_FILE (default <repo>/backend/data/state.json), NOEL_DATA_DIR,
//      NOEL_JOURNEY_MS (default 60000; test override only), NOEL_ENV_FILE (đường dẫn .env khác).
import Fastify from "fastify";
import websocket from "@fastify/websocket";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// ---- Nạp backend/.env (đã gitignore) trước khi đọc biến môi trường ----
(function loadDotEnv() {
  const envFile = process.env.NOEL_ENV_FILE ? path.resolve(process.env.NOEL_ENV_FILE) : path.resolve(__dirname, "../.env");
  try {
    if (!fs.existsSync(envFile)) return;
    for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith("#")) continue;
      const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(t);
      if (!m) continue;
      let v = m[2].trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      if (process.env[m[1]] === undefined) process.env[m[1]] = v;
    }
  } catch (e) { console.warn("[env] Không đọc được .env:", e && e.message || e); }
})();
const ROOT = path.resolve(__dirname, "../..");
const DATA_DIR = process.env.NOEL_DATA_DIR ? path.resolve(process.env.NOEL_DATA_DIR) : path.join(ROOT, "backend", "data");
const STATE_FILE = process.env.NOEL_STATE_FILE ? path.resolve(process.env.NOEL_STATE_FILE) : path.join(DATA_DIR, "state.json");
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "0.0.0.0";
const ADMIN_PASSWORD = typeof process.env.ADMIN_PASSWORD === "string" && process.env.ADMIN_PASSWORD.length > 0
  ? process.env.ADMIN_PASSWORD : "noel-admin";
// Khoá mã hoá ảnh (chỉ server dùng nội bộ; KHÔNG hỏi khi admin đăng nhập). Lấy từ PHOTO_PASSWORD trong backend/.env.
// Admin thường chỉ cần đăng nhập ADMIN_PASSWORD; server giải mã ảnh bằng PHOTO_PASSWORD khi trả API.
const PHOTO_PASSWORD = typeof process.env.PHOTO_PASSWORD === "string" && process.env.PHOTO_PASSWORD.length > 0
  ? process.env.PHOTO_PASSWORD : (ADMIN_PASSWORD || "noel-photo");
const PHOTO_PASSWORD_FROM_ENV = !!(process.env.PHOTO_PASSWORD && process.env.PHOTO_PASSWORD.length > 0);
const ADMIN_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const RESUME_GRACE_MS = 4000;
const GALAXY_PROGRESS = 0.995; // tunnel exit threshold (same as client)
const TICK_MS = 100;
const SYNC_MS = 250;
const ROLES = ["male", "female"];
const ROLE_INDEX = { male: 0, female: 1 };
const ROOM_CODE_RE = /^[A-Z0-9]{4,12}$/;
const AUTO_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I
const MAX_PHOTO_BYTES = 1.5 * 1024 * 1024;
const MAX_PHOTO_URL_LEN = 3 * 1024 * 1024;
const DEFAULT_PHOTO_COUNT = 6;
const PHOTO_DATA_URL_RE = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/;
const JOURNEY_MS = (() => {
  const n = Number(process.env.NOEL_JOURNEY_MS);
  return Number.isFinite(n) && n >= 500 ? Math.floor(n) : 60000;
})();

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------
function ramp(rawT) {
  rawT = Math.max(0, Math.min(1, rawT));
  return rawT < 0.08 ? (rawT * rawT) / (0.08 * 0.08) * 0.04 : 0.04 + ((rawT - 0.08) / 0.92) * 0.96;
}
function str(v, max) { return v == null ? "" : String(v).trim().slice(0, max); }
function numOr(v, fallback) { return (typeof v === "number" && Number.isFinite(v)) ? v : fallback; }
function normalizeCode(c) { return String(c == null ? "" : c).trim().toUpperCase(); }
function newSessionKey() {
  try { return crypto.randomUUID(); } catch (_) { return crypto.randomBytes(16).toString("hex"); }
}
function safeEqual(a, b) {
  const ha = crypto.createHash("sha256").update(String(a == null ? "" : a)).digest();
  const hb = crypto.createHash("sha256").update(String(b == null ? "" : b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// ---------------------------------------------------------------------------
// Ảnh Thiên hà: mã hoá khi lưu (AES-256-GCM), khoá dẫn xuất từ PHOTO_PASSWORD (.env).
// state.json chỉ chứa ciphertext; muốn giải ảnh phải có PHOTO_PASSWORD (admin) hoặc
// photoKey của phòng (thành viên đang ở trong phòng).
// ---------------------------------------------------------------------------
let _photoKeyCache = null, _photoKeyCacheSalt = "";
function photoSalt() {
  if (!state.photoSalt) { state.photoSalt = crypto.randomBytes(16).toString("base64"); dirty = true; }
  return state.photoSalt;
}
function photoKey() {
  const salt = photoSalt();
  if (_photoKeyCache && _photoKeyCacheSalt === salt) return _photoKeyCache;
  _photoKeyCache = crypto.scryptSync(PHOTO_PASSWORD, Buffer.from(salt, "base64"), 32, { N: 16384, r: 8, p: 1 });
  _photoKeyCacheSalt = salt;
  return _photoKeyCache;
}
function encryptPhoto(dataUrl) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", photoKey(), iv);
  const enc = Buffer.concat([c.update(String(dataUrl), "utf8"), c.final()]);
  return { v: 1, alg: "aes-256-gcm", iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: enc.toString("base64") };
}
function decryptPhoto(v) {
  if (v == null) return null;
  if (typeof v === "string") return v;
  if (typeof v !== "object" || v.v !== 1 || typeof v.data !== "string") return null;
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", photoKey(), Buffer.from(v.iv, "base64"));
    d.setAuthTag(Buffer.from(v.tag, "base64"));
    return Buffer.concat([d.update(Buffer.from(v.data, "base64")), d.final()]).toString("utf8");
  } catch (_) { return null; }
}
function parsePhotoIndex(raw) {
  const s = String(raw == null ? "" : raw);
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n < 0) return null;
  return n;
}
function sortedPhotoIndices(photosObj) {
  const set = new Set();
  for (let i = 0; i < DEFAULT_PHOTO_COUNT; i++) set.add(i);
  if (photosObj && typeof photosObj === "object") {
    for (const k of Object.keys(photosObj)) {
      const idx = parsePhotoIndex(k);
      if (idx != null) set.add(idx);
    }
  }
  return Array.from(set).sort((a, b) => a - b);
}
function nextExtraPhotoIndex(photosObj) {
  let maxIdx = DEFAULT_PHOTO_COUNT - 1;
  if (photosObj && typeof photosObj === "object") {
    for (const k of Object.keys(photosObj)) {
      const idx = parsePhotoIndex(k);
      if (idx != null && idx > maxIdx && photosObj[k] != null) maxIdx = idx;
    }
  }
  return maxIdx + 1;
}
function decryptedPhotos(room) {
  const out = {};
  for (const idx of sortedPhotoIndices(room.photos)) {
    const val = decryptPhoto(room.photos[String(idx)]);
    if (idx < DEFAULT_PHOTO_COUNT || val != null) out[String(idx)] = val;
  }
  return out;
}
function photoAccessKey(code) {
  return crypto.createHmac("sha256", PHOTO_PASSWORD).update("noel-photo-access:" + normalizeCode(code)).digest("hex");
}
function roomQrToken(room) {
  return crypto.createHmac("sha256", PHOTO_PASSWORD)
    .update("noel-room-qr:" + normalizeCode(room.code) + ":" + String(room.password || ""))
    .digest("hex")
    .slice(0, 24);
}
function encryptLegacyPhotos() {
  let n = 0;
  for (const room of Object.values(state.rooms)) {
    for (const idx of sortedPhotoIndices(room.photos)) {
      const key = String(idx);
      const v = room.photos[key];
      if (typeof v === "string" && v) { room.photos[key] = encryptPhoto(v); n++; }
      else if (v && typeof v === "object" && v.v === 1) { /* đã mã hoá */ }
      else if (idx < DEFAULT_PHOTO_COUNT) { if (v !== null) room.photos[key] = null; }
      else if (Object.prototype.hasOwnProperty.call(room.photos, key)) { delete room.photos[key]; }
    }
  }
  if (n > 0) { dirty = true; saveState(); console.log("[photos] Đã mã hoá " + n + " ảnh plaintext cũ trong state.json (AES-256-GCM)."); }
}

// ---------------------------------------------------------------------------
// Browser info parsing (handshake + optional body)
// ---------------------------------------------------------------------------
function major(v) { return String(v || "").split(".")[0] || ""; }
function parseBrowserName(ua) {
  ua = String(ua || "");
  if (!ua) return "";
  let m;
  if ((m = ua.match(/Edg(?:e|A|iOS)?\/([\d.]+)/))) return "Edge " + major(m[1]);
  if ((m = ua.match(/(?:OPR|Opera)\/([\d.]+)/))) return "Opera " + major(m[1]);
  if ((m = ua.match(/Firefox\/([\d.]+)/))) return "Firefox " + major(m[1]);
  if ((m = ua.match(/Chrome\/([\d.]+)/))) return "Chrome " + major(m[1]);
  if ((m = ua.match(/Version\/([\d.]+).*Safari\//))) return "Safari " + major(m[1]);
  if ((m = ua.match(/Safari\/([\d.]+)/))) return "Safari " + major(m[1]);
  return "";
}
function parsePlatform(ua) {
  ua = String(ua || "");
  if (/Windows NT/i.test(ua)) return "Windows";
  if (/Android/i.test(ua)) return "Android";
  if (/iPhone|iPad|iPod/i.test(ua)) return "iOS";
  if (/Mac OS X|Macintosh/i.test(ua)) return "macOS";
  if (/CrOS/i.test(ua)) return "ChromeOS";
  if (/Linux/i.test(ua)) return "Linux";
  return "";
}
function mergeBrowser(client, bodyBrowser) {
  const bb = bodyBrowser && typeof bodyBrowser === "object" ? bodyBrowser : {};
  const hs = (client && client.hs) || {};
  const ua = str(bb.ua, 400) || hs.ua || "";
  const browserName = parseBrowserName(ua) || str(bb.browserName, 60) || "Unknown";
  const platform = str(bb.platform, 60) || hs.platform || parsePlatform(ua) || "Unknown";
  const ip = hs.ip || str(bb.ip, 80) || "unknown";
  const lang = str(bb.lang, 30) || hs.lang || "unknown";
  return { ua, browserName, platform, ip, lang };
}
function preferBrowser(stored, fresh) {
  const s = stored && typeof stored === "object" ? stored : {};
  const known = (v) => v && v !== "Unknown" && v !== "unknown";
  return {
    ua: fresh.ua || s.ua || "",
    browserName: known(fresh.browserName) ? fresh.browserName : (s.browserName || fresh.browserName || "Unknown"),
    platform: known(fresh.platform) ? fresh.platform : (s.platform || fresh.platform || "Unknown"),
    ip: known(fresh.ip) ? fresh.ip : (s.ip || fresh.ip || "unknown"),
    lang: known(fresh.lang) ? fresh.lang : (s.lang || fresh.lang || "unknown")
  };
}

// ---------------------------------------------------------------------------
// State model (v2: rooms)
// ---------------------------------------------------------------------------
function defaultSlot(role, now = Date.now()) {
  return {
    role, exists: true, online: false,
    sessionKey: null, reservedUntil: 0,
    browser: { ua: "", browserName: "Unknown", platform: "Unknown", ip: "", lang: "" },
    joinedAt: now, lastSeen: now,
    x: role === "male" ? -0.9 : 0.9, y: 0, z: 4.5, rot: Math.PI,
    phase: 0, moveBlend: 0, sitBlend: 0, speedNorm: 0,
    seat: null, inGalaxy: false, galaxyAt: 0
  };
}
function defaultBike() { return { driver: null, passenger: null, driving: false, auto: false, world: 1 }; }
function defaultJourney() {
  return {
    started: false, running: false, paused: false, completed: false,
    elapsedMs: 0, startedAt: 0, durationMs: JOURNEY_MS,
    driverRole: null, completedAt: 0, galaxyAt: 0
  };
}
function defaultPhotos() {
  const out = {};
  for (let i = 0; i < DEFAULT_PHOTO_COUNT; i++) out[String(i)] = null;
  return out;
}
function createRoom(code, name, password, now) {
  return {
    code, name, password, status: "open",
    createdAt: now, updatedAt: now,
    photos: defaultPhotos(),
    players: { male: null, female: null },
    bike: defaultBike(),
    journey: defaultJourney()
  };
}
function defaultState(now = Date.now()) { return { v: 2, rooms: {}, photoSalt: null, updatedAt: now }; }

let state = defaultState();
let dirty = false;

function getRoom(code) {
  const c = normalizeCode(code);
  if (!ROOM_CODE_RE.test(c)) return null;
  return Object.prototype.hasOwnProperty.call(state.rooms, c) ? state.rooms[c] : null;
}
function markDirty(room) {
  if (room) room.updatedAt = Date.now();
  dirty = true;
}

// ---------------------------------------------------------------------------
// Persistence (atomic)
// ---------------------------------------------------------------------------
function saveState() {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    state.v = 2;
    state.updatedAt = Date.now();
    const tmp = `${STATE_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state), "utf8");
    fs.renameSync(tmp, STATE_FILE);
    dirty = false;
  } catch (e) {
    console.error("[state] save failed:", e && e.message || e);
  }
}

function normalizeSlot(raw, role, now) {
  if (!raw || typeof raw !== "object") return null;
  const base = defaultSlot(role, now);
  const slot = base;
  for (const k of ["x", "y", "z", "rot", "phase", "moveBlend", "sitBlend", "speedNorm", "galaxyAt"]) {
    if (typeof raw[k] === "number" && Number.isFinite(raw[k])) slot[k] = raw[k];
  }
  slot.role = role;
  slot.exists = true;
  slot.inGalaxy = !!raw.inGalaxy;
  slot.seat = raw.seat === "driver" || raw.seat === "passenger" ? raw.seat : null;
  slot.joinedAt = numOr(raw.joinedAt, now);
  slot.lastSeen = numOr(raw.lastSeen, now);
  const b = raw.browser && typeof raw.browser === "object" ? raw.browser : {};
  slot.browser = {
    ua: str(b.ua, 400),
    browserName: str(b.browserName, 60) || parseBrowserName(b.ua) || "Unknown",
    platform: str(b.platform, 60) || parsePlatform(b.ua) || "Unknown",
    ip: str(b.ip, 80),
    lang: str(b.lang, 30)
  };
  // Boot: no sockets exist yet. Slots that were online get a fresh grace so the same tab can
  // resume with its sessionKey after a backend restart; offline slots keep their remaining grace.
  const wasOnline = !!raw.online;
  const sk = typeof raw.sessionKey === "string" && raw.sessionKey ? raw.sessionKey.slice(0, 128) : null;
  slot.online = false;
  slot.sessionKey = sk;
  slot.reservedUntil = 0;
  if (sk) {
    if (wasOnline) {
      slot.reservedUntil = now + RESUME_GRACE_MS;
    } else {
      const ru = numOr(raw.reservedUntil, 0);
      if (ru > now) slot.reservedUntil = ru;
      else { slot.reservedUntil = 0; } // giữ sessionKey: chủ tab reload resume được; slot vẫn kế thừa được vì reservedUntil=0
    }
  }
  return slot;
}

function normalizeRoom(raw, code, now) {
  if (!raw || typeof raw !== "object") return null;
  const createdAt = numOr(raw.createdAt, now);
  const name = str(raw.name, 80) || `Phòng ${code}`;
  const password = typeof raw.password === "string" ? raw.password : "";
  const room = createRoom(code, name, password, createdAt);
  room.status = raw.status === "closed" ? "closed" : "open";
  room.updatedAt = numOr(raw.updatedAt, now);
  if (raw.photos && typeof raw.photos === "object") {
    const entries = Array.isArray(raw.photos)
      ? raw.photos.map((v, i) => [i, v])
      : Object.keys(raw.photos).map((k) => [parsePhotoIndex(k), raw.photos[k]]);
    for (const [idx, v] of entries) {
      if (idx == null) continue;
      const key = String(idx);
      if (typeof v === "string" && v) room.photos[key] = v; // plaintext cũ → mã hoá khi boot
      else if (v && typeof v === "object" && v.v === 1 && typeof v.data === "string") room.photos[key] = v;
      else if (idx < DEFAULT_PHOTO_COUNT) room.photos[key] = null;
    }
  }
  if (raw.players && typeof raw.players === "object") {
    for (const r of ROLES) room.players[r] = raw.players[r] ? normalizeSlot(raw.players[r], r, now) : null;
  }
  // bike
  if (raw.bike && typeof raw.bike === "object") {
    const b = raw.bike;
    room.bike.driver = ROLES.includes(b.driver) && room.players[b.driver] ? b.driver : null;
    room.bike.passenger = ROLES.includes(b.passenger) && room.players[b.passenger] ? b.passenger : null;
    if (room.bike.driver && room.bike.driver === room.bike.passenger) room.bike.passenger = null;
    room.bike.driving = !!b.driving;
    room.bike.auto = !!b.auto;
    room.bike.world = 1;
  }
  // journey
  if (raw.journey && typeof raw.journey === "object") {
    const rj = raw.journey;
    const j = room.journey;
    j.started = !!rj.started;
    j.running = !!rj.running;
    j.paused = !!rj.paused;
    j.completed = !!rj.completed;
    j.elapsedMs = Math.max(0, numOr(rj.elapsedMs, 0));
    j.startedAt = Math.max(0, numOr(rj.startedAt, 0));
    const dur = numOr(rj.durationMs, JOURNEY_MS);
    j.durationMs = dur > 0 ? dur : JOURNEY_MS;
    j.driverRole = ROLES.includes(rj.driverRole) && room.players[rj.driverRole] ? rj.driverRole : null;
    j.completedAt = Math.max(0, numOr(rj.completedAt, 0));
    j.galaxyAt = Math.max(0, numOr(rj.galaxyAt, 0));
    if (j.completed) { j.running = false; j.paused = false; }
    if (j.running && !j.started) j.started = true;
    if (j.running && !j.startedAt) { j.running = false; j.paused = true; }
    if (!j.running) j.startedAt = 0; // running clock only meaningful while running
  }
  // reconcile seats <-> bike
  for (const r of ROLES) {
    const s = room.players[r];
    if (!s) continue;
    let seat = null;
    if (room.bike.driver === r) seat = "driver";
    else if (room.bike.passenger === r) seat = "passenger";
    s.seat = seat;
  }
  // bike.driving mirrors journey.running
  if (room.journey.running) room.bike.driving = true;
  else { room.bike.driving = false; room.bike.auto = room.journey.paused ? false : room.bike.auto && false; }
  return room;
}

function loadState() {
  const now = Date.now();
  state = defaultState(now);
  try {
    if (!fs.existsSync(STATE_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
    if (!raw || raw.v !== 2 || !raw.rooms || typeof raw.rooms !== "object") {
      console.warn("[state] legacy/invalid state file ignored; starting with empty rooms.");
      return;
    }
    if (typeof raw.photoSalt === "string" && raw.photoSalt.length >= 8) state.photoSalt = raw.photoSalt;
    for (const key of Object.keys(raw.rooms)) {
      const code = normalizeCode(key);
      if (!ROOM_CODE_RE.test(code)) continue;
      const room = normalizeRoom(raw.rooms[key], code, now);
      if (room) state.rooms[code] = room;
    }
    console.log(`[state] loaded ${Object.keys(state.rooms).length} room(s) from ${STATE_FILE}`);
  } catch (e) {
    console.error("[state] load failed:", e && e.message || e);
    state = defaultState(now);
  }
}

// ---------------------------------------------------------------------------
// Runtime: connections & room membership (never persisted)
// ---------------------------------------------------------------------------
const clients = new Set();
const roomRuntime = new Map(); // code -> { conns:{male,female}, pending:Set, lastSync }
let clientSeq = 0;
const adminTokens = new Map(); // token -> expiresAt (RAM only; lost on restart)

function rtFor(code) {
  let r = roomRuntime.get(code);
  if (!r) {
    r = { conns: { male: null, female: null }, pending: new Set(), lastSync: 0 };
    roomRuntime.set(code, r);
  }
  return r;
}
function totalOnline() {
  let n = 0;
  for (const room of Object.values(state.rooms)) for (const r of ROLES) { const s = room.players[r]; if (s && s.online) n++; }
  return n;
}
function onlineRoles(room) {
  return {
    male: !!(room && room.players.male && room.players.male.online),
    female: !!(room && room.players.female && room.players.female.online)
  };
}
function roomClients(room) {
  const rt = roomRuntime.get(room.code);
  if (!rt) return [];
  const out = [];
  for (const r of ROLES) if (rt.conns[r]) out.push(rt.conns[r]);
  for (const c of rt.pending) out.push(c);
  return out;
}
function send(client, obj) {
  if (!client || !client.socket || client.socket.readyState !== 1) return false;
  try { client.socket.send(JSON.stringify(obj)); return true; } catch (_) { return false; }
}
function broadcast(room, obj, opts) {
  const except = opts && opts.except ? opts.except : null;
  for (const c of roomClients(room)) {
    if (c === except) continue;
    send(c, obj);
  }
}
function closeSocket(client, code, reason, delayMs = 25) {
  const s = client && client.socket;
  if (!s) return;
  const doClose = () => { try { if (s.readyState === 0 || s.readyState === 1) s.close(code, reason); } catch (_) {} };
  if (delayMs > 0) setTimeout(doClose, delayMs); else doClose();
  setTimeout(() => { try { if (s.readyState !== 3 && typeof s.terminate === "function") s.terminate(); } catch (_) {} }, 900);
}

// ---------------------------------------------------------------------------
// Public projections
// ---------------------------------------------------------------------------
function journeyElapsed(room, now) {
  const j = room.journey;
  if (!j.started) return 0;
  let e = j.elapsedMs || 0;
  if (j.running && j.startedAt > 0) e += Math.max(0, now - j.startedAt);
  return Math.min(j.durationMs || JOURNEY_MS, Math.max(0, e));
}
function journeyProgress(room, elapsed) {
  return ramp(elapsed / (room.journey.durationMs || JOURNEY_MS));
}
function progressNow(room, now) {
  const j = room.journey;
  if (!j.started) return 0;
  if (j.completed) return Math.max(GALAXY_PROGRESS, journeyProgress(room, j.elapsedMs || j.durationMs || JOURNEY_MS));
  return journeyProgress(room, journeyElapsed(room, now));
}
function journeyPublic(room, now) {
  const j = room.journey;
  return {
    started: !!j.started, running: !!j.running, paused: !!j.paused, completed: !!j.completed,
    // elapsedMs = base elapsed BEFORE startedAt (client adds now - startedAt when running)
    elapsedMs: j.elapsedMs || 0,
    elapsed: journeyElapsed(room, now),
    startedAt: j.startedAt || 0,
    durationMs: j.durationMs || JOURNEY_MS,
    driverRole: j.driverRole || null,
    completedAt: j.completedAt || 0,
    galaxyAt: j.galaxyAt || 0,
    progress: progressNow(room, now)
  };
}
function bikePublic(room) {
  return {
    driver: room.bike.driver || null, passenger: room.bike.passenger || null,
    driving: !!room.bike.driving, auto: !!room.bike.auto, world: 1
  };
}
function slotPublic(slot) {
  if (!slot) return null;
  return {
    x: slot.x, y: slot.y, z: slot.z, rot: slot.rot,
    phase: slot.phase, moveBlend: slot.moveBlend, sitBlend: slot.sitBlend, speedNorm: slot.speedNorm,
    seat: slot.seat || null, inGalaxy: !!slot.inGalaxy, galaxyAt: slot.galaxyAt || 0,
    online: !!slot.online // online flag (slot still included offline -> FE ghost/inherit/resume)
  };
}
function snapshot(room, now = Date.now()) {
  return {
    serverNow: now,
    roles: onlineRoles(room),
    bike: bikePublic(room),
    journey: journeyPublic(room, now),
    players: { male: slotPublic(room.players.male), female: slotPublic(room.players.female) },
    inGalaxy: {
      male: !!(room.players.male && room.players.male.inGalaxy),
      female: !!(room.players.female && room.players.female.inGalaxy)
    },
    room: { code: room.code, name: room.name, photoKey: photoAccessKey(room.code) }
  };
}
// Broadcast message: snapshot fields flattened at top-level (old client compat) AND nested `.snapshot`.
function snapMsg(type, room, now, extra) {
  const snap = snapshot(room, now);
  return Object.assign({ type }, snap, { snapshot: snap }, extra || {});
}
function roomSummary(room, now) {
  const j = room.journey;
  const players = [];
  for (const r of ROLES) {
    const s = room.players[r];
    if (!s) continue;
    const reserved = !s.online && s.sessionKey != null && now < (s.reservedUntil || 0);
    players.push({
      role: r,
      online: !!s.online,
      reserved,
      browser: {
        browserName: (s.browser && s.browser.browserName) || "Unknown",
        platform: (s.browser && s.browser.platform) || "Unknown",
        ip: (s.browser && s.browser.ip) || "",
        ua: (s.browser && s.browser.ua) || "",
        lang: (s.browser && s.browser.lang) || ""
      },
      seat: s.seat || null,
      inGalaxy: !!s.inGalaxy,
      joinedAt: s.joinedAt || 0,
      lastSeen: s.lastSeen || 0
    });
  }
  return {
    code: room.code, name: room.name, status: room.status,
    createdAt: room.createdAt || 0, updatedAt: room.updatedAt || 0,
    password: room.password,
    qrToken: roomQrToken(room),
    onlineCount: players.filter((p) => p.online).length,
    playerCount: players.length,
    journey: {
      started: !!j.started, running: !!j.running, paused: !!j.paused, completed: !!j.completed,
      elapsed: journeyElapsed(room, now), progress: progressNow(room, now)
    },
    players
  };
}

// ---------------------------------------------------------------------------
// Membership / slots / grace
// ---------------------------------------------------------------------------
function releaseMembership(client, now, opts = {}) {
  const code = client.roomCode;
  const role = client.role;
  client.roomCode = null;
  client.role = null;
  if (!code) return;
  const room = getRoom(code);
  const rt = roomRuntime.get(code);
  if (rt) {
    rt.pending.delete(client);
    if (role && rt.conns[role] === client) rt.conns[role] = null;
  }
  if (!room || !role) return;
  const slot = room.players[role];
  if (!slot) return;
  // Tab closed / user left: slot goes offline but keeps state + sessionKey for grace (reload resume).
  slot.online = false;
  slot.reservedUntil = now + RESUME_GRACE_MS;
  slot.lastSeen = now;
  markDirty(room);
  if (opts.save !== false) saveState();
  broadcast(room, snapMsg("peer_left", room, now, { role, online: onlineRoles(room) }));
}

function detach(client) {
  if (!client || client._detached) return;
  client._detached = true;
  clients.delete(client);
  try { releaseMembership(client, Date.now(), { save: true }); } catch (e) {
    console.error("[ws] detach error:", e && e.message || e);
  }
}

function bindClientToSlot(client, room, rt, role, slot, now, meta) {
  // Takeover: close any previous socket bound to this role (do not touch slot state).
  const old = rt.conns[role];
  if (old && old !== client) {
    old.roomCode = null;
    old.role = null;
    rt.conns[role] = null;
    closeSocket(old, 4002, "Replaced", 0);
  }
  rt.pending.delete(client);
  client.roomCode = room.code;
  client.role = role;
  rt.conns[role] = client;
  slot.online = true;
  slot.sessionKey = client.sessionKey;
  slot.reservedUntil = 0;
  slot.lastSeen = now;
  slot.browser = Object.assign({}, client.browser);
  markDirty(room);
  saveState();
  const snap = snapshot(room, now);
  send(client, {
    type: "room_joined",
    code: room.code, name: room.name, role,
    inherited: !!meta.inherited, resumed: !!meta.resumed, created: !!meta.created,
    snapshot: snap,
    sessionKey: client.sessionKey
  });
  const info = {
    role, inherited: !!meta.inherited, resumed: !!meta.resumed, created: !!meta.created,
    online: onlineRoles(room)
  };
  broadcast(room, snapMsg("player_joined", room, now, info), { except: client });
  broadcast(room, snapMsg("peer_ready", room, now, { role, peerRole: role, online: onlineRoles(room) }), { except: client });
  return snap;
}

function expireReservations(room, now) {
  let changed = false;
  for (const r of ROLES) {
    const s = room.players[r];
    // Hết grace: slot trở thành "kế thừa được" (reservedUntil=0) nhưng GIỮ sessionKey để chủ tab
    // reload/khôi phục phiên (loader có thể lâu hơn grace) vẫn resume được nếu chưa ai kế thừa.
    if (s && !s.online && s.reservedUntil && now >= s.reservedUntil) {
      s.reservedUntil = 0;
      markDirty(room);
      changed = true;
    }
  }
  if (changed) saveState();
}

// ---------------------------------------------------------------------------
// Journey / bike / galaxy / reset
// ---------------------------------------------------------------------------
function pauseJourney(room, now) {
  const j = room.journey;
  if (!j.running) return false;
  j.elapsedMs = journeyElapsed(room, now);
  j.running = false;
  j.paused = true;
  j.startedAt = 0;
  room.bike.driving = false;
  room.bike.auto = false;
  markDirty(room);
  return true;
}

function completeJourney(room, now, elapsed) {
  const j = room.journey;
  j.running = false;
  j.paused = false;
  j.completed = true;
  j.elapsedMs = Math.min(j.durationMs || JOURNEY_MS, Math.max(0, elapsed));
  j.completedAt = now;
  j.galaxyAt = now;
  room.bike.driving = false;
  room.bike.auto = false;
  for (const seat of ["driver", "passenger"]) {
    const r = room.bike[seat];
    if (r && ROLES.includes(r) && room.players[r]) {
      room.players[r].inGalaxy = true;
      room.players[r].galaxyAt = now;
    }
  }
  markDirty(room);
}

function resetRoomSession(room, now) {
  for (const r of ROLES) {
    const s = room.players[r];
    if (!s) continue;
    const base = defaultSlot(r, now);
    s.x = base.x; s.y = base.y; s.z = base.z; s.rot = base.rot;
    s.phase = 0; s.moveBlend = 0; s.sitBlend = 0; s.speedNorm = 0;
    s.seat = null; s.inGalaxy = false; s.galaxyAt = 0;
    // keep: online, sessionKey, reservedUntil, browser, joinedAt, lastSeen, role
    s.lastSeen = now;
  }
  room.bike = defaultBike();
  room.journey = defaultJourney();
  markDirty(room);
  saveState();
  broadcast(room, snapMsg("session_reset", room, now));
}

function handleBikeSit(client, room, role, msg, now) {
  const slot = room.players[role];
  const b = room.bike;
  if (msg.seat === "none") {
    // getting off the bike while it is moving stops (pauses) the journey
    if (room.journey.running && (b.driver === role || b.passenger === role)) pauseJourney(room, now);
    if (b.driver === role) { b.driver = null; b.driving = false; b.auto = false; }
    if (b.passenger === role) b.passenger = null;
    slot.seat = null;
    markDirty(room); saveState();
    broadcast(room, snapMsg("state_sync", room, now));
    return;
  }
  if (msg.seat === "driver" || msg.seat === "passenger") {
    const seat = msg.seat;
    const other = seat === "driver" ? "passenger" : "driver";
    if (b[seat] && b[seat] !== role) { send(client, snapMsg("state_sync", room, now)); return; }
    if (b[other] === role) b[other] = null; // switching seats: vacate the opposite seat
    b[seat] = role;
    slot.seat = seat;
    if (seat === "driver") slot.inGalaxy = false; // old behaviour: taking the wheel is a world action
    // fix stale seats of any slot whose bike seat no longer points at it
    for (const r of ROLES) {
      const s = room.players[r];
      if (s && s.seat && b[s.seat] !== r) s.seat = null;
    }
    markDirty(room); saveState();
    broadcast(room, snapMsg("state_sync", room, now));
    return;
  }
}

function handleAutoDrive(client, room, role, msg, now) {
  if (msg.driving === false) {
    if (pauseJourney(room, now)) { saveState(); broadcast(room, snapMsg("journey_sync", room, now)); }
    return;
  }
  if (room.bike.driver !== role) { send(client, snapMsg("state_sync", room, now)); return; }
  const j = room.journey;
  if (j.completed) { send(client, snapMsg("state_sync", room, now)); return; }
  if (!j.started) {
    j.started = true; j.running = true; j.paused = false; j.completed = false;
    j.elapsedMs = 0; j.startedAt = now; j.driverRole = role; j.completedAt = 0; j.galaxyAt = 0;
  } else if (j.paused) {
    j.paused = false; j.running = true; j.startedAt = now;
    if (!j.driverRole) j.driverRole = role;
  } else if (!j.running) {
    j.running = true; j.startedAt = now;
  }
  room.bike.driving = true;
  room.bike.auto = true;
  room.bike.driver = role;
  room.players[role].seat = "driver";
  markDirty(room);
  saveState();
  rtFor(room.code).lastSync = now;
  broadcast(room, snapMsg("journey_sync", room, now, { backlog: 0 }));
}

// ---------------------------------------------------------------------------
// Room entry / resume / role choose / leave (client -> server)
// ---------------------------------------------------------------------------
function handleRoomEnter(client, msg, now) {
  // Leaving a previous room (if any) first.
  if (client.roomCode || client.role) releaseMembership(client, now);
  const room = getRoom(msg.code);
  if (!room) {
    send(client, { type: "room_error", reason: "not_found", message: "Không tìm thấy phòng. Kiểm tra lại mã phòng." });
    return;
  }
  if (room.status === "closed") {
    send(client, { type: "room_error", reason: "room_closed", message: "Phòng đã đóng. Vui lòng chọn phòng khác." });
    return;
  }
  const pw = typeof msg.password === "string" ? msg.password : (typeof msg.password === "number" ? String(msg.password) : "");
  const qrTok = typeof msg.qrToken === "string" ? msg.qrToken.trim() : "";
  const qrOk = !!(qrTok && safeEqual(qrTok, roomQrToken(room)));
  if (!qrOk && pw !== room.password) {
    send(client, {
      type: "room_error",
      reason: qrTok ? "invalid_qr" : "wrong_password",
      message: qrTok ? "Mã QR không hợp lệ hoặc đã thay đổi. Vui lòng xin lại mã QR mới." : "Mật khẩu phòng không đúng."
    });
    return;
  }
  // sessionKey: body -> handshake query -> generated
  let sk = typeof msg.sessionKey === "string" ? msg.sessionKey.trim() : "";
  if (!sk) sk = client.sessionKey || "";
  if (!sk) sk = newSessionKey();
  sk = sk.slice(0, 128);
  client.sessionKey = sk;
  client.browser = mergeBrowser(client, msg.browser);
  const rt = rtFor(room.code);

  // 2) sessionKey matches a slot (online takeover or offline in grace) -> resume it
  const existingRole = ROLES.find((r) => room.players[r] && room.players[r].sessionKey === sk);
  if (existingRole) {
    bindClientToSlot(client, room, rt, existingRole, room.players[existingRole], now, { resumed: true });
    return;
  }
  // 3) inheritable slot: offline and (no sessionKey | grace expired). Prefer longest-offline.
  const inheritable = ROLES
    .filter((r) => {
      const s = room.players[r];
      return s && !s.online && (s.sessionKey == null || now >= (s.reservedUntil || 0));
    })
    .sort((a, b) => (room.players[a].lastSeen || 0) - (room.players[b].lastSeen || 0) || ROLE_INDEX[a] - ROLE_INDEX[b]);
  if (inheritable.length > 0) {
    const role = inheritable[0];
    bindClientToSlot(client, room, rt, role, room.players[role], now, { inherited: true });
    return;
  }
  // 4) free role = character that never had a slot -> role select screen
  const free = ROLES.filter((r) => room.players[r] == null);
  if (free.length > 0) {
    client.roomCode = room.code;
    client.role = null;
    rt.pending.add(client);
    send(client, { type: "role_select", code: room.code, name: room.name, available: free, sessionKey: sk });
    return;
  }
  // 5) both slots online / reserved -> full
  send(client, { type: "room_error", reason: "room_full", message: "Phòng đã đủ 2 người chơi. Vui lòng quay lại sau." });
}

function handleRoomResume(client, msg, now) {
  if (client.roomCode || client.role) releaseMembership(client, now);
  const room = getRoom(msg.code);
  if (!room) {
    send(client, { type: "room_error", reason: "session_expired", message: "Phiên chơi không còn hiệu lực. Vui lòng nhập lại mã phòng." });
    return;
  }
  if (room.status === "closed") {
    send(client, { type: "room_error", reason: "room_closed", message: "Phòng đã đóng. Vui lòng chọn phòng khác." });
    return;
  }
  let sk = typeof msg.sessionKey === "string" ? msg.sessionKey.trim() : "";
  if (!sk) sk = client.sessionKey || "";
  if (!sk) {
    send(client, { type: "room_error", reason: "session_expired", message: "Phiên chơi không còn hiệu lực. Vui lòng nhập lại mã phòng." });
    return;
  }
  sk = sk.slice(0, 128);
  const role = ROLES.find((r) => room.players[r] && room.players[r].sessionKey === sk);
  if (!role) {
    send(client, { type: "room_error", reason: "session_expired", message: "Phiên chơi không còn hiệu lực. Vui lòng nhập lại mã phòng." });
    return;
  }
  client.sessionKey = sk;
  const slot = room.players[role];
  // Keep stored browser info when handshake does not provide a better one (e.g. lang from body).
  client.browser = preferBrowser(slot.browser, mergeBrowser(client, msg.browser));
  const rt = rtFor(room.code);
  bindClientToSlot(client, room, rt, role, slot, now, { resumed: true });
}

function handleRoleChoose(client, msg, now) {
  const room = getRoom(client.roomCode);
  if (!room) {
    send(client, { type: "room_error", reason: "not_found", message: "Không tìm thấy phòng. Vui lòng nhập lại mã phòng." });
    return;
  }
  if (room.status === "closed") {
    send(client, { type: "room_error", reason: "room_closed", message: "Phòng đã đóng. Vui lòng chọn phòng khác." });
    return;
  }
  const rt = rtFor(room.code);
  if (client.role) {
    // already bound to a character in this room
    send(client, snapMsg("state_sync", room, now));
    return;
  }
  const role = msg.role;
  const freeNow = () => ROLES.filter((r) => room.players[r] == null);
  const sendSelect = () => {
    const free = freeNow();
    if (free.length > 0) send(client, { type: "role_select", code: room.code, name: room.name, available: free, sessionKey: client.sessionKey });
    return free;
  };
  if (!ROLES.includes(role)) {
    send(client, { type: "room_error", reason: "role_taken", message: "Nhân vật không hợp lệ." });
    sendSelect();
    return;
  }
  if (!rt.pending.has(client)) {
    // Must have an active role_select session for this room.
    send(client, { type: "room_error", reason: "session_expired", message: "Phiên chọn nhân vật không còn hiệu lực." });
    return;
  }
  let slot = room.players[role];
  let inherited = false;
  let created = false;
  if (slot) {
    const inheritable = !slot.online && (slot.sessionKey == null || now >= (slot.reservedUntil || 0));
    if (!inheritable) {
      send(client, { type: "room_error", reason: "role_taken", message: "Nhân vật này đã có người chơi. Vui lòng chọn nhân vật khác." });
      const free = sendSelect();
      if (free.length === 0) send(client, { type: "room_error", reason: "room_full", message: "Phòng đã đủ 2 người chơi. Vui lòng quay lại sau." });
      return;
    }
    inherited = true;
  } else {
    slot = defaultSlot(role, now);
    slot.joinedAt = now;
    slot.lastSeen = now;
    room.players[role] = slot;
    created = true;
  }
  if (!client.sessionKey) client.sessionKey = newSessionKey();
  if (!client.browser) client.browser = mergeBrowser(client, null);
  bindClientToSlot(client, room, rt, role, slot, now, { inherited, created });
}

// ---------------------------------------------------------------------------
// Admin: kick / close / delete / reset
// ---------------------------------------------------------------------------
function kickRole(room, role, reason, now) {
  const slot = room.players[role];
  if (!slot) return false;
  const rt = roomRuntime.get(room.code);
  let wasOnline = false;
  const conn = rt && rt.conns[role] ? rt.conns[role] : null;
  if (conn) {
    rt.conns[role] = null;
    conn.roomCode = null;
    conn.role = null;
    wasOnline = true;
    send(conn, { type: "kicked", reason, code: room.code, role });
    closeSocket(conn, 4004, "Kicked");
  }
  if (slot.online) wasOnline = true;
  // Slot becomes offline and immediately inheritable; character state is kept for the next player.
  slot.online = false;
  slot.sessionKey = null;
  slot.reservedUntil = 0;
  slot.lastSeen = now;
  markDirty(room);
  saveState();
  if (wasOnline) {
    broadcast(room, snapMsg("peer_left", room, now, { role, online: onlineRoles(room) }));
  }
  return true;
}

function closeRoomClients(room, now, reason = "room_closed") {
  const rt = roomRuntime.get(room.code);
  const targets = [];
  if (rt) {
    for (const r of ROLES) {
      if (rt.conns[r]) { targets.push(rt.conns[r]); rt.conns[r] = null; }
    }
    for (const c of rt.pending) targets.push(c);
    rt.pending.clear();
  }
  for (const r of ROLES) {
    const s = room.players[r];
    if (!s) continue;
    s.online = false;
    s.sessionKey = null;
    s.reservedUntil = 0;
    s.lastSeen = now;
  }
  for (const c of targets) {
    c.roomCode = null;
    c.role = null;
    send(c, { type: "room_closed", code: room.code, name: room.name, reason });
    closeSocket(c, 4003, "Room closed");
  }
  markDirty(room);
  saveState();
}

function deleteRoom(room, now) {
  closeRoomClients(room, now, "room_closed");
  delete state.rooms[room.code];
  roomRuntime.delete(room.code);
  dirty = true;
  saveState();
}

// ---------------------------------------------------------------------------
// WebSocket message dispatch
// ---------------------------------------------------------------------------
function handleBinary(client, data) {
  if (!client.roomCode || !client.role) return;
  const room = getRoom(client.roomCode);
  if (!room) return;
  const slot = room.players[client.role];
  if (!slot || !slot.online) return;
  let buf;
  if (Buffer.isBuffer(data)) buf = Buffer.from(data); // copy
  else if (data instanceof ArrayBuffer) buf = Buffer.from(new Uint8Array(data).slice(0));
  else if (ArrayBuffer.isView(data)) buf = Buffer.from(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  else if (Array.isArray(data)) {
    const parts = data.filter((d) => Buffer.isBuffer(d) || d instanceof Uint8Array);
    if (!parts.length) return;
    buf = Buffer.concat(parts.map((d) => Buffer.from(d)));
  } else return;
  if (buf.length !== 32) return;
  const f = new Float32Array(8);
  for (let i = 0; i < 8; i++) f[i] = buf.readFloatLE(i * 4);
  for (let i = 0; i < 8; i++) if (!Number.isFinite(f[i])) return;
  slot.x = f[0]; slot.y = f[1]; slot.z = f[2]; slot.rot = f[3];
  slot.phase = f[4]; slot.moveBlend = f[5]; slot.sitBlend = f[6]; slot.speedNorm = f[7];
  slot.lastSeen = Date.now();
  markDirty(room);
  // relay raw 32B pose to the other player in the same room only
  const rt = roomRuntime.get(room.code);
  if (rt) {
    for (const r of ROLES) {
      if (r === client.role) continue;
      const o = rt.conns[r];
      if (o && o.socket && o.socket.readyState === 1) {
        try { o.socket.send(Buffer.from(buf)); } catch (_) {}
      }
    }
  }
}

function handlePoseJson(room, role, msg) {
  const slot = room.players[role];
  const keys = ["x", "y", "z", "rot", "phase", "moveBlend", "sitBlend", "speedNorm"];
  let changed = false;
  for (const k of keys) {
    if (typeof msg[k] === "number" && Number.isFinite(msg[k])) { slot[k] = msg[k]; changed = true; }
  }
  if (changed) { slot.lastSeen = Date.now(); markDirty(room); }
}

function handleMessage(client, msg) {
  const now = Date.now();
  client.lastSeen = now;
  const type = msg.type;
  if (type === "ping") { send(client, { type: "pong", t: msg.t, serverNow: now }); return; }
  if (type === "room_enter") { handleRoomEnter(client, msg, now); return; }
  if (type === "room_resume") { handleRoomResume(client, msg, now); return; }
  if (type === "room_leave") { if (client.roomCode || client.role) releaseMembership(client, now); return; }
  if (type === "role_choose" || type === "select_role") { handleRoleChoose(client, msg, now); return; }
  if (type === "hello") {
    const room = client.roomCode ? getRoom(client.roomCode) : null;
    if (room) send(client, snapMsg("state_sync", room, now));
    return;
  }

  // Everything below is room-scoped gameplay.
  const room = client.roomCode ? getRoom(client.roomCode) : null;
  if (!room) return;
  const role = client.role;
  const roleSlot = role ? room.players[role] : null;
  if (!role || !roleSlot || !roleSlot.online) return;
  roleSlot.lastSeen = now;

  switch (type) {
    case "pose":
      handlePoseJson(room, role, msg);
      return;
    case "bike_sit":
      handleBikeSit(client, room, role, msg, now);
      return;
    case "bike_autodrive":
      handleAutoDrive(client, room, role, msg, now);
      return;
    case "journey_pause": {
      if (room.bike.driver !== role && room.journey.driverRole !== role) return;
      if (pauseJourney(room, now)) { saveState(); broadcast(room, snapMsg("journey_sync", room, now)); }
      return;
    }
    case "journey_resume": {
      if (room.bike.driver !== role) return;
      handleAutoDrive(client, room, role, { driving: true }, now);
      return;
    }
    case "enter_galaxy": {
      const slot = room.players[role];
      if (!slot.inGalaxy) {
        slot.inGalaxy = true;
        slot.galaxyAt = now;
        markDirty(room);
        saveState();
        broadcast(room, snapMsg("state_sync", room, now));
      }
      return;
    }
    case "session_reset":
      resetRoomSession(room, now);
      return;
    default:
      return;
  }
}

function attachConnection(socket, req) {
  const q = (req && req.query) || {};
  const header = (name) => {
    const v = req && req.headers ? req.headers[name] : undefined;
    return Array.isArray(v) ? String(v[0] || "") : (v == null ? "" : String(v));
  };
  const hs = {
    ua: header("user-agent").slice(0, 400),
    platform: header("sec-ch-ua-platform").replace(/"/g, "").slice(0, 60),
    ip: String((req && req.ip) || (req && req.socket && req.socket.remoteAddress) || "").replace(/^::ffff:/, "").slice(0, 80),
    lang: header("accept-language").split(",")[0].trim().slice(0, 30)
  };
  const client = {
    id: ++clientSeq,
    socket,
    sessionKey: typeof q.sessionKey === "string" ? q.sessionKey.trim().slice(0, 128) : "",
    hs,
    browser: { ua: "", browserName: "Unknown", platform: "Unknown", ip: "", lang: "" },
    roomCode: null,
    role: null,
    connectedAt: Date.now(),
    lastSeen: Date.now(),
    _detached: false
  };
  client.browser = mergeBrowser(client, null);
  clients.add(client);

  socket.on("message", (data, isBinary) => {
    try {
      const now = Date.now();
      client.lastSeen = now;
      if (isBinary) { handleBinary(client, data); return; }
      let msg;
      try { msg = JSON.parse(String(data)); } catch (_) { return; }
      if (!msg || typeof msg !== "object" || Array.isArray(msg)) return;
      handleMessage(client, msg);
    } catch (e) {
      console.error("[ws] message error:", e && e.message || e);
    }
  });
  const onGone = () => { try { detach(client); } catch (e) { console.error("[ws] detach error:", e && e.message || e); } };
  socket.on("close", onGone);
  socket.on("error", onGone);
}

// ===========================================================================
// Server tick (runs for every room, even with 0 clients)
// ===========================================================================
let lastSave = 0;
let tickTimer = null;
function tick() {
  const now = Date.now();
  try {
    for (const room of Object.values(state.rooms)) {
      expireReservations(room, now);
      const rt = rtFor(room.code);
      const j = room.journey;
      if (j.started && j.running) {
        const elapsed = journeyElapsed(room, now);
        const p = journeyProgress(room, elapsed);
        if (p >= GALAXY_PROGRESS || elapsed >= (j.durationMs || JOURNEY_MS)) {
          completeJourney(room, now, elapsed);
          saveState();
          rt.lastSync = now;
          broadcast(room, snapMsg("journey_sync", room, now, { backlog: 0 }));
        } else if (now - rt.lastSync >= SYNC_MS) {
          rt.lastSync = now;
          broadcast(room, snapMsg("journey_sync", room, now, { backlog: 0 }));
        }
      }
    }
    if (dirty && now - lastSave >= 1000) { lastSave = now; saveState(); }
  } catch (e) {
    console.error("[tick] error:", e && e.message || e);
  }
}

// ===========================================================================
// HTTP / WS server
// ===========================================================================
loadState();
encryptLegacyPhotos();
const app = Fastify({ logger: false, bodyLimit: 32 * 1024 * 1024 });

await app.register(websocket);

// --- CORS for /api/* (manual, no extra dependency) --------------------------
function applyCors(reply) {
  reply.header("Access-Control-Allow-Origin", "*");
  reply.header("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
  reply.header("Access-Control-Allow-Headers", "Authorization,Content-Type,X-Photo-Key");
  reply.header("Access-Control-Max-Age", "600");
  reply.header("Vary", "Origin");
}
app.addHook("onRequest", async (req, reply) => {
  const url = (req.raw && req.raw.url) || req.url || "";
  const pathname = url.split("?")[0];
  if (pathname === "/api" || pathname.startsWith("/api/")) applyCors(reply);
});
app.options("/api/*", async (req, reply) => { reply.code(204).send(); return reply; });
app.options("/api", async (req, reply) => { reply.code(204).send(); return reply; });

app.setNotFoundHandler((req, reply) => {
  const pathname = String((req.raw && req.raw.url) || req.url || "").split("?")[0];
  if (pathname === "/api" || pathname.startsWith("/api/")) applyCors(reply);
  reply.code(404).send({ error: "not_found", message: `Route ${req.method} ${pathname} not found` });
});
app.setErrorHandler((err, req, reply) => {
  const status = Number(err && err.statusCode) || 500;
  if (status >= 500) console.error("[http] error:", err && (err.stack || err.message) || err);
  if (reply.sent) return;
  const error = status === 400 ? "bad_request"
    : status === 401 ? "unauthorized"
    : status === 413 ? "payload_too_large"
    : status === 415 ? "unsupported_media_type"
    : status === 404 ? "not_found"
    : "server_error";
  reply.code(status).send({ error, message: (err && err.message) || "Request failed" });
});

// --- Admin auth (RAM tokens, 24h) -------------------------------------------
async function requireAdmin(req, reply) {
  const h = (req.headers && req.headers.authorization) || "";
  const m = /^Bearer\s+(.+)$/i.exec(String(h));
  const token = m ? m[1].trim() : "";
  const exp = token ? adminTokens.get(token) : 0;
  if (!token || !exp || exp <= Date.now()) {
    if (token) adminTokens.delete(token);
    return reply.code(401).send({ error: "unauthorized", message: "Phiên đăng nhập admin không hợp lệ hoặc đã hết hạn." });
  }
  return;
}

app.post("/api/admin/login", async (req, reply) => {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const pw = typeof body.password === "string" ? body.password : "";
  if (!safeEqual(pw, ADMIN_PASSWORD)) {
    return reply.code(401).send({ error: "unauthorized", message: "Mật khẩu admin không đúng." });
  }
  const now = Date.now();
  for (const [t, e] of adminTokens) if (e <= now) adminTokens.delete(t);
  const token = crypto.randomBytes(16).toString("hex"); // 32 hex chars
  const expiresAt = now + ADMIN_TOKEN_TTL_MS;
  adminTokens.set(token, expiresAt);
  return { ok: true, token, expiresAt };
});

// --- WS endpoint -------------------------------------------------------------
app.get("/ws", { websocket: true }, (socket, req) => {
  try { attachConnection(socket, req); } catch (e) {
    console.error("[ws] attach failed:", e && e.message || e);
    try { socket.close(1011, "Server error"); } catch (_) {}
  }
});

// --- Public API ----------------------------------------------------------------
app.get("/api/health", async () => ({
  ok: true,
  service: "noel-game-backend",
  now: Date.now(),
  rooms: Object.keys(state.rooms).length,
  online: totalOnline()
}));

function requireRoomPhotoKey(req, reply, room) {
  const key = typeof req.headers["x-photo-key"] === "string" ? req.headers["x-photo-key"] : "";
  if (!key || !safeEqual(key, photoAccessKey(room.code))) {
    reply.code(403).send({ error: "photo_locked", message: "Ảnh của phòng chỉ mở cho thành viên trong phòng." });
    return false;
  }
  return true;
}

app.get("/api/rooms/:code/photos", async (req, reply) => {
  const room = getRoom(req.params.code);
  if (!room) return reply.code(404).send({ error: "not_found", message: "Không tìm thấy phòng." });
  if (!requireRoomPhotoKey(req, reply, room)) return;
  return { code: room.code, photos: decryptedPhotos(room) };
});

app.post("/api/rooms/:code/photos", async (req, reply) => {
  const room = getRoom(req.params.code);
  if (!room) return reply.code(404).send({ error: "not_found", message: "Không tìm thấy phòng." });
  if (!requireRoomPhotoKey(req, reply, room)) return;
  const res = appendPhotosToRoom(room, req.body);
  if (!res.ok) return reply.code(400).send({ error: res.error, message: res.message });
  markDirty(room);
  saveState();
  const photos = decryptedPhotos(room);
  broadcast(room, { type: "photos_updated", code: room.code, photos });
  return reply.code(201).send({ ok: true, added: res.added, photos });
});

// --- Debug (kept from old backend, now multi-room; no secrets) ----------------
app.get("/api/state", async () => {
  const now = Date.now();
  const rooms = Object.values(state.rooms).map((room) => ({
    code: room.code,
    name: room.name,
    status: room.status,
    createdAt: room.createdAt,
    updatedAt: room.updatedAt,
    online: onlineRoles(room),
    bike: bikePublic(room),
    journey: journeyPublic(room, now),
    players: { male: slotPublic(room.players.male), female: slotPublic(room.players.female) },
    inGalaxy: {
      male: !!(room.players.male && room.players.male.inGalaxy),
      female: !!(room.players.female && room.players.female.inGalaxy)
    }
  }));
  return {
    v: 2,
    now,
    rooms,
    totals: {
      rooms: rooms.length,
      online: totalOnline(),
      players: Object.values(state.rooms).reduce((n, r) => n + ROLES.filter((x) => r.players[x]).length, 0)
    }
  };
});

app.post("/api/reset", async () => {
  const now = Date.now();
  for (const room of Object.values(state.rooms)) closeRoomClients(room, now, "room_closed");
  state.rooms = {};
  roomRuntime.clear();
  dirty = true;
  saveState();
  return { ok: true, rooms: 0 };
});

// --- Admin API: rooms ----------------------------------------------------------
function listRooms(now) {
  return Object.values(state.rooms)
    .map((room) => roomSummary(room, now))
    .sort((a, b) => (a.createdAt - b.createdAt) || a.code.localeCompare(b.code));
}

app.get("/api/admin/rooms", { preHandler: requireAdmin }, async () => {
  const now = Date.now();
  return { now, rooms: listRooms(now) };
});

function generateRoomCode() {
  for (let attempt = 0; attempt < 1000; attempt++) {
    let code = "";
    for (let i = 0; i < 6; i++) code += AUTO_CODE_ALPHABET[crypto.randomInt(AUTO_CODE_ALPHABET.length)];
    if (!Object.prototype.hasOwnProperty.call(state.rooms, code)) return code;
  }
  // extremely unlikely fallback
  let code;
  do { code = crypto.randomBytes(4).toString("hex").toUpperCase().slice(0, 6); } while (Object.prototype.hasOwnProperty.call(state.rooms, code));
  return code;
}

function parsePassword(v) {
  const pw = typeof v === "string" ? v : (typeof v === "number" ? String(v) : null);
  if (pw == null) return null;
  if (pw.length < 4 || pw.length > 32) return null;
  return pw;
}

app.post("/api/admin/rooms", { preHandler: requireAdmin }, async (req, reply) => {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const password = parsePassword(body.password);
  if (password == null) {
    return reply.code(400).send({ error: "invalid_password", message: "Mật khẩu phòng bắt buộc, từ 4 đến 32 ký tự." });
  }
  const now = Date.now();
  let code;
  if (body.code != null && String(body.code).trim() !== "") {
    code = normalizeCode(body.code);
    if (!ROOM_CODE_RE.test(code)) {
      return reply.code(400).send({ error: "invalid_code", message: "Mã phòng phải gồm 4–12 ký tự A-Z hoặc 0-9." });
    }
    if (Object.prototype.hasOwnProperty.call(state.rooms, code)) {
      return reply.code(409).send({ error: "code_exists", message: "Mã phòng đã tồn tại. Vui lòng chọn mã khác." });
    }
  } else {
    code = generateRoomCode();
  }
  let name;
  if (typeof body.name === "string" && body.name.trim() !== "") name = body.name.trim().slice(0, 80);
  else name = `Phòng ${code}`;
  const room = createRoom(code, name, password, now);
  if (body.photos !== undefined) {
    const res = applyInitialRoomPhotos(room, body.photos);
    if (!res.ok) return reply.code(400).send({ error: res.error, message: res.message });
  }
  state.rooms[code] = room;
  markDirty(room);
  saveState();
  return reply.code(201).send({ room: roomSummary(room, Date.now()) });
});

app.get("/api/admin/rooms/:code", { preHandler: requireAdmin }, async (req, reply) => {
  const room = getRoom(req.params.code);
  if (!room) return reply.code(404).send({ error: "not_found", message: "Không tìm thấy phòng." });
  return { room: roomSummary(room, Date.now()) };
});

app.get("/api/admin/rooms/:code/qr", { preHandler: requireAdmin }, async (req, reply) => {
  const room = getRoom(req.params.code);
  if (!room) return reply.code(404).send({ error: "not_found", message: "Không tìm thấy phòng." });
  return { code: room.code, name: room.name, status: room.status, qrToken: roomQrToken(room) };
});

app.patch("/api/admin/rooms/:code", { preHandler: requireAdmin }, async (req, reply) => {
  const room = getRoom(req.params.code);
  if (!room) return reply.code(404).send({ error: "not_found", message: "Không tìm thấy phòng." });
  const body = req.body && typeof req.body === "object" ? req.body : {};
  // validate everything first (no partial apply)
  let newName;
  let newPassword;
  let newStatus;
  if (body.name !== undefined) {
    if (typeof body.name !== "string" || body.name.trim() === "") {
      return reply.code(400).send({ error: "invalid_name", message: "Tên phòng không được để trống." });
    }
    newName = body.name.trim().slice(0, 80);
  }
  if (body.password !== undefined) {
    newPassword = parsePassword(body.password);
    if (newPassword == null) return reply.code(400).send({ error: "invalid_password", message: "Mật khẩu phòng phải từ 4 đến 32 ký tự." });
  }
  if (body.status !== undefined) {
    if (body.status !== "open" && body.status !== "closed") {
      return reply.code(400).send({ error: "invalid_status", message: "Trạng thái phòng chỉ có thể là 'open' hoặc 'closed'." });
    }
    newStatus = body.status;
  }
  const now = Date.now();
  if (newName !== undefined) room.name = newName;
  if (newPassword !== undefined) room.password = newPassword;
  if (newStatus === "closed" && room.status !== "closed") {
    room.status = "closed";
    closeRoomClients(room, now, "room_closed");
  } else if (newStatus === "open" && room.status !== "open") {
    room.status = "open";
    markDirty(room);
    saveState();
  }
  markDirty(room);
  saveState();
  return { room: roomSummary(room, Date.now()) };
});

app.post("/api/admin/rooms/:code/close", { preHandler: requireAdmin }, async (req, reply) => {
  const room = getRoom(req.params.code);
  if (!room) return reply.code(404).send({ error: "not_found", message: "Không tìm thấy phòng." });
  const now = Date.now();
  if (room.status !== "closed") {
    room.status = "closed";
    closeRoomClients(room, now, "room_closed");
  }
  markDirty(room);
  saveState();
  return { room: roomSummary(room, Date.now()) };
});

app.delete("/api/admin/rooms/:code", { preHandler: requireAdmin }, async (req, reply) => {
  const room = getRoom(req.params.code);
  if (!room) return reply.code(404).send({ error: "not_found", message: "Không tìm thấy phòng." });
  deleteRoom(room, Date.now());
  return { ok: true };
});

app.post("/api/admin/rooms/:code/kick", { preHandler: requireAdmin }, async (req, reply) => {
  const room = getRoom(req.params.code);
  if (!room) return reply.code(404).send({ error: "not_found", message: "Không tìm thấy phòng." });
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const role = body.role;
  if (!ROLES.includes(role) || !room.players[role]) {
    return reply.code(404).send({ error: "not_found", message: "Không tìm thấy nhân vật này trong phòng." });
  }
  kickRole(room, role, "Bạn đã bị admin mời khỏi phòng", Date.now());
  return { ok: true };
});

// --- Admin API: per-room galaxy photos -----------------------------------------
function validatePhotoDataUrl(v) {
  if (typeof v !== "string" || v.length === 0) {
    return { ok: false, error: "invalid_data_url", message: "Thiếu dataUrl ảnh (data:image/(jpeg|png|webp);base64,...)." };
  }
  if (v.length > MAX_PHOTO_URL_LEN) {
    return { ok: false, error: "invalid_data_url", message: "Ảnh vượt quá dung lượng cho phép (1.5MB)." };
  }
  const m = PHOTO_DATA_URL_RE.exec(v);
  if (!m) {
    return { ok: false, error: "invalid_data_url", message: "Chỉ chấp nhận ảnh data:image/(jpeg|png|webp);base64,..." };
  }
  const b64 = m[2];
  if (b64.length % 4 !== 0) {
    return { ok: false, error: "invalid_data_url", message: "Dữ liệu base64 của ảnh không hợp lệ." };
  }
  let pad = 0;
  if (b64.endsWith("==")) pad = 2; else if (b64.endsWith("=")) pad = 1;
  const bytes = (b64.length / 4) * 3 - pad;
  if (bytes <= 0) {
    return { ok: false, error: "invalid_data_url", message: "Dữ liệu ảnh rỗng." };
  }
  if (bytes > MAX_PHOTO_BYTES) {
    return { ok: false, error: "invalid_data_url", message: "Ảnh vượt quá dung lượng cho phép (1.5MB)." };
  }
  return { ok: true, bytes };
}

function normalizePhotoWriteItems(body) {
  const b = body && typeof body === "object" ? body : {};
  if (Array.isArray(b.photos)) {
    if (b.photos.length === 0) return { ok: false, error: "invalid_data_url", message: "Danh sách ảnh không được rỗng." };
    return { ok: true, items: b.photos.map((item) => (item && typeof item === "object" ? { idx: item.idx, dataUrl: item.dataUrl } : { dataUrl: item })) };
  }
  if (b.dataUrl !== undefined) {
    return { ok: true, items: [{ idx: b.idx, dataUrl: b.dataUrl }] };
  }
  return { ok: false, error: "invalid_data_url", message: "Thiếu dataUrl hoặc danh sách photos." };
}

function appendPhotosToRoom(room, body) {
  const parsed = normalizePhotoWriteItems(body);
  if (!parsed.ok) return parsed;
  let nextIdx = nextExtraPhotoIndex(room.photos);
  const resolved = [];
  for (const item of parsed.items) {
    let idx;
    if (item.idx !== undefined && item.idx !== null && item.idx !== "") {
      idx = parsePhotoIndex(item.idx);
      if (idx == null) return { ok: false, error: "invalid_index", message: "Chỉ số ảnh phải là số nguyên không âm (>= 0)." };
    } else {
      idx = nextIdx++;
    }
    const check = validatePhotoDataUrl(item.dataUrl);
    if (!check.ok) return check;
    resolved.push([idx, item.dataUrl]);
  }
  for (const [idx, dataUrl] of resolved) room.photos[String(idx)] = encryptPhoto(dataUrl);
  return { ok: true, added: resolved.map(([idx]) => idx) };
}

function applyInitialRoomPhotos(room, rawPhotos) {
  if (!rawPhotos || typeof rawPhotos !== "object") {
    return { ok: false, error: "invalid_photos", message: "Trường photos phải là mảng hoặc object." };
  }
  const pairs = Array.isArray(rawPhotos)
    ? rawPhotos.map((v, i) => [i, v])
    : Object.keys(rawPhotos).map((k) => [parsePhotoIndex(k), rawPhotos[k]]);
  const resolved = [];
  for (const [idx, v] of pairs) {
    if (idx == null) return { ok: false, error: "invalid_index", message: "Chỉ số ảnh phải là số nguyên không âm (>= 0)." };
    if (v == null || v === "") continue;
    const check = validatePhotoDataUrl(v);
    if (!check.ok) return check;
    resolved.push([idx, v]);
  }
  for (const [idx, dataUrl] of resolved) room.photos[String(idx)] = encryptPhoto(dataUrl);
  return { ok: true };
}

app.get("/api/admin/rooms/:code/photos", { preHandler: requireAdmin }, async (req, reply) => {
  const room = getRoom(req.params.code);
  if (!room) return reply.code(404).send({ error: "not_found", message: "Không tìm thấy phòng." });
  return { photos: decryptedPhotos(room) };
});

app.post("/api/admin/rooms/:code/photos", { preHandler: requireAdmin }, async (req, reply) => {
  const room = getRoom(req.params.code);
  if (!room) return reply.code(404).send({ error: "not_found", message: "Không tìm thấy phòng." });
  const res = appendPhotosToRoom(room, req.body);
  if (!res.ok) return reply.code(400).send({ error: res.error, message: res.message });
  markDirty(room);
  saveState();
  const photos = decryptedPhotos(room);
  broadcast(room, { type: "photos_updated", code: room.code, photos });
  return reply.code(201).send({ ok: true, added: res.added, photos });
});

app.put("/api/admin/rooms/:code/photos/:idx", { preHandler: requireAdmin }, async (req, reply) => {
  const room = getRoom(req.params.code);
  if (!room) return reply.code(404).send({ error: "not_found", message: "Không tìm thấy phòng." });
  const idx = parsePhotoIndex(req.params.idx);
  if (idx == null) return reply.code(400).send({ error: "invalid_index", message: "Chỉ số ảnh phải là số nguyên không âm (>= 0)." });
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const check = validatePhotoDataUrl(body.dataUrl);
  if (!check.ok) return reply.code(400).send({ error: check.error, message: check.message });
  room.photos[String(idx)] = encryptPhoto(body.dataUrl);
  markDirty(room);
  saveState();
  const photos = decryptedPhotos(room);
  broadcast(room, { type: "photos_updated", code: room.code, photos });
  return { ok: true, photos };
});

app.delete("/api/admin/rooms/:code/photos/:idx", { preHandler: requireAdmin }, async (req, reply) => {
  const room = getRoom(req.params.code);
  if (!room) return reply.code(404).send({ error: "not_found", message: "Không tìm thấy phòng." });
  const idx = parsePhotoIndex(req.params.idx);
  if (idx == null) return reply.code(400).send({ error: "invalid_index", message: "Chỉ số ảnh phải là số nguyên không âm (>= 0)." });
  if (idx < DEFAULT_PHOTO_COUNT) room.photos[String(idx)] = null;
  else delete room.photos[String(idx)];
  markDirty(room);
  saveState();
  const photos = decryptedPhotos(room);
  broadcast(room, { type: "photos_updated", code: room.code, photos });
  return { ok: true, photos };
});

// ===========================================================================
// Startup / shutdown
// ===========================================================================
await app.listen({ port: PORT, host: HOST });
tickTimer = setInterval(tick, TICK_MS);
console.log(`Noel - Game backend (multi-room API + WebSocket only, no UI) at http://${HOST}:${PORT}/ws  (state: ${STATE_FILE})`);
console.log(`[config] admin password: ${process.env.ADMIN_PASSWORD ? "from env/.env" : "default"} | photo password: ${PHOTO_PASSWORD_FROM_ENV ? "from env/.env" : "fallback"} (AES-256-GCM photos) | journey duration: ${JOURNEY_MS}ms | grace: ${RESUME_GRACE_MS}ms`);

let exiting = false;
function shutdown() {
  if (exiting) return;
  exiting = true;
  try { if (tickTimer) clearInterval(tickTimer); } catch (_) {}
  try { saveState(); } catch (_) {}
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.on("exit", () => { try { saveState(); } catch (_) {} });
process.on("unhandledRejection", (e) => { console.error("[process] unhandledRejection:", e && (e.stack || e.message) || e); });
