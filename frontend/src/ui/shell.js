// Round 11 shell: room-entry + character-select + per-tab session + notices.
// Owned by lead. Game (game.js) talks to this via window.__NOEL_SHELL__ callbacks and exposes
// window.__NOEL_GAME_CTRL__ { enterRoom(code,password), chooseRole(role), resumeSession(code,sessionKey), ... }.
const KEY_TAB = "noel_tab_key";
const KEY_ROOM = "noel_tab_room";
const KEY_NOTICE = "noel_notice";

const ROLE_META = {
  male: {
    name: "Nam",
    sub: "Áo xanh · Khăn đỏ",
    tag: "Lữ khách",
    icon: '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="16" cy="11" r="5"/><path d="M7 27c0-5 4-8.5 9-8.5s9 3.5 9 8.5"/><path d="M11 8.5c1.5-2.5 8.5-2.5 10 0"/></svg>'
  },
  female: {
    name: "Nữ",
    sub: "Áo đỏ · Khăn trắng",
    tag: "Lữ khách",
    icon: '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="16" cy="11" r="4.8"/><path d="M9.5 11.5c0-4 2.5-6.5 6.5-6.5s6.5 2.5 6.5 6.5c0 2.5.8 4.2 1.8 5.2"/><path d="M9.5 11.5c0 2.5-.8 4.2-1.8 5.2"/><path d="M7 27c1-5.2 4-8.5 9-8.5s8 3.3 9 8.5"/></svg>'
  }
};

const REASON_TEXT = {
  not_found: "Không tìm thấy phòng với mã này. Hãy kiểm tra lại mã phòng.",
  wrong_password: "Mật khẩu phòng không đúng. Vui lòng thử lại.",
  room_closed: "Phòng này đã đóng. Hãy liên hệ người tổ chức để nhận phòng khác.",
  room_full: "Phòng đã đủ 2 người chơi. Vui lòng quay lại sau hoặc dùng phòng khác.",
  role_taken: "Nhân vật vừa được người khác chọn. Hãy chọn nhân vật khác.",
  invalid_qr: "Mã QR không hợp lệ hoặc đã thay đổi. Vui lòng xin lại mã QR mới.",
  session_expired: "Phiên chơi không còn hiệu lực. Vui lòng nhập lại mã phòng.",
  kicked: "Bạn đã được đưa ra khỏi phòng.",
  network: "Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại."
};

