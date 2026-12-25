import * as THREE_NS from "three";
import "./styles/game.css";
import "./styles/galaxy.css";
import "./styles/shell.css";
import { initShell } from "./ui/shell.js";

// ESM namespace của three là object không ghi được; các lib hậu kỳ (CopyShader...) gắn thêm thuộc tính vào THREE.
const THREE = Object.assign({}, THREE_NS);
window.THREE = THREE;

// FE gọi BE trực tiếp (không do backend serve giao diện):
// - BE lấy từ biến môi trường VITE_API_BASE_URL (frontend/.env khi dev/build, hoặc env của platform khi deploy).
// - Không hardcode host/cổng backend trong source; thiếu env thì báo lỗi rõ thay vì tự đoán.
let API_BASE = String(import.meta.env.VITE_API_BASE_URL || "").trim();
try {
  const apiOverride = new URLSearchParams(location.search).get("api");
  if (apiOverride && /^https?:\/\//i.test(apiOverride)) API_BASE = apiOverride.trim();
} catch (_) {}
API_BASE = API_BASE.replace(/\/+$/, "");
if (!API_BASE) console.error("[config] Thiếu VITE_API_BASE_URL — tạo frontend/.env hoặc set env khi build.");
window.__NOEL_API_BASE__ = API_BASE;
window.__NOEL_WS_URL__ = API_BASE ? API_BASE.replace(/^http/i, "ws") + "/ws" : "";

const L = window.__NOEL_LOADER__ || { set() {}, show() {}, finish(cb) { if (typeof cb === "function") cb(); }, error() {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Shell (nhập phòng / chọn nhân vật / session theo tab). Khởi tạo trước khi game nạp để game có thể gọi lại.
let Shell = window.__NOEL_SHELL__;
if (!Shell) { Shell = initShell(); Shell.init(); }
document.body.classList.add("room-flow");

let gameLoadPromise = null;
let galaxyLoaded = false;

function waitAppReady(needGalaxy) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => { if (done) return; done = true; resolve(); };
    if (needGalaxy) {
      const p = window.__NOEL_APP_READY_PROMISE__;
      if (p && typeof p.then === "function") { try { p.then(finish).catch(finish); } catch (_) { finish(); } }
    }
    const t0 = performance.now();
    let tick = 0;
    (function poll() {
      if (done) return;
      const gameReady = !!window.__NOEL_DEBUG__ && !!window.__NOEL_GAME_CTRL__;
      const ready = needGalaxy ? (gameReady && window.__GALAXY_READY__ === true) : gameReady;
      if (ready || performance.now() - t0 > 18000) { finish(); return; }
      tick++;
      const pct = Math.min(90, 62 + tick * 0.5);
      const label = tick < 10 ? "Đang dựng thế giới tuyết…" : tick < 24 ? "Đang chuẩn bị Thiên hà tình yêu…" : "Đang đồng bộ không gian…";
      L.set(pct, label);
      setTimeout(poll, 140);
    })();
    setTimeout(finish, 20000);
  });
}

async function importGalaxyLibs() {
  await import("./galaxy/libs/CopyShader.js");
  await import("./galaxy/libs/LuminosityHighPassShader.js");
  await import("./galaxy/libs/EffectComposer.js");
  await import("./galaxy/libs/RenderPass.js");
  await import("./galaxy/libs/ShaderPass.js");
  await import("./galaxy/libs/UnrealBloomPass.js");
  await import("./galaxy/galaxy.js");
  galaxyLoaded = true;
}

// Nạp game 3D (chỉ dùng khi: đang có phiên cần resume, hoặc người dùng bấm "Vào phòng").
// Không chờ galaxy warm cho khách mới; có chờ galaxy ready khi resume (reload có thể đang ở Thiên hà).
async function loadGame(needGalaxy) {
  if (gameLoadPromise && needGalaxy && galaxyLoaded && window.__GALAXY_READY__ !== true) {
    // game đã nạp trước đó (từ lần vào phòng trước) nhưng galaxy chưa warm → chờ tiếp
    await waitAppReady(true);
    return;
  }
  if (!gameLoadPromise) {
    gameLoadPromise = (async () => {
      L.set(22, "Đang tải phong cảnh mùa đông…");
      await import("./legacy/env-assets.js");
      L.set(32, "Đang tải giao diện hành trình…");
      await import("./legacy/journey-ui.js");
      L.set(40, "Đang dựng thế giới tuyết…");
      await import("./legacy/game.js");
      L.set(66, "Đang tải thư viện ánh sáng…");
      await importGalaxyLibs();
      L.set(80, "Đang chuẩn bị Thiên hà tình yêu…");
    })();
  }
  await gameLoadPromise;
  await waitAppReady(needGalaxy);
}

