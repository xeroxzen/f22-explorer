import { describe, expect, it } from 'vitest';
import {
  buildDeltaWingMesh,
  buildF22VlmMesh,
  buildRectangularWingMesh,
  buildTaperedWingMesh,
  factorVlmMesh,
  solveVlm,
  traceVlmStreamlines,
  ZERO_DEFLECTIONS,
  type Vec3,
} from '../src/sim/vlmSolver.js';

const DEG = Math.PI / 180;
const PLANAR_E_MAX = 1.0 + 1e-3; // Physical Munk bound: planar wing cannot exceed e = 1.0

describe('v1.3 Horseshoe-Vortex VLM Validation (Katz & Plotkin 2nd ed. Ch. 12; Bertin & Cummings 6th ed. Ch. 7; Polhamus NASA TN D-3767)', () => {
  it('matches Helmbold lift slope within 5% AND Glauert span efficiency (e ≈ 0.931) for rectangular AR = 10 wing', () => {
    const ar = 10;
    const mesh = buildRectangularWingMesh(10, 1, 20, 6);
    const factored = factorVlmMesh(mesh);

    const r0 = solveVlm(factored, {
      alphaDeg: 0,
      betaDeg: 0,
      mach: 0,
      polhamusVortexLift: false,
      deflections: ZERO_DEFLECTIONS,
    });
    const r5 = solveVlm(factored, {
      alphaDeg: 5,
      betaDeg: 0,
      mach: 0,
      polhamusVortexLift: false,
      deflections: ZERO_DEFLECTIONS,
    });

    const vlmClAlpha = (r5.cl - r0.cl) / (5 * DEG);
    const helmboldClAlpha = (2 * Math.PI * ar) / (2 + Math.sqrt(4 + ar * ar));
    const relErr = Math.abs(vlmClAlpha - helmboldClAlpha) / helmboldClAlpha;

    // Exact Prandtl/Glauert lifting-line theory (Glauert 1926; Anderson, Fundamentals of
    // Aerodynamics, Fig. 5.20): for a rectangular wing, induced drag factor δ increases with AR:
    // AR=6 -> δ≈0.049 (e≈0.953); AR=10 -> δ≈0.074 (e=1/(1+δ)≈0.931). Never exceeds 1.0.
    console.log(
      `[VLM Val 1] Rect AR=10: CL_a=${vlmClAlpha.toFixed(4)} /rad vs Helmbold=${helmboldClAlpha.toFixed(4)} (err=${(relErr * 100).toFixed(2)}%), e=${r5.oswaldE.toFixed(4)} (Glauert ≈ 0.931)`
    );
    expect(relErr).toBeLessThan(0.05);
    expect(r5.oswaldE).toBeGreaterThanOrEqual(0.92);
    expect(r5.oswaldE).toBeLessThanOrEqual(0.96);
    expect(r5.oswaldE).toBeLessThanOrEqual(PLANAR_E_MAX);
  });

  it('satisfies Trefftz-plane Oswald efficiency e in [0.97, 1.00] for tapered AR = 8, λ = 0.4 wing', () => {
    const mesh = buildTaperedWingMesh(11.2, 2.0, 0.8, 20, 6);
    const factored = factorVlmMesh(mesh);
    const res = solveVlm(factored, {
      alphaDeg: 5,
      betaDeg: 0,
      mach: 0,
      polhamusVortexLift: false,
      deflections: ZERO_DEFLECTIONS,
    });

    console.log(
      `[VLM Val 2] Tapered AR=8 λ=0.4: CL=${res.cl.toFixed(4)}, CDi=${res.cdi.toFixed(5)}, e=${res.oswaldE.toFixed(4)}`
    );
    expect(res.oswaldE).toBeGreaterThanOrEqual(0.97);
    expect(res.oswaldE).toBeLessThanOrEqual(PLANAR_E_MAX);
  });

  it('achieves F-22 clean config e in [0.70, 1.00], exact symmetric roll = 0, and antisymmetric aileron roll sign', () => {
    const mesh = buildF22VlmMesh();
    const factored = factorVlmMesh(mesh);

    const clean4 = solveVlm(factored, {
      alphaDeg: 4,
      betaDeg: 0,
      mach: 0.3,
      polhamusVortexLift: false,
      deflections: ZERO_DEFLECTIONS,
    });
    console.log(
      `[VLM Val 3a] F-22 Clean (α=4°, M=0.3): CL=${clean4.cl.toFixed(4)}, CDi=${clean4.cdi.toFixed(5)}, e=${clean4.oswaldE.toFixed(4)}`
    );
    expect(clean4.oswaldE).toBeGreaterThanOrEqual(0.7);
    expect(clean4.oswaldE).toBeLessThanOrEqual(PLANAR_E_MAX);

    const symFlap = solveVlm(factored, {
      alphaDeg: 4,
      betaDeg: 0,
      mach: 0.3,
      polhamusVortexLift: false,
      deflections: {
        ...ZERO_DEFLECTIONS,
        flaperonLeftDeg: 10,
        flaperonRightDeg: 10,
      },
    });
    console.log(
      `[VLM Val 3b] F-22 Sym Flaperon (+10°): ΔCL=${(symFlap.cl - clean4.cl).toFixed(4)}, Cl=${symFlap.cRoll.toExponential(2)}`
    );
    expect(Math.abs(symFlap.cRoll)).toBeLessThan(1e-6);
    expect(symFlap.cl).toBeGreaterThan(clean4.cl);

    const antiAil = solveVlm(factored, {
      alphaDeg: 4,
      betaDeg: 0,
      mach: 0.3,
      polhamusVortexLift: false,
      deflections: {
        ...ZERO_DEFLECTIONS,
        aileronLeftDeg: 10,
        aileronRightDeg: -10,
      },
    });
    console.log(
      `[VLM Val 3c] F-22 Anti Aileron (L+10°/R-10°): ΔCL=${(antiAil.cl - clean4.cl).toExponential(2)}, Cl=${antiAil.cRoll.toFixed(5)}`
    );
    expect(Math.abs(antiAil.cl - clean4.cl)).toBeLessThan(1e-4);
    expect(antiAil.cRoll).toBeGreaterThan(0.005);
  });

  it('validates Polhamus vortex lift against NASA TN D-3767 (1966) AR = 1.0 delta wing at α = 15° within 10%', () => {
    // NASA TN D-3767 (Polhamus 1966, NTRS 19670003842, Figs. 6, 9, 10):
    // Sharp-edge delta wing AR = 1.0, α = 15°: K_p ≈ 1.38 /rad, K_v ≈ 3.16 -> published C_L ≈ 0.54
    const publishedCl = 0.54;
    const deltaMesh = buildDeltaWingMesh(1.0, 4.0, 14, 6);
    const factored = factorVlmMesh(deltaMesh);
    const res = solveVlm(factored, {
      alphaDeg: 15,
      betaDeg: 0,
      mach: 0,
      polhamusVortexLift: true,
      deflections: ZERO_DEFLECTIONS,
    });
    const relErr = Math.abs(res.cl - publishedCl) / publishedCl;
    console.log(
      `[VLM Val 4] Polhamus Delta AR=1.0 α=15°: CL=${res.cl.toFixed(4)} vs NASA TN D-3767=${publishedCl.toFixed(2)} (err=${(relErr * 100).toFixed(2)}%)`
    );
    expect(relErr).toBeLessThan(0.1);
  });

  it('enforces Prandtl-Glauert scaling to M 0.70, freezes > M 0.70, and bounds Lamb-Oseen streamline speed <= 3*V_inf', () => {
    const mesh = buildF22VlmMesh();
    const factored = factorVlmMesh(mesh);

    const m0 = solveVlm(factored, {
      alphaDeg: 8,
      betaDeg: 0,
      mach: 0,
      polhamusVortexLift: false,
      deflections: ZERO_DEFLECTIONS,
    });
    const m06 = solveVlm(factored, {
      alphaDeg: 8,
      betaDeg: 0,
      mach: 0.6,
      polhamusVortexLift: false,
      deflections: ZERO_DEFLECTIONS,
    });
    expect(m06.valid).toBe(true);
    expect(m06.cl / m0.cl).toBeCloseTo(1.25, 4);

    const m075 = solveVlm(
      factored,
      {
        alphaDeg: 8,
        betaDeg: 0,
        mach: 0.75,
        polhamusVortexLift: false,
        deflections: ZERO_DEFLECTIONS,
      },
      m06
    );
    expect(m075.valid).toBe(false);
    expect(m075.validityMessage).toMatch(/outside model validity/i);
    expect(m075.cl).toBe(m06.cl);

    // Lamb-Oseen streamline velocity bound at α = 14° seeded on a plane upstream of the nose (z = -10.5 m)
    const highA = solveVlm(factored, {
      alphaDeg: 14,
      betaDeg: 0,
      mach: 0.4,
      polhamusVortexLift: true,
      deflections: ZERO_DEFLECTIONS,
    });
    const seeds: Vec3[] = [];
    for (let i = 0; i < 20; i++) {
      const x = -6.9 + (i / 19) * 13.8;
      seeds.push([x, 1.9, -10.5]);
    }
    const trace = traceVlmStreamlines(mesh, highA.panelGamma, 14, 0, seeds, 40, 0.65);
    console.log(
      `[VLM Val 5] Lamb-Oseen Streamlines (α=14°, z_seed=-10.5m): max |V|/V_inf=${trace.maxSpeedRatio.toFixed(3)} (limit <= 3.0)`
    );
    expect(trace.maxSpeedRatio).toBeLessThanOrEqual(3.0);
  });
});