function randKey() {
  try { if (crypto && crypto.randomUUID) return crypto.randomUUID(); } catch (_) {}
  return "sk-" + Math.random().toString(36).slice(2) + Date.now().toString(36);
}
function getSessionKey() {
  let k = null;
  try { k = sessionStorage.getItem(KEY_TAB); } catch (_) {}
  if (!k) { k = randKey(); try { sessionStorage.setItem(KEY_TAB, k); } catch (_) {} }
  return k;
}
function getSession() {
  try {
    const o = JSON.parse(sessionStorage.getItem(KEY_ROOM) || "null");
    if (o && typeof o.code === "string" && o.code && typeof o.sessionKey === "string" && o.sessionKey) return o;
  } catch (_) {}
  return null;
}
function saveSession(code, role) {
  try { sessionStorage.setItem(KEY_ROOM, JSON.stringify({ code: String(code || "").toUpperCase(), sessionKey: getSessionKey(), role: role || null })); } catch (_) {}
}
function clearSession() { try { sessionStorage.removeItem(KEY_ROOM); } catch (_) {} }
function takeNotice() {
  try { const n = sessionStorage.getItem(KEY_NOTICE) || ""; sessionStorage.removeItem(KEY_NOTICE); return n; } catch (_) { return ""; }
}
function setNoticeStore(text) { try { sessionStorage.setItem(KEY_NOTICE, String(text || "")); } catch (_) {} }
function normalizeCode(v) {
  return String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

const ENTRY_HTML = `
  <div class="rs-card" role="dialog" aria-modal="true" aria-labelledby="rs-entry-title">
    <div class="rs-brand">
      <div class="rs-mark" aria-hidden="true">❄</div>
      <p class="rs-eyebrow">Đêm Giáng Sinh · 24.12</p>
      <h1 class="rs-title" id="rs-entry-title">Noel <em>Tuyết</em> <span>3D</span></h1>
      <p class="rs-sub">Nhập mã phòng và mật khẩu được chia sẻ để bước vào thế giới tuyết cùng người ấy.</p>
    </div>
    <div class="rs-notice" id="rs-notice" role="status" hidden></div>
    <form class="rs-form" id="rs-form" novalidate autocomplete="off">
      <div class="rs-field">
        <label for="rs-code">Mã phòng</label>
        <div class="rs-input-wrap">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 7a4 4 0 1 0-3.6 4L9 13.4V16H6.5v2.5H4V16l7.4-7.4A4 4 0 0 0 15 7z"/><circle cx="16.5" cy="6.5" r="1" fill="currentColor" stroke="none"/></svg>
          <input id="rs-code" class="rs-input code" name="code" type="text" inputmode="text" maxlength="12" placeholder="VD: NOEL24" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="next" required aria-describedby="rs-error">
        </div>
      </div>
      <div class="rs-field">
        <label for="rs-pass">Mật khẩu phòng</label>
        <div class="rs-input-wrap">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="10.5" width="14" height="9.5" rx="2.2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/><circle cx="12" cy="15.2" r="1.2" fill="currentColor" stroke="none"/></svg>
          <input id="rs-pass" class="rs-input" name="password" type="password" maxlength="64" placeholder="Mật khẩu do admin cung cấp" autocomplete="off" enterkeyhint="go" required aria-describedby="rs-error">
          <button type="button" class="rs-eye" id="rs-eye" aria-label="Hiện mật khẩu" aria-pressed="false">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/></svg>
          </button>
        </div>
      </div>
      <button class="rs-btn" id="rs-submit" type="submit">
        <span class="spinner" aria-hidden="true"></span><span class="rs-btn-label">Vào phòng</span><span aria-hidden="true">✦</span>
      </button>
      <p class="rs-error" id="rs-error" role="alert" hidden></p>
    </form>
    <p class="rs-hint">Chưa có mã phòng? Hãy hỏi người tổ chức để nhận <b>mã phòng</b> và <b>mật khẩu</b>. Mỗi phòng tối đa 2 người chơi.</p>
  </div>`;

const ROLE_HTML = `
  <div class="rs-card" role="dialog" aria-modal="true" aria-labelledby="rs-role-title" id="rs-role-view" hidden>
    <div class="rs-brand">
      <div class="rs-mark" aria-hidden="true">✦</div>
      <p class="rs-eyebrow" id="rs-role-eyebrow">Phòng</p>
      <h1 class="rs-title" id="rs-role-title">Chọn <em>nhân vật</em></h1>
      <p class="rs-sub">Hai lữ khách, một hành trình tuyết. Chọn người bạn muốn đồng hành trong phòng này.</p>
    </div>
    <div class="rs-notice" id="rs-role-notice" role="status" hidden></div>
    <div class="rs-roles" id="rs-roles" role="radiogroup" aria-label="Chọn nhân vật"></div>
    <p class="rs-role-msg" id="rs-role-msg"></p>
    <button class="rs-btn" id="rs-role-submit" type="button">
      <span class="spinner" aria-hidden="true"></span><span class="rs-btn-label">Vào phòng</span>
    </button>
    <p class="rs-error" id="rs-role-error" role="alert" hidden></p>
    <div class="rs-row">
      <button class="rs-link" id="rs-back" type="button">← Nhập mã phòng khác</button>
      <span class="rs-hint" style="margin:0">Tối đa 2 người mỗi phòng</span>
    </div>
  </div>`;

export function initShell() {
  const state = {
    view: "boot",
    busy: false,
    resuming: false,
    pendingCode: "",
    room: null,
    available: ["male", "female"],
    selected: null,
    timer: 0
  };
  let root, entryView, roleView, noticeEl, errorEl, codeInput, passInput, eyeBtn, submitBtn, formEl;
  let roleNoticeEl, roleErrorEl, rolesEl, roleSubmitBtn, roleMsgEl, roleCodeEl, backBtn;

  function loader() {
    return window.__NOEL_LOADER__ || { set() {}, show() {}, finish(cb) { if (typeof cb === "function") cb(); }, error() {} };
  }

  function build() {
    root = document.createElement("div");
    root.id = "room-shell";
    root.className = "rs";
    root.hidden = true;
    root.innerHTML = `<div id="rs-entry-view">${ENTRY_HTML}</div>${ROLE_HTML}`;
    document.body.appendChild(root);
    entryView = root.querySelector("#rs-entry-view");
    roleView = root.querySelector("#rs-role-view");
    noticeEl = root.querySelector("#rs-notice");
    errorEl = root.querySelector("#rs-error");
    codeInput = root.querySelector("#rs-code");
    passInput = root.querySelector("#rs-pass");
    eyeBtn = root.querySelector("#rs-eye");
    submitBtn = root.querySelector("#rs-submit");
    formEl = root.querySelector("#rs-form");
    roleNoticeEl = root.querySelector("#rs-role-notice");
    roleErrorEl = root.querySelector("#rs-role-error");
    rolesEl = root.querySelector("#rs-roles");
    roleSubmitBtn = root.querySelector("#rs-role-submit");
    roleMsgEl = root.querySelector("#rs-role-msg");
    roleCodeEl = root.querySelector("#rs-role-eyebrow");
    backBtn = root.querySelector("#rs-back");

    codeInput.addEventListener("input", () => {
      const p = codeInput.selectionStart;
      codeInput.value = normalizeCode(codeInput.value);
      try { codeInput.setSelectionRange(p, p); } catch (_) {}
      hideEl(errorEl);
    });
    eyeBtn.addEventListener("click", () => {
      const show = passInput.type === "password";
      passInput.type = show ? "text" : "password";
      eyeBtn.setAttribute("aria-pressed", show ? "true" : "false");
      eyeBtn.setAttribute("aria-label", show ? "Ẩn mật khẩu" : "Hiện mật khẩu");
    });
    formEl.addEventListener("submit", onSubmit);
    roleSubmitBtn.addEventListener("click", onRoleSubmit);
    backBtn.addEventListener("click", () => {
      clearTimer();
      state.busy = false;
      state.view = "entry";
      clearRoleError();
      roleView.hidden = true;
      entryView.hidden = false;
      setBusy(false);
      showEl(errorEl, "Bạn có thể nhập mã phòng khác.", "warn");
      focusCode();
    });
    rolesEl.addEventListener("click", (e) => {
      const btn = e.target && e.target.closest ? e.target.closest(".rs-role") : null;
      if (!btn || btn.disabled || btn.getAttribute("aria-disabled") === "true") return;
      selectRole(btn.getAttribute("data-role"));
    });
  }

  function showEl(el, text, mode) {
    if (!el) return;
    el.textContent = text || "";
    if (mode === "warn") el.classList.add("warn"); else el.classList.remove("warn");
    el.hidden = !text;
  }
  function hideEl(el) { if (el) { el.hidden = true; el.textContent = ""; } }
  function showError(text) { showEl(errorEl, text); }
  function hideError() { hideEl(errorEl); }
  function showRoleError(text) { showEl(roleErrorEl, text); }
  function clearRoleError() { hideEl(roleErrorEl); }
  function clearTimer() { if (state.timer) { clearTimeout(state.timer); state.timer = 0; } }
  function focusCode() {
    const coarse = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
    if (!coarse && codeInput) setTimeout(() => { try { codeInput.focus({ preventScroll: true }); } catch (_) {} }, 380);
  }
  function setBusy(busy, label) {
    state.busy = !!busy;
    if (submitBtn) {
      submitBtn.classList.toggle("busy", state.busy);
      submitBtn.disabled = state.busy;
      const l = submitBtn.querySelector(".rs-btn-label");
      if (l) l.textContent = state.busy ? (label || "Đang vào phòng…") : "Vào phòng";
    }
    if (roleSubmitBtn) {
      roleSubmitBtn.classList.toggle("busy", state.busy);
      roleSubmitBtn.disabled = state.busy || !state.selected;
      const l = roleSubmitBtn.querySelector(".rs-btn-label");
      if (l) l.textContent = state.busy ? "Đang vào phòng…" : "Vào phòng";
    }
  }

  function setRoleSubmitEnabled() {
    if (!roleSubmitBtn) return;
    roleSubmitBtn.disabled = state.busy || !state.selected;
  }

  function renderRoles() {
    rolesEl.innerHTML = "";
    const avail = state.available || [];
    for (const role of ["male", "female"]) {
      const meta = ROLE_META[role];
      const can = avail.includes(role);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "rs-role " + role + (state.selected === role ? " selected" : "");
      btn.setAttribute("data-role", role);
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", state.selected === role ? "true" : "false");
      btn.setAttribute("aria-label", meta.name + (can ? "" : " — đã có người chơi"));
      if (!can) { btn.disabled = true; btn.setAttribute("aria-disabled", "true"); }
      btn.innerHTML = `
        <span class="rs-avatar" aria-hidden="true">${meta.icon}</span>
        <span class="rs-role-name">${meta.name}</span>
        <span class="rs-role-sub">${meta.sub}</span>
        <span class="rs-role-tag">${can ? (state.selected === role ? "Đã chọn" : "Còn trống") : "Đã có người"}</span>
        <span class="rs-check" aria-hidden="true">✓</span>`;
      rolesEl.appendChild(btn);
    }
    roleMsgEl.textContent = avail.length === 1 ? "Phòng chỉ còn 1 nhân vật trống — bạn sẽ vào với nhân vật đó." : "";
    setRoleSubmitEnabled();
  }

  function selectRole(role) {
    if (!state.available.includes(role)) return;
    state.selected = role;
    clearRoleError();
    for (const b of rolesEl.querySelectorAll(".rs-role")) {
      const on = b.getAttribute("data-role") === role;
      b.classList.toggle("selected", on);
      b.setAttribute("aria-checked", on ? "true" : "false");
      const tag = b.querySelector(".rs-role-tag");
      if (tag && !b.disabled) tag.textContent = on ? "Đã chọn" : "Còn trống";
    }
    setRoleSubmitEnabled();
  }

  function showEntry(opts) {
    opts = opts || {};
    state.view = "entry";
    state.room = null;
    state.selected = null;
    state.available = ["male", "female"];
    clearTimer();
    document.body.classList.add("room-flow");
    root.hidden = false;
    entryView.hidden = false;
    roleView.hidden = true;
    hideError();
    setBusy(false);
    if (opts.notice) showEl(noticeEl, opts.notice, opts.warn ? "warn" : undefined); else hideEl(noticeEl);
    requestAnimationFrame(() => { root.classList.add("on"); });
    focusCode();
  }

  function hideRoot() {
    if (!root) return;
    root.classList.remove("on");
    root.hidden = true;
    entryView.hidden = false;
    roleView.hidden = true;
    hideError();
    hideEl(noticeEl);
    clearRoleError();
    hideEl(roleNoticeEl);
    clearTimer();
    setBusy(false);
    state.busy = false;
    state.view = "boot";
  }

  function onSubmit(e) {
    if (e) e.preventDefault();
    if (state.busy) return;
    const code = normalizeCode(codeInput.value);
    const pass = passInput.value;
    if (code.length < 4) { showError("Vui lòng nhập mã phòng (ít nhất 4 ký tự)."); codeInput.focus(); return; }
    if (!pass) { showError("Vui lòng nhập mật khẩu phòng."); passInput.focus(); return; }
    hideError();
    state.pendingCode = code;
    state.busy = true;
    setBusy(true, "Đang vào phòng…");
    const ctrl = window.__NOEL_GAME_CTRL__;
    const bootstrap = window.__NOEL_ROOM_BOOTSTRAP__;
    if ((!ctrl || typeof ctrl.enterRoom !== "function") && bootstrap && typeof bootstrap.enter === "function") {
      // Khách mới: game 3D chưa nạp → bootstrap hiện loader, nạp game, rồi gửi room_enter.
      clearTimer();
      try { bootstrap.enter(code, pass); } catch (err) {
        state.busy = false; setBusy(false); showError(REASON_TEXT.network);
      }
      return;
    }
    if (!ctrl || typeof ctrl.enterRoom !== "function") {
      setBusy(false);
      state.busy = false;
      showError(REASON_TEXT.network);
      return;
    }
    try { ctrl.enterRoom(code, pass); } catch (err) {
      state.busy = false; setBusy(false); showError(REASON_TEXT.network); return;
    }
    clearTimer();
    state.timer = setTimeout(() => {
      if (state.busy && state.view === "entry") {
        state.busy = false; setBusy(false);
        showError("Máy chủ chưa phản hồi. Kiểm tra kết nối rồi thử lại.");
      }
    }, 9000);
  }

  function onRoleSubmit() {
    if (state.busy || !state.selected) return;
    clearRoleError();
    state.busy = true;
    setBusy(true, "Đang vào phòng…");
    const ctrl = window.__NOEL_GAME_CTRL__;
    if (!ctrl || typeof ctrl.chooseRole !== "function") {
      state.busy = false; setBusy(false); showRoleError(REASON_TEXT.network); return;
    }
    try { ctrl.chooseRole(state.selected); } catch (err) {
      state.busy = false; setBusy(false); showRoleError(REASON_TEXT.network); return;
    }
    clearTimer();
    state.timer = setTimeout(() => {
      if (state.busy && state.view === "role") { state.busy = false; setBusy(false); showRoleError("Máy chủ chưa phản hồi. Thử lại giúp mình nhé."); }
    }, 9000);
  }

  const api = {
    state() { return { view: state.view, busy: state.busy, resuming: state.resuming, pendingCode: state.pendingCode, room: state.room, available: state.available.slice(), selected: state.selected, booting: document.documentElement.classList.contains("booting"), hasSession: !!getSession() }; },
    getSession,
    sessionKey: getSessionKey,
    init() {
      if (root) return;
      build();
      window.__NOEL_SHELL__ = api;
    },
    // ---- callbacks from game.js ----
    onRoomSelect(msg) {
      clearTimer();
      state.busy = false;
      setBusy(false);
      state.view = "role";
      state.room = { code: (msg && msg.code) || state.pendingCode, name: (msg && msg.name) || "" };
      const avail = Array.isArray(msg && msg.available) ? msg.available.filter((r) => r === "male" || r === "female") : ["male", "female"];
      state.available = avail.length ? avail : ["male", "female"];
      state.selected = state.available.length === 1 ? state.available[0] : null;
      if (roleCodeEl) {
        const nm = state.room.name ? state.room.name + " · " : "";
        roleCodeEl.textContent = "Phòng " + nm + state.room.code;
      }
      document.body.classList.add("room-flow");
      root.hidden = false;
      entryView.hidden = true;
      roleView.hidden = false;
      clearRoleError();
      hideEl(roleNoticeEl);
      renderRoles();
      const wasBooting = document.documentElement.classList.contains("booting");
      root.classList.add("on");
      if (wasBooting) {
        clearTimer();
        loader().finish();
      } else {
        requestAnimationFrame(() => { root.classList.add("on"); });
      }
    },
    // game gọi SAU KHI đã áp snapshot/role vào cảnh (nhân vật đứng đúng chỗ, camera sẵn sàng).
    joined(msg) {
      const code = (msg && msg.code) || state.pendingCode;
      clearTimer();
      state.busy = false;
      state.resuming = false;
      const wasBooting = document.documentElement.classList.contains("booting");
      saveSession(code, msg && msg.role);
      takeNotice();
      try {
        const u = new URL(location.href);
        if (u.searchParams.has("room") || u.searchParams.has("qr")) {
          u.searchParams.delete("room");
          u.searchParams.delete("qr");
          history.replaceState(null, "", u.pathname + (u.search ? u.search : "") + u.hash);
        }
      } catch (_) {}
      hideRoot();
      document.body.classList.remove("room-flow");
      const L = loader();
      if (wasBooting) {
        L.set(100, "Sẵn sàng");
        L.finish();
      } else {
        L.show("Đang vào thế giới tuyết…", 90);
        setTimeout(() => { L.set(100, "Sẵn sàng"); L.finish(); }, 260);
      }
    },
    onRoomError(msg) {
      clearTimer();
      const reason = (msg && msg.reason) || "network";
      const message = (msg && msg.message) || REASON_TEXT[reason] || "Không thể vào phòng. Vui lòng thử lại.";
      state.busy = false;
      setBusy(false);
      const wasBooting = document.documentElement.classList.contains("booting");
      if (reason === "session_expired" && wasBooting) {
        state.resuming = false;
        clearSession();
        loader().finish(() => { showEntry({}); showError(message); });
        return;
      }
      if (state.view === "role") {
        if (reason === "room_full" || reason === "room_closed" || reason === "not_found" || reason === "wrong_password") {
          // quay lại trang nhập phòng
          state.view = "entry";
          roleView.hidden = true;
          entryView.hidden = false;
          showEntry({}); showError(message);
        } else {
          showRoleError(message);
        }
        return;
      }
      if (wasBooting) {
        state.resuming = false;
        clearSession();
        loader().finish(() => { showEntry({}); showError(message); });
        return;
      }
      showEntry({}); showError(message);
    },
    kicked(reason) {
      const text = reason || REASON_TEXT.kicked;
      setNoticeStore(text);
      clearSession();
      location.reload();
    },
    roomClosed(reason) {
      const text = reason || "Phòng đã đóng. Hãy liên hệ người tổ chức để nhận phòng khác.";
      setNoticeStore(text);
      clearSession();
      location.reload();
    },
    beginResume(sess) {
      state.resuming = true;
      state.pendingCode = sess.code;
      state.view = "resume";
      document.documentElement.classList.add("booting");
      document.body.classList.add("room-flow");
      loader().set(97, "Đang khôi phục phiên chơi…");
    },
    beginQrJoin(code) {
      state.resuming = true;
      state.busy = false;
      state.pendingCode = code;
      state.view = "qr";
      document.documentElement.classList.add("booting");
      document.body.classList.add("room-flow");
      loader().set(94, "Đang vào phòng qua mã QR…");
    },
    // loader vừa hoàn tất (fresh boot, không có session) → hiện trang nhập phòng
    onBootFinished() {
      if (getSession()) return;
      const notice = takeNotice();
      showEntry({ notice: notice || "", warn: !!notice });
    },
    // resume quá hạn không có phản hồi
    resumeTimeout() {
      if (!state.resuming) return;
      state.resuming = false;
      clearSession();
      loader().finish(() => { showEntry({ notice: "Không kết nối được máy chủ để khôi phục phiên chơi. Hãy nhập lại mã phòng.", warn: true }); });
    },
    showRoomEntry(opts) { showEntry(opts || {}); },
    clearSession() { clearSession(); },
    hide() { hideRoot(); document.body.classList.remove("room-flow"); },
    constants: { KEY_TAB, KEY_ROOM, KEY_NOTICE, REASON_TEXT }
  };
  return api;
}

export const shellInternals = { getSession, clearSession, getSessionKey, normalizeCode, sleep };