async function bootSession(sess) {
  // Reload/khôi phục phiên đang chơi: giữ loader, nạp đủ game + galaxy rồi resume đúng slot/vị trí.
  await loadGame(true);
  const ctrl = window.__NOEL_GAME_CTRL__;
  if (!ctrl || typeof ctrl.resumeSession !== "function") {
    Shell.hide();
    Shell.showRoomEntry({ notice: "Không khởi động được thế giới. Hãy nhập lại mã phòng.", warn: true });
    return;
  }
  Shell.beginResume(sess);
  try { ctrl.resumeSession(sess.code, sess.sessionKey); }
  catch (_) { Shell.resumeTimeout(); return; }
  setTimeout(() => { if (Shell.state().resuming) Shell.resumeTimeout(); }, 12000);
}

// Khách mới: loader ngắn (không dựng thế giới 3D) → trang nhập mã phòng.
// Thế giới 3D được nạp khi người dùng thực sự vào phòng → vào web nhanh, không đơ/không thấy cảnh thừa.
async function bootFresh() {
  L.set(12, "Đang chuẩn bị giao diện…");
  await sleep(60);
  L.set(46, "Đang nạp phong cách Giáng Sinh…");
  await sleep(170);
  L.set(82, "Sẵn sàng nhập phòng…");
  await sleep(120);
  L.set(100, "Sẵn sàng");
  L.finish(() => { Shell.onBootFinished(); });
}

// Người dùng bấm "Vào phòng" khi game 3D chưa nạp: hiện loader tiến trình, nạp game, rồi gửi room_enter.
// Shell vẫn giữ busy; role_select / room_joined / room_error sẽ kết thúc loader tương ứng.
window.__NOEL_ROOM_BOOTSTRAP__ = {
  async enter(code, password) {
    try {
      const L2 = window.__NOEL_LOADER__ || L;
      if (!window.__NOEL_GAME_CTRL__ || typeof window.__NOEL_GAME_CTRL__.enterRoom !== "function") {
        L2.show("Đang tải thế giới tuyết…", 18);
        await loadGame(false);
        L2.set(92, "Đang vào phòng…");
      } else {
        L2.show("Đang vào phòng…", 86);
      }
      const ctrl = window.__NOEL_GAME_CTRL__;
      if (!ctrl || typeof ctrl.enterRoom !== "function") throw new Error("game controller chưa sẵn sàng");
      ctrl.enterRoom(code, password);
    } catch (e) {
      console.error("[room bootstrap]", e);
      (window.__NOEL_LOADER__ || L).error("Không tải được thế giới. Kiểm tra kết nối rồi thử lại.");
    }
  }
};

