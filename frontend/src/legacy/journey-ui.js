/* ============================================================================
   journey-ui.js — optional, dependency-free helper for the journey HUD.
   The lead can either port this file as-is or use it as a reference for the
   ~30-line contract in NOTES.md. It only touches the IDs documented there.

   Usage:
     NoelJourneyUI.init({
       stages: ROUTE_STAGES,          // [{t, name, sub}] (sorted by t; last t=1)
       totalSeconds: 60,
       portalFrom: 0.84,              // last stage (portal) shows from this progress
       pathD: "M... "                 // optional; minimap route in 0–100 map coords
     });
     // on enter game:        NoelJourneyUI.enterGame();
     // on warp / world:      NoelJourneyUI.setWorld(activeWorld);
     // in the render loop:   NoelJourneyUI.setProgress(p, remainingSeconds);
     // guided auto-hike:     NoelJourneyUI.setJourneyActive(true|false);
   ============================================================================ */
(function () {
  "use strict";

  // Mirrors work/route/route-spec.js ROUTE_STAGES (used only when init() gets no stages).
  var DEFAULT_STAGES = [
    { t: 0.0, name: "Khởi Hành", sub: "Rời Làng Noel, bước vào đường tuyết" },
    { t: 0.1, name: "Đồi Tuyết Đầu Tiên", sub: "Con đường bắt đầu uốn lượn lên cao" },
    { t: 0.32, name: "Vòng Quanh Đồi", sub: "Men theo sườn Đồi Tuyết Lớn" },
    { t: 0.385, name: "Đỉnh Mây", sub: "Chạm đỉnh tuyết cao nhất hành trình" },
    { t: 0.56, name: "Thung Lũng Băng", sub: "Xuống thung lũng tuyết giữa rừng thông" },
    { t: 0.72, name: "Hầm Băng Cổ Tích", sub: "Bước vào hầm băng lung linh sắc màu" },
    { t: 1.0, name: "Cổng Dịch Chuyển", sub: "Cổng pha lê rực sáng đang chờ phía trước" }
  ];
  var DEFAULT_PORTAL_FROM = 0.84; // ROUTE_STAGE_PORTAL_FROM

  var state = {
    stages: DEFAULT_STAGES.slice(),
    portalFrom: DEFAULT_PORTAL_FROM,
    totalSeconds: 60,
    inGame: false,
    world: 1,
    progress: 0,
    stageIndex: -1,
    everProgressed: false,
    pathLen: 0,
    bannerTimer: null,
    journeyActive: false
  };

  function $(id) {
    return document.getElementById(id);
  }
  function clamp01(v) {
    return Math.max(0, Math.min(1, v));
  }
  function pad2(n) {
    return n < 10 ? "0" + n : "" + n;
  }
  function formatClock(sec) {
    sec = Math.max(0, Math.round(sec));
    return pad2(Math.floor(sec / 60)) + ":" + pad2(sec % 60);
  }
  function setText(id, text) {
    var el = $(id);
    if (el && el.textContent !== text) el.textContent = text;
  }

  /* Effective start of a stage for the HUD (the portal stage starts at portalFrom). */
  function stageFrom(i) {
    var st = state.stages[i];
    if (!st) return 0;
    if (i === state.stages.length - 1) return Math.min(st.t, state.portalFrom);
    return st.t;
  }

  function positionPortal() {
    var path = $("minimap-path");
    if (!path || state.pathLen <= 0) return;
    try {
      var end = path.getPointAtLength(state.pathLen);
      var portal = $("minimap-portal");
      if (portal) {
        portal.style.left = end.x + "%";
        portal.style.top = end.y + "%";
      }
      // Minimap v2: start marker at the path start.
      var startEl = $("minimap-start");
      if (startEl) {
        var s0 = path.getPointAtLength(0);
        startEl.style.left = s0.x + "%";
        startEl.style.top = s0.y + "%";
      }
    } catch (_) {}
  }

  function positionDot(p) {
    var dot = $("minimap-dot");
    var path = $("minimap-path");
    if (!dot) return;
    if (path && state.pathLen > 0) {
      try {
        var pt = path.getPointAtLength(state.pathLen * clamp01(p));
        dot.style.left = pt.x + "%";
        dot.style.top = pt.y + "%";
        // Minimap v2: travel direction (for the rider arrow + trail).
        var span = Math.max(0.5, state.pathLen * 0.012);
        var a = path.getPointAtLength(Math.max(0, state.pathLen * p - span));
        var b = path.getPointAtLength(Math.min(state.pathLen, state.pathLen * p + span));
        if (dot.style.setProperty) {
          dot.style.setProperty("--mm-rot", ((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI).toFixed(1) + "deg");
        }
        return;
      } catch (_) {}
    }
    // Fallback: straight line from start (48.6, 91.3) to portal (44.3, 8.4).
    dot.style.left = (48.6 + (44.3 - 48.6) * p) + "%";
    dot.style.top = (91.3 + (8.4 - 91.3) * p) + "%";
  }

  function stageAt(p) {
    var idx = 0;
    for (var i = 0; i < state.stages.length; i++) {
      if (stageFrom(i) <= p + 1e-6) idx = i;
    }
    return idx;
  }

  function renderDots() {
    var ol = $("journey-stages");
    if (!ol) return;
    ol.innerHTML = "";
    for (var i = 0; i < state.stages.length; i++) {
      var li = document.createElement("li");
      li.className = "jstage" + (i === 0 ? " current" : "");
      li.style.left = (clamp01(stageFrom(i)) * 100).toFixed(2) + "%";
      ol.appendChild(li);
    }
  }

  function applyStage(idx, opts) {
    var st = state.stages[idx];
    if (!st) return;
    setText("journey-stage", st.name || "");
    setText("journey-stage-sub", st.sub || "");
    setText("journey-step", "Chặng " + pad2(idx + 1) + " / " + pad2(state.stages.length));
    var dots = document.querySelectorAll("#journey-stages .jstage");
    for (var i = 0; i < dots.length; i++) {
      dots[i].classList.toggle("done", i < idx);
      dots[i].classList.toggle("current", i === idx);
    }
    if (opts && opts.announce && state.inGame) announceStage(idx);
  }

  function setMinimapPath(path) {
    var p = $("minimap-path");
    if (!p || !path) return;
    var d = path;
    if (Object.prototype.toString.call(path) === "[object Array]") {
      d = path
        .map(function (pt, i) {
          return (i ? "L" : "M") + Number(pt[0]).toFixed(2) + " " + Number(pt[1]).toFixed(2);
        })
        .join(" ");
    }
    p.setAttribute("d", d);
    try {
      state.pathLen = p.getTotalLength();
    } catch (_) {
      state.pathLen = 0;
    }
    positionPortal();
    positionDot(state.progress);
  }

  function init(opts) {
    opts = opts || {};
    var stages = opts.stages && opts.stages.length ? opts.stages : DEFAULT_STAGES;
    state.stages = stages
      .slice()
      .sort(function (a, b) {
        return a.t - b.t;
      });
    var last = state.stages[state.stages.length - 1];
    if (typeof opts.portalFrom === "number") state.portalFrom = opts.portalFrom;
    else state.portalFrom = last && last.t >= 0.999 ? DEFAULT_PORTAL_FROM : last ? last.t : 0;
    state.totalSeconds = typeof opts.totalSeconds === "number" ? opts.totalSeconds : 60;
    state.stageIndex = -1;
    state.everProgressed = false;
    state.inGame = document.body.classList.contains("in-game");
    state.world = document.body.classList.contains("world2") ? 2 : 1;

    renderDots();
    var p = $("minimap-path");
    if (opts.pathD) {
      setMinimapPath(opts.pathD);
    } else if (p) {
      try {
        state.pathLen = p.getTotalLength();
      } catch (_) {
        state.pathLen = 0;
      }
      positionPortal();
    }
    applyStage(0, {});
    setProgress(typeof opts.progress === "number" ? opts.progress : 0, undefined, { silent: true });
  }

  function enterGame() {
    state.inGame = true;
    document.body.classList.add("in-game");
    document.body.classList.toggle("world2", state.world === 2);
    if (state.stageIndex < 0) {
      state.stageIndex = 0;
      applyStage(0, {});
    }
  }

  function setWorld(world) {
    state.world = world === 2 ? 2 : 1;
    document.body.classList.toggle("world2", state.world === 2);
    if (state.world === 2) hideBanner();
  }

  function setProgress(progress, remainingSeconds, opts) {
    opts = opts || {};
    var p = clamp01(Number(progress) || 0);
    state.progress = p;
    var fill = $("journey-progress-fill");
    if (fill) fill.style.width = (p * 100).toFixed(2) + "%";
    setText("journey-percent", Math.round(p * 100) + "%");
    var remaining =
      typeof remainingSeconds === "number" ? remainingSeconds : state.totalSeconds * (1 - p);
    setText("journey-timer", formatClock(remaining));
    positionDot(p);
    // Minimap v2: journey progress arc around the medallion (pathLength=100).
    var ring = $("minimap-progress");
    // Round 5: cập nhật vòng tiến độ mỗi 1% (SVG có filter → repaint đắt); chấm xe vẫn mượt mỗi frame.
    if (ring && Math.abs(p - (state._ringP === undefined ? -1 : state._ringP)) >= 0.01) {
      state._ringP = p;
      ring.style.strokeDashoffset = (100 - p * 100).toFixed(2);
    }

    var idx = stageAt(p);
    if (idx !== state.stageIndex) {
      var announce = state.everProgressed && !opts.silent;
      state.stageIndex = idx;
      applyStage(idx, { announce: announce });
    }
    state.everProgressed = true;
  }

  function announceStage(index, duration) {
    var st = state.stages[index];
    var banner = $("stage-banner");
    if (!st || !banner) return;
    setText("stage-banner-eyebrow", "Chặng " + pad2(index + 1) + " · " + pad2(state.stages.length));
    setText("stage-banner-title", st.name || "");
    setText("stage-banner-sub", st.sub || "");
    if (state.bannerTimer) {
      clearTimeout(state.bannerTimer);
      state.bannerTimer = null;
    }
    banner.classList.remove("show");
    // Force a reflow so the entrance transition replays on rapid stage changes.
    void banner.offsetWidth;
    banner.classList.add("show");
    var d = typeof duration === "number" ? duration : 2800;
    state.bannerTimer = setTimeout(function () {
      banner.classList.remove("show");
      state.bannerTimer = null;
    }, d);
  }

  function hideBanner() {
    var banner = $("stage-banner");
    if (banner) banner.classList.remove("show");
    if (state.bannerTimer) {
      clearTimeout(state.bannerTimer);
      state.bannerTimer = null;
    }
  }

  function setJourneyActive(active) {
    state.journeyActive = !!active;
    var btn = $("journey-btn");
    if (btn) btn.classList.toggle("active", state.journeyActive);
    setText("journey-btn-label", state.journeyActive ? "Đang dẫn đường…" : "Hành trình 60s");
  }

  function setRemaining(seconds) {
    setText("journey-timer", formatClock(seconds));
  }

  function getState() {
    return {
      stages: state.stages,
      portalFrom: state.portalFrom,
      totalSeconds: state.totalSeconds,
      inGame: state.inGame,
      world: state.world,
      progress: state.progress,
      stageIndex: state.stageIndex,
      journeyActive: state.journeyActive
    };
  }

  window.NoelJourneyUI = {
    DEFAULT_STAGES: DEFAULT_STAGES,
    DEFAULT_PORTAL_FROM: DEFAULT_PORTAL_FROM,
    init: init,
    enterGame: enterGame,
    setWorld: setWorld,
    setProgress: setProgress,
    announceStage: announceStage,
    hideBanner: hideBanner,
    setJourneyActive: setJourneyActive,
    setMinimapPath: setMinimapPath,
    setRemaining: setRemaining,
    getState: getState
  };
})();
