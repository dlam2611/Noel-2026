(() => {
      const T = THREE;

      // Proper sRGB -> Linear conversion for Three.js r128 with sRGBEncoding output
      const lin = (hex) => new T.Color(hex).convertSRGBToLinear();

// Shared constants. Paste right after `const lin = ...;` (before the renderer).
// Everything else reads from ATMO, so tuning happens in ONE place.
// ============================================================================
      const ATMO = {
        // One shared moon direction: visible moon mesh, sky aureole, moonlight,
        // and the shadow map all derive from this vector. NEVER duplicate it.
        // (-0.38, 0.32, -0.87) → elevation ≈ 18.7°, azimuth ≈ -23.6° (left of -Z).
        moonDir: new T.Vector3(-0.38, 0.32, -0.87).normalize(),
        exposure: 1.12,                       // ACES exposure; fog hexes below are tuned for 1.12
        // FogExp2 (linear color via lin(hex).getHex() exactly like the original).
        // hex is chosen so sRGB(ACES(linear(hex) * 1.12)) == horizon sky display value.
        fog: {
          1: { color: 0x242940, density: 0.0036 },   // display ≈ (0.080, 0.100, 0.200) deep blue
          2: { color: 0x2c2346, density: 0.0052 }    // display ≈ (0.110, 0.075, 0.240) cosmic violet
        },
        hemi: {
          1: { sky: 0x9db8ff, ground: 0x2a3558, intensity: 0.52 },  // cool sky fill / dark snow-bounce
          2: { sky: 0xb79bff, ground: 0x35236b, intensity: 0.62 }
        },
        moon: {
          color: 0xd6e2ff,      // slightly desaturated cool blue-white (keeps snow from going cyan)
          intensity: 1.35,      // ACES 1.12: lit snow ≈ 0.66/0.74/0.89 display, shadowed ≈ 0.42/0.52/0.75
          dist: 85,             // directional light distance from its target along moonDir
          range: 42,            // shadow ortho half-extent (m). 2048 map → ~4 cm texel
          near: 10,
          far: 175,
          bias: -0.00045,
          normalBias: 0.045
        },
        warmFill: { color: 0xffc48a, intensity: 0.20 }, // shadowless warm bounce/fill, cool-warm balance
        // Practical palette (apply to buildLamp / buildCampfire / buildTeleportPortal).
        practical: {
          lantern: { color: 0xffb45e, intensity: 2.0, distance: 15, decay: 1.6 },
          fire: { color: 0xff7a2a, intensity: 2.5, distance: 17, decay: 1.45 },
          window: 0xffb055,
          portal: 0x59c8ff
        }
      };


      const isLikelyMobile =
        (window.matchMedia && window.matchMedia("(pointer: coarse)").matches) ||
        /Android|iPhone|iPad|iPod|Mobile|Tablet/i.test(navigator.userAgent);
      // Round 11 (mobile): bổ sung RAM ≤ 4GB (navigator.deviceMemory) vào tiêu chí máy yếu — điện thoại/tablet
      // tầm trung nhiều core nhưng RAM thấp vẫn cần path nhẹ (tắt bóng đổ, giảm đèn, DPR thấp hơn).
      const isWeakDevice =
        isLikelyMobile || (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4) ||
        (navigator.deviceMemory && navigator.deviceMemory <= 4);

      // =========================================================================
      // 1. RENDERER, SCENE, CAMERA
      // =========================================================================
// Replace: `const renderer = new T.WebGLRenderer({ ... }); ... scene.fog = ...`
// (original lines ~585-600). Camera creation stays as-is.
// ============================================================================
      const renderer = new T.WebGLRenderer({
        antialias: true, // Round 18: bật MSAA cả mobile để hết răng cưa (đồ họa điện thoại đỡ xấu)
        powerPreference: "high-performance"
      });
      // Round 11 (mobile): máy yếu/điện thoại cap DPR 1.25 (trước đây 1.0 → sau tier 0.82× chỉ còn ~0.8 px/CSS px,
      // nhoẹt trên màn DPR3). Với base 1.25, tier 2 (mặc định máy yếu) = 1.025 → nét ~1× CSS; tụt sâu hơn chỉ khi FPS thật thấp.
      let currentPixelRatio = Math.min(window.devicePixelRatio || 1, isWeakDevice ? 1.5 : 1.75);
      renderer.setPixelRatio(currentPixelRatio);
      renderer.setSize(window.innerWidth, window.innerHeight);
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = isWeakDevice ? T.PCFShadowMap : T.PCFSoftShadowMap;
      // r128: ACESFilmicToneMapping is the best built-in option here (AgX is not
      // in r128).  NoToneMapping would clip lanterns/aurora; Reinhard is flat.
      renderer.outputEncoding = T.sRGBEncoding;
      renderer.toneMapping = T.ACESFilmicToneMapping;
      renderer.toneMappingExposure = ATMO.exposure;
      document.body.appendChild(renderer.domElement);
      if (isWeakDevice) document.body.classList.add("perf-low");

      const scene = new T.Scene();
      // Fog color matches the horizon sky at the shipped exposure (see ATMO.fog).
      scene.fog = new T.FogExp2(lin(ATMO.fog[1].color).getHex(), ATMO.fog[1].density);


      const camera = new T.PerspectiveCamera(54, window.innerWidth / window.innerHeight, 0.1, 1500);

      const world1Group = new T.Group();
      const world2Group = new T.Group();
      world2Group.visible = false;
      scene.add(world1Group, world2Group);
      let activeWorld = 1;
      let buildWorld = 1;

      let seed = 4219;
      const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

      // =========================================================================
      // 2. PROCEDURAL TEXTURES
      // =========================================================================
      function makeGlowTexture(inner = "rgba(255,255,255,1)", mid = "rgba(255,230,170,0.45)") {
        const c = document.createElement("canvas");
        c.width = c.height = 128;
        const ctx = c.getContext("2d");
        const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
        g.addColorStop(0, inner);
        g.addColorStop(0.28, mid);
        g.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 128, 128);
        const tex = new T.CanvasTexture(c);
        tex.encoding = T.sRGBEncoding;
        return tex;
      }

      function makeSnowTexture() {
        const c = document.createElement("canvas");
        c.width = c.height = 512;
        const ctx = c.getContext("2d");
        ctx.fillStyle = "#dce7fa";
        ctx.fillRect(0, 0, 512, 512);
        for (let i = 0; i < 7000; i++) {
          const x = rand() * 512;
          const y = rand() * 512;
          const r = 0.6 + rand() * 2.2;
          const bright = rand() > 0.4;
          ctx.fillStyle = bright ? "rgba(255,255,255,0.5)" : "rgba(176,200,236,0.34)";
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
        }
        const tex = new T.CanvasTexture(c);
        tex.wrapS = tex.wrapT = T.RepeatWrapping;
        tex.repeat.set(16, 16);
        tex.encoding = T.sRGBEncoding;
        return tex;
      }

      function makeStoneTexture() {
        const c = document.createElement("canvas");
        c.width = c.height = 512;
        const ctx = c.getContext("2d");
        ctx.fillStyle = "#95abc9";
        ctx.fillRect(0, 0, 512, 512);
        const rows = 8;
        const h = 512 / rows;
        for (let r = 0; r < rows; r++) {
          const offset = (r % 2) * 32;
          const cols = 6;
          const w = 512 / cols;
          for (let col = -1; col <= cols; col++) {
            const x = col * w + offset + 4;
            const y = r * h + 4;
            const shade = 74 + Math.floor(rand() * 26);
            ctx.fillStyle = `rgb(${shade}, ${shade + 11}, ${shade + 28})`;
            ctx.beginPath();
            if (ctx.roundRect) ctx.roundRect(x, y, w - 8, h - 8, 12);
            else ctx.rect(x, y, w - 8, h - 8);
            ctx.fill();
            ctx.strokeStyle = "rgba(225,238,255,0.45)";
            ctx.lineWidth = 2;
            ctx.stroke();
          }
        }
        const tex = new T.CanvasTexture(c);
        tex.wrapS = tex.wrapT = T.RepeatWrapping;
        tex.repeat.set(4, 4);
        tex.encoding = T.sRGBEncoding;
        return tex;
      }

      function makeWoodTexture(baseHex, lineHex) {
        const c = document.createElement("canvas");
        c.width = c.height = 256;
        const ctx = c.getContext("2d");
        ctx.fillStyle = baseHex;
        ctx.fillRect(0, 0, 256, 256);
        for (let y = 0; y < 256; y += 22) {
          ctx.fillStyle = lineHex;
          ctx.fillRect(0, y, 256, 3);
          ctx.fillStyle = "rgba(255,255,255,0.06)";
          ctx.fillRect(0, y + 3, 256, 2);
        }
        const tex = new T.CanvasTexture(c);
        tex.wrapS = tex.wrapT = T.RepeatWrapping;
        tex.encoding = T.sRGBEncoding;
        return tex;
      }

      function makeCandyTexture() {
        const c = document.createElement("canvas");
        c.width = c.height = 128;
        const ctx = c.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, 128, 128);
        ctx.fillStyle = "#d41e2a";
        for (let i = -128; i < 256; i += 32) {
          ctx.beginPath();
          ctx.moveTo(i, 0);
          ctx.lineTo(i + 16, 0);
          ctx.lineTo(i + 144, 128);
          ctx.lineTo(i + 128, 128);
          ctx.closePath();
          ctx.fill();
        }
        const tex = new T.CanvasTexture(c);
        tex.wrapS = tex.wrapT = T.RepeatWrapping;
        tex.repeat.set(3, 1);
        tex.encoding = T.sRGBEncoding;
        return tex;
      }

      function makeMoonTexture() {
        const c = document.createElement("canvas");
        c.width = c.height = 256;
        const ctx = c.getContext("2d");
        ctx.fillStyle = "#fff8e2";
        ctx.fillRect(0, 0, 256, 256);
        for (let i = 0; i < 42; i++) {
          const x = rand() * 256;
          const y = rand() * 256;
          const r = 6 + rand() * 24;
          ctx.fillStyle = `rgba(218, 206, 178, ${0.14 + rand() * 0.22})`;
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
        }
        const tex = new T.CanvasTexture(c);
        tex.encoding = T.sRGBEncoding;
        return tex;
      }

      const glowTex = makeGlowTexture();
      const warmGlowTex = makeGlowTexture("rgba(255,244,205,1)", "rgba(255,168,62,0.44)");
      const smokeTex = makeGlowTexture("rgba(226,238,255,0.68)", "rgba(195,215,245,0.22)");
      const snowTex = makeSnowTexture();
      const stoneTex = makeStoneTexture();
      const warmWoodTex = makeWoodTexture("#874d28", "#4e2812");
      const blueWoodTex = makeWoodTexture("#456996", "#2a4569");
      const candyTex = makeCandyTexture();
      const moonTex = makeMoonTexture();

      // =========================================================================
      // 3. CHRISTMAS NIGHT SKY + COSMIC PORTAL DIMENSION SKY
      // =========================================================================
// Replace the original sky block: `const skyUniforms = { ... }; const skyGeo = ...;
// const skyMat = new T.ShaderMaterial({ ... });` (original lines ~762-848).
// Keep `const skyRig = ...; scene.add(skyRig); const skyDome = ...;` after it.
//
// Display-referred colors (no tone map on ShaderMaterial):
//   zenith  ≈ (0.010, 0.014, 0.040)  #03040a
//   mid     ≈ (0.026, 0.034, 0.086)  #07090f
//   horizon ≈ (0.075, 0.088, 0.185)  #13172f   (fog display target: 0.080/0.100/0.200)
// ============================================================================
      const skyUniforms = {
        uTime: { value: 0 },
        uDimension: { value: 0 },
        // shared moon direction (sky aureole); the moon mesh & DirectionalLight use ATMO.moonDir too
        uMoonDir: { value: ATMO.moonDir },
        // star point size is in device pixels; keep it crisp on HiDPI
        uPixelRatio: { value: Math.min(renderer.getPixelRatio(), 2.0) }
      };
      const skyGeo = new T.SphereGeometry(285, 64, 48);
      const skyMat = new T.ShaderMaterial({
        side: T.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: skyUniforms,
        vertexShader: `
          varying vec3 vDir;
          void main() {
            // The dome is translated with the camera (skyRig), so the view
            // direction must be object-space, not normalize(worldPos).
            vDir = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: (isWeakDevice ? "#define LITE_SKY 1\n" : "") + `
          uniform float uTime;
          uniform float uDimension;
          uniform vec3 uMoonDir;
          varying vec3 vDir;

          float hash21(vec2 p) {
            p = fract(p * vec2(123.34, 456.21));
            p += dot(p, p + 45.32);
            return fract(p.x * p.y);
          }
          float noise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            vec2 u = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
              mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
              u.y
            );
          }
          float fbm(vec2 p) {
            float v = 0.0;
            float a = 0.5;
          #ifdef LITE_SKY
            for (int i = 0; i < 1; i++) {
          #else
            for (int i = 0; i < 4; i++) {
          #endif
              v += a * noise(p);
              p = p * 2.03 + vec2(17.3, 9.1);
              a *= 0.5;
            }
          #ifdef LITE_SKY
            return v * 2.0;
          #else
            return v;
          #endif
          }

          void main() {
            vec3 dir = normalize(vDir);
            float h = clamp(dir.y, 0.0, 1.0);
            float az = atan(dir.x, -dir.z);          // 0 = toward -Z (village / moon side)
            float t = uTime;
            float dim = clamp(uDimension, 0.0, 1.0);

            // ---- 1. base gradient: deep midnight navy -> indigo -> violet horizon
            vec3 zenith  = mix(vec3(0.010, 0.014, 0.040), vec3(0.018, 0.008, 0.055), dim);
            vec3 midSky  = mix(vec3(0.026, 0.034, 0.086), vec3(0.055, 0.020, 0.120), dim);
            vec3 horizon = mix(vec3(0.075, 0.088, 0.185), vec3(0.150, 0.060, 0.235), dim);
            vec3 col = mix(horizon, midSky, smoothstep(0.0, 0.26, h));
            col = mix(col, zenith, smoothstep(0.22, 0.82, h));

            // violet airglow hugging the horizon (warmer/stronger on the aurora side)
            float violetMask = smoothstep(0.0, 0.04, h) * exp(-h * 9.0);
            col += mix(vec3(0.030, 0.010, 0.055), vec3(0.050, 0.025, 0.100), dim)
                 * violetMask * (0.55 + 0.45 * sin(az * 0.7 + 0.9));

            // ---- 2. faint Milky Way band (great circle through the default -Z view)
            float mwX = dot(dir, normalize(vec3(0.86, 0.38, 0.16))) / 0.22;
            float mwBand = exp(-mwX * mwX);
          #ifdef LITE_SKY
            float mwNoise = 0.72;
          #else
            float mwNoise = fbm(vec2(az * 2.4 + 1.7, h * 5.5 + 0.4));
          #endif
            col += mix(vec3(0.030, 0.034, 0.060), vec3(0.065, 0.028, 0.085), dim)
                 * mwBand * (0.25 + 0.75 * mwNoise) * mix(0.85, 1.15, dim);

            // ---- 3. thin high-altitude cirrus (slow drift, moon/aurora tinted)
            float cMask = smoothstep(0.06, 0.20, h) * (1.0 - smoothstep(0.48, 0.78, h));
          #ifdef LITE_SKY
            float cirrus = 0.0;
          #else
            float c1 = fbm(vec2(az * 1.6 + t * 0.004, h * 8.0 + 1.3));
            float c2 = fbm(vec2(az * 3.8 - t * 0.006 + 4.0, h * 14.0));
            float cirrus = smoothstep(0.50, 0.78, c1) * (0.50 + 0.50 * c2);
          #endif
            col += mix(vec3(0.10, 0.12, 0.18), vec3(0.14, 0.09, 0.20), dim)
                 * cirrus * cMask * 0.34;

            // ---- 4. aurora ribbon A — main green/teal curtain with vertical rays
            float a1 = az * 1.35 + 0.55;
            float hc1 = 0.32 + 0.10 * sin(a1 * 1.0 + 0.6) + 0.045 * sin(a1 * 2.7 - t * 0.07)
                      + 0.028 * sin(a1 * 5.1 + t * 0.05);
            float below1 = smoothstep(hc1 - 0.055, hc1, h);
            float above1 = exp(-max(h - hc1, 0.0) * 2.4);
            float prof1 = below1 * above1;
          #ifdef LITE_SKY
            float patch1 = 0.55 + 0.45 * sin(a1 * 1.7 + t * 0.11 + 0.6);
            float rayN1 = 0.5 + 0.5 * sin(a1 * 2.3 - h * 1.4 + t * 0.07);
          #else
            float patch1 = 0.30 + 0.70 * smoothstep(0.24, 0.62, fbm(vec2(a1 * 1.25 + t * 0.020, 3.1)));
            float rayN1 = fbm(vec2(a1 * 6.5 + t * 0.05, h * 1.6 + t * 0.03));
          #endif
            float fine1 = clamp(0.5 + 0.5 * sin(a1 * 44.0 + rayN1 * 9.0 + h * 2.0 + t * 0.30), 0.0, 1.0);
            float rays1 = 0.36 + 0.64 * pow(max(fine1, 1e-4), 2.2) * (0.55 + 0.45 * rayN1);
            float band1 = smoothstep(0.05, 0.13, h) * (1.0 - smoothstep(0.66, 0.94, h));
            float banding1 = 0.92 + 0.08 * sin(h * 110.0 + rayN1 * 4.0 + t * 0.25);
            vec3 c1a = mix(vec3(0.10, 0.78, 0.42), vec3(0.10, 0.80, 0.95), dim);   // low: green / cyan
            vec3 c1b = mix(vec3(0.08, 0.52, 0.72), vec3(0.55, 0.30, 0.95), dim);   // mid: teal / violet
            vec3 c1c = mix(vec3(0.46, 0.20, 0.72), vec3(0.98, 0.62, 0.26), dim);   // top: magenta / gold
            vec3 aur1 = mix(c1a, c1b, smoothstep(hc1, hc1 + 0.14, h));
            aur1 = mix(aur1, c1c, smoothstep(hc1 + 0.12, hc1 + 0.40, h));
            col += aur1 * prof1 * patch1 * rays1 * band1 * banding1 * mix(0.70, 0.55, dim);

            // ---- 5. aurora ribbon B — higher, softer, more violet second arc
            float a2 = az * 0.85 - 1.35;
            float hc2 = 0.50 + 0.11 * sin(a2 * 1.2 + 2.1) + 0.04 * sin(a2 * 3.3 + t * 0.06);
            float below2 = smoothstep(hc2 - 0.07, hc2, h);
            float above2 = exp(-max(h - hc2, 0.0) * 2.6);
            float prof2 = below2 * above2;
          #ifdef LITE_SKY
            float patch2 = 0.55 + 0.45 * sin(a2 * 1.4 + t * 0.09 + 2.0);
            float rayN2 = 0.5 + 0.5 * sin(a2 * 2.0 + h * 1.2 + t * 0.06);
          #else
            float patch2 = 0.35 + 0.65 * smoothstep(0.30, 0.68, fbm(vec2(a2 * 1.1 + t * 0.014 + 5.0, 1.7)));
            float rayN2 = fbm(vec2(a2 * 5.0 - t * 0.04, h * 1.4 + 2.0));
          #endif
            float fine2 = clamp(0.5 + 0.5 * sin(a2 * 36.0 + rayN2 * 8.0 + t * 0.22), 0.0, 1.0);
            float rays2 = 0.35 + 0.65 * pow(max(fine2, 1e-4), 2.2);
            float band2 = smoothstep(0.12, 0.22, h) * (1.0 - smoothstep(0.80, 0.97, h));
            vec3 c2a = mix(vec3(0.10, 0.45, 0.60), vec3(0.10, 0.55, 0.90), dim);
            vec3 c2b = mix(vec3(0.50, 0.20, 0.70), vec3(0.95, 0.55, 0.30), dim);
            vec3 aur2 = mix(c2a, c2b, smoothstep(hc2, hc2 + 0.22, h));
            col += aur2 * prof2 * patch2 * rays2 * band2 * mix(0.40, 0.34, dim);

            // ---- 6. broad low aurora glow / airglow
          #ifdef LITE_SKY
            float glowMask = 0.55 + 0.45 * sin(az * 1.6 + 0.9 + t * 0.03);
          #else
            float glowMask = smoothstep(0.25, 0.80, fbm(vec2(az * 1.1 + t * 0.02, 4.7)));
          #endif
            col += mix(vec3(0.020, 0.075, 0.060), vec3(0.060, 0.030, 0.090), dim)
                 * exp(-h * 6.5) * (0.35 + 0.65 * glowMask);

            // ---- 7. moon aureole (shares uMoonDir with the moon mesh + moonlight)
            vec3 md = normalize(uMoonDir);
            float mDot = max(dot(dir, md), 0.0);
            vec3 glowCol = mix(vec3(0.55, 0.66, 0.95), vec3(0.72, 0.50, 0.95), dim);
          #ifdef LITE_SKY
            // Trăng + quầng đã có moonMesh/moonHalo/moonAura sprite; bỏ 3 lệnh pow nặng mỗi pixel
            col += glowCol * smoothstep(0.93, 1.0, mDot) * 0.10;
          #else
            col += glowCol * (pow(mDot, 180.0) * 0.42 + pow(mDot, 22.0) * 0.10 + pow(mDot, 5.0) * 0.035);
          #endif

            // ---- 8. dither: breaks 8-bit banding in the dark gradient (static, no shimmer)
            col = max(col, vec3(0.0));
            col += (hash21(gl_FragCoord.xy) - 0.5) / 255.0;

            gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
          }
        `
      });


      const skyRig = new T.Group();
      scene.add(skyRig);
      const skyDome = new T.Mesh(skyGeo, skyMat);
      skyRig.add(skyDome);

// Replace the original starfield block (original lines ~854-910):
//   `// Twinkling Starfield` ... `skyRig.add(new T.Points(starGeo, starMat));`
// IMPORTANT: keeps exactly the same 5 rand() calls per star (theta, elev, dist,
// tint, phase) and the same STAR_COUNT, so the shared `rand()` PRNG stream —
// and therefore the procedural village layout / textures — is UNCHANGED.
// New per-star size/brightness come from deterministic hashes (no rand()).
// ============================================================================
      // Twinkling Starfield (additive, soft, varied magnitude, HiDPI-correct)
      const STAR_COUNT = 1250;
      const starPos = new Float32Array(STAR_COUNT * 3);
      const starCol = new Float32Array(STAR_COUNT * 3);
      const starPhase = new Float32Array(STAR_COUNT);
      const starSize = new Float32Array(STAR_COUNT);
      const starHash = (n) => {
        const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
        return s - Math.floor(s);
      };
      for (let i = 0; i < STAR_COUNT; i++) {
        const theta = rand() * Math.PI * 2;
        const elev = 0.07 + Math.pow(rand(), 0.72) * 1.4;
        const dist = 215 + rand() * 20;
        starPos[i * 3] = Math.cos(theta) * Math.cos(elev) * dist;
        starPos[i * 3 + 1] = Math.sin(elev) * dist;
        starPos[i * 3 + 2] = Math.sin(theta) * Math.cos(elev) * dist;
        const tint = rand();
        // brighter stars are rarer: pow(hash, 3) keeps most stars dim
        const mag = 0.55 + 1.15 * Math.pow(starHash(i + 11.3), 3.0);
        if (tint < 0.25) {
          starCol[i * 3] = 1.0 * mag; starCol[i * 3 + 1] = 0.88 * mag; starCol[i * 3 + 2] = 0.64 * mag;
        } else if (tint < 0.55) {
          starCol[i * 3] = 0.72 * mag; starCol[i * 3 + 1] = 0.88 * mag; starCol[i * 3 + 2] = 1.0 * mag;
        } else {
          starCol[i * 3] = 1.0 * mag; starCol[i * 3 + 1] = 1.0 * mag; starCol[i * 3 + 2] = 1.0 * mag;
        }
        starPhase[i] = rand() * Math.PI * 2;
        // display px size: 0.9..3.9, biased to small; HiDPI handled by uPixelRatio
        starSize[i] = 0.9 + 3.0 * Math.pow(starHash(i * 1.7 + 3.1), 4.0);
      }
      const starGeo = new T.BufferGeometry();
      starGeo.setAttribute("position", new T.BufferAttribute(starPos, 3));
      starGeo.setAttribute("color", new T.BufferAttribute(starCol, 3));
      starGeo.setAttribute("aPhase", new T.BufferAttribute(starPhase, 1));
      starGeo.setAttribute("aSize", new T.BufferAttribute(starSize, 1));
      const starMat = new T.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        fog: false,
        vertexColors: true,
        blending: T.AdditiveBlending,
        uniforms: { uTime: skyUniforms.uTime, uPixelRatio: skyUniforms.uPixelRatio },
        vertexShader: `
          attribute float aPhase;
          attribute float aSize;
          varying vec3 vColor;
          varying float vAlpha;
          uniform float uTime;
          uniform float uPixelRatio;
          void main() {
            vColor = color;
            // slow twinkle; a few stars shimmer faster (per-star phase)
            float speed = 0.9 + 1.7 * fract(aPhase * 0.37);
            float tw = 0.72 + 0.28 * sin(uTime * speed + aPhase);
            vAlpha = tw;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            gl_PointSize = aSize * uPixelRatio * (250.0 / max(-mv.z, 1.0));
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: `
          varying vec3 vColor;
          varying float vAlpha;
          void main() {
            vec2 pc = gl_PointCoord - 0.5;
            float d = length(pc) * 2.0;
            if (d > 1.0) discard;
            float halo = pow(1.0 - d, 2.6);            // soft airy halo
            float core = pow(max(0.0, 1.0 - d * 2.3), 3.0); // hot center
            float a = (halo * 0.55 + core * 0.85) * vAlpha;
            gl_FragColor = vec4(vColor * (0.85 + 0.5 * core), a);
          }
        `
      });
      skyRig.add(new T.Points(starGeo, starMat));


// Replace: `// Textured Moon & Soft Halo` ... `skyRig.add(moonHalo);`
// (original lines ~912-935). moonDir now aliases ATMO.moonDir (single source).
// ============================================================================
      // Textured Moon & Soft Halo (moon mesh + halo + wide aura all share ATMO.moonDir)
      const moonDir = ATMO.moonDir;
      const moonPos = moonDir.clone().multiplyScalar(195);
      const moonMesh = new T.Mesh(
        new T.SphereGeometry(8.0, 32, 24),
        new T.MeshBasicMaterial({ map: moonTex, color: lin(0xfff6e6), fog: false })
      );
      moonMesh.position.copy(moonPos);
      skyRig.add(moonMesh);

      const moonHalo = new T.Sprite(
        new T.SpriteMaterial({
          map: glowTex,
          color: lin(0xbcd4ff),
          transparent: true,
          opacity: 0.34,
          blending: T.AdditiveBlending,
          depthWrite: false,
          fog: false
        })
      );
      moonHalo.position.copy(moonPos);
      moonHalo.scale.set(58, 58, 1);
      skyRig.add(moonHalo);

      // very wide, very faint atmospheric aura (keeps the halo from reading as a hard sticker)
      const moonAura = new T.Sprite(
        new T.SpriteMaterial({
          map: glowTex,
          color: lin(0x9fb8ff),
          transparent: true,
          opacity: 0.07,
          blending: T.AdditiveBlending,
          depthWrite: false,
          fog: false
        })
      );
      moonAura.position.copy(moonPos);
      moonAura.scale.set(120, 120, 1);
      skyRig.add(moonAura);


      // ===== Round 5: Xe kéo ông già Noel trên trời — vẽ canvas rõ ràng, rực rỡ (trước đây là bóng tối 0x09132e) =====
      function makeSantaSleighTexture(legPhase = 0) {
        const cv = document.createElement("canvas");
        cv.width = 1024; cv.height = 512;
        const c = cv.getContext("2d");
        const GOLD = "#ffd27a", GOLD2 = "#ffb347", RED = "#d8232f", RED_D = "#a81722", CREAM = "#fff4dc";
        // ambient warm glow behind the sleigh
        let g0 = c.createRadialGradient(560, 286, 20, 560, 286, 360);
        g0.addColorStop(0, "rgba(255,214,140,0.36)");
        g0.addColorStop(0.42, "rgba(255,170,90,0.16)");
        g0.addColorStop(1, "rgba(255,150,70,0)");
        c.fillStyle = g0; c.fillRect(0, 0, 1024, 512);

        // trailing stardust
        c.save();
        c.shadowColor = "rgba(255,225,150,0.95)"; c.shadowBlur = 14;
        for (let i = 0; i < 46; i++) {
          const t = i / 45;
          const x = 900 + t * 108 + Math.sin(i * 2.1) * 8;
          const y = 300 + Math.sin(i * 1.7) * 52 - t * 22;
          const r = 1.2 + (1 - t) * 2.6 + (i % 5 === 0 ? 2 : 0);
          c.fillStyle = i % 4 === 0 ? "#fff6d8" : (i % 4 === 1 ? GOLD : "#ffd9a0");
          c.globalAlpha = 0.35 + 0.6 * (1 - t);
          c.beginPath(); c.arc(x, y, r, 0, 6.2832); c.fill();
        }
        c.globalAlpha = 1;
        // four-point sparkles
        for (const [sx, sy, sr] of [[930, 240, 11], [978, 322, 8], [896, 196, 7], [1002, 272, 6], [842, 150, 6]]) {
          c.fillStyle = "#fff7dc";
          for (let k = 0; k < 2; k++) {
            c.save(); c.translate(sx, sy); c.rotate(k * Math.PI / 2);
            c.beginPath(); c.moveTo(0, -sr); c.quadraticCurveTo(2.2, -2.2, sr, 0); c.quadraticCurveTo(2.2, 2.2, 0, sr); c.quadraticCurveTo(-2.2, 2.2, -sr, 0); c.quadraticCurveTo(-2.2, -2.2, 0, -sr); c.fill();
            c.restore();
          }
        }
        c.restore();

        // ---- reindeer (drawn back-to-front, facing left) ----
        function drawDeer(x, y, sc, lead, ph = 0) {
          c.save(); c.translate(x, y); c.scale(sc, sc);
          c.lineCap = "round"; c.lineJoin = "round";
          const sw = Math.sin(((legPhase || 0) + (ph || 0)) * Math.PI * 2), swB = -sw;
          const BODY = "#a96e3f", BODY_D = "#7d4d2a", BODY_L = "#e2ad72", HOOF = "#2f1d12";
          c.shadowColor = "rgba(255,196,120,0.85)"; c.shadowBlur = 10;
          // back legs (gallop phase)
          c.strokeStyle = BODY_D; c.lineWidth = 15;
          c.beginPath(); c.moveTo(36, 18); c.lineTo(64 + sw * 12, 70); c.lineTo(60 + sw * 20, 92 - Math.max(0, sw) * 8); c.stroke();
          c.beginPath(); c.moveTo(22, 22); c.lineTo(26 + swB * 12, 74); c.lineTo(18 + swB * 20, 94 - Math.max(0, swB) * 8); c.stroke();
          // body
          c.fillStyle = BODY;
          c.beginPath(); c.ellipse(0, 0, 78, 34, -0.05, 0, 6.2832); c.fill();
          // belly + back highlight
          c.fillStyle = BODY_L; c.globalAlpha = 0.85;
          c.beginPath(); c.ellipse(-4, -14, 64, 16, -0.08, Math.PI, 2 * Math.PI); c.fill();
          c.globalAlpha = 1; c.fillStyle = BODY_D;
          c.beginPath(); c.ellipse(4, 20, 58, 12, 0.02, 0, Math.PI); c.fill();
          // tail
          c.fillStyle = GOLD; c.beginPath(); c.ellipse(74, -12, 11, 8, 0.4, 0, 6.2832); c.fill();
          // front legs (leaping + gallop phase)
          c.strokeStyle = BODY; c.lineWidth = 15;
          c.beginPath(); c.moveTo(-44, 18); c.lineTo(-80 + swB * 12, 60); c.lineTo(-78 + swB * 20, 86 - Math.max(0, swB) * 8); c.stroke();
          c.beginPath(); c.moveTo(-30, 22); c.lineTo(-44 + sw * 12, 74); c.lineTo(-38 + sw * 20, 96 - Math.max(0, sw) * 8); c.stroke();
          // hooves (follow leg ends)
          c.fillStyle = HOOF;
          for (const [hx, hy] of [[-78 + swB * 20, 90 - Math.max(0, swB) * 8], [-38 + sw * 20, 100 - Math.max(0, sw) * 8], [18 + swB * 20, 94 - Math.max(0, swB) * 8], [60 + sw * 20, 92 - Math.max(0, sw) * 8]]) { c.beginPath(); c.ellipse(hx, hy, 8, 6, 0, 0, 6.2832); c.fill(); }
          // neck + head
          c.strokeStyle = BODY; c.lineWidth = 27;
          c.beginPath(); c.moveTo(-46, -14); c.lineTo(-86, -64); c.stroke();
          c.save(); c.translate(-102, -82); c.rotate(-0.28);
          c.fillStyle = BODY; c.beginPath(); c.ellipse(0, 0, 38, 23, 0, 0, 6.2832); c.fill();
          c.fillStyle = BODY_L; c.beginPath(); c.ellipse(-12, -9, 22, 9, -0.1, 0, 6.2832); c.fill();
          // ear
          c.fillStyle = BODY_D; c.beginPath(); c.ellipse(16, -22, 9, 16, 0.5, 0, 6.2832); c.fill();
          // eye
          c.fillStyle = "#1b120c"; c.beginPath(); c.arc(-16, -7, 3.4, 0, 6.2832); c.fill();
          c.restore();
          // antlers (golden-cream branches)
          c.strokeStyle = GOLD; c.lineWidth = 6;
          const ax = -92, ay = -98;
          for (const dir of [-1, 1]) {
            c.beginPath(); c.moveTo(ax, ay); c.quadraticCurveTo(ax - 8 + dir * 16, ay - 44, ax + dir * 34, ay - 78); c.stroke();
            c.beginPath(); c.moveTo(ax + dir * 8, ay - 30); c.lineTo(ax + dir * 40, ay - 42); c.stroke();
            c.beginPath(); c.moveTo(ax + dir * 20, ay - 52); c.lineTo(ax + dir * 8, ay - 82); c.stroke();
          }
          // harness + bell
          c.strokeStyle = GOLD; c.lineWidth = 6;
          c.beginPath(); c.moveTo(-58, -8); c.quadraticCurveTo(-70, 8, -56, 22); c.stroke();
          c.fillStyle = "#ffe08a"; c.beginPath(); c.arc(-68, 22, 5.5, 0, 6.2832); c.fill();
          // glowing red nose (lead) or dark nose
          if (lead) {
            c.save(); c.shadowColor = "rgba(255,70,50,1)"; c.shadowBlur = 28;
            c.fillStyle = "#ff4b3a"; c.beginPath(); c.arc(-146, -76, 13, 0, 6.2832); c.fill();
            c.fillStyle = "#ffd0b8"; c.beginPath(); c.arc(-149, -80, 4.5, 0, 6.2832); c.fill();
            c.restore();
          } else {
            c.fillStyle = "#3a2214"; c.beginPath(); c.arc(-140, -76, 7, 0, 6.2832); c.fill();
          }
          c.restore();
        }
        drawDeer(505, 300, 0.74, false, 0.00);
        drawDeer(392, 292, 0.82, false, 0.08);
        drawDeer(280, 286, 0.9, false, 0.16);
        drawDeer(164, 300, 0.98, true, 0.24);

        // ---- golden reins from sleigh to reindeer ----
        c.save(); c.strokeStyle = GOLD; c.lineWidth = 3.4; c.shadowColor = "rgba(255,210,130,0.9)"; c.shadowBlur = 8;
        for (const [tx, ty] of [[230, 262], [340, 252], [450, 258], [560, 270]]) {
          c.beginPath(); c.moveTo(640, 304); c.quadraticCurveTo((tx + 640) / 2, 286, tx, ty); c.stroke();
        }
        c.restore();

        // ---- sleigh (crimson + gold, lantern, gift sack) ----
        c.save();
        c.shadowColor = "rgba(255,190,110,0.95)"; c.shadowBlur = 18;
        // runners
        c.strokeStyle = GOLD; c.lineWidth = 12; c.lineCap = "round";
        c.beginPath(); c.moveTo(640, 388); c.quadraticCurveTo(600, 390, 566, 362); c.quadraticCurveTo(548, 340, 574, 332); c.stroke();
        c.beginPath(); c.moveTo(640, 388); c.lineTo(940, 388); c.quadraticCurveTo(986, 386, 984, 352); c.stroke();
        c.strokeStyle = GOLD2; c.lineWidth = 5;
        c.beginPath(); c.moveTo(652, 398); c.lineTo(932, 398); c.stroke();
        // supports
        c.strokeStyle = GOLD; c.lineWidth = 7;
        for (const rx of [690, 800, 910]) { c.beginPath(); c.moveTo(rx, 388); c.lineTo(rx, 336); c.stroke(); }
        // body
        const bodyGrad = c.createLinearGradient(0, 268, 0, 352);
        bodyGrad.addColorStop(0, "#f0414d"); bodyGrad.addColorStop(0.55, RED); bodyGrad.addColorStop(1, RED_D);
        c.fillStyle = bodyGrad;
        c.beginPath();
        c.moveTo(648, 300); c.quadraticCurveTo(642, 336, 672, 348); c.lineTo(908, 348);
        c.quadraticCurveTo(952, 344, 952, 304); c.quadraticCurveTo(952, 276, 916, 272);
        c.lineTo(672, 272); c.quadraticCurveTo(652, 274, 648, 300); c.closePath(); c.fill();
        // curved front scroll + high back
        c.beginPath(); c.moveTo(650, 282); c.quadraticCurveTo(620, 276, 608, 300); c.quadraticCurveTo(626, 304, 640, 316); c.fillStyle = RED; c.fill();
        c.beginPath(); c.moveTo(902, 274); c.quadraticCurveTo(944, 252, 950, 226); c.quadraticCurveTo(930, 220, 912, 244); c.fillStyle = RED_D; c.fill();
        // gold trim
        c.strokeStyle = GOLD; c.lineWidth = 8;
        c.beginPath(); c.moveTo(652, 292); c.quadraticCurveTo(650, 278, 668, 276); c.lineTo(916, 276); c.stroke();
        c.strokeStyle = GOLD2; c.lineWidth = 5;
        c.beginPath(); c.moveTo(664, 346); c.lineTo(916, 346); c.stroke();
        // snow dusting
        c.fillStyle = CREAM;
        c.beginPath(); c.ellipse(690, 274, 26, 7, -0.1, 0, 6.2832); c.fill();
        c.beginPath(); c.ellipse(894, 268, 20, 6, 0.1, 0, 6.2832); c.fill();
        c.restore();

        // ---- gift sack ----
        c.save(); c.shadowColor = "rgba(255,200,120,0.8)"; c.shadowBlur = 12;
        c.fillStyle = "#1f7a4a"; c.beginPath(); c.ellipse(888, 252, 34, 40, 0.1, 0, 6.2832); c.fill();
        c.fillStyle = "#2b9c60"; c.beginPath(); c.ellipse(884, 246, 25, 30, 0.1, 0, 6.2832); c.fill();
        c.fillStyle = GOLD; c.beginPath(); c.ellipse(880, 218, 12, 8, 0, 0, 6.2832); c.fill();
        // gift box on sleigh
        c.fillStyle = "#2a5fc4"; c.fillRect(688, 300, 34, 30);
        c.fillStyle = GOLD; c.fillRect(701, 300, 8, 30); c.fillRect(688, 312, 34, 7);
        c.restore();

        // ---- Santa (red suit, white fur, beard, hat, waving mitten) ----
        c.save(); c.shadowColor = "rgba(255,210,150,0.95)"; c.shadowBlur = 14;
        // back arm resting
        c.strokeStyle = RED_D; c.lineWidth = 22; c.lineCap = "round";
        c.beginPath(); c.moveTo(792, 254); c.lineTo(754, 288); c.stroke();
        // boots
        c.fillStyle = "#241a15";
        c.beginPath(); c.ellipse(768, 330, 22, 12, -0.2, 0, 6.2832); c.fill();
        c.beginPath(); c.ellipse(802, 330, 22, 12, 0.15, 0, 6.2832); c.fill();
        // torso
        const torso = c.createLinearGradient(0, 196, 0, 308);
        torso.addColorStop(0, "#f44a55"); torso.addColorStop(0.6, RED); torso.addColorStop(1, RED_D);
        c.fillStyle = torso;
        c.beginPath(); c.moveTo(772, 292); c.quadraticCurveTo(760, 236, 786, 208); c.lineTo(838, 208); c.quadraticCurveTo(862, 238, 852, 292); c.closePath(); c.fill();
        // white fur hem + front placket
        c.fillStyle = CREAM;
        c.beginPath(); c.ellipse(812, 290, 44, 15, 0, 0, 6.2832); c.fill();
        c.beginPath(); c.ellipse(812, 212, 30, 12, 0, 0, 6.2832); c.fill();
        c.fillRect(806, 214, 8, 70);
        // belt + gold buckle
        c.fillStyle = "#231a16"; c.beginPath(); c.ellipse(812, 262, 43, 11, 0, 0, 6.2832); c.fill();
        c.fillStyle = GOLD; c.fillRect(800, 252, 22, 20); c.fillStyle = "#231a16"; c.fillRect(806, 257, 10, 10);
        // waving arm (Santa's left) up
        c.strokeStyle = RED; c.lineWidth = 24;
        c.beginPath(); c.moveTo(774, 228); c.quadraticCurveTo(742, 204, 724, 172); c.stroke();
        c.strokeStyle = CREAM; c.lineWidth = 9;
        c.beginPath(); c.moveTo(732, 186); c.lineTo(720, 166); c.stroke();
        // mitten
        c.fillStyle = CREAM; c.beginPath(); c.ellipse(712, 156, 15, 17, -0.45, 0, 6.2832); c.fill();
        c.fillStyle = "#f0a08f"; c.beginPath(); c.ellipse(704, 148, 6, 7, -0.45, 0, 6.2832); c.fill();
        // head
        c.fillStyle = "#f6c9a4"; c.beginPath(); c.arc(800, 176, 27, 0, 6.2832); c.fill();
        // rosy cheek + eye + smile
        c.fillStyle = "rgba(240,120,110,0.6)"; c.beginPath(); c.arc(786, 184, 9, 0, 6.2832); c.fill();
        c.fillStyle = "#1c120c"; c.beginPath(); c.arc(791, 172, 3.4, 0, 6.2832); c.fill();
        // beard (fluffy white)
        c.fillStyle = CREAM;
        c.beginPath(); c.moveTo(774, 184); c.quadraticCurveTo(764, 216, 792, 238); c.quadraticCurveTo(810, 244, 822, 226); c.quadraticCurveTo(836, 206, 824, 184); c.quadraticCurveTo(800, 196, 774, 184); c.fill();
        c.fillStyle = "#ffffff"; c.beginPath(); c.ellipse(790, 196, 17, 9, 0.2, 0, 6.2832); c.fill();
        // hat
        c.fillStyle = RED; c.beginPath(); c.moveTo(768, 166); c.quadraticCurveTo(780, 128, 822, 122); c.quadraticCurveTo(812, 144, 832, 160); c.closePath(); c.fill();
        c.fillStyle = CREAM; c.beginPath(); c.ellipse(800, 162, 34, 11, 0.06, 0, 6.2832); c.fill();
        c.fillStyle = "#ffffff"; c.beginPath(); c.arc(826, 120, 11, 0, 6.2832); c.fill();
        c.restore();

        // ---- lantern hanging on the sleigh front ----
        c.save();
        c.strokeStyle = GOLD; c.lineWidth = 4; c.beginPath(); c.moveTo(650, 300); c.lineTo(650, 330); c.stroke();
        const lg = c.createRadialGradient(650, 348, 2, 650, 348, 34);
        lg.addColorStop(0, "#fff8d8"); lg.addColorStop(0.35, "#ffd778"); lg.addColorStop(0.75, "rgba(255,170,70,0.75)"); lg.addColorStop(1, "rgba(255,150,50,0)");
        c.fillStyle = lg; c.beginPath(); c.arc(650, 348, 34, 0, 6.2832); c.fill();
        c.fillStyle = "#ffe9a8"; c.beginPath(); c.ellipse(650, 344, 10, 15, 0, 0, 6.2832); c.fill();
        c.strokeStyle = GOLD2; c.lineWidth = 3; c.beginPath(); c.moveTo(639, 330); c.lineTo(661, 330); c.stroke();
        c.restore();

        const tex = new T.CanvasTexture(cv);
        tex.encoding = T.sRGBEncoding;
        tex.minFilter = T.LinearFilter; tex.magFilter = T.LinearFilter;
        tex.generateMipmaps = false;
        tex.needsUpdate = true;
        return tex;
      }
      const skySleigh = new T.Group();
      skySleigh.name = "SkySantaSleigh";
      const skySleighFrames = [];
      for (let _sfi = 0; _sfi < 4; _sfi++) skySleighFrames.push(makeSantaSleighTexture(_sfi / 4));
      let skySleighFrameIdx = -1;
      const skySleighSprite = new T.Sprite(new T.SpriteMaterial({
        map: skySleighFrames[0], transparent: true, depthWrite: false, depthTest: true,
        fog: false, toneMapped: false
      }));
      skySleighSprite.scale.set(42, 21, 1);
      skySleighSprite.renderOrder = 6;
      skySleigh.add(skySleighSprite);
      skySleigh.position.set(0, 40, -108);
      skyRig.add(skySleigh);

      // =========================================================================
      // 4. LIGHTING (BALANCED COOL MOONLIGHT VS WARM CHRISTMAS LANTERNS)
      // =========================================================================
// Replace: `const hemi = ...` ... `scene.add(warmFill);` (original lines ~967-989).
// Adds atmoApplyDimension() used by the portal warp code.
// ============================================================================
      const hemi = new T.HemisphereLight(lin(ATMO.hemi[1].sky), lin(ATMO.hemi[1].ground), ATMO.hemi[1].intensity);
      scene.add(hemi);

      // Single moon key light: direction === ATMO.moonDir === visible moon === sky aureole.
      const moonLight = new T.DirectionalLight(lin(ATMO.moon.color), ATMO.moon.intensity);
      moonLight.position.copy(ATMO.moonDir).multiplyScalar(ATMO.moon.dist);
      moonLight.castShadow = true;
      const shadowSize = isWeakDevice ? 1024 : 2048;
      moonLight.shadow.mapSize.set(shadowSize, shadowSize);
      moonLight.shadow.bias = ATMO.moon.bias;
      moonLight.shadow.normalBias = ATMO.moon.normalBias;
      Object.assign(moonLight.shadow.camera, {
        left: -ATMO.moon.range,
        right: ATMO.moon.range,
        top: ATMO.moon.range,
        bottom: -ATMO.moon.range,
        near: ATMO.moon.near,
        far: ATMO.moon.far
      });
      // r128 PITFALL: DirectionalLightShadow.updateMatrices() does NOT refresh the
      // projection matrix. Without this line the shadow map stays at the default
      // ±5 m box (the original file never calls it → shadows only within 5 m).
      moonLight.shadow.camera.updateProjectionMatrix();
      scene.add(moonLight);
      scene.add(moonLight.target);

      // Shadowless warm fill (opposite-ish side) — lifts the lantern side without
      // flattening the key/shade ratio. Keep <= ~0.22 at exposure 1.12.
      const warmFill = new T.DirectionalLight(lin(ATMO.warmFill.color), ATMO.warmFill.intensity);
      warmFill.position.set(16, 18, 28);
      scene.add(warmFill);

      // Portal / world2 switch: ONE call keeps fog + hemisphere + sky dimension coherent.
      function atmoApplyDimension(dim) {
        const d = dim === 2 ? 2 : 1;
        skyUniforms.uDimension.value = d === 2 ? 1.0 : 0.0;
        scene.fog.color.copy(lin(ATMO.fog[d].color));
        scene.fog.density = ATMO.fog[d].density;
        hemi.color.copy(lin(ATMO.hemi[d].sky));
        hemi.groundColor.copy(lin(ATMO.hemi[d].ground));
        hemi.intensity = ATMO.hemi[d].intensity;
      }


      // =========================================================================
      // 5. COLLISION SYSTEM (MULTI-WORLD OBB + CIRCLE + ROAD CORRIDOR)
      // =========================================================================
      const PLAYER_RADIUS = 0.38;
      const MAP_RADIUS = 45.0;
      const WORLD2_RADIUS = 33.5;
      const PORTAL_POS = { x: 0, z: -239 };
      const PORTAL_RADIUS = 15.5;
      const roadSamples = []; // Populated by Scenic Road builder

      const worldData = {
        1: { colliders: [], cameraBlockers: [], mounds: [] },
        2: { colliders: [], cameraBlockers: [], mounds: [] }
      };

      // =========================================================================
      // 4B. HÀNH TRÌNH TUYẾT: ROUTE + TERRAIN MODEL
      // =========================================================================
      // Tuyến đường 60 giây xuyên qua các ngọn đồi tuyết (tham chiếu work/route):
      //   Làng Noel → leo dốc Đồi Tuyết → vòng quanh Đồi Vòng → Đỉnh Mây →
      //   Thung Lũng Băng → Hầm Băng → Thiên hà tình yêu.
      // Dữ liệu dưới đây là nguồn sự thật duy nhất cho terrain, mặt đường,
      // collision, camera, minimap và HUD hành trình.
      // ---- Official route spec v2 (work/route/route-spec-v2.js): ~1km mountain switchbacks ----
/* ============================================================================
 * route-spec-v2.js — World 1 Snow Mountain Pass trail, v2 (1 km switchback route)
 * ============================================================================
 * Pure browser-compatible JS (no imports). Include before the game script:
 *   <script src="route-spec-v2.js"><\/script>  ->  window.ROUTE_SPEC / globals
 * Self-contained data + terrain field; no three.js dependency inside.
 *
 * ROUTE CHARACTER (v2, "mountain pass with stacked switchbacks"):
 *   start (10.2, 0, -37.2) at the village edge
 *   1. climb 1 east (0 -> ~6 m) with a small crest and dip
 *   2. big snowy massif (Doi Tuyet Lon, summit ~39-40 m) at ~(125,-152):
 *      three switchback legs at z=-64/-100/-136 (x 90..130), two hairpins
 *      (R=18, apex (148,-82) and (72,-118)) climbing ~5 -> ~28.5 m
 *   3. ridge / descent around the massif's east + north flanks
 *      (137..-188), down the west side to x=10, hairpin U-turn (R=18/20)
 *      at ~(10..-35, -84..-104)
 *   4. straight tunnel approach along x=-35 (about 55 m straight), tunnel
 *      (-35, 2.95, -158.5) -> (-35, 1.46, -196.5), 38 m, unchanged geometry
 *   5. portal loop around (0,-239) at r ~ 30-36 m (outside the r<24 flat and
 *      outside the r<22 pad), final hairpin (R=18, apex (18,-172)) and a
 *      straight-ish avenue along x~0 (last ~25 m straight into (0,-234)).
 *
 * LENGTH: 3D 1029.5 m (2D 1027.2 m). Arc-length u = t in [0,1] (getPointAt).
 * LEVELS: 0 -> crest 6.0 -> 4.9 -> summit 28.5 -> 2.95 (tunnel) -> 1.46 ->
 *         loop ~2.2 -> 0.  Max up grade 11.4%, max down -9.4% (2.5 m window).
 * MIN RADIUS ~16.7 m (hairpins R=18, 15-deg control steps). 6 turns >150 deg
 * (4 tight hairpins + 2 wide 180-190 deg turns). Self-clearance 18.1 m.
 *
 * TERRAIN:
 *   terrainBaseHeight(x,z) = rolling + big snowy mountains (ROUTE_HILLS)
 *                            -> 2-section route shelf (shelf near 8 m, far 14 m;
 *                               the two nearest route sections are blended so
 *                               switchback legs / close sections never create a
 *                               nearest-point cliff seam)
 *                            -> village flat r<58 -> 0 (fade to 72)
 *                            -> portal flat r<22 -> 0 (fade to 34)
 *   Tunnel neighborhood stays low/natural (corridor target = path.y - 1.0 m).
 *   Big hills frame the switchbacks: Doi Tuyet Lon massif under the stack,
 *   spur/knoll under the descent, far peaks north/east/west/south.
 *
 * NOTE (changes vs v1): same export names; ROUTE_CONTROL is new (106 points),
 * TUNNEL/tunnels geometry identical (only tStart/tEnd are new arc-length
 * values), terrain shelf far reduced to 14 m and 2-section blended (v1 used
 * nearest-only shelf with far 27 m), walkHalfWidth kept 4.6 open / 3.0 tunnel
 * (the lead's trailWalkHalfAt caps the actual walkable width).
 * ========================================================================== */

/* --------------------------------------------------------------------------
 * 1) CONTROL POINTS (x, y, z) — CatmullRomCurve3 centripetal, closed=false.
 *    Arc-length u from ROUTE_TABLE / getPointAt; never use getPoint(u).
 *    Tunnel: (-35, 2.95, -158.5) -> (-35, 1.46, -196.5) collinear along -Z.
 *    Hairpins: circle centres (130,-82) & (90,-118) & (18,-190) R=18; U-turn
 *    arcs centre (-8,-102) R=18 and centre (-15,-104) R=20; 15-degree steps.
 * -------------------------------------------------------------------------- */
const ROUTE_CONTROL = [
  [10.20, 0.00, -37.20], [20.00, 0.33, -36.00], [32.00, 1.31, -38.00], [44.00, 2.52, -43.00],
  [56.00, 3.76, -49.00], [68.00, 4.95, -54.00], [80.00, 5.99, -61.00], [90.00, 5.27, -64.00],
  [102.00, 6.07, -64.00], [114.00, 7.30, -64.00], [130.00, 8.93, -64.00], [132.35, 9.17, -64.15],
  [134.66, 9.41, -64.61], [136.89, 9.65, -65.37], [139.00, 9.90, -66.41], [140.96, 10.13, -67.72],
  [142.73, 10.37, -69.27], [144.28, 10.61, -71.04], [145.59, 10.85, -73.00], [146.63, 11.10, -75.11],
  [147.39, 11.33, -77.34], [147.85, 11.56, -79.65], [148.00, 11.81, -82.00], [147.85, 12.05, -84.35],
  [147.39, 12.30, -86.66], [146.63, 12.53, -88.89], [145.59, 12.78, -91.00], [144.28, 13.01, -92.96],
  [142.73, 13.25, -94.73], [140.96, 13.49, -96.28], [139.00, 13.73, -97.59], [136.89, 13.98, -98.63],
  [134.66, 14.21, -99.39], [132.35, 14.45, -99.85], [130.00, 14.69, -100.00], [118.00, 15.91, -100.00],
  [106.00, 17.14, -100.00], [90.00, 18.77, -100.00], [87.65, 19.00, -100.15], [85.34, 19.24, -100.61],
  [83.11, 19.49, -101.37], [81.00, 19.73, -102.41], [79.04, 19.97, -103.72], [77.27, 20.21, -105.27],
  [75.72, 20.44, -107.04], [74.41, 20.69, -109.00], [73.37, 20.93, -111.11], [72.61, 21.17, -113.34],
  [72.15, 21.41, -115.65], [72.00, 21.66, -118.00], [72.15, 21.89, -120.35], [72.61, 22.13, -122.66],
  [73.37, 22.37, -124.89], [74.41, 22.61, -127.00], [75.72, 22.86, -128.96], [77.27, 23.09, -130.73],
  [79.04, 23.33, -132.28], [81.00, 23.57, -133.59], [83.11, 23.81, -134.63], [85.34, 24.06, -135.39],
  [87.65, 24.29, -135.85], [90.00, 24.53, -136.00], [102.00, 25.75, -136.00], [114.00, 26.98, -136.00],
  [130.00, 28.43, -136.00], [146.00, 27.36, -138.00], [160.00, 26.20, -148.00], [164.00, 25.22, -162.00],
  [158.00, 24.07, -178.00], [140.00, 22.69, -188.00], [118.00, 21.21, -190.00], [94.00, 19.60, -186.00],
  [72.00, 18.09, -180.00], [52.00, 16.61, -170.00], [34.00, 15.09, -156.00], [20.00, 13.68, -140.00],
  [12.00, 12.49, -124.00], [10.00, 11.42, -108.00], [10.00, 11.02, -102.00], [9.85, 10.86, -99.65],
  [9.39, 10.71, -97.34], [8.63, 10.55, -95.11], [7.59, 10.39, -93.00], [6.28, 10.24, -91.04],
  [4.73, 10.09, -89.27], [2.96, 9.93, -87.72], [1.00, 9.77, -86.41], [-1.11, 9.62, -85.37],
  [-3.34, 9.46, -84.61], [-5.65, 9.30, -84.15], [-8.00, 9.14, -84.00], [-15.00, 8.68, -84.00],
  [-17.61, 8.51, -84.17], [-20.18, 8.33, -84.68], [-22.65, 8.16, -85.52], [-25.00, 7.99, -86.68],
  [-27.18, 7.82, -88.13], [-29.14, 7.65, -89.86], [-30.87, 7.47, -91.82], [-32.32, 7.30, -94.00],
  [-33.48, 7.12, -96.35], [-34.32, 6.95, -98.82], [-34.83, 6.78, -101.39], [-35.00, 6.60, -104.00],
  [-35.00, 5.67, -118.00], [-35.00, 4.61, -134.00], [-35.00, 3.68, -148.00], [-35.00, 2.95, -158.50],
  [-35.00, 2.58, -168.00], [-35.00, 2.19, -178.00], [-35.00, 1.79, -188.00], [-35.00, 1.46, -196.50],
  [-35.00, 1.83, -210.00], [-33.00, 2.30, -226.00], [-28.00, 2.79, -242.00], [-20.00, 3.34, -259.00],
  [-5.00, 3.75, -268.00], [10.00, 3.37, -268.00], [23.00, 2.99, -260.00], [31.00, 2.59, -246.00],
  [35.00, 2.18, -230.00], [36.00, 1.73, -212.00], [36.00, 1.46, -198.00], [36.00, 1.39, -190.00],
  [35.85, 1.37, -187.65], [35.39, 1.35, -185.34], [34.63, 1.33, -183.11], [33.59, 1.31, -181.00],
  [32.28, 1.29, -179.04], [30.73, 1.27, -177.27], [28.96, 1.25, -175.72], [27.00, 1.23, -174.41],
  [24.89, 1.21, -173.37], [22.66, 1.19, -172.61], [20.35, 1.17, -172.15], [18.00, 1.15, -172.00],
  [15.65, 1.13, -172.15], [13.34, 1.11, -172.61], [11.11, 1.05, -173.37], [9.00, 0.99, -174.41],
  [7.04, 0.92, -175.72], [5.27, 0.86, -177.27], [3.72, 0.79, -179.04], [2.41, 0.73, -181.00],
  [1.37, 0.67, -183.11], [0.61, 0.61, -185.34], [0.15, 0.58, -187.65], [0.00, 0.55, -190.00],
  [0.60, 0.42, -200.00], [1.00, 0.29, -210.00], [0.60, 0.16, -219.00], [0.20, 0.07, -226.00],
  [0.00, 0.04, -230.00], [0.00, 0.00, -234.00]
];

/* --------------------------------------------------------------------------
 * 2) ROUTE_TABLE — 141 arc-length samples [x, y, z, t] from the CatmullRom
 *    (centripetal) curve, t = i/140. Generated by gen-table-v2.mjs.
 * -------------------------------------------------------------------------- */
const ROUTE_TABLE = [
  [10.20, 0.00, -37.20, 0.0000],
  [17.46, 0.21, -36.10, 0.0071],
  [24.66, 0.66, -36.40, 0.0143],
  [31.88, 1.30, -37.97, 0.0214],
  [38.77, 1.98, -40.58, 0.0286],
  [45.42, 2.67, -43.67, 0.0357],
  [51.93, 3.34, -47.00, 0.0429],
  [58.60, 4.02, -50.11, 0.0500],
  [65.28, 4.69, -52.76, 0.0571],
  [71.82, 5.36, -56.19, 0.0643],
  [78.39, 5.95, -60.22, 0.0714],
  [84.91, 5.64, -62.85, 0.0786],
  [91.93, 5.30, -64.19, 0.0857],
  [99.46, 5.85, -64.06, 0.0929],
  [106.75, 6.53, -64.00, 0.1000],
  [113.49, 7.25, -64.00, 0.1071],
  [121.84, 8.10, -63.97, 0.1143],
  [128.92, 8.82, -63.98, 0.1214],
  [135.87, 9.54, -64.98, 0.1286],
  [142.11, 10.28, -68.68, 0.1357],
  [146.39, 11.04, -74.55, 0.1429],
  [148.00, 11.77, -81.64, 0.1500],
  [146.68, 12.52, -88.77, 0.1571],
  [142.65, 13.26, -94.81, 0.1643],
  [136.56, 14.02, -98.76, 0.1714],
  [130.37, 14.65, -99.99, 0.1786],
  [121.96, 15.51, -100.02, 0.1857],
  [114.80, 16.24, -100.00, 0.1929],
  [107.52, 16.98, -100.00, 0.2000],
  [100.36, 17.72, -99.98, 0.2071],
  [91.98, 18.57, -99.97, 0.2143],
  [85.59, 19.21, -100.55, 0.2214],
  [79.05, 19.97, -103.71, 0.2286],
  [74.30, 20.71, -109.20, 0.2357],
  [72.10, 21.46, -116.12, 0.2429],
  [72.81, 22.20, -123.34, 0.2500],
  [76.32, 22.95, -129.70, 0.2571],
  [82.06, 23.69, -134.15, 0.2643],
  [88.83, 24.41, -135.96, 0.2714],
  [96.21, 25.16, -136.03, 0.2786],
  [103.72, 25.93, -136.00, 0.2857],
  [110.95, 26.68, -136.00, 0.2929],
  [117.95, 27.41, -135.95, 0.3000],
  [125.66, 28.22, -135.86, 0.3071],
  [132.97, 28.39, -136.14, 0.3143],
  [140.38, 27.86, -136.63, 0.3214],
  [147.33, 27.26, -138.55, 0.3286],
  [153.82, 26.78, -142.18, 0.3357],
  [159.43, 26.27, -147.24, 0.3429],
  [162.78, 25.78, -153.62, 0.3500],
  [164.01, 25.32, -160.63, 0.3571],
  [162.98, 24.80, -168.18, 0.3643],
  [160.10, 24.32, -175.05, 0.3714],
  [155.41, 23.82, -180.48, 0.3786],
  [149.21, 23.34, -184.37, 0.3857],
  [142.23, 22.85, -187.27, 0.3929],
  [135.27, 22.36, -189.14, 0.4000],
  [127.83, 21.86, -189.98, 0.4071],
  [120.65, 21.39, -190.08, 0.4143],
  [113.31, 20.90, -189.64, 0.4214],
  [105.82, 20.39, -188.50, 0.4286],
  [98.52, 19.91, -187.00, 0.4357],
  [91.49, 19.43, -185.45, 0.4429],
  [84.34, 18.95, -183.78, 0.4500],
  [77.29, 18.46, -181.82, 0.4571],
  [70.39, 17.98, -179.37, 0.4643],
  [63.68, 17.49, -176.43, 0.4714],
  [57.18, 17.01, -173.07, 0.4786],
  [50.96, 16.53, -169.34, 0.4857],
  [44.87, 16.03, -165.11, 0.4929],
  [39.00, 15.54, -160.46, 0.5000],
  [33.53, 15.05, -155.56, 0.5071],
  [28.41, 14.57, -150.40, 0.5143],
  [23.55, 14.08, -144.82, 0.5214],
  [19.29, 13.59, -138.92, 0.5286],
  [15.56, 13.11, -132.57, 0.5357],
  [12.63, 12.62, -125.90, 0.5429],
  [10.89, 12.14, -118.82, 0.5500],
  [10.13, 11.57, -110.27, 0.5571],
  [9.98, 11.15, -103.94, 0.5643],
  [9.27, 10.68, -96.91, 0.5714],
  [5.83, 10.19, -90.48, 0.5786],
  [0.14, 9.71, -85.94, 0.5857],
  [-6.83, 9.22, -84.04, 0.5929],
  [-14.47, 8.71, -83.99, 0.6000],
  [-21.44, 8.24, -85.06, 0.6071],
  [-27.80, 7.77, -88.63, 0.6143],
  [-32.45, 7.28, -94.24, 0.6214],
  [-34.80, 6.79, -101.18, 0.6286],
  [-35.04, 6.31, -108.33, 0.6357],
  [-35.01, 5.82, -115.80, 0.6429],
  [-35.00, 5.33, -123.08, 0.6500],
  [-35.00, 4.84, -130.46, 0.6571],
  [-35.00, 4.35, -137.93, 0.6643],
  [-35.00, 3.85, -145.45, 0.6714],
  [-35.00, 3.36, -152.47, 0.6786],
  [-35.00, 2.89, -159.78, 0.6857],
  [-35.00, 2.61, -167.10, 0.6929],
  [-35.00, 2.33, -174.46, 0.7000],
  [-35.00, 2.04, -181.80, 0.7071],
  [-35.00, 1.74, -189.17, 0.7143],
  [-35.00, 1.46, -196.29, 0.7214],
  [-35.12, 1.61, -203.67, 0.7286],
  [-34.95, 1.85, -210.85, 0.7357],
  [-34.25, 2.08, -218.48, 0.7429],
  [-33.06, 2.29, -225.70, 0.7500],
  [-31.22, 2.51, -232.80, 0.7571],
  [-28.85, 2.72, -239.77, 0.7643],
  [-26.31, 2.93, -246.61, 0.7714],
  [-23.53, 3.15, -253.53, 0.7786],
  [-19.41, 3.36, -259.63, 0.7857],
  [-13.59, 3.59, -264.20, 0.7929],
  [-6.52, 3.74, -267.53, 0.8000],
  [0.33, 3.67, -268.91, 0.8071],
  [7.76, 3.44, -268.52, 0.8143],
  [14.57, 3.25, -266.19, 0.8214],
  [20.78, 3.07, -262.07, 0.8286],
  [25.64, 2.88, -256.72, 0.8357],
  [29.26, 2.70, -250.09, 0.8429],
  [31.99, 2.52, -243.30, 0.8500],
  [33.88, 2.34, -236.27, 0.8571],
  [35.14, 2.15, -229.01, 0.8643],
  [35.74, 1.96, -221.61, 0.8714],
  [35.95, 1.78, -214.29, 0.8786],
  [36.06, 1.62, -206.74, 0.8857],
  [36.00, 1.47, -198.94, 0.8929],
  [36.03, 1.40, -191.70, 0.9000],
  [35.29, 1.35, -184.98, 0.9071],
  [31.87, 1.28, -178.53, 0.9143],
  [26.18, 1.22, -173.96, 0.9214],
  [19.14, 1.16, -172.03, 0.9286],
  [11.91, 1.07, -173.06, 0.9357],
  [5.69, 0.88, -176.87, 0.9429],
  [1.49, 0.68, -182.83, 0.9500],
  [0.00, 0.55, -189.75, 0.9571],
  [0.44, 0.45, -197.39, 0.9643],
  [0.85, 0.36, -204.66, 0.9714],
  [0.96, 0.26, -212.00, 0.9786],
  [0.58, 0.15, -219.40, 0.9857],
  [0.15, 0.06, -226.92, 0.9929],
  [0.00, 0.00, -234.00, 1.0000]
];

/* --------------------------------------------------------------------------
 * 3) WIDTHS / CORRIDOR
 * -------------------------------------------------------------------------- */
const TRAIL_HALF_WIDTH = 2.6; // visual road/ribbon half-width (m)

const TRAIL_CORRIDOR = {
  roadHalfWidth: 2.6,
  edgeTrimHalfWidth: 0.35,
  walkHalfWidth: 4.6,          // open-trail walkable/collision half-width (lead caps at 3.2)
  tunnelWalkHalfWidth: 3.0,    // walkable half-width inside the tunnel
  shoulderHalfWidth: 10.0,     // suggested corridor blend shoulder (v2: keep <= 12; the trail
                               //   is dense with switchbacks - a wide shoulder would overlap)
  terrainShelfNear: 8.0,       // terrainBaseHeight: full path height within 8 m
  terrainShelfFar: 16.0,       // v2: shelf fades to natural by 16 m (v1: 27 m) so 30 m+
                               //   separated switchback legs / sections never overlap; the
                               //   2-section blend keeps closer sections smooth (no cliff)
  terrainShelfNear2: 6.0,      // 2nd-nearest section is only blended inside this distance
  tunnelTerrainDrop: 1.0,      // terrain inside tunnel = tunnel floor y - 1.0 m
  villageFlatR0: 58, villageFlatR1: 72,
  portalFlatR0: 22, portalFlatR1: 34,
  portal: { x: 0, z: -239, padRadius: 15.2, walkRadius: 15.5 },
  villageRadius: 45
};

/* --------------------------------------------------------------------------
 * 4) TUNNEL — Round 8: kéo dài hầm băng theo TOÀN BỘ tuyến sau cửa vào (thay cho
 *    đoạn vòng ngoài trời quanh cổng cũ). Hầm vẫn bắt đầu tại (-35, 2.95, -158.5)
 *    (tStart = 0.684416) và chạy theo đường cong (tới gần cuối tuyến 0,-234);
 *    tEnd = 0.997 → hầm dài ~322 m, uốn theo các khúc cua vòng (minR 17.74 m);
 *    cửa ra mở thẳng vào Thiên hà tình yêu (không còn cổng dịch chuyển).
 *    (entrance/exit/axis/length bên dưới giữ làm mốc lịch sử cho đoạn thẳng đầu hầm.)
 * -------------------------------------------------------------------------- */
const TUNNEL = {
  tStart: 0.684416,
  tEnd: 0.997,
  x: -35.0,
  axis: [0, 0, -1],
  length: 38.0,
  halfWidth: 3.2,
  height: 5.2,
  floorYStart: 2.95,
  floorYEnd: 1.46,
  grade: 0.0392,
  entrance: { x: -35.0, y: 2.95, z: -158.5 },
  exit: { x: -35.0, y: 1.46, z: -196.5 },
  // env-artist exterior ridge (NOT in terrainBaseHeight)
  ridge: {
    x: -35.0, z: -177.5,
    axis: 'z',
    halfLength: 21.0,
    halfWidth: 11.0,
    height: 11.0,
    mouthOverhang: 2.5
  },
  centerline: [
    [-35.0, 2.95, -158.5], [-35.0, 2.75, -163.5], [-35.0, 2.56, -168.5],
    [-35.0, 2.36, -173.5], [-35.0, 2.17, -178.5], [-35.0, 1.97, -183.5],
    [-35.0, 1.77, -188.5], [-35.0, 1.58, -193.5], [-35.0, 1.46, -196.5]
  ]
};

/* --------------------------------------------------------------------------
 * 5) STAGES (7; HUD hidden in v2, used by helpers/minimap)
 * -------------------------------------------------------------------------- */
const ROUTE_STAGES = [
  { t: 0.000, name: 'Khởi Hành',            sub: 'Rời Làng Noel, bước vào đường tuyết' },
  { t: 0.085, name: 'Sườn Núi Tuyết',       sub: 'Con đường bắt đầu uốn lượn lên cao' },
  { t: 0.200, name: 'Đường Đèo Quanh Núi',  sub: 'Những khúc cua chồng chất trên sườn núi' },
  { t: 0.315, name: 'Đỉnh Mây',             sub: 'Chạm đỉnh tuyết cao nhất hành trình' },
  { t: 0.450, name: 'Đường Xuống Núi',      sub: 'Xuống sườn núi tuyết giữa rừng thông' },
  { t: 0.685, name: 'Hầm Băng Cổ Tích',     sub: 'Bước vào hầm băng lung linh sắc màu' },
  { t: 1.000, name: 'Thiên Hà Tình Yêu',     sub: 'Ra khỏi hầm băng là bước vào thiên hà tình yêu' }
];
const ROUTE_STAGE_PORTAL_FROM = TUNNEL.tEnd; // Round 8: điểm đến (thiên hà) ở cửa ra của hầm

/* --------------------------------------------------------------------------
 * 6) HILLS — big snowy mountains/ridges framing the switchbacks.
 *    Terrain hills: h * exp(-0.5*(d/r)^2) added to the rolling field, then the
 *    shelf / flats are applied by terrainBaseHeight().
 *    terrain:false = separate visible geometry (tunnel ridge), NOT in base.
 * -------------------------------------------------------------------------- */
const ROUTE_HILLS = [
  {
    id: 'doi-tuyet-lon', name: 'Núi Tuyết Lớn', x: 120, z: -152, r: 36, h: 36,
    kind: 'massif', terrain: true, wrap: true,
    note: 'Big massif under the switchback stack (legs z=-64/-100/-136, x 90..130) and inside the descent loop; summit ~39-40 m, the road climbs its south-west flank to ~28.4 m (~11 m below the summit) and loops its east/north flanks.'
  },
  {
    id: 'doi-vai-tay', name: 'Vai Núi Tây', x: 80, z: -105, r: 28, h: 14,
    kind: 'shoulder', terrain: true,
    note: 'West shoulder of the massif under hairpin 2 / leg 2 west (72,-118)..(90,-100); keeps the switchback west side on a natural flank.'
  },
  {
    id: 'doi-vai-dong', name: 'Vai Núi Đông', x: 145, z: -80, r: 22, h: 8,
    kind: 'shoulder', terrain: true,
    note: 'East shoulder under hairpin 1 / leg 1 east (130,-64)..(148,-82).'
  },
  {
    id: 'doi-thap', name: 'Đồi Thấp', x: 40, z: -160, r: 28, h: 15,
    kind: 'spur', terrain: true,
    note: 'Spur under the descent south-west traverse (34,-156)..(52,-170); keeps the road on a natural flank instead of a high embankment.'
  },
  {
    id: 'doi-nho', name: 'Đồi Nhỏ', x: 15, z: -125, r: 22, h: 9,
    kind: 'hill', terrain: true,
    note: 'Knoll under the descent leg at x=10 (z -140..-102) and the hairpin U-turn; frames the lower descent.'
  },
  {
    id: 'doi-cong-tay', name: 'Đồi Cổng Tây', x: -10, z: -72, r: 24, h: 7,
    kind: 'hill', terrain: true,
    note: 'Low hill near the U-turn (-8,-84)..(-35,-104) and the tunnel approach; keeps the approach in a shallow notch.'
  },
  {
    id: 'doi-bac-xa', name: 'Rặng Bắc Xa', x: 110, z: -355, r: 55, h: 48,
    kind: 'ridge', terrain: true,
    note: 'Far north peak beyond the portal loop (z -355); frames the portal loop north view; its tail at the loop is ~3 m (shelf handles the trail).'
  },
  {
    id: 'doi-dong-xa', name: 'Rặng Đông Xa', x: 220, z: -100, r: 36, h: 40,
    kind: 'ridge', terrain: true,
    note: 'Far east peak beyond the descent loop (x=220, near the mesh edge x=230); frames the east view from the stack/descent.'
  },
  {
    id: 'doi-tay-xa', name: 'Rặng Tây Xa', x: -100, z: -60, r: 40, h: 28,
    kind: 'ridge', terrain: true,
    note: 'Far west peak across the village/approach; frames the west view.'
  },
  {
    id: 'doi-nam-xa', name: 'Rặng Nam Xa', x: 80, z: 80, r: 45, h: 30,
    kind: 'ridge', terrain: true,
    note: 'Far south ridge behind the village; frames the departure view; the village flat (r<58->72) keeps it clear of the start.'
  },
  {
    id: 'doi-ham-bang', name: 'Đồi Hầm Băng', x: -35, z: -177.5, r: 11, h: 11,
    kind: 'tunnel-ridge', terrain: false, separate: true,
    halfLength: 21, halfWidth: 11, height: 11, axis: 'z',
    note: 'Tunnel exterior ridge — env-artist visible geometry, unchanged from v1. NOT in terrainBaseHeight; the terrain around the tunnel stays low/natural (~0.5-2 m in the corridor, floor-1.0 m target).'
  }
];

/* --------------------------------------------------------------------------
 * 7) TERRAIN BASE HEIGHTFIELD
 *    terrainBaseHeight(x,z):
 *      natural = rolling + sum(terrain hills)
 *      shelf   = 2-section blend of the nearest route sections' target y
 *                (outside tunnel: path.y; inside tunnel: path.y - 1.0)
 *                blend weights 1/(d^2+1); strength w = 1 - smoothstep(8, 14, dMin)
 *                (2nd section only blends when within terrainShelfNear2 of it,
 *                 so a distant section cannot pull a hillside target)
 *      flats   = village r<58 -> 0 (fade to 72); portal r<22 -> 0 (fade to 34)
 *    Deterministic, no allocations per call (one small object per call only
 *    for the projection helper result), ~2-4 us/call.
 * -------------------------------------------------------------------------- */
const _SHELF_NEAR = TRAIL_CORRIDOR.terrainShelfNear;
const _SHELF_FAR = TRAIL_CORRIDOR.terrainShelfFar;
const _SHELF_NEAR2 = TRAIL_CORRIDOR.terrainShelfNear2;
const _TUN_DROP = TRAIL_CORRIDOR.tunnelTerrainDrop;

function _smoothstep(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// deterministic value-noise hash (no Math.random, no state)
function _vhash(ix, iz) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iz, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}
function _vnoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
  const a = _vhash(ix, iz), b = _vhash(ix + 1, iz), c = _vhash(ix, iz + 1), d = _vhash(ix + 1, iz + 1);
  return (a + (b - a) * ux) * (1 - uz) + (c + (d - c) * ux) * uz;
}

// rolling snowfield (same character as v1: broad swell + undulation + grain + ridge)
function _rollingField(x, z) {
  const n1 = _vnoise(x * 0.026 + 3.1, z * 0.026 - 1.7);
  const n2 = _vnoise(x * 0.071 - 5.2, z * 0.071 + 2.4);
  const n3 = _vnoise(x * 0.170 + 1.3, z * 0.170 + 7.9);
  const r1 = _vnoise(x * 0.016 + 9.3, z * 0.016 - 4.1);
  const ridge = 1 - Math.abs(2 * r1 - 1);
  return 0.7 + 1.2 * n1 + 0.6 * n2 + 0.25 * n3 + 0.7 * ridge;
}

// exact segment projection given a coarse winner; returns {d2,y,t,i}
function _projSegment(x, z, bi, lo, hi) {
  const T = ROUTE_TABLE;
  let fD2 = 1e30, fY = 0, fT = 0, fi = bi;
  for (let i = lo; i <= hi; i++) {
    const a = T[i], b = T[i + 1];
    const abx = b[0] - a[0], abz = b[2] - a[2];
    const apx = x - a[0], apz = z - a[2];
    let u = (apx * abx + apz * abz) / (abx * abx + abz * abz);
    if (u < 0) u = 0; else if (u > 1) u = 1;
    const cx = a[0] + abx * u - x, cz = a[2] + abz * u - z;
    const d2 = cx * cx + cz * cz;
    if (d2 < fD2) {
      fD2 = d2;
      fY = a[1] + (b[1] - a[1]) * u;
      fT = a[3] + (b[3] - a[3]) * u;
      fi = i;
    }
  }
  return { d2: fD2, y: fY, t: fT, i: fi };
}

// nearest route section: coarse stride-3 pass + exact refine in +/-4 segments
function _nearestOnRoute(x, z) {
  const T = ROUTE_TABLE, n = T.length;
  let bestD2 = 1e30, bi = 0;
  for (let i = 0; i < n; i += 3) {
    const a = T[i];
    const dx = a[0] - x, dz = a[2] - z;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestD2) { bestD2 = d2; bi = i; }
  }
  const lo = bi - 4 < 0 ? 0 : bi - 4;
  const hi = bi + 4 > n - 2 ? n - 2 : bi + 4;
  return _projSegment(x, z, bi, lo, hi);
}

// two nearest DISTINCT route sections (for the switchback shelf blend).
// Section 1 = nearest; section 2 = nearest sample outside +/-12 segments
// (~ +/-88 m along the route) of section 1, refined to its own segment.
function _nearestTwoSections(x, z) {
  const T = ROUTE_TABLE, n = T.length;
  let bestD2 = 1e30, bi = 0;
  for (let i = 0; i < n; i += 3) {
    const a = T[i];
    const dx = a[0] - x, dz = a[2] - z;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestD2) { bestD2 = d2; bi = i; }
  }
  let lo = bi - 4 < 0 ? 0 : bi - 4;
  let hi = bi + 4 > n - 2 ? n - 2 : bi + 4;
  const p1 = _projSegment(x, z, bi, lo, hi);
  // second section: coarse pass skipping +/-12 samples around section 1
  let best2 = 1e30, bj = -1;
  for (let i = 0; i < n; i += 3) {
    if (i >= bi - 12 && i <= bi + 12) continue;
    const a = T[i];
    const dx = a[0] - x, dz = a[2] - z;
    const d2 = dx * dx + dz * dz;
    if (d2 < best2) { best2 = d2; bj = i; }
  }
  let p2 = null;
  if (bj >= 0) {
    let lo2 = bj - 4 < 0 ? 0 : bj - 4;
    let hi2 = bj + 4 > n - 2 ? n - 2 : bj + 4;
    // do not let the refine window cross back into section 1's zone
    if (lo2 <= bi && hi2 >= bi) {
      // clamp the refine window to the side away from bi
      if (bj < bi) hi2 = Math.min(hi2, bi - 12); else lo2 = Math.max(lo2, bi + 12);
      if (hi2 < lo2) { lo2 = bj; hi2 = Math.min(n - 2, bj + 1); }
    }
    p2 = _projSegment(x, z, bj, lo2, hi2);
  }
  return { p1, p2 };
}

// 0 outside the tunnel .. 1 inside, ~4 m transitions just inside each mouth
function routeTunnelMask(t) {
  const a = TUNNEL.tStart + 0.002, b = TUNNEL.tStart + 0.014;
  const c = TUNNEL.tEnd - 0.014, e = TUNNEL.tEnd - 0.002;
  return _smoothstep(a, b, t) * (1 - _smoothstep(c, e, t));
}

function terrainBaseHeight(x, z) {
  // --- natural field: rolling + terrain hills ---
  let h = _rollingField(x, z);
  for (let i = 0; i < ROUTE_HILLS.length; i++) {
    const H = ROUTE_HILLS[i];
    if (!H.terrain) continue;
    const dx = x - H.x, dz = z - H.z;
    h += H.h * Math.exp(-0.5 * (dx * dx + dz * dz) / (H.r * H.r));
  }
  // --- route shelf: 2-section blended target, near 8 / far 14 ---
  const two = _nearestTwoSections(x, z);
  const p1 = two.p1, p2 = two.p2;
  const d1 = Math.sqrt(p1.d2);
  let dMin = d1;
  let target = p1.y - _TUN_DROP * routeTunnelMask(p1.t);
  if (p2) {
    const d2 = Math.sqrt(p2.d2);
    if (d2 < dMin) dMin = d2;
    // blend in section 2 only when it is close enough to matter
    if (d2 < _SHELF_FAR + 4) {
      const t2 = p2.y - _TUN_DROP * routeTunnelMask(p2.t);
      const g1 = 1 / (d1 * d1 + 1);
      const g2 = 1 / (d2 * d2 + 1);
      target = (target * g1 + t2 * g2) / (g1 + g2);
    }
  }
  const w = 1 - _smoothstep(_SHELF_NEAR, _SHELF_FAR, dMin);
  if (w > 0) h = h * (1 - w) + target * w;
  // --- flats: village r<58 -> 0 (fade to 72); portal r<22 -> 0 (fade to 34) ---
  const rv = Math.sqrt(x * x + z * z);
  const flatV = _smoothstep(TRAIL_CORRIDOR.villageFlatR0, TRAIL_CORRIDOR.villageFlatR1, rv);
  const pdx = x - TRAIL_CORRIDOR.portal.x, pdz = z - TRAIL_CORRIDOR.portal.z;
  const flatP = _smoothstep(TRAIL_CORRIDOR.portalFlatR0, TRAIL_CORRIDOR.portalFlatR1, Math.sqrt(pdx * pdx + pdz * pdz));
  return h * flatV * flatP;
}

// central-difference slope of the base field (1 m step)
function terrainBaseSlope(x, z) {
  const e = 1.0;
  const dx = (terrainBaseHeight(x + e, z) - terrainBaseHeight(x - e, z)) / (2 * e);
  const dz = (terrainBaseHeight(x, z + e) - terrainBaseHeight(x, z - e)) / (2 * e);
  return { dx, dz, grade: Math.sqrt(dx * dx + dz * dz) };
}

// nearest centerline projection for gameplay (collision / camera / HUD)
function routeNearestPoint(x, z) {
  const T = ROUTE_TABLE;
  let bestD2 = 1e30, bi = 0, bu = 0;
  for (let i = 0; i < T.length - 1; i++) {
    const a = T[i], b = T[i + 1];
    const abx = b[0] - a[0], abz = b[2] - a[2];
    const apx = x - a[0], apz = z - a[2];
    let u = (apx * abx + apz * abz) / (abx * abx + abz * abz);
    if (u < 0) u = 0; else if (u > 1) u = 1;
    const cx = a[0] + abx * u - x, cz = a[2] + abz * u - z;
    const d2 = cx * cx + cz * cz;
    if (d2 < bestD2) { bestD2 = d2; bi = i; bu = u; }
  }
  const a = T[bi], b = T[bi + 1];
  const tx0 = b[0] - a[0], tz0 = b[2] - a[2];
  const tl = Math.hypot(tx0, tz0) || 1;
  return {
    t: a[3] + (b[3] - a[3]) * bu,
    x: a[0] + (b[0] - a[0]) * bu,
    y: a[1] + (b[1] - a[1]) * bu,
    z: a[2] + (b[2] - a[2]) * bu,
    dist: Math.sqrt(bestD2),
    tx: tx0 / tl, tz: tz0 / tl
  };
}

// walkable half-width along the route: 4.6 m open, easing to 3.0 m inside the tunnel
function routeCorridorHalfWidth(t) {
  const open = TRAIL_CORRIDOR.walkHalfWidth;
  const tun = TRAIL_CORRIDOR.tunnelWalkHalfWidth;
  const a = TUNNEL.tStart - 0.018, b = TUNNEL.tStart + 0.006;
  const c = TUNNEL.tEnd - 0.006, e = TUNNEL.tEnd + 0.018;
  const m = _smoothstep(a, b, t) * (1 - _smoothstep(c, e, t));
  return open + (tun - open) * m;
}

// HUD/minimap helper: stage index for progress in [0,1]
function routeStageIndex(progress) {
  const p = Math.max(0, Math.min(1, progress));
  if (p >= ROUTE_STAGE_PORTAL_FROM) return ROUTE_STAGES.length - 1;
  let idx = 0;
  for (let i = 0; i < ROUTE_STAGES.length; i++) if (p >= ROUTE_STAGES[i].t) idx = i;
  return idx;
}

/* --------------------------------------------------------------------------
 * 8) DERIVED EXPORTS (built at load from ROUTE_TABLE)
 * -------------------------------------------------------------------------- */
const ROUTE_BOUNDS = { minX: -35.1, maxX: 164.0, minZ: -269.1, maxZ: -36.0, start: [10.2, 0, -37.2], end: [0, 0, -234] };

const ROUTE_SAMPLES = (function () {
  const T = ROUTE_TABLE, out = [];
  for (let i = 0; i < T.length; i++) {
    const a = T[Math.max(0, i - 1)], b = T[Math.min(T.length - 1, i + 1)];
    let tx = b[0] - a[0], tz = b[2] - a[2];
    const l = Math.hypot(tx, tz) || 1;
    out.push({ x: T[i][0], y: T[i][1], z: T[i][2], t: T[i][3], tx: tx / l, tz: tz / l });
  }
  return out;
})();

const TUNNEL_SAMPLES = ROUTE_SAMPLES.filter((p) => p.t >= TUNNEL.tStart - 1e-4 && p.t <= TUNNEL.tEnd + 1e-4);

const ROUTE_SPEC = {
  ROUTE_CONTROL, ROUTE_TABLE, ROUTE_SAMPLES, ROUTE_BOUNDS,
  TRAIL_HALF_WIDTH, TRAIL_CORRIDOR, TUNNEL, TUNNEL_SAMPLES,
  ROUTE_STAGES, ROUTE_STAGE_PORTAL_FROM, ROUTE_HILLS,
  terrainBaseHeight, terrainBaseSlope, routeNearestPoint, routeTunnelMask,
  routeCorridorHalfWidth, routeStageIndex
};

// browser global + CommonJS (for Node tools); harmless if neither is present
if (typeof window !== 'undefined') window.ROUTE_SPEC = ROUTE_SPEC;
if (typeof module !== 'undefined' && module.exports) module.exports = ROUTE_SPEC;


      function smooth01(a, b, v) {
        let t = (v - a) / (b - a);
        t = Math.max(0, Math.min(1, t));
        return t * t * (3 - 2 * t);
      }

      // 3D CatmullRom (centripetal) để đường đi có cao độ lên/xuống dốc thật.
      const roadCurve = new T.CatmullRomCurve3(
        ROUTE_CONTROL.map((p) => new T.Vector3(p[0], p[1], p[2])),
        false,
        "centripetal"
      );
      // Round 7 (gốc rễ "giật tới rồi lùi"): bảng arc-length mặc định chỉ 200 mẫu cho 153 đoạn CatmullRom →
      // getPointAt() chạy 0,33×–2,58× tốc độ ở các đoạn cua gắt (hairpin), kéo theo xe + camera ray + hướng xe.
      // 12000 mẫu: tốc độ 0,94–1,05×, p1/p99 ≈ 0,994/1,000; ROUTE_LENGTH khớp spec (≈1030,3 m).
      roadCurve.arcLengthDivisions = 12000;
      roadCurve.updateArcLengths();
      const ROUTE_SAMPLE_COUNT = 520;
      const routeSamples = [];
      let ROUTE_LENGTH = 0;
      let ROUTE_LENGTH_2D = 0;
      let ROUTE_MIN_X = Infinity, ROUTE_MAX_X = -Infinity, ROUTE_MIN_Z = Infinity, ROUTE_MAX_Z = -Infinity;
      {
        const len = roadCurve.getLength();
        ROUTE_LENGTH = len;
        const pts = roadCurve.getSpacedPoints(ROUTE_SAMPLE_COUNT);
        let acc2d = 0;
        for (let i = 0; i <= ROUTE_SAMPLE_COUNT; i++) {
          const p = pts[i];
          const u = i / ROUTE_SAMPLE_COUNT;
          const tan = roadCurve.getTangentAt(u);
          if (i > 0) acc2d += Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z);
          routeSamples.push({ x: p.x, y: p.y, z: p.z, tx: tan.x, ty: tan.y, tz: tan.z, s: len * u, s2d: acc2d, t: u });
          if (p.x < ROUTE_MIN_X) ROUTE_MIN_X = p.x;
          if (p.x > ROUTE_MAX_X) ROUTE_MAX_X = p.x;
          if (p.z < ROUTE_MIN_Z) ROUTE_MIN_Z = p.z;
          if (p.z > ROUTE_MAX_Z) ROUTE_MAX_Z = p.z;
        }
        ROUTE_LENGTH_2D = acc2d;
      }
      const ROUTE_MAP_BOUNDS = {
        minX: ROUTE_MIN_X - 8,
        maxX: ROUTE_MAX_X + 8,
        minZ: ROUTE_MIN_Z - 8,
        maxZ: ROUTE_MAX_Z + 6
      };
      const ROUTE_TUNNEL_ENTRY = roadCurve.getPointAt(TUNNEL.tStart);
      const ROUTE_TUNNEL_EXIT = roadCurve.getPointAt(TUNNEL.tEnd);

      // Hàm tuần tự: chức năng nội bộ, không dùng cho vòng lặp render nặng.
      const _routeInfo = { d: 0, t: 0, y: 0, px: 0, pz: 0, tx: 0, tz: 0, idx: 0 };
      function nearestRoute(x, z) {
        const S = routeSamples;
        let bi = 0;
        let bd = Infinity;
        for (let i = 0; i < S.length; i++) {
          const dx = x - S[i].x, dz = z - S[i].z;
          const d = dx * dx + dz * dz;
          if (d < bd) { bd = d; bi = i; }
        }
        let bestD2 = bd;
        let bestY = S[bi].y;
        let bestT = S[bi].t;
        let bestPx = S[bi].x;
        let bestPz = S[bi].z;
        let bestTx = S[bi].tx;
        let bestTz = S[bi].tz;
        const consider = (i) => {
          const a = S[i], b = S[i + 1];
          if (!a || !b) return;
          const abx = b.x - a.x, abz = b.z - a.z;
          const l2 = abx * abx + abz * abz;
          if (l2 < 1e-9) return;
          let u = ((x - a.x) * abx + (z - a.z) * abz) / l2;
          u = Math.max(0, Math.min(1, u));
          const px = a.x + abx * u, pz = a.z + abz * u;
          const dx = x - px, dz = z - pz;
          const d2 = dx * dx + dz * dz;
          if (d2 < bestD2) {
            bestD2 = d2;
            bestPx = px;
            bestPz = pz;
            bestY = a.y + (b.y - a.y) * u;
            bestT = a.t + (b.t - a.t) * u;
            bestTx = a.tx + (b.tx - a.tx) * u;
            bestTz = a.tz + (b.tz - a.tz) * u;
          }
        };
        consider(bi - 1);
        consider(bi);
        const hl = Math.hypot(bestTx, bestTz) || 1;
        _routeInfo.d = Math.sqrt(bestD2);
        _routeInfo.t = bestT;
        _routeInfo.y = bestY;
        _routeInfo.px = bestPx;
        _routeInfo.pz = bestPz;
        _routeInfo.tx = bestTx / hl;
        _routeInfo.tz = bestTz / hl;
        _routeInfo.idx = bi;
        return _routeInfo;
      }

      function routePointAt(t, out) {
        const tt = Math.max(0, Math.min(1, t));
        return roadCurve.getPointAt(tt, out || new T.Vector3());
      }
      function routeTangentAt(t, out) {
        const tt = Math.max(0, Math.min(1, t));
        return roadCurve.getTangentAt(tt, out || new T.Vector3());
      }
      function routeStageIndexAt(t) {
        return routeStageIndex(t);
      }
      function isTunnelT(t) {
        return t >= TUNNEL.tStart && t <= TUNNEL.tEnd;
      }

      // Chiều rộng hành lang đi bộ tại vị trí t (một nửa chiều rộng, chưa trừ bán kính nhân vật).
      // BUG FIX (đi bộ kẹt ở mép đường): trước đây open trail bị kẹp 3.2 m (→ 2.82 m sau khi trừ
      // bán kính nhân vật) nên người chơi đứng ở mép đường là gặp "tường vô hình", không thể lên
      // đồi tuyết / đi vào làng / vòng ra ngoài. Nay: ngoài hầm được đi lang thang trên tuyết tới
      // OFFROAD_WALK_HALF mỗi bên tim đường (các collider cây/đá/nhà/hàng rào vẫn chặn bình thường);
      // trong hầm vẫn giữ 3.0 m; gần cửa hầm thu hẹp dần về 3.0 m (sườn núi khép lại) để không bị
      // "nhảy" xuyên tường hầm khi đi ở sườn bên cạnh.
      const OFFROAD_WALK_HALF = 34.0;
      const TUNNEL_WALK_HALF = 3.0;
      const TUNNEL_FUNNEL_T = 0.045; // ~15 m cuối trước cửa hầm: thu hẹp 34 m → 3 m
      function trailWalkHalfAt(t) {
        if (t >= TUNNEL.tStart - 0.004 && t <= TUNNEL.tEnd + 0.004) return TUNNEL_WALK_HALF;
        if (t < TUNNEL.tStart - 0.004) {
          const k = smooth01(TUNNEL.tStart - TUNNEL_FUNNEL_T, TUNNEL.tStart - 0.004, t);
          return OFFROAD_WALK_HALF + (TUNNEL_WALK_HALF - OFFROAD_WALK_HALF) * k;
        }
        return OFFROAD_WALK_HALF;
      }

      // Cao độ mặt đất cuối cùng = terrain tự nhiên + "shelf" san nền dọc tuyến đường.
      // Cao độ này được dùng cho cả mesh terrain lẫn gameplay/camera/đặt vật thể.
      const TRAIL_SHOULDER_W = 10.0;
      const TUNNEL_SHOULDER_W = 5.5;
      function terrainHeightAt(x, z) {
        const base = terrainBaseHeight(x, z);
        const ri = nearestRoute(x, z);
        const d = ri.d, t = ri.t, py = ri.y;
        const inTunnel = t >= TUNNEL.tStart - 0.002 && t <= TUNNEL.tEnd + 0.002;
        const flatW = inTunnel ? (TUNNEL.halfWidth + 0.7) : (TRAIL_HALF_WIDTH + 1.6);
        const shoulderW = inTunnel ? TUNNEL_SHOULDER_W : TRAIL_SHOULDER_W;
        if (d >= flatW + shoulderW) return base;
        const k = 1 - smooth01(flatW, flatW + shoulderW, d);
        // Gần sân cổng: hạ cao độ shelf về 0 (bán kính 15.2 -> 22 m) để không chôn nền
        // đá / vòng phát sáng của cổng; trail vẫn nối liền bằng dốc nhẹ vào sân.
        const _pd = Math.hypot(x - PORTAL_POS.x, z - PORTAL_POS.z);
        const _portalLift = smooth01(15.2, 22.0, _pd);
        const _targetY = py * _portalLift;
        return base + (_targetY - base) * k;
      }
      // Chiều cao mặt đất cho nhân vật/vật thể (giữ nguyên tên gọi cũ)
      function groundHeight(x, z) {
        return terrainHeightAt(x, z);
      }

      // ---- Khởi tạo HUD hành trình (NoelJourneyUI) — minimap tự căn theo mọi tuyến đường ----
      let minimapPathPts = null;
      let mmRingPct = -1;
      if (window.NoelJourneyUI) {
        let _mnX = Infinity, _mxX = -Infinity, _mnZ = Infinity, _mxZ = -Infinity;
        for (const smp of routeSamples) {
          if (smp.x < _mnX) _mnX = smp.x;
          if (smp.x > _mxX) _mxX = smp.x;
          if (smp.z < _mnZ) _mnZ = smp.z;
          if (smp.z > _mxZ) _mxZ = smp.z;
        }
        const _cx = (_mnX + _mxX) / 2, _cz = (_mnZ + _mxZ) / 2;
        let _maxR = 1;
        for (const smp of routeSamples) {
          const d = Math.hypot(smp.x - _cx, smp.z - _cz);
          if (d > _maxR) _maxR = d;
        }
        const _mmScale = 42 / _maxR;
        const _mmPath = routeSamples.filter((_, i) => i % 2 === 0).map((smp) => [50 + (smp.x - _cx) * _mmScale, 50 + (smp.z - _cz) * _mmScale]);
        minimapPathPts = _mmPath;
        window.NoelJourneyUI.init({
          stages: ROUTE_STAGES,
          totalSeconds: 60,
          portalFrom: (typeof ROUTE_STAGE_PORTAL_FROM === "number" ? ROUTE_STAGE_PORTAL_FROM : 0.84),
          pathD: _mmPath
        });
      }


      function curWorldGroup() {
        return buildWorld === 1 ? world1Group : world2Group;
      }

      function addCircleCollider(x, z, r, blockCam = false, height = 3.0) {
        const wd = worldData[buildWorld];
        wd.colliders.push({ type: "circle", x, z, r });
        if (blockCam) wd.cameraBlockers.push({ type: "circle", x, z, r, height });
      }

      function addOBBCollider(x, z, width, depth, ry = 0, blockCam = false, height = 4.0) {
        const wd = worldData[buildWorld];
        const cos = Math.cos(ry);
        const sin = Math.sin(ry);
        const obb = {
          type: "obb",
          x,
          z,
          hx: width * 0.5,
          hz: depth * 0.5,
          cos,
          sin,
          height
        };
        wd.colliders.push(obb);
        if (blockCam) wd.cameraBlockers.push(obb);
      }

      function clampToWorld1Walkable(pos, radius) {
        const px = pos.x;
        const pz = pos.z;

        // 1. Quảng trường làng Noel (vòng tròn bán kính 45 m)
        const maxR = MAP_RADIUS - radius;
        if (px * px + pz * pz <= maxR * maxR) return;

        // 2. Sân trước Đại Lâu Đài
        if (px >= -16 + radius && px <= 16 - radius && pz >= -51 + radius && pz <= -33 - radius) return;

        // 3. Sân Thiên hà tình yêu
        const pdx = px - PORTAL_POS.x;
        const pdz = pz - PORTAL_POS.z;
        const pMaxR = PORTAL_RADIUS - radius;
        if (pdx * pdx + pdz * pdz <= pMaxR * pMaxR) return;

        // 4. Hành lang tuyến đường tuyết (bán kính thay đổi trong hầm)
        let bestDistSq = Infinity;
        let bestX = px;
        let bestZ = pz;

        // Ứng viên biên: vòng tròn làng
        {
          const vd = Math.hypot(px, pz) || 1;
          const vx = (px / vd) * maxR;
          const vz = (pz / vd) * maxR;
          const dSq = (px - vx) * (px - vx) + (pz - vz) * (pz - vz);
          if (dSq < bestDistSq) { bestDistSq = dSq; bestX = vx; bestZ = vz; }
        }
        // Ứng viên biên: sân lâu đài
        {
          const mx = Math.max(-16 + radius, Math.min(16 - radius, px));
          const mz = Math.max(-51 + radius, Math.min(-33 - radius, pz));
          const dSq = (px - mx) * (px - mx) + (pz - mz) * (pz - mz);
          if (dSq < bestDistSq) { bestDistSq = dSq; bestX = mx; bestZ = mz; }
        }
        // Ứng viên biên: sân cổng
        {
          const pd = Math.hypot(pdx, pdz) || 1;
          const ptx = PORTAL_POS.x + (pdx / pd) * pMaxR;
          const ptz = PORTAL_POS.z + (pdz / pd) * pMaxR;
          const dSq = (px - ptx) * (px - ptx) + (pz - ptz) * (pz - ptz);
          if (dSq < bestDistSq) { bestDistSq = dSq; bestX = ptx; bestZ = ptz; }
        }
        // Ứng viên biên: dải đường
        {
          const S = routeSamples;
          for (let i = 0; i < S.length - 1; i++) {
            const a = S[i], b = S[i + 1];
            const abx = b.x - a.x, abz = b.z - a.z;
            const abLenSq = abx * abx + abz * abz || 1;
            const u = Math.max(0, Math.min(1, ((px - a.x) * abx + (pz - a.z) * abz) / abLenSq));
            const cx = a.x + abx * u;
            const cz = a.z + abz * u;
            const rx = px - cx, rz = pz - cz;
            const rd = Math.hypot(rx, rz);
            const tt = a.t + (b.t - a.t) * u;
            const walkHalf = trailWalkHalfAt(tt) - radius;
            if (rd <= walkHalf) return;
            const edgeX = cx + (rx / (rd || 1)) * walkHalf;
            const edgeZ = cz + (rz / (rd || 1)) * walkHalf;
            const dSq = (px - edgeX) * (px - edgeX) + (pz - edgeZ) * (pz - edgeZ);
            if (dSq < bestDistSq) { bestDistSq = dSq; bestX = edgeX; bestZ = edgeZ; }
          }
        }

        pos.x = bestX;
        pos.z = bestZ;
      }

      function resolveSinglePass(pos, radius) {
        const colliders = worldData[activeWorld].colliders;
        for (let i = 0; i < colliders.length; i++) {
          const c = colliders[i];
          if (c.type === "circle") {
            const dx = pos.x - c.x;
            const dz = pos.z - c.z;
            const minD = c.r + radius;
            const dSq = dx * dx + dz * dz;
            if (dSq < minD * minD) {
              const d = Math.sqrt(dSq);
              if (d > 1e-5) {
                const push = (minD - d) / d;
                pos.x += dx * push;
                pos.z += dz * push;
              } else {
                pos.z += minD;
              }
            }
          } else {
            const wx = pos.x - c.x;
            const wz = pos.z - c.z;
            const lx = wx * c.cos - wz * c.sin;
            const lz = wx * c.sin + wz * c.cos;

            const cx = Math.max(-c.hx, Math.min(c.hx, lx));
            const cz = Math.max(-c.hz, Math.min(c.hz, lz));
            let dlx = lx - cx;
            let dlz = lz - cz;
            const dSq = dlx * dlx + dlz * dlz;

            if (dSq < radius * radius) {
              if (dSq > 1e-8) {
                const d = Math.sqrt(dSq);
                const push = (radius - d) / d;
                dlx *= push;
                dlz *= push;
              } else {
                const penX = c.hx - Math.abs(lx);
                const penZ = c.hz - Math.abs(lz);
                if (penX < penZ) {
                  dlx = (lx >= 0 ? 1 : -1) * (penX + radius);
                  dlz = 0;
                } else {
                  dlx = 0;
                  dlz = (lz >= 0 ? 1 : -1) * (penZ + radius);
                }
              }
              pos.x += dlx * c.cos + dlz * c.sin;
              pos.z += -dlx * c.sin + dlz * c.cos;
            }
          }
        }

        if (activeWorld === 1) {
          clampToWorld1Walkable(pos, radius);
        } else {
          const distSq = pos.x * pos.x + pos.z * pos.z;
          const maxR = WORLD2_RADIUS - radius;
          if (distSq > maxR * maxR) {
            const d = Math.sqrt(distSq);
            pos.x *= maxR / d;
            pos.z *= maxR / d;
          }
        }
      }

      function resolveCollisions(pos, radius) {
        for (let iter = 0; iter < 6; iter++) {
          resolveSinglePass(pos, radius);
        }
      }

      function addSnowMound(x, z, r, heightScale = 0.22, baseY = -0.3) {
        const ry = r * heightScale;
        const m = addMesh(curWorldGroup(), new T.SphereGeometry(1, 20, 14), snowMat, x, baseY, z, false, true);
        m.scale.set(r, ry, r);
        worldData[buildWorld].mounds.push({ x, y: baseY, z, r, ry });
        return m;
      }

      // BUG FIX (đi bộ off-road): vai tuyết 2 bên đường là mesh trang trí (cao tới ~0.41 m) nằm trên
      // mặt đất terrain. Khi được phép rời đường, nhân vật bước qua vai tuyết sẽ lún chân nếu chỉ
      // follow terrainHeightAt. Cộng profile vai tuyết (cùng số liệu với buildSnowBankRange) vào
      // cao độ mặt đất của người đi bộ để bước lên/xuống vai tuyết mượt. Chỉ dùng cho người đi bộ
      // (getGroundHeight); xe/camera vẫn dùng terrainHeightAt.
      const SNOW_BANK_PROFILE = [[0.02, 0.035], [0.32, 0.25], [0.78, 0.41], [1.35, 0.29], [2.15, 0.015]];
      function snowBankExtraHeight(x, z) {
        const ri = nearestRoute(x, z);
        const t = ri.t;
        if (t < 0.012 || t > TUNNEL.tStart - 0.022) return 0;
        const l = ri.d - TRAIL_HALF_WIDTH;
        if (l <= 0.02 || l >= 2.15) return 0;
        const P = SNOW_BANK_PROFILE;
        let h = 0;
        for (let i = 0; i < P.length - 1; i++) {
          if (l <= P[i + 1][0]) { const u = (l - P[i][0]) / (P[i + 1][0] - P[i][0]); h = P[i][1] + (P[i + 1][1] - P[i][1]) * u; break; }
        }
        // taper 2 đầu giống buildSnowBankRange (1.2% chiều dài dải ở mỗi đầu); wob trung bình ~0.95
        const kTaper = smooth01(0.012, 0.020, t) * (1 - smooth01(TUNNEL.tStart - 0.030, TUNNEL.tStart - 0.022, t));
        return h * 0.95 * kTaper;
      }
      function getGroundHeight(x, z) {
        return terrainHeightAt(x, z) + snowBankExtraHeight(x, z);
      }

      const _camDir = new T.Vector3();
      const _camOut = new T.Vector3();
      function constrainCameraPosition(target, desiredCam) {
        _camOut.copy(desiredCam);
        _camDir.subVectors(desiredCam, target);
        const totalDist = _camDir.length();
        if (totalDist < 0.2) return _camOut;

        const cameraBlockers = worldData[activeWorld].cameraBlockers;
        const steps = 16;
        let safeT = 1.0;
        const camPad = 0.42;
        // BUG FIX (off-road): chỉ áp luật camera "trong lòng hầm" khi NHÂN VẬT thực sự ở trong hầm.
        // Trước đây chỉ xét vị trí camera theo nearestRoute → đi bộ trên sườn cạnh hầm (t trong dải hầm
        // nhưng lệch xa) bị coi là trong hầm làm camera bị ép sát/kẹt.
        const _tgtRi0 = activeWorld === 1 ? nearestRoute(target.x, target.z) : null;
        const _tgtInTunnel = !!_tgtRi0 && _tgtRi0.t >= TUNNEL.tStart - 0.004 && _tgtRi0.t <= TUNNEL.tEnd + 0.004 && _tgtRi0.d < TUNNEL.halfWidth + 0.25;

        const blocked = (px, py, pz) => {
          for (let i = 0; i < cameraBlockers.length; i++) {
            const b = cameraBlockers[i];
            if (py > b.height + 0.35) continue;
            if (b.type === "circle") {
              const dx = px - b.x, dz = pz - b.z;
              if (dx * dx + dz * dz < (b.r + camPad) * (b.r + camPad)) return true;
            } else {
              const wx = px - b.x, wz = pz - b.z;
              const lx = wx * b.cos - wz * b.sin;
              const lz = wx * b.sin + wz * b.cos;
              if (Math.abs(lx) < b.hx + camPad && Math.abs(lz) < b.hz + camPad) return true;
            }
          }
          if (activeWorld === 1) {
            const gy = terrainHeightAt(px, pz);
            if (py < gy + 0.55) return true;
            if (_tgtInTunnel) {
              // Trong lòng hầm: chỉ cho phép camera nằm trong khoang thông thủy
              const ri = nearestRoute(px, pz);
              if (ri.d > TUNNEL.halfWidth - 0.45) return true;
              const localY = py - ri.y;
              if (localY > TUNNEL.height - 0.55 || localY < 0.5) return true;
            }
          }
          return false;
        };

        const raySafeT = (dx, dy, dz) => {
          for (let s = 1; s <= steps; s++) {
            const t = s / steps;
            if (blocked(target.x + dx * t, target.y + dy * t, target.z + dz * t)) return Math.max(0.18, (s - 1) / steps);
          }
          return 1.0;
        };
        safeT = raySafeT(_camDir.x, _camDir.y, _camDir.z);
        // BUG FIX (off-road camera): khi camera bị che sát sau lưng (cây/đá/dốc) thì trước đây bị kéo
        // sát vào đầu nhân vật (camDist ~2m, thấy gáy). Nay: thử nâng camera lên cao hơn (pitch lớn
        // hơn, cùng hướng & khoảng cách) để nhìn từ trên xuống; chỉ dùng khi không ở trong lòng hầm.
        if (activeWorld === 1 && !_tgtInTunnel && safeT < 0.62) {
          const hx = Math.hypot(_camDir.x, _camDir.z) || 0.001;
          const ux = _camDir.x / hx, uz = _camDir.z / hx;
          let bestT = safeT, bestDir = null;
          for (const add of [0.28, 0.55, 0.85, 1.15]) {
            const y0 = Math.atan2(_camDir.y, hx) + add;
            const cp = Math.cos(y0), sp = Math.sin(y0);
            const dx = ux * cp * totalDist, dz = uz * cp * totalDist, dy = sp * totalDist;
            const tt = raySafeT(dx, dy, dz);
            if (tt > bestT + 0.02) { bestT = tt; bestDir = [dx, dy, dz]; }
            if (tt >= 0.8) break;
          }
          if (bestDir) {
            _camDir.set(bestDir[0], bestDir[1], bestDir[2]);
            safeT = bestT;
          }
        }

        _camOut.copy(target).addScaledVector(_camDir, safeT);
        if (activeWorld === 1) {
          const minCamY = terrainHeightAt(_camOut.x, _camOut.z) + 0.5;
          if (_camOut.y < minCamY) _camOut.y = minCamY;
          // Nếu camera lỡ rơi vào vỏ hầm thì kéo về phía trục hầm (chỉ khi nhân vật thật sự trong hầm;
          // đi bộ trên sườn cạnh hầm thì camera được tự do, không bị kéo vào lòng hầm)
          const cxi = _camOut.x, czi = _camOut.z;
          const ri = nearestRoute(cxi, czi);
          if (_tgtInTunnel && ri.t >= TUNNEL.tStart - 0.004 && ri.t <= TUNNEL.tEnd + 0.004) {
            const halfInner = TUNNEL.halfWidth - 0.9;
            const rx = -ri.tz, rz = ri.tx;
            const lat = (cxi - ri.px) * rx + (czi - ri.pz) * rz;
            const clampedLat = Math.max(-halfInner, Math.min(halfInner, lat));
            if (clampedLat !== lat) {
              const delta = clampedLat - lat;
              _camOut.x += rx * delta;
              _camOut.z += rz * delta;
            }
            const localY = _camOut.y - ri.y;
            _camOut.y = ri.y + Math.max(0.8, Math.min(TUNNEL.height - 0.9, localY));
          }
        } else if (_camOut.y < 0.42) {
          _camOut.y = 0.42;
        }
        return _camOut;
      }

      // =========================================================================
      // 6. SHARED MATERIALS (PROPER LINEAR CONVERSION -> RICH VIBRANT COLORS)
      // =========================================================================
      const M = (hex, opts = {}) =>
        new T.MeshStandardMaterial({
          color: lin(hex),
          roughness: opts.roughness ?? 0.78,
          metalness: opts.metalness ?? 0.04,
          emissive: opts.emissive ? lin(opts.emissive) : new T.Color(0x000000),
          emissiveIntensity: opts.emissiveIntensity ?? 1,
          map: opts.map ?? null,
          transparent: opts.transparent ?? false,
          opacity: opts.opacity ?? 1
        });

      const snowMat = M(0xf0f6ff, { roughness: 0.85 });
      const groundSnowMat = M(0xeaf2ff, { map: snowTex, roughness: 0.92 });
      const stoneMat = M(0xffffff, { map: stoneTex, roughness: 0.88 });
      const pineGreen = M(0x165b33, { roughness: 0.84 });
      const pineDark = M(0x0f4224, { roughness: 0.86 });
      const barkMat = M(0x52311b, { roughness: 0.9 });
      const darkIron = M(0x1e2430, { roughness: 0.42, metalness: 0.6 });
      const goldMat = M(0xffc93c, { roughness: 0.28, metalness: 0.7, emissive: 0x7a4e00, emissiveIntensity: 0.3 });
      const redMat = M(0xc81e2b, { roughness: 0.58 });
      const warmWinMat = M(0xffdf8e, { emissive: 0xffa73b, emissiveIntensity: 1.5, roughness: 0.2 });

      const fairyBulbMats = [
        M(0xff3838, { emissive: 0xff2222, emissiveIntensity: 1.7, roughness: 0.2 }),
        M(0xffdc3d, { emissive: 0xffb814, emissiveIntensity: 1.7, roughness: 0.2 }),
        M(0x3ec8ff, { emissive: 0x169eff, emissiveIntensity: 1.7, roughness: 0.2 }),
        M(0x42ff8e, { emissive: 0x18d864, emissiveIntensity: 1.7, roughness: 0.2 })
      ];

      function addMesh(parent, geo, mat, x = 0, y = 0, z = 0, cast = true, receive = true) {
        const m = new T.Mesh(geo, mat);
        m.position.set(x, y, z);
        m.castShadow = cast;
        m.receiveShadow = receive;
        parent.add(m);
        return m;
      }

      function addWarmHalo(parent, x, y, z, scale = 1.6, opacity = 0.6, color = 0xffc668) {
        const s = new T.Sprite(
          new T.SpriteMaterial({
            map: warmGlowTex,
            color: lin(color),
            transparent: true,
            opacity,
            blending: T.AdditiveBlending,
            depthWrite: false
          })
        );
        s.position.set(x, y, z);
        s.scale.set(scale, scale, 1);
        parent.add(s);
        return s;
      }

      // =========================================================================
      // 7. GROUND, PLAZA, PATHWAYS & ICE POND (WORLD 1)
      // =========================================================================
      // -------------------------------------------------------------------------
      // 7A. SNOW HIGHLANDS TERRAIN — heightfield từ cùng hàm cao độ với gameplay
      // -------------------------------------------------------------------------
      function terrainHash(ix, iz) {
        const v = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
        return v - Math.floor(v);
      }
      function terrainNoise2(x, z) {
        const ix = Math.floor(x), iz = Math.floor(z);
        const fx = x - ix, fz = z - iz;
        const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
        const a = terrainHash(ix, iz), b = terrainHash(ix + 1, iz);
        const c = terrainHash(ix, iz + 1), d = terrainHash(ix + 1, iz + 1);
        return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
      }

      function makeSnowDetailTexture() {
        const c = document.createElement("canvas");
        c.width = c.height = 512;
        const ctx = c.getContext("2d");
        ctx.fillStyle = "#e9f0fc";
        ctx.fillRect(0, 0, 512, 512);
        for (let i = 0; i < 140; i++) {
          const x = rand() * 512, y = rand() * 512, r = 18 + rand() * 90;
          const rg = ctx.createRadialGradient(x, y, 0, x, y, r);
          const bright = rand() > 0.48;
          rg.addColorStop(0, bright ? "rgba(255,255,255,0.20)" : "rgba(146,172,218,0.14)");
          rg.addColorStop(1, "rgba(255,255,255,0)");
          ctx.fillStyle = rg;
          ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        }
        for (let i = 0; i < 9000; i++) {
          const x = rand() * 512, y = rand() * 512, r = 0.4 + rand() * 1.5;
          ctx.fillStyle = rand() > 0.42 ? "rgba(255,255,255,0.55)" : "rgba(143,170,216,0.28)";
          ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        }
        for (let i = 0; i < 70; i++) {
          ctx.strokeStyle = `rgba(${rand() > 0.5 ? "255,255,255" : "132,160,208"},${0.05 + rand() * 0.09})`;
          ctx.lineWidth = 0.8 + rand() * 2.2;
          ctx.beginPath();
          const y0 = rand() * 512;
          const amp = 4 + rand() * 10;
          ctx.moveTo(0, y0);
          for (let x = 0; x <= 512; x += 24) ctx.lineTo(x, y0 + Math.sin(x * 0.02 + i) * amp);
          ctx.stroke();
        }
        const tex = new T.CanvasTexture(c);
        tex.wrapS = tex.wrapT = T.RepeatWrapping;
        tex.encoding = T.sRGBEncoding;
        tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 4);
        return tex;
      }

      function makeSnowNormalTexture() {
        const size = 256;
        const c = document.createElement("canvas");
        c.width = c.height = size;
        const ctx = c.getContext("2d");
        const img = ctx.createImageData(size, size);
        const hash = (ix, iz) => {
          const v = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
          return v - Math.floor(v);
        };
        const pnoise = (u, v, period) => {
          const x = u * period, y = v * period;
          const ix = Math.floor(x), iy = Math.floor(y);
          const fx = x - ix, fy = y - iy;
          const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
          const wrap = (n) => ((n % period) + period) % period;
          const a = hash(wrap(ix), wrap(iy)), b = hash(wrap(ix + 1), wrap(iy));
          const c2 = hash(wrap(ix), wrap(iy + 1)), d = hash(wrap(ix + 1), wrap(iy + 1));
          return a + (b - a) * ux + (c2 - a) * uy + (a - b - c2 + d) * ux * uy;
        };
        const height = (u, v) => {
          let h = 0;
          h += 0.5 * Math.sin((u * 2 + 0.12 * Math.sin(v * 6.2832)) * 6.2832);
          h += 0.5 * pnoise(u, v, 6);
          h += 0.3 * pnoise(u, v, 14);
          h += 0.16 * pnoise(u, v, 32);
          return h;
        };
        const strength = 3.4;
        const eps = 1 / size;
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const u = x / size, v = y / size;
            const hL = height(u - eps, v), hR = height(u + eps, v);
            const hD = height(u, v - eps), hU = height(u, v + eps);
            let nx = (hL - hR) * strength;
            let ny = (hD - hU) * strength;
            let nz = 1.0;
            const l = Math.hypot(nx, ny, nz) || 1;
            nx /= l; ny /= l; nz /= l;
            const k = (y * size + x) * 4;
            img.data[k] = Math.round((nx * 0.5 + 0.5) * 255);
            img.data[k + 1] = Math.round((ny * 0.5 + 0.5) * 255);
            img.data[k + 2] = Math.round((nz * 0.5 + 0.5) * 255);
            img.data[k + 3] = 255;
          }
        }
        ctx.putImageData(img, 0, 0);
        const tex = new T.CanvasTexture(c);
        tex.wrapS = tex.wrapT = T.RepeatWrapping;
        tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 4);
        return tex;
      }

      function makeTrailTexture() {
        const w = 256, h = 512;
        const c = document.createElement("canvas");
        c.width = w; c.height = h;
        const ctx = c.getContext("2d");
        const grd = ctx.createLinearGradient(0, 0, w, 0);
        grd.addColorStop(0, "#c9d5e9");
        grd.addColorStop(0.12, "#e2ebf9");
        grd.addColorStop(0.5, "#edf3fe");
        grd.addColorStop(0.88, "#e2ebf9");
        grd.addColorStop(1, "#c9d5e9");
        ctx.fillStyle = grd; ctx.fillRect(0, 0, w, h);
        for (let i = 0; i < 2600; i++) {
          const x = rand() * w, y = rand() * h, r = 0.4 + rand() * 1.7;
          ctx.fillStyle = rand() > 0.45 ? "rgba(255,255,255,0.5)" : "rgba(140,168,212,0.28)";
          ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        }
        [0.33, 0.67].forEach((cx, idx) => {
          ctx.strokeStyle = "rgba(116,142,188,0.30)";
          ctx.lineWidth = w * 0.075;
          ctx.beginPath(); ctx.moveTo(cx * w, -10);
          for (let y = 0; y <= h; y += 16) ctx.lineTo(cx * w + Math.sin(y * 0.03 + idx * 2) * 2.2, y);
          ctx.stroke();
          ctx.strokeStyle = "rgba(255,255,255,0.32)";
          ctx.lineWidth = w * 0.02;
          ctx.beginPath(); ctx.moveTo((cx + 0.055) * w, -10);
          for (let y = 0; y <= h; y += 16) ctx.lineTo((cx + 0.055) * w + Math.sin(y * 0.03 + idx * 2) * 2.2, y);
          ctx.stroke();
        });
        const edge = ctx.createLinearGradient(0, 0, w, 0);
        edge.addColorStop(0, "rgba(238,246,255,0.85)");
        edge.addColorStop(0.08, "rgba(238,246,255,0)");
        edge.addColorStop(0.92, "rgba(238,246,255,0)");
        edge.addColorStop(1, "rgba(238,246,255,0.85)");
        ctx.fillStyle = edge; ctx.fillRect(0, 0, w, h);
        for (let i = 0; i < 450; i++) {
          const x = rand() * w, y = rand() * h;
          ctx.fillStyle = "rgba(255,255,255,0.9)";
          ctx.fillRect(x, y, 1.3, 1.3);
        }
        const tex = new T.CanvasTexture(c);
        tex.wrapS = T.ClampToEdgeWrapping;
        tex.wrapT = T.RepeatWrapping;
        tex.encoding = T.sRGBEncoding;
        tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 4);
        return tex;
      }

      const snowDetailTex = makeSnowDetailTexture();
      const snowNormalTex = makeSnowNormalTexture();
      const trailTex = makeTrailTexture();

      const terrainDetailTex = snowDetailTex.clone();
      terrainDetailTex.needsUpdate = true;
      terrainDetailTex.repeat.set(30, 40);
      const terrainNormalTex = snowNormalTex.clone();
      terrainNormalTex.needsUpdate = true;
      terrainNormalTex.repeat.set(46, 62);
      const terrainMat = new T.MeshStandardMaterial({
        map: terrainDetailTex,
        normalMap: terrainNormalTex,
        normalScale: new T.Vector2(0.6, 0.6),
        color: lin(0xffffff),
        roughness: 0.8,
        metalness: 0.02,
        vertexColors: true
      });

      const trailMat = new T.MeshStandardMaterial({
        map: trailTex,
        color: lin(0xedf3ff),
        roughness: 0.56,
        metalness: 0.05,
        vertexColors: true
      });

      const snowBankDetailTex = snowDetailTex.clone();
      snowBankDetailTex.needsUpdate = true;
      snowBankDetailTex.repeat.set(1, 1);
      const snowBankMat = new T.MeshStandardMaterial({
        map: snowBankDetailTex,
        color: lin(0xf0f5ff),
        roughness: 0.85,
        metalness: 0.0,
        side: T.DoubleSide
      });

      // ---- Terrain heightfield: x∈[-230,230], z∈[-410,210] ----
      const TERRAIN_X0 = -230, TERRAIN_X1 = 230, TERRAIN_Z0 = -410, TERRAIN_Z1 = 210;
      const TERRAIN_SEG_X = isWeakDevice ? 110 : 150;
      const TERRAIN_SEG_Z = isWeakDevice ? 150 : 200;
      const terrainGeo = new T.PlaneGeometry(TERRAIN_X1 - TERRAIN_X0, TERRAIN_Z1 - TERRAIN_Z0, TERRAIN_SEG_X, TERRAIN_SEG_Z);
      terrainGeo.rotateX(-Math.PI / 2);
      terrainGeo.translate((TERRAIN_X0 + TERRAIN_X1) / 2, 0, (TERRAIN_Z0 + TERRAIN_Z1) / 2);
      {
        const pos = terrainGeo.attributes.position;
        const colors = new Float32Array(pos.count * 3);
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i), z = pos.getZ(i);
          const y = terrainHeightAt(x, z);
          pos.setY(i, y);
          const n1 = terrainNoise2(x * 0.07 + 11.0, z * 0.07 - 4.0);
          const n2 = terrainNoise2(x * 0.19 - 2.0, z * 0.19 + 8.0);
          let shade = 0.8 + 0.14 * n1 + 0.07 * n2;
          if (shade > 1) shade = 1;
          if (shade < 0.6) shade = 0.6;
          colors[i * 3] = shade * 0.97;
          colors[i * 3 + 1] = shade * 0.985;
          colors[i * 3 + 2] = Math.min(1, shade * 1.02);
        }
        terrainGeo.setAttribute("color", new T.BufferAttribute(colors, 3));
        terrainGeo.computeVertexNormals();
      }
      const terrainMesh = new T.Mesh(terrainGeo, terrainMat);
      terrainMesh.receiveShadow = true;
      terrainMesh.castShadow = false;
      terrainMesh.name = "snowTerrain";
      world1Group.add(terrainMesh);

      // Nền tuyết xa phía dưới chân núi để bít đường chân trời, tránh khoảng trống sky.
      const farSnowMat = new T.MeshStandardMaterial({ color: lin(0x8fa6c8), roughness: 0.95, metalness: 0.0 });
      const farGround = new T.Mesh(new T.CircleGeometry(1100, 56), farSnowMat);
      farGround.rotation.x = -Math.PI / 2;
      farGround.position.set(0, -1.2, -110);
      farGround.receiveShadow = false;
      farGround.name = "farSnowGround";
      world1Group.add(farGround);

      const plaza = new T.Mesh(new T.CircleGeometry(7.2, 48), stoneMat);
      plaza.rotation.x = -Math.PI / 2;
      plaza.position.y = 0.015;
      plaza.receiveShadow = true;
      world1Group.add(plaza);

      const plazaRim = new T.Mesh(new T.RingGeometry(7.1, 7.55, 48), snowMat);
      plazaRim.rotation.x = -Math.PI / 2;
      plazaRim.position.y = 0.02;
      plazaRim.receiveShadow = true;
      world1Group.add(plazaRim);

      function addPathSegment(x1, z1, x2, z2, width = 2.4) {
        const len = Math.hypot(x2 - x1, z2 - z1);
        const mx = (x1 + x2) * 0.5;
        const mz = (z1 + z2) * 0.5;
        const ang = Math.atan2(x2 - x1, z2 - z1);
        const tex = stoneTex.clone();
        tex.needsUpdate = true;
        tex.repeat.set(Math.max(1, width * 0.55), Math.max(1, len * 0.45));
        const mat = M(0xffffff, { map: tex, roughness: 0.88 });
        const seg = new T.Mesh(new T.PlaneGeometry(width, len), mat);
        seg.rotation.x = -Math.PI / 2;
        seg.rotation.z = -ang;
        seg.position.set(mx, 0.012, mz);
        seg.receiveShadow = true;
        curWorldGroup().add(seg);
      }

      addPathSegment(0, 6.5, 0, 21.5, 2.7);
      addPathSegment(0, -6.5, 0, -35.8, 3.2); // Royal boulevard straight to the Grand Mansion!
      addPathSegment(-5.4, -4.0, -14.2, -9.4, 2.3);
      addPathSegment(5.4, -3.6, 14.2, -8.5, 2.3);
      addPathSegment(6.5, 2.2, 12.6, 5.0, 2.2);
      addPathSegment(4.5, 5.2, 8.6, 9.5, 2.1);
      addPathSegment(-6.0, 3.8, -12.6, 7.6, 2.1);
      addPathSegment(0, -16.5, -9.0, -23.0, 2.1);
      addPathSegment(0, -16.5, 9.5, -22.5, 2.1);
      addPathSegment(-12.6, 7.6, -19.5, 16.5, 2.1);
      addPathSegment(8.6, 9.5, 17.5, 16.8, 2.1);

      // Frozen Ice Pond at (16.5, 6.2)
      const pondGroup = new T.Group();
      pondGroup.position.set(16.5, 0, 6.2);
      const iceMat = M(0x7ac8ff, {
        roughness: 0.1,
        metalness: 0.35,
        emissive: 0x0f3b68,
        emissiveIntensity: 0.45
      });
      const pondMesh = new T.Mesh(new T.CircleGeometry(4.6, 40), iceMat);
      pondMesh.rotation.x = -Math.PI / 2;
      pondMesh.scale.set(1.18, 0.88, 1);
      pondMesh.position.y = 0.016;
      pondMesh.receiveShadow = true;
      pondGroup.add(pondMesh);
      const pondRim = new T.Mesh(new T.RingGeometry(4.55, 5.05, 40), snowMat);
      pondRim.rotation.x = -Math.PI / 2;
      pondRim.scale.set(1.18, 0.88, 1);
      pondRim.position.y = 0.022;
      pondRim.receiveShadow = true;
      pondGroup.add(pondRim);
      world1Group.add(pondGroup);

      // =========================================================================
      // 8. PROP BUILDERS
      // =========================================================================
      const animatedSpinners = [];
      const smokePuffs = [];
      const lanternHalos = [];
      const campfires = [];

      function buildTree(x, z, scale = 1, isHero = false) {
        const g = new T.Group();
        g.position.set(x, 0, z);

        const trunkR = isHero ? 0.38 : 0.21;
        addMesh(g, new T.CylinderGeometry(trunkR * 0.72, trunkR, 1.1, 14), barkMat, 0, 0.55, 0);

        const tiers = isHero ? 5 : 4;
        for (let i = 0; i < tiers; i++) {
          const frac = i / (tiers - 1);
          const r = (isHero ? 2.05 : 1.48) * (1 - frac * 0.62);
          const h = (isHero ? 1.85 : 1.48) * (1 - frac * 0.24);
          const yBase = 0.82 + i * (isHero ? 1.08 : 0.84);
          const colMat = i % 2 === 0 ? pineGreen : pineDark;
          addMesh(g, new T.ConeGeometry(r, h, 18), colMat, 0, yBase + h * 0.5, 0);
          addMesh(g, new T.ConeGeometry(r * 0.50, h * 0.42, 18), snowMat, 0, yBase + h - h * 0.2, 0);

          if (isHero) {
            const count = Math.max(7, Math.round(14 - i * 2));
            for (let j = 0; j < count; j++) {
              const a = (j / count) * Math.PI * 2 + i * 0.45;
              const t = 0.16 + ((j % 3) * 0.12);
              const rr = r * (1 - t) * 1.02;
              const bMat = fairyBulbMats[(i + j) % fairyBulbMats.length];
              addMesh(g, new T.SphereGeometry(0.085, 10, 8), bMat, Math.cos(a) * rr, yBase + h * t, Math.sin(a) * rr, false, false);
            }
          }
        }

        if (isHero) {
          const star = addMesh(g, new T.OctahedronGeometry(0.4, 0), goldMat, 0, 6.55, 0, false, false);
          star.scale.set(1, 1.35, 0.45);
          animatedSpinners.push(star);
          addWarmHalo(g, 0, 6.55, 0, 2.8, 0.82, 0xffe074);

          const treeLight = new T.PointLight(lin(0xffc966), 2.3, 24, 1.35);
          treeLight.position.set(0, 3.4, 0);
          g.add(treeLight);
        }

        g.scale.setScalar(scale);
        curWorldGroup().add(g);

        const colR = (isHero ? 1.6 : 0.72) * scale;
        addCircleCollider(x, z, colR, true, (isHero ? 6.4 : 4.2) * scale);
        return g;
      }

      function buildGift(x, z, size = 0.65, ry = 0, addCol = true) {
        const g = new T.Group();
        g.position.set(x, 0, z);
        g.rotation.y = ry;

        const palette = [0xc91d2b, 0x1d4ed8, 0x15803d, 0x7e22ce, 0xd97706];
        const boxColor = palette[Math.floor(rand() * palette.length)];
        const boxMat = M(boxColor, { roughness: 0.46 });

        const h = size * 0.78;
        addMesh(g, new T.BoxGeometry(size, h, size), boxMat, 0, h * 0.5, 0);
        addMesh(g, new T.BoxGeometry(size * 1.05, h * 0.22, size * 1.05), boxMat, 0, h * 0.92, 0);
        addMesh(g, new T.BoxGeometry(size + 0.03, h + 0.04, 0.11 * size + 0.03), goldMat, 0, h * 0.5, 0);
        addMesh(g, new T.BoxGeometry(0.11 * size + 0.03, h + 0.04, size + 0.03), goldMat, 0, h * 0.5, 0);
        const bow1 = addMesh(g, new T.TorusGeometry(0.11 * size, 0.035 * size, 8, 14), goldMat, -0.09 * size, h * 1.08, 0);
        bow1.rotation.y = 0.4;
        const bow2 = addMesh(g, new T.TorusGeometry(0.11 * size, 0.035 * size, 8, 14), goldMat, 0.09 * size, h * 1.08, 0);
        bow2.rotation.y = -0.4;

        curWorldGroup().add(g);
        if (addCol) addCircleCollider(x, z, size * 0.62, false, 1.0);
        return g;
      }

      function buildCottage(x, z, ry, opts) {
        const g = new T.Group();
        g.position.set(x, 0, z);
        g.rotation.y = ry;

        const W = opts.w || 5.6;
        const D = opts.d || 4.4;
        const H = 3.0;

        const wallTex = (opts.blue ? blueWoodTex : warmWoodTex).clone();
        wallTex.needsUpdate = true;
        wallTex.repeat.set(2, 1.5);
        const wallMat = M(0xffffff, { map: wallTex, roughness: 0.82 });
        const roofMat = M(opts.roofColor || 0x8f2222, { roughness: 0.72 });
        const stoneBaseMat = M(0x526075, { roughness: 0.9 });

        addMesh(g, new T.BoxGeometry(W + 0.18, 0.45, D + 0.18), stoneBaseMat, 0, 0.225, 0);
        addMesh(g, new T.BoxGeometry(W, H, D), wallMat, 0, H * 0.5 + 0.25, 0);

        const roof = addMesh(g, new T.ConeGeometry(1, 2.3, 4), roofMat, 0, H + 1.35, 0);
        roof.rotation.y = Math.PI / 4;
        roof.scale.set((W + 1.0) * 0.74, 1, (D + 1.0) * 0.74);

        const snowRoof = addMesh(g, new T.ConeGeometry(1, 1.9, 4), snowMat, 0, H + 1.62, 0);
        snowRoof.rotation.y = Math.PI / 4;
        snowRoof.scale.set((W + 0.85) * 0.69, 1, (D + 0.85) * 0.69);

        const chX = W * 0.28;
        const chZ = -D * 0.2;
        addMesh(g, new T.BoxGeometry(0.75, 2.0, 0.75), stoneBaseMat, chX, H + 1.7, chZ);
        addMesh(g, new T.BoxGeometry(0.92, 0.18, 0.92), snowMat, chX, H + 2.72, chZ);

        // Soft wispy sprite smoke puffs
        const chWorld = new T.Vector3(chX, H + 2.95, chZ).applyAxisAngle(new T.Vector3(0, 1, 0), ry).add(g.position);
        for (let i = 0; i < 7; i++) {
          const puff = new T.Sprite(
            new T.SpriteMaterial({
              map: smokeTex,
              color: lin(0xdce8fa),
              transparent: true,
              opacity: 0.35,
              depthWrite: false
            })
          );
          puff.position.copy(chWorld);
          puff.scale.setScalar(0.8);
          curWorldGroup().add(puff);
          smokePuffs.push({ mesh: puff, origin: chWorld.clone(), phase: i / 7 });
        }

        const doorZ = D * 0.5 + 0.04;
        addMesh(g, new T.BoxGeometry(1.02, 1.85, 0.1), barkMat, 0, 1.15, doorZ);
        addMesh(g, new T.TorusGeometry(0.26, 0.075, 10, 18), pineGreen, 0, 1.48, doorZ + 0.08);
        addMesh(g, new T.SphereGeometry(0.06, 8, 8), redMat, 0, 1.24, doorZ + 0.14);

        addMesh(g, new T.BoxGeometry(2.4, 0.26, 1.15), barkMat, 0, 0.13, D * 0.5 + 0.55);
        addMesh(g, new T.BoxGeometry(2.5, 0.08, 1.25), snowMat, 0, 0.27, D * 0.5 + 0.55);

        const winPositions = [
          [-W * 0.31, 1.75, doorZ, 0],
          [W * 0.31, 1.75, doorZ, 0],
          [-W * 0.5 - 0.04, 1.75, 0, Math.PI / 2],
          [W * 0.5 + 0.04, 1.75, 0, Math.PI / 2]
        ];
        winPositions.forEach(([wx, wy, wz, wrot]) => {
          const wg = new T.Group();
          wg.position.set(wx, wy, wz);
          wg.rotation.y = wrot;
          addMesh(wg, new T.BoxGeometry(1.08, 1.08, 0.08), barkMat, 0, 0, 0);
          addMesh(wg, new T.BoxGeometry(0.88, 0.88, 0.11), warmWinMat, 0, 0, 0, false, false);
          addMesh(wg, new T.BoxGeometry(0.92, 0.06, 0.13), barkMat, 0, 0, 0);
          addMesh(wg, new T.BoxGeometry(0.06, 0.92, 0.13), barkMat, 0, 0, 0);
          addMesh(wg, new T.BoxGeometry(1.16, 0.12, 0.24), snowMat, 0, -0.54, 0.06);
          g.add(wg);
        });

        const porchGlow = new T.PointLight(lin(0xffb454), 1.55, 15, 1.5);
        porchGlow.position.set(0, 2.35, doorZ + 0.9);
        g.add(porchGlow);
        addWarmHalo(g, 0, 2.2, doorZ + 0.25, 1.9, 0.5);

        curWorldGroup().add(g);

        addOBBCollider(x, z, W + 0.22, D + 0.22, ry, true, 5.2);
        const porchOffset = D * 0.5 + 0.55;
        const px = x + Math.sin(ry) * porchOffset;
        const pz = z + Math.cos(ry) * porchOffset;
        addOBBCollider(px, pz, 2.45, 1.2, ry, false, 1.0);

        return g;
      }

      function buildFence(x, z, length = 5, ry = 0) {
        const g = new T.Group();
        g.position.set(x, 0, z);
        g.rotation.y = ry;

        const posts = Math.max(2, Math.round(length / 1.1) + 1);
        for (let i = 0; i < posts; i++) {
          const px = -length * 0.5 + (i / (posts - 1)) * length;
          addMesh(g, new T.BoxGeometry(0.16, 1.0, 0.16), barkMat, px, 0.5, 0);
          addMesh(g, new T.BoxGeometry(0.22, 0.1, 0.22), snowMat, px, 1.03, 0);
        }
        addMesh(g, new T.BoxGeometry(length + 0.1, 0.1, 0.08), barkMat, 0, 0.36, 0);
        addMesh(g, new T.BoxGeometry(length + 0.1, 0.1, 0.08), barkMat, 0, 0.76, 0);
        addMesh(g, new T.BoxGeometry(length + 0.1, 0.06, 0.11), snowMat, 0, 0.83, 0);

        curWorldGroup().add(g);
        addOBBCollider(x, z, length + 0.22, 0.32, ry, false, 1.1);
        return g;
      }

      function buildLamp(x, z, withLight = true) {
        const g = new T.Group();
        g.position.set(x, 0, z);

        addMesh(g, new T.CylinderGeometry(0.14, 0.22, 0.45, 12), darkIron, 0, 0.225, 0);
        addMesh(g, new T.CylinderGeometry(0.06, 0.09, 2.9, 12), darkIron, 0, 1.75, 0);
        addMesh(g, new T.CylinderGeometry(0.24, 0.16, 0.42, 6), warmWinMat, 0, 3.35, 0, false, false);
        addMesh(g, new T.ConeGeometry(0.32, 0.24, 6), darkIron, 0, 3.68, 0);
        addMesh(g, new T.ConeGeometry(0.26, 0.16, 6), snowMat, 0, 3.74, 0);

        const halo = addWarmHalo(g, 0, 3.35, 0, 2.5, 0.72);
        lanternHalos.push(halo);

        if (withLight) {
          const l = new T.PointLight(lin(0xffc66e), 1.35, 14, 1.55);
          l.position.set(0, 3.3, 0);
          g.add(l);
        }

        curWorldGroup().add(g);
        addCircleCollider(x, z, 0.26, false, 3.8);
        return g;
      }

      function buildSnowman(x, z, ry = 0, hatColor = 0xc81e2b) {
        const g = new T.Group();
        g.position.set(x, 0, z);
        g.rotation.y = ry;

        addMesh(g, new T.SphereGeometry(0.68, 22, 16), snowMat, 0, 0.62, 0);
        addMesh(g, new T.SphereGeometry(0.49, 22, 16), snowMat, 0, 1.48, 0);
        addMesh(g, new T.SphereGeometry(0.35, 22, 16), snowMat, 0, 2.15, 0);

        const coal = M(0x141820, { roughness: 0.35 });
        addMesh(g, new T.SphereGeometry(0.042, 10, 8), coal, -0.11, 2.22, 0.31);
        addMesh(g, new T.SphereGeometry(0.042, 10, 8), coal, 0.11, 2.22, 0.31);
        const nose = addMesh(g, new T.ConeGeometry(0.055, 0.3, 12), M(0xff6b12, { roughness: 0.55 }), 0, 2.13, 0.42);
        nose.rotation.x = Math.PI / 2;
        [1.68, 1.48, 1.28].forEach((by) => {
          addMesh(g, new T.SphereGeometry(0.048, 10, 8), redMat, 0, by, 0.46);
        });

        const scarfMat = M(hatColor, { roughness: 0.85 });
        const scarf = addMesh(g, new T.TorusGeometry(0.33, 0.075, 10, 20), scarfMat, 0, 1.88, 0);
        scarf.rotation.x = Math.PI / 2;
        const tail = addMesh(g, new T.BoxGeometry(0.14, 0.45, 0.06), scarfMat, 0.22, 1.66, 0.28);
        tail.rotation.z = -0.2;
        tail.rotation.x = -0.25;

        const hat = addMesh(g, new T.ConeGeometry(0.31, 0.56, 18), scarfMat, 0, 2.68, -0.02);
        hat.rotation.x = -0.14;
        const brim = addMesh(g, new T.TorusGeometry(0.3, 0.07, 10, 20), snowMat, 0, 2.43, 0);
        brim.rotation.x = Math.PI / 2;
        addMesh(g, new T.SphereGeometry(0.095, 12, 10), snowMat, 0, 2.94, -0.08);

        [-1, 1].forEach((dir) => {
          const arm = addMesh(g, new T.CylinderGeometry(0.03, 0.045, 0.78, 8), barkMat, dir * 0.64, 1.62, 0);
          arm.rotation.z = dir * -0.95;
        });

        curWorldGroup().add(g);
        addCircleCollider(x, z, 0.72, false, 2.8);
        return g;
      }

      function buildCandyCane(x, z, ry = 0, scale = 1) {
        const g = new T.Group();
        g.position.set(x, 0, z);
        g.rotation.y = ry;

        const curve = new T.CatmullRomCurve3([
          new T.Vector3(0, 0, 0),
          new T.Vector3(0, 1.35, 0),
          new T.Vector3(0.08, 1.68, 0),
          new T.Vector3(0.32, 1.75, 0),
          new T.Vector3(0.48, 1.52, 0)
        ]);
        const geo = new T.TubeGeometry(curve, 24, 0.075, 12, false);
        const mat = M(0xffffff, { map: candyTex, roughness: 0.35 });
        addMesh(g, geo, mat, 0, 0, 0);

        g.scale.setScalar(scale);
        curWorldGroup().add(g);
        addCircleCollider(x, z, 0.2 * scale, false, 1.8 * scale);
        return g;
      }

      const santaFlyers = [];
      function buildSleigh(x, z, ry = 0) {
        const g = new T.Group();
        g.position.set(x, 0, z);
        g.rotation.y = ry;

        [-0.48, 0.48].forEach((rz) => {
          addMesh(g, new T.BoxGeometry(2.5, 0.08, 0.09), goldMat, 0, 0.14, rz);
          addMesh(g, new T.TorusGeometry(0.24, 0.045, 8, 16, Math.PI), goldMat, 1.25, 0.36, rz).rotation.z = -Math.PI / 2;
          addMesh(g, new T.CylinderGeometry(0.04, 0.04, 0.32, 8), goldMat, -0.7, 0.3, rz);
          addMesh(g, new T.CylinderGeometry(0.04, 0.04, 0.32, 8), goldMat, 0.7, 0.3, rz);
        });

        addMesh(g, new T.BoxGeometry(2.1, 0.52, 1.1), redMat, -0.05, 0.65, 0);
        addMesh(g, new T.BoxGeometry(0.55, 0.55, 1.1), redMat, -0.85, 1.12, 0);
        addMesh(g, new T.BoxGeometry(2.16, 0.08, 1.16), goldMat, -0.05, 0.92, 0);

        const giftColors = [0x1d4ed8, 0x15803d, 0x7e22ce];
        giftColors.forEach((col, idx) => {
          addMesh(g, new T.BoxGeometry(0.46, 0.42, 0.46), M(col, { roughness: 0.45 }), 0.38 - idx * 0.28, 1.08, (idx - 1) * 0.24);
        });

        // ===== Round 5: Ông già Noel + 2 tuần lộc kéo xe (rõ ràng, có đèn lồng, mũi đỏ) =====
        const santaFur = snowMat, santaGold = goldMat, deerBrown = barkMat;
        const santaDark = M(0x2a211c, { roughness: 0.85 });
        const santaSkin = M(0xf2c7a5, { roughness: 0.7 });
        const lanternMat = M(0xffe08a, { emissive: 0xffb347, emissiveIntensity: 2.2, roughness: 0.4 });
        // thân áo đỏ, viền lông trắng, dây lưng + khóa vàng
        addMesh(g, new T.CylinderGeometry(0.34, 0.42, 0.72, 12), redMat, -0.42, 1.48, 0);
        addMesh(g, new T.CylinderGeometry(0.43, 0.43, 0.12, 12), santaFur, -0.42, 1.16, 0);
        addMesh(g, new T.TorusGeometry(0.28, 0.09, 8, 14), santaFur, -0.42, 1.84, 0).rotation.x = Math.PI / 2;
        addMesh(g, new T.CylinderGeometry(0.36, 0.38, 0.14, 12), santaDark, -0.42, 1.5, 0);
        addMesh(g, new T.BoxGeometry(0.16, 0.14, 0.06), santaGold, -0.42, 1.5, -0.36);
        // đầu, mặt, râu trắng, mũ đỏ + pom trắng
        addMesh(g, new T.SphereGeometry(0.26, 14, 12), santaSkin, -0.38, 2.16, 0);
        addMesh(g, new T.SphereGeometry(0.26, 12, 10), santaFur, -0.47, 2.02, 0).scale.set(0.95, 1.05, 0.95);
        addMesh(g, new T.SphereGeometry(0.10, 8, 8), santaSkin, -0.12, 2.28, 0);
        const sHat = addMesh(g, new T.ConeGeometry(0.24, 0.5, 12), redMat, -0.42, 2.62, 0); sHat.rotation.z = 0.28;
        addMesh(g, new T.TorusGeometry(0.25, 0.075, 8, 14), santaFur, -0.36, 2.4, 0).rotation.x = Math.PI / 2;
        addMesh(g, new T.SphereGeometry(0.085, 8, 8), santaFur, -0.62, 2.84, 0);
        // tay vẫy + găng trắng; ủng đen
        const sArm = addMesh(g, new T.CylinderGeometry(0.11, 0.13, 0.62, 8), redMat, -0.1, 1.74, 0.36); sArm.rotation.z = -0.9; sArm.rotation.x = 0.25;
        addMesh(g, new T.SphereGeometry(0.13, 8, 8), santaFur, 0.17, 1.98, 0.42);
        addMesh(g, new T.BoxGeometry(0.2, 0.34, 0.18), santaDark, -0.26, 1.02, 0.14).rotation.z = 0.3;
        addMesh(g, new T.BoxGeometry(0.2, 0.34, 0.18), santaDark, -0.26, 1.02, -0.14).rotation.z = 0.3;
        // bao quà sau lưng
        addMesh(g, new T.SphereGeometry(0.36, 10, 8), pineGreen, -0.95, 1.42, 0);
        addMesh(g, new T.SphereGeometry(0.24, 10, 8), redMat, -1.05, 1.86, 0.1);
        // đèn lồng vàng trước xe + quầng sáng
        addMesh(g, new T.SphereGeometry(0.13, 10, 8), lanternMat, 0.98, 1.32, 0.45);
        addMesh(g, new T.CylinderGeometry(0.02, 0.02, 0.3, 6), santaGold, 0.98, 1.52, 0.45);
        addWarmHalo(g, 0.98, 1.34, 0.45, 2.1, 0.72, 0xffc972);
        // 2 tuần lộc (thân nâu, sừng vàng, yên vàng, mũi đỏ phát sáng ở con đầu đàn)
        const addReindeer = (lx, lz, lead) => {
          const r = new T.Group();
          r.position.set(lx, 0, lz);
          addMesh(r, new T.BoxGeometry(0.95, 0.5, 0.42), deerBrown, 0, 0.98, 0);
          const nk = addMesh(r, new T.BoxGeometry(0.3, 0.62, 0.3), deerBrown, 0.38, 1.28, 0); nk.rotation.z = -0.42;
          addMesh(r, new T.BoxGeometry(0.42, 0.3, 0.28), deerBrown, 0.58, 1.56, 0);
          addMesh(r, new T.SphereGeometry(0.1, 8, 8), santaFur, -0.5, 1.12, 0);
          [0.32, -0.32].forEach((az, ai) => {
            const h1 = addMesh(r, new T.CylinderGeometry(0.028, 0.035, 0.42, 6), santaGold, 0.54, 1.86, az); h1.rotation.z = 0.35; h1.rotation.x = ai ? 0.35 : -0.35;
            [0.18, 0.3].forEach((bh, bi) => {
              const br = addMesh(r, new T.CylinderGeometry(0.022, 0.028, 0.24, 6), santaGold, 0.46 + bi * 0.08, 1.9 + bi * 0.08, az + (ai ? 0.1 : -0.1) * (bi + 1));
              br.rotation.z = 0.9; br.rotation.x = ai ? 0.7 : -0.7;
            });
          });
          const legs = [];
          [-0.28, 0.26].forEach((lx2, i) => {
            [-0.14, 0.14].forEach((lz2) => {
              const leg = addMesh(r, new T.BoxGeometry(0.09, 0.72, 0.09), santaDark, lx2, 0.52, lz2);
              leg.rotation.z = (i === 0 ? -0.28 : 0.28) + (lz2 > 0 ? -0.05 : 0.06);
              legs.push(leg);
            });
          });
          addMesh(r, new T.BoxGeometry(0.14, 0.12, 0.46), santaGold, 0.2, 1.24, 0);
          addMesh(r, new T.TorusGeometry(0.17, 0.035, 6, 12), santaGold, 0.5, 1.52, 0).rotation.x = Math.PI / 2;
          addMesh(r, new T.SphereGeometry(lead ? 0.12 : 0.07, 10, 8), lanternMat, 0.82, 1.56, 0);
          if (lead) addWarmHalo(r, 0.82, 1.56, 0, 1.4, 0.85, 0xff5a3c);
          g.add(r);
          return { r, legs };
        };
        const _deer1 = addReindeer(2.55, 0.32, false);
        const _deer2 = addReindeer(3.95, -0.26, true);
        // dây cương vàng
        const rein1 = addMesh(g, new T.CylinderGeometry(0.016, 0.016, 1.7, 5), santaGold, 1.74, 1.52, 0.3); rein1.rotation.z = Math.PI / 2 - 0.14;
        const rein2 = addMesh(g, new T.CylinderGeometry(0.016, 0.016, 1.7, 5), santaGold, 1.74, 1.46, -0.25); rein2.rotation.z = Math.PI / 2 + 0.1;

        santaFlyers.push({ g, deers: [_deer1, _deer2], cx: 0, cz: -4, r: 17, h: 10.5, a0: Math.atan2(z, x), speed: 0.11 });
        curWorldGroup().add(g);
        return g;

      }

      function buildArchway(x, z, ry = 0) {
        const g = new T.Group();
        g.position.set(x, 0, z);
        g.rotation.y = ry;

        const span = 4.6;
        [-span * 0.5, span * 0.5].forEach((px) => {
          addMesh(g, new T.CylinderGeometry(0.22, 0.26, 3.6, 12), barkMat, px, 1.8, 0);
          addMesh(g, new T.BoxGeometry(0.58, 0.25, 0.58), M(0x526075), px, 0.125, 0);
        });
        addMesh(g, new T.BoxGeometry(span + 0.8, 0.28, 0.38), barkMat, 0, 3.62, 0);
        addMesh(g, new T.BoxGeometry(span + 0.9, 0.14, 0.44), snowMat, 0, 3.8, 0);

        for (let i = 0; i <= 10; i++) {
          const bx = -span * 0.48 + (i / 10) * span * 0.96;
          const by = 3.45 - Math.sin((i / 10) * Math.PI) * 0.25;
          addMesh(g, new T.SphereGeometry(0.16, 10, 8), pineGreen, bx, by, 0.12);
          if (i % 2 === 0) {
            addMesh(g, new T.SphereGeometry(0.065, 8, 8), fairyBulbMats[(i / 2) % fairyBulbMats.length], bx, by - 0.12, 0.18, false, false);
          }
        }
        addMesh(g, new T.TorusGeometry(0.36, 0.09, 10, 20), pineGreen, 0, 3.62, 0.24);

        curWorldGroup().add(g);
        const c = Math.cos(ry), s = Math.sin(ry);
        [-span * 0.5, span * 0.5].forEach((px) => {
          addCircleCollider(x + px * c, z - px * s, 0.34, true, 3.8);
        });
        return g;
      }

      function buildBench(x, z, ry = 0) {
        const g = new T.Group();
        g.position.set(x, 0, z);
        g.rotation.y = ry;

        addMesh(g, new T.BoxGeometry(1.9, 0.1, 0.56), barkMat, 0, 0.48, 0);
        addMesh(g, new T.BoxGeometry(1.9, 0.42, 0.08), barkMat, 0, 0.82, -0.24);
        addMesh(g, new T.BoxGeometry(1.92, 0.05, 0.11), snowMat, 0, 1.05, -0.24);
        [-0.78, 0.78].forEach((lx) => {
          addMesh(g, new T.BoxGeometry(0.1, 0.46, 0.5), darkIron, lx, 0.23, 0);
        });

        curWorldGroup().add(g);
        addOBBCollider(x, z, 2.02, 0.68, ry, false, 1.1);
        return g;
      }

      function buildGiftKiosk(x, z, ry = 0) {
        const g = new T.Group();
        g.position.set(x, 0, z);
        g.rotation.y = ry;

        const wMat = M(0xffffff, { map: warmWoodTex, roughness: 0.82 });
        addMesh(g, new T.BoxGeometry(3.2, 1.05, 2.2), wMat, 0, 0.525, 0);
        addMesh(g, new T.BoxGeometry(3.36, 0.12, 2.36), snowMat, 0, 1.1, 0);
        [-1.4, 1.4].forEach((px) => {
          [-0.95, 0.95].forEach((pz) => {
            addMesh(g, new T.CylinderGeometry(0.09, 0.09, 1.65, 10), barkMat, px, 1.9, pz);
          });
        });
        const roof = addMesh(g, new T.ConeGeometry(2.65, 1.45, 4), redMat, 0, 3.4, 0);
        roof.rotation.y = Math.PI / 4;
        roof.scale.set(1.05, 1, 0.82);
        const sroof = addMesh(g, new T.ConeGeometry(2.35, 1.15, 4), snowMat, 0, 3.62, 0);
        sroof.rotation.y = Math.PI / 4;
        sroof.scale.set(1.0, 1, 0.78);

        addMesh(g, new T.BoxGeometry(0.55, 0.45, 0.55), M(0x1d4ed8), -0.6, 1.34, 0.3);
        addMesh(g, new T.BoxGeometry(0.45, 0.38, 0.45), M(0x15803d), 0.55, 1.31, 0.25);
        addWarmHalo(g, 0, 2.45, 0.6, 1.8, 0.48);

        curWorldGroup().add(g);
        addOBBCollider(x, z, 3.42, 2.42, ry, true, 4.1);
        return g;
      }

      function buildCampfire(x, z) {
        const g = new T.Group();
        g.position.set(x, 0, z);

        // Ring of stones around fire pit
        const stoneCol = M(0x556275, { roughness: 0.92 });
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * Math.PI * 2;
          const sr = 0.72;
          const st = addMesh(g, new T.DodecahedronGeometry(0.18, 0), stoneCol, Math.cos(a) * sr, 0.1, Math.sin(a) * sr);
          st.scale.set(1.15, 0.7, 1.0);
          st.rotation.y = a;
        }

        // Glowing ember bed + crossed firewood logs
        addMesh(g, new T.CylinderGeometry(0.54, 0.58, 0.08, 16), M(0xff4d12, { emissive: 0xff3b00, emissiveIntensity: 1.5, roughness: 0.5 }), 0, 0.04, 0, false, true);
        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * Math.PI + 0.35;
          const log = addMesh(g, new T.CylinderGeometry(0.08, 0.1, 1.12, 10), barkMat, 0, 0.17, 0);
          log.rotation.z = Math.PI / 2 - 0.18;
          log.rotation.y = a;
        }

        // Multi-layered stylized flames + rising embers
        const outerMat = M(0xff5a14, { emissive: 0xff4500, emissiveIntensity: 2.0, roughness: 0.3, transparent: true, opacity: 0.88 });
        const innerMat = M(0xffd24a, { emissive: 0xffa800, emissiveIntensity: 2.4, roughness: 0.2, transparent: true, opacity: 0.94 });
        const flame1 = addMesh(g, new T.ConeGeometry(0.32, 0.9, 10), outerMat, 0, 0.55, 0, false, false);
        const flame2 = addMesh(g, new T.ConeGeometry(0.22, 0.72, 10), outerMat, 0.14, 0.48, 0.08, false, false);
        const flame3 = addMesh(g, new T.ConeGeometry(0.16, 0.58, 10), innerMat, -0.05, 0.45, -0.04, false, false);

        const sparks = [];
        for (let i = 0; i < 5; i++) {
          const sp = addMesh(g, new T.SphereGeometry(0.032, 6, 6), innerMat, 0, 0.4, 0, false, false);
          sparks.push({ mesh: sp, phase: i / 5, rx: (i % 2 ? 1 : -1) * 0.18, rz: ((i + 1) % 2 ? 1 : -1) * 0.16 });
        }

        const fireLight = new T.PointLight(lin(0xff7b29), 2.1, 16, 1.45);
        fireLight.position.set(0, 0.9, 0);
        g.add(fireLight);
        const halo = addWarmHalo(g, 0, 0.75, 0, 2.3, 0.68, 0xff8c38);

        curWorldGroup().add(g);
        addCircleCollider(x, z, 0.88, false, 1.4);
        campfires.push({ flames: [flame1, flame2, flame3], sparks, light: fireLight, halo, seed: x * 1.3 + z });
        return g;
      }

      function buildSnowGazebo(x, z, ry = 0) {
        const g = new T.Group();
        g.position.set(x, 0, z);
        g.rotation.y = ry;

        const r = 2.1;
        addMesh(g, new T.CylinderGeometry(r, r + 0.15, 0.24, 8), M(0x64748b, { roughness: 0.9 }), 0, 0.12, 0);
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2;
          addMesh(g, new T.CylinderGeometry(0.09, 0.11, 2.5, 10), barkMat, Math.cos(a) * (r - 0.3), 1.45, Math.sin(a) * (r - 0.3));
        }
        addMesh(g, new T.ConeGeometry(r + 0.45, 1.45, 6), redMat, 0, 3.35, 0);
        addMesh(g, new T.ConeGeometry(r + 0.1, 1.15, 6), snowMat, 0, 3.6, 0);
        addMesh(g, new T.SphereGeometry(0.16, 12, 10), goldMat, 0, 4.18, 0);
        addWarmHalo(g, 0, 2.35, 0, 2.2, 0.62, 0xffd278);

        curWorldGroup().add(g);
        // Only outer posts near rim block entry minimally? Keep solid collider so player doesn't clip posts
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2 + ry;
          addCircleCollider(x + Math.cos(a) * (r - 0.3), z - Math.sin(a) * (r - 0.3), 0.24, true, 3.5);
        }
        return g;
      }

      // =========================================================================
      // 8B. NGÔI NHÀ ĐẶC BIỆT CỠ LỚN + ĐƯỜNG DÀI 15S + CỔNG DỊCH CHUYỂN + XE MÁY
      // =========================================================================
      const portalRings = [];
      const portalOrbiters = [];
      const portalSparkles = { points: null, data: [], count: 0 };
      let portalVortexMesh = null;
      let returnPortalVortex = null;
      const world2Spinners = [];

      function buildGrandMansion(x, z) {
        const g = new T.Group();
        g.position.set(x, 0, z);

        const wallCream = M(0xf6ead6, { roughness: 0.72 });
        const oakTrim = M(0x5b351e, { roughness: 0.8 });
        const stoneTerrace = M(0x7c8aa3, { roughness: 0.85 });
        const crimsonRoof = M(0x9b1b26, { roughness: 0.68 });
        const stainedCyan = M(0x93e2ff, { emissive: 0x38bdf8, emissiveIntensity: 1.1, roughness: 0.2 });

        // Nền đá lát rộng + bậc thềm thảm đỏ phía trước (+Z hướng về quảng trường)
        addMesh(g, new T.BoxGeometry(26, 0.06, 15.5), stoneTerrace, 0, 0.03, 1.0);
        addMesh(g, new T.BoxGeometry(6.2, 0.07, 2.2), stoneTerrace, 0, 0.035, 9.2);
        addMesh(g, new T.BoxGeometry(2.8, 0.075, 3.2), redMat, 0, 0.0375, 8.8);

        // Khối đại sảnh 2 tầng cực lớn (15m x 8.8m x 7.0m)
        addMesh(g, new T.BoxGeometry(15.0, 6.8, 8.8), wallCream, 0, 3.74, 0);
        // Khung gỗ & phào vàng trang trí mặt tiền
        addMesh(g, new T.BoxGeometry(15.4, 0.32, 9.2), oakTrim, 0, 3.7, 0);
        addMesh(g, new T.BoxGeometry(15.3, 0.24, 9.1), goldMat, 0, 7.12, 0);

        // Cửa chính hoàng gia + vòng nguyệt quế khổng lồ
        addMesh(g, new T.BoxGeometry(2.6, 3.2, 0.25), oakTrim, 0, 1.94, 4.46);
        addMesh(g, new T.BoxGeometry(2.1, 2.8, 0.32), M(0x422210), 0, 1.84, 4.46);
        addMesh(g, new T.TorusGeometry(0.68, 0.14, 12, 24), pineGreen, 0, 2.55, 4.65);
        addMesh(g, new T.SphereGeometry(0.14, 10, 10), redMat, 0, 1.92, 4.74);

        // Ban công tầng 2 có lan can vàng + cửa sổ hoa hồng phát sáng
        addMesh(g, new T.BoxGeometry(5.6, 0.25, 2.0), stoneTerrace, 0, 3.75, 5.2);
        addMesh(g, new T.BoxGeometry(5.6, 0.65, 0.14), goldMat, 0, 4.2, 6.12);
        addMesh(g, new T.BoxGeometry(0.14, 0.65, 1.9), goldMat, -2.72, 4.2, 5.2);
        addMesh(g, new T.BoxGeometry(0.14, 0.65, 1.9), goldMat, 2.72, 4.2, 5.2);
        // Cửa kính tròn hoa hồng tầng 2
        const roseWin = addMesh(g, new T.CylinderGeometry(1.15, 1.15, 0.2, 24), warmWinMat, 0, 5.45, 4.42, false, false);
        roseWin.rotation.x = Math.PI / 2;
        addMesh(g, new T.TorusGeometry(1.18, 0.1, 10, 24), goldMat, 0, 5.45, 4.5);

        // Cửa sổ lớn tầng 1 & 2 (trái, phải, mặt bên)
        [-4.9, 4.9].forEach((wx) => {
          addMesh(g, new T.BoxGeometry(2.2, 2.0, 0.2), oakTrim, wx, 2.05, 4.45);
          addMesh(g, new T.BoxGeometry(1.85, 1.65, 0.24), warmWinMat, wx, 2.05, 4.46, false, false);
          addMesh(g, new T.BoxGeometry(2.0, 1.7, 0.2), oakTrim, wx, 5.35, 4.45);
          addMesh(g, new T.BoxGeometry(1.65, 1.35, 0.24), stainedCyan, wx, 5.35, 4.46, false, false);
          // Mặt sau
          addMesh(g, new T.BoxGeometry(2.0, 1.8, 0.2), oakTrim, wx, 2.2, -4.45);
          addMesh(g, new T.BoxGeometry(1.65, 1.45, 0.24), warmWinMat, wx, 2.2, -4.46, false, false);
        });

        // Cột kẹo giáng sinh chống hiên trước
        [-2.6, 2.6].forEach((cx) => {
          addMesh(g, new T.CylinderGeometry(0.24, 0.28, 3.6, 14), M(0xffffff, { map: candyTex, roughness: 0.35 }), cx, 2.05, 5.95);
        });

        // Mái chính dốc phủ tuyết dày + 2 ống khói bốc khói
        const mainRoof = addMesh(g, new T.ConeGeometry(1, 3.8, 4), crimsonRoof, 0, 9.0, 0);
        mainRoof.rotation.y = Math.PI / 4;
        mainRoof.scale.set(12.2, 1, 7.6);
        const mainSnow = addMesh(g, new T.ConeGeometry(1, 3.1, 4), snowMat, 0, 9.48, 0);
        mainSnow.rotation.y = Math.PI / 4;
        mainSnow.scale.set(11.3, 1, 6.9);

        [-4.2, 4.2].forEach((chx) => {
          addMesh(g, new T.BoxGeometry(1.05, 2.8, 1.05), stoneTerrace, chx, 9.6, -1.6);
          addMesh(g, new T.BoxGeometry(1.25, 0.22, 1.25), snowMat, chx, 11.05, -1.6);
          const worldSmokeOrigin = new T.Vector3(x + chx, 11.3, z - 1.6);
          for (let i = 0; i < 6; i++) {
            const puff = new T.Sprite(
              new T.SpriteMaterial({ map: smokeTex, color: lin(0xe2eeff), transparent: true, opacity: 0.36, depthWrite: false })
            );
            puff.position.copy(worldSmokeOrigin);
            puff.scale.setScalar(1.05);
            world1Group.add(puff);
            smokePuffs.push({ mesh: puff, origin: worldSmokeOrigin.clone(), phase: i / 6 });
          }
        });

        // Tháp đôi tráng lệ hai bên (trái & phải) cao 11.8m với ngôi sao vàng xoay
        [-7.6, 7.6].forEach((tx, idx) => {
          addMesh(g, new T.CylinderGeometry(1.9, 2.15, 7.6, 12), wallCream, tx, 4.1, 0.5);
          addMesh(g, new T.CylinderGeometry(2.18, 2.18, 0.28, 12), goldMat, tx, 7.9, 0.5);
          addMesh(g, new T.ConeGeometry(2.55, 3.6, 12), crimsonRoof, tx, 9.75, 0.5);
          addMesh(g, new T.ConeGeometry(2.2, 2.7, 12), snowMat, tx, 10.25, 0.5);
          const spireStar = addMesh(g, new T.OctahedronGeometry(0.42, 0), goldMat, tx, 12.0, 0.5, false, false);
          animatedSpinners.push(spireStar);
          addWarmHalo(g, tx, 12.0, 0.5, 2.5, 0.72, 0xffe074);
          // Cửa sổ tháp phát sáng
          addMesh(g, new T.BoxGeometry(0.95, 1.35, 0.2), warmWinMat, tx, 5.2, 2.48, false, false);
          if (idx === 0) {
            addCircleCollider(x + tx, z + 0.5, 2.2, true, 10.5);
          } else {
            addCircleCollider(x + tx, z + 0.5, 2.2, true, 10.5);
          }
        });

        // Mái hiên Nhà Xe (Carport Pavilion) bên cánh phải: nơi đậu chiếc xe máy (10.2, -37.2)
        const carX = 10.2;
        const carZ = 6.8; // world z = -44 + 6.8 = -37.2
        addMesh(g, new T.BoxGeometry(4.4, 0.05, 4.4), stoneTerrace, carX, 0.025, carZ);
        const carRing = addMesh(g, new T.RingGeometry(1.15, 1.4, 28), M(0x8a94a8, { roughness: 0.55, metalness: 0.35 }), carX, 0.056, carZ, false, false);
        carRing.rotation.x = -Math.PI / 2;
        // 3 trụ mái hiên (để hở mặt trước & hướng đông nối ra đường!)
        [[-1.8, -1.8], [1.8, -1.8], [-1.8, 1.8]].forEach(([px, pz]) => {
          addMesh(g, new T.CylinderGeometry(0.14, 0.16, 3.2, 10), oakTrim, carX + px, 1.9, carZ + pz);
          addCircleCollider(x + carX + px, z + carZ + pz, 0.25, false, 3.4);
        });
        const carRoof = addMesh(g, new T.ConeGeometry(3.4, 1.4, 4), crimsonRoof, carX, 4.1, carZ);
        carRoof.rotation.y = Math.PI / 4;
        const carSnow = addMesh(g, new T.ConeGeometry(3.05, 1.05, 4), snowMat, carX, 4.35, carZ);
        carSnow.rotation.y = Math.PI / 4;
        addWarmHalo(g, carX, 3.0, carZ, 2.8, 0.65, 0xffd27a);

        // Ánh sáng ấm rực rỡ mặt tiền lâu đài (chỉ 1 PointLight chính để nhẹ máy)
        const mansionLight = new T.PointLight(lin(0xffc970), 2.4, 28, 1.35);
        mansionLight.position.set(0, 5.2, 7.0);
        g.add(mansionLight);
        addWarmHalo(g, 0, 3.6, 5.2, 3.5, 0.52);

        world1Group.add(g);

        // Colliders kín hoàn toàn cho thân lâu đài & cột hiên
        addOBBCollider(x, z, 15.9, 9.5, 0, true, 9.0);
        addCircleCollider(x - 2.6, z + 5.95, 0.38, false, 3.8);
        addCircleCollider(x + 2.6, z + 5.95, 0.38, false, 3.8);
        return g;
      }

      // =========================================================================
      // 8A. TUYẾN ĐƯỜNG TUYẾT: MẶT ĐƯỜNG, VAI TUYẾT, ĐÈN & BIỂN CHỈ DẪN
      // =========================================================================
      function buildTrailRibbonRange(tFrom, tTo, SEG) {
        const half = TRAIL_HALF_WIDTH;
        const pos = [], uv = [], idx = [], col = [];
        let acc = 0;
        let prev = null;
        const tan = new T.Vector3();
        for (let i = 0; i <= SEG; i++) {
          const t = tFrom + ((tTo - tFrom) * i) / SEG;
          const p = roadCurve.getPointAt(t);
          if (prev) acc += p.distanceTo(prev);
          prev = p;
          tan.copy(roadCurve.getTangentAt(t));
          let rx = -tan.z, rz = tan.x;
          const rl = Math.hypot(rx, rz) || 1;
          rx /= rl; rz /= rl;
          const y = terrainHeightAt(p.x, p.z) + 0.055;
          pos.push(p.x - rx * half, y - 0.03, p.z - rz * half);
          pos.push(p.x, y + 0.015, p.z);
          pos.push(p.x + rx * half, y - 0.03, p.z + rz * half);
          uv.push(0, acc / 6, 0.5, acc / 6, 1, acc / 6);
          col.push(0.86, 0.88, 0.92, 1, 1, 1, 0.86, 0.88, 0.92);
          if (i < SEG) {
            const b = i * 3;
            idx.push(b, b + 1, b + 3, b + 1, b + 4, b + 3, b + 1, b + 2, b + 4, b + 2, b + 5, b + 4);
          }
        }
        const geo = new T.BufferGeometry();
        geo.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
        geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
        geo.setAttribute("color", new T.Float32BufferAttribute(col, 3));
        geo.setIndex(idx);
        geo.computeVertexNormals();
        const mesh = new T.Mesh(geo, trailMat);
        mesh.receiveShadow = true;
        mesh.name = "trailRibbon";
        world1Group.add(mesh);
        return mesh;
      }
      function buildTrailRibbon() {
        const SEG = isWeakDevice ? 620 : 980;
        const gap = 0.004;
        buildTrailRibbonRange(0, TUNNEL.tStart - gap, Math.max(10, Math.round(SEG * (TUNNEL.tStart - gap))));
        // Round 8: hầm kéo tới sát cuối tuyến → không còn đoạn trail ngoài trời sau hầm
        if (TUNNEL.tEnd + gap < 0.985) buildTrailRibbonRange(TUNNEL.tEnd + gap, 1, Math.max(10, Math.round(SEG * (1 - TUNNEL.tEnd - gap))));
      }

      function buildSnowBankRange(tFrom, tTo, side, mat) {
        const len = Math.max(0.01, (tTo - tFrom) * ROUTE_LENGTH);
        const SEG = Math.max(6, Math.ceil(len / 1.5));
        const half = TRAIL_HALF_WIDTH;
        const profile = [
          [half + 0.02, 0.035],
          [half + 0.32, 0.25],
          [half + 0.78, 0.41],
          [half + 1.35, 0.29],
          [half + 2.15, 0.015]
        ];
        const pos = [], uv = [], idx = [];
        let acc = 0;
        const tan = new T.Vector3();
        let prev = null;
        for (let i = 0; i <= SEG; i++) {
          const k = i / SEG;
          const t = tFrom + (tTo - tFrom) * k;
          const p = roadCurve.getPointAt(t);
          if (prev) acc += p.distanceTo(prev);
          prev = p;
          tan.copy(roadCurve.getTangentAt(t));
          let rx = -tan.z, rz = tan.x;
          const rl = Math.hypot(rx, rz) || 1;
          rx = (rx / rl) * side; rz = (rz / rl) * side;
          const wob = 0.82 + 0.22 * Math.sin(t * 64.0 + side * 2.3) + 0.12 * Math.sin(t * 171.0 + 1.7);
          const taper = smooth01(0, 0.012, k) * (1 - smooth01(0.988, 1, k));
          for (let j = 0; j < profile.length; j++) {
            const lat = profile[j][0] + (j > 0 && j < profile.length - 1 ? 0.12 * Math.sin(t * 90 + j) : 0);
            const hy = profile[j][1] * wob * taper;
            pos.push(p.x + rx * lat, p.y + hy + 0.015, p.z + rz * lat);
            uv.push(j / (profile.length - 1), acc / 5);
          }
          if (i < SEG) {
            const cols = profile.length;
            const b = i * cols;
            for (let j = 0; j < cols - 1; j++) {
              const a0 = b + j, a1 = b + j + 1, b0 = b + cols + j, b1 = b + cols + j + 1;
              idx.push(a0, b0, a1, a1, b0, b1);
            }
          }
        }
        const geo = new T.BufferGeometry();
        geo.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
        geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
        geo.setIndex(idx);
        geo.computeVertexNormals();
        const mesh = new T.Mesh(geo, mat);
        mesh.receiveShadow = true;
        mesh.castShadow = false;
        world1Group.add(mesh);
        return mesh;
      }

      function buildSnowBanks() {
        const mat = snowBankMat;
        const tA = TUNNEL.tStart - 0.022;
        const tB = TUNNEL.tEnd + 0.022;
        // Vai tuyết dừng trước sân cổng (r > 23 m) để không chôn nền/vòng phát sáng.
        let tEndBanks = 0.96;
        for (let i = routeSamples.length - 1; i >= 0; i--) {
          const smp = routeSamples[i];
          if (Math.hypot(smp.x - PORTAL_POS.x, smp.z - PORTAL_POS.z) > 23) { tEndBanks = smp.t; break; }
        }
        [1, -1].forEach((side) => {
          buildSnowBankRange(0.012, Math.max(0.02, tA), side, mat);
          if (tB < 0.94) buildSnowBankRange(Math.min(0.99, tB), Math.min(0.99, tEndBanks), side, mat);
        });
      }

      // Đèn dọc lối đi (ấm, nhỏ, có halo; không gắn PointLight để giữ chi phí shader thấp)
      function buildTrailLantern(x, y, z, scale, withLight) {
        const g = new T.Group();
        g.position.set(x, y, z);
        addMesh(g, new T.CylinderGeometry(0.055, 0.085, 2.55 * scale, 8), darkIron, 0, 1.27 * scale, 0);
        addMesh(g, new T.CylinderGeometry(0.2, 0.13, 0.34 * scale, 6), warmWinMat, 0, 2.68 * scale, 0, false, false);
        addMesh(g, new T.ConeGeometry(0.27 * scale, 0.2 * scale, 6), darkIron, 0, 2.94 * scale, 0);
        addMesh(g, new T.ConeGeometry(0.2 * scale, 0.12 * scale, 6), snowMat, 0, 2.99 * scale, 0, false, false);
        const halo = addWarmHalo(g, 0, 2.68 * scale, 0, 2.1 * scale, 0.7, 0xffc972);
        lanternHalos.push(halo);
        if (withLight) {
          const l = new T.PointLight(lin(0xffbe6a), 1.35, 13, 1.6);
          l.position.set(0, 2.6 * scale, 0);
          g.add(l);
        }
        world1Group.add(g);
        return g;
      }

      function buildTrailLanterns() {
        const tan = new T.Vector3();
        let side = 1;
        const step = 0.036;
        let idx = 0;
        for (let t = 0.04; t < 0.985; t += step, idx++) {
          if (isTunnelT(t)) { side = -side; continue; }
          const p = roadCurve.getPointAt(t);
          tan.copy(roadCurve.getTangentAt(t));
          let rx = -tan.z, rz = tan.x;
          const rl = Math.hypot(rx, rz) || 1;
          rx /= rl; rz /= rl;
          const lat = TRAIL_HALF_WIDTH + 2.45;
          const lx = p.x + rx * side * lat;
          const lz = p.z + rz * side * lat;
          const ly = terrainHeightAt(lx, lz);
          const useLight = idx % 4 === 1 && !isWeakDevice;
          buildTrailLantern(lx, ly, lz, 0.92 + 0.08 * Math.sin(t * 43.0), useLight);
          side = -side;
        }
      }

      function buildRouteWorld() {
        buildTrailRibbon();
        buildSnowBanks();
      }

      function buildTeleportPortal(x, z) {
        const g = new T.Group();
        g.position.set(x, 0, z);

        // --- Nền đá & vòng tuyết quanh sân cổng ---
        const pad = new T.Mesh(new T.CircleGeometry(15.2, 64), stoneMat);
        pad.rotation.x = -Math.PI / 2;
        pad.position.y = 0.02;
        pad.receiveShadow = true;
        g.add(pad);
        const snowRim = new T.Mesh(new T.RingGeometry(14.55, 16.0, 64), snowMat);
        snowRim.rotation.x = -Math.PI / 2;
        snowRim.position.y = 0.035;
        snowRim.receiveShadow = true;
        g.add(snowRim);

        // Vòng phát sáng khảm trên mặt sân
        const glowRingMat = M(0x67e8f9, { emissive: 0x06b6d4, emissiveIntensity: 1.25, roughness: 0.25, metalness: 0.35 });
        const goldRingMat = M(0xffd88a, { emissive: 0xc98a2a, emissiveIntensity: 0.9, roughness: 0.3, metalness: 0.6 });
        [
          [14.25, 14.62, glowRingMat, 0.04],
          [7.7, 7.95, goldRingMat, 0.045],
          [5.75, 5.95, glowRingMat, 0.05]
        ].forEach(([ri, ro, mat, y]) => {
          const ring = new T.Mesh(new T.RingGeometry(ri, ro, 64), mat);
          ring.rotation.x = -Math.PI / 2;
          ring.position.y = y;
          g.add(ring);
        });

        // Vòng cổ ngữ xoay chậm quanh bệ
        const runeRing = new T.Group();
        runeRing.position.y = 0.07;
        const runeMat = M(0x9fdcff, { emissive: 0x38bdf8, emissiveIntensity: 1.7, roughness: 0.2, metalness: 0.4 });
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * Math.PI * 2;
          const tile = addMesh(runeRing, new T.BoxGeometry(0.14, 0.03, 0.52), runeMat, Math.cos(a) * 9.4, 0, Math.sin(a) * 9.4, false, false);
          tile.rotation.y = -a;
        }
        g.add(runeRing);
        portalOrbiters.push({ obj: runeRing, speed: 0.12 });

        // Bệ đá trung tâm (thấp, có bậc) — người chơi đứng được lên
        addMesh(g, new T.CylinderGeometry(5.9, 6.35, 0.16, 40), M(0x33445f, { roughness: 0.62, metalness: 0.18 }), 0, 0.08, 0);
        addMesh(g, new T.CylinderGeometry(4.7, 5.1, 0.14, 40), M(0x1f2c44, { roughness: 0.5, metalness: 0.3 }), 0, 0.2, 0);

        // Cột đá đỡ cổng hai bên
        const pillarMat = M(0x3d4c66, { roughness: 0.72, metalness: 0.16 });
        [-1, 1].forEach((s) => {
          addMesh(g, new T.CylinderGeometry(0.34, 0.52, 4.8, 10), pillarMat, s * 5.25, 2.5, 0);
          addMesh(g, new T.BoxGeometry(1.1, 0.28, 0.95), goldMat, s * 5.25, 4.95, 0);
          addMesh(g, new T.ConeGeometry(0.5, 0.7, 8), snowMat, s * 5.25, 5.4, 0);
          addCircleCollider(x + s * 5.25, z, 0.62, true, 5.4);
        });

        const portalFrame = new T.Group();
        portalFrame.position.set(0, 4.9, 0);
        g.add(portalFrame);

        const outerMat = M(0x38bdf8, { emissive: 0x0ea5e9, emissiveIntensity: 1.55, metalness: 0.7, roughness: 0.22 });
        const innerMat = M(0xc084fc, { emissive: 0xa855f7, emissiveIntensity: 1.8, metalness: 0.6, roughness: 0.18 });
        const coreMat = M(0xfff3d0, { emissive: 0xffd98a, emissiveIntensity: 2.2, metalness: 0.3, roughness: 0.2 });

        const ring1 = addMesh(portalFrame, new T.TorusGeometry(4.42, 0.27, 18, 64), outerMat, 0, 0, 0, false, false);
        const ring2 = addMesh(portalFrame, new T.TorusGeometry(3.98, 0.14, 14, 56), innerMat, 0, 0, 0, false, false);
        const ring3 = addMesh(portalFrame, new T.TorusGeometry(4.88, 0.085, 10, 56), goldMat, 0, 0, 0, false, false);
        const ring4 = addMesh(portalFrame, new T.TorusGeometry(5.35, 0.06, 8, 56), outerMat, 0, 0, 0, false, false);
        const ring5 = addMesh(portalFrame, new T.TorusGeometry(3.55, 0.055, 8, 48), coreMat, 0, 0, 0, false, false);
        portalRings.push(ring1, ring2, ring3, ring4, ring5);

        // Màng năng lượng xoáy không gian
        const vortexMat = new T.ShaderMaterial({
          transparent: true,
          side: T.DoubleSide,
          depthWrite: false,
          blending: T.AdditiveBlending,
          uniforms: { uTime: skyUniforms.uTime },
          vertexShader: `
            varying vec2 vUv;
            void main() {
              vUv = uv;
              gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }
          `,
          fragmentShader: `
            uniform float uTime;
            varying vec2 vUv;
            void main() {
              vec2 p = (vUv - 0.5) * 2.0;
              float r = length(p);
              if (r > 1.0) discard;
              float a = atan(p.y, p.x);
              float sw1 = sin(a * 3.0 + r * 11.0 - uTime * 3.1);
              float sw2 = sin(a * 7.0 - r * 19.0 + uTime * 2.2);
              float sw3 = sin(a * 13.0 + r * 31.0 - uTime * 5.4);
              vec3 cDeep = vec3(0.015, 0.06, 0.30);
              vec3 cCyan = vec3(0.10, 0.72, 1.00);
              vec3 cViolet = vec3(0.62, 0.30, 1.00);
              vec3 cGold = vec3(1.00, 0.84, 0.50);
              vec3 col = mix(cDeep, cCyan, smoothstep(0.15, 0.95, 1.0 - r));
              col = mix(col, cViolet, smoothstep(-0.2, 0.9, sw1) * 0.72);
              col += cCyan * (0.35 + 0.25 * sw2) * (1.0 - r * 0.7);
              float core = pow(max(0.0, 1.0 - r * 1.15), 3.2);
              col += cGold * core * 1.5;
              float rim = smoothstep(0.78, 0.96, r) * smoothstep(1.0, 0.94, r);
              col += cCyan * rim * 2.0;
              col *= 0.8 + 0.2 * sw3;
              float alpha = smoothstep(1.0, 0.84, r) * (0.62 + 0.3 * (sw2 * 0.5 + 0.5));
              gl_FragColor = vec4(col, alpha);
            }
          `
        });
        portalVortexMesh = new T.Mesh(new T.CircleGeometry(3.6, 56), vortexMat);
        portalFrame.add(portalVortexMesh);

        // Màng tối phía sau tạo chiều sâu
        const vortexBack = new T.Mesh(
          new T.CircleGeometry(4.2, 40),
          new T.MeshBasicMaterial({ color: lin(0x050a20), transparent: true, opacity: 0.55, depthWrite: false, side: T.DoubleSide })
        );
        vortexBack.position.z = -0.35;
        portalFrame.add(vortexBack);

        // Cột sáng dịu để cổng là mốc nhìn thấy từ xa
        const beamMat = new T.ShaderMaterial({
          transparent: true,
          depthWrite: false,
          side: T.DoubleSide,
          blending: T.AdditiveBlending,
          fog: false,
          uniforms: { uTime: skyUniforms.uTime },
          vertexShader: `
            varying vec2 vUv;
            void main() {
              vUv = uv;
              gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }
          `,
          fragmentShader: `
            uniform float uTime;
            varying vec2 vUv;
            void main() {
              float fade = pow(1.0 - vUv.y, 2.2);
              float shimmer = 0.78 + 0.22 * sin(vUv.y * 26.0 - uTime * 1.6 + vUv.x * 18.85);
              vec3 col = mix(vec3(0.25, 0.62, 1.0), vec3(0.72, 0.42, 1.0), vUv.y);
              gl_FragColor = vec4(col, fade * shimmer * 0.16);
            }
          `
        });
        const beam = new T.Mesh(new T.CylinderGeometry(2.2, 5.6, 36, 28, 1, true), beamMat);
        beam.position.set(0, 19.5, 0);
        beam.renderOrder = 2;
        g.add(beam);

        // Bụi tinh thể xoáy quanh cổng
        const SPARK_COUNT = 110;
        const sparkGeo = new T.BufferGeometry();
        const sparkPos = new Float32Array(SPARK_COUNT * 3);
        const sparkData = [];
        for (let i = 0; i < SPARK_COUNT; i++) {
          sparkData.push({
            a: rand() * Math.PI * 2,
            r: 2.6 + rand() * 6.0,
            h: 0.3 + rand() * 9.5,
            sp: (0.25 + rand() * 0.7) * (rand() > 0.5 ? 1 : -1),
            bob: rand() * Math.PI * 2
          });
        }
        sparkGeo.setAttribute("position", new T.BufferAttribute(sparkPos, 3));
        const sparkPoints = new T.Points(
          sparkGeo,
          new T.PointsMaterial({
            map: glowTex,
            color: lin(0x9fe4ff),
            size: 0.42,
            transparent: true,
            opacity: 0.85,
            blending: T.AdditiveBlending,
            depthWrite: false,
            sizeAttenuation: true,
            fog: false
          })
        );
        sparkPoints.frustumCulled = false;
        g.add(sparkPoints);
        portalSparkles.points = sparkPoints;
        portalSparkles.data = sparkData;
        portalSparkles.count = SPARK_COUNT;

        // Cột đá cổ ngữ xung quanh sân cổng (chừa lối mở phía đường đi +Z)
        const crystalMat = M(0x67e8f9, { emissive: 0x06b6d4, emissiveIntensity: 1.6, roughness: 0.2 });
        for (let i = 0; i < 8; i++) {
          const ang = (i / 8) * Math.PI * 2 + Math.PI / 8;
          if (Math.abs(Math.cos(ang)) < 0.28 && Math.sin(ang) > 0) continue;
          const ox = Math.cos(ang) * 11.8;
          const oz = Math.sin(ang) * 11.8;
          addMesh(g, new T.CylinderGeometry(0.38, 0.56, 3.8, 8), M(0x3c4a63, { roughness: 0.75 }), ox, 1.9, oz);
          const gem = addMesh(g, new T.OctahedronGeometry(0.46, 0), crystalMat, ox, 4.35, oz, false, false);
          animatedSpinners.push(gem);
          addMesh(g, new T.ConeGeometry(0.55, 0.5, 8), snowMat, ox, 4.0, oz);
          addCircleCollider(x + ox, z + oz, 0.7, true, 4.6);
        }

        const pLight = new T.PointLight(lin(0x5fd4ff), 3.2, 44, 1.25);
        pLight.position.set(0, 5.2, 3.0);
        g.add(pLight);
        const pLightWarm = new T.PointLight(lin(0xffd98a), 1.6, 22, 1.4);
        pLightWarm.position.set(0, 3.2, 5.0);
        g.add(pLightWarm);
        addWarmHalo(g, 0, 4.9, 0.2, 12.5, 0.5, 0x38bdf8);
        addWarmHalo(g, 0, 4.9, 0.3, 4.6, 0.75, 0xffe2a0);

        world1Group.add(g);
        return g;
      }
      // Xe máy 3D thể thao Giáng Sinh (có chỗ ngồi trước lái & ngồi sau)
      const bikeGroup = new T.Group();
      const bikeWheels = [];
      let bikeHeadlightHalo = null;
      function buildMotorbike() {
        const chromeMat = M(0xe2e8f0, { metalness: 0.85, roughness: 0.2 });
        const tireMat = M(0x181c24, { roughness: 0.88 });
        const seatMat = M(0x27272a, { roughness: 0.82 });
        const bikeRed = M(0xdc2626, { roughness: 0.35, metalness: 0.25 });

        // Bánh trước (z = +0.74) & Bánh sau (z = -0.74)
        [0.74, -0.74].forEach((wz) => {
          const wPivot = new T.Group();
          wPivot.position.set(0, 0.34, wz);
          const tire = new T.Mesh(new T.TorusGeometry(0.27, 0.085, 12, 24), tireMat);
          tire.rotation.y = Math.PI / 2;
          tire.castShadow = true;
          wPivot.add(tire);
          const rim = new T.Mesh(new T.CylinderGeometry(0.18, 0.18, 0.09, 14), goldMat);
          rim.rotation.z = Math.PI / 2;
          wPivot.add(rim);
          bikeGroup.add(wPivot);
          bikeWheels.push(wPivot);
        });

        // Khung xe, động cơ & ống xả
        addMesh(bikeGroup, new T.BoxGeometry(0.32, 0.36, 0.92), darkIron, 0, 0.45, -0.02);
        addMesh(bikeGroup, new T.CylinderGeometry(0.055, 0.065, 1.05, 10), chromeMat, 0.2, 0.32, -0.35).rotation.x = Math.PI / 2;
        addMesh(bikeGroup, new T.CylinderGeometry(0.055, 0.065, 1.05, 10), chromeMat, -0.2, 0.32, -0.35).rotation.x = Math.PI / 2;

        // Bình xăng đỏ viền vàng + chắn bùn
        const tank = addMesh(bikeGroup, new T.BoxGeometry(0.36, 0.26, 0.56), bikeRed, 0, 0.78, 0.28);
        tank.rotation.x = -0.15;
        addMesh(bikeGroup, new T.BoxGeometry(0.38, 0.05, 0.48), goldMat, 0, 0.88, 0.28);
        addMesh(bikeGroup, new T.BoxGeometry(0.24, 0.08, 0.52), bikeRed, 0, 0.66, -0.74).rotation.x = -0.25;

        // Yên xe 2 tầng: Ngồi trước (+0.12) & Ngồi sau (-0.42)
        addMesh(bikeGroup, new T.BoxGeometry(0.34, 0.14, 0.52), seatMat, 0, 0.72, 0.05);
        addMesh(bikeGroup, new T.BoxGeometry(0.32, 0.15, 0.48), seatMat, 0, 0.8, -0.44);
        addMesh(bikeGroup, new T.BoxGeometry(0.28, 0.18, 0.14), seatMat, 0, 0.92, -0.68);

        // Phuộc trước, tay lái & đèn pha
        [-0.13, 0.13].forEach((fx) => {
          const fork = addMesh(bikeGroup, new T.CylinderGeometry(0.032, 0.032, 0.78, 10), chromeMat, fx, 0.66, 0.58);
          fork.rotation.x = 0.36;
        });
        addMesh(bikeGroup, new T.CylinderGeometry(0.025, 0.025, 0.68, 10), chromeMat, 0, 0.98, 0.42).rotation.z = Math.PI / 2;
        [-0.31, 0.31].forEach((gx) => {
          addMesh(bikeGroup, new T.CylinderGeometry(0.036, 0.036, 0.14, 10), seatMat, gx, 0.98, 0.42).rotation.z = Math.PI / 2;
        });
        addMesh(bikeGroup, new T.SphereGeometry(0.12, 14, 12), warmWinMat, 0, 0.86, 0.62, false, false);
        addMesh(bikeGroup, new T.BoxGeometry(0.18, 0.08, 0.08), M(0xff2a2a, { emissive: 0xff1e1e, emissiveIntensity: 1.5 }), 0, 0.76, -0.98, false, false);

        bikeHeadlightHalo = addWarmHalo(bikeGroup, 0, 0.86, 0.75, 1.6, 0.65, 0xfff0b5);

        const startPt = roadCurve.getPoint(0);
        const startTan = roadCurve.getTangent(0);
        startPt.y = terrainHeightAt(startPt.x, startPt.z) + 0.05;
        bikeGroup.rotation.order = "YXZ";
        bikeGroup.position.copy(startPt);
        bikeGroup.rotation.y = Math.atan2(startTan.x, startTan.z);
        bikeGroup.rotation.x = -Math.atan2(startTan.y, Math.hypot(startTan.x, startTan.z) || 1) * 0.85;
        world1Group.add(bikeGroup);
      }

      // Không Gian Mới (World 2): Đảo Thiên Hà Pha Lê sau khi đi qua Thiên hà tình yêu
      function buildWorld2Space() {
        buildWorld = 2;
        const crystalFloorMat = M(0x2a1e5c, { roughness: 0.42, metalness: 0.35, map: stoneTex });
        const island = new T.Mesh(new T.CircleGeometry(34, 64), crystalFloorMat);
        island.rotation.x = -Math.PI / 2;
        island.receiveShadow = true;
        world2Group.add(island);

        const starPlaza = new T.Mesh(
          new T.CircleGeometry(10.5, 48),
          M(0x3b2d7a, { roughness: 0.35, metalness: 0.4, map: stoneTex })
        );
        starPlaza.rotation.x = -Math.PI / 2;
        starPlaza.position.y = 0.015;
        starPlaza.receiveShadow = true;
        world2Group.add(starPlaza);

        const rimGlow = new T.Mesh(
          new T.RingGeometry(33.4, 34.4, 64),
          M(0x67e8f9, { emissive: 0x22d3ee, emissiveIntensity: 1.4 })
        );
        rimGlow.rotation.x = -Math.PI / 2;
        rimGlow.position.y = 0.03;
        world2Group.add(rimGlow);

        // Cây Thông Pha Lê khổng lồ ở trung tâm Không Gian Mới
        const cTree = new T.Group();
        cTree.position.set(0, 0, 2);
        const cMat1 = M(0x38bdf8, { emissive: 0x0284c7, emissiveIntensity: 0.85, roughness: 0.18, metalness: 0.3, transparent: true, opacity: 0.88 });
        const cMat2 = M(0xc084fc, { emissive: 0x9333ea, emissiveIntensity: 0.85, roughness: 0.18, metalness: 0.3, transparent: true, opacity: 0.88 });
        addMesh(cTree, new T.CylinderGeometry(0.45, 0.65, 1.6, 12), goldMat, 0, 0.8, 0);
        for (let i = 0; i < 5; i++) {
          const r = 2.6 - i * 0.42;
          const h = 2.1 - i * 0.2;
          addMesh(cTree, new T.ConeGeometry(r, h, 8), i % 2 === 0 ? cMat1 : cMat2, 0, 1.8 + i * 1.25 + h * 0.5, 0);
        }
        const orbitRing = addMesh(cTree, new T.TorusGeometry(3.4, 0.08, 10, 48), goldMat, 0, 4.4, 0, false, false);
        orbitRing.rotation.x = 0.45;
        world2Spinners.push(orbitRing);
        const topStar = addMesh(cTree, new T.OctahedronGeometry(0.65, 0), goldMat, 0, 8.9, 0, false, false);
        world2Spinners.push(topStar);
        addWarmHalo(cTree, 0, 8.9, 0, 4.0, 0.8, 0xfef08a);
        const cLight = new T.PointLight(lin(0x67e8f9), 2.4, 34, 1.3);
        cLight.position.set(0, 5.2, 0);
        cTree.add(cLight);
        world2Group.add(cTree);
        addCircleCollider(0, 2, 2.1, true, 8.5);

        // Các trụ pha lê phát sáng & khối tinh thể bay lơ lửng xung quanh đảo
        const crystalCyan = M(0x22d3ee, { emissive: 0x06b6d4, emissiveIntensity: 1.2, roughness: 0.2 });
        const crystalPink = M(0xf472b6, { emissive: 0xdb2777, emissiveIntensity: 1.2, roughness: 0.2 });
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2;
          const r = 18.5;
          const px = Math.cos(a) * r;
          const pz = Math.sin(a) * r;
          if (Math.abs(px) < 4 && pz > 14) continue; // Chừa lối cho cổng trở về
          const p = new T.Group();
          p.position.set(px, 0, pz);
          addMesh(p, new T.CylinderGeometry(0.55, 0.72, 2.4, 6), M(0x334155), 0, 1.2, 0);
          const shard = addMesh(p, new T.OctahedronGeometry(0.85, 0), i % 2 === 0 ? crystalCyan : crystalPink, 0, 3.4, 0, false, false);
          shard.scale.set(0.8, 1.5, 0.8);
          world2Spinners.push(shard);
          world2Group.add(p);
          addCircleCollider(px, pz, 0.9, true, 4.2);
        }

        // Các đảo pha lê nhỏ bay ngoài không gian để tạo chiều sâu vũ trụ
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2 + 0.2;
          const d = 48 + (i % 3) * 14;
          const fy = 4 + (i % 4) * 4.5;
          const fg = new T.Group();
          fg.position.set(Math.cos(a) * d, fy, Math.sin(a) * d);
          addMesh(fg, new T.ConeGeometry(3.2, 4.5, 6), M(0x312e81), 0, -2.25, 0, false, false).rotation.x = Math.PI;
          addMesh(fg, new T.CylinderGeometry(3.2, 3.2, 0.35, 6), crystalCyan, 0, 0.15, 0, false, false);
          const gem = addMesh(fg, new T.OctahedronGeometry(1.1, 0), i % 2 === 0 ? crystalPink : goldMat, 0, 2.2, 0, false, false);
          world2Spinners.push(gem);
          world2Group.add(fg);
        }

        // Hộp quà pha lê & ghế nghỉ trong Không Gian Mới
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2;
          buildGift(Math.cos(a) * 3.8, 2 + Math.sin(a) * 3.8, 0.72, a, true);
        }
        buildBench(-7.5, -5.5, 0.7);
        buildBench(7.5, -5.5, -0.7);

        // Cổng Trở Về (0, 24) để có thể quay lại Làng Noel bất kỳ lúc nào
        const rp = new T.Group();
        rp.position.set(0, 0, 24);
        addMesh(rp, new T.CylinderGeometry(3.6, 4.0, 0.3, 18), M(0x334155), 0, 0.15, 0);
        const rRing = addMesh(rp, new T.TorusGeometry(3.0, 0.22, 12, 36), goldMat, 0, 3.2, 0, false, false);
        world2Spinners.push(rRing);
        returnPortalVortex = new T.Mesh(
          new T.CircleGeometry(2.75, 32),
          M(0xfef08a, { emissive: 0xf59e0b, emissiveIntensity: 1.5, transparent: true, opacity: 0.78 })
        );
        returnPortalVortex.position.set(0, 3.2, 0);
        rp.add(returnPortalVortex);
        addWarmHalo(rp, 0, 3.2, 0, 7.5, 0.55, 0xfbbf24);
        world2Group.add(rp);

        buildWorld = 1;
      }

      // =========================================================================
      // 9. POPULATE THE CHRISTMAS VILLAGE + MANSION + ROAD + PORTAL + WORLD 2
      // =========================================================================
      buildTree(0, -4.5, 1.08, true);
      const heroGifts = [
        [-1.95, -3.5, 0.7, 0.4],
        [2.0, -3.6, 0.66, -0.5],
        [-1.35, -6.1, 0.78, 0.8],
        [1.5, -6.0, 0.6, -0.2],
        [0.1, -2.55, 0.56, 0.25]
      ];
      heroGifts.forEach(([gx, gz, gs, gr]) => buildGift(gx, gz, gs, gr, true));

      // 5 ngôi nhà gỗ Giáng Sinh + 1 Ngôi Nhà Đặc Biệt Cỡ Lớn (Grand Mansion)
      buildCottage(-15.5, -11.5, 0.42, { w: 5.8, d: 4.5, roofColor: 0x8f2222, blue: false });
      buildCottage(15.5, -10.5, -0.45, { w: 5.4, d: 4.2, roofColor: 0x1e523a, blue: true });
      buildCottage(-10.8, -24.5, 0.38, { w: 5.2, d: 4.0, roofColor: 0x7c2d12, blue: true });
      buildCottage(11.8, -23.8, -0.42, { w: 5.6, d: 4.4, roofColor: 0x991b1b, blue: false });
      buildCottage(21.2, 17.5, -2.35, { w: 5.4, d: 4.2, roofColor: 0x1e4d38, blue: false });

      buildGrandMansion(0, -44);
      buildRouteWorld();
      // Round 8: BỎ cổng dịch chuyển (không còn portal ring/vortex/rune/đèn cổng) — hầm dẫn thẳng vào Thiên hà tình yêu.

      // =========================================================================
      // 9B. HERO ENVIRONMENT: HẦM BĂNG, RỪNG THÔNG, DÃY NÚI XA, ĐÈN & ĐÁ
      // =========================================================================
      if (window.EnvAssets) {
        const EA = window.EnvAssets;

        // --- Hầm băng xuyên lòng núi tuyết (theo route chính thức) ---
        const envTunnel = EA.buildSnowTunnel({
          curve: roadCurve,
          tStart: TUNNEL.tStart,
          tEnd: TUNNEL.tEnd,
          halfWidth: Math.max(3.4, TUNNEL.halfWidth),
          height: Math.max(5.2, TUNNEL.height),
          lightIntensity: 0.85
        });
        world1Group.add(envTunnel.group);
        // Round 8: hầm vẽ TRƯỚC (early-z) — camera ở trong hầm thì tường/sàn ghi depth trước,
        // các mảng tuyết/rừng/núi/mesh gộp phía sau bị depth-test loại sớm → giảm mạnh overdraw khi ở trong hầm dài.
        envTunnel.group.renderOrder = -10;
        envTunnel.lights.forEach((L) => {
          const pl = new T.PointLight(L.color, L.intensity, L.distance, L.decay);
          pl.position.set(L.pos[0], L.pos[1], L.pos[2]);
          pl.castShadow = false;
          world1Group.add(pl);
        });

        // --- Môi trường tuyến dài ~1km (env-assets v1.1.0) ---
        // Round 3: lọc cây/đá theo TOÀN BỘ tuyến (switchback/hairpin/vòng cổng) để không còn
        // cây/đá đứng giữa đường ở các đoạn đường sát nhau; bỏ dây đèn/bóng vắt ngang lối đi
        // (chỉ giữ cọc đèn + đèn lồng hai bên).
        const envOpts = {
          curve: roadCurve,
          tunnel: TUNNEL,
          terrainHeightAt: terrainHeightAt,
          portal: { x: PORTAL_POS.x, z: PORTAL_POS.z },
          village: { x: 0, z: 0, r: 52 },
          farPines: isWeakDevice ? 230 : 300,
          nearPines: isWeakDevice ? 20 : 48,
          rockCount: isWeakDevice ? 56 : 90,
          postCount: isWeakDevice ? 68 : 96,
          stringEvery: 1000000,
          bulbsPerString: isWeakDevice ? 7 : 8,
          trailHalfWidth: 2.8,
          hazeColor: 0x242940,
          seed: 20251222
        };
        const envClearance = (x, z) => {
          let best = 1e9;
          for (let ei = 0; ei < routeSamples.length; ei++) {
            const es = routeSamples[ei];
            const dx = x - es.x, dz = z - es.z;
            const d2 = dx * dx + dz * dz;
            if (d2 < best) best = d2;
          }
          return Math.sqrt(best);
        };
        const envPlan = EA.planLongRouteEnv ? EA.planLongRouteEnv(envOpts) : null;
        let envLong;
        if (envPlan && EA.buildInstancedPines && EA.buildTrailDecor && EA.buildRockField && EA.buildMountainRing) {
          // Cây ≥ 8 m, đá ≥ 7 m tính từ tim đường trên MỌI đoạn (hành lang đi + bờ tuyết + tán cây vẫn thoáng)
          envPlan.pines = envPlan.pines.filter((p) => envClearance(p.x, p.z) >= 8.0);
          envPlan.rocks = envPlan.rocks.filter((r) => envClearance(r.x, r.z) >= 7.0);
          const envPines = EA.buildInstancedPines(envPlan.pines, { lod: "near", variants: 2, seed: 1337 });
          const envDecor = EA.buildTrailDecor({
            curve: roadCurve,
            tStart: envPlan.decor.tStart,
            tEnd: envPlan.decor.tEnd,
            trailHalfWidth: envPlan.decor.trailHalfWidth,
            postSpacing: envPlan.decor.postSpacing,
            stringEvery: envPlan.decor.stringEvery,
            bulbsPerString: envPlan.decor.bulbsPerString,
            skip: envPlan.decor.skip,
            groundHeight: (x, z) => terrainHeightAt(x, z),
            seed: 777,
            step: 2.0
          });
          ["DecorWires", "DecorFairyBulbs", "DecorBulbGlow"].forEach((nm) => {
            const o = envDecor.getObjectByName(nm);
            if (o && o.parent) o.parent.remove(o);
          });
          const envRocks = EA.buildRockField(envPlan.rocks, { seed: 99 });
          const envMountains = EA.buildMountainRing({
            center: envPlan.mountain.center,
            radius: envPlan.mountain.radius,
            maxHeight: envPlan.mountain.maxHeight,
            hazeColor: envPlan.mountain.hazeColor,
            baseY: envPlan.mountain.baseY,
            seed: 4242
          });
          if (isWeakDevice) {
            // Bóng cây xa & đá tốn shadow pass → tắt trên máy yếu (giữ bóng cây gần + công trình)
            envPines.traverse((o) => { if (o.isInstancedMesh && o.count > 40) o.castShadow = false; });
            envRocks.traverse((o) => { o.castShadow = false; });
          }
          envLong = new T.Group();
          envLong.name = "LongRouteEnv";
          envLong.add(envPines, envDecor, envRocks, envMountains);
          envLong.userData = { envAsset: "longRouteEnv", plan: envPlan, pines: envPines, decor: envDecor, rocks: envRocks, mountains: envMountains };
        } else {
          envLong = EA.buildLongRouteEnv(envOpts);
          ["DecorWires", "DecorFairyBulbs", "DecorBulbGlow"].forEach((nm) => {
            const o = envLong.getObjectByName(nm);
            if (o && o.parent) o.parent.remove(o);
          });
        }
        world1Group.add(envLong);
      }

      buildMotorbike();
      // Round 8: BỎ Đảo Thiên Hà Pha Lê cũ (world2) — điểm đến là không gian Thiên hà tình yêu (overlay riêng).

      buildGiftKiosk(-14.0, 8.8, 0.58);
      buildSnowGazebo(-20.8, 17.2, 0.3);

      buildFence(-19.2, -6.4, 5.2, 0.42);
      buildFence(-11.2, -9.8, 3.6, 0.42);
      buildFence(19.0, -5.8, 4.8, -0.45);
      buildFence(11.3, -9.2, 3.6, -0.45);
      buildFence(-6.2, 12.2, 4.4, 0.25);
      buildFence(6.2, 12.6, 4.2, -0.22);
      buildFence(-15.4, -20.6, 3.6, 0.38);
      buildFence(16.2, -19.8, 3.6, -0.42);

      buildArchway(0, 16.5, 0);

      // Đội quân người tuyết sinh động quanh quảng trường, nhà gỗ và hồ băng
      buildSnowman(6.6, -2.2, -0.5, 0xc81e2b);
      buildSnowman(-6.8, -1.6, 0.45, 0x1d4ed8);
      buildSnowman(-3.5, 15.8, 0.3, 0x15803d);
      buildSnowman(3.6, 15.6, -0.32, 0xd97706);
      buildSnowman(-12.0, -14.2, 0.55, 0x7e22ce);
      buildSnowman(11.2, 4.2, -0.75, 0x0284c7);
      buildSnowman(-3.6, -34.2, 0.25, 0xc81e2b);
      buildSnowman(17.2, 13.8, -2.1, 0x15803d);

      // Các đống lửa trại rực rỡ + ghế gỗ ngồi quây quần sưởi ấm
      buildCampfire(-10.2, 1.5);
      buildBench(-12.2, 1.5, Math.PI / 2);
      buildCampfire(-3.4, -17.0);
      buildBench(-5.4, -17.0, Math.PI / 2);
      buildCampfire(13.6, 13.5);
      buildCampfire(-16.2, 14.5);

      buildSleigh(12.2, 8.6, -2.95);
      buildBench(-6.4, 3.4, 0.52);
      buildBench(11.0, 2.2, -0.95);

      buildCandyCane(-2.8, 12.5, 0.2, 1.0);
      buildCandyCane(2.8, 12.5, Math.PI - 0.2, 1.0);
      buildCandyCane(-2.9, 19.2, 0.1, 1.05);
      buildCandyCane(2.9, 19.2, Math.PI - 0.1, 1.05);
      buildCandyCane(-7.5, -20.2, 0.4, 1.0);
      buildCandyCane(7.5, -20.0, -0.4, 1.0);

      // Quà Giáng Sinh đặt thêm trước hiên các căn nhà mới
      buildGift(-10.0, -21.2, 0.62, 0.3, true);
      buildGift(10.8, -20.5, 0.65, -0.4, true);
      buildGift(19.0, 15.2, 0.64, 0.7, true);

        const lampCoords = [
        [-4.2, 1.8, true],
        [4.2, 1.8, true],
        [-3.4, 9.2, false],
        [3.4, 9.2, !isWeakDevice],
        [-9.2, -5.8, false],
        [9.2, -5.4, false],
        [11.8, 7.6, !isWeakDevice],
        [-9.4, 5.8, false],
        [-4.8, -18.5, !isWeakDevice],
        [4.8, -18.5, false],
        [-16.5, 11.8, false],
        [15.2, 16.5, !isWeakDevice]
      ];
      lampCoords.forEach(([lx, lz, hasLight]) => buildLamp(lx, lz, hasLight));

      // (Đồi tuyết & cao nguyên tuyết đã được dựng bằng heightfield terrain + shelf dọc tuyến đường.)

      const clearZones = [
        [0, 0, 10.5],
        [0, 15, 7.5],
        [0, -16.5, 6.5],
        [0, -44, 17.5],
        [10.2, -37.2, 8.5],
        [20, -37, 9.0],
        [-15.5, -11.5, 7.5],
        [15.5, -10.5, 7.5],
        [-10.8, -24.5, 7.2],
        [11.8, -23.8, 7.2],
        [21.2, 17.5, 7.2],
        [-20.8, 17.2, 5.5],
        [16.5, 6.2, 7.5],
        [9.6, 10.6, 5.5],
        [-14.0, 8.8, 5.5],
        [-10.2, 1.5, 4.5],
        [13.6, 13.5, 4.5],
        [-16.2, 14.5, 4.5],
        [-26.5, -1.5, 6.2],
        [27.5, -2.0, 6.4],
        [0, 31.5, 7.0]
      ];
      const placedTrees = [];
      for (let attempt = 0; attempt < 900 && placedTrees.length < 52; attempt++) {
        const a = rand() * Math.PI * 2;
        const d = 14 + rand() * 26;
        const tx = Math.cos(a) * d;
        const tz = Math.sin(a) * d;

        if (Math.abs(tx) < 3.5 && tz > -16 && tz < 26) continue;
        if (getGroundHeight(tx, tz) > 0.05) continue;
        let blocked = false;
        for (const [zx, zz, zr] of clearZones) {
          if (Math.hypot(tx - zx, tz - zz) < zr) { blocked = true; break; }
        }
        if (blocked) continue;
        for (const [px, pz] of placedTrees) {
          if (Math.hypot(tx - px, tz - pz) < 3.6) { blocked = true; break; }
        }
        if (blocked) continue;

        placedTrees.push([tx, tz]);
        buildTree(tx, tz, 0.85 + rand() * 0.75, false);
      }

      // =========================================================================
      // 10. SLEEK, NEAT, STYLIZED 3D CHARACTERS (NAM & NỮ)
      // =========================================================================
      function createCharacter(isFemale) {
        const root = new T.Group();

        const skinMat = M(0xffd7ba, { roughness: 0.62 });
        const blushMat = M(0xff7f93, { roughness: 0.75, transparent: true, opacity: 0.48 });
        const eyeMat = M(0x111522, { roughness: 0.15, metalness: 0.12 });
        const specMat = new T.MeshBasicMaterial({ color: 0xffffff });
        const furMat = M(0xfaf7f0, { roughness: 0.92 });
        const coatMat = M(isFemale ? 0xc81d48 : 0x1d4ea6, { roughness: 0.64 });
        const scarfMat = M(isFemale ? 0xf8f0df : 0xc81e2b, { roughness: 0.84 });
        const hatMat = M(isFemale ? 0xc81d48 : 0xc81e2b, { roughness: 0.74 });
        const hairMat = M(isFemale ? 0x261712 : 0x382114, { roughness: 0.68 });
        const pantsMat = M(isFemale ? 0xeef1f7 : 0x1e2940, { roughness: 0.76 });
        const bootMat = M(isFemale ? 0x633720 : 0x452817, { roughness: 0.7 });
        const gloveMat = M(isFemale ? 0xf6ecde : 0x252f42, { roughness: 0.8 });

        const hips = new T.Group();
        hips.position.y = 0.68;
        root.add(hips);

        const torso = new T.Group();
        hips.add(torso);

        if (isFemale) {
          addMesh(torso, new T.CylinderGeometry(0.155, 0.30, 0.60, 24), coatMat, 0, 0.28, 0);
          addMesh(torso, new T.CylinderGeometry(0.165, 0.155, 0.24, 24), coatMat, 0, 0.62, 0);
          addMesh(torso, new T.SphereGeometry(0.165, 20, 14), coatMat, 0, 0.65, 0).scale.set(1.06, 0.55, 0.84);
          const hem = addMesh(torso, new T.TorusGeometry(0.295, 0.04, 10, 26), furMat, 0, -0.02, 0);
          hem.rotation.x = Math.PI / 2;
          addMesh(torso, new T.CylinderGeometry(0.18, 0.185, 0.055, 22), M(0x3a1c24), 0, 0.44, 0);
          addMesh(torso, new T.BoxGeometry(0.075, 0.065, 0.04), goldMat, 0, 0.44, 0.185);
        } else {
          addMesh(torso, new T.CylinderGeometry(0.19, 0.21, 0.64, 24), coatMat, 0, 0.35, 0);
          addMesh(torso, new T.SphereGeometry(0.20, 22, 16), coatMat, 0, 0.63, 0).scale.set(1.08, 0.56, 0.84);
          const hem = addMesh(torso, new T.TorusGeometry(0.205, 0.035, 10, 22), furMat, 0, 0.04, 0);
          hem.rotation.x = Math.PI / 2;
        }

        [0.54, 0.36, 0.20].forEach((by) => {
          addMesh(torso, new T.SphereGeometry(0.022, 10, 8), goldMat, 0, by, isFemale ? 0.185 : 0.205);
        });

        // Cozy knitted scarf around neck + neat draped tail
        const neckScarf = addMesh(torso, new T.TorusGeometry(0.16, 0.056, 12, 22), scarfMat, 0, 0.74, 0);
        neckScarf.rotation.x = Math.PI / 2;
        const scarfTail = new T.Group();
        scarfTail.position.set(0.085, 0.71, 0.155);
        addMesh(scarfTail, new T.BoxGeometry(0.085, 0.32, 0.036), scarfMat, 0, -0.14, 0.02).rotation.x = -0.12;
        torso.add(scarfTail);

        // Head group
        const head = new T.Group();
        head.position.set(0, 0.97, 0);
        torso.add(head);

        const cranium = addMesh(head, new T.SphereGeometry(0.24, 24, 20), skinMat, 0, 0, 0);
        cranium.scale.set(0.98, 1.02, 0.94);

        const leftEye = new T.Group();
        const rightEye = new T.Group();
        [[-0.082, leftEye], [0.082, rightEye]].forEach(([ex, eg]) => {
          eg.position.set(ex, 0.015, 0.202);
          addMesh(eg, new T.SphereGeometry(0.033, 14, 12), eyeMat, 0, 0, 0).scale.set(0.92, 1.15, 0.7);
          addMesh(eg, new T.SphereGeometry(0.011, 8, 8), specMat, 0.01, 0.012, 0.022, false, false);
          head.add(eg);
        });

        [-1, 1].forEach((d) => {
          const b = addMesh(head, new T.SphereGeometry(0.036, 12, 10), blushMat, d * 0.14, -0.045, 0.182, false, false);
          b.scale.set(1.2, 0.72, 0.4);
        });
        addMesh(head, new T.SphereGeometry(0.019, 10, 8), M(0xf0ad8e), 0, -0.02, 0.234, false, false);

        // Neat sculpted hair
        const hairBack = addMesh(head, new T.SphereGeometry(0.252, 22, 18), hairMat, 0, 0.035, -0.026);
        hairBack.scale.set(1.0, 0.96, 1.0);

        if (isFemale) {
          addMesh(head, new T.SphereGeometry(0.236, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.48), hairMat, 0, 0.055, 0.024).rotation.x = 0.24;
          // Sleek side braids/locks framing face cleanly
          [-1, 1].forEach((d) => {
            const lock = addMesh(head, new T.CylinderGeometry(0.048, 0.03, 0.34, 12), hairMat, d * 0.205, -0.14, 0.02);
            lock.rotation.z = d * 0.12;
            addMesh(head, new T.SphereGeometry(0.028, 10, 8), goldMat, d * 0.22, -0.02, 0.095);
          });
          // Smooth tapered back hair (rounded bob/ponytail instead of bulky block!)
          const backBob = addMesh(head, new T.SphereGeometry(0.21, 18, 14), hairMat, 0, -0.11, -0.11);
          backBob.scale.set(0.95, 1.15, 0.72);

          const hatGroup = new T.Group();
          hatGroup.position.set(0, 0.18, -0.02);
          hatGroup.rotation.z = -0.13;
          hatGroup.rotation.x = -0.16;
          const cuff = addMesh(hatGroup, new T.TorusGeometry(0.22, 0.05, 12, 24), furMat, 0, 0, 0);
          cuff.rotation.x = Math.PI / 2;
          addMesh(hatGroup, new T.ConeGeometry(0.215, 0.40, 20), hatMat, 0, 0.19, -0.02);
          addMesh(hatGroup, new T.SphereGeometry(0.07, 14, 12), furMat, 0, 0.40, -0.04);
          head.add(hatGroup);
        } else {
          addMesh(head, new T.SphereGeometry(0.232, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.44), hairMat, 0, 0.06, 0.03).rotation.x = 0.22;
          const beanie = new T.Group();
          beanie.position.set(0, 0.17, -0.024);
          beanie.rotation.x = -0.18;
          const cuff = addMesh(beanie, new T.TorusGeometry(0.224, 0.05, 12, 24), furMat, 0, 0, 0);
          cuff.rotation.x = Math.PI / 2;
          addMesh(beanie, new T.SphereGeometry(0.22, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.56), hatMat, 0, 0.02, 0).scale.set(1, 1.32, 1);
          addMesh(beanie, new T.SphereGeometry(0.072, 14, 12), furMat, 0, 0.33, -0.02);
          head.add(beanie);
        }

        // Seamless shoulder integration & neat arms
        const arms = [];
        const armOffsetX = isFemale ? 0.185 : 0.225;
        [-1, 1].forEach((d) => {
          const armPivot = new T.Group();
          armPivot.position.set(d * armOffsetX, 0.62, 0);
          armPivot.rotation.z = d * 0.16;
          addMesh(armPivot, new T.SphereGeometry(0.06, 12, 10), coatMat, 0, 0, 0);
          addMesh(armPivot, new T.CylinderGeometry(0.058, 0.05, 0.39, 14), coatMat, 0, -0.195, 0);
          const cuff = addMesh(armPivot, new T.TorusGeometry(0.052, 0.022, 10, 16), furMat, 0, -0.39, 0);
          cuff.rotation.x = Math.PI / 2;
          addMesh(armPivot, new T.SphereGeometry(0.052, 12, 10), gloveMat, 0, -0.45, 0);
          torso.add(armPivot);
          arms.push(armPivot);
        });

        const legs = [];
        const legOffsetX = isFemale ? 0.098 : 0.108;
        [-1, 1].forEach((d) => {
          const legPivot = new T.Group();
          legPivot.position.set(d * legOffsetX, 0.68, 0);
          addMesh(legPivot, new T.CylinderGeometry(0.068, 0.056, 0.48, 14), pantsMat, 0, -0.24, 0);
          const bCuff = addMesh(legPivot, new T.TorusGeometry(0.062, 0.024, 10, 16), furMat, 0, -0.46, 0);
          bCuff.rotation.x = Math.PI / 2;
          addMesh(legPivot, new T.CylinderGeometry(0.064, 0.07, 0.16, 14), bootMat, 0, -0.55, 0);
          const foot = addMesh(legPivot, new T.SphereGeometry(0.074, 14, 12), bootMat, 0, -0.62, 0.042);
          foot.scale.set(0.95, 0.68, 1.46);
          root.add(legPivot);
          legs.push(legPivot);
        });

        root.userData = {
          hips,
          torso,
          head,
          scarfTail,
          arms,
          legs,
          leftEye,
          rightEye,
          rot: 0,
          phase: 0,
          moveBlend: 0,
          blinkTimer: 2 + rand() * 3
        };
        return root;
      }

      const charNam = createCharacter(false);
      const charNu = createCharacter(true);
      charNam.position.set(-1.35, 0, 4.7);
      charNu.position.set(1.35, 0, 4.7);
      scene.add(charNam, charNu);

      function createSelectRing(color) {
        const ring = new T.Mesh(
          new T.RingGeometry(0.45, 0.62, 36),
          new T.MeshBasicMaterial({ color: lin(color), transparent: true, opacity: 0.0, side: T.DoubleSide })
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.028;
        scene.add(ring);
        return ring;
      }
      const ringNam = createSelectRing(0x60a5fa);
      ringNam.position.x = charNam.position.x;
      ringNam.position.z = charNam.position.z;
      const ringNu = createSelectRing(0xf472b6);
      ringNu.position.x = charNu.position.x;
      ringNu.position.z = charNu.position.z;

      // =========================================================================
      // 11. SNOWFALL & FOOTSTEP SNOW PUFFS
      // =========================================================================
// Replace: `const SNOW_COUNT = isWeakDevice ? 950 : 1800;` ... `scene.add(snowSystem);`
// (original lines ~2689-2712).  Do NOT paste the old per-frame CPU loop.
// 3 GPU-wrapped layers: near flakes (normal blend) + far additive dust +
// close-range diamond-dust glints.  ~1940 desktop / ~770 mobile points,
// 3 draw calls, ZERO per-particle CPU work (the old loop did 1800 iterations
// + a 21 KB attribute upload every frame).
//   - world-space: flakes do not follow the camera except by mod() wrap
//   - anchored to the player's ground height: origin.y = groundY + 0.15
//   - depth-tested: flakes below hills are hidden by the terrain
//   - edge fade at the wrap cube boundary hides the wrap pop
//   - optional setStrength(0..1): fade to ~0.12 inside the snow tunnel
// ============================================================================
      const atmoSnow = (() => {
        // own PRNG: does not touch the shared `rand()` stream
        let s = 0x5eed1e;
        const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
        const VERT = `
          uniform float uTime;
          uniform vec3 uCenter;    // player ground point (x, groundY, z)
          uniform vec3 uVolume;    // x, y, z extents (m)
          uniform vec3 uWind;      // horizontal wind m/s (x, z)
          uniform float uScale;    // drawingBufferHeight / (2*tan(fov/2))
          uniform float uNearFade;
          uniform float uFarFade;
          uniform float uStrength;
          uniform float uTwinkle;
          uniform float uMinPx;
          uniform float uMaxPx;
          attribute float aSeed;
          attribute float aSize;
          attribute float aSpeed;
          attribute float aAlpha;
          attribute float aSway;
          varying float vAlpha;
          varying float vTwinkle;
          void main() {
            vec3 vol = uVolume;
            // position attribute = normalized base in [0,1]^3
            vec3 base = position * vol;
            vec3 origin = vec3(uCenter.x - vol.x * 0.5, uCenter.y + 0.15, uCenter.z - vol.z * 0.5);
            float phase = aSeed * 6.2831853;
            vec3 sway = vec3(
              sin(uTime * 0.7 + phase) + 0.35 * sin(uTime * 1.6 + phase * 1.7),
              0.0,
              cos(uTime * 0.6 + phase) + 0.35 * cos(uTime * 1.3 + phase * 1.3)
            ) * aSway;
            vec3 disp = vec3(uWind.x, -aSpeed, uWind.z) * uTime + sway;
            vec3 pos = mod(base + disp - origin, vol) + origin;
            vec4 mv = viewMatrix * vec4(pos, 1.0);
            float dist = max(-mv.z, 0.05);
            gl_Position = projectionMatrix * mv;
            gl_PointSize = clamp(aSize * uScale / dist, uMinPx, uMaxPx);
            // near fade: avoid giant blobs right on the lens; far fade + wrap-cube edge fade
            float nearF = smoothstep(uNearFade, uNearFade * 2.6, dist);
            float farF = 1.0 - smoothstep(uFarFade * 0.78, uFarFade, dist);
            vec2 dxz = abs(pos.xz - uCenter.xz) / (vol.xz * 0.5);
            float edgeF = 1.0 - smoothstep(0.80, 1.0, max(dxz.x, dxz.y));
            vAlpha = aAlpha * nearF * farF * edgeF * uStrength;
            vTwinkle = 1.0 - uTwinkle * (0.5 + 0.5 * sin(uTime * (2.0 + aSeed * 3.0) + aSeed * 40.0));
          }
        `;
        const FRAG = `
          uniform vec3 uColor;
          uniform float uSoft;
          uniform float uCore;
          varying float vAlpha;
          varying float vTwinkle;
          void main() {
            vec2 pc = gl_PointCoord - 0.5;
            float d = length(pc) * 2.0;
            if (d > 1.0) discard;
            float soft = pow(1.0 - d, 2.0);
            float core = pow(max(0.0, 1.0 - d * 2.4), 3.0);
            float a = (soft * uSoft + core * uCore) * vAlpha * vTwinkle;
            if (a < 0.002) discard;
            gl_FragColor = vec4(uColor * (0.86 + 0.34 * core), a);
          }
        `;
        const group = new T.Group();
        group.name = "atmoSnow";
        const layers = [];
        function addLayer(cfg) {
          const n = cfg.count;
          const base = new Float32Array(n * 3);
          const aSeed = new Float32Array(n);
          const aSize = new Float32Array(n);
          const aSpeed = new Float32Array(n);
          const aAlpha = new Float32Array(n);
          const aSway = new Float32Array(n);
          for (let i = 0; i < n; i++) {
            base[i * 3] = rnd(); base[i * 3 + 1] = rnd(); base[i * 3 + 2] = rnd();
            aSeed[i] = rnd();
            aSize[i] = cfg.sizeMin + (cfg.sizeMax - cfg.sizeMin) * Math.pow(rnd(), 1.8);
            aSpeed[i] = cfg.speedMin + (cfg.speedMax - cfg.speedMin) * rnd();
            aAlpha[i] = cfg.opacity * (0.55 + 0.45 * rnd());
            aSway[i] = cfg.sway * (0.5 + 0.5 * rnd());
          }
          const geo = new T.BufferGeometry();
          geo.setAttribute("position", new T.BufferAttribute(base, 3));
          geo.setAttribute("aSeed", new T.BufferAttribute(aSeed, 1));
          geo.setAttribute("aSize", new T.BufferAttribute(aSize, 1));
          geo.setAttribute("aSpeed", new T.BufferAttribute(aSpeed, 1));
          geo.setAttribute("aAlpha", new T.BufferAttribute(aAlpha, 1));
          geo.setAttribute("aSway", new T.BufferAttribute(aSway, 1));
          const uniforms = {
            uTime: skyUniforms.uTime, // one clock with the sky
            uCenter: { value: new T.Vector3() },
            uVolume: { value: new T.Vector3(cfg.volume[0], cfg.volume[1], cfg.volume[2]) },
            uWind: { value: new T.Vector3(cfg.wind[0], 0, cfg.wind[1]) },
            uScale: { value: 900 },
            uNearFade: { value: cfg.nearFade },
            uFarFade: { value: cfg.farFade },
            uStrength: { value: 1 },
            uTwinkle: { value: cfg.twinkle },
            uMinPx: { value: cfg.minPx },
            uMaxPx: { value: cfg.maxPx },
            uColor: { value: new T.Color(cfg.color[0], cfg.color[1], cfg.color[2]) },
            uSoft: { value: cfg.soft },
            uCore: { value: cfg.core }
          };
          const mat = new T.ShaderMaterial({
            uniforms,
            vertexShader: VERT,
            fragmentShader: FRAG,
            transparent: true,
            depthWrite: false,
            depthTest: true,
            fog: false,
            blending: cfg.blending
          });
          const pts = new T.Points(geo, mat);
          pts.frustumCulled = false; // positions are generated in the shader
          group.add(pts);
          layers.push({ geo, mat, count: n, uniforms });
        }
        const W = isWeakDevice;
        // near: the readable flakes (normal blend so they stay visible over bright snow)
        addLayer({
          count: W ? 300 : 900, volume: [46, 38, 46],
          sizeMin: 0.10, sizeMax: 0.34, speedMin: 0.9, speedMax: 1.9, sway: 0.55,
          wind: [0.55, 0.22], opacity: 0.85, blending: T.NormalBlending,
          color: [0.86, 0.91, 1.0], soft: 0.85, core: 0.35,
          nearFade: 0.9, farFade: 28, twinkle: 0.12, minPx: 1.2, maxPx: 44
        });
        // far: tiny additive dust — shimmer against the dark sky / pines
        addLayer({
          count: W ? 160 : 900, volume: [72, 46, 72],
          sizeMin: 0.045, sizeMax: 0.13, speedMin: 1.3, speedMax: 2.6, sway: 0.85,
          wind: [0.75, 0.30], opacity: 0.70, blending: T.AdditiveBlending,
          color: [0.72, 0.82, 1.0], soft: 0.60, core: 0.70,
          nearFade: 1.6, farFade: 44, twinkle: 0.25, minPx: 1.0, maxPx: 12
        });
        // glints: close-range diamond dust (twinkling, slow) — cheap sparkle layer
        addLayer({
          count: W ? 40 : 140, volume: [14, 6, 14],
          sizeMin: 0.012, sizeMax: 0.030, speedMin: 0.03, speedMax: 0.12, sway: 0.25,
          wind: [0.20, 0.10], opacity: 0.90, blending: T.AdditiveBlending,
          color: [0.92, 0.96, 1.0], soft: 0.15, core: 1.0,
          nearFade: 0.5, farFade: 8, twinkle: 0.75, minPx: 1.0, maxPx: 3.2
        });
        return {
          group,
          layers,
          _density: 1,
          _strength: 1,
          // dt kept in the signature so the lead can drop it into the tick loop 1:1
          update(dt, t, x, groundY, z) {
            // gl_PointSize is in drawing-buffer pixels → recompute scale each frame
            // (handles resize + adaptive pixelRatio automatically)
            const hPx = renderer.domElement.height || 900;
            const scale = hPx / (2 * Math.tan(camera.fov * Math.PI / 360));
            for (let i = 0; i < layers.length; i++) {
              const u = layers[i].uniforms;
              u.uCenter.value.set(x, groundY, z);
              u.uScale.value = scale;
              u.uStrength.value = this._strength;
            }
          },
          // 0..1 fraction of particles drawn (adaptive quality downgrade: 0.28)
          setDensity(k) {
            this._density = Math.max(0.05, Math.min(1, k));
            for (let i = 0; i < layers.length; i++) {
              layers[i].geo.setDrawRange(0, Math.max(1, Math.floor(layers[i].count * this._density)));
            }
          },
          // 0..1 global alpha; e.g. 0.12 while the player is inside the tunnel
          setStrength(v) {
            this._strength = Math.max(0, Math.min(1, v));
          }
        };
      })();
      scene.add(atmoSnow.group);


      const puffs = [];
      let stepTimer = 0;
      function spawnFootPuff(x, z) {
        const m = new T.Sprite(
          new T.SpriteMaterial({
            map: smokeTex,
            color: lin(0xe8f1ff),
            transparent: true,
            opacity: 0.45,
            depthWrite: false
          })
        );
        m.position.set(x + (Math.random() - 0.5) * 0.2, getGroundHeight(x, z) + 0.09, z + (Math.random() - 0.5) * 0.2);
        m.scale.setScalar(0.28);
        scene.add(m);
        puffs.push({ mesh: m, age: 0 });
      }

      // =========================================================================
      // 12. REALTIME MULTIPLAYER (MAX 2 PLAYERS: NAM & NỮ) + SELECTION
      // =========================================================================
      let gameStarted = false;
      let roomBlocked = false;
      let myGender = null;
      let activeChar = charNam;
      let remoteChar = charNu;
      let peerConnected = false;
      let hoveredGender = null;

      let camYaw = 0;
      let rideOrbitYaw = 0, rideOrbitPitch = 0, rideOrbitDist = 6.8;
      let autoRailT = 0; // Round 20: thời gian bám rail khi tự lái (sau 0.3s → camera rigid, hết rung do dt)
      let rideOrbitYawT = 0, rideOrbitPitchT = 0, rideOrbitDistT = 6.8;
      let rideBaseYaw = null, rideOrbitFloorY = null, rideOrbitBlend = 0, rideOrbitWasOn = false;
      let camPitch = 0.27;
      let camDist = 5.4;
      let targetCamYaw = 0;
      let targetCamPitch = 0.27;
      let targetCamDist = 5.4;

      const camPosCurrent = new T.Vector3(0, 1.85, 11.4);
      const camLookCurrent = new T.Vector3(0, 1.62, 1.8);

      const selectScreen = document.getElementById("select-screen");
      const btnNam = document.getElementById("pickNam");
      const btnNu = document.getElementById("pickNu");
      const roleToast = document.getElementById("role-toast");
      const roomFullScreen = document.getElementById("room-full-screen");
      const roomFullMsg = document.getElementById("room-full-msg");
      const warpFlash = document.getElementById("warp-flash");
      const bikeUI = document.getElementById("bike-ui");
      const btnBikeDrive = document.getElementById("btn-bike-drive");
      const btnBikePass = document.getElementById("btn-bike-pass");
      const btnAutodrive = document.getElementById("btn-autodrive");
      const autodriveLabel = document.getElementById("autodrive-label");
      const btnDismount = document.getElementById("btn-dismount");
      const btnStop = document.getElementById("btn-bike-stop");

      // Motorbike & Teleport state
      const AUTO_DRIVE_DURATION = 60.0; // Hành trình 60 giây chạy hết tuyến đường tới cổng dịch chuyển
      let mySeat = null; // null | "driver" | "passenger"
      let bikeProgress = 0;
      let bikeTargetProgress = 0;
      let bikeAutoDriving = false;
      let bikeDriveElapsed = 0;
      let isTeleporting = false;
      let portalCooldownUntil = 0;
      let galaxyEntered = false; // Round 8: đã vào Thiên hà tình yêu (dừng auto, không trigger lặp)
      let galaxyTransitioning = false;
      let galaxyVistaMesh = null, galaxyVistaTex = null;
      let rideLamp = null;
      let lastBikeSyncMs = 0;
      const bikeState = { driver: null, passenger: null, driving: false, progress: 0, world: 1 };

      // Hành trình tuyết 60 giây (tự đi bộ theo lối mòn) + trạng thái HUD
      const HIKE_DURATION = 59.6;
      let hikeActive = false;
      let hikeElapsed = 0;
      let hikeStartT = 0;
      let hikeProgress = 0;
      let hikeDuration = HIKE_DURATION;
      let debugTimeScale = 1;
      let journeyProgress = 0;
      let journeyStageIndex = -1;
      let journeyBannerTimer = null;
      const _hikePt = new T.Vector3();
      const _hikeTan = new T.Vector3();
      const _camLookAhead = new T.Vector3();

      const journeyHudEl = document.getElementById("journey-hud");
      const journeyStageEl = document.getElementById("journey-stage");
      const journeyStageSubEl = document.getElementById("journey-stage-sub");
      const journeyProgressEl = document.getElementById("journey-progress-fill");
      const journeyPercentEl = document.getElementById("journey-percent");
      const journeyTimerEl = document.getElementById("journey-timer");
      const journeyBtnEl = document.getElementById("journey-btn");
      const stageBannerEl = document.getElementById("stage-banner");
      const stageBannerTitleEl = document.getElementById("stage-banner-title");
      const stageBannerSubEl = document.getElementById("stage-banner-sub");
      const minimapDotEl = document.getElementById("minimap-dot");

      let toastTimer = null;
      function showToast(text, duration = 4200) {
        roleToast.textContent = text;
        roleToast.classList.add("show");
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
          roleToast.classList.remove("show");
        }, duration);
      }

      // Unique per-tab ID so 2 tabs or 2 devices are cleanly distinct
      let tabId = "";
      try {
        tabId = sessionStorage.getItem("noel_tab_id") || "";
        if (!tabId) {
          tabId = (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
          sessionStorage.setItem("noel_tab_id", tabId);
        }
      } catch (_) {
        tabId = Math.random().toString(36).slice(2) + Date.now().toString(36);
      }

      // Zero-allocation binary state buffers (32 bytes = 8 float32)
      const sendBuf = new Float32Array(8);
      const remoteTarget = {
        hasData: false,
        x: 0.9,
        y: 0,
        z: 4.5,
        vx: 0,
        vz: 0,
        rot: Math.PI,
        phase: 0,
        moveBlend: 0,
        sitBlend: 0,
        speedNorm: 0,
        lastPacketMs: 0
      };
      let lastSendMs = 0;
      let lastSentMoved = false;

      // ===== Round 11: multiplayer theo PHÒNG (rooms) — WS + room protocol + resume =====
      let ws = null;
      let wsConnected = false;
      let serverClockOffset = 0;
      let serverClockSynced = false, serverClockCorrections = 0;
      // Round 19: server gửi serverNow mỗi journey_sync (250ms); độ trễ mạng dao động làm elapsed/bike nhảy → giật.
      // Chỉ sync lần đầu hoặc khi lệch lớn (>250ms); bỏ qua dao động nhỏ.
      function syncServerClock(serverNow) {
        if (typeof serverNow !== "number" || !isFinite(serverNow)) return;
        const target = serverNow - Date.now();
        if (!serverClockSynced) { serverClockSynced = true; serverClockOffset = target; return; }
        if (Math.abs(target - serverClockOffset) > 250) { serverClockOffset = target; serverClockCorrections++; }
      }
      let journey = { started: false, running: false, paused: false, completed: false, elapsedMs: 0, startedAt: 0, durationMs: 60000, driverRole: null, completedAt: 0, galaxyAt: 0 };
      let serverPlayers = { male: null, female: null };
      let serverInGalaxy = { male: false, female: false };
      let lastSnapshot = null;
      let myRole = null;
      let sessionToken = "";
      let gameRoomCode = null;
      let gameRoomName = "";
      let pendingEnter = null;
      let pendingResume = null;
      let pendingChoose = null;
      let reconnectTimer = 0;
      const J_RAMP = (rawT) => { rawT = Math.max(0, Math.min(1, rawT)); return rawT < 0.08 ? (rawT * rawT) / (0.08 * 0.08) * 0.04 : 0.04 + ((rawT - 0.08) / 0.92) * 0.96; };
      function serverNowMs() { return Date.now() + serverClockOffset; }
      function journeyElapsedNow() { const j = journey; if (!j.started) return 0; let e = j.elapsedMs || 0; if (j.running && j.startedAt > 0) e += Math.max(0, serverNowMs() - j.startedAt); return Math.min(j.durationMs || 60000, Math.max(0, e)); }
      function journeyProgressNow() { return J_RAMP(journeyElapsedNow() / (journey.durationMs || 60000)); }
      function isRidingAutoNow() { return gameStarted && activeWorld === 1 && !!mySeat && ((mySeat === "driver" && bikeAutoDriving) || bikeState.driving); }
      function currentSessionKey() {
        try { if (window.__NOEL_SHELL__ && typeof window.__NOEL_SHELL__.sessionKey === "function") return window.__NOEL_SHELL__.sessionKey(); } catch (_) {}
        try { const k = sessionStorage.getItem("noel_tab_key"); if (k) return k; } catch (_) {}
        if (!sessionToken) { sessionToken = (crypto && crypto.randomUUID ? crypto.randomUUID() : "sk-" + Math.random().toString(36).slice(2) + Date.now().toString(36)); try { sessionStorage.setItem("noel_tab_key", sessionToken); } catch (_) {} }
        return sessionToken;
      }
      function browserInfo() {
        const ua = navigator.userAgent || "";
        let name = "Unknown";
        try {
          if (/Edg\//.test(ua)) name = "Edge";
          else if (/Firefox\//.test(ua)) name = "Firefox";
          else if (/Chrome\//.test(ua)) name = "Chrome";
          else if (/Safari\//.test(ua)) name = "Safari";
        } catch (_) {}
        let platform = "";
        try { platform = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || ""; } catch (_) {}
        let lang = "";
        try { lang = navigator.language || ""; } catch (_) {}
        return { ua, browserName: name, platform, lang };
      }
      function applyJourneyFields(j) { if (!j) return; journey.started = !!j.started; journey.running = !!j.running; journey.paused = !!j.paused; journey.completed = !!j.completed; journey.elapsedMs = j.elapsedMs || 0; journey.startedAt = j.startedAt || 0; journey.durationMs = j.durationMs || 60000; journey.driverRole = j.driverRole || null; journey.completedAt = j.completedAt || 0; journey.galaxyAt = j.galaxyAt || 0; }
      function applyBikeFields(b) { if (!b) return; bikeState.driver = b.driver || null; bikeState.passenger = b.passenger || null; bikeState.driving = !!b.driving; bikeState.world = 1; }
      function applyRoomPhotos(photos) {
        window.__NOEL_ROOM_PHOTOS__ = photos || null;
        let n = 0;
        (function put() {
          if (typeof window.__GALAXY_SET_PHOTOS__ === "function") {
            try { window.__GALAXY_SET_PHOTOS__(photos || {}); } catch (e) { window.__GALAXY_PHOTOS_ERR__ = String(e && e.message || e); }
            return;
          }
          if (n++ < 50) setTimeout(put, 120);
        })();
      }
      function loadRoomPhotos(code) {
        const base = String(window.__NOEL_API_BASE__ || "").trim().replace(/\/+$/, "");
        if (!base) return;
        fetch(base + "/api/rooms/" + encodeURIComponent(code) + "/photos", { headers: { "X-Photo-Key": window.__NOEL_PHOTO_KEY__ || "" } }).then((r) => r.ok ? r.json() : null).then((d) => { if (d && d.photos) applyRoomPhotos(d.photos); }).catch(() => {});
      }
      function applyMessageState(msg) {
        syncServerClock(msg.serverNow);
        lastSnapshot = msg;
        if (msg.journey) applyJourneyFields(msg.journey);
        if (msg.bike) applyBikeFields(msg.bike);
        if (msg.players) for (const r of ["male", "female"]) if (msg.players[r] !== undefined) serverPlayers[r] = msg.players[r];
        if (msg.inGalaxy) serverInGalaxy = { male: !!msg.inGalaxy.male, female: !!msg.inGalaxy.female };
        if (msg.room && msg.room.photoKey) window.__NOEL_PHOTO_KEY__ = msg.room.photoKey;
        if (msg.roles) { updateRoleButtons(msg.roles); if (myGender) peerConnected = !!msg.roles[myGender === "male" ? "female" : "male"]; }
        if (gameStarted && remoteChar && myGender) {
          const other = myGender === "male" ? "female" : "male";
          const op = serverPlayers[other];
          if (op) {
            if (!remoteChar.userData.bikeSeat && !bikeState.driver && !bikeState.passenger) {
              remoteChar.position.set(op.x, op.y, op.z); remoteChar.userData.rot = op.rot; remoteChar.rotation.y = op.rot;
              remoteTarget.hasData = true; remoteTarget.x = op.x; remoteTarget.y = op.y; remoteTarget.z = op.z; remoteTarget.rot = op.rot;
            }
            remoteChar.visible = true;
          } else if (!bikeState.driver && !bikeState.passenger) {
            remoteChar.visible = false;
          }
        }
      }
      function applySeatFromServer() {
        if (!gameStarted || !myGender) return;
        const want = bikeState.driver === myGender ? "driver" : (bikeState.passenger === myGender ? "passenger" : null);
        if (want) { if (mySeat !== want || !activeChar.userData.bikeSeat) { mySeat = want; activeChar.userData.bikeSeat = want; } }
        else if (mySeat) { mySeat = null; activeChar.userData.bikeSeat = null; }
      }
      function syncJourneyRuntime() {
        if (!gameStarted) return;
        applySeatFromServer();
        const running = !!(journey.started && journey.running && !journey.completed);
        bikeAutoDriving = running && !!mySeat;
        bikeState.driving = running;
        if (journey.started) { bikeProgress = journey.completed ? Math.max(0.995, bikeProgress) : journeyProgressNow(); bikeDriveElapsed = journeyElapsedNow() / 1000; }
        updateBikeUI();
        if (activeWorld === 1 && !galaxyEntered) {
          if (serverInGalaxy[myGender] || (journey.completed && (mySeat === "driver" || mySeat === "passenger"))) enterGalaxySpace("journey");
        }
      }
      function snapCameraAfterResume() {
        if (journey.started) { bikeProgress = journey.completed ? 0.995 : journeyProgressNow(); bikeDriveElapsed = journeyElapsedNow() / 1000; }
        routePointAt(Math.max(0, Math.min(1, bikeProgress)), _bikePt);
        routeTangentAt(Math.max(0, Math.min(1, bikeProgress)), _bikeTan);
        _bikePt.y = terrainHeightAt(_bikePt.x, _bikePt.z) + 0.05;
        bikeGroup.position.copy(_bikePt);
        bikeGroup.rotation.y = Math.atan2(_bikeTan.x, _bikeTan.z);
        bikeGroup.rotation.x = 0;
        if (mySeat) {
          placeCharOnBike(activeChar, mySeat);
          const BACK = 6.8, cT = Math.max(0, Math.min(1, bikeProgress)) - BACK / ROUTE_LENGTH;
          if (cT >= 0) routePointAt(cT, _camRail); else { routePointAt(0, _camRail); routeTangentAt(0, _camTanRail); const off = cT * ROUTE_LENGTH; _camRail.x += _camTanRail.x * off; _camRail.z += _camTanRail.z * off; }
          camPosCurrent.set(_camRail.x, terrainHeightAt(_camRail.x, _camRail.z) + 2.85, _camRail.z);
          camLookCurrent.set(_bikePt.x + _bikeTan.x * 3.4, _bikePt.y + 1.25, _bikePt.z + _bikeTan.z * 3.4);
          rideOrbitYaw = rideOrbitYawT = 0; rideOrbitPitch = rideOrbitPitchT = 0; rideOrbitDist = rideOrbitDistT = 6.8;
          rideBaseYaw = null; rideOrbitFloorY = null; rideOrbitBlend = 0; rideOrbitWasOn = false;
        } else {
          camPosCurrent.set(activeChar.position.x + Math.sin(targetCamYaw) * Math.cos(camPitch) * camDist, activeChar.position.y + 1.45 + Math.sin(camPitch) * camDist, activeChar.position.z + Math.cos(targetCamYaw) * Math.cos(camPitch) * camDist);
          camLookCurrent.set(activeChar.position.x, activeChar.position.y + 1.45, activeChar.position.z);
        }
        camera.position.copy(camPosCurrent); camera.lookAt(camLookCurrent);
      }
      function resumeFromSnapshot(msg) {
        if (!gameStarted || !myGender) return;
        try {
          if (msg) applyMessageState(msg);
          applySeatFromServer();
          syncJourneyRuntime();
          if (serverInGalaxy[myGender]) { enterGalaxySpace("resume"); return; }
          if (mySeat) {
            snapCameraAfterResume();
          } else {
            const p = serverPlayers[myGender];
            if (p) {
              activeChar.position.set(p.x, Math.max(0, p.y || 0), p.z);
              activeChar.userData.rot = p.rot; activeChar.rotation.y = p.rot;
              try { resolveCollisions(activeChar.position, PLAYER_RADIUS); } catch (_) {}
              targetCamYaw = p.rot + Math.PI; camYaw = targetCamYaw; targetCamPitch = 0.27; camPitch = 0.27; targetCamDist = 5.4; camDist = 5.4;
              const hd = Math.cos(camPitch) * camDist, vd = Math.sin(camPitch) * camDist;
              camPosCurrent.set(activeChar.position.x + Math.sin(camYaw) * hd, activeChar.position.y + 1.45 + vd, activeChar.position.z + Math.cos(camYaw) * hd);
              camLookCurrent.set(activeChar.position.x, activeChar.position.y + 1.45, activeChar.position.z);
              camera.position.copy(camPosCurrent); camera.lookAt(camLookCurrent);
            }
          }
          const other = myGender === "male" ? "female" : "male";
          const op = serverPlayers[other];
          if (remoteChar) {
            if (op) { remoteChar.visible = true; remoteChar.position.set(op.x, op.y, op.z); remoteChar.userData.rot = op.rot; remoteChar.rotation.y = op.rot; remoteTarget.hasData = true; remoteTarget.x = op.x; remoteTarget.y = op.y; remoteTarget.z = op.z; remoteTarget.rot = op.rot; }
            else remoteChar.visible = false;
          }
        } catch (e) { window.__RESUME_ERR__ = String(e && e.stack || e); }
      }
      function ensureSocket() { if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) connectMultiplayer(); }
      function sendRoomEnterNow() {
        if (!pendingEnter || !ws || ws.readyState !== WebSocket.OPEN) return false;
        const p = pendingEnter; pendingEnter = null;
        try {
          const payload = { type: "room_enter", code: p.code, password: p.password, sessionKey: currentSessionKey(), browser: browserInfo() };
          if (p.qrToken) payload.qrToken = p.qrToken;
          ws.send(JSON.stringify(payload));
        } catch (_) { pendingEnter = p; return false; }
        return true;
      }
      function sendRoomResumeNow() {
        const p = pendingResume || (gameRoomCode && myRole ? { code: gameRoomCode, sessionKey: currentSessionKey() } : null);
        if (!p || !ws || ws.readyState !== WebSocket.OPEN) return false;
        pendingResume = null;
        try { ws.send(JSON.stringify({ type: "room_resume", code: p.code, sessionKey: p.sessionKey || currentSessionKey() })); } catch (_) { pendingResume = p; return false; }
        return true;
      }
      function sendRoleChooseNow() {
        if (!pendingChoose || !ws || ws.readyState !== WebSocket.OPEN) return false;
        const role = pendingChoose; pendingChoose = null;
        try { ws.send(JSON.stringify({ type: "role_choose", role })); } catch (_) { pendingChoose = role; return false; }
        return true;
      }
      function handleRoomJoined(msg) {
        const snap = msg.snapshot || msg;
        syncServerClock(snap.serverNow);
        if (snap.room && snap.room.photoKey) window.__NOEL_PHOTO_KEY__ = snap.room.photoKey;
        lastSnapshot = snap;
        gameRoomCode = msg.code || gameRoomCode;
        gameRoomName = msg.name || gameRoomName;
        myRole = msg.role || myRole;
        if (msg.sessionKey) sessionToken = msg.sessionKey;
        window.__NOEL_ROOM__ = { code: gameRoomCode, name: gameRoomName };
        const role = msg.role;
        if (!role) return;
        const wasStarted = gameStarted;
        if (wasStarted && myGender && myGender !== role) { try { location.reload(); } catch (_) {} return; }
        if (!wasStarted) {
          peerConnected = !!(snap.roles && snap.roles[role === "male" ? "female" : "male"]);
          enterGameAs(role, false);
          resumeFromSnapshot(snap);
          if (window.__NOEL_SHELL__ && typeof window.__NOEL_SHELL__.joined === "function") window.__NOEL_SHELL__.joined({ code: gameRoomCode, role });
          if (msg.inherited) { try { showToast("✨ Bạn đã kế thừa nhân vật " + (role === "female" ? "Nữ" : "Nam") + " — tiếp tục hành trình!", 3400); } catch (_) {} }
        } else {
          applyMessageState(snap);
          resumeFromSnapshot(snap);
        }
        loadRoomPhotos(gameRoomCode);
      }
      function scheduleReconnect() {
        if (reconnectTimer || window.__RESETTING__) return;
        reconnectTimer = setTimeout(function () { reconnectTimer = 0; if (!window.__RESETTING__ && (!ws || ws.readyState === WebSocket.CLOSED)) connectMultiplayer(); }, 1400);
      }
      function connectMultiplayer() {
        if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = 0; }
        const apiBase = String(window.__NOEL_API_BASE__ || "").trim().replace(/\/+$/, "");
        const base = String(window.__NOEL_WS_URL__ || (apiBase ? apiBase.replace(/^http/i, "ws") + "/ws" : "")).trim().replace(/\/+$/, "");
        if (!base) return;
        const url = base + "?sessionKey=" + encodeURIComponent(currentSessionKey()) + "&tabId=" + encodeURIComponent(tabId || "");
        try { ws = new WebSocket(url); ws.binaryType = "arraybuffer"; } catch (_) { scheduleReconnect(); return; }
        ws.addEventListener("open", () => {
          wsConnected = true;
          if (pendingResume) sendRoomResumeNow();
          else if (pendingEnter) sendRoomEnterNow();
          else if (pendingChoose) sendRoleChooseNow();
          else if (gameRoomCode && myRole) sendRoomResumeNow();
        });
        ws.addEventListener("message", (ev) => {
          if (typeof ev.data === "string") {
            let msg; try { msg = JSON.parse(ev.data); } catch (_) { return; }
            if (msg.type === "role_select" || msg.type === "room_select") {
              pendingChoose = null;
              gameRoomCode = msg.code || (pendingEnter ? pendingEnter.code : gameRoomCode);
              gameRoomName = msg.name || gameRoomName;
              myRole = null;
              if (window.__NOEL_SHELL__ && typeof window.__NOEL_SHELL__.onRoomSelect === "function") window.__NOEL_SHELL__.onRoomSelect(msg);
              return;
            }
            if (msg.type === "room_joined") { handleRoomJoined(msg); return; }
            if (msg.type === "room_error") {
              pendingEnter = null; pendingResume = null; pendingChoose = null;
              if (window.__NOEL_SHELL__ && typeof window.__NOEL_SHELL__.onRoomError === "function") window.__NOEL_SHELL__.onRoomError(msg);
              return;
            }
            if (msg.type === "kicked") { pendingEnter = null; pendingResume = null; if (window.__NOEL_SHELL__ && typeof window.__NOEL_SHELL__.kicked === "function") window.__NOEL_SHELL__.kicked(msg.reason || "Bạn đã bị mời khỏi phòng."); return; }
            if (msg.type === "room_closed") { if (window.__NOEL_SHELL__ && typeof window.__NOEL_SHELL__.roomClosed === "function") window.__NOEL_SHELL__.roomClosed(msg.message || "Phòng đã đóng. Hãy liên hệ người tổ chức để nhận phòng khác."); return; }
            if (msg.type === "photos_updated") { applyRoomPhotos(msg.photos); return; }
            if (msg.type === "state_sync" || msg.type === "journey_sync" || msg.type === "peer_ready" || msg.type === "player_joined" || msg.type === "peer_left") {
              applyMessageState(msg);
              if (msg.type === "journey_sync") { applyJourneyFields(msg.journey); if (msg.bike) applyBikeFields(msg.bike); }
              if (msg.type === "peer_ready" || msg.type === "player_joined") {
                if (gameStarted && remoteChar) remoteChar.visible = true;
              }
              if (msg.type === "peer_left") { peerConnected = false; }
              if (gameStarted && msg.type !== "peer_left") syncJourneyRuntime();
              return;
            }
            if (msg.type === "session_reset") { window.__RESETTING__ = true; try { if (ws) ws.close(); } catch (e) {} setTimeout(function () { location.reload(); }, 80); return; }
            if (msg.type === "pong") { syncServerClock(msg.serverNow); return; }
            return;
          } else if (ev.data instanceof ArrayBuffer && ev.data.byteLength === 32) {
            applyRemoteArray(new Float32Array(ev.data));
          }
        });
        ws.addEventListener("close", (ev) => {
          wsConnected = false;
          if (ev && (ev.code === 4004 || ev.code === 4001)) return;
          scheduleReconnect();
        });
      }

      window.__NOEL_GAME_CTRL__ = {
        enterRoom(code, password, qrToken) {
          pendingEnter = { code: String(code || "").toUpperCase(), password: String(password || ""), qrToken: String(qrToken || "") };
          pendingResume = null; pendingChoose = null;
          ensureSocket();
          if (ws && ws.readyState === WebSocket.OPEN) sendRoomEnterNow();
        },
        chooseRole(role) {
          pendingChoose = role;
          ensureSocket();
          if (ws && ws.readyState === WebSocket.OPEN) sendRoleChooseNow();
        },
        resumeSession(code, sessionKey) {
          pendingResume = { code: String(code || "").toUpperCase(), sessionKey: sessionKey || currentSessionKey() };
          pendingEnter = null; pendingChoose = null;
          ensureSocket();
          if (ws && ws.readyState === WebSocket.OPEN) sendRoomResumeNow();
        },
        state() { return { room: gameRoomCode, roomName: gameRoomName, role: myRole, ws: wsConnected, started: gameStarted, pendingEnter: !!pendingEnter, pendingResume: !!pendingResume, pendingChoose: !!pendingChoose }; },
        reconnect() { if (!ws || ws.readyState === WebSocket.CLOSED) connectMultiplayer(); }
      };

      function updateRoleButtons(roles) {
        if (gameStarted) return;
        btnNam.classList.toggle("taken", !!roles.male);
        btnNu.classList.toggle("taken", !!roles.female);
      }

      function applyRemoteArray(arr) {
        const now = performance.now();
        if (remoteTarget.hasData) {
          const dtSec = Math.max(0.016, (now - remoteTarget.lastPacketMs) * 0.001);
          if (dtSec < 0.35) {
            remoteTarget.vx = Math.max(-10, Math.min(10, (arr[0] - remoteTarget.x) / dtSec));
            remoteTarget.vz = Math.max(-10, Math.min(10, (arr[2] - remoteTarget.z) / dtSec));
          } else {
            remoteTarget.vx = 0;
            remoteTarget.vz = 0;
          }
        } else {
          remoteChar.position.set(arr[0], arr[1], arr[2]);
          remoteChar.userData.rot = arr[3];
          remoteChar.rotation.y = arr[3];
        }
        remoteTarget.hasData = true;
        remoteTarget.x = arr[0];
        remoteTarget.y = arr[1];
        remoteTarget.z = arr[2];
        remoteTarget.rot = arr[3];
        remoteTarget.phase = arr[4];
        remoteTarget.moveBlend = arr[5];
        remoteTarget.sitBlend = arr[6];
        remoteTarget.speedNorm = arr[7];
        remoteTarget.lastPacketMs = now;
        peerConnected = true;
        if (gameStarted) remoteChar.visible = true;
      }

      function sendLocalState(force = false) {
        if (window.__RESETTING__) return;
        if (!gameStarted || !ws || ws.readyState !== WebSocket.OPEN) return;
        const now = performance.now();
        const u = activeChar.userData;
        const isMoving = u.moveBlend > 0.02 || activeChar.position.y > 0.01 || (u.sitBlend || 0) > 0.02;
        const interval = isMoving ? 40 : 450;
        if (!force && !lastSentMoved && !isMoving && now - lastSendMs < interval) return;
        if (!force && now - lastSendMs < interval) return;

        lastSendMs = now;
        lastSentMoved = isMoving;
        sendBuf[0] = activeChar.position.x;
        sendBuf[1] = activeChar.position.y;
        sendBuf[2] = activeChar.position.z;
        sendBuf[3] = u.rot;
        sendBuf[4] = u.phase;
        sendBuf[5] = u.moveBlend;
        sendBuf[6] = u.sitBlend || 0;
        sendBuf[7] = u.lastSpeedNorm || 0;
        try {
          ws.send(sendBuf.buffer);
        } catch (_) {}
      }

      connectMultiplayer();

      btnNam.addEventListener("pointerenter", () => { hoveredGender = "male"; });
      btnNam.addEventListener("pointerleave", () => { if (hoveredGender === "male") hoveredGender = null; });
      btnNu.addEventListener("pointerenter", () => { hoveredGender = "female"; });
      btnNu.addEventListener("pointerleave", () => { if (hoveredGender === "female") hoveredGender = null; });

      function isMobileDevice() {
        return (
          (window.matchMedia && window.matchMedia("(pointer: coarse)").matches) ||
          /Android|iPhone|iPad|iPod|Mobile|Tablet/i.test(navigator.userAgent)
        );
      }

      function lockLandscape() {
        try {
          if (screen.orientation && typeof screen.orientation.lock === "function") {
            screen.orientation.lock("landscape").catch(() => {});
          }
        } catch (_) {}
      }

      function enterMobileLandscapeFullscreen() {
        if (!isMobileDevice()) return;
        const rootEl = document.documentElement;
        const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
        if (!fsEl) {
          try {
            const req =
              rootEl.requestFullscreen ||
              rootEl.webkitRequestFullscreen ||
              rootEl.msRequestFullscreen;
            if (req) {
              let p;
              try {
                p = req.call(rootEl, { navigationUI: "hide" });
              } catch (_) {
                p = req.call(rootEl);
              }
              if (p && typeof p.then === "function") {
                p.then(() => {
                  lockLandscape();
                  setTimeout(syncViewport, 120);
                }).catch(() => {});
              } else {
                lockLandscape();
              }
            } else {
              lockLandscape();
            }
          } catch (_) {
            lockLandscape();
          }
        } else {
          lockLandscape();
        }
      }

      enterMobileLandscapeFullscreen();

      document.addEventListener("fullscreenchange", () => {
        if (document.fullscreenElement && isMobileDevice()) lockLandscape();
        syncViewport();
      });
      document.addEventListener("webkitfullscreenchange", () => {
        if (document.webkitFullscreenElement && isMobileDevice()) lockLandscape();
        syncViewport();
      });

      selectScreen.addEventListener(
        "pointerdown",
        () => {
          enterMobileLandscapeFullscreen();
        },
        { passive: true }
      );

      function enterGameAs(gender, notifyServer = true) {
        if (roomBlocked || gameStarted) return;
        gameStarted = true;
        myGender = gender;

        if (gender === "male") {
          activeChar = charNam;
          remoteChar = charNu;
          activeChar.position.set(-0.9, 0, 4.5);
        } else {
          activeChar = charNu;
          remoteChar = charNam;
          activeChar.position.set(0.9, 0, 4.5);
        }
        scene.remove(ringNam, ringNu);

        activeChar.visible = true;
        activeChar.userData.rot = Math.PI;
        activeChar.rotation.y = Math.PI;
        resolveCollisions(activeChar.position, PLAYER_RADIUS);

        // Show remote player only if peer is connected/active
        remoteChar.visible = peerConnected;
        if (!remoteTarget.hasData) {
          remoteChar.position.set(gender === "male" ? 0.9 : -0.9, 0, 4.5);
          remoteChar.userData.rot = Math.PI;
          remoteChar.rotation.y = Math.PI;
        }

        camYaw = 0;
        targetCamYaw = 0;
        camPitch = 0.27;
        targetCamPitch = 0.27;
        camDist = 5.4;
        targetCamDist = 5.4;

        selectScreen.classList.add("hidden");
        document.body.classList.add("in-game");
        if (window.NoelJourneyUI) window.NoelJourneyUI.enterGame();
        hudControls.classList.add("visible");
        hudRight.classList.add("visible");
        updateBikeUI();
        if (lastSnapshot) resumeFromSnapshot(lastSnapshot);
        sendLocalState(true);
        setTimeout(() => {
          if (selectScreen.parentNode) selectScreen.remove();
        }, 600);
      }

      // =========================================================================
      // 12B. MOTORBIKE SEAT, AUTO-DRIVE & DIMENSION PORTAL TELEPORT LOGIC
      // =========================================================================
      function sendBikeMessage(obj) {
        if (ws && ws.readyState === WebSocket.OPEN) {
          try { ws.send(JSON.stringify(obj)); } catch (_) {}
        }
      }

      function applyBikeSync(b) { applyBikeFields(b); if (gameStarted) syncJourneyRuntime(); }

      function sitOnBike(seat) {
        if (!gameStarted || isTeleporting || activeWorld !== 1) return;
        if (seat === "driver" && bikeState.driver && bikeState.driver !== myGender) return;
        if (seat === "passenger" && bikeState.passenger && bikeState.passenger !== myGender) return;

        stopHike(true);
        mySeat = seat;
        if (seat === "driver") bikeState.driver = myGender || "local";
        else bikeState.passenger = myGender || "local";
        activeChar.userData.bikeSeat = seat;
        setSitting(false);
        setAutoRun(false);

        // Hướng camera nhẹ nhàng ra sau đuôi xe máy
        targetCamYaw = bikeGroup.rotation.y + Math.PI;
        targetCamPitch = 0.24;
        targetCamDist = 6.2;

        sendBikeMessage({ type: "bike_sit", seat });
        updateBikeUI();
      }

      function dismountBike() {
        if (!mySeat || isTeleporting) return;
        const oldSeat = mySeat;
        if (journey.running) { journey.elapsedMs = journeyElapsedNow(); journey.running = false; journey.paused = true; journey.startedAt = 0; bikeAutoDriving = false; bikeState.driving = false; }
        if (oldSeat === "driver") {
          bikeAutoDriving = false;
          bikeState.driving = false;
          bikeState.driver = null;
        } else {
          bikeState.passenger = null;
        }
        mySeat = null;
        activeChar.userData.bikeSeat = null;

        // Bước xuống an toàn bên cạnh xe
        const sideAng = bikeGroup.rotation.y + (oldSeat === "driver" ? Math.PI * 0.5 : -Math.PI * 0.5);
        activeChar.position.set(
          bikeGroup.position.x + Math.sin(sideAng) * 1.45,
          getGroundHeight(bikeGroup.position.x + Math.sin(sideAng) * 1.45, bikeGroup.position.z + Math.cos(sideAng) * 1.45),
          bikeGroup.position.z + Math.cos(sideAng) * 1.45
        );
        resolveCollisions(activeChar.position, PLAYER_RADIUS);
        targetCamDist = 5.4;

        sendBikeMessage({ type: "bike_sit", seat: "none" });
        updateBikeUI();
      }

      function updateJourneyButton() {
        if (window.NoelJourneyUI) window.NoelJourneyUI.setJourneyActive(hikeActive);
      }
      function startHike() {
        if (!gameStarted || isTeleporting || activeWorld !== 1 || hikeActive) return;
        if (mySeat) dismountBike();
        setSitting(false);
        setAutoRun(false);
        const ri = nearestRoute(activeChar.position.x, activeChar.position.z);
        let startT = ri.t;
        if (ri.d > 10 || startT > 0.985) startT = 0;
        hikeStartT = startT;
        hikeProgress = startT;
        hikeElapsed = 0;
        hikeDuration = Math.max(8, (1 - startT) * HIKE_DURATION);
        hikeActive = true;
        if (!dragging && orbitTouches.size === 0) {
          const tan = routeTangentAt(startT);
          targetCamYaw = Math.atan2(tan.x, tan.z) + Math.PI;
        }
        updateJourneyButton();
        showToast("❄️ Hành trình tuyết " + Math.round(hikeDuration) + " giây — đi theo lối mòn tới Thiên hà tình yêu.", 3200);
      }
      function stopHike(silent = false) {
        if (!hikeActive) return;
        hikeActive = false;
        updateJourneyButton();
        if (!silent) showToast("Đã dừng hành trình — bạn có thể tự do khám phá.", 2400);
      }
      function startAutoDrive() {
        if (mySeat !== "driver" || isTeleporting || activeWorld !== 1) return;
        if (journey.completed) { showToast("Đã tới Thiên hà tình yêu — bấm Về làng Noel để bắt đầu chuyến mới.", 3200); return; }
        if (bikeAutoDriving) return;
        if (!journey.started) { journey.started = true; journey.elapsedMs = 0; journey.driverRole = myGender; journey.completed = false; journey.paused = false; }
        else if (journey.paused) { journey.paused = false; }
        journey.running = true; journey.startedAt = serverNowMs();
        bikeAutoDriving = true; bikeState.driving = true; bikeState.driver = myGender;
        sendBikeMessage({ type: "bike_autodrive", driving: true });
        updateBikeUI();
        showToast(journey.elapsedMs > 0 ? "🏍️ Tiếp tục hành trình..." : "🏍️ Hành trình 60 giây — tự lái qua đồi tuyết tới Thiên hà tình yêu...", 2800);
      }
      function pauseAutoDrive() {
        if (mySeat !== "driver" || !journey.started || journey.completed || !journey.running) return;
        journey.elapsedMs = journeyElapsedNow(); journey.running = false; journey.paused = true; journey.startedAt = 0;
        bikeAutoDriving = false; bikeState.driving = false;
        sendBikeMessage({ type: "journey_pause" });
        updateBikeUI();
        showToast("⏸ Đã dừng xe — ngắm cảnh, đi dạo rồi lên xe bấm Tiếp tục tự lái.", 2600);
      }

      function updateBikeUI() {
        if (!gameStarted) {
          bikeUI.classList.remove("visible");
          return;
        }

        if (mySeat) {
          hudControls.classList.remove("visible");
          hudRight.classList.remove("visible");
          bikeUI.classList.add("visible");

          btnBikeDrive.style.display = "none";
          btnBikePass.style.display = "none";

          if (mySeat === "driver") {
            btnAutodrive.style.display = "inline-flex";
            btnAutodrive.classList.toggle("active", bikeAutoDriving);
            btnAutodrive.disabled = bikeAutoDriving || isTeleporting || journey.completed;
            autodriveLabel.textContent = journey.completed ? "Đã tới Thiên hà" : (bikeAutoDriving ? "Đang tự lái..." : (journey.started && journey.paused ? "Tiếp tục tự lái" : "Tự lái"));
            btnDismount.style.display = bikeAutoDriving || isTeleporting ? "none" : "inline-flex";
            if (btnStop) btnStop.style.display = (bikeAutoDriving && !isTeleporting) ? "inline-flex" : "none";
          } else {
            btnAutodrive.style.display = "none";
            btnDismount.style.display = (bikeAutoDriving || isTeleporting) ? "none" : "inline-flex";
            if (btnStop) btnStop.style.display = "none";
          }
          return;
        }

        // Không ngồi trên xe: hiện lại HUD đi bộ
        if (btnStop) btnStop.style.display = "none";
        hudControls.classList.add("visible");
        hudRight.classList.add("visible");

        if (activeWorld === 1 && !isTeleporting) {
          const distToBike = Math.hypot(
            activeChar.position.x - bikeGroup.position.x,
            activeChar.position.z - bikeGroup.position.z
          );
          if (distToBike < 4.3) {
            bikeUI.classList.add("visible");
            btnBikeDrive.style.display = "inline-flex";
            btnBikePass.style.display = "inline-flex";
            btnAutodrive.style.display = "none";
            btnDismount.style.display = "none";

            const driverTaken = !!(bikeState.driver && bikeState.driver !== myGender);
            const passTaken = !!(bikeState.passenger && bikeState.passenger !== myGender);
            btnBikeDrive.disabled = driverTaken;
            btnBikeDrive.querySelector("span").textContent = driverTaken ? "Đã có người lái" : "Lái xe (Ngồi trước)";
            btnBikePass.disabled = passTaken;
            btnBikePass.querySelector("span").textContent = passTaken ? "Đã có người ngồi" : "Ngồi sau";
          } else {
            bikeUI.classList.remove("visible");
          }
        } else {
          bikeUI.classList.remove("visible");
        }
      }

      // Round 8: RA KHỎI HẦM BĂNG → vào không gian Thiên hà tình yêu (đúng cảnh của file "Thiên hà tình yêu.html").
      // Chuyển cảnh mượt: cảnh Thiên hà đã được dựng + prewarm sẵn (ẩn), "cửa sổ Thiên hà" hiện ở miệng hầm,
      // khi xe chạm cửa ra: game vẫn chạy + fade chồng mờ 1,5 s + luồng sáng hồng tím (flash) che nhịp đổi cảnh,
      // cảnh Thiên hà bắt đầu đúng lúc trái tim hội tụ; hết fade mới dừng hẳn vòng game.
      // ===== Bug reload galaxy: main.js nạp game.js TRƯỚC galaxy.js/libs (EffectComposer/Bloom).
      // Khi reload giữa lúc đang ở Thiên hà, welcome/resume tới sớm → enterGalaxySpace("resume") chạy khi
      // window.__GALAXY_ENTER__ chưa tồn tại → trước đây root fade lên opacity 1 nhưng 0 canvas (màn đen).
      // Nay: giữ game tiếp tục chạy, chờ module galaxy sẵn sàng (hook __GALAXY_ON_BOOT__ + poll) rồi mới
      // boot + enter + chạy transition. Không phụ thuộc thứ tự nạp module / loader của main.js.
      let galaxyWaitTimer = null;
      let galaxyBootRetries = 0;
      function tryBootGalaxy() {
        if (typeof window.__GALAXY_BOOT__ !== "function") return false;
        if (!window.__GALAXY_BUILT__) {
          try { window.__GALAXY_BOOT__(); } catch (e) { window.__GALAXY_BOOT_ERR__ = String(e && e.stack || e); }
        } else if (!window.__GALAXY_ENTER__ && window.__GALAXY_BOOT_ERR__ && galaxyBootRetries < 2) {
          // boot trước đó ném lỗi giữa chừng (cờ BUILT đã bật) → cho boot lại sạch, tối đa 2 lần
          galaxyBootRetries++;
          window.__GALAXY_BUILT__ = false;
          window.__GALAXY_BOOT_ERR__ = "";
          try { window.__GALAXY_BOOT__(); } catch (e) { window.__GALAXY_BOOT_ERR__ = String(e && e.stack || e); }
        }
        return typeof window.__GALAXY_ENTER__ === "function";
      }
      // Bắt đầu transition (root fade + zoom nhẹ + flare ấm + timeline) — chỉ gọi khi __GALAXY_ENTER__ đã sẵn sàng.
      // Thiết kế (Round 11):
      //  - Galaxy timeline bắt đầu tại GX_START_T (= 3.0 s, đúng thời điểm chụp "cửa sổ Thiên hà" vista) →
      //    frame đầu tiên của galaxy trùng khớp ảnh vista ở miệng hầm, không còn cảnh rỗng/đen T=0.
      //  - Cảnh game dưới lớp chuyển: zoom nhẹ vào tâm (1 → 1.16) + tối dần dưới veil của galaxy root.
      //  - Galaxy root: fade 0 → 1 (ease-out, xong ~72% thời lượng) + scale 1.055 → 1.0 (lùi nhẹ về khung).
      //  - Flare ấm hồng-vàng (JS rAF, không dùng CSS animation → miễn nhiễm prefers-reduced-motion) đỉnh ~0.66.
      //  - Tổng ~1.65 s (reduce: 1.2 s không zoom; resume từ reload: 1.1 s fade mềm, không flare/zoom).
      //  - Xong mới pause vòng game; mọi thứ điều khiển bằng rAF nên vẫn chạy khi CSS transition bị tắt.
      function beginGalaxyTransition(source) {
        galaxyTransitioning = true;
        const root = document.getElementById("galaxy-root");
        const flash = document.getElementById("gx-flash");
        const gameCanvas = renderer.domElement;
        const src = source || "bike";
        const isResume = src === "resume";
        const reduce = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
        const DUR = isResume ? 1100 : (reduce ? 1200 : 1650);
        const FLASH_PEAK = isResume ? 0.0 : (reduce ? 0.38 : 0.66);
        const DO_ZOOM = !isResume && !reduce;
        window.__GALAXY_TRANSITION_MS__ = DUR;
        window.__GALAXY_TRANSITION_REDUCE__ = reduce;
        // ẩn HUD/game UI; bật lớp Thiên hà trong suốt rồi fade mờ dần lên
        document.body.classList.add("galaxy-on");
        if (root) {
          root.classList.add("on");
          root.classList.remove("gx-ready"); // nút "Về làng Noel" chỉ hiện khi đã vào hẳn Thiên hà
          root.setAttribute("aria-hidden", "false");
          root.style.transition = "none";
          root.style.opacity = "0";
          root.style.transformOrigin = "50% 50%";
          root.style.transform = DO_ZOOM ? "scale(1.055)" : "none";
        }
        if (flash) { flash.classList.remove("go"); flash.style.opacity = "0"; }
        if (DO_ZOOM && gameCanvas) { gameCanvas.style.transformOrigin = "50% 50%"; gameCanvas.style.transform = "scale(1)"; }
        // Bắt đầu timeline Thiên hà (tim hội tụ) ngay khi fade mở
        requestAnimationFrame(function () {
          try {
            if (typeof window.__GALAXY_ENTER__ === "function") window.__GALAXY_ENTER__(src);
            else window.__GALAXY_ENTER_ERR__ = "no __GALAXY_ENTER__";
          } catch (e) { window.__GALAXY_ENTER_ERR__ = String(e && e.stack || e); }
        });
        const fadeT0 = performance.now();
        window.__GALAXY_FADE_START__ = fadeT0;
        const clamp01 = (x) => Math.max(0, Math.min(1, x));
        (function fadeStep(now) {
          let p = clamp01(((now || performance.now()) - fadeT0) / DUR);
          // debug/QA: __GX_FREEZE_MS__ giữ transition đúng tại mốc ms để chụp frame chính xác (không ảnh hưởng bình thường)
          if (window.__GX_FREEZE_MS__ != null) p = clamp01(Number(window.__GX_FREEZE_MS__) / DUR);
          // galaxy: ease-out tới 1 ở ~66% thời lượng (game chìm nhanh dưới veil, không lộ hầm lâu)
          const go = 1 - Math.pow(1 - clamp01(p / 0.66), 2.8);
          if (root) {
            root.style.opacity = go.toFixed(3);
            if (DO_ZOOM) root.style.transform = "scale(" + (1.055 - 0.055 * go).toFixed(4) + ")";
          }
          // cảnh game dưới lớp chuyển: zoom nhẹ vào tâm trong 60% đầu (tạo cảm giác lao vào cổng)
          if (DO_ZOOM && gameCanvas) {
            const zp = 1 - Math.pow(1 - clamp01(p / 0.6), 2);
            gameCanvas.style.transform = "scale(" + (1 + 0.16 * zp).toFixed(4) + ")";
          }
          // flare ấm: hình chuông, đỉnh ~p=0.3, tắt trước khi hết transition
          if (flash) {
            const bell = Math.sin(Math.PI * clamp01((p - 0.02) / 0.62));
            flash.style.opacity = (Math.pow(bell, 1.4) * FLASH_PEAK).toFixed(3);
          }
          if (p < 1) { requestAnimationFrame(fadeStep); return; }
          window.__GALAXY_PAUSED__ = true;
          bikeAutoDriving = false;
          bikeState.driving = false;
          try { updateBikeUI(); } catch (e) {}
          if (flash) flash.style.opacity = "0";
          if (root) { root.style.transition = "none"; root.style.opacity = "1"; root.style.transform = "none"; root.classList.add("gx-ready"); }
          if (gameCanvas) gameCanvas.style.transform = "";
          galaxyTransitioning = false;
          window.__GALAXY_FADE_DONE__ = true;
        })(fadeT0);
      }
      // Chờ galaxy.js được nạp xong: thử boot, nếu chưa có __GALAXY_ENTER__ thì poll 50ms + hook __GALAXY_ON_BOOT__.
      function waitForGalaxyModule(source) {
        if (galaxyWaitTimer || galaxyTransitioning) return;
        window.__GALAXY_PENDING__ = true;
        let waited = 0;
        const finish = function () {
          if (galaxyWaitTimer) { clearInterval(galaxyWaitTimer); galaxyWaitTimer = null; }
          window.__GALAXY_PENDING__ = false;
          if (galaxyTransitioning) return;
          galaxyTransitioning = true;
          // rAF để root kịp nhận class .on/opacity 0 trước khi vẽ frame đầu (tránh nháy)
          requestAnimationFrame(function () { beginGalaxyTransition(source); });
        };
        const tickWait = function () {
          if (galaxyTransitioning) return;
          if (tryBootGalaxy()) { finish(); return; }
          waited += 50;
          if (waited > 60000) {
            if (galaxyWaitTimer) { clearInterval(galaxyWaitTimer); galaxyWaitTimer = null; }
            window.__GALAXY_PENDING__ = false;
            window.__GALAXY_ENTER_ERR__ = window.__GALAXY_ENTER_ERR__ || "timeout waiting for galaxy module";
          }
        };
        window.__GALAXY_ON_BOOT__ = function () { try { tickWait(); } catch (e) {} };
        tickWait();
        if (!galaxyTransitioning && !galaxyWaitTimer) galaxyWaitTimer = setInterval(tickWait, 50);
      }
      function enterGalaxySpace(source) {
        try { if (window.__NOEL_ROOM_PHOTOS__) applyRoomPhotos(window.__NOEL_ROOM_PHOTOS__); } catch (_) {}
        if (galaxyEntered || isTeleporting || galaxyTransitioning) return;
        galaxyEntered = true;
        window.__GALAXY_ENTER_SOURCE__ = source || "bike";
        if (wsConnected) sendBikeMessage({ type: "enter_galaxy" });
        if (tryBootGalaxy()) {
          galaxyTransitioning = true;
          requestAnimationFrame(function () { beginGalaxyTransition(source); });
        } else {
          waitForGalaxyModule(source);
        }
      }

      function triggerDimensionWarp(targetWorld, notifyServer = true) {
        if (isTeleporting || activeWorld === targetWorld) return;
        isTeleporting = true;
        bikeAutoDriving = false;
        updateBikeUI();

        warpFlash.classList.add("active");
        setTimeout(() => {
          activeWorld = targetWorld;
          document.body.classList.toggle("world2", activeWorld === 2);
          if (window.NoelJourneyUI) window.NoelJourneyUI.setWorld(activeWorld);
          if (targetWorld === 2) {
            world1Group.visible = false;
            world2Group.visible = true;
            atmoApplyDimension(2);

            // Xuống xe an toàn tại Đảo Thiên Hà Pha Lê
            const wasDriver = mySeat === "driver";
            mySeat = null;
            activeChar.userData.bikeSeat = null;
            bikeState.driver = null;
            bikeState.passenger = null;
            bikeState.driving = false;
            bikeState.world = 2;

            const spawnX = wasDriver ? -1.4 : myGender === "female" ? 1.4 : -1.4;
            activeChar.position.set(spawnX, 0, -10.5);
            activeChar.userData.rot = 0;
            activeChar.rotation.y = 0;
            resolveCollisions(activeChar.position, PLAYER_RADIUS);

            targetCamYaw = Math.PI;
            camYaw = Math.PI;
            targetCamPitch = 0.28;
            targetCamDist = 5.8;

            if (notifyServer) {
              sendBikeMessage({ type: "bike_progress", progress: 1, driving: false, world: 2 });
              sendBikeMessage({ type: "bike_sit", seat: "none" });
            }
            showToast("✨ Chào mừng tới Đảo Thiên Hà Pha Lê — cổng trở về nằm phía sau bạn!", 4800);
          } else {
            world2Group.visible = false;
            world1Group.visible = true;
            atmoApplyDimension(1);

            // Reset xe về mái hiên Đại Lâu Đài và đưa nhân vật về sân biệt thự
            bikeProgress = 0;
            bikeTargetProgress = 0;
            bikeDriveElapsed = 0;
            const p0 = roadCurve.getPoint(0);
            const t0 = roadCurve.getTangent(0);
            p0.y = terrainHeightAt(p0.x, p0.z) + 0.05;
            bikeGroup.position.copy(p0);
            bikeGroup.rotation.y = Math.atan2(t0.x, t0.z);
            bikeGroup.rotation.x = -Math.atan2(t0.y, Math.hypot(t0.x, t0.z) || 1) * 0.85;

            activeChar.position.set(4.5, 0, -35.5);
            activeChar.userData.rot = Math.PI;
            resolveCollisions(activeChar.position, PLAYER_RADIUS);
            targetCamYaw = 0;
            camYaw = 0;
            targetCamDist = 5.4;
            showToast("❄️ Đã trở về Làng Giáng Sinh Tuyết Rơi!", 3500);
          }

          // Snap camera ngay sau khi dịch chuyển để không fly-in xuyên thế giới
          {
            const hd = Math.cos(targetCamPitch) * targetCamDist;
            const vd = Math.sin(targetCamPitch) * targetCamDist;
            camPosCurrent.set(
              activeChar.position.x + Math.sin(targetCamYaw) * hd,
              activeChar.position.y + 1.45 + vd,
              activeChar.position.z + Math.cos(targetCamYaw) * hd
            );
            camLookCurrent.set(activeChar.position.x, activeChar.position.y + 1.45, activeChar.position.z);
            camera.position.copy(camPosCurrent);
            camera.lookAt(camLookCurrent);
          }

          portalCooldownUntil = performance.now() + 2600;
          updateBikeUI();
          sendLocalState(true);

          setTimeout(() => {
            warpFlash.classList.remove("active");
            isTeleporting = false;
            updateBikeUI();
          }, 380);
        }, 420);
      }

      btnBikeDrive.addEventListener("pointerdown", (e) => { e.stopPropagation(); if (e.pointerType === "touch") enterMobileLandscapeFullscreen(); });
      btnBikeDrive.addEventListener("click", (e) => { e.stopPropagation(); sitOnBike("driver"); });

      btnBikePass.addEventListener("pointerdown", (e) => { e.stopPropagation(); if (e.pointerType === "touch") enterMobileLandscapeFullscreen(); });
      btnBikePass.addEventListener("click", (e) => { e.stopPropagation(); sitOnBike("passenger"); });

      btnAutodrive.addEventListener("pointerdown", (e) => { e.stopPropagation(); if (e.pointerType === "touch") enterMobileLandscapeFullscreen(); });
      btnAutodrive.addEventListener("click", (e) => { e.stopPropagation(); startAutoDrive(); });

      btnDismount.addEventListener("pointerdown", (e) => { e.stopPropagation(); if (e.pointerType === "touch") enterMobileLandscapeFullscreen(); });
      btnDismount.addEventListener("click", (e) => { e.stopPropagation(); dismountBike(); });
      if (btnStop) { btnStop.addEventListener("pointerdown", (e) => { e.stopPropagation(); if (e.pointerType === "touch") enterMobileLandscapeFullscreen(); }); btnStop.addEventListener("click", (e) => { e.stopPropagation(); pauseAutoDrive(); }); }

      if (journeyBtnEl) {
        journeyBtnEl.addEventListener("pointerdown", (e) => { e.stopPropagation(); if (e.pointerType === "touch") enterMobileLandscapeFullscreen(); });
        journeyBtnEl.addEventListener("click", (e) => { e.stopPropagation(); if (hikeActive) stopHike(false); else startHike(); });
      }
      updateJourneyButton();

      function chooseCharacter(gender) {
        enterMobileLandscapeFullscreen();
        if (roomBlocked || gameStarted) return;
        enterGameAs(gender, true);
      }

      btnNam.addEventListener("click", () => chooseCharacter("male"));
      btnNu.addEventListener("click", () => chooseCharacter("female"));

      // =========================================================================
      // 13. INPUT CONTROLS
      // =========================================================================
      const keys = {};
      window.addEventListener("keydown", (e) => {
        keys[e.code] = true;
        if (hikeActive && (e.code === "KeyW" || e.code === "KeyA" || e.code === "KeyS" || e.code === "KeyD" || e.code === "ArrowUp" || e.code === "ArrowDown" || e.code === "ArrowLeft" || e.code === "ArrowRight" || e.code === "Space")) {
          stopHike(true);
        }
        if (e.code === "Space" && gameStarted) triggerJump();
        if (e.code === "KeyC" && gameStarted && !e.repeat) setSitting(!isSitting);
        if (e.code.startsWith("Arrow") || e.code === "Space") e.preventDefault();
      });
      window.addEventListener("keyup", (e) => {
        keys[e.code] = false;
      });
      window.addEventListener("blur", () => {
        for (const k in keys) keys[k] = false;
      });

      // User feedback: đi bộ chậm/thong thả hơn; xe tự lái nhanh gấp ~3× (đường dài ~1km trong 60s).
      const WALK_SPEED = 3.4;
      const RUN_SPEED = 4.8;
      const CROUCH_SPEED = 1.5;

      let dragging = false;
      let lastX = 0;
      let lastY = 0;
      let autoRun = false;
      let isSitting = false;
      let joyPointerId = null;
      let joyFwd = 0;
      let joySide = 0;
      const orbitTouches = new Map();
      let lastPinchDist = null;
      const canvasEl = renderer.domElement;

      const hudControls = document.getElementById("hud-controls");
      const hudRight = document.getElementById("hud-right");
      const autoRunBtn = document.getElementById("auto-run-btn");
      const sitBtn = document.getElementById("sit-btn");
      const jumpBtn = document.getElementById("jump-btn");
      const joyBase = document.getElementById("joy-base");
      const joyKnob = document.getElementById("joy-knob");

      function setAutoRun(state) {
        if (state) stopHike(true);
        autoRun = state;
        autoRunBtn.classList.toggle("active", autoRun);
        if (autoRun && isSitting) setSitting(false);
      }

      function setSitting(state) {
        if (state) stopHike(true);
        isSitting = state;
        sitBtn.classList.toggle("active", isSitting);
        if (isSitting && autoRun) setAutoRun(false);
      }

      function triggerJump() {
        if (!gameStarted) return;
        const u = activeChar.userData;
        if (isSitting) setSitting(false);
        const groundY = getGroundHeight(activeChar.position.x, activeChar.position.z);
        if (activeChar.position.y <= groundY + 0.04 && (u.velY || 0) <= 0) {
          u.velY = 6.5;
          spawnFootPuff(activeChar.position.x, activeChar.position.z);
        }
      }

      autoRunBtn.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
        if (e.pointerType === "touch") enterMobileLandscapeFullscreen();
      });
      autoRunBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (!gameStarted) return;
        setAutoRun(!autoRun);
      });

      sitBtn.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
        if (e.pointerType === "touch") enterMobileLandscapeFullscreen();
      });
      sitBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (!gameStarted) return;
        setSitting(!isSitting);
      });

      jumpBtn.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
        if (e.pointerType === "touch") enterMobileLandscapeFullscreen();
        triggerJump();
      });

      function updateJoystick(clientX, clientY) {
        const rect = joyBase.getBoundingClientRect();
        const cx = rect.left + rect.width * 0.5;
        const cy = rect.top + rect.height * 0.5;
        const maxR = rect.width * 0.36;
        let dx = clientX - cx;
        let dy = clientY - cy;
        const dist = Math.hypot(dx, dy);
        if (dist > maxR) {
          dx = (dx / dist) * maxR;
          dy = (dy / dist) * maxR;
        }
        joyKnob.style.transform = `translate(${dx}px, ${dy}px)`;
        const norm = Math.min(dist, maxR) / maxR;
        if (dist > 4) {
          joySide = (dx / Math.max(dist, 1)) * norm;
          joyFwd = (-dy / Math.max(dist, 1)) * norm;
        } else {
          joyFwd = 0;
          joySide = 0;
        }
      }

      function resetJoystick() {
        joyPointerId = null;
        joyFwd = 0;
        joySide = 0;
        joyBase.classList.remove("dragging");
        joyKnob.style.transform = "translate(0px, 0px)";
      }

      joyBase.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
        if (!gameStarted) return;
        if (hikeActive) stopHike(true);
        if (e.pointerType === "touch") enterMobileLandscapeFullscreen();
        if (autoRun) setAutoRun(false);
        joyPointerId = e.pointerId;
        joyBase.classList.add("dragging");
        joyBase.setPointerCapture(e.pointerId);
        updateJoystick(e.clientX, e.clientY);
      });
      joyBase.addEventListener("pointermove", (e) => {
        e.stopPropagation();
        if (e.pointerId !== joyPointerId || !gameStarted) return;
        updateJoystick(e.clientX, e.clientY);
      });
      const stopJoy = (e) => {
        e.stopPropagation();
        if (e.pointerId === joyPointerId) resetJoystick();
      };
      joyBase.addEventListener("pointerup", stopJoy);
      joyBase.addEventListener("pointercancel", stopJoy);

      function updatePinch() {
        if (orbitTouches.size === 2) {
          const pts = Array.from(orbitTouches.values());
          const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          if (lastPinchDist !== null) {
            if (isRidingAutoNow()) rideOrbitDistT = Math.max(4.2, Math.min(13.0, rideOrbitDistT - (d - lastPinchDist) * 0.012));
            else targetCamDist = Math.max(3.2, Math.min(11.0, targetCamDist - (d - lastPinchDist) * 0.015));
          }
          lastPinchDist = d;
        } else {
          lastPinchDist = null;
        }
      }

      canvasEl.addEventListener("pointerdown", (e) => {
        if (!gameStarted) return;
        if (e.pointerType === "touch") {
          enterMobileLandscapeFullscreen();
          canvasEl.setPointerCapture(e.pointerId);
          orbitTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
          updatePinch();
          return;
        }
        canvasEl.setPointerCapture(e.pointerId);
        dragging = true;
        lastX = e.clientX;
        lastY = e.clientY;
      });

      canvasEl.addEventListener("pointermove", (e) => {
        if (!gameStarted) return;
        if (e.pointerType === "touch") {
          if (orbitTouches.has(e.pointerId)) {
            const prev = orbitTouches.get(e.pointerId);
            const dx = e.clientX - prev.x;
            const dy = e.clientY - prev.y;
            orbitTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
            if (orbitTouches.size === 1) {
              if (isRidingAutoNow()) { rideOrbitYawT -= dx * 0.007; rideOrbitPitchT = Math.max(-0.5, Math.min(0.85, rideOrbitPitchT + dy * 0.0055)); }
              else { targetCamYaw -= dx * 0.0065; targetCamPitch = Math.max(-0.55, Math.min(0.92, targetCamPitch + dy * 0.005)); }
            } else {
              updatePinch();
            }
          }
          return;
        }
        if (!dragging) return;
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        lastX = e.clientX;
        lastY = e.clientY;
        if (isRidingAutoNow()) { rideOrbitYawT -= dx * 0.006; rideOrbitPitchT = Math.max(-0.5, Math.min(0.85, rideOrbitPitchT + dy * 0.0045)); }
        else { targetCamYaw -= dx * 0.0055; targetCamPitch = Math.max(-0.55, Math.min(0.92, targetCamPitch + dy * 0.0045)); }
      });

      const stopDrag = (e) => {
        if (e && orbitTouches.has(e.pointerId)) {
          orbitTouches.delete(e.pointerId);
          updatePinch();
        }
        if (!e || e.pointerType !== "touch") {
          dragging = false;
        }
      };
      canvasEl.addEventListener("pointerup", stopDrag);
      canvasEl.addEventListener("pointercancel", stopDrag);

      canvasEl.addEventListener(
        "wheel",
        (e) => {
          if (!gameStarted) return;
          if (isRidingAutoNow()) rideOrbitDistT = Math.max(4.2, Math.min(13.0, rideOrbitDistT + e.deltaY * 0.004));
          else targetCamDist = Math.max(3.2, Math.min(11.0, targetCamDist + e.deltaY * 0.004));
          e.preventDefault();
        },
        { passive: false }
      );

      function syncViewport() {
        const w = window.innerWidth;
        const h = window.innerHeight;
        if (w <= 0 || h <= 0) return;
        renderer.setSize(w, h);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      }

      window.addEventListener("resize", syncViewport);
      window.addEventListener("orientationchange", () => {
        syncViewport();
        setTimeout(syncViewport, 150);
        setTimeout(syncViewport, 350);
      });

      // =========================================================================
      // 14. ANIMATION & MOVEMENT
      // =========================================================================
      function lerpAngle(a, b, t) {
        const diff = ((((b - a + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;
        return a + diff * t;
      }

      function animateCharacter(char, dt, t, speedNorm, isHighlighted) {
        const u = char.userData;
        if (u.bikeSeat) {
          const isDrv = u.bikeSeat === "driver";
          u.hips.position.y = isDrv ? 0.56 : 0.60;
          u.torso.rotation.x = isDrv ? 0.22 : 0.14;
          u.torso.rotation.y = 0;
          u.legs[0].rotation.x = isDrv ? -0.82 : -0.88;
          u.legs[1].rotation.x = isDrv ? -0.82 : -0.88;
          u.legs[0].rotation.z = isDrv ? -0.22 : -0.24;
          u.legs[1].rotation.z = isDrv ? 0.22 : 0.24;
          u.arms[0].rotation.x = isDrv ? -1.08 : -0.84;
          u.arms[1].rotation.x = isDrv ? -1.08 : -0.84;
          u.arms[0].rotation.z = isDrv ? -0.14 : -0.10;
          u.arms[1].rotation.z = isDrv ? 0.14 : 0.10;
          u.head.rotation.z = 0;
          u.scarfTail.rotation.x = 0.25 + (bikeAutoDriving ? 0.65 : 0.05) + Math.sin(t * 9) * (bikeAutoDriving ? 0.12 : 0.02);
          u.scarfTail.rotation.z = Math.sin(t * 4) * 0.05;
          return;
        }

        const mv = u.moveBlend;
        const sit = u.sitBlend || 0;
        const groundY = getGroundHeight(char.position.x, char.position.z);
        const air = Math.min(1, Math.max(0, (char.position.y - groundY - 0.04)) * 1.4);

        const walkSwing = Math.sin(u.phase) * (0.58 + speedNorm * 0.22) * mv * (1 - air * 0.65) * (1 - sit * 0.55);
        const sitLegAngle = -1.22 * sit;
        const airLegTuck = 0.28 * air;
        u.legs[0].rotation.x = walkSwing + sitLegAngle + airLegTuck;
        u.legs[1].rotation.x = -walkSwing + sitLegAngle - airLegTuck * 0.6;
        u.legs[0].rotation.z = -0.13 * sit;
        u.legs[1].rotation.z = 0.13 * sit;

        const armSwing = Math.sin(u.phase) * (0.48 + speedNorm * 0.2) * mv * (1 - air * 0.5) * (1 - sit * 0.6);
        const sitArmAngle = -0.62 * sit;
        const airArmLift = -0.42 * air;
        u.arms[0].rotation.x = -armSwing + sitArmAngle + airArmLift;
        u.arms[1].rotation.x = armSwing + sitArmAngle + airArmLift;

        const idleBreath = Math.sin(t * 2.3 + (char === charNu ? 1.2 : 0)) * 0.014;
        const stepBounce = Math.abs(Math.sin(u.phase)) * 0.055 * mv * (1 - air) * (1 - sit);
        u.hips.position.y = 0.68 - 0.34 * sit + stepBounce + idleBreath * (1 - mv);

        u.torso.rotation.x = mv * (0.06 + speedNorm * 0.08) * (1 - sit) + 0.14 * sit;
        u.torso.rotation.y = Math.sin(u.phase) * 0.045 * mv * (1 - sit);

        u.scarfTail.rotation.x = 0.08 + mv * 0.35 + air * 0.25 + Math.sin(t * 4.5 + u.phase) * (0.04 + 0.08 * mv);
        u.scarfTail.rotation.z = Math.sin(t * 2.1) * 0.05;

        if (!gameStarted && isHighlighted) {
          u.arms[1].rotation.x = -1.9 + Math.sin(t * 6.5) * 0.25;
          u.arms[1].rotation.z = 0.35;
          u.head.rotation.z = Math.sin(t * 3.0) * 0.06;
        } else {
          u.arms[0].rotation.z = -0.16 - 0.18 * air;
          u.arms[1].rotation.z = 0.16 + 0.18 * air;
          u.head.rotation.z = 0;
        }

        u.blinkTimer -= dt;
        let eyeScaleY = 1;
        if (u.blinkTimer <= 0) {
          if (u.blinkTimer > -0.12) eyeScaleY = 0.12;
          else u.blinkTimer = 2.4 + Math.random() * 3.2;
        }
        u.leftEye.scale.y = eyeScaleY;
        u.rightEye.scale.y = eyeScaleY;
      }

      const _bikePt = new T.Vector3();
      const _bikeTan = new T.Vector3();
      function placeCharOnBike(char, seat) {
        const zOff = seat === "driver" ? 0.12 : -0.44;
        const yOff = seat === "driver" ? 0.22 : 0.29;
        const rot = bikeGroup.rotation.y;
        char.position.set(
          bikeGroup.position.x + Math.sin(rot) * zOff,
          bikeGroup.position.y + yOff,
          bikeGroup.position.z + Math.cos(rot) * zOff
        );
        char.userData.rot = rot;
        char.rotation.y = rot;
      }

      function updateBikeAndRiders(dt, t) {
        if (activeWorld !== 1) return;
        if (journey.started) {
          const elapsed = journeyElapsedNow();
          bikeDriveElapsed = elapsed / 1000;
          bikeProgress = J_RAMP(elapsed / (journey.durationMs || 60000));
          if (journey.completed) bikeProgress = Math.max(0.995, bikeProgress);
          const runningNow = !!journey.running && !journey.completed;
          bikeState.driving = runningNow;
          bikeAutoDriving = runningNow && (mySeat === "driver" || mySeat === "passenger");
          if (!galaxyEntered && activeWorld === 1 && (mySeat === "driver" || mySeat === "passenger") && (journey.completed || bikeProgress >= TUNNEL.tEnd - 0.002)) enterGalaxySpace("ride");
        } else if (mySeat !== "driver" && bikeState.driving && !wsConnected) {
          bikeProgress += (bikeTargetProgress - bikeProgress) * (1 - Math.exp(-12 * dt));
        }
        roadCurve.getPointAt(Math.max(0, Math.min(1, bikeProgress)), _bikePt);
        roadCurve.getTangentAt(Math.max(0, Math.min(1, bikeProgress)), _bikeTan);
        _bikePt.y = terrainHeightAt(_bikePt.x, _bikePt.z) + 0.05;
        bikeGroup.position.copy(_bikePt);
        bikeGroup.rotation.y = Math.atan2(_bikeTan.x, _bikeTan.z);
        const _bikeHoriz = Math.hypot(_bikeTan.x, _bikeTan.z) || 1;
        bikeGroup.rotation.x = -Math.atan2(_bikeTan.y, _bikeHoriz) * 0.85;
        if (bikeAutoDriving || bikeState.driving) {
          const wheelSpin = dt * 24;
          bikeWheels[0].rotation.x += wheelSpin; bikeWheels[1].rotation.x += wheelSpin;
        }
        if (mySeat) placeCharOnBike(activeChar, mySeat);
        const peerGender = myGender === "male" ? "female" : "male";
        if (remoteChar && remoteChar.visible) {
          if (bikeState.driver === peerGender) { remoteChar.userData.bikeSeat = "driver"; placeCharOnBike(remoteChar, "driver"); }
          else if (bikeState.passenger === peerGender) { remoteChar.userData.bikeSeat = "passenger"; placeCharOnBike(remoteChar, "passenger"); }
          else remoteChar.userData.bikeSeat = null;
        }
      }

      function updatePlayer(dt, t) {
        if (hikeActive) {
          hikeElapsed += dt;
          const k = Math.min(1, hikeElapsed / hikeDuration);
          hikeProgress = hikeStartT + (1 - hikeStartT) * k;
          routePointAt(hikeProgress, _hikePt);
          routeTangentAt(hikeProgress, _hikeTan);
          const hrot = Math.atan2(_hikeTan.x, _hikeTan.z);
          const hg = terrainHeightAt(_hikePt.x, _hikePt.z);
          activeChar.position.set(_hikePt.x, hg, _hikePt.z);
          const u = activeChar.userData;
          u.rot = hrot;
          activeChar.rotation.y = hrot;
          const pace = ((1 - hikeStartT) * ROUTE_LENGTH_2D) / Math.max(1, hikeDuration);
          u.phase += dt * pace * 2.9;
          u.moveBlend = Math.min(1, u.moveBlend + dt * 8);
          u.lastSpeedNorm = 0.55;
          if (!dragging && orbitTouches.size === 0) {
            targetCamYaw = lerpAngle(targetCamYaw, hrot + Math.PI, 1 - Math.exp(-4.2 * dt));
            targetCamPitch += (0.2 - targetCamPitch) * (1 - Math.exp(-2.5 * dt));
            const wantDist = isTunnelT(hikeProgress) ? 3.4 : 6.4;
            targetCamDist += (wantDist - targetCamDist) * (1 - Math.exp(-2.5 * dt));
          }
          animateCharacter(activeChar, dt, t, 0.55, false);
          sendLocalState(false);
          if (k >= 1) {
            hikeActive = false;
            updateJourneyButton();
          }
          return;
        }
        if (mySeat) {
          animateCharacter(activeChar, dt, t, 0, false);
          sendLocalState(false);
          return;
        }
        const u = activeChar.userData;
        u.velY = u.velY || 0;
        u.sitBlend = u.sitBlend || 0;
        u.sitBlend += ((isSitting ? 1 : 0) - u.sitBlend) * (1 - Math.exp(-10 * dt));

        if (keys.KeyQ) targetCamYaw += dt * 1.9;
        if (keys.KeyE) targetCamYaw -= dt * 1.9;

        const keyFwd = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0);
        const keySide = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0);
        if (autoRun && keyFwd < 0) setAutoRun(false);

        const fwdInput = keyFwd + joyFwd + (autoRun && keyFwd === 0 && joyFwd === 0 ? 1 : 0);
        const sideInput = keySide + joySide;
        const sprinting = !!(keys.ShiftLeft || keys.ShiftRight || autoRun) && !isSitting;

        const sinY = Math.sin(camYaw);
        const cosY = Math.cos(camYaw);
        let moveX = -sinY * fwdInput + cosY * sideInput;
        let moveZ = -cosY * fwdInput - sinY * sideInput;
        const len = Math.hypot(moveX, moveZ);

        let speedNorm = 0;
        if (len > 0.001) {
          moveX /= len;
          moveZ /= len;
          const speed = isSitting ? CROUCH_SPEED : sprinting ? RUN_SPEED : WALK_SPEED;
          speedNorm = isSitting ? 0.25 : sprinting ? 1 : 0.35;
          const totalMove = speed * dt;

          const substeps = Math.max(1, Math.ceil(totalMove / 0.14));
          const stepDist = totalMove / substeps;
          for (let s = 0; s < substeps; s++) {
            activeChar.position.x += moveX * stepDist;
            activeChar.position.z += moveZ * stepDist;
            resolveCollisions(activeChar.position, PLAYER_RADIUS);
          }

          const desiredRot = Math.atan2(moveX, moveZ);
          u.rot = lerpAngle(u.rot, desiredRot, 1 - Math.exp(-14 * dt));
          u.phase += totalMove * (sprinting ? 2.4 : 3.2);
          u.moveBlend = Math.min(1, u.moveBlend + dt * 9);

          if (!dragging && orbitTouches.size === 0 && sideInput !== 0) {
            targetCamYaw -= sideInput * dt * 0.65;
          }
        } else {
          u.moveBlend = Math.max(0, u.moveBlend - dt * 9);
        }

        // Ground height & jump physics (climbs snow hills smoothly, never clips inside)
        const groundY = getGroundHeight(activeChar.position.x, activeChar.position.z);
        if (activeChar.position.y > groundY + 0.04 || u.velY > 0) {
          u.velY -= 18.5 * dt;
          activeChar.position.y += u.velY * dt;
          if (activeChar.position.y <= groundY) {
            activeChar.position.y = groundY;
            u.velY = 0;
            spawnFootPuff(activeChar.position.x, activeChar.position.z);
          }
        } else {
          activeChar.position.y = groundY;
          u.velY = 0;
          if (len > 0.001) {
            stepTimer -= dt * (sprinting ? 1.8 : 0.9);
            if (stepTimer <= 0) {
              stepTimer = 0.26;
              spawnFootPuff(activeChar.position.x, activeChar.position.z);
            }
          }
        }

        activeChar.rotation.y = u.rot;
        u.lastSpeedNorm = speedNorm;
        animateCharacter(activeChar, dt, t, speedNorm, false);
        updateBikeUI();
        sendLocalState(false);

        // Round 8: đi bộ qua khỏi cửa ra của hầm băng cũng bước vào Thiên hà tình yêu
        if (activeWorld === 1 && !isTeleporting && !galaxyEntered) {
          const _riExit = nearestRoute(activeChar.position.x, activeChar.position.z);
          if (_riExit.t >= TUNNEL.tEnd - 0.002 && _riExit.d < 5.0) enterGalaxySpace("walk");
        }
      }

      function updateRemotePlayer(dt, t) {
        if (!remoteChar || !remoteChar.visible) return;
        if (remoteChar.userData.bikeSeat) {
          animateCharacter(remoteChar, dt, t, 0, false);
          return;
        }
        if (!remoteTarget.hasData) return;
        const u = remoteChar.userData;
        const smoothPos = 1 - Math.exp(-16 * dt);
        const smoothAnim = 1 - Math.exp(-14 * dt);

        // Light dead-reckoning (clamped to <= 120ms) for silky motion on weak devices / Wi-Fi jitter
        const ageSec = Math.min(0.12, Math.max(0, (performance.now() - remoteTarget.lastPacketMs) * 0.001));
        const predX = remoteTarget.x + remoteTarget.vx * ageSec;
        const predZ = remoteTarget.z + remoteTarget.vz * ageSec;

        remoteChar.position.x += (predX - remoteChar.position.x) * smoothPos;
        remoteChar.position.y += (remoteTarget.y - remoteChar.position.y) * smoothPos;
        remoteChar.position.z += (predZ - remoteChar.position.z) * smoothPos;

        u.rot = lerpAngle(u.rot, remoteTarget.rot, smoothAnim);
        remoteChar.rotation.y = u.rot;

        // Smooth phase progression so limb animation stays fluid between packets
        if (remoteTarget.moveBlend > 0.05) {
          u.phase += dt * (remoteTarget.speedNorm > 0.6 ? 15.0 : 12.8) * remoteTarget.moveBlend;
          const phaseDiff = remoteTarget.phase - u.phase;
          if (Math.abs(phaseDiff) > 2.0) u.phase = remoteTarget.phase;
          else u.phase += phaseDiff * smoothAnim * 0.5;
        } else {
          u.phase = remoteTarget.phase;
        }
        u.moveBlend += (remoteTarget.moveBlend - u.moveBlend) * smoothAnim;
        u.sitBlend = (u.sitBlend || 0) + (remoteTarget.sitBlend - (u.sitBlend || 0)) * smoothAnim;

        animateCharacter(remoteChar, dt, t, remoteTarget.speedNorm, false);
      }

      // =========================================================================
      // 14B. HÀNH TRÌNH HUD: STAGE, PROGRESS, TIMER, MINIMAP, STAGE BANNER
      // =========================================================================
      function formatJourneyClock(sec) {
        const s = Math.max(0, Math.ceil(sec));
        const m = Math.floor(s / 60);
        const r = s % 60;
        return m + ":" + (r < 10 ? "0" : "") + r;
      }
      function showStageBanner(st) {
        if (!stageBannerEl) return;
        if (stageBannerTitleEl) stageBannerTitleEl.textContent = st.name;
        if (stageBannerSubEl) stageBannerSubEl.textContent = st.sub;
        stageBannerEl.classList.add("show");
        if (journeyBannerTimer) clearTimeout(journeyBannerTimer);
        journeyBannerTimer = setTimeout(() => {
          stageBannerEl.classList.remove("show");
          journeyBannerTimer = null;
        }, 2900);
      }
      // ===== Round 6: minimap "sống" vẽ bằng CANVAS OVERLAY riêng (không đụng SVG/DOM tĩnh) =====
      // Lý do: mọi thay đổi left/top/--mm-rot/strokeDashoffset trên chấm/vòng trong lớp map SVG đều làm
      // Chrome repaint lại toàn bộ huy hiệu (nhiều filter) ~vài chục ms/lần → tụt FPS & giật.
      // Canvas 2D nhỏ (190 px, phủ lên map) vẽ chấm vàng + ngọc đỏ + đuôi sáng + mũi tên + vòng tiến độ mỗi frame
      // rất rẻ; map SVG bên dưới đứng yên (máy yếu còn tắt animation) → không repaint.
      const _mmLiveCache = { sprite: null, spriteS: 0, arcGrad: null, arcS: 0, W: 0 };
      function mmBuildMarkerSprite(S) {
        const u = S / 100;
        const Wc = Math.ceil(46 * u), Hc = Math.ceil(24 * u);
        const cv = document.createElement("canvas"); cv.width = Wc; cv.height = Hc;
        const c = cv.getContext("2d");
        c.translate(28 * u, 12 * u); // origin = chấm xe; +x = hướng đi
        // đuôi sáng phía sau
        const tg = c.createLinearGradient(-28 * u, 0, -3 * u, 0);
        tg.addColorStop(0, "rgba(190,227,255,0)"); tg.addColorStop(0.5, "rgba(214,238,255,0.5)"); tg.addColorStop(1, "rgba(255,255,255,0.95)");
        c.fillStyle = tg;
        c.beginPath(); c.ellipse(-12 * u, 0, 14 * u, 2.7 * u, 0, 0, 6.2832); c.fill();
        // mũi tên hướng đi
        c.save(); c.shadowColor = "rgba(246,210,139,0.95)"; c.shadowBlur = 4 * u; c.fillStyle = "#fff7e6";
        c.beginPath(); c.moveTo(15 * u, 0); c.lineTo(6.4 * u, -4 * u); c.lineTo(6.4 * u, 4 * u); c.closePath(); c.fill(); c.restore();
        // quầng vàng
        const halo = c.createRadialGradient(0, 0, 1 * u, 0, 0, 13 * u);
        halo.addColorStop(0, "rgba(255,224,150,0.55)"); halo.addColorStop(0.5, "rgba(246,210,139,0.22)"); halo.addColorStop(1, "rgba(246,210,139,0)");
        c.fillStyle = halo; c.beginPath(); c.arc(0, 0, 13 * u, 0, 6.2832); c.fill();
        // đèn vàng + viền tối
        const bg = c.createRadialGradient(-2 * u, -2 * u, 0.4 * u, 0, 0, 7.8 * u);
        bg.addColorStop(0, "#fffdf6"); bg.addColorStop(0.32, "#ffe8b4"); bg.addColorStop(0.64, "#f6d28b"); bg.addColorStop(1, "#8a5f2a");
        c.fillStyle = bg; c.beginPath(); c.arc(0, 0, 7.3 * u, 0, 6.2832); c.fill();
        c.strokeStyle = "rgba(4,10,24,0.92)"; c.lineWidth = 1.5 * u; c.beginPath(); c.arc(0, 0, 7.8 * u, 0, 6.2832); c.stroke();
        // ngọc đỏ
        const gg = c.createRadialGradient(-1.6 * u, -1.6 * u, 0.3 * u, 0, 0, 3.7 * u);
        gg.addColorStop(0, "#ffe3dc"); gg.addColorStop(0.45, "#f07a66"); gg.addColorStop(1, "#7a1a1a");
        c.fillStyle = gg; c.beginPath(); c.arc(0, 0, 3.3 * u, 0, 6.2832); c.fill();
        return cv;
      }
      function drawMinimapLive(progress, tSec) {
        if (!minimapPathPts || minimapPathPts.length < 2) return;
        const mapEl = document.querySelector("#minimap .minimap-map");
        if (!mapEl) return;
        const Wd = mapEl.clientWidth || 190;
        if (Wd < 20) return;
        let cv = document.getElementById("mm-live-canvas");
        if (!cv) {
          cv = document.createElement("canvas");
          cv.id = "mm-live-canvas";
          cv.style.cssText = "position:absolute;inset:0;width:100%;height:100%;z-index:8;pointer-events:none;border-radius:50%;display:block;";
          mapEl.appendChild(cv);
        }
        const S = Math.round(Wd * 2);
        if (cv.width !== S) { cv.width = S; cv.height = S; }
        const ctx = cv.getContext("2d");
        if (!ctx) return;
        const u = S / 100, p = Math.max(0, Math.min(1, progress));
        ctx.clearRect(0, 0, S, S);
        // vòng tiến độ vàng (gradient cache theo S)
        if (_mmLiveCache.arcS !== S) {
          const g = ctx.createLinearGradient(0, 0, S, S);
          g.addColorStop(0, "#fff0c8"); g.addColorStop(0.5, "#f6d28b"); g.addColorStop(1, "#c9974e");
          _mmLiveCache.arcGrad = g; _mmLiveCache.arcS = S; _mmLiveCache.W = Wd;
        }
        ctx.save();
        ctx.lineCap = "round"; ctx.lineWidth = 1.35 * u; ctx.strokeStyle = _mmLiveCache.arcGrad;
        ctx.beginPath();
        ctx.arc(S / 2, S / 2, 48.6 * u, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.0005, p));
        ctx.stroke();
        ctx.restore();
        // chấm xe (sprite cache: đuôi + mũi tên + quầng + đèn + ngọc)
        if (_mmLiveCache.spriteS !== S) { _mmLiveCache.sprite = mmBuildMarkerSprite(S); _mmLiveCache.spriteS = S; }
        const n = minimapPathPts.length - 1;
        const f = p * n, i0 = Math.floor(f), i1 = Math.min(n, i0 + 1), fr = f - i0;
        const A = minimapPathPts[i0], B = minimapPathPts[i1];
        const x = (A[0] + (B[0] - A[0]) * fr) * u, y = (A[1] + (B[1] - A[1]) * fr) * u;
        const j0 = Math.max(0, i0 - 2), j1 = Math.min(n, i0 + 3);
        const ang = Math.atan2(minimapPathPts[j1][1] - minimapPathPts[j0][1], minimapPathPts[j1][0] - minimapPathPts[j0][0]);
        ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
        ctx.drawImage(_mmLiveCache.sprite, -28 * u, -12 * u);
        ctx.restore();
        // vòng pulse (không shadow)
        const pulse = (tSec * 0.42) % 1;
        if (pulse < 0.75) {
          ctx.save();
          ctx.globalAlpha = 0.5 * (1 - pulse / 0.75);
          ctx.strokeStyle = "rgba(246,210,139,0.85)"; ctx.lineWidth = 1.1 * u;
          ctx.beginPath(); ctx.arc(x, y, (7 + pulse * 10) * u, 0, 6.2832); ctx.stroke();
          ctx.restore();
        }
      }
      let hudLiveT = 0;
      function updateJourneyHud(dt, t) {
        // Minimap chỉ hiện khi đang ngồi trên xe ở thế giới 1 (body.bike-map).
        const onBike = !!gameStarted && activeWorld === 1 && !!mySeat;
        if (document.body.classList.contains("bike-map") !== onBike) document.body.classList.toggle("bike-map", onBike);
        // Trên bộ HUD + minimap đều ẩn → bỏ luôn cập nhật DOM/canvas mỗi frame (đỡ giật, đỡ GC)
        if (!onBike) { hudLiveT = 0; return; }
        const progress = Math.max(0, Math.min(1, bikeProgress));
        journeyProgress = progress;
        journeyStageIndex = routeStageIndex(progress);
        // Round 20: vẽ lại minimap ~16Hz thay vì mỗi frame → giảm CPU/GC khi tự lái
        hudLiveT += dt;
        if (hudLiveT >= 0.06) { hudLiveT = 0; drawMinimapLive(progress, t); }
      }

      // =========================================================================
      // 15. MAIN RENDER LOOP + ADAPTIVE PERFORMANCE SCALING
      // =========================================================================
      // ===== Round 5: gộp mesh TĨNH của world1 theo material (giảm mạnh draw call) =====
      // Giữ nguyên: bikeGroup (xe + bánh), portalFrame (vòng xoay + vortex shader), runeRing (portalOrbiters),
      // animatedSpinners (ngôi sao cây/lâu đài/gem), flames & sparks & halo của lửa trại, smoke, sprites/points/instanced.
      function mergeStaticWorldMeshes(root) {
        root.updateMatrixWorld(true);
        const excludedRoots = new Set();
        for (const sf of santaFlyers) if (sf && sf.g) excludedRoots.add(sf.g);
        if (bikeGroup) excludedRoots.add(bikeGroup);
        if (portalRings && portalRings.length && portalRings[0].parent) excludedRoots.add(portalRings[0].parent);
        for (const po of portalOrbiters) if (po && po.obj) excludedRoots.add(po.obj);
        for (const cf of campfires) {
          (cf.flames || []).forEach((f) => excludedRoots.add(f));
          (cf.sparks || []).forEach((sp) => sp && sp.mesh && excludedRoots.add(sp.mesh));
          if (cf.halo) excludedRoots.add(cf.halo);
        }
        for (const sp of smokePuffs) if (sp && sp.mesh) excludedRoots.add(sp.mesh);
        const exclMesh = new Set(animatedSpinners.filter(Boolean));
        const isExcluded = (o) => {
          if (exclMesh.has(o)) return true;
          let a = o;
          while (a && a !== root) { if (excludedRoots.has(a)) return true; a = a.parent; }
          return false;
        };
        const isAncestorVisible = (o) => {
          let a = o;
          while (a && a !== root) { if (!a.visible) return false; a = a.parent; }
          return true;
        };
        const buckets = new Map();
        root.traverse((o) => {
          if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh) return;
          if (!isAncestorVisible(o) || isExcluded(o)) return;
          if (o.renderOrder) return;
          const m = o.material;
          if (!m || Array.isArray(m)) return;
          if (!(m.isMeshStandardMaterial || m.isMeshBasicMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial)) return;
          if (m.isShaderMaterial || m.transparent || m.blending !== T.NormalBlending || m.opacity !== 1 || (m.alphaTest || 0) > 0) return;
          if (m.aoMap || m.lightMap) return;
          const g = o.geometry;
          if (!g || !g.attributes || !g.attributes.position) return;
          if (g.morphAttributes && Object.keys(g.morphAttributes).length) return;
          const hasNormal = !!g.attributes.normal, hasUv = !!g.attributes.uv, hasColor = !!g.attributes.color;
          if (m.map && !hasUv) return;
          if (m.isMeshStandardMaterial && !hasNormal) return;
          if (m.vertexColors && !hasColor) return;
          const key = [m.uuid, o.castShadow ? 1 : 0, o.receiveShadow ? 1 : 0, hasNormal ? 1 : 0, hasUv ? 1 : 0, hasColor ? 1 : 0].join("|");
          let b = buckets.get(key);
          if (!b) { b = { mat: m, cast: o.castShadow, receive: o.receiveShadow, hasNormal, hasUv, hasColor, meshes: [] }; buckets.set(key, b); }
          b.meshes.push(o);
        });
        let removed = 0, merged = 0, kept = 0;
        const v = new T.Vector3(), n = new T.Vector3(), nm = new T.Matrix3();
        for (const b of buckets.values()) {
          if (b.meshes.length < 2) { kept += b.meshes.length; continue; }
          let vCount = 0, iCount = 0;
          for (const o of b.meshes) {
            const g = o.geometry, pc = g.attributes.position.count;
            vCount += pc;
            iCount += g.index ? g.index.count : pc;
          }
          const posArr = new Float32Array(vCount * 3);
          const norArr = b.hasNormal ? new Float32Array(vCount * 3) : null;
          const uvArr = b.hasUv ? new Float32Array(vCount * 2) : null;
          const colArr = b.hasColor ? new Float32Array(vCount * 3) : null;
          const idxArr = new Uint32Array(iCount);
          let vo = 0, io = 0;
          for (const o of b.meshes) {
            const g = o.geometry, mw = o.matrixWorld, pos = g.attributes.position;
            nm.getNormalMatrix(mw);
            for (let i = 0; i < pos.count; i++) {
              v.fromBufferAttribute(pos, i).applyMatrix4(mw);
              posArr[(vo + i) * 3] = v.x; posArr[(vo + i) * 3 + 1] = v.y; posArr[(vo + i) * 3 + 2] = v.z;
              if (norArr) {
                n.fromBufferAttribute(g.attributes.normal, i).applyMatrix3(nm).normalize();
                norArr[(vo + i) * 3] = n.x; norArr[(vo + i) * 3 + 1] = n.y; norArr[(vo + i) * 3 + 2] = n.z;
              }
              if (uvArr) { const uv = g.attributes.uv; uvArr[(vo + i) * 2] = uv.getX(i); uvArr[(vo + i) * 2 + 1] = uv.getY(i); }
              if (colArr) { const c = g.attributes.color; colArr[(vo + i) * 3] = c.getX(i); colArr[(vo + i) * 3 + 1] = c.getY(i); colArr[(vo + i) * 3 + 2] = c.getZ(i); }
            }
            if (g.index) { const ix = g.index; for (let k = 0; k < ix.count; k++) idxArr[io + k] = ix.getX(k) + vo; io += ix.count; }
            else { for (let k = 0; k < pos.count; k++) idxArr[io + k] = k + vo; io += pos.count; }
            vo += pos.count;
          }
          const ng = new T.BufferGeometry();
          ng.setAttribute("position", new T.BufferAttribute(posArr, 3));
          if (norArr) ng.setAttribute("normal", new T.BufferAttribute(norArr, 3));
          if (uvArr) ng.setAttribute("uv", new T.BufferAttribute(uvArr, 2));
          if (colArr) ng.setAttribute("color", new T.BufferAttribute(colArr, 3));
          ng.setIndex(new T.BufferAttribute(idxArr, 1));
          ng.computeBoundingSphere();
          ng.computeBoundingBox();
          const mesh = new T.Mesh(ng, b.mat);
          mesh.castShadow = b.cast;
          mesh.receiveShadow = b.receive;
          mesh.name = "MergedStatic_" + b.meshes.length;
          for (const o of b.meshes) { if (o.parent) o.parent.remove(o); removed++; }
          root.add(mesh);
          merged++;
        }
        return { removed, merged, kept, buckets: buckets.size };
      }
      try { window.__MERGE_STATS__ = mergeStaticWorldMeshes(world1Group); } catch (e) { window.__MERGE_STATS__ = { error: String(e && e.message || e) }; }

      // ===== Round 8: "cửa sổ Thiên hà" ngay ngoài miệng hầm =====
      // Mặt phẳng phát sáng đặt cách cửa hầm ~4,2 m, chỉ hiện khi xe/người tới gần cửa ra: nhìn từ trong hầm
      // thấy thiên hà tình yêu (ảnh chụp từ chính cảnh Thiên hà lúc prewarm) ngay qua vòm hầm → chuyển cảnh
      // như bước xuyên qua cửa hầm vào vũ trụ, không gượng gạo. (Không phải cổng dịch chuyển; chỉ là khung cảnh.)
      (function buildGalaxyVista() {
        const exitP = routePointAt(TUNNEL.tEnd, new T.Vector3());
        const tan = routeTangentAt(TUNNEL.tEnd, new T.Vector3());
                        const pc = document.createElement("canvas"); pc.width = 512; pc.height = 320;
        const pg = pc.getContext("2d");
        pg.clearRect(0, 0, 512, 320);
        let sd = 1234567; const rnd = () => { sd = (sd * 1664525 + 1013904223) >>> 0; return sd / 4294967296; };
        // Round 20: cổng dịch chuyển = vòng ánh sáng trắng-bạc/cyan mềm, nền trong suốt (additive) → sáng & tự nhiên
        const cx = 256, cy = 166;
        let g0 = pg.createRadialGradient(cx, cy, 12, cx, cy, 172);
        g0.addColorStop(0, "rgba(240,248,255,0.16)"); g0.addColorStop(0.34, "rgba(200,228,255,0.10)"); g0.addColorStop(0.62, "rgba(160,200,255,0.055)"); g0.addColorStop(0.86, "rgba(140,180,255,0.015)"); g0.addColorStop(1, "rgba(120,160,255,0)");
        pg.fillStyle = g0; pg.fillRect(0, 0, 512, 320);
        pg.save(); pg.globalCompositeOperation = "lighter";
        const ringGlow = (rad, width, alpha, blur, rgb) => {
          pg.beginPath(); pg.arc(cx, cy, rad, 0, 6.2832);
          pg.strokeStyle = "rgba(" + rgb + "," + alpha + ")";
          pg.lineWidth = width; pg.shadowColor = "rgba(" + rgb + "," + Math.min(1, alpha * 1.35) + ")"; pg.shadowBlur = blur; pg.stroke();
        };
        ringGlow(112, 46, 0.11, 46, "205,232,255");
        ringGlow(112, 30, 0.14, 32, "215,236,255");
        ringGlow(112, 22, 0.16, 24, "220,238,255");
        ringGlow(112, 11, 0.42, 13, "255,255,255");
        ringGlow(112, 5, 0.95, 11, "255,255,255");
        ringGlow(112, 1.8, 1, 6, "255,255,255");
        // viền màu sáng tự nhiên: cyan mảnh phía trong, hồng phấn phía ngoài
        ringGlow(103, 2.2, 0.30, 9, "170,225,255");
        ringGlow(123, 2.0, 0.26, 9, "255,190,235");
        // tia sáng ngắn mềm toả ra ngoài
        for (let i = 0; i < 30; i++) {
          const a = (i / 30) * 6.2832 + rnd() * 0.10, r1 = 117 + rnd() * 4, r2 = 126 + rnd() * 14;
          const gr = pg.createLinearGradient(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1, cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
          gr.addColorStop(0, "rgba(255,255,255,0.34)"); gr.addColorStop(0.5, "rgba(215,235,255,0.10)"); gr.addColorStop(1, "rgba(190,220,255,0)");
          pg.strokeStyle = gr; pg.lineWidth = 0.9 + rnd() * 1.2;
          pg.beginPath(); pg.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1); pg.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2); pg.stroke();
        }
        // đốm sáng nhỏ quanh vòng
        for (let i = 0; i < 60; i++) {
          const a = rnd() * 6.2832, rr = 104 + rnd() * 18, x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr, sr = 0.6 + rnd() * 1.7;
          pg.fillStyle = "rgba(255,255,255," + (0.25 + rnd() * 0.6).toFixed(2) + ")";
          pg.shadowColor = "rgba(255,255,255,0.9)"; pg.shadowBlur = 5; pg.beginPath(); pg.arc(x, y, sr, 0, 6.2832); pg.fill();
        }
        // lõi sáng dịu bên trong vòng (rất nhẹ, không hình tim)
        let gc = pg.createRadialGradient(cx, cy, 2, cx, cy, 96);
        gc.addColorStop(0, "rgba(255,255,255,0.34)"); gc.addColorStop(0.34, "rgba(236,246,255,0.17)"); gc.addColorStop(0.72, "rgba(200,225,255,0.05)"); gc.addColorStop(1, "rgba(160,200,255,0)");
        pg.fillStyle = gc; pg.beginPath(); pg.arc(cx, cy, 96, 0, 6.2832); pg.fill();
        pg.restore();
        window.__GALAXY_VISTA_VISUAL__ = "white-ring-portal-natural";
        galaxyVistaTex = new T.CanvasTexture(pc);
        galaxyVistaTex.encoding = T.sRGBEncoding || 3001;
        const mat = new T.MeshBasicMaterial({ map: galaxyVistaTex, toneMapped: false, fog: false, depthWrite: false, transparent: true, opacity: 0.96, blending: T.AdditiveBlending, side: T.DoubleSide });
        const mesh = new T.Mesh(new T.PlaneGeometry(16, 12), mat);
        mesh.position.set(exitP.x + tan.x * 1.7, exitP.y + 2.75, exitP.z + tan.z * 1.7);
        mesh.lookAt(exitP.x, exitP.y + 2.75, exitP.z);
        mesh.name = "GalaxyVistaPlane";
        mesh.renderOrder = -5; // sau hầm (-10), trước thế giới ngoài (0): cửa hầm che viền, thế giới gần (nền tuyết ngoài) che phần đáy
        mesh.frustumCulled = false;
        world1Group.add(mesh);
        galaxyVistaMesh = mesh;
        window.__GALAXY_VISTA_READY__ = function (dataUrl) {
          // Round 19: giữ nguyên VÒNG ÁNH SÁNG TRẮNG làm cổng dịch chuyển (không thay bằng ảnh chụp trái tim Thiên hà)
          window.__GALAXY_VISTA_VISUAL__ = "white-ring-portal-natural";
          window.__GALAXY_VISTA_OK__ = true;
        };
      })();

      // Round 3: máy yếu bớt PointLight để giảm chi phí fragment (giữ đèn chính: cây, 2 nhà,
      // 2 lửa, 2 hầm, 1 cổng); máy mạnh giữ nguyên toàn bộ.
      function trimPointLightsForWeak() {
        if (!isWeakDevice) return;
        let cottageKept = 0, tunnelKept = 0;
        const drop = [];
        scene.traverse((o) => {
          if (!o.isPointLight) return;
          if (o.userData && o.userData.keepLight) return; // Round 8: đèn pha xe trong hầm, không cắt
          // bỏ qua đèn của world 2 (ẩn khi ở thế giới 1)
          let anc = o, inW2 = false;
          while (anc) { if (anc === world2Group) { inW2 = true; break; } anc = anc.parent; }
          if (inW2) return;
          const I = o.intensity, D = o.distance;
          if (Math.abs(I - 1.55) < 0.06 && Math.abs(D - 15) < 0.6) {
            if (cottageKept < 2) cottageKept++; else drop.push(o);
          } else if (Math.abs(I - 2.38) < 0.06 && Math.abs(D - 12.5) < 0.6) {
            if (tunnelKept < 1) tunnelKept++; else drop.push(o);
          } else if ((Math.abs(I - 1.6) < 0.06 && Math.abs(D - 22) < 0.6) ||
                     (Math.abs(I - 1.35) < 0.06 && Math.abs(D - 14) < 0.6) ||
                     (Math.abs(I - 1.53) < 0.06 && Math.abs(D - 16) < 0.6) ||
                     (D <= 17 && I < 1.9)) {
            // đèn lửa trại phụ / đèn nhỏ (giữ đèn chính: cây, 2 nhà, 2 đèn lớn, 2 hầm, 1 lửa trại gần)
            drop.push(o);
          }
        });
        for (const l of drop) l.visible = false;
      }
      // ===== Round 6d: giảm chi phí GPU (fragment) trên máy yếu: Standard(PBR, 8 đèn) → Lambert cho
      // rừng thông, đá, núi, mesh tĩnh đã gộp; GIỮ Standard cho nền tuyết/đường/hầm/cổng/nhân vật/xe (nét & bóng băng). =====
      function downgradeStaticMaterialsToLambert() {
        if (!isWeakDevice) return;
        const envRoot = world1Group.getObjectByName("LongRouteEnv");
        const envSet = new Set();
        if (envRoot) envRoot.traverse((o) => { if (o.isMesh) envSet.add(o); });
        // Round 8: tường/sàn/vòm/thạch nhũ hầm dài phủ kín màn hình → Lambert trên máy yếu (giữ map + emissive)
        const tunRoot = world1Group.getObjectByName("SnowTunnel");
        const tunSet = new Set();
        if (tunRoot) tunRoot.traverse((o) => { if (o.isMesh) tunSet.add(o); });
        const cache = new Map();
        const conv = (m) => {
          let l = cache.get(m.uuid);
          if (!l) {
            l = new T.MeshLambertMaterial({
              color: m.color ? m.color.clone() : 0xffffff,
              map: m.map || null,
              emissive: m.emissive ? m.emissive.clone() : 0x000000,
              emissiveMap: m.emissiveMap || null,
              emissiveIntensity: m.emissiveIntensity === undefined ? 1 : m.emissiveIntensity,
              transparent: !!m.transparent,
              opacity: m.opacity,
              alphaTest: m.alphaTest || 0,
              side: m.side,
              vertexColors: !!m.vertexColors,
              fog: m.fog !== false,
              depthWrite: m.depthWrite !== false,
              depthTest: m.depthTest !== false,
              toneMapped: m.toneMapped !== false
            });
            l.name = "LL_" + (m.name || "");
            cache.set(m.uuid, l);
          }
          return l;
        };
        let n = 0;
        world1Group.traverse((o) => {
          if (!o.isMesh || o.isSkinnedMesh) return;
          const isMerged = o.name && o.name.startsWith("MergedStatic_");
          if (!(isMerged || o.name === "PineInstances" || envSet.has(o) || tunSet.has(o))) return;
          const m = o.material;
          if (m && !Array.isArray(m) && m.isMeshStandardMaterial) { o.material = conv(m); n++; }
        });
        window.__LAMBERT_STATS__ = { converted: n, mats: cache.size };
      }
      try { downgradeStaticMaterialsToLambert(); } catch (e) { window.__LAMBERT_STATS__ = { error: String(e && e.message || e) }; }
      trimPointLightsForWeak();
      // Round 8: đèn pha ấm gắn theo xe (bật khi vào hầm dài) — 1 PointLight cố định, không đổi số đèn lúc chạy
      rideLamp = new T.PointLight(0xffe2bd, 0.0, 17, 1.55);
      rideLamp.userData.keepLight = true;
      rideLamp.position.set(0, -999, 0);
      world1Group.add(rideLamp);

      // ===== Round 5: PREWARM shader/texture/geometry (khi ở màn chọn, sau khi tier chất lượng ổn định) =====
      // Trước đây lần đầu nhìn thấy hairpin / thung lũng / hầm / cổng trong lúc lái mới biên dịch shader &
      // upload texture/geometry → khựng 110–134 ms (3 đoạn giật). Prewarm render toàn cảnh + cận cổng + hầm + world2
      // trong cùng frame (không thấy flash vì frame bình thường vẽ đè ngay sau đó).
      let prewarmDone = false;
      let prewarmAtGame = false;
      let pwLastTier = -1;
      let pwStableFrames = 0;
      const _pwCam = new T.PerspectiveCamera(78, 1, 0.5, 1600);
      function prewarmScene() {
        try {
          const prevW1 = world1Group.visible, prevW2 = world2Group.visible;
          const _gvPrev = galaxyVistaMesh ? galaxyVistaMesh.visible : false;
          if (galaxyVistaMesh) galaxyVistaMesh.visible = true; // prewarm cả cửa sổ Thiên hà (compile material + upload texture tạm)
          const asp = camera.aspect || (window.innerWidth / Math.max(1, window.innerHeight));
          _pwCam.aspect = asp; _pwCam.near = 0.5; _pwCam.far = 1600;
          // 1) toàn cảnh world1 (terrain, làng, rừng, núi, hầm, portal, xe, nhân vật)
          world1Group.visible = true; world2Group.visible = false;
          _pwCam.fov = 82; _pwCam.position.set(64, 520, -140); _pwCam.lookAt(64, 0, -140); _pwCam.updateProjectionMatrix(); _pwCam.updateMatrixWorld();
          renderer.render(scene, _pwCam);
          // 2) cận cổng (portalFrame: rings + vortex shader + sparkles)
          _pwCam.fov = 62; _pwCam.position.set(26, 17, -206); _pwCam.lookAt(0, 4, -239); _pwCam.updateProjectionMatrix(); _pwCam.updateMatrixWorld();
          renderer.render(scene, _pwCam);
          // 3) lòng hầm
          _pwCam.position.set(-35, 6.5, -158); _pwCam.lookAt(-35, 2.5, -198); _pwCam.updateProjectionMatrix(); _pwCam.updateMatrixWorld();
          renderer.render(scene, _pwCam);
          // 4) world2
          world1Group.visible = false; world2Group.visible = true;
          _pwCam.fov = 72; _pwCam.position.set(0, 44, 36); _pwCam.lookAt(0, 2, 0); _pwCam.updateProjectionMatrix(); _pwCam.updateMatrixWorld();
          renderer.render(scene, _pwCam);
          world1Group.visible = prevW1; world2Group.visible = prevW2;
          if (galaxyVistaMesh) galaxyVistaMesh.visible = _gvPrev;
        } catch (e) { /* bỏ qua lỗi prewarm */ }
      }

      const clock = new T.Clock();
      const targetPos = new T.Vector3();
      const desiredCamPos = new T.Vector3();
      const _lookTarget = new T.Vector3();
      const _camRail = new T.Vector3();
      const _camTanRail = new T.Vector3();
      let qualityDowngraded = false;

      // ===== Adaptive quality nhiều bậc: độ phân giải + bóng đổ + mật độ tuyết =====
      // Bậc 0 = gốc; hạ dần khi < 26 fps; nâng lại khi > 50 fps hai cửa sổ liên tiếp.
      const _basePR = Math.max(0.5, currentPixelRatio);
      // 5 bậc: giữ BÓNG ĐỔ ở 0,88× / 0,80× (đẹp hơn), chỉ tắt bóng khi vẫn < 40 fps; bậc cuối 0,66×.
      const _snowBase = isWeakDevice ? 0.6 : 1.0;
      const _pr = (f) => Math.round(_basePR * f * 1000) / 1000;
      const Q_TIERS = [
        { pr: _basePR, shadow: true, snow: _snowBase },
        { pr: _pr(0.94), shadow: true, snow: _snowBase * 0.8 },
        { pr: _pr(0.88), shadow: false, snow: _snowBase * 0.6 },
        { pr: _pr(0.82), shadow: false, snow: _snowBase * 0.45 },
        { pr: _pr(0.72), shadow: false, snow: _snowBase * 0.35 }
      ];
      let qualityTier = 0;
      let qFrames = 0, qRawSum = 0, qGood = 0, qCooldown = 0;
      const Q_DOWN_SELECT = 40, Q_DOWN_GAME = 22, Q_FPS_HIGH = 56, Q_WINDOW = 30, Q_COOLDOWN = 1.4;
      function applyQualityTier(tier) {
        tier = Math.max(0, Math.min(Q_TIERS.length - 1, tier));
        if (tier === qualityTier) return;
        const q = Q_TIERS[tier];
        qualityTier = tier;
        qualityDowngraded = tier > 0;
        currentPixelRatio = q.pr;
        renderer.setPixelRatio(q.pr);
        syncViewport();
        if (renderer.shadowMap.enabled !== q.shadow) {
          renderer.shadowMap.enabled = q.shadow;
          scene.traverse((o) => {
            if (!o.material) return;
            const mats = Array.isArray(o.material) ? o.material : [o.material];
            for (const mat of mats) mat.needsUpdate = true;
          });
        }
        if (atmoSnow && atmoSnow.setDensity) atmoSnow.setDensity(q.snow);
        // đổi bậc → cần prewarm lại theo cấu hình shader (bóng on/off) mới; cooldown để không cascade
        prewarmDone = false;
        pwLastTier = -1;
        pwStableFrames = 0;
        qCooldown = Q_COOLDOWN;
        qFrames = 0; qRawSum = 0; qGood = 0;
      }

      // Round 8: máy yếu bắt đầu & luôn ở nhóm KHÔNG BÓNG ĐỔ (tier ≥ 2; 0,82×): hầm dài + bóng đổ từng làm ~22 fps;
      // chỉ máy mạnh mới dùng tier 0/1 (có bóng). Áp ngay trước vòng tick để màn chọn không nhá tier 0.
      const WEAK_MIN_TIER = 2;
      if (isWeakDevice) { qualityTier = -1; applyQualityTier(WEAK_MIN_TIER); }

      function tick() {
        requestAnimationFrame(tick);
        if (window.__GALAXY_PAUSED__) return; // Round 8: đã vào Thiên hà tình yêu → dừng hẳn vòng game (cảnh Thiên hà có loop riêng)
        const _pfOn = window.__PROF_ON__ === true;
        const _pf0 = _pfOn ? performance.now() : 0;
        const rawDt = clock.getDelta();
        const dt = Math.min(rawDt, 0.1) * debugTimeScale;
        // Adaptive (Round 5e): chọn bậc kỹ ở MÀN CHỌN (hạ khi < 40 fps), có cooldown 2 s + đo bền với stall
        // (kẹp mỗi dt ở 80 ms khi tính FPS). Trong game: ĐÓNG BĂNG khi tự lái; đi bộ chỉ hạ khi < 22 fps
        // (không cascade do recompile/prewarm). Không prewarm lặp lại trong game.
        // Round 11 (mobile): với máy yếu/điện thoại, KHÔNG hạ tier ở màn chọn (lúc prewarm/loader FPS tụt giả →
        // trước đây bị đẩy xuống tier 4, pr 0.66 "nhoẹt"); chỉ hạ trong game khi FPS thật thấp (< 26 fps, 30 frame)
        // và không nâng lại trong game. Máy mạnh giữ nguyên: chỉ adaptive ở màn chọn, đóng băng khi vào game.
        const adaptiveFrozen = window.__Q_FREEZE__ === true || (!!gameStarted ? !isWeakDevice : isWeakDevice);
        if (adaptiveFrozen || qCooldown > 0) {
          if (qCooldown > 0) qCooldown -= rawDt;
          qFrames = 0; qRawSum = 0; qGood = 0;
        } else if (rawDt > 0 && rawDt < 0.25) {
          qFrames++;
          qRawSum += Math.min(rawDt, 0.08);
          if (qFrames >= Q_WINDOW) {
            const avgFps = qFrames / Math.max(0.001, qRawSum);
            qFrames = 0;
            qRawSum = 0;
            const downThr = gameStarted ? (isWeakDevice ? 26 : Q_DOWN_GAME) : Q_DOWN_SELECT;
            if (avgFps < downThr && qualityTier < Q_TIERS.length - 1) {
              applyQualityTier(qualityTier + 1);
              qGood = 0;
            } else if (!gameStarted && avgFps > Q_FPS_HIGH && qualityTier > (isWeakDevice ? WEAK_MIN_TIER : 0)) {
              if (++qGood >= 3) { applyQualityTier(qualityTier - 1); qGood = 0; }
            } else {
              qGood = 0;
            }
          }
        } else {
          qFrames = 0;
          qRawSum = 0;
        }
        // Prewarm khi đang ở màn chọn và tier đã ổn định (hoặc ngay đầu vào game nếu người dùng bấm quá nhanh)
        if (!prewarmDone) {
          if (qualityTier !== pwLastTier) { pwLastTier = qualityTier; pwStableFrames = 0; }
          pwStableFrames++;
          if ((!gameStarted && pwStableFrames >= 16) || (gameStarted && !prewarmAtGame && pwStableFrames >= 2)) {
            prewarmScene();
            prewarmDone = true;
            prewarmAtGame = true;
            // Round 8: sau prewarm cảnh tuyết → dựng + prewarm cảnh Thiên hà (ẩn) để lúc ra khỏi hầm không khựng
            if (!window.__GALAXY_BOOT_SCHEDULED__ && typeof window.__GALAXY_BOOT__ === "function") {
              window.__GALAXY_BOOT_SCHEDULED__ = true;
              setTimeout(function () {
                try { window.__GALAXY_BOOT__(); } catch (e) { window.__GALAXY_BOOT_ERR__ = String(e && e.stack || e); }
              }, 140);
            }
          }
        }
        // BUG FIX (galaxy reload/loader): tự dựng + prewarm Thiên hà ngay khi module galaxy.js vừa nạp xong.
        // Trước đây chỉ schedule đúng lúc prewarmScene xong; nếu lúc đó main.js CHƯA nạp tới galaxy.js
        // (game.js được nạp trước libs + galaxy.js) thì không bao giờ boot → __GALAXY_READY__ không bao giờ
        // true → loader chờ 14s, vista không có ảnh. Nay kiểm tra mỗi frame (rẻ) và chỉ schedule 1 lần.
        if (prewarmDone && !window.__GALAXY_BOOT_SCHEDULED__ && typeof window.__GALAXY_BOOT__ === "function") {
          window.__GALAXY_BOOT_SCHEDULED__ = true;
          setTimeout(function () {
            try { window.__GALAXY_BOOT__(); } catch (e) { window.__GALAXY_BOOT_ERR__ = String(e && e.stack || e); }
          }, 140);
        }
        const t = clock.elapsedTime;
        skyUniforms.uTime.value = t;

        if (!gameStarted) {
          charNam.rotation.y = Math.sin(t * 0.7) * 0.08 + (hoveredGender === "male" ? 0.12 : 0);
          charNu.rotation.y = Math.sin(t * 0.7 + 1.0) * 0.08 + (hoveredGender === "female" ? -0.12 : 0);
          animateCharacter(charNam, dt, t, 0, hoveredGender === "male");
          animateCharacter(charNu, dt, t, 0, hoveredGender === "female");

          ringNam.material.opacity = hoveredGender === "male" ? 0.9 : 0.3;
          ringNu.material.opacity = hoveredGender === "female" ? 0.9 : 0.3;
          ringNam.scale.setScalar(hoveredGender === "male" ? 1.12 + Math.sin(t * 5) * 0.04 : 1.0);
          ringNu.scale.setScalar(hoveredGender === "female" ? 1.12 + Math.sin(t * 5) * 0.04 : 1.0);

          const focusX = hoveredGender === "male" ? -0.42 : hoveredGender === "female" ? 0.42 : 0;
          const selPortrait = camera.aspect < 0.82;
          const selCamZ = selPortrait ? 17.6 : 11.4;
          const selCamY = selPortrait ? 2.15 : 1.75;
          desiredCamPos.set(focusX * 0.5 + Math.sin(t * 0.22) * 0.5, selCamY, selCamZ);
          targetPos.set(focusX * 0.35, selPortrait ? 1.45 : 1.62, 1.8);
          camPosCurrent.lerp(desiredCamPos, 1 - Math.exp(-4.5 * dt));
          camLookCurrent.lerp(targetPos, 1 - Math.exp(-4.5 * dt));
          camera.position.copy(camPosCurrent);
          camera.lookAt(camLookCurrent);
        } else {
          updateBikeAndRiders(dt, t);
          updatePlayer(dt, t);
          updateRemotePlayer(dt, t);
          updateJourneyHud(dt, t);

          const camDamp = 1 - Math.exp(-12 * dt);
          camYaw += (targetCamYaw - camYaw) * camDamp;
          camPitch += (targetCamPitch - camPitch) * camDamp;
          camDist += (targetCamDist - camDist) * camDamp;

          const skyLift = Math.max(0, -camPitch) * 2.1;
          const sitOffset = mySeat ? 0.1 : (activeChar.userData.sitBlend || 0) * 0.34;
          const curGroundY = mySeat ? bikeGroup.position.y : getGroundHeight(activeChar.position.x, activeChar.position.z);
          const jumpAirY = mySeat ? 0 : Math.max(0, activeChar.position.y - curGroundY);
          targetPos.set(
            activeChar.position.x,
            1.45 + curGroundY + jumpAirY * 0.55 - sitOffset + skyLift,
            activeChar.position.z
          );

          const seatedAutoNow = activeWorld === 1 && !!mySeat && ((mySeat === "driver" && bikeAutoDriving) || bikeState.driving);
          // Round 4: điểm neo camera = đúng nhân vật/xe (targetPos); look-ahead chỉ dời ĐIỂM NHÌN.
          // Trước đây look-ahead cộng vào targetPos làm camera chỉ còn cách xe 3,4 m (và trong hầm
          // 3,35 − 3,4 → camera vượt lên trước xe), gây giật tới/lùi ở hairpin & cửa hầm.
          let lookTX = targetPos.x, lookTY = targetPos.y, lookTZ = targetPos.z;
          if (activeWorld === 1 && (hikeActive || seatedAutoNow)) {
            const lapT = hikeActive ? hikeProgress : Math.max(0, Math.min(1, bikeProgress));
            routeTangentAt(lapT, _camLookAhead);
            const lookAhead = seatedAutoNow ? 3.4 : 1.3;
            lookTX += _camLookAhead.x * lookAhead;
            lookTZ += _camLookAhead.z * lookAhead;
            lookTY += 0.12; // ngắm hơi cao theo đường trước mặt
          }

          // Khoảng cách đuổi ổn định suốt hành trình (kể cả trong hầm – camera 6,8 m sau xe, không zoom in/out đột ngột)
          const effDist = camDist;
          const horizDist = Math.cos(camPitch) * effDist;
          const vertOffset = Math.sin(camPitch) * effDist;
          desiredCamPos.set(
            targetPos.x + Math.sin(camYaw) * horizDist,
            targetPos.y + vertOffset,
            targetPos.z + Math.cos(camYaw) * horizDist
          );

          // Round 6: khi tự lái bỏ raycast địa hình/collider (trước đây kéo camera 0,4–0,5 m & tăng tốc 28–44 m/s
          // ở hairpin/sườn dốc → giật góc nhìn + tốn 16×(terrain+nearestRoute)/frame). Chỉ giữ sàn tuyết + khoang hầm.
          const ridingAuto = seatedAutoNow;
          let safeCamPos;
          let camLerpRate = 15;
          let orbitRigid = false;
          if (ridingAuto) {
            // Round 12: orbit mượt khi xe đang chạy — làm mượt input, heading nền, sàn; bám chặt (rigid) khi orbit
            const kIn = 1 - Math.exp(-18 * dt);
            rideOrbitYaw += (rideOrbitYawT - rideOrbitYaw) * kIn;
            rideOrbitPitch += (rideOrbitPitchT - rideOrbitPitch) * kIn;
            rideOrbitDist += (rideOrbitDistT - rideOrbitDist) * (1 - Math.exp(-12 * dt));
            routeTangentAt(Math.max(0, Math.min(1, bikeProgress)), _camLookAhead);
            const baseTarget = Math.atan2(-_camLookAhead.x, -_camLookAhead.z);
            if (rideBaseYaw === null) rideBaseYaw = baseTarget;
            const orbitOn = Math.abs(rideOrbitYaw) > 0.002 || Math.abs(rideOrbitPitch) > 0.002 || Math.abs(rideOrbitDist - 6.8) > 0.05;
            if (orbitOn) {
              rideBaseYaw = lerpAngle(rideBaseYaw, baseTarget, 1 - Math.exp(-9 * dt));
              const r = rideOrbitDist;
              const yawO = rideBaseYaw + rideOrbitYaw;
              const pitchO = Math.max(-0.42, Math.min(0.95, 0.22 + rideOrbitPitch));
              const cp = Math.cos(pitchO), sp = Math.sin(pitchO);
              let ox = targetPos.x + Math.sin(yawO) * cp * r;
              let oy = targetPos.y + sp * r;
              let oz = targetPos.z + Math.cos(yawO) * cp * r;
              const gyO = terrainHeightAt(ox, oz) + 1.2;
              if (rideOrbitFloorY === null) rideOrbitFloorY = gyO;
              else rideOrbitFloorY += (gyO - rideOrbitFloorY) * (1 - Math.exp(-7 * dt));
              if (oy < rideOrbitFloorY) oy = rideOrbitFloorY;
              if (bikeProgress > TUNNEL.tStart - 0.004 && bikeProgress < TUNNEL.tEnd + 0.004) {
                routePointAt(Math.max(0, Math.min(1, bikeProgress)), _camRail);
                const hw = TUNNEL.halfWidth - 1.0;
                const tx = _camLookAhead.x, tz = _camLookAhead.z;
                const rx = -tz, rz = tx;
                let fwd = (ox - _camRail.x) * tx + (oz - _camRail.z) * tz;
                let lat = (ox - _camRail.x) * rx + (oz - _camRail.z) * rz;
                if (lat > hw) lat = hw; else if (lat < -hw) lat = -hw;
                const fwdMax = Math.max(3.2, hw * 1.4);
                if (fwd > fwdMax) fwd = fwdMax; else if (fwd < -fwdMax) fwd = -fwdMax;
                ox = _camRail.x + tx * fwd + rx * lat;
                oz = _camRail.z + tz * fwd + rz * lat;
                const pathY = _camRail.y;
                const loO = pathY + 1.1, hiO = pathY + 3.6;
                if (oy < loO) oy = loO; else if (oy > hiO) oy = hiO;
              }
              const BACK = 6.8;
              const cT = Math.max(0, Math.min(1, bikeProgress)) - BACK / ROUTE_LENGTH;
              if (cT >= 0) roadCurve.getPointAt(cT, _camRail); else { roadCurve.getPointAt(0, _camRail); roadCurve.getTangentAt(0, _camTanRail); const off = cT * ROUTE_LENGTH; _camRail.x += _camTanRail.x * off; _camRail.z += _camTanRail.z * off; }
              const railY = terrainHeightAt(_camRail.x, _camRail.z) + 2.85;
              if (!rideOrbitWasOn) rideOrbitBlend = 0;
              rideOrbitBlend = Math.min(1, rideOrbitBlend + dt / 0.22);
              const eb = rideOrbitBlend * rideOrbitBlend * (3 - 2 * rideOrbitBlend);
              safeCamPos = desiredCamPos;
              safeCamPos.set(_camRail.x + (ox - _camRail.x) * eb, railY + (oy - railY) * eb, _camRail.z + (oz - _camRail.z) * eb);
              lookTX = targetPos.x + _camLookAhead.x * (3.4 + (1.1 - 3.4) * eb);
              lookTZ = targetPos.z + _camLookAhead.z * (3.4 + (1.1 - 3.4) * eb);
              lookTY = targetPos.y + 0.12;
              camYaw = targetCamYaw = yawO; camPitch = targetCamPitch = pitchO; camDist = targetCamDist = r;
              camLerpRate = 16;
              rideOrbitWasOn = true;
              orbitRigid = true;
              autoRailT = 0;
            } else {
              rideOrbitWasOn = false; rideOrbitBlend = 0; rideOrbitFloorY = null; rideBaseYaw = baseTarget;
              const BACK = 6.8;
              const cT = Math.max(0, Math.min(1, bikeProgress)) - BACK / ROUTE_LENGTH;
              if (cT >= 0) roadCurve.getPointAt(cT, _camRail); else { roadCurve.getPointAt(0, _camRail); roadCurve.getTangentAt(0, _camTanRail); const off = cT * ROUTE_LENGTH; _camRail.x += _camTanRail.x * off; _camRail.z += _camTanRail.z * off; }
              safeCamPos = desiredCamPos;
              safeCamPos.set(_camRail.x, terrainHeightAt(_camRail.x, _camRail.z) + 2.85, _camRail.z);
              camYaw = targetCamYaw = Math.atan2(safeCamPos.x - targetPos.x, safeCamPos.z - targetPos.z);
              const _hdxz = Math.hypot(safeCamPos.x - targetPos.x, safeCamPos.z - targetPos.z);
              camPitch = targetCamPitch = Math.atan2(safeCamPos.y - targetPos.y, Math.max(0.2, _hdxz));
              camDist = targetCamDist = Math.hypot(_hdxz, safeCamPos.y - targetPos.y);
              autoRailT += dt;
              if (autoRailT >= 0.30) { camLerpRate = 0; orbitRigid = true; }
              else camLerpRate = 48;
            }
          } else {
            autoRailT = 0;
            safeCamPos = constrainCameraPosition(targetPos, desiredCamPos);
          }
          if (orbitRigid) {
            camPosCurrent.copy(safeCamPos);
            camLookCurrent.set(lookTX, lookTY, lookTZ);
          } else {
            camPosCurrent.lerp(safeCamPos, 1 - Math.exp(-camLerpRate * dt));
            _lookTarget.set(lookTX, lookTY, lookTZ);
            camLookCurrent.lerp(_lookTarget, 1 - Math.exp(-camLerpRate * dt));
          }
          camera.position.copy(camPosCurrent);
          camera.lookAt(camLookCurrent);
          // FOV rộng nhẹ khi tự lái nhanh để cảm nhận tốc độ
          const wantFov = (mySeat === "driver" && bikeAutoDriving) ? 58 : 54;
          if (Math.abs(camera.fov - wantFov) > 0.02) {
            camera.fov += (wantFov - camera.fov) * (1 - Math.exp(-3.0 * dt));
            camera.updateProjectionMatrix();
          }
        }
        // Round 8: đèn pha ấm theo xe khi trong hầm dài (và tắt dần ngoài hầm)
        if (rideLamp) {
          let lampOn = 0, lx = 0, ly = 0, lz = 0;
          const bikeRide = activeWorld === 1 && !!mySeat && (bikeAutoDriving || bikeState.driving);
          if (bikeRide) {
            const nearTun = bikeProgress >= TUNNEL.tStart - 0.004 && bikeProgress <= TUNNEL.tEnd + 0.02;
            if (nearTun) {
              lampOn = 1;
              const yaw = bikeGroup.rotation.y;
              lx = bikeGroup.position.x + Math.sin(yaw) * 1.5;
              ly = bikeGroup.position.y + 1.75;
              lz = bikeGroup.position.z + Math.cos(yaw) * 1.5;
            }
          }
          rideLamp.intensity += ((lampOn ? 1.85 : 0) - rideLamp.intensity) * (1 - Math.exp(-6 * dt));
          if (rideLamp.intensity > 0.01 && lampOn) rideLamp.position.set(lx, ly, lz);
          if (rideLamp.intensity <= 0.012) { rideLamp.intensity = 0; rideLamp.position.y = -999; }
        }
        // Round 8: cửa sổ Thiên hà ở miệng hầm hiện khi xe/người tới gần cửa ra (và trong lúc chuyển cảnh)
        if (galaxyVistaMesh) {
          let _gvShow = false;
          if (activeWorld === 1 && !window.__GALAXY_PAUSED__) {
            if (galaxyEntered) {
              _gvShow = true;
            } else if (mySeat) {
              _gvShow = bikeProgress > TUNNEL.tEnd - 0.034 && bikeProgress < TUNNEL.tEnd + 0.006;
            } else if (gameStarted) {
              const _riGv = nearestRoute(activeChar.position.x, activeChar.position.z);
              _gvShow = _riGv.t > TUNNEL.tEnd - 0.034 && _riGv.d < 7.5;
            }
          }
          galaxyVistaMesh.visible = _gvShow;
        }

// Replace (inside tick(), original lines ~3969-3974):
//   `// Luôn giữ vòm trời sao ...` ... `}` (the `if (gameStarted) { moonLight... }`)
// Keeps the sky dome on the camera and the moon key light/shadow frustum on the
// player's GROUND height (hilly trail + tunnel) along the shared moonDir.
// ============================================================================
        // ATMO: sky dome follows the camera; moon key light + shadow frustum follow the
        // player's ground height along the single shared moonDir.
        skyRig.position.set(camPosCurrent.x, 0, camPosCurrent.z);
        skyUniforms.uPixelRatio.value = Math.min(renderer.getPixelRatio(), 2.0);
        if (gameStarted) {
          const px = activeChar.position.x;
          const pz = activeChar.position.z;
          const py = getGroundHeight(px, pz); // trail/terrain height at the player (0 for flat)
          moonLight.target.position.set(px, py, pz);
          moonLight.position.set(
            px + ATMO.moonDir.x * ATMO.moon.dist,
            py + ATMO.moonDir.y * ATMO.moon.dist,
            pz + ATMO.moonDir.z * ATMO.moon.dist
          );
          moonLight.target.updateMatrixWorld();
        }


        // ATMO: snowfall — GPU-wrapped around the player, anchored to ground height.
        const centerX = gameStarted ? activeChar.position.x : 0;
        const centerZ = gameStarted ? activeChar.position.z : 0;
        const snowGroundY = gameStarted ? getGroundHeight(centerX, centerZ) : 0;
        atmoSnow.update(dt, t, centerX, snowGroundY, centerZ);
        if (gameStarted && activeWorld === 1) {
          const sri = nearestRoute(centerX, centerZ);
          const insideTun = sri.t >= TUNNEL.tStart - 0.012 && sri.t <= TUNNEL.tEnd + 0.012 && sri.d < TUNNEL.halfWidth + 1.4;
          atmoSnow.setStrength(insideTun ? 0.12 : 1);
          // Round 8: ở sâu trong hầm dài → ẩn hẳn vòm trời/sao/trăng/sleigh (đỡ full-screen sky LITE + overdraw); hiện lại khi tới miệng hầm
          const deepBike = !!mySeat && bikeProgress > TUNNEL.tStart + 0.005 && bikeProgress < TUNNEL.tEnd - 0.008;
          const deepFoot = !mySeat && sri.d < TUNNEL.halfWidth + 1.4 && sri.t > TUNNEL.tStart + 0.005 && sri.t < TUNNEL.tEnd - 0.008;
          skyRig.visible = !(deepBike || deepFoot);
        } else {
          atmoSnow.setStrength(1);
          skyRig.visible = true;
        }

        // Footstep snow puffs
        for (let i = puffs.length - 1; i >= 0; i--) {
          const p = puffs[i];
          p.age += dt;
          if (p.age > 0.55) {
            scene.remove(p.mesh);
            p.mesh.material.dispose();
            puffs.splice(i, 1);
          } else {
            const k = p.age / 0.55;
            p.mesh.position.y += dt * 0.35;
            p.mesh.scale.setScalar(0.28 + k * 0.42);
            p.mesh.material.opacity = 0.45 * (1 - k);
          }
        }

        // Chimney smoke wisps
        for (let i = 0; i < smokePuffs.length; i++) {
          const sp = smokePuffs[i];
          const k = (t * 0.2 + sp.phase) % 1;
          sp.mesh.position.set(
            sp.origin.x + Math.sin(k * 5 + i) * 0.35 + k * 0.55,
            sp.origin.y + k * 4.0,
            sp.origin.z + Math.cos(k * 4 + i) * 0.2
          );
          sp.mesh.scale.setScalar(0.8 + k * 2.1);
          sp.mesh.material.opacity = Math.sin(k * Math.PI) * 0.38;
        }

        // Twinkling fairy bulbs, halos, star, and Santa sleigh
        for (let i = 0; i < fairyBulbMats.length; i++) {
          fairyBulbMats[i].emissiveIntensity = 1.2 + 0.75 * Math.sin(t * 2.8 + i * 1.57);
        }
        for (let i = 0; i < lanternHalos.length; i++) {
          const s = 2.4 + 0.2 * Math.sin(t * 3.2 + i);
          lanternHalos[i].scale.set(s, s, 1);
        }
        for (let i = 0; i < animatedSpinners.length; i++) {
          animatedSpinners[i].rotation.y = t * 1.4;
        }
        if (activeWorld === 1) {
          for (let i = 0; i < portalRings.length; i++) {
            portalRings[i].rotation.z = t * (i % 2 === 0 ? 0.9 : -1.3);
            portalRings[i].rotation.x = Math.sin(t * 1.1 + i) * 0.14;
          }
          for (let i = 0; i < portalOrbiters.length; i++) {
            portalOrbiters[i].obj.rotation.y = t * portalOrbiters[i].speed;
          }
          if (portalSparkles.points) {
            const spArr = portalSparkles.points.geometry.attributes.position.array;
            for (let i = 0; i < portalSparkles.count; i++) {
              const d = portalSparkles.data[i];
              const a = d.a + t * d.sp;
              const rr = d.r + Math.sin(t * 0.7 + d.bob) * 0.5;
              spArr[i * 3] = Math.cos(a) * rr;
              spArr[i * 3 + 1] = d.h + Math.sin(t * 0.9 + d.bob) * 0.55;
              spArr[i * 3 + 2] = Math.sin(a) * rr;
            }
            portalSparkles.points.geometry.attributes.position.needsUpdate = true;
          }
        } else {
          for (let i = 0; i < world2Spinners.length; i++) {
            world2Spinners[i].rotation.y = t * (i % 2 === 0 ? 1.1 : -0.85);
          }
        }

        // Flickering campfires & rising sparks
        for (let i = 0; i < campfires.length; i++) {
          const cf = campfires[i];
          const flick = Math.sin(t * 11 + cf.seed) * 0.14 + Math.cos(t * 17 + cf.seed) * 0.08;
          cf.light.intensity = 2.0 + flick * 2.2;
          cf.halo.scale.set(2.3 + flick * 1.1, 2.3 + flick * 1.1, 1);
          cf.flames.forEach((f, idx) => {
            const sy = 0.85 + Math.sin(t * (9 + idx * 3) + cf.seed + idx) * 0.22;
            const sx = 0.92 + Math.cos(t * (7 + idx * 2) + cf.seed) * 0.12;
            f.scale.set(sx, sy, sx);
            f.rotation.y = t * (1.2 + idx * 0.5);
          });
          cf.sparks.forEach((sp, idx) => {
            const k = (t * 0.65 + sp.phase) % 1;
            sp.mesh.position.set(
              Math.sin(k * 7 + cf.seed + idx) * sp.rx,
              0.35 + k * 1.45,
              Math.cos(k * 6 + cf.seed + idx) * sp.rz
            );
            sp.mesh.scale.setScalar(1 - k * 0.65);
          });
        }

        // Xe kéo ông già Noel: quỹ đạo thấp & gần hơn, bắt đầu ở phía trước (hướng -Z) để thấy rõ
        const sleighAngle = -Math.PI / 2 + t * 0.10;
        const sleighR = 106;
        skySleigh.position.set(
          Math.cos(sleighAngle) * sleighR,
          36 + Math.sin(sleighAngle * 2 + 0.4) * 4.2 + Math.sin(t * 1.7) * 1.7,
          Math.sin(sleighAngle) * sleighR
        );
        skySleigh.rotation.z = Math.sin(t * 2.4) * 0.07;
        const _sfIdx = Math.floor(t * 8) % skySleighFrames.length;
        if (_sfIdx !== skySleighFrameIdx) { skySleighFrameIdx = _sfIdx; skySleighSprite.material.map = skySleighFrames[_sfIdx]; }
        for (const _sf of santaFlyers) {
          const _sa = _sf.a0 + t * _sf.speed;
          _sf.g.position.set(_sf.cx + Math.cos(_sa) * _sf.r, _sf.h + Math.sin(t * 1.6 + _sf.a0 * 2) * 0.85, _sf.cz + Math.sin(_sa) * _sf.r);
          _sf.g.rotation.y = -(_sa + Math.PI / 2);
          _sf.g.rotation.z = Math.sin(t * 2.2) * 0.06;
          _sf.g.rotation.x = Math.sin(t * 1.8 + 0.7) * 0.035;
          const _legT = t * 10.5;
          _sf.deers.forEach((d, di) => {
            d.legs.forEach((leg, li) => { leg.rotation.x = Math.sin(_legT + di * 1.9 + (li % 2 ? Math.PI : 0)) * 0.62; });
          });
        }

        renderer.render(scene, camera);
        if (_pfOn && window.__PROF__) {
          const P = window.__PROF__; const e = performance.now();
          P.t.push(e); P.js.push(e - _pf0);
          P.prog.push(renderer.info.programs ? renderer.info.programs.length : -1);
          P.calls.push(renderer.info.render.calls);
          P.tex.push(renderer.info.memory.textures); P.geo.push(renderer.info.memory.geometries);
          P.heap.push(performance.memory ? performance.memory.usedJSHeapSize : 0);
          P.dt.push(dt);
          P.bp.push(bikeProgress);
          P.bx.push(bikeGroup.position.x); P.by.push(bikeGroup.position.y); P.bz.push(bikeGroup.position.z);
          P.cx.push(camera.position.x); P.cy.push(camera.position.y); P.cz.push(camera.position.z);
        }
      }

      // =========================================================================
      // 16. DEBUG HOOKS (QA / visual review)
      // =========================================================================
      function _dbgState() {
        const px = activeChar.position.x, pz = activeChar.position.z;
        const ri = nearestRoute(px, pz);
        const inTunnel = activeWorld === 1 && ri.t >= TUNNEL.tStart && ri.t <= TUNNEL.tEnd && ri.d < TUNNEL.halfWidth + 1.2;
        return {
          gameStarted, activeWorld, isTeleporting, mySeat, myGender,
          bikeAutoDriving, bikeProgress, bikeDriveElapsed, autoDriveDuration: AUTO_DRIVE_DURATION,
          hikeActive, hikeProgress, hikeElapsed, hikeDuration,
          pos: [px, activeChar.position.y, pz],
          groundY: getGroundHeight(px, pz),
          routeT: ri.t, routeDist: ri.d, inTunnel,
          camYaw, camPitch, camDist, camPos: camera.position.toArray(), camFov: camera.fov,
          journeyProgress, journeyStageIndex,
          qualityDowngraded, qualityTier, pixelRatio: currentPixelRatio
        };
      }
      window.__NOEL_DEBUG__ = {
        getState: _dbgState,
        getScene: () => scene,
        getCamera: () => camera,
        getRenderer: () => renderer,
        getLights: () => ({ hemi, moonLight, warmFill }),
        quick() {
          const b = bikeGroup.position, c = camera.position, l = camLookCurrent;
          return { t: performance.now(), bx: b.x, by: b.y, bz: b.z, cx: c.x, cy: c.y, cz: c.z, lx: l.x, ly: l.y, lz: l.z, bp: bikeProgress, gt: clock.elapsedTime, tier: qualityTier, pr: currentPixelRatio };
        },
        // Round 5 debug: ép bậc chất lượng / đóng băng adaptive / prewarm (dùng cho đo hiệu năng)
        forceTier(t) { applyQualityTier(t); prewarmScene(); prewarmDone = true; return _dbgState(); },
        prewarmNow() { prewarmScene(); prewarmDone = true; return true; },
        freezeQuality(v) { window.__Q_FREEZE__ = !!v; return !!window.__Q_FREEZE__; },
        // ----- QA contract (qa-engineer) -----
        state() {
          const st = _dbgState();
          const stg = ROUTE_STAGES[journeyStageIndex] || ROUTE_STAGES[0];
          return {
            gameStarted: st.gameStarted,
            gender: myGender,
            world: activeWorld,
            player: { x: st.pos[0], y: st.pos[1], z: st.pos[2] },
            groundY: st.groundY,
            routeT: st.routeT,
            routeLength: ROUTE_LENGTH,
            stageIndex: journeyStageIndex,
            stageName: stg.name,
            autoDrive: { active: bikeAutoDriving, elapsedMs: bikeDriveElapsed * 1000, progress: bikeProgress, durationMs: AUTO_DRIVE_DURATION * 1000 },
            hike: { active: hikeActive, progress: hikeProgress, elapsedMs: hikeElapsed * 1000, durationMs: hikeDuration * 1000 },
            sitting: isSitting,
            autoRun,
            camera: { yaw: camYaw, pitch: camPitch, dist: camDist },
            bike: { x: bikeGroup.position.x, y: bikeGroup.position.y, z: bikeGroup.position.z, progress: bikeProgress, driver: bikeState.driver, passenger: bikeState.passenger, autoDriving: bikeState.driving, world: bikeState.world },
            bikeGroundY: terrainHeightAt(bikeGroup.position.x, bikeGroup.position.z),
            peerConnected,
            inTunnel: st.inTunnel,
            qualityTier, qualityDowngraded, pixelRatio: currentPixelRatio,
            elapsedMs: performance.now()
          };
        },
        rendererInfo() { return this.getRendererInfo(); },
        setRouteT(t, opts) { return this.placeOnRoute(t, opts); },
        startAutoDrive() { return this.startBikeAuto(); },
        resetAutoDrive() {
          bikeAutoDriving = false;
          bikeDriveElapsed = 0;
          bikeProgress = 0;
          bikeTargetProgress = 0;
          if (mySeat === "driver") {
            sendBikeMessage({ type: "bike_progress", progress: 0, driving: false, world: 1 });
          }
          const p0 = roadCurve.getPointAt(0);
          const t0 = roadCurve.getTangentAt(0);
          p0.y = terrainHeightAt(p0.x, p0.z) + 0.05;
          bikeGroup.position.copy(p0);
          bikeGroup.rotation.y = Math.atan2(t0.x, t0.z);
          bikeGroup.rotation.x = 0;
          updateBikeUI();
          return _dbgState();
        },
        setWorld(w) { return this.warp(w); },
        teleport(x, z, yaw) {
          if (!gameStarted) return { error: "not started" };
          if (activeWorld !== 1) return { error: "not world1" };
          stopHike(true);
          if (mySeat) dismountBike();
          const px = Number(x) || 0, pz = Number(z) || 0;
          activeChar.position.set(px, getGroundHeight(px, pz), pz);
          const rot = yaw != null ? Number(yaw) : (activeChar.userData.rot || 0);
          activeChar.userData.rot = rot;
          activeChar.rotation.y = rot;
          activeChar.userData.velY = 0;
          resolveCollisions(activeChar.position, PLAYER_RADIUS);
          const camY = rot + Math.PI;
          camYaw = targetCamYaw = camY;
          camPitch = targetCamPitch = 0.24;
          camDist = targetCamDist = 5.8;
          const hd = Math.cos(camPitch) * camDist, vd = Math.sin(camPitch) * camDist;
          camPosCurrent.set(activeChar.position.x + Math.sin(camY) * hd, activeChar.position.y + 1.45 + vd, activeChar.position.z + Math.cos(camY) * hd);
          camLookCurrent.set(activeChar.position.x, activeChar.position.y + 1.45, activeChar.position.z);
          camera.position.copy(camPosCurrent);
          camera.lookAt(camLookCurrent);
          return _dbgState();
        },
        getColliders() {
          return worldData[1].colliders.map((c) => (c.type === "circle"
            ? { type: c.type, x: c.x, z: c.z, r: c.r }
            : { type: c.type, x: c.x, z: c.z, hx: c.hx, hz: c.hz, cos: c.cos, sin: c.sin }));
        },
        getRendererInfo() {
          return {
            calls: renderer.info.render.calls,
            triangles: renderer.info.render.triangles,
            points: renderer.info.render.points,
            lines: renderer.info.render.lines,
            geometries: renderer.info.memory.geometries,
            textures: renderer.info.memory.textures,
            programs: renderer.info.programs ? renderer.info.programs.length : -1,
            pixelRatio: currentPixelRatio,
            shadowMapEnabled: renderer.shadowMap.enabled
          };
        },
        getRoute() {
          return {
            control: ROUTE_CONTROL,
            length: ROUTE_LENGTH,
            length2D: ROUTE_LENGTH_2D,
            tunnel: TUNNEL,
            stages: ROUTE_STAGES,
            mapBounds: ROUTE_MAP_BOUNDS,
            samples: routeSamples.filter((_, i) => i % 10 === 0).map((s) => [s.x, s.y, s.z, s.t]),
            samplesAll: routeSamples.map((s) => [s.x, s.y, s.z, s.t])
          };
        },
        placeOnRoute(t, opts = {}) {
          if (!gameStarted) return { error: "not started" };
          if (activeWorld !== 1) return { error: "not world1" };
          stopHike(true);
          if (mySeat) dismountBike();
          hikeActive = false;
          const tt = Math.max(0, Math.min(1, Number(t) || 0));
          const p = routePointAt(tt, _hikePt);
          const tan = routeTangentAt(tt, _hikeTan);
          activeChar.position.set(p.x, terrainHeightAt(p.x, p.z), p.z);
          const rot = Math.atan2(tan.x, tan.z);
          activeChar.userData.rot = rot;
          activeChar.rotation.y = rot;
          activeChar.userData.velY = 0;
          resolveCollisions(activeChar.position, PLAYER_RADIUS);
          const yaw = rot + Math.PI + (opts.yawOffset || 0);
          targetCamYaw = yaw; camYaw = yaw;
          targetCamPitch = opts.pitch != null ? opts.pitch : 0.22;
          camPitch = targetCamPitch;
          targetCamDist = opts.dist != null ? opts.dist : 5.8;
          camDist = targetCamDist;
          // Snap camera ngay để QA/ảnh chụp không phải chờ lerp (headless chậm)
          const dbgTarget = new T.Vector3(activeChar.position.x + tan.x * 1.3, 1.45 + getGroundHeight(activeChar.position.x, activeChar.position.z), activeChar.position.z + tan.z * 1.3);
          const dbgEffDist = isTunnelT(tt) ? Math.min(camDist, 3.35) : camDist;
          const dbgH = Math.cos(camPitch) * dbgEffDist;
          const dbgV = Math.sin(camPitch) * dbgEffDist;
          const dbgDesired = new T.Vector3(dbgTarget.x + Math.sin(yaw) * dbgH, dbgTarget.y + dbgV, dbgTarget.z + Math.cos(yaw) * dbgH);
          const dbgSafe = constrainCameraPosition(dbgTarget, dbgDesired);
          camPosCurrent.copy(dbgSafe);
          camLookCurrent.copy(dbgTarget);
          camera.position.copy(dbgSafe);
          camera.lookAt(dbgTarget);
          return _dbgState();
        },
        startHike: () => { startHike(); return _dbgState(); },
        stopHike: () => { stopHike(true); return _dbgState(); },
        holdBike(v) { window.__HOLD_BIKE__ = !!v; return !!window.__HOLD_BIKE__; },
        seekBike(p) {
          p = Math.max(0, Math.min(1, Number(p) || 0));
          if (mySeat !== "driver" && !bikeState.driving) return { error: "not on bike" };
          const rawT = p < 0.04 ? Math.sqrt(p / 0.04) * 0.08 : 0.08 + ((p - 0.04) / 0.96) * 0.92;
          bikeDriveElapsed = rawT * AUTO_DRIVE_DURATION;
          bikeProgress = p;
          return { progress: bikeProgress, source: "seekBike" };
        },
        startBikeAuto() {
          if (!gameStarted) return { error: "not started" };
          if (activeWorld !== 1) return { error: "not world1" };
          stopHike(true);
          if (mySeat) dismountBike();
          mySeat = "driver";
          bikeState.driver = myGender || "local";
          activeChar.userData.bikeSeat = "driver";
          setSitting(false);
          setAutoRun(false);
          bikeProgress = 0;
          bikeDriveElapsed = 0;
          bikeState.world = 1;
          startAutoDrive();
          updateBikeUI();
          return _dbgState();
        },
        warp(world) {
          if (isTeleporting) return { error: "teleporting" };
          if (Number(world) === 2) { enterGalaxySpace("debug"); return { ok: true, galaxy: true }; }
          triggerDimensionWarp(1, false);
          return { ok: true };
        },
        enterGalaxy() { enterGalaxySpace("debug"); return { ok: true }; },
        galaxyVista() { return { exists: !!galaxyVistaMesh, visible: !!(galaxyVistaMesh && galaxyVistaMesh.visible), ok: !!window.__GALAXY_VISTA_OK__ }; },
        journeyState() { return { journey: { started: journey.started, running: journey.running, paused: journey.paused, completed: journey.completed, elapsedMs: journey.elapsedMs, startedAt: journey.startedAt }, progress: journeyProgressNow(), elapsed: journeyElapsedNow(), ws: wsConnected, inGalaxy: serverInGalaxy, token: sessionToken, orbit: { yaw: rideOrbitYaw, pitch: rideOrbitPitch, dist: rideOrbitDist }, resumeErr: window.__RESUME_ERR__ || null }; },
        clockState() { return { offset: Math.round(serverClockOffset), synced: serverClockSynced, corrections: serverClockCorrections }; },
        vistaState() { const m = galaxyVistaMesh; if (!m) return null; const p = m.position; const n = new T.Vector3(0, 0, 1).applyQuaternion(m.quaternion); return { pos: [p.x, p.y, p.z], normal: [n.x, n.y, n.z], visual: window.__GALAXY_VISTA_VISUAL__ || "", transparent: !!m.material.transparent, blending: m.material.blending, opacity: m.material.opacity }; },
        vistaTexture() { try { const im = galaxyVistaMesh && galaxyVistaMesh.material && galaxyVistaMesh.material.map && galaxyVistaMesh.material.map.image; return im && im.toDataURL ? im.toDataURL("image/jpeg", 0.9) : ""; } catch (_) { return ""; } },
        roomState() { return { room: gameRoomCode, roomName: gameRoomName, role: myRole, ws: wsConnected, started: gameStarted, pendingEnter: !!pendingEnter, pendingResume: !!pendingResume, photos: window.__NOEL_ROOM_PHOTOS__ ? Object.keys(window.__NOEL_ROOM_PHOTOS__) : [] }; },
        santaState() { return { sky: { x: +skySleigh.position.x.toFixed(2), y: +skySleigh.position.y.toFixed(2), z: +skySleigh.position.z.toFixed(2), frame: skySleighFrameIdx }, flyers: santaFlyers.map((sf) => ({ x: +sf.g.position.x.toFixed(2), y: +sf.g.position.y.toFixed(2), z: +sf.g.position.z.toFixed(2), legs: sf.deers.map((d) => d.legs.map((l) => +l.rotation.x.toFixed(2))) })) }; },
        setTimeScale(s) { debugTimeScale = Math.max(0.05, Math.min(400, Number(s) || 1)); return debugTimeScale; },
        profStart() { window.__PROF_ON__ = true; window.__PROF__ = { t: [], js: [], dt: [], prog: [], calls: [], tex: [], geo: [], heap: [], bp: [], bx: [], by: [], bz: [], cx: [], cy: [], cz: [] }; return true; },
        profStop() { window.__PROF_ON__ = false; return window.__PROF__; },
        camProbe() {
          const p = camera.position; const gy = terrainHeightAt(p.x, p.z); const ri = nearestRoute(p.x, p.z);
          return { x: p.x, y: p.y, z: p.z, clear: p.y - gy, rt: ri.t, d: ri.d, localY: p.y - ri.y, inTun: ri.t >= TUNNEL.tStart && ri.t <= TUNNEL.tEnd };
        },
        setCamera(yaw, pitch, dist) {
          if (yaw != null) targetCamYaw = camYaw = yaw;
          if (pitch != null) targetCamPitch = camPitch = pitch;
          if (dist != null) targetCamDist = camDist = dist;
          return _dbgState();
        }
      };

      window.__NOEL_RESET_SESSION__ = function () { window.__RESETTING__ = true; try { sendBikeMessage({ type: "session_reset" }); } catch (e) {} try { if (ws) ws.close(); } catch (e) {} setTimeout(function () { location.reload(); }, 550); };
      window.addEventListener("pagehide", function () { if (window.__RESETTING__) return; try { sendLocalState(true); } catch (e) {} });
      window.__NOEL_APP_READY_PROMISE__ = new Promise(function (resolve) {
        let n = 0;
        const iv = setInterval(function () {
          n++;
          if ((window.__GALAXY_READY__ === true && window.__NOEL_DEBUG__) || n > 160) { clearInterval(iv); window.__NOEL_APP_READY__ = true; resolve(true); }
        }, 120);
      });

      tick();
    })();
