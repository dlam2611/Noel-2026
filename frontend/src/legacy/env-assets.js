/* ===== env-assets.js (env-artist v1.1.0) ===== */
/* ============================================================================
 * env-assets.js  —  "Noel Tuyết 3D" environment hero assets (Three.js r128)
 * ----------------------------------------------------------------------------
 * Plain browser JS. Uses the global `THREE` (r128) at call time. No imports,
 * no ES modules, no examples/jsm, no external images. All textures are
 * procedural canvases. Everything is deterministic (seeded).
 *
 * Public API (attached to window.EnvAssets AND as globals):
 *   EnvAssets.buildSnowTunnel(opts)        -> { group, lights, tunnelInfo }
 *   EnvAssets.buildInstancedPines(pl, opts)-> Group (InstancedMesh)
 *   EnvAssets.buildMountainRing(opts)      -> Group (1 mesh)
 *   EnvAssets.buildTrailDecor(opts)        -> Group (posts, lanterns, fairy strings)
 *   EnvAssets.buildRockField(pl, opts)     -> Group (instanced boulders + snow caps)
 *   EnvAssets.resolveCenterline(opts)      -> { frames, length, tStart, tEnd }  (shared)
 *   EnvAssets.disposeEnvTextures()         -> frees cached canvas textures
 *
 * See NOTES.md for the full contract, measured draw calls / triangles and
 * integration examples.
 * ========================================================================== */
