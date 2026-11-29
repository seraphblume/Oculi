// Parity: the JS ports of ZLAccommodation, ZLContrast and ZLGlare against output from the
// Python packages (tests/fixtures/zl-perception-reference.json).
const assert = require("assert");
const ref = require("./fixtures/zl-perception-reference.json");
const Z = require("../js/zl-perception.js");

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${msg}: ${a} vs ${b}`);

// Stimulus–response line: package defaults and Oculi's parameters.
ref.accommodation.demand.forEach((d, i) => {
  close(Z.staticResponse(d), ref.accommodation.default[i], 1e-12, `default response at ${d}`);
  close(Z.staticResponse(d, { tonicD: 0.5, gain: 0.9, amplitudeD: 3.25 }), ref.accommodation.oculi[i], 1e-12, `Oculi response at ${d}`);
});

// Barten: pupil, retinal illuminance and neural sensitivity across photopic to mesopic.
ref.barten.L.forEach((L, i) => {
  close(Z.bartenPupil(L, 10), ref.barten.pupil[i], 1e-12, `pupil at ${L}`);
  close(Z.retinalIlluminance(L, Z.bartenPupil(L, 10)), ref.barten.td[i], 1e-12, `troland at ${L}`);
  const d = Z.bartenPupil(L, 9.3, 12);
  ref.barten.u.forEach((u, j) => close(Z.neuralSensitivity(u, L, 9.3, 12, d), ref.barten.S[i][j], 1e-11, `S(${u}) at ${L}`));
});
close(Z.bartenPupil(3, 9.3, 12), ref.barten.pupil_rect, 1e-12, "rectangular field pupil");

// CIE general glare equation, its domain, and the scattered fraction.
for (const c of ref.spread.cases) {
  ref.spread.theta.forEach((t, i) => {
    const v = Z.spread(t, c.age, c.p);
    if (c.psi[i] === null) assert.ok(Number.isNaN(v), `outside the domain at ${t}°`); else close(v, c.psi[i], 1e-12, `psi(${t}°) age ${c.age}`);
  });
  close(Z.scatteredFraction(c.age, c.p), c.total, 1e-10, `scattered fraction age ${c.age}`);
  close(Z.scatteredFraction(c.age, c.p, [0.1, 5]), c.upto5, 1e-10, `scattered within 5° age ${c.age}`);
}

// Pixel-integrated kernel, supersampled near the centre.
{
  const k = ref.kernel, out = Z.glareKernel(k.half, k.dpp, k.max, k.age, k.p);
  assert.strictEqual(out.length, k.k.length);
  out.forEach((v, i) => close(v, k.k[i], 1e-11, `kernel[${i}]`));
}

// The glare image: veil, attenuated direct image, kernel share and tail.
{
  const g = ref.image;
  const r = Z.glareImage(Float64Array.from(g.img), g.W, g.H, g.dpp, { age: g.age, pigmentation: g.p, maxAngle: g.max });
  close(r.kernelFraction, g.kfrac, 1e-11, "kernel fraction");
  close(r.tailFraction, g.tail, 1e-9, "tail fraction");
  r.veil.forEach((v, i) => close(v, g.veil[i], 1e-9, `veil[${i}]`));
  r.retinal.forEach((v, i) => close(v, g.retinal[i], 1e-9, `retinal[${i}]`));
}

assert.throws(() => Z.spread(1, 130, 0.5), RangeError);
assert.throws(() => Z.bartenPupil(0, 10), RangeError);
console.log("PASS: ZL Perception ports match ZLAccommodation, ZLContrast and ZLGlare");
