// Vision comparison for Genius (section 4) and Clarity: the same view through the patient's
// current correction and through a full correction, rendered by ZL Retina. Distance is a photo;
// near is a reading chart.
// Illustrative only. It reads a defensive copy of the numbers it is given and writes
// nothing but two canvases: no storage, no network, no change to any Rx.
(function (root) {
  "use strict";

  const PITCH_ARCMIN = 0.6;          // one scene pixel, in arcminutes of visual angle
  // A photo stands for the central ~9° × 12° of a scene: magnified enough that blur shows on
  // screen, but not so far that a small error smears the whole view.
  const PHOTO_PITCH_ARCMIN = 2.0;
  const PUPIL_MM = 4.0;              // indoor photopic pupil
  const TAIL_ENERGY = 3e-3;          // PSF tail dropped for display speed (zl-retina.js cropPsf)
  // Monochromatic: the eye's chromatic aberration is real but not perceived as colour fringes,
  // so showing it would mislead a patient. zl_retina's documented switch for this.
  const CHROMATIC = [0, 0, 0];
  const SCENE = { width: 280, height: 360 };
  const SLOAN = "CDHKNORSVZ";
  // Letter heights in arcminutes: 20/200 down to 20/20 (5′ per 20/20 letter).
  const LINES = [
    { arcmin: 50, letters: 1, distance: "20/200", near: "4.0M" },
    { arcmin: 25, letters: 2, distance: "20/100", near: "2.0M" },
    { arcmin: 17.5, letters: 3, distance: "20/70", near: "1.4M" },
    { arcmin: 12.5, letters: 4, distance: "20/50", near: "1.0M" },
    { arcmin: 10, letters: 5, distance: "20/40", near: "0.8M" },
    { arcmin: 7.5, letters: 5, distance: "20/30", near: "0.6M" },
    { arcmin: 6.25, letters: 6, distance: "20/25", near: "0.5M" },
    { arcmin: 5, letters: 6, distance: "20/20", near: "0.4M" }
  ];

  const pv = rx => {
    const c = Number(rx && rx.cylinder) || 0, a = ((Number(rx && rx.axis) || 0) * Math.PI) / 90;
    return { m: (Number(rx && rx.sphere) || 0) + c / 2, j0: (-c * Math.cos(a)) / 2, j45: (-c * Math.sin(a)) / 2 };
  };

  const Z = () => root.ZLPerception || (typeof require !== "undefined" ? require("./zl-perception.js") : null);

  // Minimum amplitude of accommodation (Hofstetter): 15 − 0.25 × age, never below zero.
  function accommodation(age) {
    return Math.max(0, 15 - 0.25 * Number(age));
  }

  // ZLAccommodation's stimulus–response line, with illustrative parameters: resting focus 0.5 D,
  // gain 0.9 (a little lag at near, a hint of lead at distance), capped at the age's amplitude.
  const FOCUS = { tonicD: 0.5, gain: 0.9 };

  /**
   * Defocus left on the retina. `eye` is the full correction the eye needs, `lens` what it
   * looks through (null for nothing), `add` the reading addition in that lens, `vergence`
   * 1/viewing distance in dioptres (0 for distance). The focusing response follows the
   * stimulus–response line up to the age's amplitude; cylinder is never focused away.
   */
  function residual({ eye, lens = null, add = 0, vergence = 0, age }) {
    const need = pv(eye), have = pv(lens);
    const plus = need.m - have.m + vergence - (Number(add) || 0);
    const amplitudeD = accommodation(age);
    const used = Z().staticResponse(plus, { tonicD: Math.min(FOCUS.tonicD, amplitudeD), gain: FOCUS.gain, amplitudeD });
    return { m: plus - used, j0: need.j0 - have.j0, j45: need.j45 - have.j45, accommodationUsed: used };
  }

  function letterAt(i) {
    return SLOAN[(i * 7 + 3) % SLOAN.length];
  }

  function drawScene(canvas, scene) {
    const { width: W, height: H } = SCENE;
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (typeof scene === "object" && scene) { // a photo, cropped to fill the scene
      const sw = scene.naturalWidth || scene.width, sh = scene.naturalHeight || scene.height;
      const r = Math.max(W / sw, H / sh), dw = sw * r, dh = sh * r;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(scene, (W - dw) / 2, (H - dh) / 2, dw, dh);
      return ctx.getImageData(0, 0, W, H);
    }
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#111111";
    ctx.textBaseline = "alphabetic";
    let y = 14, n = 0;
    for (const line of LINES) {
      const h = line.arcmin / PITCH_ARCMIN;
      ctx.font = `500 ${(h / 0.72).toFixed(2)}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
      ctx.textAlign = "center";
      const spacing = h * 2;
      const x0 = 150 - ((line.letters - 1) * spacing) / 2;
      y += h;
      for (let i = 0; i < line.letters; i++) ctx.fillText(letterAt(n++), x0 + i * spacing, y);
      ctx.font = `400 9px "Helvetica Neue", Helvetica, Arial, sans-serif`;
      ctx.textAlign = "left";
      ctx.fillText(scene === "near" ? line.near : line.distance, 8, y);
      y += Math.max(7, h * 0.5);
    }
    return ctx.getImageData(0, 0, W, H);
  }

  let worker = null, nextId = 1;
  const pending = new Map();

  function getWorker() {
    if (worker !== null) return worker;
    try {
      worker = new Worker("js/zl-retina-worker.js");
      worker.onmessage = e => {
        const job = pending.get(e.data.id);
        if (!job) return;
        pending.delete(e.data.id);
        e.data.error ? job.reject(new Error(e.data.error)) : job.resolve(e.data);
      };
      worker.onerror = () => { worker = false; for (const job of pending.values()) job.reject(new Error("Renderer unavailable")); pending.clear(); };
    } catch {
      worker = false;
    }
    return worker;
  }

  function renderVectors(image, vectors, pitch = PITCH_ARCMIN) {
    const opts = { pupilMm: PUPIL_MM, arcminPerPixel: pitch, maxSamples: 512, chromaticDiopters: CHROMATIC };
    const w = getWorker();
    if (w) {
      return new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        w.postMessage({ id, vectors: { m: vectors.m, j0: vectors.j0, j45: vectors.j45 }, opts, image: { width: image.width, height: image.height, data: image.data }, tailEnergy: TAIL_ENERGY });
      });
    }
    // No worker (file:// or blocked): render on the main thread.
    const R = root.ZLRetina;
    return new Promise(resolve => setTimeout(resolve, 0)).then(() => {
      const psf = R.cropPsf(R.retinalPsf({}, { ...opts, vectors }), TAIL_ENERGY);
      return { out: R.simulateRetina(image, psf), scale: 1 };
    });
  }

  function paint(canvas, out) {
    const { width: W, height: H } = SCENE;
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext("2d");
    const img = ctx.createImageData(W, H);
    for (let p = 0, q = 0; p < W * H; p++, q += 3) {
      img.data[p * 4] = Math.round(out[q] * 255);
      img.data[p * 4 + 1] = Math.round(out[q + 1] * 255);
      img.data[p * 4 + 2] = Math.round(out[q + 2] * 255);
      img.data[p * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }

  // ---------------------------------------------------------------- night

  const NIGHT = Object.freeze({
    sceneLuminance: 1,     // cd/m², the road and verges at night (mesopic)
    readingLuminance: 3,   // cd/m², a page under dim room light
    dayLuminance: 100,     // cd/m², the daytime reference for contrast sensitivity
    displayWhite: 9,       // cd/m² shown as screen white: lamps saturate, the road stays dark
    fieldDeg: [9.3, 12],   // the scene's angular size at the photo pitch
    glareMaxDeg: 6,        // glare kernel radius
    desaturate: 0.35       // mesopic loss of colour
  });
  const toLinear = v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const toSrgb = v => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

  // Adds a light source as a disc `r` px across at `L` cd/m², 4×4 supersampled at its edge.
  const addLamp = (rgb, W, H) => (x, y, r, L, tint) => {
    for (let yy = Math.floor(y - r - 1); yy <= Math.ceil(y + r + 1); yy++) for (let xx = Math.floor(x - r - 1); xx <= Math.ceil(x + r + 1); xx++) {
      if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
      let cover = 0; // area of the disc in this pixel
      for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) if (Math.hypot(xx + (a + 0.5) / 4 - x, yy + (b + 0.5) / 4 - y) <= r) cover++;
      for (let ch = 0; ch < 3; ch++) rgb[ch][yy * W + xx] += (cover / 16) * L * tint[ch];
    }
  };

  /**
   * The night photo in linear cd/m²: screen white is NIGHT.displayWhite, so the photo shows as
   * itself before the eye is applied. A photo clips its lights, so they come back from the light
   * map (found in the full-resolution original): each light at its place, size and colour, with
   * far more energy than the screen can show, for the glare and the defocus halos.
   */
  function photoNightScene(photo, map) {
    const { width: W, height: H } = SCENE;
    const base = drawScene(document.createElement("canvas"), photo).data;
    const rgb = [0, 1, 2].map(() => new Float64Array(W * H));
    for (let i = 0; i < W * H; i++) for (let ch = 0; ch < 3; ch++) rgb[ch][i] = toLinear(base[i * 4 + ch] / 255) * NIGHT.displayWhite;
    const lamp = addLamp(rgb, W, H), sx = W / map.scene[0], sy = H / map.scene[1];
    for (const [x, y, area, tint] of map.lights) {
      const a = area * sx * sy;
      lamp(x * sx, y * sy, Math.sqrt(a / Math.PI), (map.lamp * Math.sqrt(a)) / a, tint);
    }
    return { width: W, height: H, rgb };
  }

  // The fallback night scene, drawn: a road at the photo pitch, in linear cd/m² per channel: street lamps, oncoming
  // headlights and a sign to read. Light sources are far brighter than anything a screen shows.
  function nightScene() {
    const { width: W, height: H } = SCENE;
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    const g = c.getContext("2d", { willReadFrequently: true });
    const sky = g.createLinearGradient(0, 0, 0, 150);
    sky.addColorStop(0, "#06080F"); sky.addColorStop(1, "#141A2A");
    g.fillStyle = sky; g.fillRect(0, 0, W, 152);
    g.fillStyle = "#1A1A1C"; g.fillRect(0, 150, W, H - 150);            // verges
    g.fillStyle = "#2B2B2E";                                             // road, to a vanishing point
    g.beginPath(); g.moveTo(132, 150); g.lineTo(148, 150); g.lineTo(W + 60, H); g.lineTo(-60, H); g.closePath(); g.fill();
    g.strokeStyle = "#8E8A7C"; g.lineCap = "butt";                       // centre dashes, nearer is wider
    for (let i = 0; i < 9; i++) {
      const t0 = (i / 9) ** 1.8, t1 = ((i + 0.45) / 9) ** 1.8;
      g.lineWidth = 0.6 + 3.5 * t0;
      g.beginPath(); g.moveTo(140, 150 + t0 * (H - 150)); g.lineTo(140, 150 + t1 * (H - 150)); g.stroke();
    }
    g.strokeStyle = "#232326";                                           // lamp poles
    for (const [x, y, h] of [[206, 118, 60], [178, 133, 26], [163, 141, 12], [80, 126, 48], [110, 138, 18]]) {
      g.lineWidth = Math.max(0.6, h / 24); g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + h); g.stroke();
    }
    g.fillStyle = "#0F5A2C"; g.fillRect(22, 36, 108, 58);                // the sign
    g.strokeStyle = "#D9DCD4"; g.lineWidth = 1.5; g.strokeRect(25, 39, 102, 52);
    g.fillStyle = "#E6E9E1"; g.textAlign = "center"; g.textBaseline = "alphabetic";
    g.font = '600 22px "Helvetica Neue", Helvetica, Arial, sans-serif'; g.fillText("EXIT 12", 76, 66);
    g.font = '500 10px "Helvetica Neue", Helvetica, Arial, sans-serif'; g.fillText("CITY CENTRE 3", 76, 83);
    g.fillStyle = "#0B0B0D"; g.fillRect(120, 158, 40, 12);               // the oncoming car
    const base = g.getImageData(0, 0, W, H).data;
    const rgb = [new Float64Array(W * H), new Float64Array(W * H), new Float64Array(W * H)];
    // Canvas white is about 8 cd/m²: the retroreflective sign and lit road markings.
    for (let i = 0; i < W * H; i++) for (let ch = 0; ch < 3; ch++) rgb[ch][i] = toLinear(base[i * 4 + ch] / 255) * 8;
    const lamp = addLamp(rgb, W, H);
    const sodium = [1, 0.72, 0.38], led = [1, 1, 1.06];
    // About 200 m of road: lamp heads and headlights are a few arcminutes across.
    for (const [x, y, r] of [[206, 118, 1.1], [178, 133, 0.75], [163, 141, 0.55], [80, 126, 0.95], [110, 138, 0.6]]) lamp(x, y, r, 6000, sodium);
    lamp(129, 163, 0.85, 40000, led); lamp(151, 163, 0.85, 40000, led);
    return { width: W, height: H, rgb };
  }

  // The same view at the photo pitch but under night light: the reading chart dimmed.
  function dimScene(image, luminance) {
    const { width: W, height: H } = image, rgb = [0, 1, 2].map(() => new Float64Array(W * H));
    for (let i = 0; i < W * H; i++) for (let ch = 0; ch < 3; ch++) rgb[ch][i] = toLinear(image.data[i * 4 + ch] / 255) * luminance;
    return { width: W, height: H, rgb };
  }

  function halve(img, W, H) {
    const w = W >> 1, h = H >> 1, out = new Float64Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = 2 * y * W + 2 * x;
      out[y * w + x] = (img[i] + img[i + 1] + img[i + W] + img[i + W + 1]) / 4;
    }
    return out;
  }
  function double(img, w, h, W, H) {
    const out = new Float64Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const fx = Math.min(w - 1, Math.max(0, (x - 0.5) / 2)), fy = Math.min(h - 1, Math.max(0, (y - 0.5) / 2));
      const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), a = fx - x0, b = fy - y0;
      out[y * W + x] = (1 - a) * (1 - b) * img[y0 * w + x0] + a * (1 - b) * img[y0 * w + x1] + (1 - a) * b * img[y1 * w + x0] + a * b * img[y1 * w + x1];
    }
    return out;
  }

  // Edge-extends an image by `pad` on every side, and crops the middle back out.
  function extend(img, W, H, pad) {
    const pw = W + 2 * pad, ph = H + 2 * pad, out = new Float64Array(pw * ph);
    for (let y = 0; y < ph; y++) {
      const row = Math.min(H - 1, Math.max(0, y - pad)) * W;
      for (let x = 0; x < pw; x++) out[y * pw + x] = img[row + Math.min(W - 1, Math.max(0, x - pad))];
    }
    return out;
  }
  function crop(img, pw, pad, W, H) {
    const out = new Float64Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out[y * W + x] = img[(y + pad) * pw + x + pad];
    return out;
  }

  // Defocus at the night pupil, in linear light without clipping, so lamps keep their energy.
  function nightPsf(vectors, pupil, pitch) {
    const R = root.ZLRetina;
    let scale = 1;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        const psf = R.cropPsf(R.retinalPsf({}, { pupilMm: pupil, arcminPerPixel: pitch, maxSamples: 512, chromaticDiopters: CHROMATIC,
          vectors: { m: vectors.m * scale, j0: vectors.j0 * scale, j45: vectors.j45 * scale } }), TAIL_ENERGY);
        return { psf, scale };
      } catch (error) {
        if (!/Nyquist|4097/.test(error.message)) throw error;
        scale *= 0.8;
      }
    }
    throw new RangeError("Beyond the renderer's range");
  }

  /**
   * Night: the pupil from Barten's formula at the scene's luminance, defocus through that pupil,
   * CIE disability glare for the patient's age and iris (ZLGlare), the contrast lost in dim
   * light (ZLContrast's Barten sensitivity, night over day), then a mesopic display.
   */
  function renderNight(scene, viewsList, { age, pigmentation, luminance, pitch }) {
    const P = Z(), { width: W, height: H, rgb } = scene;
    const pupil = Math.min(8, Math.max(2, P.bartenPupil(luminance, NIGHT.fieldDeg[0], NIGHT.fieldDeg[1])));
    // Glare: scattered light depends on the eye, not its focus, so one veil serves both views.
    // The world goes on past the frame: its edges are extended for the veil, and light scattered
    // beyond the kernel's reach comes back as the scene's mean, so a lit scene isn't dimmed by glare.
    const dpp = pitch / 60, w = W >> 1, h = H >> 1, pad = Math.ceil(NIGHT.glareMaxDeg / (2 * dpp));
    let kFrac = 0, tail = 0;
    const veil = rgb.map(ch => {
      const pw = w + 2 * pad, ph = h + 2 * pad;
      const g = P.glareImage(extend(halve(ch, W, H), w, h, pad), pw, ph, 2 * dpp, { age, pigmentation, maxAngle: NIGHT.glareMaxDeg });
      kFrac = g.kernelFraction; tail = g.tailFraction;
      let mean = 0; for (let i = 0; i < W * H; i++) mean += ch[i]; mean /= W * H;
      const v = crop(g.veil, pw, pad, w, h);
      for (let i = 0; i < w * h; i++) v[i] += tail * mean;
      return double(v, w, h, W, H);
    });
    // Night over day sensitivity per spatial frequency, never above one; the mean is kept.
    const { nextPow2, fft2, neuralSensitivity, bartenPupil } = P;
    const Pp = nextPow2(H), Qq = nextPow2(W), dayPupil = bartenPupil(NIGHT.dayLuminance, ...NIGHT.fieldDeg);
    const ratio = new Float64Array(Pp * Qq);
    for (let r = 0; r < Pp; r++) for (let c = 0; c < Qq; c++) {
      const fy = (r <= Pp / 2 ? r : r - Pp) / Pp, fx = (c <= Qq / 2 ? c : c - Qq) / Qq;
      const u = Math.hypot(fx, fy) * (60 / pitch); // cycles per degree
      ratio[r * Qq + c] = u === 0 ? 1 : Math.min(1, neuralSensitivity(u, luminance, ...NIGHT.fieldDeg, pupil) / neuralSensitivity(u, NIGHT.dayLuminance, ...NIGHT.fieldDeg, dayPupil));
    }
    return viewsList.map(vectors => {
      const { psf, scale } = nightPsf(vectors, pupil, pitch);
      const k = psf.side, half = (k - 1) / 2;
      const display = rgb.map((ch, c) => {
        const blurred = crop(P.convolve(extend(ch, W, H, half), W + 2 * half, H + 2 * half, psf.kernels[c], half), W + 2 * half, half, W, H);
        const out = new Float64Array(W * H);
        for (let i = 0; i < W * H; i++) out[i] = Math.min(1, (blurred[i] * (1 - kFrac - tail) + veil[c][i]) / NIGHT.displayWhite);
        return out;
      });
      // Contrast lost in dim light, applied to what the screen can show (no ringing round lamps).
      for (const ch of display) {
        const re = new Float64Array(Pp * Qq), im = new Float64Array(Pp * Qq);
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) re[y * Qq + x] = ch[y * W + x];
        for (let y = 0; y < Pp; y++) for (let x = 0; x < Qq; x++) if (y >= H || x >= W) re[y * Qq + x] = ch[Math.min(H - 1, y) * W + Math.min(W - 1, x)];
        fft2(re, im, Pp, Qq);
        for (let i = 0; i < Pp * Qq; i++) { re[i] *= ratio[i]; im[i] *= ratio[i]; }
        fft2(re, im, Pp, Qq, true);
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) ch[y * W + x] = Math.min(1, Math.max(0, re[y * Qq + x]));
      }
      const out = new Float32Array(W * H * 3);
      for (let i = 0; i < W * H; i++) {
        const Y = 0.2126 * display[0][i] + 0.7152 * display[1][i] + 0.0722 * display[2][i];
        for (let c = 0; c < 3; c++) out[i * 3 + c] = toSrgb(Math.min(1, Math.max(0, display[c][i] + NIGHT.desaturate * (Y - display[c][i]))));
      }
      return { out, scale, pupil };
    });
  }

  let generation = 0;

  const blurOf = v => Math.abs(v.m) + Math.hypot(v.j0, v.j45);

  // Distance is always a photo, by day or night. Each loads once; if one can't, the day view
  // falls back to the letter chart and the night view to a drawn road.
  const loaded = new Map();
  function loadOnce(key, load) {
    if (!loaded.has(key)) loaded.set(key, load().catch(() => { loaded.delete(key); return null; }));
    return loaded.get(key);
  }
  const loadImage = src => () => { const img = new Image(); img.src = src; return img.decode().then(() => img); };
  const loadDistancePhoto = () => loadOnce("day", loadImage("assets/clarity-distance.jpg"));
  const loadNightPhoto = () => loadOnce("night", () => Promise.all([
    loadImage("assets/clarity-night.jpg")(),
    fetch("assets/clarity-night-lights.json").then(r => { if (!r.ok) throw new Error(r.statusText); return r.json(); })
  ]).then(([photo, map]) => ({ photo, map })));

  /**
   * Renders both panels. `input` = { age, eye: {sphere,cylinder,axis}, current: Rx|null,
   * currentAdd, trueAdd, scene: "distance"|"near", nearDistanceM, photo? }.
   * For both eyes, pass `eyes: [{ id, eye, current }, …]` instead of `eye`/`current`: each panel
   * then shows the eye that sees it more sharply, since binocular acuity follows the better eye.
   * Distance shows the photo at PHOTO_PITCH_ARCMIN (`photo` may pass another image by day; night
   * has its own photo); near shows the reading chart.
   * Resolves to { current, true } residuals (each with `eyeId` when both eyes are given), or
   * null when superseded by a newer call.
   */
  async function render(canvases, input) {
    const gen = ++generation;
    const night = input.light === "night";
    const photo = input.scene === "near" ? null : night ? await loadNightPhoto() : (input.photo || await loadDistancePhoto());
    if (gen !== generation) return null;
    const data = JSON.parse(JSON.stringify({ ...input, photo: null }));
    const vergence = data.scene === "near" ? 1 / (data.nearDistanceM || 0.4) : 0;
    const eyes = data.eyes || [{ id: null, eye: data.eye, current: data.current }];
    const best = (lensOf, add) => {
      const all = eyes.map(e => ({ ...residual({ eye: e.eye, lens: lensOf(e), add, vergence, age: data.age }), eyeId: e.id }));
      const pick = all.reduce((a, b) => (blurOf(b) < blurOf(a) - 1e-9 ? b : a));
      pick.spread = Math.max(...all.map(blurOf)) - blurOf(pick); // how much the other eye trails
      return pick;
    };
    const views = {
      current: best(e => e.current, data.scene === "near" ? data.currentAdd : 0),
      true: best(e => e.eye, data.scene === "near" ? data.trueAdd : 0)
    };
    if (!data.eyes) for (const v of [views.current, views.true]) { delete v.eyeId; delete v.spread; }
    let results;
    if (data.light === "night") {
      const near = data.scene === "near";
      const scene = near ? dimScene(drawScene(document.createElement("canvas"), "near"), NIGHT.readingLuminance)
        : photo ? photoNightScene(photo.photo, photo.map) : nightScene();
      const luminance = near ? NIGHT.readingLuminance : NIGHT.sceneLuminance;
      await new Promise(resolve => setTimeout(resolve, 0));
      if (gen !== generation) return null;
      results = renderNight(scene, [views.current, views.true], { age: data.age, pigmentation: data.pigmentation ?? 0.5, luminance, pitch: near ? PITCH_ARCMIN : PHOTO_PITCH_ARCMIN });
      views.current.pupil = views.true.pupil = results[0].pupil;
    } else {
      const usePhoto = Boolean(photo);
      const scene = drawScene(document.createElement("canvas"), usePhoto ? photo : data.scene);
      const pitch = usePhoto ? PHOTO_PITCH_ARCMIN : PITCH_ARCMIN;
      results = await Promise.all([renderVectors(scene, views.current, pitch), renderVectors(scene, views.true, pitch)]);
    }
    if (gen !== generation) return null;
    paint(canvases.current, results[0].out);
    paint(canvases.true, results[1].out);
    views.current.limited = results[0].scale < 1;
    views.true.limited = results[1].scale < 1;
    return views;
  }

  function clear(canvases) {
    generation++;
    for (const c of Object.values(canvases)) {
      const ctx = c.getContext("2d");
      ctx.clearRect(0, 0, c.width, c.height);
    }
  }

  root.OculiVisionCompare = Object.freeze({ PITCH_ARCMIN, PHOTO_PITCH_ARCMIN, PUPIL_MM, NIGHT, FOCUS, SCENE, LINES, accommodation, residual, render, clear });
  if (typeof module !== "undefined" && module.exports) module.exports = root.OculiVisionCompare;
})(typeof window !== "undefined" ? window : globalThis);