function readQrJoinParams() {
  try {
    const sp = new URLSearchParams(location.search);
    const code = String(sp.get("room") || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    const qrToken = String(sp.get("qr") || "").trim();
    if (code.length >= 4 && qrToken) return { code, qrToken };
  } catch (_) {}
  return null;
}

async function bootQrJoin({ code, qrToken }) {
  L.show("Đang tải thế giới tuyết…", 20);
  await loadGame(false);
  const ctrl = window.__NOEL_GAME_CTRL__;
  if (!ctrl || typeof ctrl.enterRoom !== "function") {
    Shell.hide();
    Shell.showRoomEntry({ notice: "Không khởi động được thế giới. Hãy thử lại.", warn: true });
    return;
  }
  Shell.beginQrJoin(code);
  try { ctrl.enterRoom(code, "", qrToken); }
  catch (_) { Shell.resumeTimeout(); return; }
  setTimeout(() => {
    const st = Shell.state();
    if (st.resuming && st.view === "qr") Shell.resumeTimeout();
  }, 12000);
}

async function boot() {
  try {
    const qrJoin = readQrJoinParams();
    const sess = Shell.getSession();
    if (qrJoin) {
      if (sess && sess.code === qrJoin.code) { await bootSession(sess); return; }
      if (sess && typeof Shell.clearSession === "function") Shell.clearSession();
      await bootQrJoin(qrJoin);
      return;
    }
    if (sess) { await bootSession(sess); return; }
    await bootFresh();
  } catch (e) {
    console.error("[boot]", e);
    L.error("Không tải được tài nguyên. Hãy kiểm tra kết nối rồi thử lại.");
  }
}


// ===== Round 18: điện thoại — ép ngang + toàn màn hình khi vào web =====
// Tự xin fullscreen + khoá hướng ngang ở lần chạm đầu tiên (trình duyệt bắt buộc user-gesture).
// Overlay #noel-rotate (portrait) nhắc xoay ngang / bật toàn màn hình; iOS không lock được thì xoay tay.
(function initMobilePhoneLandscape() {
  const uaMobile = /Android|iPhone|iPad|iPod|Mobile|Tablet/i.test(navigator.userAgent);
  const coarse = !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
  if (!(uaMobile || coarse)) return;
  const sw = window.screen ? window.screen.width : window.innerWidth;
  const sh = window.screen ? window.screen.height : window.innerHeight;
  if (Math.min(sw || innerWidth, sh || innerHeight) > 620) return; // chỉ điện thoại; tablet giữ bố cục thường
  document.body.classList.add("noel-phone");
  const overlay = document.createElement("div");
  overlay.id = "noel-rotate";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-label", "Xoay ngang điện thoại");
  overlay.innerHTML =
    '<div class="nr-phone" aria-hidden="true"><i></i></div>' +
    "<h2>Xoay ngang điện thoại</h2>" +
    "<p>Trò chơi dùng chế độ ngang toàn màn hình. Hãy xoay ngang máy để tiếp tục.</p>" +
    '<button type="button" id="noel-rotate-btn">Bật toàn màn hình ngang</button>';
  document.body.appendChild(overlay);
  const lockLandscape = () => {
    try {
      if (screen.orientation && typeof screen.orientation.lock === "function") {
        const p = screen.orientation.lock("landscape");
        if (p && typeof p.catch === "function") p.catch(() => {});
      }
    } catch (_) {}
  };
  const isFs = () => !!(document.fullscreenElement || document.webkitFullscreenElement || document.msFullscreenElement);
  let pending = false;
  function enterLandscapeFullscreen() {
    try {
      if (!isFs()) {
        const el = document.documentElement;
        const req = el.requestFullscreen || el.webkitRequestFullscreen || el.msRequestFullscreen;
        if (req) {
          let p;
          try { p = req.call(el, { navigationUI: "hide" }); } catch (_) { p = req.call(el); }
          if (p && typeof p.then === "function") p.then(() => lockLandscape()).catch(() => lockLandscape());
          else lockLandscape();
        } else lockLandscape();
      } else lockLandscape();
    } catch (_) { lockLandscape(); }
  }
  function onFirstGesture() {
    if (pending) return;
    pending = true;
    enterLandscapeFullscreen();
    setTimeout(() => { pending = false; }, 700);
  }
  ["pointerdown", "touchend", "click"].forEach((ev) => {
    document.addEventListener(ev, onFirstGesture, { capture: true, passive: true });
  });
  const btn = overlay.querySelector("#noel-rotate-btn");
  if (btn) {
    btn.addEventListener("pointerdown", (e) => { e.stopPropagation(); });
    btn.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); enterLandscapeFullscreen(); });
  }
  const onFsChange = () => {
    if (isFs()) { document.body.classList.add("noel-fs"); lockLandscape(); }
    else document.body.classList.remove("noel-fs");
    setTimeout(() => { try { window.dispatchEvent(new Event("resize")); } catch (_) {} }, 120);
  };
  document.addEventListener("fullscreenchange", onFsChange);
  document.addEventListener("webkitfullscreenchange", onFsChange);
  window.__NOEL_MOBILE_FS__ = { enter: enterLandscapeFullscreen, lock: lockLandscape, isFs };
})();

boot();
