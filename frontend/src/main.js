import * as THREE_NS from "three";
import "./styles/game.css";
import "./styles/galaxy.css";
import "./styles/shell.css";
import { initShell } from "./ui/shell.js";

// ESM namespace của three là object không ghi được; các lib hậu kỳ (CopyShader...) gắn thêm thuộc tính vào THREE.
const THREE = Object.assign({}, THREE_NS);
window.THREE = THREE;

// FE gọi BE trực tiếp (không do backend serve giao diện):
// - dev/local: mặc định cùng host, cổng backend 8787
// - deploy khác host: build với VITE_API_BASE_URL=https://api.tenmien.com
const API_BASE = String(import.meta.env.VITE_API_BASE_URL || `${location.protocol}//${location.hostname}:8787`).replace(/\/+$/, "");
window.__NOEL_API_BASE__ = API_BASE;
window.__NOEL_WS_URL__ = API_BASE.replace(/^http/i, "ws") + "/ws";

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
  try {
    const pre = await Promise.race([
      fetch(`${API_BASE}/api/rooms/${encodeURIComponent(sess.code)}/photos`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      sleep(650)
    ]);
    if (pre && pre.photos) window.__NOEL_ROOM_PHOTOS__ = pre.photos;
  } catch (_) {}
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

async function boot() {
  try {
    const sess = Shell.getSession();
    if (sess) { await bootSession(sess); return; }
    await bootFresh();
  } catch (e) {
    console.error("[boot]", e);
    L.error("Không tải được tài nguyên. Hãy kiểm tra kết nối rồi thử lại.");
  }
}

boot();
