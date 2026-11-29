// What the eye does with the image, ported from three studio packages:
//   ZLAccommodation 0.1.0 — the steady-state stimulus–response line (lag at near, lead at far)
//   ZLContrast 0.1.0      — Barten (1999): pupil, retinal illuminance, neural sensitivity
//   ZLGlare 0.1.0         — CIE 146:2002 general disability-glare equation, its pixel-integrated
//                           kernel, the scattered fraction, and the glare image
// Only what Clarity's night view and focusing use; tests/zl-perception.test.js checks each
// against the Python packages. Population models: they describe average eyes, not this patient.
(function (root) {
  "use strict";

  // ---------------------------------------------------------------- ZLAccommodation

  // A*(D) = clip(tonic + gain (D − tonic), minimum, amplitude). The package applies no age rule;
  // the caller supplies the amplitude.
  function staticResponse(demandD, { tonicD = 1, gain = 0.85, amplitudeD = 6, minimumD = 0 } = {}) {
    if (!(gain > 0 && gain <= 1.5) || !(minimumD <= tonicD && tonicD <= amplitudeD)) throw new RangeError("invalid accommodation model");
    return Math.min(amplitudeD, Math.max(minimumD, tonicD + gain * (demandD - tonicD)));
  }

  // ---------------------------------------------------------------- ZLContrast (Barten 1999)

  const BARTEN = Object.freeze({ k: 3, T: 0.1, Xmax: 12, Nmax: 15, eta: 0.03, p: 1.2274e6, phi0: 3e-8, u0: 7,
    sigma0: 0.5 / 60, cab: 0.08 / 60 });

  function bartenPupil(luminance, fieldX, fieldY = fieldX) {
    if (!(luminance > 0)) throw new RangeError("luminance must be positive for the pupil formula");
    return 5 - 3 * Math.tanh(0.4 * Math.log10((luminance * fieldX * fieldY) / 40 ** 2));
  }

  function retinalIlluminance(luminance, pupil, stilesCrawford = true) {
    let e = (Math.PI * pupil ** 2) / 4 * luminance;
    if (stilesCrawford) e *= 1 - (pupil / 9.7) ** 2 + (pupil / 12.4) ** 4;
    return e;
  }

  // Sensitivity without the optical MTF; zero at 0 cycles/degree.
  function neuralSensitivity(u, luminance, fieldX, fieldY, pupil, P = BARTEN) {
    if (!(u > 0)) return 0;
    const e = retinalIlluminance(luminance, pupil);
    const a = x0 => (1 / x0 ** 2 + 1 / P.Xmax ** 2 + u ** 2 / P.Nmax ** 2) ** -0.5;
    const mAs = 1 / (a(fieldX) * a(fieldY));
    const noise = 1 / (P.eta * P.p * e) + P.phi0 / (1 - Math.exp(-((u / P.u0) ** 2)));
    return (1 / P.k) / Math.sqrt((2 / P.T) * mAs * noise);
  }

  // ---------------------------------------------------------------- ZLGlare (CIE 146:2002)

  const PIGMENTATION = Object.freeze({ dark: 0, brown: 0.5, light: 1 });
  const DOMAIN = [0.1, 100];

  // psi(theta) in sr⁻¹ for the general equation; NaN outside 0.1–100°.
  function spread(thetaDeg, age, p) {
    if (!(age >= 0 && age <= 120) || !(p >= 0 && p <= 1.2)) throw new RangeError("age 0–120 and pigmentation 0–1.2 required");
    if (!(thetaDeg >= DOMAIN[0] && thetaDeg <= DOMAIN[1])) return NaN;
    const t = thetaDeg;
    return 10 / t ** 3 + (5 / t ** 2 + (0.1 * p) / t) * (1 + (age / 62.5) ** 4) + 0.0025 * p;
  }

  // Share of the glare light scattered into [lo, hi] degrees (trapezoid on a geometric grid).
  function scatteredFraction(age, p, range = DOMAIN, samples = 200001) {
    const [lo, hi] = range;
    const r = Math.log(hi / lo) / (samples - 1), rad = Math.PI / 180;
    let sum = 0, tPrev = lo, fPrev = spread(lo, age, p) * 2 * Math.PI * Math.sin(lo * rad) * rad;
    for (let i = 1; i < samples; i++) {
      const t = i === samples - 1 ? hi : lo * Math.exp(r * i);
      const f = spread(t, age, p) * 2 * Math.PI * Math.sin(t * rad) * rad;
      sum += 0.5 * (f + fPrev) * (t - tPrev);
      tPrev = t; fPrev = f;
    }
    return sum;
  }

  // Kernel weight per pixel = psi integrated over the pixel's solid angle (supersampled; a dense
  // sub-grid within max(1°, 6 px) of the centre). Inside 0.1° is the direct image: weight 0.
  function glareKernel(half, dpp, maxAngle, age, p, coarse = 4, fine = 48) {
    const n = 2 * half + 1, out = new Float64Array(n * n);
    const pixelSr = (dpp * Math.PI / 180) ** 2, near = Math.max(1, 6 * dpp);
    for (let r = -half; r <= half; r++) for (let c = -half; c <= half; c++) {
      const s = Math.hypot(r, c) * dpp <= near ? fine : coarse;
      let acc = 0;
      for (let a = 0; a < s; a++) for (let b = 0; b < s; b++) {
        const x = (c + (a + 0.5) / s - 0.5) * dpp, y = (r + (b + 0.5) / s - 0.5) * dpp;
        const th = Math.hypot(x, y);
        if (th >= DOMAIN[0] && th <= DOMAIN[1] && th <= maxAngle) acc += spread(th, age, p);
      }
      out[(r + half) * n + (c + half)] = (acc / (s * s)) * pixelSr;
    }
    return out;
  }

  // ---------------------------------------------------------------- FFT convolution (linear light)

  const nextPow2 = n => 2 ** Math.ceil(Math.log2(n));
  function fft1(re, im, inverse) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = ((inverse ? 2 : -2) * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < len / 2; k++) {
          const a = i + k, b = a + len / 2;
          const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
          const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
        }
      }
    }
    if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  }
  function fft2(re, im, rows, cols, inverse = false) {
    const rr = new Float64Array(cols), ri = new Float64Array(cols);
    for (let r = 0; r < rows; r++) {
      const o = r * cols;
      for (let c = 0; c < cols; c++) { rr[c] = re[o + c]; ri[c] = im[o + c]; }
      fft1(rr, ri, inverse);
      for (let c = 0; c < cols; c++) { re[o + c] = rr[c]; im[o + c] = ri[c]; }
    }
    const cr = new Float64Array(rows), ci = new Float64Array(rows);
    for (let c = 0; c < cols; c++) {
      for (let r = 0; r < rows; r++) { cr[r] = re[r * cols + c]; ci[r] = im[r * cols + c]; }
      fft1(cr, ci, inverse);
      for (let r = 0; r < rows; r++) { re[r * cols + c] = cr[r]; im[r * cols + c] = ci[r]; }
    }
  }

  // Full linear convolution of a single-channel image with a centred (2h+1)² kernel, zero padded
  // like ZLGlare's rfft2 path; returns the same-size window.
  function convolve(img, W, H, kernel, half) {
    const k = 2 * half + 1, P = nextPow2(H + k - 1), Q = nextPow2(W + k - 1);
    const re = new Float64Array(P * Q), im = new Float64Array(P * Q), kr = new Float64Array(P * Q), ki = new Float64Array(P * Q);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) re[y * Q + x] = img[y * W + x];
    for (let y = 0; y < k; y++) for (let x = 0; x < k; x++) kr[y * Q + x] = kernel[y * k + x];
    fft2(re, im, P, Q); fft2(kr, ki, P, Q);
    for (let i = 0; i < P * Q; i++) { const a = re[i], b = im[i]; re[i] = a * kr[i] - b * ki[i]; im[i] = a * ki[i] + b * kr[i]; }
    fft2(re, im, P, Q, true);
    const out = new Float64Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out[y * W + x] = Math.max(0, re[(y + half) * Q + (x + half)]);
    return out;
  }

  // ZLGlare.glare_image: retinal = image (1 − kernel share − tail) + veil.
  function glareImage(img, W, H, degPerPixel, { age, pigmentation, maxAngle = 10 } = {}) {
    const half = Math.ceil(maxAngle / degPerPixel);
    const kernel = glareKernel(half, degPerPixel, maxAngle, age, pigmentation);
    const kFrac = kernel.reduce((s, v) => s + v, 0);
    const total = scatteredFraction(age, pigmentation);
    const tail = Math.max(0, total - scatteredFraction(age, pigmentation, [DOMAIN[0], maxAngle]));
    if (kFrac >= 1) throw new RangeError("kernel scatters more than all incident light");
    const veil = convolve(img, W, H, kernel, half);
    const retinal = new Float64Array(W * H);
    for (let i = 0; i < W * H; i++) retinal[i] = img[i] * (1 - kFrac - tail) + veil[i];
    return { veil, retinal, kernelFraction: kFrac, tailFraction: tail, kernel, half };
  }

  const api = Object.freeze({ staticResponse, BARTEN, bartenPupil, retinalIlluminance, neuralSensitivity,
    PIGMENTATION, spread, scatteredFraction, glareKernel, glareImage, convolve, fft2, nextPow2,
    versions: { accommodation: "0.1.0", contrast: "0.1.0", glare: "0.1.0" } });
  root.ZLPerception = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
