import { describe, expect, it } from 'vitest';
import { CONSTANTS_REGISTRY as R } from '../src/sim/config/registry.js';
import {
  buildDeltaWingMesh,
  buildF22VlmMesh,
  buildRectangularWingMesh,
  buildTaperedWingMesh,
  computeDiscreteTrefftzCdi,
  createVlmSession,
  factorVlmMesh,
  solveVlm,
  traceVlmStreamlines,
  ZERO_DEFLECTIONS,
  type Vec3,
} from '../src/sim/vlmSolver.js';

const DEG = Math.PI / 180;

describe('v1.3 Horseshoe-Vortex VLM Validation (Katz & Plotkin 2nd ed. Ch. 12; Bertin & Cummings 6th ed. Ch. 7; Polhamus NASA TN D-3767)', () => {
  it('matches Glauert rectangular lifting-line lift slope within 5% AND Glauert span efficiency (~0.93) for rectangular AR = 10 wing', () => {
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
    // Exact Prandtl/Glauert lifting-line theory for a rectangular AR = 10 wing
    // (Glauert 1926; Anderson, Fundamentals of Aerodynamics, Fig. 5.20):
    // tau ≈ 0.25 -> CL_alpha = 2*pi / (1 + 2*(1 + tau)/AR) ≈ 5.03 /rad; graph-read e ≈ 0.93 (±0.005).
    const glauertTau = 0.25;
    const glauertClAlpha = (2 * Math.PI) / (1 + (2 * (1 + glauertTau)) / ar);
    const relErr = Math.abs(vlmClAlpha - glauertClAlpha) / glauertClAlpha;

    console.log(
      `[VLM Val 1] Rect AR=10: CL_a=${vlmClAlpha.toFixed(3)} /rad vs Glauert ~${glauertClAlpha.toFixed(2)} (err=${(relErr * 100).toFixed(1)}%), e=${r5.oswaldE.toFixed(3)} (Glauert ~0.93)`
    );
    expect(relErr).toBeLessThan(0.05);
    expect(r5.oswaldE).toBeGreaterThanOrEqual(0.92);
    expect(r5.oswaldE).toBeLessThanOrEqual(0.95);
  });

  it('matches Helmbold lift slope within 5% AND Trefftz-plane e in [0.97, 1.00] for near-elliptic tapered AR = 8, λ = 0.4 wing', () => {
    const ar = 8;
    const mesh = buildTaperedWingMesh(11.2, 2.0, 0.8, 20, 6);
    const factored = factorVlmMesh(mesh);
    const res = solveVlm(factored, {
      alphaDeg: 5,
      betaDeg: 0,
      mach: 0,
      polhamusVortexLift: false,
      deflections: ZERO_DEFLECTIONS,
    });
    const vlmClAlpha = res.cl / (5 * DEG);
    const helmboldClAlpha = (2 * Math.PI * ar) / (2 + Math.sqrt(4 + ar * ar));
    const relErr = Math.abs(vlmClAlpha - helmboldClAlpha) / helmboldClAlpha;

    console.log(
      `[VLM Val 2] Tapered AR=8 λ=0.4: CL_a=${vlmClAlpha.toFixed(3)} /rad vs Helmbold=${helmboldClAlpha.toFixed(3)} (err=${(relErr * 100).toFixed(1)}%), CDi=${res.cdi.toFixed(5)}, e=${res.oswaldE.toFixed(4)}`
    );
    expect(relErr).toBeLessThan(0.05);
    expect(res.oswaldE).toBeGreaterThanOrEqual(0.97);
    expect(res.oswaldE).toBeLessThanOrEqual(1.0);
  });

  it('normalizes F-22 to SOURCED S_ref=78.04 m² & b=13.56 m, matches wing planform area within 5%, and checks clean e & control symmetry', () => {
    const mesh = buildF22VlmMesh();
    const sRef = R.F22_WING_AREA_M2.value;
    const bRef = R.F22_WINGSPAN_M.value;
    const planformArea = mesh.wingPlanformAreaM2 ?? 0;
    const areaRelErr = Math.abs(planformArea - sRef) / sRef;

    console.log(
      `[VLM Val 3a] F-22 Planform Area=${planformArea.toFixed(2)} m² vs S_ref=${sRef.toFixed(2)} m² (diff=${((planformArea - sRef) / sRef * 100).toFixed(1)}%), AR=${((bRef * bRef) / sRef).toFixed(2)}`
    );
    expect(mesh.refAreaM2).toBe(sRef);
    expect(mesh.refSpanM).toBe(bRef);
    expect(areaRelErr).toBeLessThan(0.05);

    const factored = factorVlmMesh(mesh);

    const clean4 = solveVlm(factored, {
      alphaDeg: 4,
      betaDeg: 0,
      mach: 0.3,
      polhamusVortexLift: false,
      deflections: ZERO_DEFLECTIONS,
    });
    console.log(
      `[VLM Val 3b] F-22 Clean (α=4°, M=0.3): CL=${clean4.cl.toFixed(4)}, CDi=${clean4.cdi.toFixed(5)}, e=${clean4.oswaldE.toFixed(4)}`
    );
    expect(clean4.oswaldE).toBeGreaterThanOrEqual(0.7);
    expect(clean4.oswaldE).toBeLessThanOrEqual(1.0);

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
      `[VLM Val 3c] F-22 Sym Flaperon (+10°): ΔCL=${(symFlap.cl - clean4.cl).toFixed(4)}, Cl=${symFlap.cRoll.toExponential(2)}`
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
      `[VLM Val 3d] F-22 Anti Aileron (L+10°/R-10°): ΔCL=${(antiAil.cl - clean4.cl).toExponential(2)}, Cl=${antiAil.cRoll.toFixed(5)}`
    );
    expect(Math.abs(antiAil.cl - clean4.cl)).toBeLessThan(1e-4);
    expect(antiAil.cRoll).toBeGreaterThan(0.005);
  });

  it('passes non-tautological e convergence (mesh doubling <0.5%, Fourier 10->20 <0.5%) and direct discrete Trefftz-plane CDi cross-check (<1%)', () => {
    const flow = {
      alphaDeg: 5,
      betaDeg: 0,
      mach: 0,
      polhamusVortexLift: false,
      deflections: ZERO_DEFLECTIONS,
    };

    // 1. Mesh convergence (panel doubling 32x4 -> 64x4) & Fourier 10->20 on Tapered AR=8 λ=0.4
    const tap32 = solveVlm(factorVlmMesh(buildTaperedWingMesh(11.2, 2.0, 0.8, 32, 4)), flow, null, 10);
    const tap64Mesh = buildTaperedWingMesh(11.2, 2.0, 0.8, 64, 4);
    const tap64Fac = factorVlmMesh(tap64Mesh);
    const tap64M10 = solveVlm(tap64Fac, flow, null, 10);
    const tap64M20 = solveVlm(tap64Fac, flow, null, 20);
    const tapMeshDelta = Math.abs(tap64M10.oswaldE - tap32.oswaldE) / tap64M10.oswaldE;
    const tapFourierDelta = Math.abs(tap64M20.oswaldE - tap64M10.oswaldE) / tap64M20.oswaldE;

    // 2. Independent direct discrete-vortex Trefftz-plane CDi cross-check on fine mesh (ns=72, nc=2)
    const tapFineMesh = buildTaperedWingMesh(11.2, 2.0, 0.8, 72, 2);
    const tapFineRes = solveVlm(factorVlmMesh(tapFineMesh), flow, null, 20);
    const tapDiscreteCdi = computeDiscreteTrefftzCdi(tapFineMesh, tapFineRes.panelGamma, true);
    const tapCrossErr = Math.abs(tapDiscreteCdi - tapFineRes.cdi) / tapFineRes.cdi;

    console.log(
      `[VLM Conv Tap AR=8] e(32x4)=${tap32.oswaldE.toFixed(4)} -> e(64x4,M10)=${tap64M10.oswaldE.toFixed(4)} (Δ=${(tapMeshDelta * 100).toFixed(2)}%), M20=${tap64M20.oswaldE.toFixed(4)} (Δ=${(tapFourierDelta * 100).toFixed(2)}%), Fine72 CDi_Fourier=${tapFineRes.cdi.toFixed(5)} vs CDi_Discrete=${tapDiscreteCdi.toFixed(5)} (Δ=${(tapCrossErr * 100).toFixed(2)}%)`
    );
    expect(tapMeshDelta).toBeLessThan(0.005);
    expect(tapFourierDelta).toBeLessThan(0.005);
    expect(tapCrossErr).toBeLessThan(0.01);

    // 3. F-22 Fourier 10->20 convergence & mesh convergence data (20x6 -> 32x8)
    const f22Flow = {
      alphaDeg: 4,
      betaDeg: 0,
      mach: 0.3,
      polhamusVortexLift: false,
      deflections: ZERO_DEFLECTIONS,
    };
    const f22Default = solveVlm(factorVlmMesh(buildF22VlmMesh(20, 6)), f22Flow, null, 10);
    const f22FineMesh = buildF22VlmMesh(32, 8);
    const f22FineFac = factorVlmMesh(f22FineMesh);
    const f22Fine10 = solveVlm(f22FineFac, f22Flow, null, 10);
    const f22Fine20 = solveVlm(f22FineFac, f22Flow, null, 20);
    const f22FourierDelta = Math.abs(f22Fine20.oswaldE - f22Fine10.oswaldE) / f22Fine20.oswaldE;

    console.log(
      `[VLM Conv F-22] e(20x6,M10)=${f22Default.oswaldE.toFixed(4)} -> e(32x8,M10)=${f22Fine10.oswaldE.toFixed(4)}, M20=${f22Fine20.oswaldE.toFixed(4)} (ΔM=${(f22FourierDelta * 100).toFixed(2)}%)`
    );
    expect(f22FourierDelta).toBeLessThan(0.005);
  });

  it('validates Polhamus vortex lift against NASA TN D-3767 (1966) AR = 1.0 delta wing at α = 15° within 10%', () => {
    // NASA TN D-3767 (Polhamus 1966, NTRS 19670003842, Figs. 6, 9, 10):
    // Sharp-edge delta wing AR = 1.0, α = 15°: graph-read published C_L ≈ 0.54 (±0.005)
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
      `[VLM Val 4] Polhamus Delta AR=1.0 α=15°: CL=${res.cl.toFixed(3)} vs NASA TN D-3767 ~${publishedCl.toFixed(2)} (within graph-read precision)`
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

  it('triggers LU refactorization ONLY on initial setup and geometry changes (never on Mach, AoA, sideslip, Polhamus, or control deflections)', () => {
    const session = createVlmSession();
    expect(session.getFactorCount()).toBe(0);

    // 1. Initial solve triggers exactly 1 LU factorization on default geometry (612 panels)
    const r0 = session.solve({
      alphaDeg: 4,
      betaDeg: 0,
      mach: 0.0,
      polhamusVortexLift: false,
      deflections: ZERO_DEFLECTIONS,
    });
    expect(r0.valid).toBe(true);
    expect(session.getFactorCount()).toBe(1);
    expect(session.getPanelCount()).toBe(612);

    // 2. Sweeping Mach (Prandtl-Glauert post-solve scaling only), AoA, sideslip, Polhamus, and deflections -> 0 refactors
    for (const mach of [0.2, 0.45, 0.7, 0.78]) {
      session.solve({
        alphaDeg: 8,
        betaDeg: 3,
        mach,
        polhamusVortexLift: mach >= 0.45,
        deflections: {
          ...ZERO_DEFLECTIONS,
          aileronLeftDeg: 12,
          aileronRightDeg: -12,
          stabilatorLeftDeg: -5,
          stabilatorRightDeg: -5,
          rudderLeftDeg: 8,
          rudderRightDeg: 8,
        },
      });
    }
    expect(session.getFactorCount()).toBe(1);

    // 3. Re-configuring with identical default geometry -> no refactor
    const sameGeo = session.configureGeometry();
    expect(sameGeo.refactored).toBe(false);
    expect(session.getFactorCount()).toBe(1);

    // 4. Changing mesh geometry (nWingSpan / nWingChord) -> triggers refactorization
    const newGeo = session.configureGeometry(16, 4);
    expect(newGeo.refactored).toBe(true);
    expect(session.getFactorCount()).toBe(2);
    expect(newGeo.panelCount).toBeLessThan(612);

    // 5. Re-configuring with same 16x4 geometry -> no refactor
    expect(session.configureGeometry(16, 4).refactored).toBe(false);
    expect(session.getFactorCount()).toBe(2);
  });
});