(function (global) {
  'use strict';

  /* ------------------------------------------------------------------ *
   *  0. Lazy THREE + small math / colour helpers
   * ------------------------------------------------------------------ */
  function getT() {
    var t = global.THREE;
    if (!t) throw new Error('[env-assets] global THREE (r128) is required before calling EnvAssets functions');
    return t;
  }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smoothstep(a, b, x) { var t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function fract(x) { return x - Math.floor(x); }
  function hash1(n) { var s = Math.sin(n * 127.1 + 311.7) * 43758.5453123; return s - Math.floor(s); }
  function hash2(x, y) { var s = Math.sin(x * 127.1 + y * 311.7 + 74.7) * 43758.5453123; return s - Math.floor(s); }
  function vnoise(x, y) { // smooth 2D value noise, 0..1
    var xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    var u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    var a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
    return lerp(lerp(a, b, u), lerp(c, d, u), v);
  }
  function fbm(x, y, oct) {
    var s = 0, a = 0.5, n = 0;
    for (var i = 0; i < (oct || 4); i++) { s += a * vnoise(x, y); n += a; x = x * 2.03 + 17.3; y = y * 2.03 + 9.1; a *= 0.5; }
    return s / n;
  }
  function ridged(x, y, oct) { // 0..1, sharp crests near 1
    var s = 0, a = 0.5, n = 0;
    for (var i = 0; i < (oct || 3); i++) {
      var v = 1 - Math.abs(2 * vnoise(x, y) - 1);
      s += a * v * v; n += a; x = x * 2.07 + 11.7; y = y * 2.07 + 5.3; a *= 0.5;
    }
    return s / n;
  }
  function mulberry32(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  // sRGB hex -> linear [r,g,b] (vertex colours are consumed as linear in r128)
  function lin(hex) { var c = new (getT().Color)(hex).convertSRGBToLinear(); return [c.r, c.g, c.b]; }
  function mix3(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
  function mul3(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }

  /* ------------------------------------------------------------------ *
   *  1. Procedural canvas textures (cached; created lazily in browser)
   * ------------------------------------------------------------------ */
  var _tex = {};
  function makeCanvas(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  function canvasTex(c, opts) {
    var T = getT();
    var t = new T.CanvasTexture(c);
    opts = opts || {};
    if (opts.repeat !== false) { t.wrapS = t.wrapT = T.RepeatWrapping; }
    t.encoding = T.sRGBEncoding;
    t.anisotropy = 4;
    t.needsUpdate = true;
    return t;
  }
  function cached(name, maker) {
    if (!_tex[name]) _tex[name] = maker();
    return _tex[name];
  }

  function makeSnowTexture() {
    return cached('snow', function () {
      var S = 512, c = makeCanvas(S, S), x = c.getContext('2d');
      x.fillStyle = '#eef3fd'; x.fillRect(0, 0, S, S);
      // soft blue hollows
      for (var i = 0; i < 90; i++) {
        var px = hash1(i * 3.1) * S, py = hash1(i * 7.7 + 2) * S, r = 24 + hash1(i * 1.9) * 70;
        var g = x.createRadialGradient(px, py, 0, px, py, r);
        g.addColorStop(0, 'rgba(176,196,232,0.20)'); g.addColorStop(1, 'rgba(176,196,232,0)');
        x.fillStyle = g; x.fillRect(px - r, py - r, r * 2, r * 2);
      }
      // wind streaks / sastrugi
      for (i = 0; i < 60; i++) {
        var y0 = hash1(i * 5.3 + 1) * S, x0 = hash1(i * 2.7) * S, len = 40 + hash1(i * 9.1) * 160;
        x.strokeStyle = 'rgba(255,255,255,' + (0.10 + hash1(i) * 0.16) + ')';
        x.lineWidth = 1 + hash1(i * 4.1) * 2.5;
        x.beginPath(); x.moveTo(x0, y0);
        x.bezierCurveTo(x0 + len * 0.33, y0 - 4 + hash1(i * 6.1) * 8, x0 + len * 0.66, y0 - 4 + hash1(i * 8.3) * 8, x0 + len, y0 + hash1(i * 2.2) * 6 - 3);
        x.stroke();
      }
      // sparkle grain
      for (i = 0; i < 5200; i++) {
        var sx = hash1(i * 1.37) * S, sy = hash1(i * 2.71 + 5) * S, sr = 0.5 + hash1(i * 4.4) * 1.6;
        x.fillStyle = hash1(i * 9.9) > 0.45 ? 'rgba(255,255,255,0.55)' : 'rgba(160,182,220,0.30)';
        x.beginPath(); x.arc(sx, sy, sr, 0, 6.2832); x.fill();
      }
      return canvasTex(c);
    });
  }

  // Ashlar masonry for the portal walls (irregular stone blocks, mortar joints, frost)
  function makeStoneTexture() {
    return cached('stone', function () {
      var S = 512, c = makeCanvas(S, S), x = c.getContext('2d');
      var rnd = mulberry32(90210);
      x.fillStyle = '#7d8696'; x.fillRect(0, 0, S, S);
      var y = 0, row = 0, i;
      while (y < S) {
        var h = 26 + rnd() * 30;
        var bx = -rnd() * 90;
        while (bx < S) {
          var w = 48 + rnd() * 86;
          var shade = 166 + Math.floor(rnd() * 64);
          x.fillStyle = 'rgb(' + (shade - 8) + ',' + shade + ',' + (shade + 16) + ')';
          var j = function () { return (rnd() - 0.5) * 8; };
          x.beginPath();
          x.moveTo(bx + 2 + j(), y + 2 + j());
          x.lineTo(bx + w - 2 + j(), y + 2 + j());
          x.lineTo(bx + w - 2 + j(), y + h - 2 + j());
          x.lineTo(bx + 2 + j(), y + h - 2 + j());
          x.closePath(); x.fill();
          // lit top-left bevel / shadowed bottom-right
          x.strokeStyle = 'rgba(238,244,254,0.42)'; x.lineWidth = 1.6;
          x.beginPath(); x.moveTo(bx + 5, y + h - 5); x.lineTo(bx + 5, y + 5); x.lineTo(bx + w - 5, y + 5); x.stroke();
          x.strokeStyle = 'rgba(30,36,50,0.6)'; x.lineWidth = 2.6;
          x.beginPath(); x.moveTo(bx + w - 2, y + 4); x.lineTo(bx + w - 2, y + h - 2); x.lineTo(bx + 4, y + h - 2); x.stroke();
          // chisel marks
          for (var k = 0; k < 14; k++) {
            x.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.12)' : 'rgba(36,42,56,0.14)';
            x.fillRect(bx + 8 + rnd() * (w - 16), y + 7 + rnd() * (h - 14), 2 + rnd() * 7, 1 + rnd() * 2.2);
          }
          bx += w;
        }
        x.fillStyle = 'rgba(28,34,46,0.62)';
        x.fillRect(0, y + h - 2, S, 3);
        y += h; row++;
      }
      // frost patches
      for (i = 0; i < 46; i++) {
        var px = rnd() * S, py = rnd() * S, r = 10 + rnd() * 44;
        var g = x.createRadialGradient(px, py, 0, px, py, r);
        g.addColorStop(0, 'rgba(226,238,252,0.26)'); g.addColorStop(1, 'rgba(226,238,252,0)');
        x.fillStyle = g; x.fillRect(px - r, py - r, r * 2, r * 2);
      }
      // cracks
      for (i = 0; i < 18; i++) {
        var cx = rnd() * S, cy = rnd() * S, ang = rnd() * 6.28, len = 26 + rnd() * 90;
        x.strokeStyle = 'rgba(24,30,42,' + (0.35 + rnd() * 0.35) + ')'; x.lineWidth = 1 + rnd() * 1.4;
        x.beginPath(); x.moveTo(cx, cy);
        for (var s = 1; s <= 6; s++) { x.lineTo(cx + Math.cos(ang) * len * s / 6 + (rnd() - 0.5) * 12, cy + Math.sin(ang) * len * s / 6 + (rnd() - 0.5) * 8); }
        x.stroke();
      }
      // speckle / ice glints
      for (i = 0; i < 2800; i++) {
        x.fillStyle = rnd() > 0.5 ? 'rgba(246,250,255,0.36)' : 'rgba(44,51,66,0.28)';
        x.fillRect(rnd() * S, rnd() * S, 1.4 + rnd() * 1.6, 1.4 + rnd() * 1.6);
      }
      return canvasTex(c);
    });
  }

  // Natural layered strata for outcrops / boulders (wavy bands, cracks, frost)
  function makeRockTexture() {
    return cached('rock', function () {
      var S = 512, c = makeCanvas(S, S), x = c.getContext('2d');
      var rnd = mulberry32(1337);
      x.fillStyle = '#a4abb8'; x.fillRect(0, 0, S, S);
      var y = 0, k = 0, i;
      while (y < S) {
        var h = 12 + rnd() * 34;
        var shade = 148 + Math.floor(rnd() * 64);
        x.fillStyle = 'rgb(' + (shade - 4) + ',' + (shade + 2) + ',' + (shade + 14) + ')';
        var ph = rnd() * 6.28, amp = 3 + rnd() * 7, fr = 0.012 + rnd() * 0.02;
        x.beginPath(); x.moveTo(0, y);
        for (var xx = 0; xx <= S; xx += 16) x.lineTo(xx, y + Math.sin(xx * fr + ph) * amp);
        x.lineTo(S, y + h); x.lineTo(0, y + h); x.closePath(); x.fill();
        // seam (broken, not a continuous plank line)
        for (var seg = 0; seg < 5; seg++) {
          if (rnd() < 0.35) continue;
          var x0 = rnd() * S * 0.8, x1 = x0 + 30 + rnd() * 110;
          x.strokeStyle = 'rgba(34,40,54,' + (0.30 + rnd() * 0.35) + ')'; x.lineWidth = 1 + rnd() * 1.6;
          x.beginPath();
          for (var xx2 = x0; xx2 <= x1; xx2 += 12) {
            var yy2 = y + Math.sin(xx2 * fr + ph) * amp;
            if (xx2 === x0) x.moveTo(xx2, yy2); else x.lineTo(xx2, yy2);
          }
          x.stroke();
        }
        y += h; k++;
      }
      // vertical fractures
      for (i = 0; i < 30; i++) {
        var cx = rnd() * S, cy = rnd() * S, ang = 1.2 + (rnd() - 0.5) * 1.1, len = 24 + rnd() * 90;
        x.strokeStyle = 'rgba(30,36,50,' + (0.28 + rnd() * 0.35) + ')'; x.lineWidth = 1 + rnd() * 1.6;
        x.beginPath(); x.moveTo(cx, cy);
        for (var s = 1; s <= 6; s++) { x.lineTo(cx + Math.cos(ang) * len * s / 6 + (rnd() - 0.5) * 12, cy + Math.sin(ang) * len * s / 6 + (rnd() - 0.5) * 8); }
        x.stroke();
      }
      // frost patches
      for (i = 0; i < 30; i++) {
        var px = rnd() * S, py = rnd() * S, r = 12 + rnd() * 46;
        var g = x.createRadialGradient(px, py, 0, px, py, r);
        g.addColorStop(0, 'rgba(232,240,252,0.22)'); g.addColorStop(1, 'rgba(232,240,252,0)');
        x.fillStyle = g; x.fillRect(px - r, py - r, r * 2, r * 2);
      }
      // speckle
      for (i = 0; i < 2400; i++) {
        x.fillStyle = rnd() > 0.5 ? 'rgba(245,250,255,0.34)' : 'rgba(48,55,70,0.30)';
        x.fillRect(rnd() * S, rnd() * S, 1.4 + rnd() * 1.6, 1.4 + rnd() * 1.6);
      }
      return canvasTex(c);
    });
  }

  function makeIceTexture() {
    return cached('ice', function () {
      var S = 512, c = makeCanvas(S, S), x = c.getContext('2d');
      var g = x.createLinearGradient(0, 0, S, S);
      g.addColorStop(0, '#7fa9ca'); g.addColorStop(0.5, '#6b96b8'); g.addColorStop(1, '#8ab4d2');
      x.fillStyle = g; x.fillRect(0, 0, S, S);
      // crystalline shards
      for (var i = 0; i < 70; i++) {
        var px = hash1(i * 2.9) * S, py = hash1(i * 6.1) * S, w = 20 + hash1(i * 1.3) * 90, h = 14 + hash1(i * 4.7) * 70, a = hash1(i * 3.3) * Math.PI;
        x.save(); x.translate(px, py); x.rotate(a);
        x.fillStyle = hash1(i * 8.8) > 0.5 ? 'rgba(255,255,255,0.16)' : 'rgba(96,150,200,0.16)';
        x.beginPath(); x.moveTo(-w / 2, 0); x.lineTo(0, -h / 2); x.lineTo(w / 2, 0); x.lineTo(0, h / 2); x.closePath(); x.fill();
        x.strokeStyle = 'rgba(255,255,255,0.35)'; x.lineWidth = 1; x.stroke();
        x.restore();
      }
      // fracture veins
      for (i = 0; i < 22; i++) {
        var cx = hash1(i * 5.1) * S, cy = hash1(i * 2.7) * S, ang = hash1(i * 9.3) * 6.28;
        x.strokeStyle = 'rgba(255,255,255,0.5)'; x.lineWidth = 1 + hash1(i * 1.1) * 1.8;
        x.beginPath(); x.moveTo(cx, cy);
        var a2 = ang;
        for (var s = 1; s <= 8; s++) { a2 += (hash2(i, s) - 0.5) * 0.9; cx += Math.cos(a2) * 16; cy += Math.sin(a2) * 16; x.lineTo(cx, cy); }
        x.stroke();
      }
      // frost grain
      for (i = 0; i < 2600; i++) {
        x.fillStyle = hash1(i * 3.9) > 0.5 ? 'rgba(255,255,255,0.5)' : 'rgba(110,160,205,0.3)';
        x.fillRect(hash1(i * 1.7) * S, hash1(i * 4.3) * S, 1.4, 1.4);
      }
      return canvasTex(c);
    });
  }

  function makeIceGlowTexture() {
    return cached('iceGlow', function () {
      var S = 512, c = makeCanvas(S, S), x = c.getContext('2d');
      x.fillStyle = '#03101a'; x.fillRect(0, 0, S, S);
      // soft cyan pools
      for (var i = 0; i < 26; i++) {
        var px = hash1(i * 2.3) * S, py = hash1(i * 6.9 + 1) * S, r = 30 + hash1(i * 4.1) * 90;
        var g = x.createRadialGradient(px, py, 0, px, py, r);
        g.addColorStop(0, 'rgba(60,190,235,0.55)'); g.addColorStop(1, 'rgba(60,190,235,0)');
        x.fillStyle = g; x.fillRect(px - r, py - r, r * 2, r * 2);
      }
      // bright lightning-like veins (these read as glowing ice fissures)
      for (i = 0; i < 34; i++) {
        var cx = hash1(i * 5.1) * S, cy = hash1(i * 2.7) * S, ang = hash1(i * 9.3) * 6.28;
        var grd = x.createLinearGradient(cx, cy, cx + Math.cos(ang) * 180, cy + Math.sin(ang) * 180);
        grd.addColorStop(0, 'rgba(120,225,255,0.0)'); grd.addColorStop(0.4, 'rgba(170,240,255,0.85)'); grd.addColorStop(1, 'rgba(90,200,255,0.0)');
        x.strokeStyle = grd; x.lineWidth = 1.2 + hash1(i * 1.1) * 2.4;
        x.shadowColor = 'rgba(110,220,255,0.9)'; x.shadowBlur = 10;
        x.beginPath(); x.moveTo(cx, cy);
        var a2 = ang;
        for (var s = 1; s <= 9; s++) { a2 += (hash2(i, s) - 0.5) * 0.8; cx += Math.cos(a2) * 16; cy += Math.sin(a2) * 16; x.lineTo(cx, cy); }
        x.stroke();
        x.shadowBlur = 0;
      }
      // sparkle crystals
      for (i = 0; i < 180; i++) {
        var sx = hash1(i * 3.3) * S, sy = hash1(i * 7.1 + 2) * S;
        x.fillStyle = 'rgba(190,245,255,' + (0.4 + hash1(i) * 0.5) + ')';
        x.beginPath(); x.arc(sx, sy, 1 + hash1(i * 2.1) * 2.4, 0, 6.2832); x.fill();
      }
      return canvasTex(c);
    });
  }

  function makeGlowTexture() {
    return cached('glow', function () {
      var S = 128, c = makeCanvas(S, S), x = c.getContext('2d');
      var g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.18, 'rgba(255,248,230,0.85)');
      g.addColorStop(0.42, 'rgba(255,220,170,0.32)');
      g.addColorStop(1, 'rgba(255,200,140,0)');
      x.fillStyle = g; x.fillRect(0, 0, S, S);
      return canvasTex(c, { repeat: false });
    });
  }

  function roundRectPath(x, px, py, w, h, r) {
    x.beginPath();
    x.moveTo(px + r, py); x.lineTo(px + w - r, py); x.quadraticCurveTo(px + w, py, px + w, py + r);
    x.lineTo(px + w, py + h - r); x.quadraticCurveTo(px + w, py + h, px + w - r, py + h);
    x.lineTo(px + r, py + h); x.quadraticCurveTo(px, py + h, px, py + h - r);
    x.lineTo(px, py + r); x.quadraticCurveTo(px, py, px + r, py); x.closePath();
  }
  function drawSnowflake(x, cx, cy, r, color) {
    x.save(); x.translate(cx, cy); x.strokeStyle = color; x.lineWidth = Math.max(1.5, r * 0.11); x.lineCap = 'round';
    for (var k = 0; k < 6; k++) {
      x.rotate(Math.PI / 3);
      x.beginPath(); x.moveTo(0, 0); x.lineTo(0, -r); x.stroke();
      x.beginPath(); x.moveTo(0, -r * 0.55); x.lineTo(-r * 0.24, -r * 0.80); x.stroke();
      x.beginPath(); x.moveTo(0, -r * 0.55); x.lineTo(r * 0.24, -r * 0.80); x.stroke();
      x.beginPath(); x.moveTo(0, -r * 0.85); x.lineTo(-r * 0.15, -r * 1.0); x.stroke();
      x.beginPath(); x.moveTo(0, -r * 0.85); x.lineTo(r * 0.15, -r * 1.0); x.stroke();
    }
    x.restore();
  }

  // "HẦM BĂNG" plaque. Vietnamese diacritics: Cambria / Georgia / Times / Segoe UI stack.
  function makeSignTexture(text, subtitle) {
    text = text || 'HẦM BĂNG';
    subtitle = subtitle || 'ĐƯỜNG VÀO KỲ DIỆU';
    var key = 'sign:' + text + '|' + subtitle;
    return cached(key, function () {
      var T = getT();
      var W = 1024, H = 256, c = makeCanvas(W, H), x = c.getContext('2d');
      // deep frosted-wood / navy plaque
      var g = x.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#12283f'); g.addColorStop(0.45, '#0b1b2e'); g.addColorStop(1, '#060f1c');
      x.fillStyle = g; x.fillRect(0, 0, W, H);
      var rnd = mulberry32(777);
      // grain
      for (var i = 0; i < 240; i++) {
        var yy = rnd() * H;
        x.strokeStyle = 'rgba(150,190,225,' + (0.02 + rnd() * 0.055) + ')';
        x.lineWidth = 1 + rnd() * 2.5;
        x.beginPath(); x.moveTo(0, yy);
        x.bezierCurveTo(W * 0.3, yy + (rnd() - 0.5) * 12, W * 0.65, yy + (rnd() - 0.5) * 12, W, yy + (rnd() - 0.5) * 8);
        x.stroke();
      }
      // frost glow from the corners
      var cg = x.createRadialGradient(0, 0, 0, 0, 0, 320);
      cg.addColorStop(0, 'rgba(120,190,240,0.22)'); cg.addColorStop(1, 'rgba(120,190,240,0)');
      x.fillStyle = cg; x.fillRect(0, 0, W, H);
      cg = x.createRadialGradient(W, H, 0, W, H, 320);
      cg.addColorStop(0, 'rgba(120,190,240,0.20)'); cg.addColorStop(1, 'rgba(120,190,240,0)');
      x.fillStyle = cg; x.fillRect(0, 0, W, H);
      // warm inner glow behind the title
      var rg = x.createRadialGradient(W / 2, H * 0.44, 20, W / 2, H * 0.44, W * 0.46);
      rg.addColorStop(0, 'rgba(120,150,170,0.26)'); rg.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = rg; x.fillRect(0, 0, W, H);
      // gold double border
      x.strokeStyle = '#d9b56d'; x.lineWidth = 7; roundRectPath(x, 14, 14, W - 28, H - 28, 26); x.stroke();
      x.strokeStyle = 'rgba(255,230,175,0.45)'; x.lineWidth = 2.5; roundRectPath(x, 28, 28, W - 56, H - 56, 18); x.stroke();
      // snowflake ornaments
      drawSnowflake(x, 84, H * 0.5, 30, 'rgba(226,240,255,0.92)');
      drawSnowflake(x, W - 84, H * 0.5, 30, 'rgba(226,240,255,0.92)');
      x.fillStyle = 'rgba(217,181,109,0.9)';
      x.beginPath(); x.arc(84, H * 0.5, 5, 0, 6.2832); x.fill();
      x.beginPath(); x.arc(W - 84, H * 0.5, 5, 0, 6.2832); x.fill();
      // title
      x.textAlign = 'center'; x.textBaseline = 'middle';
      var fam = '"Cambria", "Georgia", "Times New Roman", "Segoe UI", serif';
      var size = 112;
      if ('letterSpacing' in x) x.letterSpacing = '10px';
      x.font = '700 ' + size + 'px ' + fam;
      var m = x.measureText(text);
      if (m.width > W - 250) { size = Math.floor(size * (W - 250) / m.width); x.font = '700 ' + size + 'px ' + fam; }
      x.save();
      x.shadowColor = 'rgba(255,178,92,0.95)'; x.shadowBlur = 28;
      x.fillStyle = '#ffeccb'; x.fillText(text, W / 2, H * 0.43);
      x.shadowBlur = 10; x.fillStyle = '#fff8e8'; x.fillText(text, W / 2, H * 0.43);
      x.restore();
      // subtitle
      if ('letterSpacing' in x) x.letterSpacing = '8px';
      x.font = '600 28px "Segoe UI", "Arial", "Helvetica Neue", sans-serif';
      x.fillStyle = '#e8c98c'; x.shadowColor = 'rgba(0,0,0,0.85)'; x.shadowBlur = 6;
      x.fillText(subtitle, W / 2 + 4, H * 0.81);
      x.shadowBlur = 0;
      // divider lines
      x.strokeStyle = 'rgba(217,181,109,0.65)'; x.lineWidth = 2;
      x.beginPath(); x.moveTo(W * 0.26, H * 0.69); x.lineTo(W * 0.42, H * 0.69); x.stroke();
      x.beginPath(); x.moveTo(W * 0.58, H * 0.69); x.lineTo(W * 0.74, H * 0.69); x.stroke();
      x.fillStyle = '#e8c98c'; x.beginPath(); x.arc(W / 2, H * 0.69, 4, 0, 6.2832); x.fill();
      var tex = new T.CanvasTexture(c);
      tex.encoding = T.sRGBEncoding; tex.anisotropy = 8; tex.needsUpdate = true;
      return tex;
    });
  }

  /* ------------------------------------------------------------------ *
   *  2. Geometry accumulator (indexed, positions / uv / vertex colours)
   * ------------------------------------------------------------------ */
  function Geo() { this.p = []; this.uv = []; this.c = []; this.i = []; this.n = 0; }
  Geo.prototype.v = function (x, y, z, u, v, r, g, b) {
    this.p.push(x, y, z); this.uv.push(u || 0, v || 0);
    this.c.push(r === undefined ? 1 : r, g === undefined ? 1 : g, b === undefined ? 1 : b);
    return this.n++;
  };
  Geo.prototype.tri = function (a, b, c) { this.i.push(a, b, c); };
  Geo.prototype.quad = function (a, b, c, d) { this.i.push(a, b, c, a, c, d); };
  Geo.prototype.toGeometry = function () {
    var T = getT(), g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(this.p, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new T.Float32BufferAttribute(this.c, 3));
    if (this.i.length) g.setIndex(this.i);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  };
  Geo.prototype.triCount = function () { return this.i.length / 3; };

  function mesh(geo, mat, opts) {
    var T = getT();
    var m = new T.Mesh(geo, mat);
    opts = opts || {};
    m.castShadow = !!opts.castShadow;
    m.receiveShadow = !!opts.receiveShadow;
    if (opts.name) m.name = opts.name;
    return m;
  }

  /* ------------------------------------------------------------------ *
   *  3. Centerline resolution (shared by tunnel + trail decor)
   * ------------------------------------------------------------------ *
   * Accepts:
   *   { curve, tStart, tEnd }            CatmullRomCurve3 (or any curve with getPointAt/getTangentAt)
   *   { curve, tunnel }                  tunnel = route TUNNEL {tStart,tEnd,...}
   *   { samples:[{x,y,z,tx,tz,t?}], tStart, tEnd }   tStart/tEnd in the same units as sample.t
   *                                      (if samples carry no `t`, tStart/tEnd are 0..1 fractions)
   * Returns frames: { x,y,z, tx,tz (unit, horizontal), rx,rz (right), t (u / sample t), s (metres) }
   * ------------------------------------------------------------------ */
  function resolveCenterline(o) {
    o = o || {};
    var step = o.step || 1.0;
    var tun = o.tunnel || {};
    var tStart = (o.tStart !== undefined) ? o.tStart : (tun.tStart !== undefined ? tun.tStart : undefined);
    var tEnd = (o.tEnd !== undefined) ? o.tEnd : (tun.tEnd !== undefined ? tun.tEnd : undefined);
    var raw = [], i, n, src;
    var samples = o.samples || (Array.isArray(o.curve) ? o.curve : null);
    if (!samples && o.curve && Array.isArray(o.curve.samples)) samples = o.curve.samples;
    var curve = (!samples && o.curve && typeof o.curve.getPointAt === 'function') ? o.curve : null;

    if (samples && samples.length) {
      n = samples.length;
      var hasT = samples[0].t !== undefined;
      for (i = 0; i < n; i++) {
        var s = samples[i];
        raw.push({ x: s.x, y: s.y, z: s.z, tx: s.tx, tz: s.tz, t: hasT ? s.t : i / (n - 1) });
      }
      if (tStart === undefined) tStart = raw[0].t;
      if (tEnd === undefined) tEnd = raw[n - 1].t;
      // allow sample-index callers: if tEnd is far beyond the t range, treat as index
      var tMin = raw[0].t, tMax = raw[n - 1].t;
      if (tMax > 0 && tEnd > tMax * 1.5 + 1e-6) {
        var conv = function (v) { return tMin + (tMax - tMin) * clamp(v / (n - 1), 0, 1); };
        tStart = conv(tStart); tEnd = conv(tEnd);
      }
      if (tEnd < tStart) { var sw = tStart; tStart = tEnd; tEnd = sw; }
      // clip polyline to [tStart, tEnd] with interpolated endpoints
      function sampleAt(t) {
        if (t <= raw[0].t) return raw[0];
        if (t >= raw[n - 1].t) return raw[n - 1];
        for (var k = 1; k < n; k++) {
          if (raw[k].t >= t) {
            var a = raw[k - 1], b = raw[k], f = (t - a.t) / ((b.t - a.t) || 1);
            return { x: lerp(a.x, b.x, f), y: lerp(a.y, b.y, f), z: lerp(a.z, b.z, f), tx: lerp(a.tx || 0, b.tx || 0, f), tz: lerp(a.tz || 0, b.tz || 0, f), t: t };
          }
        }
        return raw[n - 1];
      }
      var clipped = [sampleAt(tStart)];
      for (i = 0; i < n; i++) if (raw[i].t > tStart + 1e-7 && raw[i].t < tEnd - 1e-7) clipped.push(raw[i]);
      clipped.push(sampleAt(tEnd));
      // resample by arc length
      var cum = [0];
      for (i = 1; i < clipped.length; i++) {
        var dx = clipped[i].x - clipped[i - 1].x, dy = clipped[i].y - clipped[i - 1].y, dz = clipped[i].z - clipped[i - 1].z;
        cum.push(cum[i - 1] + Math.sqrt(dx * dx + dy * dy + dz * dz));
      }
      var total = cum[cum.length - 1];
      if (total < 1e-4) throw new Error('[env-assets] centerline length is zero');
      var m = Math.max(2, Math.round(total / step) + 1);
      var out = [];
      var seg = 0;
      for (i = 0; i < m; i++) {
        var d = total * i / (m - 1);
        while (seg < clipped.length - 2 && cum[seg + 1] < d) seg++;
        var f2 = (d - cum[seg]) / ((cum[seg + 1] - cum[seg]) || 1);
        var A = clipped[seg], B = clipped[seg + 1];
        var px = lerp(A.x, B.x, f2), py = lerp(A.y, B.y, f2), pz = lerp(A.z, B.z, f2);
        var tx = lerp(A.tx || 0, B.tx || 0, f2), tz = lerp(A.tz || 0, B.tz || 0, f2);
        var tl = Math.sqrt(tx * tx + tz * tz);
        if (tl < 1e-5) { // fall back to finite difference
          var A2 = clipped[Math.max(0, seg - 1)], B2 = clipped[Math.min(clipped.length - 1, seg + 2)];
          tx = B2.x - A2.x; tz = B2.z - A2.z; tl = Math.sqrt(tx * tx + tz * tz) || 1;
        }
        tx /= tl; tz /= tl;
        out.push({ x: px, y: py, z: pz, tx: tx, tz: tz, rx: -tz, rz: tx, t: lerp(A.t, B.t, f2), s: d });
      }
      return { frames: out, length: total, tStart: tStart, tEnd: tEnd };
    }

    if (curve) {
      if (tStart === undefined) tStart = 0;
      if (tEnd === undefined) tEnd = 1;
      var curveLen = (typeof curve.getLength === 'function') ? curve.getLength() : 0;
      var span = Math.abs(tEnd - tStart);
      var len = curveLen * span;
      var cnt = Math.max(2, Math.round((len || 40) / step) + 1);
      var frames = [];
      for (i = 0; i < cnt; i++) {
        var u = tStart + (tEnd - tStart) * i / (cnt - 1);
        var uc = clamp(u, 0, 1);
        var p = curve.getPointAt(uc);
        var tg = curve.getTangentAt(uc);
        var ttx = tg.x, ttz = tg.z, l = Math.sqrt(ttx * ttx + ttz * ttz) || 1;
        ttx /= l; ttz /= l;
        frames.push({ x: p.x, y: p.y, z: p.z, tx: ttx, tz: ttz, rx: -ttz, rz: ttx, t: u, s: len * i / (cnt - 1) });
      }
      return { frames: frames, length: len, tStart: tStart, tEnd: tEnd };
    }
    throw new Error('[env-assets] resolveCenterline: pass {curve} (CatmullRomCurve3) or {samples:[{x,y,z,tx,tz,t}]}');
  }

  // frame lookup by arc-length s (clamped, linear extrapolation outside [0, L])
  function makeFrameAt(frames, length) {
    var n = frames.length;
    var ds = n > 1 ? length / (n - 1) : 1;
    return function (s) {
      if (s <= 0) {
        var f0 = frames[0], k = s / ds;
        return { x: f0.x + f0.tx * s, y: f0.y, z: f0.z + f0.tz * s, tx: f0.tx, tz: f0.tz, rx: f0.rx, rz: f0.rz, t: f0.t, s: s };
      }
      if (s >= length) {
        var f1 = frames[n - 1], e = s - length;
        return { x: f1.x + f1.tx * e, y: f1.y, z: f1.z + f1.tz * e, tx: f1.tx, tz: f1.tz, rx: f1.rx, rz: f1.rz, t: f1.t, s: s };
      }
      var fi = s / ds, i0 = Math.floor(fi), f = fi - i0;
      if (i0 >= n - 1) { i0 = n - 2; f = 1; }
      var a = frames[i0], b = frames[i0 + 1];
      var tx = lerp(a.tx, b.tx, f), tz = lerp(a.tz, b.tz, f), tl = Math.sqrt(tx * tx + tz * tz) || 1;
      tx /= tl; tz /= tl;
      return {
        x: lerp(a.x, b.x, f), y: lerp(a.y, b.y, f), z: lerp(a.z, b.z, f),
        tx: tx, tz: tz, rx: -tz, rz: tx, t: lerp(a.t, b.t, f), s: s
      };
    };
  }

  /* ------------------------------------------------------------------ *
   *  4. Material factories (fresh per call so the lead can tweak)
   * ------------------------------------------------------------------ */
  function makePineMaterial() {
    var T = getT();
    return new T.MeshStandardMaterial({
      color: 0xffffff, vertexColors: true, roughness: 0.88, metalness: 0.0,
      side: T.DoubleSide, flatShading: false
    });
  }
  function makeSnowMaterial() {
    var T = getT();
    return new T.MeshStandardMaterial({
      color: 0xffffff, map: makeSnowTexture(), vertexColors: true,
      roughness: 0.86, metalness: 0.0, side: T.DoubleSide
    });
  }
  function makeStoneMaterial() {
    var T = getT();
    return new T.MeshStandardMaterial({
      color: 0xffffff, map: makeStoneTexture(), vertexColors: true,
      roughness: 0.93, metalness: 0.02, flatShading: true, side: T.DoubleSide
    });
  }
  function makeRockMaterial() {
    var T = getT();
    return new T.MeshStandardMaterial({
      color: 0xffffff, map: makeRockTexture(), vertexColors: true,
      roughness: 0.94, metalness: 0.02, flatShading: true, side: T.DoubleSide
    });
  }
  function makeIceWallMaterial() {
    var T = getT();
    return new T.MeshStandardMaterial({
      color: 0xffffff, map: makeIceTexture(), vertexColors: true,
      // roughness raised from 0.34 -> 0.52 & metalness lowered: the glossy point-light highlight on
      // the upper walls near the entrance read as a near-white "bloom patch" (QA visual note 6).
      roughness: 0.52, metalness: 0.05, side: T.DoubleSide,
      emissive: new T.Color(0x1b5b74), emissiveMap: makeIceGlowTexture(), emissiveIntensity: 0.5
    });
  }
  function makeIceRibMaterial() {
    var T = getT();
    return new T.MeshStandardMaterial({
      color: 0xffffff, map: makeIceTexture(), vertexColors: true,
      roughness: 0.34, metalness: 0.14, side: T.DoubleSide,
      emissive: new T.Color(0x2a7d9e), emissiveMap: makeIceGlowTexture(), emissiveIntensity: 0.72
    });
  }
  function makeFloorMaterial() {
    var T = getT();
    return new T.MeshStandardMaterial({
      color: 0xffffff, map: makeIceTexture(), vertexColors: true,
      roughness: 0.58, metalness: 0.06, side: T.DoubleSide,
      emissive: new T.Color(0x123a4a), emissiveMap: makeIceGlowTexture(), emissiveIntensity: 0.3
    });
  }
  function makeWoodMaterial() {
    var T = getT();
    return new T.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.86, metalness: 0.0 });
  }
  function makeGoldMaterial() {
    var T = getT();
    return new T.MeshStandardMaterial({
      color: 0xd9b46c, roughness: 0.36, metalness: 0.55, side: T.DoubleSide,
      emissive: new T.Color(0x3a2a10), emissiveIntensity: 0.55
    });
  }

  /* ================================================================== *
   *  5. buildSnowTunnel
   * ================================================================== */
  function buildSnowTunnel(opts) {
    opts = opts || {};
    var T = getT();
    var tun = opts.tunnel || {};
    var W = Math.max(3.4, opts.halfWidth || tun.halfWidth || 3.4);   // clear half width (walls)
    var H = Math.max(5.2, opts.height || tun.height || 5.2);        // clear height at crown
    var spring = Math.min(opts.springHeight || 2.4, H - 1.2);       // spring line of the arch
    var b = H - spring;
    var skirtDepth = opts.skirtDepth === undefined ? 3.2 : opts.skirtDepth; // hill feet below trail level
    var cl = resolveCenterline({
      curve: opts.curve, samples: opts.samples, tunnel: opts.tunnel,
      tStart: opts.tStart, tEnd: opts.tEnd, step: opts.step || 0.9
    });
    var frames = cl.frames, L = cl.length;
    var frameAt = makeFrameAt(frames, L);
    var seed = opts.seed || 2025;

    var group = new T.Group();
    group.name = 'SnowTunnel';

    // material slots
    var snowMat = opts.snowMaterial || makeSnowMaterial();
    var rockMat = opts.rockMaterial || makeRockMaterial();
    var stoneMat = opts.stoneMaterial || makeStoneMaterial();
    var iceMat = opts.iceMaterial || makeIceWallMaterial();
    var ribMat = opts.ribMaterial || makeIceRibMaterial();
    var floorMat = opts.floorMaterial || makeFloorMaterial();
    var woodMat = opts.woodMaterial || makeWoodMaterial();
    var goldMat = opts.goldMaterial || makeGoldMaterial();
    var labelTex = makeSignTexture(opts.signText, opts.signSubtitle);
    var signMat = opts.signMaterial || new T.MeshStandardMaterial({
      map: labelTex, emissive: 0xffffff, emissiveMap: labelTex, emissiveIntensity: 0.55,
      roughness: 0.62, metalness: 0.0, side: T.DoubleSide
    });
    var iceSpikeMat = new T.MeshStandardMaterial({
      color: 0xffffff, vertexColors: true, roughness: 0.12, metalness: 0.25,
      emissive: new T.Color(0x2a6f8a), emissiveIntensity: 0.6, side: T.DoubleSide
    });
    var lanternMat = new T.MeshBasicMaterial({ vertexColors: true });

    // geometry accumulators (one draw call per slot)
    var snowGeo = new Geo();   // outer hill shell + facade snow caps + rock snow caps
    var stoneGeo = new Geo();  // portal walls, voussoirs, pilasters (masonry texture)
    var rockGeo = new Geo();   // rock outcrops on the hill (strata texture)
    var innerGeo = new Geo();  // interior arch walls
    var floorGeo = new Geo();  // icy floor + snow berms
    var ribGeo = new Geo();    // radial ice ribs
    var woodGeo = new Geo();   // brackets, sign frame
    var goldGeo = new Geo();   // snowflake emblems
    var signGeo = new Geo();   // sign planes (uv 0..1)
    var lanterns = [];         // world positions of lantern glass
    var glowPts = [];          // {x,y,z, r,g,b}
    var icicles = [];          // {x,y,z, rot, rs, len}
    var lights = [];

    // ---- world helpers
    function wpos(f, u, v, w) { // u lateral (+right), v up, w along tangent
      return { x: f.x + f.rx * u + f.tx * (w || 0), y: f.y + v, z: f.z + f.rz * u + f.tz * (w || 0) };
    }
    function pushV(g, p, uu, vv, c) { g.v(p.x, p.y, p.z, uu, vv, c[0], c[1], c[2]); }
    function addBox(g, fw, u0, u1, v0, v1, w0, w1, col, uvS, skipBack) {
      // fw(u,v,w) -> {x,y,z}; builds an axis-aligned box in facade-local space
      var faces = [
        { n: [0, 0, 1], pts: [[u0, v0, w1], [u1, v0, w1], [u1, v1, w1], [u0, v1, w1]], uv: [[0, 0], [1, 0], [1, 1], [0, 1]] },
        { n: [0, 0, -1], pts: [[u0, v0, w0], [u0, v1, w0], [u1, v1, w0], [u1, v0, w0]], uv: [[0, 0], [0, 1], [1, 1], [1, 0]], skip: skipBack },
        { n: [1, 0, 0], pts: [[u1, v0, w0], [u1, v1, w0], [u1, v1, w1], [u1, v0, w1]], uv: [[0, 0], [0, 1], [1, 1], [1, 0]] },
        { n: [-1, 0, 0], pts: [[u0, v0, w0], [u0, v0, w1], [u0, v1, w1], [u0, v1, w0]], uv: [[0, 0], [1, 0], [1, 1], [0, 1]] },
        { n: [0, 1, 0], pts: [[u0, v1, w0], [u0, v1, w1], [u1, v1, w1], [u1, v1, w0]], uv: [[0, 0], [1, 0], [1, 1], [0, 1]] },
        { n: [0, -1, 0], pts: [[u0, v0, w0], [u1, v0, w0], [u1, v0, w1], [u0, v0, w1]], uv: [[0, 0], [1, 0], [1, 1], [0, 1]] }
      ];
      for (var k = 0; k < faces.length; k++) {
        if (faces[k].skip) continue;
        var base = g.n;
        for (var j = 0; j < 4; j++) {
          var p = faces[k].pts[j], uv = faces[k].uv[j];
          var pp = fw(p[0], p[1], p[2]);
          g.v(pp.x, pp.y, pp.z, (p[0] + p[2] * 0.3) * (uvS || 1), (p[1] + p[2] * 0.2) * (uvS || 1), col[0], col[1], col[2]);
        }
        g.quad(base, base + 1, base + 2, base + 3);
      }
    }

    // ---- inner arch profile: left foot -> left spring -> arch -> right spring -> right foot
    var prof = [];
    (function () {
      var j, i;
      for (j = 0; j <= 3; j++) prof.push({ u: -W, v: spring * j / 3, kind: 'wall' });
      for (i = 1; i <= 20; i++) { var a = Math.PI * (1 - i / 20); prof.push({ u: W * Math.cos(a), v: spring + b * Math.sin(a), kind: 'arch' }); }
      for (j = 1; j <= 3; j++) prof.push({ u: W, v: spring * (1 - j / 3), kind: 'wall' });
    })();
    var NP = prof.length;

    // ================= 5.1 interior walls =================
    (function () {
      var s0 = -0.5, s1 = L + 0.5, nS = Math.max(4, Math.round((s1 - s0) / 0.9) + 1);
      var base = innerGeo.n;
      var stoneA = lin(0x5a657c), iceA = lin(0xc4e2f8), iceB = lin(0xeaf6ff), frost = lin(0xf2f7ff);
      for (var i = 0; i < nS; i++) {
        var s = s0 + (s1 - s0) * i / (nS - 1);
        var f = frameAt(s);
        for (var j = 0; j < NP; j++) {
          var P = prof[j];
          var p = wpos(f, P.u, P.v, 0);
          var n1 = vnoise(s * 0.55 + 3.1, j * 0.37 + 1.0);
          var n2 = vnoise(s * 1.3 + 11.0, j * 0.9 + seed * 0.01);
          var iceT = smoothstep(0.9, 2.5, P.v + (n1 - 0.5) * 0.9);
          var stoneC = [0.15 + 0.11 * n1, 0.19 + 0.12 * n1, 0.29 + 0.14 * n1];
          var iceC = mix3([0.34, 0.52, 0.66], [0.66, 0.84, 0.95], 0.25 + 0.65 * n2);
          var c = mix3(stoneC, iceC, iceT);
          var footT = 1 - smoothstep(0.0, 0.9, P.v);
          c = mix3(c, [0.60, 0.68, 0.82], footT * 0.5);
          // faint blue shadow band under the spring line
          c = mix3(c, [0.07, 0.12, 0.21], (1 - smoothstep(2.3, 3.1, P.v)) * smoothstep(1.0, 2.1, P.v) * 0.35);
          innerGeo.v(p.x, p.y, p.z, s / 3.0, j / (NP - 1) * 6.0, c[0], c[1], c[2]);
        }
      }
      for (i = 0; i < nS - 1; i++) for (j = 0; j < NP - 1; j++) {
        var a = base + i * NP + j, b2 = base + (i + 1) * NP + j, c2 = base + (i + 1) * NP + j + 1, d = base + i * NP + j + 1;
        innerGeo.quad(a, b2, c2, d);
      }
    })();

    // ================= 5.2 floor + snow berms =================
    (function () {
      var s0 = -0.5, s1 = L + 0.5, nS = Math.max(4, Math.round((s1 - s0) / 0.9) + 1);
      var us = [-(W + 0.35), -(W + 0.05), -(W - 0.35), -(W - 0.9), 0, W - 0.9, W - 0.35, W + 0.05, W + 0.35];
      var vs = [0.55, 0.34, 0.12, 0.03, 0.0, 0.03, 0.12, 0.34, 0.55];
      var NU = us.length;
      var base = floorGeo.n;
      var iceC = lin(0x3f5670), snowC = lin(0x93a2bc), blueC = lin(0x2a3c58);
      for (var i = 0; i < nS; i++) {
        var s = s0 + (s1 - s0) * i / (nS - 1);
        var f = frameAt(s);
        for (var j = 0; j < NU; j++) {
          var p = wpos(f, us[j], vs[j] + 0.015, 0);
          var n1 = vnoise(s * 0.8 + 2.0, j * 0.6);
          var edgeT = smoothstep(0.15, 0.9, Math.abs(us[j]) / W);
          var c = mix3(mix3(iceC, blueC, 0.3 + 0.4 * n1), snowC, edgeT * (0.65 + 0.25 * n1));
          // polished icy centre track
          c = mix3(c, [0.22, 0.32, 0.46], (1 - edgeT) * 0.45 * n1);
          floorGeo.v(p.x, p.y, p.z, s / 2.8, j * 0.5, c[0], c[1], c[2]);
        }
      }
      for (i = 0; i < nS - 1; i++) for (j = 0; j < NU - 1; j++) {
        var a = base + i * NU + j, b2 = base + (i + 1) * NU + j, c2 = base + (i + 1) * NU + j + 1, d = base + i * NU + j + 1;
        floorGeo.quad(a, b2, c2, d);
      }
    })();

    // ================= 5.3 radial ice ribs =================
    (function () {
      var ribCount = Math.max(3, Math.floor((L - 2.6) / 4.4));
      var ribC = lin(0xbfe0f6), ribD = lin(0x6fa6cc);
      for (var r = 0; r < ribCount; r++) {
        var s = 1.5 + (L - 3.0) * (ribCount === 1 ? 0.5 : r / (ribCount - 1));
        var f = frameAt(s);
        var NS = 20, base = ribGeo.n;
        for (var i = 0; i <= NS; i++) {
          var t = i / NS;
          var alpha = Math.PI * (0.995 - 0.99 * t);
          var cx = Math.cos(alpha), sy = Math.sin(alpha);
          var pu = W * cx, pv = spring + b * sy;
          // outward normal of the ellipse
          var nx = b * cx, ny = W * sy, nl = Math.sqrt(nx * nx + ny * ny) || 1;
          nx /= nl; ny /= nl;
          // tangent along the arch (increasing alpha -> left to right over the top is -alpha; just use a perpendicular)
          var tx = -ny, ty = nx;
          var env = Math.pow(Math.sin(Math.PI * t), 0.65);
          var prot = 0.02 + 0.40 * env;
          var halfW = 0.04 + 0.20 * Math.pow(Math.sin(Math.PI * t), 0.35);
          for (var k = -1; k <= 1; k++) {
            var off = k === 0 ? prot : 0.05;
            var uu = pu + tx * (k * halfW) - nx * off;
            var vv = pv + ty * (k * halfW) - ny * off;
            var p = wpos(f, uu, vv, 0);
            var nn = vnoise(s * 1.1 + r * 3.3, t * 5.0 + k);
            var c = mix3(ribD, ribC, 0.35 + 0.55 * nn);
            ribGeo.v(p.x, p.y, p.z, t * 5.0, s / 2.0, c[0], c[1], c[2]);
          }
        }
        for (i = 0; i < NS; i++) for (var kk = 0; kk < 2; kk++) {
          var a0 = base + i * 3 + kk, b0 = base + (i + 1) * 3 + kk, c0 = base + (i + 1) * 3 + kk + 1, d0 = base + i * 3 + kk + 1;
          ribGeo.quad(a0, b0, c0, d0);
        }
      }
    })();

    // ================= 5.4 outer hill shell =================
    var hill = (function () {
      var s0 = -0.4, s1 = L + 0.4;
      var rampL = 4.0;
      var He = 6.95, We = 4.85;              // end ring (inside the portal wall)
      // defaults match route-spec TUNNEL.ridge: halfWidth 11, halfLength 21, height 11 above terrain.
      // (footprint at mid-span: x ≈ -35 ± 12, z ≈ -158 .. -197; top ≈ trail y + 11.6)
      var Hfull = opts.hillHeight || 11.6;
      var Wlfull = opts.hillWidthLeft || 11.6, Wrfull = opts.hillWidthRight || 12.8;
      var P = 2.2, Q = 1.2;
      function shapeAt(s) {
        var e = Math.min(smoothstep(0, rampL, s - s0), smoothstep(0, rampL, s1 - s));
        var lump = 1 + 0.10 * Math.sin(s * 0.20 + 0.7) + 0.05 * Math.sin(s * 0.43 + 2.3);
        return {
          e: e,
          H: He + (Hfull * lump - He) * e,
          Wl: We + (Wlfull * (1 + 0.10 * Math.sin(s * 0.16 + 1.1)) - We) * e,
          Wr: We + (Wrfull * (1 + 0.08 * Math.sin(s * 0.19 + 0.4)) - We) * e,
          shift: e * (2.6 * Math.sin(s * 0.13 + 0.5) + 1.1 * Math.sin(s * 0.31 + 1.9))
        };
      }
      function point(s, theta) {
        var p = shapeAt(s);
        var c = Math.cos(theta), ac = Math.abs(c);
        var shape = Math.pow(Math.max(0, 1 - Math.pow(ac, P)), Q);
        var u = (c > 0 ? -p.Wl * c : -p.Wr * c) + p.shift;
        var v = p.H * shape - skirtDepth * (1 - shape);
        // wind-sculpted ribs + sastrugi lumps (fade out at feet and ends)
        var env = smoothstep(0.02, 0.30, shape) * smoothstep(0, 0.35, p.e);
        var rib = 0.042 * Math.sin(7 * theta + 0.55 * Math.sin(s * 0.33) + s * 0.11) + 0.022 * Math.sin(13 * theta + 1.7 * Math.sin(s * 0.21 + 1.0) + 2.0);
        var lumpN = (vnoise(s * 0.33, theta * 3.1 + 5.0) - 0.5) * 0.11 + (vnoise(s * 0.9 + 3.0, theta * 7.0 + 2.0) - 0.5) * 0.05;
        var rad = 1 + (rib * 0.75 + lumpN * 0.65) * env;
        u = p.shift + (u - p.shift) * rad;
        v = (v + skirtDepth) * rad - skirtDepth;
        var f = frameAt(s);
        return { x: f.x + f.rx * u, y: f.y + v, z: f.z + f.rz * u, f: f, shape: shape };
      }
      // shell grid
      var NS = Math.max(8, Math.round((s1 - s0) / 0.85) + 1), NT = 52;
      var base = snowGeo.n;
      var snowLo = lin(0xb4c4e2), snowHi = lin(0xf6f9ff), crust = lin(0xd4e0f4);
      for (var i = 0; i < NS; i++) {
        var s = s0 + (s1 - s0) * i / (NS - 1);
        for (var j = 0; j <= NT; j++) {
          var th = Math.PI * j / NT;
          var pt = point(s, th);
          var n = fbm(s * 0.45 + 2.0, th * 4.0 + 1.0, 3);
          var n2 = fbm(s * 1.7 + 7.0, th * 11.0, 2);
          var crest = pt.shape;
          var c = mix3(snowLo, snowHi, clamp(0.30 + 0.72 * n - 0.28 * (1 - crest), 0, 1));
          c = mix3(c, crust, n2 * 0.22);
          // light dusting of blue in the deep hollows near the feet
          c = mix3(c, lin(0x8fa4c8), (1 - smoothstep(0.05, 0.4, crest)) * 0.35);
          snowGeo.v(pt.x, pt.y, pt.z, s / 7.0, th * 2.2, c[0], c[1], c[2]);
        }
      }
      for (i = 0; i < NS - 1; i++) for (j = 0; j < NT; j++) {
        var a = base + i * (NT + 1) + j, b2 = base + (i + 1) * (NT + 1) + j, c2 = base + (i + 1) * (NT + 1) + j + 1, d = base + i * (NT + 1) + j + 1;
        snowGeo.quad(a, b2, c2, d);
      }
      return { point: point, s0: s0, s1: s1, shapeAt: shapeAt };
    })();

    // ================= 5.5 rock outcrops on the hill (strata patches + snow caps) =================
    (function () {
      var rockA = lin(0x3a4458), rockB = lin(0x5b6478), rockC = lin(0x7a8398);
      var snowEdge = lin(0xc9d6ee), snowTop = lin(0xf7faff);
      function addOutcrop(s, theta, len, height, width, sd) {
        var eps = 0.14;
        var Pt = hill.point(s, theta), Pa = hill.point(s + eps, theta), Pb = hill.point(s - eps, theta);
        var Pc = hill.point(s, theta + 0.012), Pd = hill.point(s, theta - 0.012);
        var dsx = Pa.x - Pb.x, dsy = Pa.y - Pb.y, dsz = Pa.z - Pb.z;
        var dtx = Pc.x - Pd.x, dty = Pc.y - Pd.y, dtz = Pc.z - Pd.z;
        var nx = dty * dsz - dtz * dsy, ny = dtz * dsx - dtx * dsz, nz = dtx * dsy - dty * dsx;
        var nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1; nx /= nl; ny /= nl; nz /= nl;
        var xl = Math.sqrt(dsx * dsx + dsy * dsy + dsz * dsz) || 1;
        var Xx = dsx / xl, Xy = dsy / xl, Xz = dsz / xl;
        var Zx = Xy * nz - Xz * ny, Zy = Xz * nx - Xx * nz, Zz = Xx * ny - Xy * nx;
        var zl = Math.sqrt(Zx * Zx + Zy * Zy + Zz * Zz) || 1; Zx /= zl; Zy /= zl; Zz /= zl;
        var ox = Pt.x + nx * 0.42, oy = Pt.y + ny * 0.42, oz = Pt.z + nz * 0.42;
        var lon = 14, lat = 8, base = rockGeo.n, i, j;
        for (j = 0; j <= lat; j++) {
          var psi = -Math.PI / 2 + Math.PI * j / lat, cp = Math.cos(psi), sp = Math.sin(psi);
          for (i = 0; i <= lon; i++) {
            var phi = 2 * Math.PI * i / lon;
            var rx = cp * Math.cos(phi), ry = sp, rz = cp * Math.sin(phi);
            var layer = Math.sin(ry * 6.5 + Math.sin(phi * 2.0 + sd * 0.7) * 0.9 + sd * 1.3);
            var nz1 = vnoise(i * 0.8 + sd * 3.1, j * 0.7 + sd * 1.7);
            var rr = 1 + 0.17 * layer + 0.16 * (nz1 - 0.5) + 0.08 * Math.sin(phi * 3.0 + sd);
            var lx = rx * len * 0.5 * rr, ly = ry * height * 0.5 * rr, lz = rz * width * 0.5 * rr;
            var wx = ox + Xx * lx + nx * ly + Zx * lz;
            var wy = oy + Xy * lx + ny * ly + Zy * lz;
            var wz = oz + Xz * lx + nz * ly + Zz * lz;
            var band = 0.5 + 0.5 * Math.sin(ry * 6.5 + sd * 1.3);
            var shade = 0.62 + 0.32 * nz1 + 0.14 * band;
            var c = mix3(mix3(rockA, rockB, nz1), rockC, band * 0.45);
            c = mul3(c, shade);
            // snow dusting on the upper faces (no separate cap mesh -> no "donut" rim)
            var frost = smoothstep(0.12, 0.66, ry) * (0.6 + 0.4 * nz1);
            c = mix3(c, [0.90, 0.94, 1.0], clamp(frost * 0.95, 0, 0.94));
            // planar UVs: strata bands run across the rock face instead of concentric rings
            rockGeo.v(wx, wy, wz, lx * 0.55 + sd * 0.13, ly * 0.85 + 0.4, c[0], c[1], c[2]);
          }
        }
        for (j = 0; j < lat; j++) for (i = 0; i < lon; i++) {
          var a = base + j * (lon + 1) + i, b2 = base + (j + 1) * (lon + 1) + i, c2 = base + (j + 1) * (lon + 1) + i + 1, d2 = base + j * (lon + 1) + i + 1;
          rockGeo.quad(a, b2, c2, d2);
        }
      }
      var defs = [
        { f: 0.11, th: 0.24, len: 5.6, h: 3.0, w: 2.6, sd: 11 },
        { f: 0.22, th: 0.71, len: 5.0, h: 2.6, w: 2.4, sd: 23 },
        { f: 0.35, th: 0.22, len: 5.2, h: 2.8, w: 2.4, sd: 31 },
        { f: 0.49, th: 0.73, len: 6.0, h: 3.1, w: 2.8, sd: 43 },
        { f: 0.62, th: 0.25, len: 4.8, h: 2.6, w: 2.2, sd: 53 },
        { f: 0.75, th: 0.70, len: 5.4, h: 2.9, w: 2.5, sd: 61 },
        { f: 0.88, th: 0.23, len: 5.0, h: 2.7, w: 2.3, sd: 71 }
      ];
      for (var d = 0; d < defs.length; d++) {
        var dd = defs[d];
        addOutcrop(L * dd.f, dd.th * Math.PI, dd.len, dd.h, dd.w, dd.sd);
      }
    })();

    // ================= 5.6 portal facades =================
    var facadeFW = 5.4, facadeTop = 8.7, facadeDeep = -2.4;
    function topV(u) { return facadeTop - 0.9 * Math.pow(Math.abs(u) / facadeFW, 2.0); }
    function archH(u) { return spring + b * Math.sqrt(Math.max(0, 1 - (u * u) / (W * W))); }
    function arch2D(a) { return { u: W * Math.cos(a), v: spring + b * Math.sin(a) }; }
    function archOut(a) { var cx = Math.cos(a), sy = Math.sin(a); var nx = b * cx, ny = W * sy, l = Math.sqrt(nx * nx + ny * ny) || 1; return { u: nx / l, v: ny / l }; }

    function addSnowflake(g, fw, cu, cv, cw, radius, col) {
      var w = cw;
      for (var k = 0; k < 6; k++) {
        var a = k * Math.PI / 3 + Math.PI / 6;
        var dx = Math.cos(a), dy = Math.sin(a), px = -dy, py = dx;
        var pts = [
          [cu, cv],
          [cu + dx * radius * 0.45 + px * radius * 0.13, cv + dy * radius * 0.45 + py * radius * 0.13],
          [cu + dx * radius, cv + dy * radius],
          [cu + dx * radius * 0.45 - px * radius * 0.13, cv + dy * radius * 0.45 - py * radius * 0.13]
        ];
        var base = g.n;
        for (var q = 0; q < 4; q++) { var p = fw(pts[q][0], pts[q][1], w); g.v(p.x, p.y, p.z, 0, 0, col[0], col[1], col[2]); }
        g.quad(base, base + 1, base + 2, base + 3);
      }
      var bc = fw(cu, cv, w + 0.01);
      var ci = g.v(bc.x, bc.y, bc.z, 0, 0, col[0], col[1], col[2]);
      for (var kk = 0; kk < 6; kk++) {
        var a1 = kk * Math.PI / 3, a2 = (kk + 1) * Math.PI / 3;
        var p1 = fw(cu + Math.cos(a1) * radius * 0.22, cv + Math.sin(a1) * radius * 0.22, w + 0.01);
        var p2 = fw(cu + Math.cos(a2) * radius * 0.22, cv + Math.sin(a2) * radius * 0.22, w + 0.01);
        var i1 = g.v(p1.x, p1.y, p1.z, 0, 0, col[0], col[1], col[2]);
        var i2 = g.v(p2.x, p2.y, p2.z, 0, 0, col[0], col[1], col[2]);
        g.tri(ci, i1, i2);
      }
    }

    function addFacade(f, dir) {
      // dir = -1 at the entrance (outward = -tangent), +1 at the exit
      function fw(u, v, w) {
        var ww = dir * w;
        return { x: f.x + f.rx * u + f.tx * ww, y: f.y + v, z: f.z + f.rz * u + f.tz * ww };
      }
      var stoneA = lin(0x8b96aa), stoneB = lin(0xc6d0e0), stoneC = lin(0x5f6a7e);
      var stoneShade = function (u, v, k) {
        var n = vnoise(u * 0.9 + 4.0 + seed, v * 0.9 + 1.5 + (k || 0));
        var sh = 0.82 + 0.34 * n + 0.08 * Math.sin(u * 2.1 + v * 0.6);
        var c = mix3(mix3(stoneC, stoneA, 0.35 + 0.5 * n), stoneB, 0.25 * n);
        c = mul3(c, sh);
        c = mix3(c, [0.80, 0.84, 0.93], smoothstep(5.5, 8.6, v) * 0.30);
        return c;
      };
      // ---- wall face panels (piers + spandrel)
      function panel(u0, u1, cols, rows, bottomFn, topFn) {
        var base = stoneGeo.n;
        for (var i = 0; i <= cols; i++) {
          var u = u0 + (u1 - u0) * i / cols;
          var vb = bottomFn(u), vt = topFn(u);
          for (var j = 0; j <= rows; j++) {
            var v = vb + (vt - vb) * j / rows;
            var p = fw(u, v, 0.42);
            var c = stoneShade(u, v);
            stoneGeo.v(p.x, p.y, p.z, u / 2.6, v / 2.6, c[0], c[1], c[2]);
          }
        }
        for (i = 0; i < cols; i++) for (j = 0; j < rows; j++) {
          var a = base + i * (rows + 1) + j, b2 = base + (i + 1) * (rows + 1) + j, c2 = base + (i + 1) * (rows + 1) + j + 1, d = base + i * (rows + 1) + j + 1;
          stoneGeo.quad(a, b2, c2, d);
        }
      }
      panel(-facadeFW, -W, 7, 14, function () { return facadeDeep; }, topV);
      panel(W, facadeFW, 7, 14, function () { return facadeDeep; }, topV);
      panel(-W, W, 16, 8, archH, topV);

      // ---- wall thickness bands (top + sides), buried into the hill
      (function () {
        var i, j, base;
        // top band
        base = stoneGeo.n;
        var NU = 18;
        for (i = 0; i <= NU; i++) {
          var u = -facadeFW + 2 * facadeFW * i / NU, v = topV(u);
          for (j = 0; j <= 2; j++) {
            var w = j === 0 ? 0.42 : (j === 1 ? -0.05 : -0.8);
            var p = fw(u, v, w);
            var c = mul3(stoneC, 0.75 + 0.25 * j);
            stoneGeo.v(p.x, p.y, p.z, u / 2.6, w, c[0] * 1.25, c[1] * 1.25, c[2] * 1.25);
          }
        }
        for (i = 0; i < NU; i++) for (j = 0; j < 2; j++) {
          var a = base + i * 3 + j, b2 = base + (i + 1) * 3 + j, c2 = base + (i + 1) * 3 + j + 1, d = base + i * 3 + j + 1;
          stoneGeo.quad(a, b2, c2, d);
        }
        // side bands
        for (var side = -1; side <= 1; side += 2) {
          base = stoneGeo.n;
          var NV = 10;
          for (i = 0; i <= NV; i++) {
            var vv = facadeDeep + (topV(side * facadeFW) - facadeDeep) * i / NV;
            for (j = 0; j <= 2; j++) {
              var ww = j === 0 ? 0.42 : (j === 1 ? -0.05 : -0.8);
              var pp = fw(side * facadeFW, vv, ww);
              var cc = mul3(stoneC, 0.7 + 0.25 * j);
              stoneGeo.v(pp.x, pp.y, pp.z, vv / 2.6, ww, cc[0] * 1.25, cc[1] * 1.25, cc[2] * 1.25);
            }
          }
          for (i = 0; i < NV; i++) for (j = 0; j < 2; j++) {
            var a2 = base + i * 3 + j, b3 = base + (i + 1) * 3 + j, c3 = base + (i + 1) * 3 + j + 1, d3 = base + i * 3 + j + 1;
            stoneGeo.quad(a2, b3, c3, d3);
          }
        }
      })();

      // ---- carved voussoirs + keystone around the arch
      (function () {
        var NV = 11;
        for (var k = 0; k < NV; k++) {
          var a0 = Math.PI * (k + 0.045) / NV, a1 = Math.PI * (k + 1 - 0.045) / NV;
          var isKey = (k === (NV - 1) / 2);
          var r0 = 0.07, r1 = isKey ? 1.46 : 1.16;
          var wf = isKey ? 0.74 : 0.62;
          var shade = 0.80 + 0.30 * hash1(k * 7.3 + seed * 0.7) + (isKey ? 0.14 : 0);
          var baseC = mul3(mix3(stoneA, stoneB, 0.35 + 0.4 * hash1(k * 3.1)), shade);
          var topC = mix3(baseC, [0.86, 0.90, 0.98], 0.42);
          var NA = 3, i, j, base;
          // front face
          base = stoneGeo.n;
          for (i = 0; i <= NA; i++) {
            var al = a0 + (a1 - a0) * i / NA;
            var P = arch2D(al), Nn = archOut(al);
            for (j = 0; j <= 1; j++) {
              var r = j === 0 ? r0 : r1;
              var u = P.u + Nn.u * r, v = P.v + Nn.v * r;
              var p = fw(u, v, wf);
              var c = j === 1 ? mix3(baseC, topC, 0.55) : baseC;
              stoneGeo.v(p.x, p.y, p.z, u / 2.2 + k * 0.17, v / 2.2, c[0], c[1], c[2]);
            }
          }
          for (i = 0; i < NA; i++) { var a = base + i * 2, b2 = base + (i + 1) * 2, c2 = base + (i + 1) * 2 + 1, d = base + i * 2 + 1; stoneGeo.quad(a, b2, c2, d); }
          // outer edge (r1) from wf back to 0.42
          base = stoneGeo.n;
          for (i = 0; i <= NA; i++) {
            var al2 = a0 + (a1 - a0) * i / NA, P2 = arch2D(al2), N2 = archOut(al2);
            var u2 = P2.u + N2.u * r1, v2 = P2.v + N2.v * r1;
            var pA = fw(u2, v2, wf), pB = fw(u2, v2, 0.42);
            stoneGeo.v(pA.x, pA.y, pA.z, i * 0.4, 0, topC[0], topC[1], topC[2]);
            var cc = mul3(baseC, 0.82);
            stoneGeo.v(pB.x, pB.y, pB.z, i * 0.4, 0.4, cc[0], cc[1], cc[2]);
          }
          for (i = 0; i < NA; i++) { var e0 = base + i * 2, e1 = base + (i + 1) * 2, e2 = base + (i + 1) * 2 + 1, e3 = base + i * 2 + 1; stoneGeo.quad(e0, e1, e2, e3); }
          // inner edge (r0) + end faces
          for (var end = 0; end < 2; end++) {
            var al3 = end === 0 ? a0 : a1, P3 = arch2D(al3), N3 = archOut(al3);
            var q0 = fw(P3.u + N3.u * r0, P3.v + N3.v * r0, wf), q1 = fw(P3.u + N3.u * r1, P3.v + N3.v * r1, wf);
            var q2 = fw(P3.u + N3.u * r1, P3.v + N3.v * r1, 0.42), q3 = fw(P3.u + N3.u * r0, P3.v + N3.v * r0, 0.42);
            var cE = mul3(baseC, 0.72);
            var ib = stoneGeo.n;
            stoneGeo.v(q0.x, q0.y, q0.z, 0, 0, baseC[0], baseC[1], baseC[2]);
            stoneGeo.v(q1.x, q1.y, q1.z, 0.4, 0, baseC[0], baseC[1], baseC[2]);
            stoneGeo.v(q2.x, q2.y, q2.z, 0.4, 0.4, cE[0], cE[1], cE[2]);
            stoneGeo.v(q3.x, q3.y, q3.z, 0, 0.4, cE[0], cE[1], cE[2]);
            stoneGeo.quad(ib, ib + 1, ib + 2, ib + 3);
          }
          // inner edge strip (r0) from wf back to 0.42
          base = stoneGeo.n;
          for (i = 0; i <= NA; i++) {
            var al4 = a0 + (a1 - a0) * i / NA, P4 = arch2D(al4), N4 = archOut(al4);
            var u4 = P4.u + N4.u * r0, v4 = P4.v + N4.v * r0;
            var pC = fw(u4, v4, wf), pD = fw(u4, v4, 0.42);
            var cc2 = mul3(baseC, 0.78);
            stoneGeo.v(pC.x, pC.y, pC.z, i * 0.4, 0, cc2[0], cc2[1], cc2[2]);
            stoneGeo.v(pD.x, pD.y, pD.z, i * 0.4, 0.4, mul3(cc2, 0.8)[0], mul3(cc2, 0.8)[1], mul3(cc2, 0.8)[2]);
          }
          for (i = 0; i < NA; i++) { var g0 = base + i * 2, g1 = base + (i + 1) * 2, g2 = base + (i + 1) * 2 + 1, g3 = base + i * 2 + 1; stoneGeo.quad(g0, g1, g2, g3); }
        }
      })();

      // ---- pilasters (jamb blocks) + plinths
      (function () {
        var blocks = [[-2.4, -0.2], [-0.08, 1.12], [1.24, 2.36]];
        for (var side = -1; side <= 1; side += 2) {
          for (var k = 0; k < blocks.length; k++) {
            var u0 = side > 0 ? W + 0.07 : -(W + 0.86), u1 = side > 0 ? W + 0.86 : -(W + 0.07);
            var shade = 0.82 + 0.3 * hash1(k * 5.1 + side * 2.3 + seed);
            var col = mul3(mix3(stoneA, stoneB, 0.35 + 0.3 * hash1(k * 2.7 + side)), shade);
            addBox(stoneGeo, fw, u0, u1, blocks[k][0], blocks[k][1], 0.42, 0.62, col, 1.0, true);
          }
          var pl = mul3(mix3(stoneA, stoneC, 0.4), 0.9);
          var pu0 = side > 0 ? W + 0.07 : -(W + 1.38), pu1 = side > 0 ? W + 1.38 : -(W + 0.07);
          addBox(stoneGeo, fw, pu0, pu1, -2.4, -0.22, 0.42, 0.86, pl, 1.0, true);
          // snow mound on the plinth
          var mb = snowGeo.n;
          var mc = mix3(lin(0xc9d6ee), lin(0xf7faff), 0.6);
          for (var i = 0; i <= 5; i++) {
            var uu = pu0 + (pu1 - pu0) * i / 5;
            for (var j = 0; j <= 2; j++) {
              var ww = 0.5 + 0.36 * j / 2;
              var vv = -0.22 + 0.10 * Math.sin(Math.PI * j / 2) + 0.04 * Math.sin(i * 1.7 + side);
              var pp = fw(uu, vv, ww);
              snowGeo.v(pp.x, pp.y, pp.z, uu / 2.0, ww, mc[0], mc[1], mc[2]);
            }
          }
          for (i = 0; i < 5; i++) for (j = 0; j < 2; j++) {
            var a = mb + i * 3 + j, b2 = mb + (i + 1) * 3 + j, c2 = mb + (i + 1) * 3 + j + 1, d = mb + i * 3 + j + 1;
            snowGeo.quad(a, b2, c2, d);
          }
        }
      })();

      // ---- sign plaque + wooden frame + gold snowflakes
      (function () {
        // sign plane
        var sb = signGeo.n;
        var su0 = -2.3, su1 = 2.3, sv0 = 6.62, sv1 = 7.77, sw = 0.66;
        var q = [[su0, sv0, 0, 0], [su1, sv0, 1, 0], [su1, sv1, 1, 1], [su0, sv1, 0, 1]];
        for (var i = 0; i < 4; i++) { var p = fw(q[i][0], q[i][1], sw); signGeo.v(p.x, p.y, p.z, q[i][2], q[i][3], 1, 1, 1); }
        signGeo.quad(sb, sb + 1, sb + 2, sb + 3);
        // frame beams (wood)
        var wc = lin(0x5a4430), wc2 = lin(0x3a2b1e);
        addBox(woodGeo, fw, -2.58, 2.58, 7.80, 7.98, 0.52, 0.74, wc, 1.0);
        addBox(woodGeo, fw, -2.58, 2.58, 6.41, 6.59, 0.52, 0.74, wc2, 1.0);
        addBox(woodGeo, fw, -2.58, -2.34, 6.41, 7.98, 0.52, 0.74, wc, 1.0);
        addBox(woodGeo, fw, 2.34, 2.58, 6.41, 7.98, 0.52, 0.74, wc, 1.0);
        // snow strip on the top beam
        var mb = snowGeo.n, mc = lin(0xf4f8ff), mc2 = lin(0xc6d3ec);
        for (i = 0; i <= 8; i++) {
          var uu = -2.64 + 5.28 * i / 8;
          for (var j = 0; j <= 2; j++) {
            var ww = j === 0 ? 0.48 : (j === 1 ? 0.66 : 0.84);
            var vv = 8.02 + (j === 1 ? 0.12 + 0.04 * Math.sin(i * 1.9) : 0.02);
            var pp = fw(uu, vv, ww);
            var c = mix3(mc2, mc, j === 1 ? 0.9 : 0.45);
            snowGeo.v(pp.x, pp.y, pp.z, uu / 2.0, ww * 2, c[0], c[1], c[2]);
          }
        }
        for (i = 0; i < 8; i++) for (j = 0; j < 2; j++) {
          var a = mb + i * 3 + j, b2 = mb + (i + 1) * 3 + j, c2 = mb + (i + 1) * 3 + j + 1, d = mb + i * 3 + j + 1;
          snowGeo.quad(a, b2, c2, d);
        }
        // gold snowflakes: keystone medallion + frame corner rosettes
        var gold = [1, 1, 1];
        addSnowflake(goldGeo, fw, 0, 6.06, 0.77, 0.36, gold);
        var corners = [[-2.46, 7.89], [2.46, 7.89], [-2.46, 6.50], [2.46, 6.50]];
        for (i = 0; i < 4; i++) addSnowflake(goldGeo, fw, corners[i][0], corners[i][1], 0.77, 0.10, gold);
      })();

      // ---- facade lanterns on the piers
      for (var sgn = -1; sgn <= 1; sgn += 2) {
        var lu = sgn * 4.32, lv = 3.82, lw = 0.94;
        addBox(woodGeo, fw, lu - 0.06, lu + 0.06, 4.18, 4.26, 0.42, 1.0, lin(0x2a2622), 1.0, true);
        addBox(woodGeo, fw, lu - 0.04, lu + 0.04, 4.02, 4.18, 0.9, 0.98, lin(0x2a2622), 1.0, true);
        var lp = fw(lu, lv, lw);
        lanterns.push({ x: lp.x, y: lp.y, z: lp.z });
        glowPts.push({ x: lp.x, y: lp.y, z: lp.z, r: 1.12, g: 0.72, b: 0.33 });
      }

      // ---- snow cornice along the wall top
      (function () {
        var base = snowGeo.n, NU = 22;
        var sc0 = lin(0xcfdbef), sc1 = lin(0xfafcff);
        for (var i = 0; i <= NU; i++) {
          var u = -facadeFW + 2 * facadeFW * i / NU;
          var tv = topV(u);
          var bump = 0.05 * Math.sin(i * 1.3 + seed) + 0.03 * Math.sin(i * 2.7);
          var rows = [[0.40, tv + 0.02], [0.70, tv + 0.24 + bump], [0.90, tv + 0.10 + bump * 0.5]];
          for (var j = 0; j < 3; j++) {
            var pp = fw(u, rows[j][1], rows[j][0]);
            var c = mix3(sc0, sc1, j === 1 ? 0.85 : 0.4);
            snowGeo.v(pp.x, pp.y, pp.z, u / 2.4, j * 0.6, c[0], c[1], c[2]);
          }
        }
        for (i = 0; i < NU; i++) for (j = 0; j < 2; j++) {
          var a = base + i * 3 + j, b2 = base + (i + 1) * 3 + j, c2 = base + (i + 1) * 3 + j + 1, d = base + i * 3 + j + 1;
          snowGeo.quad(a, b2, c2, d);
        }
      })();

      // ---- icicles hanging from the arch, top cornice and sign frame
      (function () {
        var rnd = mulberry32(seed * 13 + dir * 7 + 5);
        var k;
        // arch outer edge
        for (k = 0; k < 13; k++) {
          var al = Math.PI * (0.10 + 0.80 * k / 12) + (rnd() - 0.5) * 0.05;
          var P = arch2D(al), Nn = archOut(al);
          var r = 1.16 + (rnd() - 0.5) * 0.08;
          var u = P.u + Nn.u * r, v = P.v + Nn.v * r;
          var p = fw(u, v - 0.03, 0.64);
          icicles.push({ x: p.x, y: p.y, z: p.z, rot: rnd() * 6.28, rs: 0.7 + rnd() * 0.6, len: 0.30 + rnd() * 0.55 });
        }
        // top cornice
        for (k = 0; k < 9; k++) {
          var u2 = -4.9 + 9.8 * (k + 0.2 + 0.6 * rnd()) / 9;
          var p2 = fw(u2, topV(u2) + 0.06, 0.86);
          icicles.push({ x: p2.x, y: p2.y, z: p2.z, rot: rnd() * 6.28, rs: 0.8 + rnd() * 0.7, len: 0.40 + rnd() * 0.75 });
        }
        // sign frame
        for (k = 0; k < 6; k++) {
          var u3 = -2.2 + 4.4 * (k + 0.2 + 0.6 * rnd()) / 6;
          var p3 = fw(u3, 6.41, 0.72);
          icicles.push({ x: p3.x, y: p3.y, z: p3.z, rot: rnd() * 6.28, rs: 0.5 + rnd() * 0.4, len: 0.22 + rnd() * 0.5 });
        }
      })();
    }

    var fA = frameAt(0), fB = frameAt(L);
    addFacade(fA, -1);
    addFacade(fB, 1);

    // ================= 5.7 interior lanterns + brackets, interior icicles =================
    (function () {
      var rnd = mulberry32(seed * 31 + 7);
      var k, cnt = Math.max(3, Math.round(L / 7.2));
      for (k = 0; k < cnt; k++) {
        var s = L * (0.15 + 0.7 * (cnt === 1 ? 0.5 : k / (cnt - 1)));
        var f = frameAt(s);
        var side = (k % 2 === 0) ? -1 : 1;
        var lu = side * (W - 0.56), lv = 2.36;
        // bracket rod from wall to above the lantern
        var a = wpos(f, side * (W - 0.02), 2.72, 0), b2 = wpos(f, lu, 2.72, 0);
        addRod(woodGeo, a, b2, 0.035, lin(0x2a2622));
        var c2 = wpos(f, lu, lv + 0.16, 0);
        addRod(woodGeo, b2, c2, 0.018, lin(0x2a2622));
        var lp = wpos(f, lu, lv, 0);
        lanterns.push({ x: lp.x, y: lp.y, z: lp.z });
        glowPts.push({ x: lp.x, y: lp.y, z: lp.z, r: 1.12, g: 0.72, b: 0.33 });
      }
      // interior icicles on the vault shoulders
      var ni = Math.max(10, Math.round(L / 0.9));
      for (k = 0; k < ni; k++) {
        var s2 = 0.9 + (L - 1.8) * (k + 0.5) / ni + (rnd() - 0.5) * 0.5;
        var f2 = frameAt(s2);
        var side2 = rnd() > 0.5 ? 1 : -1;
        var al = Math.PI * (0.5 + side2 * (0.14 + 0.26 * rnd())); // 0.2..0.4 or 0.6..0.8 of PI
        var pu = W * Math.cos(al), pv = spring + b * Math.sin(al);
        var p = wpos(f2, pu, pv - 0.02, 0);
        var len = 0.24 + rnd() * 0.42;
        // keep the corridor crown clear: shorten spikes near the top
        var topness = Math.abs(Math.cos(al));
        if (topness > 0.35) len = Math.min(len, 0.45);
        icicles.push({ x: p.x, y: p.y, z: p.z, rot: rnd() * 6.28, rs: 0.65 + rnd() * 0.6, len: len });
      }
    })();

    // helper: addRod must exist before the IIFE above runs — hoisted function declaration
    function addRod(g, a, b, r, col) {
      var dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
      var len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      var ux = dx / len, uy = dy / len, uz = dz / len;
      // perpendicular basis
      var ax = Math.abs(uy) < 0.9 ? 0 : 1, ay = Math.abs(uy) < 0.9 ? 1 : 0, az = 0;
      var px = uy * az - uz * ay, py = uz * ax - ux * az, pz = ux * ay - uy * ax;
      var pl = Math.sqrt(px * px + py * py + pz * pz) || 1; px /= pl; py /= pl; pz /= pl;
      var qx = uy * pz - uz * py, qy = uz * px - ux * pz, qz = ux * py - uy * px;
      var base = g.n, sides = 4, i, j;
      for (i = 0; i <= 1; i++) {
        var t = i, cx = a.x + dx * t, cy = a.y + dy * t, cz = a.z + dz * t;
        for (j = 0; j < sides; j++) {
          var ang = j / sides * Math.PI * 2;
          var ox = Math.cos(ang) * px + Math.sin(ang) * qx, oy = Math.cos(ang) * py + Math.sin(ang) * qy, oz = Math.cos(ang) * pz + Math.sin(ang) * qz;
          g.v(cx + ox * r, cy + oy * r, cz + oz * r, j / sides, i, col[0], col[1], col[2]);
        }
      }
      for (i = 0; i < sides; i++) {
        var a0 = base + i, b0 = base + (i + 1) % sides, c0 = base + sides + (i + 1) % sides, d0 = base + sides + i;
        g.quad(a0, b0, c0, d0);
      }
    }

    // ================= 5.8 meshes =================
    var snowMesh = mesh(snowGeo.toGeometry(), snowMat, { castShadow: true, receiveShadow: true, name: 'TunnelHillSnow' });
    var stoneMesh = mesh(stoneGeo.toGeometry(), stoneMat, { castShadow: true, receiveShadow: true, name: 'TunnelPortalStone' });
    var rockMesh = mesh(rockGeo.toGeometry(), rockMat, { castShadow: true, receiveShadow: true, name: 'TunnelRockOutcrops' });
    var innerMesh = mesh(innerGeo.toGeometry(), iceMat, { castShadow: false, receiveShadow: true, name: 'TunnelInterior' });
    var floorMesh = mesh(floorGeo.toGeometry(), floorMat, { castShadow: false, receiveShadow: true, name: 'TunnelFloor' });
    var ribMesh = mesh(ribGeo.toGeometry(), ribMat, { castShadow: false, receiveShadow: false, name: 'TunnelIceRibs' });
    var woodMesh = mesh(woodGeo.toGeometry(), woodMat, { castShadow: true, receiveShadow: true, name: 'TunnelWood' });
    var goldMesh = mesh(goldGeo.toGeometry(), goldMat, { castShadow: false, receiveShadow: false, name: 'TunnelGold' });
    var signMesh = mesh(signGeo.toGeometry(), signMat, { castShadow: false, receiveShadow: false, name: 'TunnelSign' });
    group.add(snowMesh, stoneMesh, rockMesh, innerMesh, floorMesh, ribMesh, woodMesh, goldMesh, signMesh);

    // ---- icicles (one InstancedMesh)
    var icicleGeo = (function () {
      var g = new Geo();
      var sides = 5;
      var rings = [{ y: 0, r: 0.085, bx: 0, bz: 0 }, { y: -0.42, r: 0.055, bx: 0.015, bz: 0.01 }, { y: -0.80, r: 0.028, bx: 0.04, bz: 0.025 }];
      var topC = lin(0xe8f5ff), midC = lin(0xbfe2fb), tipC = lin(0x7fc4ee);
      var base = g.n, i, j;
      for (j = 0; j < rings.length; j++) {
        var R = rings[j];
        var c = j === 0 ? topC : (j === 1 ? midC : tipC);
        for (i = 0; i < sides; i++) {
          var a = i / sides * Math.PI * 2;
          g.v(Math.cos(a) * R.r + R.bx, R.y, Math.sin(a) * R.r + R.bz, i / sides, j / 3, c[0], c[1], c[2]);
        }
      }
      for (j = 0; j < rings.length - 1; j++) for (i = 0; i < sides; i++) {
        var a0 = base + j * sides + i, b0 = base + j * sides + (i + 1) % sides, c0 = base + (j + 1) * sides + (i + 1) % sides, d0 = base + (j + 1) * sides + i;
        g.quad(a0, b0, c0, d0);
      }
      var tip = g.v(0.06, -1.0, 0.04, 0.5, 1, tipC[0], tipC[1], tipC[2]);
      var last = base + (rings.length - 1) * sides;
      for (i = 0; i < sides; i++) g.tri(last + i, last + (i + 1) % sides, tip);
      return g.toGeometry();
    })();
    var icicleMesh = new T.InstancedMesh(icicleGeo, iceSpikeMat, icicles.length);
    icicleMesh.name = 'TunnelIcicles';
    (function () {
      var d = new T.Object3D();
      for (var i = 0; i < icicles.length; i++) {
        var c = icicles[i];
        d.position.set(c.x, c.y, c.z); d.rotation.set(0, c.rot, 0); d.scale.set(c.rs, c.len, c.rs);
        d.updateMatrix(); icicleMesh.setMatrixAt(i, d.matrix);
      }
      icicleMesh.instanceMatrix.needsUpdate = true;
      icicleMesh.castShadow = false; icicleMesh.receiveShadow = false;
      icicleMesh.frustumCulled = false;
      group.add(icicleMesh);
    })();

    // ---- lanterns (one InstancedMesh)
    var lanternGeo = (function () {
      var g = new Geo();
      var rings = [{ y: -0.21, r: 0.055, c: lin(0xc06a28) }, { y: -0.15, r: 0.13, c: lin(0xffb458) }, { y: -0.04, r: 0.175, c: lin(0xffe9b0) }, { y: 0.07, r: 0.165, c: lin(0xffd07a) }, { y: 0.16, r: 0.10, c: lin(0xc06a28) }, { y: 0.22, r: 0.045, c: lin(0x6a3a18) }];
      var sides = 8, base = g.n, i, j;
      for (j = 0; j < rings.length; j++) {
        var R = rings[j];
        for (i = 0; i < sides; i++) {
          var a = i / sides * Math.PI * 2;
          g.v(Math.cos(a) * R.r, R.y, Math.sin(a) * R.r, i / sides, j / rings.length, R.c[0] * 1.08, R.c[1] * 1.08, R.c[2] * 1.08);
        }
      }
      for (j = 0; j < rings.length - 1; j++) for (i = 0; i < sides; i++) {
        var a0 = base + j * sides + i, b0 = base + j * sides + (i + 1) % sides, c0 = base + (j + 1) * sides + (i + 1) % sides, d0 = base + (j + 1) * sides + i;
        g.quad(a0, b0, c0, d0);
      }
      return g.toGeometry();
    })();
    var lanternMesh = new T.InstancedMesh(lanternGeo, lanternMat, lanterns.length);
    lanternMesh.name = 'TunnelLanterns';
    (function () {
      var d = new T.Object3D();
      for (var i = 0; i < lanterns.length; i++) {
        var c = lanterns[i];
        d.position.set(c.x, c.y, c.z); d.rotation.set(0, i * 0.7, 0); d.scale.set(1, 1, 1);
        d.updateMatrix(); lanternMesh.setMatrixAt(i, d.matrix);
      }
      lanternMesh.instanceMatrix.needsUpdate = true;
      lanternMesh.castShadow = false; lanternMesh.receiveShadow = false;
      lanternMesh.frustumCulled = false;
      group.add(lanternMesh);
    })();

    // ---- additive glow points
    var glowMesh = (function () {
      var pos = [], col = [];
      for (var i = 0; i < glowPts.length; i++) { pos.push(glowPts[i].x, glowPts[i].y, glowPts[i].z); col.push(glowPts[i].r, glowPts[i].g, glowPts[i].b); }
      var g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new T.Float32BufferAttribute(col, 3));
      var m = new T.PointsMaterial({
        // glow halo: smaller + dimmer than v1 so the lantern halo no longer washes a wall patch white
        size: opts.glowSize || 0.56, map: makeGlowTexture(), transparent: true, depthWrite: false,
        blending: T.AdditiveBlending, vertexColors: true, sizeAttenuation: true,
        opacity: opts.glowOpacity || 0.62, fog: false, toneMapped: true
      });
      var pts = new T.Points(g, m);
      pts.name = 'TunnelGlow';
      pts.frustumCulled = false;
      return pts;
    })();
    group.add(glowMesh);

    // ================= 5.9 light descriptors (<= 3) =================
    var lightInt = opts.lightIntensity || 1.0;
    function lightAt(s, u, v, color, intensity, distance) {
      var f = frameAt(s), p = wpos(f, u, v, 0);
      return {
        kind: 'warm-lantern', color: color, intensity: intensity * lightInt, distance: distance, decay: 1.8,
        pos: [p.x, p.y, p.z], position: [p.x, p.y, p.z], name: 'tunnel-warm'
      };
    }
    lights.push(lightAt(0.28 * L, 0, 2.9, 0xffb066, 2.8, 12.5));
    lights.push(lightAt(0.72 * L, 0, 2.9, 0xffb066, 2.8, 12.5));
    // entrance light: lowered (3.6 -> 3.0) and shortened (13 -> 11.5 m) so it no longer washes the
    // upper interior wall at the entry to near-white.
    lights.push(lightAt(-2.4, 0, 2.6, 0xffb46e, 3.0, 11.5));

    // ================= 5.10 info =================
    function frameToObj(f) { return { x: f.x, y: f.y, z: f.z, tx: f.tx, tz: f.tz, rx: f.rx, rz: f.rz }; }
    var tunnelInfo = {
      length: L, halfWidth: W, height: H, springHeight: spring,
      clearHalfWidth: W, clearHeight: H - 0.34,
      frames: frames.length, sampleStep: L / Math.max(1, frames.length - 1),
      tStart: cl.tStart, tEnd: cl.tEnd,
      entrance: frameToObj(fA), exit: frameToObj(fB),
      mouthA: frameToObj(fA), mouthB: frameToObj(fB),
      hill: { height: opts.hillHeight || 11.6, widthLeft: opts.hillWidthLeft || 11.6, widthRight: opts.hillWidthRight || 12.8 },
      frameAt: function (s) { return frameToObj(frameAt(s)); },
      centerAt: function (u) { return frameToObj(frameAt(clamp(u, 0, 1) * L)); },
      worldAt: function (s, u, v) { var f = frameAt(s), p = wpos(f, u || 0, v || 0, 0); return [p.x, p.y, p.z]; },
      lanterns: lanterns, icicles: icicles.length, lights: lights
    };

    group.userData = {
      envAsset: 'snowTunnel',
      tunnelInfo: tunnelInfo,
      lights: lights,
      meshes: { snow: snowMesh, stone: stoneMesh, rock: rockMesh, inner: innerMesh, floor: floorMesh, ribs: ribMesh, wood: woodMesh, gold: goldMesh, sign: signMesh, icicles: icicleMesh, lanterns: lanternMesh, glow: glowMesh },
      materials: { snow: snowMat, stone: stoneMat, rock: rockMat, ice: iceMat, rib: ribMat, floor: floorMat, wood: woodMat, gold: goldMat, sign: signMat, iceSpike: iceSpikeMat, lantern: lanternMat }
    };
    return { group: group, lights: lights, tunnelInfo: tunnelInfo };
  }

  /* ================================================================== *
   *  6. buildInstancedPines
   * ================================================================== */
  function buildPineGeo(lod, variantSeed) {
    var near = lod !== 'far';
    var g = new Geo();
    var sd = (variantSeed || 1) * 0.137;
    var cG0 = lin(0x41765c), cG1 = lin(0x1b3e32), cG2 = lin(0x5f9074);
    var cS0 = lin(0xf7faff), cS1 = lin(0xd2def4), cS2 = lin(0xa6b9da);
    var cT0 = lin(0x4a3a2c), cT1 = lin(0x241c15);
    var tiers = near ? 9 : 5, lobes = near ? 11 : 6;
    var baseY = 1.25, topY = 8.8, tierH = 1.62;
    var i, j, k, base;
    // --- trunk
    var trSides = near ? 6 : 4, trSegs = near ? 3 : 2;
    base = g.n;
    for (j = 0; j <= trSegs; j++) {
      var ty = -0.15 + 3.05 * j / trSegs;
      var rr = 0.30 + (0.11 - 0.30) * Math.pow(j / trSegs, 0.8);
      var cc = mix3(cT0, cT1, j / trSegs);
      for (i = 0; i < trSides; i++) {
        var a = i / trSides * Math.PI * 2;
        g.v(Math.cos(a) * rr, ty, Math.sin(a) * rr, i / trSides, j * 0.5, cc[0], cc[1], cc[2]);
      }
    }
    for (j = 0; j < trSegs; j++) for (i = 0; i < trSides; i++) {
      var a0 = base + j * trSides + i, a1 = base + j * trSides + (i + 1) % trSides, b0 = a0 + trSides, b1 = a1 + trSides;
      g.quad(a0, b0, b1, a1);
    }
    // --- snow drift at the foot
    var ms = near ? 12 : 7;
    var apexI = g.v(0, 0.55, 0, 0.5, 0.5, cS0[0], cS0[1], cS0[2]);
    var ringBase = g.n;
    for (i = 0; i < ms; i++) {
      var am = i / ms * Math.PI * 2;
      var rm = 1.15 + 0.35 * hash1(i * 3.7 + sd * 10);
      var ym = -0.12 + 0.05 * hash1(i * 1.3 + sd);
      var cm = mix3(cS1, cS2, 0.35 + 0.4 * hash1(i * 5.1 + sd));
      g.v(Math.cos(am) * rm, ym, Math.sin(am) * rm, i / ms * 2, 0.2, cm[0], cm[1], cm[2]);
    }
    for (i = 0; i < ms; i++) g.tri(apexI, ringBase + i, ringBase + (i + 1) % ms);
    // --- tiered boughs: dark green under-skirt + snow-laden top skirt
    for (var ti = 0; ti < tiers; ti++) {
      var f = tiers > 1 ? ti / (tiers - 1) : 0;
      var R = 2.22 * Math.pow(1 - f, 0.82) + 0.17;
      var yc = baseY + (topY - baseY) * Math.pow(f, 0.9);
      var th = tierH * (0.85 + 0.25 * (1 - f));
      var yTop = yc + th;
      var rot = ti * 2.399963 + sd * 7.0;
      var skirt = function (radiusMul, tipDrop, notchRise, apexY, colApex, colTip, colNotch) {
        var apex = g.v(0, apexY, 0, 0.5, 1, colApex[0], colApex[1], colApex[2]);
        var ring = g.n, M = lobes * 2;
        for (var kk = 0; kk < M; kk++) {
          var tip = (kk % 2 === 0);
          var jit = hash1(kk * 3.17 + ti * 11.3 + sd * 31);
          var jit2 = hash1(kk * 7.31 + ti * 5.7 + sd * 13);
          var ang = rot + (kk + (jit2 - 0.5) * 0.45) * Math.PI / lobes;
          var r2 = R * radiusMul * (tip ? (0.78 + 0.38 * jit) : 0.44);
          var y2 = yc + (tip ? -tipDrop * th * (0.55 + 0.95 * jit) : notchRise * th);
          var c2 = tip ? colTip : colNotch;
          g.v(Math.cos(ang) * r2, y2, Math.sin(ang) * r2, kk / M * 3, 0.4, c2[0], c2[1], c2[2]);
        }
        for (kk = 0; kk < M; kk++) g.tri(apex, ring + kk, ring + (kk + 1) % M);
      };
      skirt(1.07, 0.42, 0.08, yTop - 0.06, cG0, cG1, cG2);
      skirt(0.86, 0.24, 0.20, yTop + 0.12, cS0, cS1, cS2);
    }
    return g.toGeometry();
  }

  function buildInstancedPines(placements, opts) {
    opts = opts || {};
    var T = getT();
    placements = placements || [];
    var group = new T.Group(); group.name = 'InstancedPines';
    var mat = opts.material || makePineMaterial();
    var seed = opts.seed || 1337;
    var variants = Math.max(1, Math.min(3, opts.variants === undefined ? 2 : opts.variants));
    var mode = opts.lod || 'near'; // 'near' | 'far' | 'auto'
    var focus = opts.focus || null; // {x,z} for 'auto'
    var nearRadius = opts.nearRadius || 80;
    // which LOD geometries are needed? Per-placement `lod: 'near' | 'far'` overrides are supported
    // (used by the long-route two-tier recipe: ~50 near hero trees + ~300 far trees).
    var needNear = mode !== 'far', needFar = mode !== 'near';
    for (var pi = 0; pi < placements.length; pi++) {
      var pl = placements[pi];
      if (pl.lod === 'near') needNear = true;
      else if (pl.lod === 'far') needFar = true;
    }
    var nearGeos = [], farGeo = null;
    if (needNear) for (var v = 0; v < variants; v++) nearGeos.push(buildPineGeo('near', seed + v * 37));
    if (needFar) farGeo = buildPineGeo('far', seed + 101);
    var nearList = [], farList = [], i, p;
    for (i = 0; i < placements.length; i++) {
      p = placements[i];
      var useNear;
      if (p.lod === 'near') useNear = true;
      else if (p.lod === 'far') useNear = false;
      else if (mode === 'near') useNear = true;
      else if (mode === 'far') useNear = false;
      else { // 'auto': split by distance to focus (static)
        if (!focus) useNear = true;
        else { var dx = (p.x || 0) - focus.x, dz = (p.z || 0) - focus.z; useNear = (dx * dx + dz * dz) <= nearRadius * nearRadius; }
      }
      (useNear ? nearList : farList).push(p);
    }
    var dummy = new T.Object3D();
    function addInstanced(geo, list) {
      if (!list || !list.length) return null;
      var im = new T.InstancedMesh(geo, mat, list.length);
      im.name = 'PineInstances';
      for (var k = 0; k < list.length; k++) {
        var q = list[k], sc = q.scale === undefined ? 1 : q.scale;
        dummy.position.set(q.x || 0, q.y || 0, q.z || 0);
        dummy.rotation.set(0, q.rot || 0, 0);
        dummy.scale.set(sc * (q.sx || 1), sc * (q.sy || 1), sc * (q.sx || 1));
        dummy.updateMatrix();
        im.setMatrixAt(k, dummy.matrix);
      }
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = opts.castShadow !== false;
      im.receiveShadow = opts.receiveShadow !== false;
      im.frustumCulled = false;
      group.add(im);
      return im;
    }
    var nearMeshes = [], farMeshes = [];
    for (var b = 0; b < nearGeos.length; b++) {
      var bucket = [];
      for (i = b; i < nearList.length; i += nearGeos.length) bucket.push(nearList[i]);
      var nm = addInstanced(nearGeos[b], bucket);
      if (nm) nearMeshes.push(nm);
    }
    if (farGeo) {
      var fm = addInstanced(farGeo, farList);
      if (fm) farMeshes.push(fm);
    }
    var nearTris = nearGeos.length ? nearGeos[0].index.count / 3 : 0;
    var farTris = farGeo ? farGeo.index.count / 3 : 0;
    group.userData = {
      envAsset: 'instancedPines',
      nearCount: nearList.length, farCount: farList.length,
      nearTrianglesPerTree: nearTris, farTrianglesPerTree: farTris,
      triangles: nearList.length * nearTris + farList.length * farTris,
      drawCalls: nearMeshes.length + farMeshes.length,
      material: mat, nearGeometries: nearGeos, farGeometry: farGeo,
      nearMeshes: nearMeshes, farMeshes: farMeshes
    };
    return group;
  }

  /* ================================================================== *
   *  7. buildMountainRing
   * ================================================================== */
  function buildMountainRing(opts) {
    opts = opts || {};
    var T = getT();
    var cx = 0, cz = -128;
    if (opts.center) {
      if (opts.center.x !== undefined) { cx = opts.center.x; cz = opts.center.z; }
      else { cx = opts.center[0]; cz = opts.center[1]; }
    }
    var R = opts.radius || 265;
    var maxH = opts.maxHeight || 72;
    var seed = opts.seed || 4242;
    var baseY = opts.baseY === undefined ? -2.0 : opts.baseY;
    // resolution scales with radius so a large ring (long route, R~600-650) keeps a jagged crest
    // instead of long straight facets; small rings (R=265) keep exactly the v1 triangle counts.
    var q = clamp(Math.sqrt(R / 265), 1, 1.6);
    var layers = opts.layers || [
      { r: R - 28, hMul: 0.42, haze: 0.56, arc: Math.round(210 * q), rows: 7, inner: 46, outer: 40, peaks: 11, seed: seed + 11, meander: 6 },
      { r: R, hMul: 1.0, haze: 0.24, arc: Math.round(440 * q), rows: 18, inner: 132, outer: 54, peaks: 15, seed: seed + 23, meander: 12 },
      { r: R + 48, hMul: 1.36, haze: 0.42, arc: Math.round(230 * q), rows: 8, inner: 40, outer: 32, peaks: 12, seed: seed + 37, meander: 9 }
    ];
    var g = new Geo();
    var rockA = lin(0x1f2a44), rockB = lin(0x3e4d70), snowA = lin(0xafc0e2), snowB = lin(0xeaf0ff);
    var hazeCol = lin(opts.hazeColor === undefined ? 0x14203a : opts.hazeColor);
    var totalTris = 0;

    for (var li = 0; li < layers.length; li++) {
      var Lr = layers[li];
      var rnd = mulberry32(Lr.seed * 2654435761 + 3);
      var peaks = [], k;
      for (k = 0; k < Lr.peaks; k++) {
        peaks.push({ a: (k + 0.15 + 0.7 * rnd()) / Lr.peaks * Math.PI * 2, h: 0.55 + 0.45 * rnd(), w: 0.075 + 0.075 * rnd() });
      }
      var basePhase = rnd() * 6.28, meanderPhase = rnd() * 6.28;
      var envRaw = function (a) {
        var e = 0.30 + 0.10 * Math.sin(3 * a + basePhase) + 0.06 * Math.sin(5 * a + 1.3 + basePhase);
        for (var q = 0; q < peaks.length; q++) {
          var pk = peaks[q], d = a - pk.a; d = Math.atan2(Math.sin(d), Math.cos(d));
          e += pk.h * Math.exp(-(d * d) / (pk.w * pk.w));
        }
        return Math.max(0.02, e);
      };
      var maxE = 0, ii;
      for (ii = 0; ii < 720; ii++) { var ee = envRaw(ii / 720 * Math.PI * 2); if (ee > maxE) maxE = ee; }
      var H = maxH * Lr.hMul;
      var cols = Lr.arc, rows = Lr.rows, base = g.n;
      for (ii = 0; ii < cols; ii++) {
        var a = ii / cols * Math.PI * 2;
        var env = envRaw(a) / maxE;
        var Rc = Lr.r + Lr.meander * (Math.sin(2 * a + meanderPhase) + 0.5 * Math.sin(5 * a + 1.7 + meanderPhase));
        var ca = Math.cos(a), sa = Math.sin(a);
        for (var j = 0; j <= rows; j++) {
          var v = -1 + 2 * j / rows;
          var av = Math.abs(v);
          var cross = Math.pow(Math.max(0, 1 - Math.pow(av, 1.6)), 1.2);
          // periodic noise coordinates (seamless ring)
          var nxa = ca * 4.0, nya = sa * 4.0;
          var rid = ridged(nxa * 1.4 + v * 2.0 + Lr.seed * 0.31, nya * 1.4 + v * 2.4 + 2.0, 3);
          var rid2 = ridged(nxa * 3.8 + v * 3.0 + 7.3, nya * 3.8 + v * 4.0 + 1.1, 2);
          var h = H * env * cross * (0.70 + 0.36 * rid + 0.14 * rid2);
          // crest jaggedness
          h += H * env * Math.pow(cross, 2.2) * 0.17 * (ridged(nxa * 7.0 + v * 2.0 + 3.3, nya * 7.0 + v * 3.0, 2) - 0.5);
          var off = v < 0 ? v * Lr.inner : v * Lr.outer;
          var rr = Rc + off;
          var wx = cx + ca * rr, wz = cz + sa * rr;
          var wy = baseY + h;
          // colours: rock lower/steep, snow upper; aerial haze baked in
          var hN = clamp(h / H, 0, 1.25);
          var nn = fbm(nxa * 1.6 + Lr.seed * 0.17, nya * 1.6 + v * 3.0 + 1.0, 3);
          var snowT = smoothstep(0.28, 0.56, hN + 0.22 * (nn - 0.5) + 0.10 * (rid - 0.5));
          var rockC = mix3(rockA, rockB, clamp(0.2 + 0.9 * nn, 0, 1));
          var snowC = mix3(snowA, snowB, clamp(0.15 + 0.9 * nn + 0.3 * (rid - 0.5), 0, 1));
          var c = mix3(rockC, snowC, snowT);
          var hz = clamp(Lr.haze * (1 - 0.35 * clamp(hN, 0, 1)) + 0.05, 0, 0.85);
          c = mix3(c, hazeCol, hz);
          g.v(wx, wy, wz, a * R * 0.02, v * 2.0, c[0], c[1], c[2]);
        }
      }
      for (ii = 0; ii < cols; ii++) for (j = 0; j < rows; j++) {
        var a0 = base + ii * (rows + 1) + j, b0 = base + ((ii + 1) % cols) * (rows + 1) + j, c0 = base + ((ii + 1) % cols) * (rows + 1) + j + 1, d0 = base + ii * (rows + 1) + j + 1;
        g.quad(a0, b0, c0, d0);
      }
      totalTris += cols * rows * 2;
    }
    var geo = g.toGeometry();
    var mat = opts.material || new T.MeshStandardMaterial({
      color: 0xffffff, vertexColors: true, roughness: 0.96, metalness: 0.0,
      flatShading: true, side: T.DoubleSide, fog: opts.fog === true
    });
    var m = mesh(geo, mat, { castShadow: false, receiveShadow: false, name: 'MountainRing' });
    var group = new T.Group(); group.name = 'MountainRing';
    group.add(m);
    group.userData = {
      envAsset: 'mountainRing', drawCalls: 1, triangles: totalTris,
      center: [cx, cz], radius: R, maxHeight: maxH, baseY: baseY,
      innerFoot: R - 132, outerFoot: R + 54, outerExtent: R + 80,
      material: mat, mesh: m,
      note: 'Material has fog:false by default; colours include baked aerial haze. Set material.fog=true to opt into scene fog.'
    };
    return group;
  }

  /* ------------------------------------------------------------------ *
   *  7b. suggestMountainRing(route, opts) — pick center/radius/height for a route
   * ------------------------------------------------------------------ *
   * route: CatmullRomCurve3, or an array of {x,z} / {x,y,z} / [x,y,z] points.
   * The ring's inner slope is placed `clearance` metres (default 170) outside the
   * farthest route point; the ring is centred on the route's bounding-box centre.
   * For the 1 km switchback route (x -215..215, z -395..195) this yields
   * center ≈ [0,-100], radius ≈ 610, maxHeight ≈ 110, inner slope ≈ 180 m from
   * the route, outermost foot ≈ 985 m from the farthest route point (< far 1500).
   * ------------------------------------------------------------------ */
  function suggestMountainRing(route, opts) {
    opts = opts || {};
    var pts = [], i, p;
    if (route && typeof route.getPointAt === 'function') {
      var n = 60;
      for (i = 0; i <= n; i++) pts.push(route.getPointAt(i / n));
    } else if (Array.isArray(route)) {
      for (i = 0; i < route.length; i++) {
        p = route[i]; if (!p) continue;
        pts.push(p.x !== undefined ? p : { x: p[0], z: p[2] !== undefined ? p[2] : p[1] });
      }
    }
    if (!pts.length) throw new Error('[env-assets] suggestMountainRing: pass a curve or an array of points');
    var minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (i = 0; i < pts.length; i++) { minX = Math.min(minX, pts[i].x); maxX = Math.max(maxX, pts[i].x); minZ = Math.min(minZ, pts[i].z); maxZ = Math.max(maxZ, pts[i].z); }
    var cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
    if (opts.center) { if (opts.center.x !== undefined) { cx = opts.center.x; cz = opts.center.z; } else { cx = opts.center[0]; cz = opts.center[1]; } }
    var maxR = 0;
    for (i = 0; i < pts.length; i++) { var d = Math.sqrt((pts[i].x - cx) * (pts[i].x - cx) + (pts[i].z - cz) * (pts[i].z - cz)); if (d > maxR) maxR = d; }
    var clearance = opts.clearance === undefined ? 170 : opts.clearance;
    var inner = opts.inner === undefined ? 132 : opts.inner;
    var innerFoot = Math.ceil((maxR + clearance) / 10) * 10;
    var radius = opts.radius || Math.ceil((innerFoot + inner) / 10) * 10;
    var maxHeight = opts.maxHeight || clamp(Math.round(radius * 0.18 / 5) * 5, 90, 120);
    var outerExtent = radius + 80; // back layer foot: R + 48 + 32
    return {
      center: [cx, cz], radius: radius, maxHeight: maxHeight,
      hazeColor: opts.hazeColor === undefined ? 0x242940 : opts.hazeColor,
      baseY: opts.baseY === undefined ? -2.0 : opts.baseY,
      clearance: clearance, routeMaxRadius: +maxR.toFixed(1),
      innerFoot: radius - inner, outerFoot: radius + 54, outerExtent: outerExtent,
      farFromRoute: +(outerExtent + maxR).toFixed(0),
      note: 'inner slope starts ' + (radius - inner - maxR).toFixed(0) + ' m outside the route bounding radius; outermost foot is ' + (outerExtent + maxR).toFixed(0) + ' m from the farthest route point (keep camera far above this).'
    };
  }

  /* ------------------------------------------------------------------ *
   *  7c. planLongRouteEnv(opts) / buildLongRouteEnv(opts) — 1 km route recipe
   * ------------------------------------------------------------------ *
   * Two-tier forest (~300 far + ~48 near hero pines, ≤ ~70k tris), ~90 rocks,
   * ~90 decor posts + fairy strings, and a radius-fitted mountain ring.
   * opts: { curve, tunnel, terrainHeightAt(x,z), portal:{x,z}, village:{x,z,r},
   *         farPines, nearPines, rockCount, postCount, stringEvery, bulbsPerString,
   *         trailHalfWidth, hazeColor, seed, ... }
   * ------------------------------------------------------------------ */
  function planLongRouteEnv(opts) {
    opts = opts || {};
    var T = getT();
    var curve = opts.curve;
    if (!curve || typeof curve.getPointAt !== 'function') throw new Error('[env-assets] planLongRouteEnv: pass {curve}');
    var tun = opts.tunnel || {};
    var tStart = opts.tStart !== undefined ? opts.tStart : (tun.tStart !== undefined ? tun.tStart : 0.72);
    var tEnd = opts.tEnd !== undefined ? opts.tEnd : (tun.tEnd !== undefined ? tun.tEnd : 0.85);
    var ground = opts.terrainHeightAt || opts.groundHeight || function () { return 0; };
    function gY(x, z) { var y; try { y = ground(x, z); } catch (e) { y = 0; } return (typeof y === 'number' && isFinite(y)) ? y : 0; }
    var seed = opts.seed || 20251222;
    var endPt = curve.getPointAt(1);
    var portal = opts.portal || { x: endPt.x, z: endPt.z };
    var portalR = opts.portalRadius === undefined ? 18 : opts.portalRadius;
    var village = opts.village || { x: 0, z: 0, r: 52 };
    var tunMid = curve.getPointAt((tStart + tEnd) / 2);
    var tunHalf = opts.tunnelClearance === undefined ? 26 : opts.tunnelClearance;
    var routeLen = curve.getLength();
    function blocked(x, z) {
      if (Math.sqrt((x - portal.x) * (x - portal.x) + (z - portal.z) * (z - portal.z)) < portalR) return true;
      if (village.r > 0 && Math.sqrt((x - village.x) * (x - village.x) + (z - village.z) * (z - village.z)) < village.r) return true;
      if (Math.sqrt((x - tunMid.x) * (x - tunMid.x) + (z - tunMid.z) * (z - tunMid.z)) < tunHalf) return true;
      return false;
    }
    var pines = [], i;
    // ---- far tier (~300): scattered forest along both sides of the whole route
    var farCount = opts.farPines === undefined ? 300 : opts.farPines;
    var farRnd = mulberry32(seed + 11);
    var stations = Math.max(farCount * 2, 240);
    var tries = 0;
    for (i = 0; i < stations && pines.length < farCount && tries < farCount * 6; i++) {
      tries++;
      var u = 0.018 + 0.965 * (i + farRnd() * 0.85) / stations;
      if (u > tStart - 0.02 && u < tEnd + 0.025) continue;
      var p = curve.getPointAt(u), tg = curve.getTangentAt(u);
      var rx = -tg.z, rz = tg.x, tl = Math.sqrt(rx * rx + rz * rz) || 1; rx /= tl; rz /= tl;
      var side = farRnd() < 0.5 ? -1 : 1;
      var lat = 9 + Math.pow(farRnd(), 0.85) * 36;
      var x = p.x + rx * side * lat + (farRnd() - 0.5) * 7;
      var z = p.z + rz * side * lat + (farRnd() - 0.5) * 7;
      if (blocked(x, z)) continue;
      pines.push({ x: x, y: gY(x, z) - 0.12, z: z, scale: 0.72 + farRnd() * 0.78, rot: farRnd() * 6.2832, lod: 'far' });
    }
    // ---- near hero tier (~48): first climb, both tunnel mouths, portal approach, switchbacks, pass, descent
    var nearCount = opts.nearPines === undefined ? 48 : opts.nearPines;
    var zones = [
      { u0: 0.035, u1: 0.095, n: 6 },              // leaving the village, first climb
      { u0: tStart - 0.055, u1: tStart - 0.014, n: 12 }, // tunnel approach (bờ cây trước cửa hầm; Round 8: hầm chạy tới cuối tuyến nên bỏ zone "tunnel exit" ngoài trời)
      { u0: 0.105, u1: 0.155, n: 6 },              // first switchback hairpin
      { u0: 0.30, u1: 0.36, n: 5 },                // pass / east massif
      { u0: 0.45, u1: 0.53, n: 5 }                 // descent through the forest
    ];
    var nearRnd = mulberry32(seed + 29);
    var zsum = 0; for (i = 0; i < zones.length; i++) zsum += zones[i].n;
    var zoneScale = nearCount / zsum;
    for (var zi = 0; zi < zones.length; zi++) {
      var zn = zones[zi];
      var want = Math.round(zn.n * zoneScale), got = 0, guard = 0;
      while (got < want && guard < want * 14) {
        guard++;
        var uu = zn.u0 + (zn.u1 - zn.u0) * nearRnd();
        if (uu > tStart - 0.02 && uu < tEnd + 0.025) continue;
        var pp = curve.getPointAt(uu), tgg = curve.getTangentAt(uu);
        var rrx = -tgg.z, rrz = tgg.x, rl = Math.sqrt(rrx * rrx + rrz * rrz) || 1; rrx /= rl; rrz /= rl;
        var sside = nearRnd() < 0.5 ? -1 : 1;
        var llat = 8.0 + nearRnd() * 8.5;
        var xx = pp.x + rrx * sside * llat + (nearRnd() - 0.5) * 2.5;
        var zz = pp.z + rrz * sside * llat + (nearRnd() - 0.5) * 2.5;
        if (blocked(xx, zz)) continue;
        pines.push({ x: xx, y: gY(xx, zz) - 0.12, z: zz, scale: 0.86 + nearRnd() * 0.46, rot: nearRnd() * 6.2832, lod: 'near' });
        got++;
      }
    }
    // ---- rocks (~90)
    var rockCount = opts.rockCount === undefined ? 90 : opts.rockCount;
    var rocks = [], rockRnd = mulberry32(seed + 53), rTries = 0;
    while (rocks.length < rockCount && rTries < rockCount * 8) {
      rTries++;
      var ru = 0.02 + rockRnd() * 0.96;
      if (ru > tStart - 0.012 && ru < tEnd + 0.02) continue;
      var rp = curve.getPointAt(ru), rtg = curve.getTangentAt(ru);
      var rrx2 = -rtg.z, rrz2 = rtg.x, rl2 = Math.sqrt(rrx2 * rrx2 + rrz2 * rrz2) || 1; rrx2 /= rl2; rrz2 /= rl2;
      var rside = rockRnd() < 0.5 ? -1 : 1;
      var rlat = 4.4 + rockRnd() * 6.5;
      var rxx = rp.x + rrx2 * rside * rlat + (rockRnd() - 0.5) * 3;
      var rzz = rp.z + rrz2 * rside * rlat + (rockRnd() - 0.5) * 3;
      if (Math.sqrt((rxx - portal.x) * (rxx - portal.x) + (rzz - portal.z) * (rzz - portal.z)) < 10) continue;
      if (Math.sqrt((rxx - tunMid.x) * (rxx - tunMid.x) + (rzz - tunMid.z) * (rzz - tunMid.z)) < tunHalf) continue;
      if (village.r > 0 && Math.sqrt((rxx - village.x) * (rxx - village.x) + (rzz - village.z) * (rzz - village.z)) < Math.min(village.r, 42)) continue;
      rocks.push({ x: rxx, y: gY(rxx, rzz), z: rzz, scale: 0.38 + rockRnd() * 0.85, rot: rockRnd() * 6.2832, sx: 0.8 + rockRnd() * 0.5, sy: 0.75 + rockRnd() * 0.4, sz: 0.8 + rockRnd() * 0.5 });
    }
    // ---- decor params: ~90 posts over the route (~6 of the planned posts are skipped inside the tunnel,
    //      so 96 planned -> ~90 actual posts, ~30 strings, ~240 bulbs)
    var postCount = opts.postCount === undefined ? 96 : opts.postCount;
    var spanLen = routeLen * (0.988 - 0.012);
    var decor = {
      tStart: 0.012, tEnd: 0.988,
      trailHalfWidth: opts.trailHalfWidth === undefined ? 2.8 : opts.trailHalfWidth,
      postSpacing: opts.postSpacing || (spanLen / Math.max(1, postCount)),
      stringEvery: opts.stringEvery === undefined ? 3 : opts.stringEvery,
      bulbsPerString: opts.bulbsPerString || 8,
      skip: [{ tStart: tStart - 0.012, tEnd: tEnd + 0.012 }]
    };
    var mtn = suggestMountainRing(curve, {
      clearance: opts.mountainClearance, hazeColor: opts.hazeColor, maxHeight: opts.mountainMaxHeight,
      inner: opts.mountainInner, radius: opts.mountainRadius, center: opts.mountainCenter
    });
    var nearOut = 0; for (i = 0; i < pines.length; i++) if (pines[i].lod === 'near') nearOut++;
    var farOut = pines.length - nearOut;
    var strings = Math.ceil(postCount / Math.max(1, decor.stringEvery));
    return {
      pines: pines, rocks: rocks, decor: decor, mountain: mtn,
      routeLength: routeLen, portal: portal, tunnelMid: { x: tunMid.x, z: tunMid.z },
      counts: {
        nearPines: nearOut, farPines: farOut,
        pineTriangles: nearOut * 444 + farOut * 143,
        rocks: rocks.length, rockTriangles: rocks.length * 110,
        posts: postCount, strings: strings, bulbs: strings * decor.bulbsPerString
      }
    };
  }

  function buildLongRouteEnv(opts) {
    opts = opts || {};
    var T = getT();
    var plan = planLongRouteEnv(opts);
    var group = new T.Group(); group.name = 'LongRouteEnv';
    var pines = buildInstancedPines(plan.pines, { lod: 'near', variants: opts.variants === undefined ? 2 : opts.variants, seed: opts.pineSeed || 1337 });
    var decor = buildTrailDecor({
      curve: opts.curve, tStart: plan.decor.tStart, tEnd: plan.decor.tEnd,
      trailHalfWidth: plan.decor.trailHalfWidth, postSpacing: plan.decor.postSpacing,
      stringEvery: plan.decor.stringEvery, bulbsPerString: plan.decor.bulbsPerString,
      skip: plan.decor.skip,
      groundHeight: opts.terrainHeightAt || opts.groundHeight,
      seed: opts.decorSeed || 777, step: opts.decorStep || 2.0
    });
    var rocks = buildRockField(plan.rocks, { seed: opts.rockSeed || 99 });
    var mountains = buildMountainRing({
      center: plan.mountain.center, radius: plan.mountain.radius, maxHeight: plan.mountain.maxHeight,
      hazeColor: plan.mountain.hazeColor, baseY: plan.mountain.baseY, seed: opts.mountainSeed || 4242
    });
    group.add(pines, decor, rocks, mountains);
    group.userData = {
      envAsset: 'longRouteEnv', plan: plan,
      pines: pines, decor: decor, rocks: rocks, mountains: mountains,
      counts: {
        nearPines: pines.userData.nearCount, farPines: pines.userData.farCount,
        pinesDrawCalls: pines.userData.drawCalls, pinesTriangles: pines.userData.triangles,
        decorDrawCalls: decor.userData.drawCalls, decorTriangles: decor.userData.triangles,
        rockDrawCalls: 2, rockTriangles: rocks.userData.triangles, rocks: rocks.userData.count,
        mountainDrawCalls: 1, mountainTriangles: mountains.userData.triangles,
        totalDrawCalls: pines.userData.drawCalls + decor.userData.drawCalls + 3,
        totalTriangles: pines.userData.triangles + decor.userData.triangles + rocks.userData.triangles + mountains.userData.triangles
      }
    };
    return group;
  }

  /* ================================================================== *
   *  8. buildTrailDecor (posts + lanterns + fairy-light strings)
   * ================================================================== */
  function buildTrailDecor(opts) {
    opts = opts || {};
    var T = getT();
    var group = new T.Group(); group.name = 'TrailDecor';
    var cl = resolveCenterline({
      curve: opts.curve, samples: opts.samples, tunnel: opts.tunnel,
      tStart: opts.tStart, tEnd: opts.tEnd, step: opts.step || 1.2
    });
    var frames = cl.frames, total = cl.length;
    var frameAt = makeFrameAt(frames, total);
    var spacing = opts.postSpacing || 9.5;
    var halfW = opts.trailHalfWidth === undefined ? 2.8 : opts.trailHalfWidth;
    var postOffset = opts.postOffset === undefined ? (halfW + 0.9) : opts.postOffset;
    var skip = opts.skip || [];
    var groundH = opts.groundHeight || null;
    var stringEvery = opts.stringEvery === undefined ? 2 : opts.stringEvery;
    var bulbsPerString = opts.bulbsPerString || 9;
    var seed = opts.seed || 777;
    var rnd = mulberry32(seed);
    var postH = opts.postHeight || 2.78;

    function isSkipped(t) {
      for (var i = 0; i < skip.length; i++) if (t >= skip[i].tStart && t <= skip[i].tEnd) return true;
      return false;
    }
    function groundY(x, z, fallback) {
      if (groundH) { try { var y = groundH(x, z); if (typeof y === 'number' && isFinite(y)) return y; } catch (e) { } }
      return fallback;
    }

    // ---- post geometry: base at y=0, arm extends +x (toward the trail)
    // v1.1 (task-10): the old 0.68 x 0.10 x 0.11 arm read as a "blank dark plaque" from behind
    // (QA visual note 5). Now: slim bracket arm + diagonal brace + snow strip on the arm + a
    // painted snowflake emblem on BOTH faces of the post (readable walking either way).
    var postGeo = (function () {
      var g = new Geo();
      var wood = lin(0x5a4632), woodD = lin(0x34281c), snow = lin(0xf2f6ff), snowB = lin(0xc4d2ec), iron = lin(0x24211f), gold = lin(0xe8c98c);
      function box(x0, x1, y0, y1, z0, z1, c) {
        var b = g.n, p = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
        for (var i = 0; i < 8; i++) g.v(p[i][0], p[i][1], p[i][2], 0, 0, c[0], c[1], c[2]);
        g.quad(b, b + 1, b + 2, b + 3); g.quad(b + 5, b + 4, b + 7, b + 6);
        g.quad(b + 4, b, b + 3, b + 7); g.quad(b + 1, b + 5, b + 6, b + 2);
        g.quad(b + 3, b + 2, b + 6, b + 7); g.quad(b + 4, b + 5, b + 1, b);
      }
      // post (tapered 4-sided) from y=-0.6 to postH
      var b = g.n, yb = -0.6, yt = postH;
      var r0 = 0.092, r1 = 0.072;
      var sides = 4;
      for (var i = 0; i < sides; i++) {
        var a = Math.PI / 4 + i * Math.PI / 2;
        g.v(Math.cos(a) * r0 * 1.2, yb, Math.sin(a) * r0 * 1.2, 0, 0, woodD[0], woodD[1], woodD[2]);
        g.v(Math.cos(a) * r1 * 1.2, yt, Math.sin(a) * r1 * 1.2, 0, 1, wood[0], wood[1], wood[2]);
      }
      for (i = 0; i < sides; i++) {
        var a0 = b + i * 2, a1 = b + ((i + 1) % sides) * 2, c0 = a1 + 1, c1 = a0 + 1;
        g.quad(a0, a1, c0, c1);
      }
      // slim bracket arm (toward +x) + diagonal brace + iron hook + snow strip resting on the arm
      box(-0.05, 0.64, postH - 0.30, postH - 0.235, -0.032, 0.032, wood);
      box(0.03, 0.30, postH - 0.66, postH - 0.30, -0.022, 0.022, woodD);
      box(0.52, 0.58, postH - 0.50, postH - 0.30, -0.016, 0.016, iron);
      box(0.02, 0.56, postH - 0.235, postH - 0.19, -0.045, 0.045, snow);
      // painted snowflake emblems on both +z / -z faces of the post
      function faceSnowflake(zSide) {
        var cy = 1.86, R = 0.062, z = zSide * 0.071;
        var k, q;
        for (k = 0; k < 6; k++) {
          var ang = k * Math.PI / 3 + Math.PI / 6;
          var dx = Math.cos(ang), dy = Math.sin(ang), px = -dy, py = dx;
          var pts = [
            [0, cy],
            [dx * R * 0.42 + px * R * 0.16, cy + dy * R * 0.42 + py * R * 0.16],
            [dx * R, cy + dy * R],
            [dx * R * 0.42 - px * R * 0.16, cy + dy * R * 0.42 - py * R * 0.16]
          ];
          var bb = g.n;
          for (q = 0; q < 4; q++) g.v(pts[q][0], pts[q][1], z, 0, 0, gold[0], gold[1], gold[2]);
          g.quad(bb, bb + 1, bb + 2, bb + 3);
        }
        var cb = g.n;
        g.v(0, cy, z + zSide * 0.002, 0, 0, gold[0], gold[1], gold[2]);
        for (k = 0; k < 6; k++) {
          var a2 = k * Math.PI / 3;
          g.v(Math.cos(a2) * R * 0.2, cy + Math.sin(a2) * R * 0.2, z + zSide * 0.002, 0, 0, gold[0], gold[1], gold[2]);
        }
        for (k = 0; k < 6; k++) g.tri(cb, cb + 1 + k, cb + 1 + (k + 1) % 6);
      }
      faceSnowflake(1);
      faceSnowflake(-1);
      // snow cap on the post top
      var sb = g.n;
      var sr = 0.17;
      var sc = g.v(0, yt + 0.16, 0, 0.5, 0.5, snow[0], snow[1], snow[2]);
      var sring = g.n;
      for (i = 0; i < 8; i++) {
        var ang = i / 8 * Math.PI * 2;
        var rad = sr * (0.85 + 0.3 * hash1(i * 3.3 + seed));
        g.v(Math.cos(ang) * rad, yt + 0.02, Math.sin(ang) * rad, i / 8, 0, snowB[0], snowB[1], snowB[2]);
      }
      for (i = 0; i < 8; i++) g.tri(sc, sring + i, sring + (i + 1) % 8);
      // snow mound at the foot
      var fb = g.n;
      var fc = g.v(0, 0.16, 0, 0.5, 0.5, snow[0], snow[1], snow[2]);
      var fring = g.n;
      for (i = 0; i < 10; i++) {
        var a2 = i / 10 * Math.PI * 2;
        var rr = 0.42 + 0.16 * hash1(i * 2.1 + seed * 3);
        g.v(Math.cos(a2) * rr, -0.06, Math.sin(a2) * rr, i / 10, 0, snowB[0], snowB[1], snowB[2]);
      }
      for (i = 0; i < 10; i++) g.tri(fc, fring + i, fring + (i + 1) % 10);
      return g.toGeometry();
    })();

    // ---- lantern glass geometry (origin at centre, hangs from y=+0.2)
    var lanternGeo = (function () {
      var g = new Geo();
      var rings = [{ y: -0.24, r: 0.04, c: lin(0xb96426) }, { y: -0.16, r: 0.13, c: lin(0xffb254) }, { y: -0.05, r: 0.18, c: lin(0xffe6a8) }, { y: 0.07, r: 0.16, c: lin(0xffcb74) }, { y: 0.17, r: 0.09, c: lin(0xb96426) }, { y: 0.23, r: 0.03, c: lin(0x5a3418) }];
      var sides = 6, base = g.n, i, j;
      for (j = 0; j < rings.length; j++) {
        var R = rings[j];
        for (i = 0; i < sides; i++) {
          var a = i / sides * Math.PI * 2;
          g.v(Math.cos(a) * R.r, R.y, Math.sin(a) * R.r, i / sides, j / rings.length, R.c[0] * 1.05, R.c[1] * 1.05, R.c[2] * 1.05);
        }
      }
      for (j = 0; j < rings.length - 1; j++) for (i = 0; i < sides; i++) {
        var a0 = base + j * sides + i, b0 = base + j * sides + (i + 1) % sides, c0 = base + (j + 1) * sides + (i + 1) % sides, d0 = base + (j + 1) * sides + i;
        g.quad(a0, b0, c0, d0);
      }
      return g.toGeometry();
    })();

    // ---- place posts
    var n = Math.max(1, Math.round(total / spacing));
    var posts = [], postList = [];
    for (var k = 0; k < n; k++) {
      var s = (k + 0.5) * total / n;
      var f = frameAt(s);
      if (isSkipped(f.t)) { postList.push(null); continue; }
      var side = (k % 2 === 0) ? -1 : 1; // alternate sides
      var x = f.x + f.rx * side * postOffset, z = f.z + f.rz * side * postOffset;
      var gy = groundY(x, z, f.y);
      var baseY = gy - 0.05;
      // inward direction (toward trail centre)
      var inx = -side * f.rx, inz = -side * f.rz;
      var rot = Math.atan2(-inz, inx);
      var post = { x: x, y: baseY, z: z, side: side, rot: rot, t: f.t, s: s, inwardX: inx, inwardZ: inz, lantern: null, index: k };
      postList.push(post); posts.push(post);
    }

    // ---- instanced posts
    var postMesh = new T.InstancedMesh(postGeo, opts.postMaterial || makeWoodMaterial(), posts.length);
    postMesh.name = 'DecorPosts';
    postMesh.castShadow = true; postMesh.receiveShadow = true; postMesh.frustumCulled = false;
    var lanterns = [];
    var dummy = new T.Object3D();
    for (var i = 0; i < posts.length; i++) {
      var pp = posts[i];
      dummy.position.set(pp.x, pp.y, pp.z); dummy.rotation.set(0, pp.rot, 0); dummy.scale.set(1, 1, 1);
      dummy.updateMatrix(); postMesh.setMatrixAt(i, dummy.matrix);
      // lantern position: at the arm end, hanging below the arm
      var lx = pp.x + pp.inwardX * 0.54, lz = pp.z + pp.inwardZ * 0.54, ly = pp.y + postH - 0.68;
      pp.lantern = { x: lx, y: ly, z: lz };
      lanterns.push(pp.lantern);
    }
    postMesh.instanceMatrix.needsUpdate = true;
    group.add(postMesh);

    var lanternMesh = new T.InstancedMesh(lanternGeo, new T.MeshBasicMaterial({ vertexColors: true }), lanterns.length);
    lanternMesh.name = 'DecorLanterns';
    lanternMesh.castShadow = false; lanternMesh.receiveShadow = false; lanternMesh.frustumCulled = false;
    for (i = 0; i < lanterns.length; i++) {
      dummy.position.set(lanterns[i].x, lanterns[i].y, lanterns[i].z); dummy.rotation.set(0, i * 0.9, 0); dummy.scale.set(1, 1, 1);
      dummy.updateMatrix(); lanternMesh.setMatrixAt(i, dummy.matrix);
    }
    lanternMesh.instanceMatrix.needsUpdate = true;
    group.add(lanternMesh);

    // ---- fairy-light catenary strings between consecutive opposite-side posts
    var strings = [], bulbs = [], wirePos = [];
    var palette = [
      [2.0, 1.35, 0.55], [2.0, 1.35, 0.55], [2.2, 1.6, 0.85], [2.2, 1.6, 0.85],
      [1.1, 1.6, 2.3], [2.2, 0.55, 0.35], [0.55, 2.0, 0.95], [2.0, 1.35, 0.55]
    ];
    var segs = 18;
    for (k = 0; k + 1 < postList.length; k++) {
      var pa = postList[k], pb = postList[k + 1];
      if (!pa || !pb) continue;
      if (stringEvery > 0 && (k % stringEvery) !== 0) continue;
      if (Math.abs(pa.s - pb.s) > spacing * 1.8) continue;
      var ax = pa.x + pa.inwardX * 0.12, ay = pa.y + postH + 0.02, az = pa.z + pa.inwardZ * 0.12;
      var bx = pb.x + pb.inwardX * 0.12, by = pb.y + postH + 0.02, bz = pb.z + pb.inwardZ * 0.12;
      var sag = 0.75 + 0.35 * hash1(k * 3.1 + seed);
      // sample wire
      var prev = null;
      for (var q = 0; q <= segs; q++) {
        var tq = q / segs;
        var wx = lerp(ax, bx, tq), wz = lerp(az, bz, tq);
        var wy = lerp(ay, by, tq) - sag * 4 * tq * (1 - tq);
        if (prev) { wirePos.push(prev[0], prev[1], prev[2], wx, wy, wz); }
        prev = [wx, wy, wz];
      }
      // bulbs
      for (var bi = 0; bi < bulbsPerString; bi++) {
        var tb = (bi + 0.5) / bulbsPerString;
        var bxx = lerp(ax, bx, tb), bzz = lerp(az, bz, tb);
        var byy = lerp(ay, by, tb) - sag * 4 * tb * (1 - tb) - 0.07;
        var col = palette[Math.floor(rnd() * palette.length)];
        bulbs.push({ x: bxx, y: byy, z: bzz, r: col[0], g: col[1], b: col[2] });
      }
      strings.push({ ax: ax, ay: ay, az: az, bx: bx, by: by, bz: bz, sag: sag });
    }

    // ---- bulbs (instanced small spheres, HDR instance colours)
    if (bulbs.length) {
      var bulbGeo = new T.SphereGeometry(0.048, 6, 4);
      var bulbMat = new T.MeshBasicMaterial({ color: 0xffffff });
      var bulbMesh = new T.InstancedMesh(bulbGeo, bulbMat, bulbs.length);
      bulbMesh.name = 'DecorFairyBulbs';
      bulbMesh.castShadow = false; bulbMesh.receiveShadow = false; bulbMesh.frustumCulled = false;
      var cTmp = new T.Color();
      for (i = 0; i < bulbs.length; i++) {
        dummy.position.set(bulbs[i].x, bulbs[i].y, bulbs[i].z); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1.15, 1);
        dummy.updateMatrix(); bulbMesh.setMatrixAt(i, dummy.matrix);
        cTmp.setRGB(bulbs[i].r, bulbs[i].g, bulbs[i].b);
        bulbMesh.setColorAt(i, cTmp);
      }
      bulbMesh.instanceMatrix.needsUpdate = true;
      if (bulbMesh.instanceColor) bulbMesh.instanceColor.needsUpdate = true;
      group.add(bulbMesh);
    }
    // ---- wires
    if (wirePos.length) {
      var wg = new T.BufferGeometry();
      wg.setAttribute('position', new T.Float32BufferAttribute(wirePos, 3));
      var wireMat = new T.LineBasicMaterial({ color: 0x1b2230, transparent: true, opacity: 0.85 });
      var wires = new T.LineSegments(wg, wireMat);
      wires.name = 'DecorWires';
      wires.frustumCulled = false;
      group.add(wires);
    }
    // ---- glow points: lantern halos (big) + bulb halos (small)
    function makePoints(list, size, opacity, colMul) {
      if (!list.length) return null;
      var pos = [], col = [];
      for (var q = 0; q < list.length; q++) {
        var p = list[q]; pos.push(p.x, p.y, p.z);
        if (p.r !== undefined) col.push(p.r * colMul, p.g * colMul, p.b * colMul);
        else col.push(2.4 * colMul, 1.55 * colMul, 0.72 * colMul);
      }
      var g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new T.Float32BufferAttribute(col, 3));
      var m = new T.PointsMaterial({
        size: size, map: makeGlowTexture(), transparent: true, depthWrite: false,
        blending: T.AdditiveBlending, vertexColors: true, sizeAttenuation: true,
        opacity: opacity, fog: false
      });
      var pts = new T.Points(g, m);
      pts.frustumCulled = false;
      return pts;
    }
    var lg = makePoints(lanterns, 1.05, 0.78, 0.62); if (lg) { lg.name = 'DecorLanternGlow'; group.add(lg); }
    var bg = makePoints(bulbs, 0.34, 0.85, 0.72); if (bg) { bg.name = 'DecorBulbGlow'; group.add(bg); }

    var drawCalls = 2 + (bulbs.length ? 1 : 0) + (wirePos.length ? 1 : 0) + (lg ? 1 : 0) + (bg ? 1 : 0);
    group.userData = {
      envAsset: 'trailDecor', drawCalls: drawCalls,
      postCount: posts.length, bulbCount: bulbs.length, stringCount: strings.length,
      posts: posts, lanterns: lanterns, bulbs: bulbs, strings: strings,
      triangles: posts.length * (postGeo.index.count / 3) + lanterns.length * (lanternGeo.index.count / 3) + bulbs.length * 8,
      note: 'Posts/lanterns are in world space. glow points use additive sprites; wires are LineSegments (1px).'
    };
    return group;
  }

  /* ================================================================== *
   *  9. buildRockField
   * ================================================================== */
  function buildRockField(placements, opts) {
    opts = opts || {};
    var T = getT();
    placements = placements || [];
    var group = new T.Group(); group.name = 'RockField';
    var seed = opts.seed || 99;
    // --- build a displaced icosahedron boulder (non-indexed for flat shading)
    var ico = new T.IcosahedronGeometry(1, 1);
    var ip = ico.attributes.position;
    var rockPos = [], rockCol = [], rockUv = [], snowPos = [], snowCol = [], snowUv = [];
    var rockA = lin(0x4b566d), rockB = lin(0x2e384e), rockC = lin(0x6f7b93), snowA = lin(0xf2f6ff), snowB = lin(0xbccbe6);
    function disp(x, y, z) {
      return 1 + 0.30 * (vnoise(x * 2.3 + seed, z * 2.3 + y * 1.7) - 0.5) + 0.17 * (vnoise(x * 5.1 + 3.0, y * 5.1 + z * 2.0) - 0.5);
    }
    function bv(x, y, z) {
      var r = disp(x, y, z);
      var px = x * r, py = y * r * 0.80, pz = z * r;
      // flatten the bottom a little so it sits in the snow
      if (py < -0.32) py = -0.32 + (py + 0.32) * 0.35;
      return [px, py, pz];
    }
    var triCount = ip.count / 3;
    for (var f = 0; f < triCount; f++) {
      var v = [], i;
      for (i = 0; i < 3; i++) {
        var ix = f * 3 + i;
        var bx = ip.getX(ix), by = ip.getY(ix), bz = ip.getZ(ix);
        var l = Math.sqrt(bx * bx + by * by + bz * bz) || 1;
        v.push(bv(bx / l, by / l, bz / l));
      }
      // face normal
      var ux = v[1][0] - v[0][0], uy = v[1][1] - v[0][1], uz = v[1][2] - v[0][2];
      var wx = v[2][0] - v[0][0], wy = v[2][1] - v[0][1], wz = v[2][2] - v[0][2];
      var nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
      var nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      var cxm = (v[0][0] + v[1][0] + v[2][0]) / 3, cym = (v[0][1] + v[1][1] + v[2][1]) / 3, czm = (v[0][2] + v[1][2] + v[2][2]) / 3;
      var nn = vnoise(cxm * 2.0 + seed, czm * 2.0 + cym * 1.4);
      var shade = 0.72 + 0.4 * nn + 0.16 * Math.max(0, ny);
      var c = mix3(mix3(rockA, rockB, 0.25 + 0.6 * nn), rockC, Math.max(0, ny) * 0.45);
      c = mul3(c, shade);
      for (i = 0; i < 3; i++) {
        rockPos.push(v[i][0], v[i][1], v[i][2]);
        rockUv.push(v[i][0] * 0.6 + v[i][2] * 0.3 + 0.5, v[i][1] * 0.6 + 0.5);
        rockCol.push(c[0], c[1], c[2]);
      }
      // snow blanket: top-facing triangles above a wavy threshold
      var thr = 0.16 + 0.16 * (vnoise(cxm * 2.7 + 4.0, czm * 2.7 + 1.0) - 0.5);
      if (cym > thr && ny > 0.22) {
        var sc = mix3(snowA, snowB, clamp(0.25 + 0.6 * nn, 0, 1));
        for (i = 0; i < 3; i++) {
          var q = v[i];
          snowPos.push(q[0] * 1.055, q[1] + 0.055, q[2] * 1.055);
          snowUv.push(q[0] * 0.5 + 0.5, q[2] * 0.5 + 0.5);
          snowCol.push(sc[0], sc[1], sc[2]);
        }
      }
    }
    function buildGeo(pos, col, uv) {
      var g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new T.Float32BufferAttribute(col, 3));
      g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
      g.computeVertexNormals();
      g.computeBoundingSphere();
      return g;
    }
    var rockGeo = buildGeo(rockPos, rockCol, rockUv);
    var snowGeo = buildGeo(snowPos, snowCol, snowUv);
    var rockMat = opts.rockMaterial || new T.MeshStandardMaterial({ color: 0xffffff, map: makeRockTexture(), vertexColors: true, roughness: 0.93, metalness: 0.02, flatShading: true });
    var snowMat = opts.snowMaterial || new T.MeshStandardMaterial({ color: 0xffffff, map: makeSnowTexture(), vertexColors: true, roughness: 0.84, metalness: 0.0, flatShading: true });
    var rockMesh = new T.InstancedMesh(rockGeo, rockMat, placements.length);
    rockMesh.name = 'RockInstances'; rockMesh.castShadow = true; rockMesh.receiveShadow = true; rockMesh.frustumCulled = false;
    var snowMesh = new T.InstancedMesh(snowGeo, snowMat, placements.length);
    snowMesh.name = 'RockSnowCaps'; snowMesh.castShadow = true; snowMesh.receiveShadow = true; snowMesh.frustumCulled = false;
    var dummy = new T.Object3D();
    for (var i = 0; i < placements.length; i++) {
      var p = placements[i], sc = p.scale === undefined ? 1 : p.scale;
      dummy.position.set(p.x || 0, (p.y || 0) - 0.20 * sc, p.z || 0);
      dummy.rotation.set(0, p.rot || 0, 0);
      dummy.scale.set(sc * (p.sx || 1), sc * (p.sy || 0.85), sc * (p.sz || 1));
      dummy.updateMatrix();
      rockMesh.setMatrixAt(i, dummy.matrix);
      snowMesh.setMatrixAt(i, dummy.matrix);
    }
    rockMesh.instanceMatrix.needsUpdate = true; snowMesh.instanceMatrix.needsUpdate = true;
    group.add(rockMesh, snowMesh);
    group.userData = {
      envAsset: 'rockField', drawCalls: 2, count: placements.length,
      trianglesPerRock: triCount, snowTrianglesPerRock: snowPos.length / 9,
      triangles: placements.length * (triCount + snowPos.length / 9),
      materials: { rock: rockMat, snow: snowMat },
      note: 'Instances sink by 0.20*scale; pass y = ground height. Snow caps are the top-facing faces of the same boulder.'
    };
    return group;
  }

  /* ------------------------------------------------------------------ *
   *  10. Exports
   * ------------------------------------------------------------------ */
  function disposeEnvTextures() {
    for (var k in _tex) { if (_tex.hasOwnProperty(k) && _tex[k] && _tex[k].dispose) _tex[k].dispose(); }
    _tex = {};
  }

  var API = {
    version: '1.1.0',
    buildSnowTunnel: buildSnowTunnel,
    buildInstancedPines: buildInstancedPines,
    buildMountainRing: buildMountainRing,
    buildTrailDecor: buildTrailDecor,
    buildRockField: buildRockField,
    // long-route (1 km) helpers — new in 1.1.0, backward compatible
    suggestMountainRing: suggestMountainRing,
    planLongRouteEnv: planLongRouteEnv,
    buildLongRouteEnv: buildLongRouteEnv,
    resolveCenterline: resolveCenterline,
    makeSignTexture: makeSignTexture,
    makeGlowTexture: makeGlowTexture,
    makeSnowTexture: makeSnowTexture,
    makeStoneTexture: makeStoneTexture,
    makeRockTexture: makeRockTexture,
    makeIceTexture: makeIceTexture,
    makeIceGlowTexture: makeIceGlowTexture,
    disposeEnvTextures: disposeEnvTextures,
    // small utils reused by the test harness / lead
    _util: { clamp: clamp, lerp: lerp, smoothstep: smoothstep, hash1: hash1, vnoise: vnoise, fbm: fbm, ridged: ridged, mulberry32: mulberry32, lin: lin }
  };
  global.EnvAssets = API;
  // convenience globals (lead may call either form)
  global.buildSnowTunnel = buildSnowTunnel;
  global.buildInstancedPines = buildInstancedPines;
  global.buildMountainRing = buildMountainRing;
  global.buildTrailDecor = buildTrailDecor;
  global.buildRockField = buildRockField;
  global.buildLongRouteEnv = buildLongRouteEnv;
  global.planLongRouteEnv = planLongRouteEnv;
  global.suggestMountainRing = suggestMountainRing;
})(typeof window !== 'undefined' ? window : this);
